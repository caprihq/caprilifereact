import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react-native'

import { clearRecentWrites } from '@/services/api/recentWritesStore'
import type { Task } from '@/types/entities'
import { useTasks } from './taskQueries'
import { useTaskCrud } from './useTaskCrud'

/**
 * The build 37 report: "Mark done" and "Remove from today" both visibly worked, then
 * undid themselves a quarter of a second later with no error, and AI steps vanished
 * as soon as they were saved. The save succeeded; the refetch after it was answered
 * with the list from before the save. These replay that sequence end to end.
 */

const mockUpdate = jest.fn<Promise<Task>, [string, Partial<Task>]>()
const mockFilterAll = jest.fn<Promise<Task[]>, []>()

jest.mock('@/services/api/entities', () => ({
  TaskEntity: () => ({ update: mockUpdate, create: jest.fn(), delete: jest.fn() }),
  CommitmentEntity: jest.fn(),
  UserEntity: jest.fn(),
  AIUsageLogEntity: jest.fn(),
  FocusTimeEntity: jest.fn(),
  filterAll: () => mockFilterAll(),
}))

jest.mock('@/services/api/base44Client', () => ({
  base44: {},
  applyToken: jest.fn(),
  httpStatusOf: jest.fn(),
  isAuthFailure: jest.fn(),
}))

jest.mock('@/services', () => ({ reportError: jest.fn() }))

const EMAIL = 'jenn@example.com'
const OPEN: Task = { id: 'a', title: 'Test Capri', status: 'pending' }

const wrapper =
  (client: QueryClient) =>
  ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )

const renderTasks = async () => {
  const client = new QueryClient({
    // No garbage-collection timers left running after the test.
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  })
  const onError = jest.fn()
  const rendered = await renderHook(
    () => ({ query: useTasks(EMAIL), crud: useTaskCrud(EMAIL, onError) }),
    { wrapper: wrapper(client) },
  )
  await waitFor(() => {
    expect(rendered.result.current.query.data).toHaveLength(1)
  })
  return { ...rendered, onError }
}

beforeEach(() => {
  mockUpdate.mockReset()
  mockFilterAll.mockReset()
  clearRecentWrites()
})

it('keeps a task done when the refetch after the save is stale', async () => {
  // Every read answers with the list from before the save, as Base44 did.
  mockFilterAll.mockResolvedValue([OPEN])
  mockUpdate.mockResolvedValue({ ...OPEN, status: 'completed' })
  const { result, onError } = await renderTasks()

  await act(() => {
    result.current.crud.updateTask.mutate({ id: 'a', data: { status: 'completed' } })
  })

  await waitFor(() => {
    expect(mockFilterAll).toHaveBeenCalledTimes(2)
  })
  await waitFor(() => {
    expect(result.current.query.isFetching).toBe(false)
  })
  expect(result.current.query.data?.[0]?.status).toBe('completed')
  expect(onError).not.toHaveBeenCalled()
})

it('keeps a task off today when the refetch still has its time', async () => {
  const booked = { ...OPEN, due_date: '2026-11-17T18:25:00.000Z' } as Task
  mockFilterAll.mockResolvedValue([booked])
  mockUpdate.mockResolvedValue(OPEN)
  const { result } = await renderTasks()

  await act(() => {
    result.current.crud.updateTask.mutate({ id: 'a', data: { due_date: null } })
  })

  await waitFor(() => {
    expect(mockFilterAll).toHaveBeenCalledTimes(2)
  })
  await waitFor(() => {
    expect(result.current.query.isFetching).toBe(false)
  })
  expect(result.current.query.data?.[0]?.due_date).toBeUndefined()
})

it('still rolls back, and stays rolled back, when the server refuses the save', async () => {
  mockFilterAll.mockResolvedValue([OPEN])
  mockUpdate.mockRejectedValue(new Error('403'))
  const { result, onError } = await renderTasks()

  await act(() => {
    result.current.crud.updateTask.mutate({ id: 'a', data: { status: 'completed' } })
  })

  await waitFor(() => {
    expect(onError).toHaveBeenCalledWith("Changes weren't saved.")
  })
  await waitFor(() => {
    expect(result.current.query.isFetching).toBe(false)
  })
  // A refused save must not be laid over later lists either.
  expect(result.current.query.data?.[0]?.status).toBe('pending')
})
