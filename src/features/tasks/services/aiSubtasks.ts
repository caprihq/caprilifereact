import { invokeAI } from './invokeAI'
import { subtasksFromTitles } from '@/features/tasks/logic/subtasks'
import type { Subtask, Task } from '@/types/entities'
import { logAIUsage } from './aiUsageLog'
import { logWarn } from '@/utils'
import { DAILY_LIMIT_MESSAGE, isDailyLimit, isUpgradeRequired } from '../logic/upgradeError'

/** What a Free plan is told, by the app's own gate and by the server's alike. */
export const STEPS_UPGRADE_MESSAGE =
  'Steps are part of CAPRI Executive Assistant. Upgrade to have CAPRI break a task down.'

/**
 * Why it failed, in words the user can act on. A plan refusal is not a fault — the
 * server says no when its copy of the plan is Free even though the app's still says
 * Executive (a lapsed subscription, say) — so it reads as an upgrade, not "try again".
 */
const failureOf = (error: unknown): Extract<SubtaskGeneration, { kind: 'error' }> => {
  if (isUpgradeRequired(error)) return { kind: 'error', message: STEPS_UPGRADE_MESSAGE, tone: 'warning' }
  if (isDailyLimit(error)) return { kind: 'error', message: DAILY_LIMIT_MESSAGE, tone: 'warning' }
  return { kind: 'error', message: "Couldn't generate steps. Please try again.", tone: 'error' }
}

/**
 * "Break this into steps" — the LLM subtask breakdown.
 *
 * Ported from the generate mutation inside web/src/components/tasks/
 * SubtasksSection.jsx. The prompt is carried over verbatim so results match
 * what users already get.
 *
 * Returns a discriminated result rather than throwing, so the caller renders a
 * message instead of unwinding (§2.6). Usage is logged on both paths.
 */

export type SubtaskGeneration =
  | { readonly kind: 'generated'; readonly subtasks: readonly Subtask[] }
  | {
      readonly kind: 'error'
      readonly message: string
      /** A limit is a warning; only a genuine failure is an error. */
      readonly tone: 'warning' | 'error'
    }

const PROMPT_TAIL =
  'Return only the subtask titles — short, action-oriented, starting with a verb ' +
  '(e.g. "Draft outline", "Book appointment"). No fluff.'

const buildPrompt = (task: Task): string =>
  `Break down this task into 3–6 concrete, actionable subtasks a person can actually check off one by one.
Task: "${task.title}"
Description: "${task.description ?? 'none'}"
Category: ${task.category ?? 'personal'}

${PROMPT_TAIL}`

/** Titles the model returned, ignoring blanks and non-strings. */
const readTitles = (response: unknown): readonly string[] => {
  if (typeof response !== 'object' || response === null) return []
  const { subtasks } = response as { subtasks?: unknown }
  if (!Array.isArray(subtasks)) return []
  return subtasks
    .filter((entry): entry is string => typeof entry === 'string')
    .map((title) => title.trim())
    .filter((title) => title.length > 0)
}

export const generateSubtasks = async (
  task: Task,
  userEmail: string | null,
  nowMs: number,
): Promise<SubtaskGeneration> => {
  // Latency is measured rather than injected: this module is an I/O edge, and a
  // duration cannot be derived from the single render-stable clock.
  const startedAt = Date.now()
  const userId = userEmail ?? 'unknown'

  const logged = (success: boolean, errorMessage?: string) =>
    logAIUsage({
      userId,
      eventType: 'ai_subtask_generation',
      success,
      timestampMs: nowMs,
      taskId: task.id,
      ...(task.category === undefined ? {} : { taskCategory: task.category }),
      latencyMs: Date.now() - startedAt,
      ...(errorMessage === undefined ? {} : { errorMessage }),
    })

  try {
    const response: unknown = await invokeAI('subtasks', buildPrompt(task), {
        type: 'object',
        properties: { subtasks: { type: 'array', items: { type: 'string' } } },
        required: ['subtasks'],
      })

    const titles = readTitles(response)
    if (titles.length === 0) {
      void logged(false, 'model returned no usable titles')
      return {
        kind: 'error',
        message: "CAPRI couldn't break this one down. Try rewording the task.",
        tone: 'error',
      }
    }

    void logged(true)
    return { kind: 'generated', subtasks: subtasksFromTitles(titles, nowMs) }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    void logged(false, message)
    logWarn('[aiSubtasks] generation failed', error)
    return failureOf(error)
  }
}
