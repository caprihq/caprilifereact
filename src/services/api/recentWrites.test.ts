import { WRITE_HOLD_MS, pendingWrites, reconcile, sameValue } from './recentWrites'
import type { RecentWrite } from './recentWrites'

type Row = {
  readonly id: string
  readonly status?: string
  readonly due_date?: string | null | undefined
  readonly subtasks?: readonly { readonly id: string; readonly title: string }[]
}

const NOW = Date.UTC(2026, 10, 17, 15, 0)

const update = (id: string, patch: Partial<Row>, atMs = NOW): RecentWrite<Row> => ({
  kind: 'update',
  id,
  patch,
  atMs,
})

describe('reconcile', () => {
  it('lays a save back over a list fetched from before it', () => {
    // The bug, as recorded: marked done, refetched, and the old list came back.
    const stale: Row[] = [{ id: 'a', status: 'pending' }]

    const result = reconcile(stale, [update('a', { status: 'completed' })], NOW + 300)

    expect(result.rows).toEqual([{ id: 'a', status: 'completed' }])
    expect(result.pending).toHaveLength(1)
  })

  it('forgets a save once the server shows it', () => {
    const fresh: Row[] = [{ id: 'a', status: 'completed' }]

    const result = reconcile(fresh, [update('a', { status: 'completed' })], NOW + 300)

    expect(result.rows).toEqual(fresh)
    expect(result.pending).toEqual([])
  })

  it('keeps a cleared schedule cleared, and reads null and absent as the same', () => {
    // "Remove from today": the cache models a cleared field as absent.
    const write = update('a', { due_date: undefined })

    expect(reconcile([{ id: 'a', due_date: '2026-11-17' }], [write], NOW).rows).toEqual([
      { id: 'a', due_date: undefined },
    ])
    expect(reconcile([{ id: 'a', due_date: null }], [write], NOW).pending).toEqual([])
    expect(reconcile([{ id: 'a' }], [write], NOW).pending).toEqual([])
  })

  it('keeps AI steps that a stale list does not have yet', () => {
    const steps = [{ id: 's1', title: 'Clear the shelves' }]

    const result = reconcile([{ id: 'a' }], [update('a', { subtasks: steps })], NOW)

    expect(result.rows).toEqual([{ id: 'a', subtasks: steps }])
  })

  it('keeps a deleted row out until the server drops it', () => {
    const write: RecentWrite<Row> = { kind: 'delete', id: 'a', atMs: NOW }

    expect(reconcile([{ id: 'a' }, { id: 'b' }], [write], NOW).rows).toEqual([{ id: 'b' }])
    expect(reconcile([{ id: 'b' }], [write], NOW).pending).toEqual([])
  })

  it('keeps a new row in until the server lists it', () => {
    const write: RecentWrite<Row> = { kind: 'create', row: { id: 'new' }, atMs: NOW }

    expect(reconcile([{ id: 'b' }], [write], NOW).rows).toEqual([{ id: 'new' }, { id: 'b' }])
    expect(reconcile([{ id: 'new' }, { id: 'b' }], [write], NOW).rows).toEqual([
      { id: 'new' },
      { id: 'b' },
    ])
  })

  it('applies saves to the same row in the order they were made', () => {
    const done = update('a', { status: 'completed' }, NOW)
    const undone = update('a', { status: 'pending' }, NOW + 1_000)

    expect(
      reconcile([{ id: 'a', status: 'completed' }], [done, undone], NOW + 2_000).rows,
    ).toEqual([{ id: 'a', status: 'pending' }])
  })

  it('trusts the server again once the hold has passed', () => {
    const result = reconcile(
      [{ id: 'a', status: 'pending' }],
      [update('a', { status: 'completed' })],
      NOW + WRITE_HOLD_MS,
    )

    expect(result.rows).toEqual([{ id: 'a', status: 'pending' }])
    expect(result.pending).toEqual([])
  })

  it('does not invent a row an update was meant for', () => {
    expect(reconcile([{ id: 'b' }], [update('a', { status: 'completed' })], NOW).rows).toEqual([
      { id: 'b' },
    ])
  })
})

describe('pendingWrites', () => {
  it('settles every earlier save to a row once a later one shows up', () => {
    // Done, then undo. The server shows the undo and will never show the done; left
    // waiting, the done would be laid back on and the task would complete itself.
    const done = update('a', { status: 'completed' }, NOW)
    const undone = update('a', { status: 'pending' }, NOW + 1_000)

    expect(
      pendingWrites([done, undone], [{ id: 'a', status: 'pending' }], NOW + 2_000),
    ).toEqual([])
  })

  it('leaves other rows waiting', () => {
    const a = update('a', { status: 'completed' })
    const b = update('b', { status: 'completed' })

    expect(
      pendingWrites(
        [a, b],
        [
          { id: 'a', status: 'completed' },
          { id: 'b', status: 'pending' },
        ],
        NOW,
      ),
    ).toEqual([b])
  })
})

describe('sameValue', () => {
  it('matches one instant written two ways', () => {
    expect(sameValue('2026-11-17T15:00:00.000Z', '2026-11-17T15:00:00.000000+00:00')).toBe(true)
    expect(sameValue('2026-11-17T15:00:00.000Z', '2026-11-17T16:00:00.000Z')).toBe(false)
  })

  it('ignores key order and treats null like absent inside objects', () => {
    expect(sameValue({ id: 's', title: 'x', note: null }, { title: 'x', id: 's' })).toBe(true)
    expect(sameValue({ id: 's', title: 'x' }, { id: 's', title: 'y' })).toBe(false)
  })

  it('compares lists item by item', () => {
    expect(sameValue([1, 2], [1, 2])).toBe(true)
    expect(sameValue([1, 2], [2, 1])).toBe(false)
    expect(sameValue([1], 'x')).toBe(false)
  })

  it('does not read plain text as a date', () => {
    expect(sameValue('pending', 'completed')).toBe(false)
  })
})
