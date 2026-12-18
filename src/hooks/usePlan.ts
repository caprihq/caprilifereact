import { useCallback, useEffect, useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { setPlanProperty } from '@/services'
import { base44 } from '@/services/api'
import { recordWrite } from '@/services/api/recentWritesStore'
import { useCurrentUser } from '@/services/api'
import { queryKeys } from '@/services/api'
import type { Plan, User } from '@/types/entities'
import type { Feature } from '@/config'
import { hasAccess as hasAccessFor, isLapsed, isPaidPlan, labelFor } from '@/config'
import { logWarn } from '@/utils'

/**
 * The user's plan and what it unlocks.
 *
 * `plan` is never written from the client. It is set server-side by the
 * RevenueCat webhook (base44/functions/syncSubscription); the client only
 * reads it, and asks the backend to reconcile against RevenueCat when it
 * suspects drift — after a purchase, or on launch.
 */
/**
 * The stored subscription end already checked this launch. Many screens use this
 * hook at once; without it each would ask RevenueCat about the same lapsed plan.
 */
let checkedExpiry: number | null = null

export const usePlan = () => {
  const queryClient = useQueryClient()
  const { data: user, isLoading } = useCurrentUser()
  const plan: Plan = user?.plan ?? 'free'

  const hasAccess = useCallback(
    (feature: Feature) => (isLoading ? false : hasAccessFor(plan, feature)),
    [plan, isLoading],
  )

  /**
   * Ask the backend to re-check RevenueCat and repair `user.plan` if it has
   * drifted — the self-healing path for a missed webhook or a restore on a
   * new device.
   */
  const refreshPlan = useCallback(async (): Promise<Plan> => {
    try {
      const result = (await base44.functions.invoke('reconcileEntitlement', {})) as {
        data?: { plan?: Plan }
      }
      const next = result.data?.plan ?? plan
      // So an upgrade is visible in the reports from now, not from the next launch.
      setPlanProperty(next)
      // The server has just written it. Shown at once, and kept if the reload below is
      // answered from before the write — a purchase must not leave features locked.
      if (user && result.data?.plan) {
        recordWrite<User>(queryKeys.currentUser, {
          kind: 'update',
          id: user.id,
          patch: { plan: next },
          atMs: Date.now(),
        })
        queryClient.setQueryData<User>(queryKeys.currentUser, (old) =>
          old ? { ...old, plan: next } : old,
        )
      }
      await queryClient.invalidateQueries({ queryKey: queryKeys.currentUser })
      return next
    } catch (error) {
      logWarn('[plan] reconcile failed, keeping the known plan', error)
      return plan
    }
  }, [plan, queryClient, user])

  // A paid plan past its stored end: ask RevenueCat, which repairs it either way —
  // renewed (the webhook was late) or expired (the EXPIRATION event never came).
  const expiresAt = user?.subscription_expires_at
  useEffect(() => {
    if (expiresAt === undefined || expiresAt === checkedExpiry) return
    if (!isLapsed(plan, expiresAt, Date.now())) return
    checkedExpiry = expiresAt
    void refreshPlan()
  }, [plan, expiresAt, refreshPlan])

  return useMemo(
    () => ({
      plan,
      planLabel: labelFor(plan),
      isPaid: isPaidPlan(plan),
      isLoading,
      hasAccess,
      refreshPlan,
    }),
    [plan, isLoading, hasAccess, refreshPlan],
  )
}
