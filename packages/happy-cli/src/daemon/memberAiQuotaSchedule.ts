/**
 * Reports what is left of this member's own Claude and ChatGPT subscriptions to their organization, while the
 * organization has that turned on (aplus specs/member-ai-quota). Studio answers first whether to read at all, so
 * nothing starts on a PC whose organization has it off, and it names the wait until the next question. An organization
 * that also asked for direct usage or typed prompts names the time it did (`usageSince`, `promptsSince`); older
 * conversations are never sent (aplus specs/member-direct-usage, specs/member-direct-prompts).
 */
import { logger } from '@/ui/logger'
import type { LocalAiQuota } from '@/usage/localAiQuota'
import type { LocalAiPrompt } from '@/usage/localAiPrompts'
import type { LocalAiUsageEvent } from '@/usage/localAiUsage'

const REQUEST_TIMEOUT_MS = 15_000
const MINUTE_MS = 60_000
/** After an answer that will not change soon: a Studio without this feature, or a PC it does not accept. */
const REFUSED_WAIT_MS = 60 * MINUTE_MS
const UNAVAILABLE_WAIT_MS = 15 * MINUTE_MS

export type MemberAiQuotaScheduleDeps = {
  /** The daemon's single trusted Studio origin; without one nothing is asked or read. */
  studioOrigin: string | null
  machineId: string
  /** The daemon's machine token; Studio has Happy confirm it owns this machine. */
  bearer(): string
  fetch: typeof fetch
  readers: Array<() => Promise<LocalAiQuota | null>>
  collectUsage(input: { since: number; send: (events: LocalAiUsageEvent[]) => Promise<boolean> }): Promise<void>
  collectPrompts(input: { since: number; send: (prompts: LocalAiPrompt[]) => Promise<boolean> }): Promise<void>
  now?: () => number
}

export function createMemberAiQuotaSchedule(deps: MemberAiQuotaScheduleDeps) {
  const now = deps.now ?? Date.now
  const post = (route: 'due' | 'report' | 'usage' | 'prompts', body: object) => deps.fetch(`${deps.studioOrigin}/api/member-ai-quota/daemon/${route}`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: { Authorization: `Bearer ${deps.bearer()}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  let running: Promise<void> | null = null
  let nextAt = 0

  async function cycle() {
    const response = await post('due', { machineId: deps.machineId })
    if (!response.ok) {
      if (response.status < 500) nextAt = now() + REFUSED_WAIT_MS
      return
    }
    const due = await response.json() as { enabled?: unknown; nextCheckMs?: unknown; usageSince?: unknown; promptsSince?: unknown }
    if (typeof due.nextCheckMs === 'number' && due.nextCheckMs >= MINUTE_MS) nextAt = now() + due.nextCheckMs
    if (due.enabled !== true) return
    // Limits first: Studio names the account of direct usage from them.
    await reportLimits()
    if (typeof due.usageSince === 'number') {
      await deps.collectUsage({ since: due.usageSince, send: async events => {
        const sent = await post('usage', { machineId: deps.machineId, events })
        logger.debug(`[member-ai-quota] ${events.length} direct response(s), ${sent.ok ? 'sent' : `refused ${sent.status}`}`)
        return sent.ok
      } })
    }
    if (typeof due.promptsSince === 'number') {
      await deps.collectPrompts({ since: due.promptsSince, send: async prompts => {
        const sent = await post('prompts', { machineId: deps.machineId, prompts })
        logger.debug(`[member-ai-quota] ${prompts.length} direct prompt(s), ${sent.ok ? 'sent' : `refused ${sent.status}`}`)
        return sent.ok
      } })
    }
  }

  async function reportLimits() {
    const results = await Promise.allSettled(deps.readers.map(read => read()))
    for (const result of results) if (result.status === 'rejected') logger.debug(`[member-ai-quota] read failed: ${(result.reason as Error)?.message}`)
    const readings = results.flatMap(result => result.status === 'fulfilled' && result.value ? [result.value] : [])
    if (!readings.length) return
    const reported = await post('report', { machineId: deps.machineId, readings })
    logger.debug(`[member-ai-quota] ${readings.length} reading(s), ${reported.ok ? 'reported' : `refused ${reported.status}`}`)
  }

  return {
    /** Asks Studio when the last answer's wait is over; a tick while one runs joins it. */
    tick(): Promise<void> {
      if (!deps.studioOrigin) return Promise.resolve()
      if (!running && now() < nextAt) return Promise.resolve()
      running ??= (() => { nextAt = now() + UNAVAILABLE_WAIT_MS; return cycle() })()
        .catch(error => { logger.debug(`[member-ai-quota] cycle failed ${(error as Error)?.name ?? 'error'}`) })
        .finally(() => { running = null })
      return running
    },
  }
}
