/**
 * Scheduled runs wait out a used-up Claude login instead of failing on every occurrence
 * (Saycode specs/scheduled-usage-limit-hold).
 *
 * A session on this PC's own login tells the daemon when the provider refused its turn for a usage
 * limit, and when that limit resets (a structured `rate_limit_event`, never answer text). Until then,
 * a schedule whose conversation that was does not start another run.
 *
 * The hold belongs to the login it was observed on: signing in to another account ends it. It is also
 * capped, because a weekly limit can be lifted early and nothing announces that; the run after the cap
 * finds out by itself. Kept in memory: a daemon restart costs one more refused run at most.
 */
/** The closed code of a held occurrence, and the cause a messenger alert names. */
export const USAGE_LIMIT_FAILURE = 'USAGE_LIMIT'
export const USAGE_LIMIT_HOLD_MAX_MS = 6 * 60 * 60_000
const HOLDS_MAX = 500

export interface UsageLimitHold {
  /** Whether this schedule already put its first held occurrence in its history. */
  recorded(automationId: string): boolean
  markRecorded(automationId: string): void
}

export function createUsageLimitHolds(deps: {
  /** The Claude login in use, or null when there is none to compare. */
  readAccount(): Promise<string | null>
  now(): number
}) {
  const holds = new Map<string, { until: number; account: Promise<string | null>; recorded: Set<string> }>()
  const readAccount = () => deps.readAccount().catch(() => null)
  const live = (sessionId: string) => {
    const hold = holds.get(sessionId)
    if (hold && hold.until <= deps.now()) {
      holds.delete(sessionId)
      return undefined
    }
    return hold
  }
  return {
    /** `resetsAt` in epoch seconds, as the session protocol carries it; null when a turn completed. */
    report(sessionId: string, resetsAt: number | null): void {
      holds.delete(sessionId)
      if (resetsAt === null) return
      const until = Math.min(resetsAt * 1000, deps.now() + USAGE_LIMIT_HOLD_MAX_MS)
      if (until <= deps.now()) return
      if (holds.size >= HOLDS_MAX) holds.delete(holds.keys().next().value!)
      holds.set(sessionId, { until, account: readAccount(), recorded: new Set() })
    },
    hitLimit: (sessionId: string): boolean => live(sessionId) !== undefined,
    async held(sessionId: string): Promise<UsageLimitHold | null> {
      const hold = live(sessionId)
      if (!hold) return null
      const [observed, current] = await Promise.all([hold.account, readAccount()])
      if (observed === null || observed !== current) {
        if (holds.get(sessionId) === hold) holds.delete(sessionId)
        return null
      }
      return {
        recorded: (automationId) => hold.recorded.has(automationId),
        markRecorded: (automationId) => { hold.recorded.add(automationId) },
      }
    },
  }
}
