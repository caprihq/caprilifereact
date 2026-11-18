import { useCallback } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { QueryKey } from '@tanstack/react-query'

import { TaskEntity } from '@/services/api'
import type { Writable } from '@/services/api/entities'
import type { RecentWrite } from '@/services/api/recentWrites'
import { forgetWrite, recordWrite } from '@/services/api/recentWritesStore'
import { reportError } from '@/services'
import type { Task } from '@/types/entities'
import { queryKeys } from '@/services/api'

type TaskWrite = RecentWrite<Task>

/**
 * Create / update / delete with optimistic cache writes and rollback.
 *
 * Split from useTaskMutations so each file stays inside the size limits and
 * the raw CRUD can be tested apart from the status/undo behaviour built on it.
 */

export type CrudFeedback = (message: string) => void

/**
 * A patch, where a field may be **cleared**.
 *
 * The two absences mean different things to Base44: an omitted field is left alone,
 * an explicit `null` is unset. `Partial<Task>` can only express the first, so
 * "remove this task from today" had no way to be typed.
 */
export type TaskUpdate = Writable<Task>

/**
 * The same patch as the cache models it.
 *
 * `null` is a wire value meaning "clear"; in the cache a cleared field is simply
 * absent, which is what every reader already handles. Translating here keeps the
 * distinction at the boundary instead of spreading nulls through the app.
 */
const asCached = (data: TaskUpdate): Partial<Task> =>
  Object.fromEntries(Object.entries(data).map(([field, value]) => [field, value ?? undefined]))

/**
 * Remember a save until the server's list shows it — see `recentWrites`. Without
 * this the refetch after a save could answer with the list from before it, and a
 * task marked done came straight back. Recorded before the cache is touched, so a
 * fetch landing mid-request is covered too.
 */
const remembered = async <C extends object>(
  key: QueryKey,
  write: TaskWrite,
  change: () => Promise<C>,
): Promise<C & { readonly write: TaskWrite }> => {
  recordWrite(key, write)
  return { ...(await change()), write }
}

/** A save the server refused is not waited for; the rollback restores the list. */
const forgetRefused = (key: QueryKey, context: { write: TaskWrite } | undefined): void => {
  if (context) forgetWrite(key, context.write)
}

/** The created row as the server returned it — a network answer, so checked. */
const isSavedTask = (value: unknown): value is Task =>
  typeof value === 'object' && value !== null && typeof (value as { id?: unknown }).id === 'string'

export const useTaskCrud = (userEmail: string | null, onError?: CrudFeedback) => {
  const queryClient = useQueryClient()
  const key = queryKeys.tasks(userEmail)

  /** Snapshot the cache, apply an optimistic change, hand back the rollback. */
  const optimistic = useCallback(
    async (update: (tasks: readonly Task[]) => readonly Task[]) => {
      await queryClient.cancelQueries({ queryKey: key })
      const previous = queryClient.getQueryData<readonly Task[]>(key)
      queryClient.setQueryData<readonly Task[]>(key, (old = []) => update(old))
      return { previous }
    },
    [queryClient, key],
  )

  // `previous` is explicitly `| undefined` rather than optional, because
  // exactOptionalPropertyTypes distinguishes "absent" from "present and
  // undefined" — and the snapshot legitimately can be undefined on first load.
  const rollback = useCallback(
    (
      context: { previous: readonly Task[] | undefined } | undefined,
      error: unknown,
      label: string,
    ) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous)
      reportError(error, label)
    },
    [queryClient, key],
  )

  const onSettled = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: key })
  }, [queryClient, key])

  const createTask = useMutation({
    mutationFn: (data: TaskUpdate) => TaskEntity().create(data),
    onMutate: (data) =>
      optimistic((tasks) => [
        { ...asCached(data), id: `optimistic-${String(tasks.length)}` } as Task,
        ...tasks,
      ]),
    // Only now is there a real id to wait for.
    onSuccess: (row: unknown) => {
      if (isSavedTask(row)) recordWrite(key, { kind: 'create', row, atMs: Date.now() })
    },
    onError: (error, _data, context) => {
      rollback(context, error, 'createTask')
      onError?.("Your task wasn't saved.")
    },
    onSettled,
  })

  const updateTask = useMutation({
    mutationFn: ({ id, data }: { id: string; data: TaskUpdate }) => TaskEntity().update(id, data),
    onMutate: ({ id, data }) => {
      const patch = asCached(data)
      return remembered(key, { kind: 'update', id, patch, atMs: Date.now() }, () =>
        optimistic((tasks) => tasks.map((t) => (t.id === id ? { ...t, ...patch } : t))),
      )
    },
    onError: (error, _vars, context) => {
      forgetRefused(key, context)
      rollback(context, error, 'updateTask')
      onError?.("Changes weren't saved.")
    },
    onSettled,
  })

  const deleteTask = useMutation({
    mutationFn: (id: string) => TaskEntity().delete(id),
    onMutate: (id) =>
      remembered(key, { kind: 'delete', id, atMs: Date.now() }, () =>
        optimistic((tasks) => tasks.filter((t) => t.id !== id)),
      ),
    onError: (error, _id, context) => {
      forgetRefused(key, context)
      rollback(context, error, 'deleteTask')
      onError?.("Task wasn't deleted.")
    },
    onSettled,
  })

  return { createTask, updateTask, deleteTask }
}
