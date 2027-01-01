import { describe, expect, it } from 'vitest'

import { createUsageLimitHolds, USAGE_LIMIT_HOLD_MAX_MS } from './usageLimitHolds'

const HOUR = 60 * 60_000
const START = 1_700_000_000_000

function harness(options: { account?: string | null } = {}) {
  const h = { now: START, account: options.account === undefined ? '민수@example.com' : options.account }
  const holds = createUsageLimitHolds({ readAccount: async () => h.account, now: () => h.now })
  return { h, holds }
}

describe('usage limit holds', () => {
  it('holds a conversation until its limit resets', async () => {
    const { h, holds } = harness()
    holds.report('session-1', (START + 2 * HOUR) / 1000)
    expect(await holds.held('session-1')).not.toBeNull()
    expect(await holds.held('session-2')).toBeNull()
    h.now += 2 * HOUR
    expect(await holds.held('session-1')).toBeNull()
  })

  it('checks a long limit again after a while instead of trusting a reset days away', async () => {
    const { h, holds } = harness()
    holds.report('session-1', (START + 100 * HOUR) / 1000)
    h.now += USAGE_LIMIT_HOLD_MAX_MS - 1
    expect(await holds.held('session-1')).not.toBeNull()
    h.now += 1
    expect(await holds.held('session-1')).toBeNull()
  })

  it('lets go as soon as the conversation answers again or the PC signs in to another account', async () => {
    const { h, holds } = harness()
    holds.report('session-1', (START + HOUR) / 1000)
    holds.report('session-1', null)
    expect(await holds.held('session-1')).toBeNull()

    holds.report('session-1', (START + HOUR) / 1000)
    h.account = 'other@example.com'
    expect(await holds.held('session-1')).toBeNull()
    // Signing back in does not revive it: the next run finds out by itself.
    h.account = '민수@example.com'
    expect(await holds.held('session-1')).toBeNull()
  })

  it('holds nothing it cannot tie to an account or that already passed', async () => {
    const unknown = harness({ account: null })
    unknown.holds.report('session-1', (START + HOUR) / 1000)
    expect(await unknown.holds.held('session-1')).toBeNull()

    const { holds } = harness()
    holds.report('session-1', (START - 1000) / 1000)
    expect(await holds.held('session-1')).toBeNull()
  })

  it('answers whether a conversation just hit a limit without waiting for the account', () => {
    const { holds } = harness({ account: null })
    holds.report('session-1', (START + HOUR) / 1000)
    expect(holds.hitLimit('session-1')).toBe(true)
    expect(holds.hitLimit('session-2')).toBe(false)
  })

  it('is told apart per schedule, so each records its first skipped run', async () => {
    const { holds } = harness()
    holds.report('session-1', (START + HOUR) / 1000)
    const hold = (await holds.held('session-1'))!
    expect(hold.recorded('automation-1')).toBe(false)
    hold.markRecorded('automation-1')
    expect((await holds.held('session-1'))!.recorded('automation-1')).toBe(true)
    expect((await holds.held('session-1'))!.recorded('automation-2')).toBe(false)
  })
})
