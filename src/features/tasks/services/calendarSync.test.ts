import { RESWEEP_MS, syncAfter } from './calendarSync'

/**
 * A save is synced to Google Calendar once it lands, and swept again shortly after:
 * the server reads the tasks back, and a read made just after a save can still hold
 * the data from before it.
 */

const mockInvoke = jest.fn<Promise<unknown>, unknown[]>()

jest.mock('@/services/api', () => ({
  base44: { functions: { invoke: (...args: unknown[]) => mockInvoke(...args) } },
}))
jest.mock('@/utils', () => ({ diag: jest.fn(), logWarn: jest.fn() }))

beforeEach(() => {
  jest.useFakeTimers()
  mockInvoke.mockReset()
  mockInvoke.mockResolvedValue({ data: { synced: 1 } })
})

afterEach(() => {
  jest.useRealTimers()
})

it('syncs once the save lands, then sweeps again shortly after', async () => {
  syncAfter(Promise.resolve())
  await jest.advanceTimersByTimeAsync(0)

  expect(mockInvoke).toHaveBeenCalledTimes(1)
  expect(mockInvoke).toHaveBeenCalledWith('syncTasksToCalendar', {})

  await jest.advanceTimersByTimeAsync(RESWEEP_MS)

  expect(mockInvoke).toHaveBeenCalledTimes(2)
})

it('does not sync a save that failed', async () => {
  syncAfter(Promise.reject(new Error('403')))
  await jest.advanceTimersByTimeAsync(RESWEEP_MS)

  expect(mockInvoke).not.toHaveBeenCalled()
})
