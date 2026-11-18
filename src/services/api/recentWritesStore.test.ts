import type { RecentWrite } from './recentWrites'
import { clearRecentWrites, forgetWrite, recordWrite, settleRows } from './recentWritesStore'

type Row = { readonly id: string; readonly status?: string }

const NOW = Date.UTC(2026, 10, 17, 15, 0)
const KEY = ['tasks', 'jenn@example.com'] as const
const OTHER = ['tasks', 'ky@example.com'] as const

const done: RecentWrite<Row> = {
  kind: 'update',
  id: 'a',
  patch: { status: 'completed' },
  atMs: NOW,
}

afterEach(() => {
  clearRecentWrites()
})

describe('recentWritesStore', () => {
  it('lays a recorded save over every stale list until one shows it', () => {
    recordWrite(KEY, done)

    expect(settleRows<Row>(KEY, [{ id: 'a', status: 'pending' }], NOW)).toEqual([
      { id: 'a', status: 'completed' },
    ])
    expect(settleRows<Row>(KEY, [{ id: 'a', status: 'pending' }], NOW)).toEqual([
      { id: 'a', status: 'completed' },
    ])

    // Shown once, then forgotten: a later change from elsewhere is not overridden.
    settleRows<Row>(KEY, [{ id: 'a', status: 'completed' }], NOW)
    expect(settleRows<Row>(KEY, [{ id: 'a', status: 'pending' }], NOW)).toEqual([
      { id: 'a', status: 'pending' },
    ])
  })

  it('never lays one account’s saves over another’s list', () => {
    recordWrite(KEY, done)

    expect(settleRows<Row>(OTHER, [{ id: 'a', status: 'pending' }], NOW)).toEqual([
      { id: 'a', status: 'pending' },
    ])
  })

  it('drops a save the server refused', () => {
    recordWrite(KEY, done)
    forgetWrite(KEY, done)

    expect(settleRows<Row>(KEY, [{ id: 'a', status: 'pending' }], NOW)).toEqual([
      { id: 'a', status: 'pending' },
    ])
  })

  it('drops everything when the session ends', () => {
    recordWrite(KEY, done)
    clearRecentWrites()

    expect(settleRows<Row>(KEY, [{ id: 'a', status: 'pending' }], NOW)).toEqual([
      { id: 'a', status: 'pending' },
    ])
  })
})
