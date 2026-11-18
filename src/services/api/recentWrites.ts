/**
 * Saves the server has accepted, laid over a list it may not show them in yet.
 *
 * WHY THIS EXISTS
 *   Every save writes the cache first, then refetches the list once the request
 *   succeeds. Base44 can answer that refetch with the list from *before* the save:
 *   the write was accepted, the read a moment later does not have it yet. The
 *   refetch then overwrote the screen, so a task marked done was back in Start Here
 *   a quarter of a second later, "Remove from today" put the row straight back, and
 *   AI steps vanished as soon as they were saved — with no error, because nothing
 *   failed. Recorded in screen recordings of build 37: gone at 2.12 s, back at 2.38 s.
 *
 *   So each save is remembered until a fetched list shows it, and laid over any list
 *   that does not. A save the server has confirmed cannot be undone by a stale read.
 *
 * Pure: the rows, the saves and the clock are arguments (§2.3).
 */

type Row = { readonly id: string }

export type RecentWrite<T extends Row> =
  | {
      readonly kind: 'update'
      readonly id: string
      readonly patch: Partial<T>
      readonly atMs: number
    }
  | { readonly kind: 'delete'; readonly id: string; readonly atMs: number }
  | { readonly kind: 'create'; readonly row: T; readonly atMs: number }

/**
 * How long a save is laid over fetched lists before the server is trusted anyway.
 *
 * A save normally drops out at the first fetch that shows it. This bounds the case
 * where a field never reads back exactly as it was written (a reformatted date,
 * say), so a change made on another device is not masked for longer than this.
 */
export const WRITE_HOLD_MS = 5 * 60_000

const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The same instant written two ways — "…T09:00:00Z" and "…T09:00:00.000000+00:00". */
const sameInstant = (a: string, b: string): boolean => {
  if (!ISO_DATE_TIME.test(a) || !ISO_DATE_TIME.test(b)) return false
  const left = Date.parse(a)
  return !Number.isNaN(left) && left === Date.parse(b)
}

/**
 * Whether the server holds what was written. A cleared field reads back as null or
 * absent, both of which mean the same thing here; key order does not matter.
 */
export const sameValue = (written: unknown, stored: unknown): boolean => {
  if (written === undefined || written === null) return stored === undefined || stored === null
  if (typeof written === 'string' && typeof stored === 'string') {
    return written === stored || sameInstant(written, stored)
  }
  if (Array.isArray(written)) {
    return (
      Array.isArray(stored) &&
      written.length === stored.length &&
      written.every((item, index) => sameValue(item, stored[index]))
    )
  }
  if (isRecord(written)) {
    if (!isRecord(stored)) return false
    const keys = new Set([...Object.keys(written), ...Object.keys(stored)])
    return [...keys].every((key) => sameValue(written[key], stored[key]))
  }
  return written === stored
}

/** Does the fetched list already show this save? */
const isReflected = <T extends Row>(write: RecentWrite<T>, rows: readonly T[]): boolean => {
  switch (write.kind) {
    case 'update': {
      const row = rows.find((candidate) => candidate.id === write.id)
      if (!row) return false
      const stored = row as unknown as Record<string, unknown>
      return Object.entries(write.patch).every(([field, value]) =>
        sameValue(value, stored[field]),
      )
    }
    case 'delete':
      return !rows.some((candidate) => candidate.id === write.id)
    case 'create':
      return rows.some((candidate) => candidate.id === write.row.id)
    default:
      return assertNever(write)
  }
}

const assertNever = (value: never): never => {
  throw new Error(`Unhandled write: ${JSON.stringify(value)}`)
}

const rowIdOf = <T extends Row>(write: RecentWrite<T>): string =>
  write.kind === 'create' ? write.row.id : write.id

/**
 * The saves still waiting to show up, oldest first.
 *
 * Once a save to a row shows up, every earlier save to that row is settled too: the
 * server applied them in order. Without this, "done" then "undo" would leave "done"
 * waiting forever — the server shows the undo, never the done — and lay it back on.
 */
export const pendingWrites = <T extends Row>(
  writes: readonly RecentWrite<T>[],
  rows: readonly T[],
  nowMs: number,
): readonly RecentWrite<T>[] => {
  const settled = new Set<string>()
  const kept: RecentWrite<T>[] = []
  for (const write of writes.toReversed()) {
    const id = rowIdOf(write)
    const expired = nowMs - write.atMs >= WRITE_HOLD_MS
    if (settled.has(id) || expired) continue
    if (isReflected(write, rows)) settled.add(id)
    else kept.push(write)
  }
  return kept.toReversed()
}

const applyWrite = <T extends Row>(rows: readonly T[], write: RecentWrite<T>): readonly T[] => {
  switch (write.kind) {
    case 'update':
      return rows.map((row) => (row.id === write.id ? { ...row, ...write.patch } : row))
    case 'delete':
      return rows.filter((row) => row.id !== write.id)
    case 'create':
      return rows.some((row) => row.id === write.row.id) ? rows : [write.row, ...rows]
    default:
      return assertNever(write)
  }
}

/**
 * A fetched list with every save it does not show yet laid back on, and the saves
 * still to wait for.
 */
export const reconcile = <T extends Row>(
  rows: readonly T[],
  writes: readonly RecentWrite<T>[],
  nowMs: number,
): { readonly rows: readonly T[]; readonly pending: readonly RecentWrite<T>[] } => {
  const pending = pendingWrites(writes, rows, nowMs)
  return { rows: pending.reduce(applyWrite, rows), pending }
}
