import type { QueryKey } from '@tanstack/react-query'

import { reconcile } from './recentWrites'
import type { RecentWrite } from './recentWrites'

/**
 * The saves each cached list is waiting to see — the state half of `recentWrites`.
 *
 * Keyed by query key, which already carries the user's email, so one account's
 * saves can never be laid over another's list. Memory only: a save from a previous
 * launch has long since reached the server, or failed and been rolled back.
 */

type Row = { readonly id: string }

let ledgers: ReadonlyMap<string, readonly RecentWrite<Row>[]> = new Map()

const ledgerKey = (key: QueryKey): string => JSON.stringify(key)

const ledgerOf = <T extends Row>(key: QueryKey): readonly RecentWrite<T>[] =>
  (ledgers.get(ledgerKey(key)) ?? []) as readonly RecentWrite<T>[]

const setLedger = <T extends Row>(key: QueryKey, writes: readonly RecentWrite<T>[]): void => {
  const next = new Map(ledgers)
  if (writes.length > 0) next.set(ledgerKey(key), writes)
  else next.delete(ledgerKey(key))
  ledgers = next
}

/**
 * Remember a save, from the moment it is made rather than when it succeeds: a fetch
 * that lands while the request is still in flight is just as stale.
 */
export const recordWrite = <T extends Row>(key: QueryKey, write: RecentWrite<T>): void => {
  setLedger(key, [...ledgerOf<T>(key), write])
}

/** Forget a save the server refused; the rollback has already put the list back. */
export const forgetWrite = <T extends Row>(key: QueryKey, write: RecentWrite<T>): void => {
  setLedger(
    key,
    ledgerOf<T>(key).filter((entry) => entry !== write),
  )
}

/**
 * A freshly fetched list, with the saves it does not show yet laid back on. Every
 * read of a list that is saved optimistically goes through here.
 */
export const settleRows = <T extends Row>(
  key: QueryKey,
  rows: readonly T[],
  nowMs: number,
): readonly T[] => {
  const settled = reconcile(rows, ledgerOf<T>(key), nowMs)
  setLedger(key, settled.pending)
  return settled.rows
}

/** Drop every remembered save. Called when a session ends, with the query cache. */
export const clearRecentWrites = (): void => {
  ledgers = new Map()
}
