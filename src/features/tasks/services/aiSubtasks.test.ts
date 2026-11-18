import { dailyLimitError, upgradeRequiredError } from '../logic/upgradeError'
import type { Task } from '@/types/entities'
import { STEPS_UPGRADE_MESSAGE, generateSubtasks } from './aiSubtasks'
import { invokeAI } from './invokeAI'

/**
 * What "Break this into steps" tells someone when it cannot. A plan refusal used to
 * read "Couldn't generate steps. Please try again." — advice that fails the same way
 * every time it is followed.
 */

jest.mock('./invokeAI', () => ({ invokeAI: jest.fn() }))
jest.mock('./aiUsageLog', () => ({ logAIUsage: jest.fn(() => Promise.resolve()) }))
jest.mock('@/utils', () => ({ logWarn: jest.fn() }))

const mockInvoke = invokeAI as jest.MockedFunction<typeof invokeAI>
const TASK: Task = { id: 't1', title: 'Clean out garage' }
const NOW = Date.UTC(2026, 10, 17, 15, 0)

beforeEach(() => {
  mockInvoke.mockReset()
})

it('turns the titles the model returns into steps', async () => {
  mockInvoke.mockResolvedValue({ subtasks: ['Clear the shelves', ' ', 'Sweep the floor'] })

  const result = await generateSubtasks(TASK, 'jenn@example.com', NOW)

  expect(result.kind).toBe('generated')
  expect(result.kind === 'generated' ? result.subtasks.map((step) => step.title) : []).toEqual([
    'Clear the shelves',
    'Sweep the floor',
  ])
})

it('asks a Free plan to upgrade when the server refuses on plan grounds', async () => {
  mockInvoke.mockRejectedValue(upgradeRequiredError('subtasks'))

  expect(await generateSubtasks(TASK, null, NOW)).toEqual({
    kind: 'error',
    message: STEPS_UPGRADE_MESSAGE,
    tone: 'warning',
  })
})

it('says the allowance resets tomorrow when today’s is spent', async () => {
  mockInvoke.mockRejectedValue(dailyLimitError('subtasks'))

  const result = await generateSubtasks(TASK, null, NOW)

  expect(result).toMatchObject({ kind: 'error', tone: 'warning' })
  expect(result.kind === 'error' ? result.message : '').toMatch(/resets tomorrow/)
})

it('offers a retry only for a genuine failure', async () => {
  mockInvoke.mockRejectedValue(new Error('timeout'))

  expect(await generateSubtasks(TASK, null, NOW)).toEqual({
    kind: 'error',
    message: "Couldn't generate steps. Please try again.",
    tone: 'error',
  })
})
