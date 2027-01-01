import { describe, expect, it, vi } from 'vitest'
import type { LocalAiPrompt } from '@/usage/localAiPrompts'
import type { LocalAiUsageEvent } from '@/usage/localAiUsage'
import { createMemberAiQuotaSchedule } from './memberAiQuotaSchedule'

const MINUTE = 60_000
const reading = { provider: 'openai' as const, accountEmail: 'lee@example.com', planTier: 'chatgpt:plus', fiveHour: null, weekly: { usedPercent: 83, resetsAt: null }, weeklyShares: [] }
const usageEvent: LocalAiUsageEvent = { tool: 'claude', id: 'msg_1', session: 's-1', at: 1, model: null, input: 1, output: 2, cacheRead: 3, cacheWrite: 4 }
const typedPrompt: LocalAiPrompt = { tool: 'codex', id: 'item-1', session: 'c-1', at: 1, text: '배포 로그 정리해줘' }

function setup(answers: { due?: () => Response; usage?: () => Response; readers?: Array<() => Promise<typeof reading | null>> } = {}) {
  let now = 0
  const requests: Array<{ url: string; body: Record<string, unknown>; authorization: string | null }> = []
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), body: JSON.parse(String(init?.body)), authorization: new Headers(init?.headers).get('authorization') })
    if (String(url).endsWith('/due')) return answers.due?.() ?? Response.json({ version: 1, enabled: true, nextCheckMs: 15 * MINUTE })
    if (String(url).endsWith('/usage')) return answers.usage?.() ?? Response.json({ version: 1, accepted: 1 })
    return Response.json({ version: 1, recorded: 1 })
  }) as unknown as typeof globalThis.fetch
  const taken: boolean[] = []
  const collectUsage = vi.fn(async ({ send }: { since: number; send: (events: LocalAiUsageEvent[]) => Promise<boolean> }) => { taken.push(await send([usageEvent])) })
  const collectPrompts = vi.fn(async ({ send }: { since: number; send: (prompts: LocalAiPrompt[]) => Promise<boolean> }) => { taken.push(await send([typedPrompt])) })
  const read = vi.fn(async () => reading as typeof reading | null)
  const schedule = createMemberAiQuotaSchedule({ studioOrigin: 'https://studio.test', machineId: 'pc-a', bearer: () => 'machine-token', fetch,
    readers: answers.readers ?? [read], collectUsage, collectPrompts, now: () => now })
  return { schedule, requests, read, fetch, collectUsage, collectPrompts, taken, advance: (ms: number) => { now += ms } }
}
const paths = (requests: Array<{ url: string }>) => requests.map(request => request.url.split('/daemon/')[1])

describe('member AI quota schedule (aplus specs/member-ai-quota)', () => {
  it('reads and reports when the organization turned it on, then waits as long as Studio says', async () => {
    const { schedule, requests, read, advance } = setup()
    await schedule.tick()
    expect(requests).toEqual([
      { url: 'https://studio.test/api/member-ai-quota/daemon/due', body: { machineId: 'pc-a' }, authorization: 'Bearer machine-token' },
      { url: 'https://studio.test/api/member-ai-quota/daemon/report', body: { machineId: 'pc-a', readings: [reading] }, authorization: 'Bearer machine-token' },
    ])
    advance(14 * MINUTE)
    await schedule.tick()
    expect(read).toHaveBeenCalledTimes(1)
    advance(MINUTE)
    await schedule.tick()
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('starts no reader while the organization has it off', async () => {
    const { schedule, requests, read } = setup({ due: () => Response.json({ version: 1, enabled: false, nextCheckMs: 30 * MINUTE }) })
    await schedule.tick()
    expect(read).not.toHaveBeenCalled()
    expect(paths(requests)).toEqual(['due'])
  })

  it('asks a Studio without this feature once an hour', async () => {
    const { schedule, requests, advance } = setup({ due: () => new Response('not found', { status: 404 }) })
    await schedule.tick()
    advance(59 * MINUTE)
    await schedule.tick()
    expect(requests).toHaveLength(1)
    advance(MINUTE)
    await schedule.tick()
    expect(requests).toHaveLength(2)
  })

  it('reports what it could read when one tool fails, and nothing when none answered', async () => {
    const failing = async () => { throw new Error('not installed') }
    const partial = setup({ readers: [failing, async () => reading] })
    await partial.schedule.tick()
    expect(partial.requests[1].body.readings).toEqual([reading])
    const none = setup({ readers: [failing, async () => null] })
    await none.schedule.tick()
    expect(paths(none.requests)).toEqual(['due'])
  })

  it('does nothing without a trusted Studio origin, runs one cycle at a time and survives a failed request', async () => {
    const fetch = vi.fn(async () => { throw new Error('offline') }) as unknown as typeof globalThis.fetch
    await createMemberAiQuotaSchedule({ studioOrigin: null, machineId: 'pc-a', bearer: () => 't', fetch, readers: [], collectUsage: async () => {}, collectPrompts: async () => {} }).tick()
    expect(fetch).not.toHaveBeenCalled()
    await expect(createMemberAiQuotaSchedule({ studioOrigin: 'https://studio.test', machineId: 'pc-a', bearer: () => 't', fetch, readers: [], collectUsage: async () => {}, collectPrompts: async () => {} }).tick()).resolves.toBeUndefined()
    const { schedule, requests } = setup()
    await Promise.all([schedule.tick(), schedule.tick()])
    expect(paths(requests)).toEqual(['due', 'report'])
  })

  it('sends direct usage after the remaining limits, only since the organization asked for it', async () => {
    const { schedule, requests, collectUsage, taken } = setup({ due: () => Response.json({ version: 1, enabled: true, nextCheckMs: 15 * MINUTE, usageSince: 1_000 }) })
    await schedule.tick()
    expect(collectUsage).toHaveBeenCalledWith({ since: 1_000, send: expect.any(Function) })
    expect(paths(requests)).toEqual(['due', 'report', 'usage'])
    expect(requests[2].body).toEqual({ machineId: 'pc-a', events: [usageEvent] })
    expect(taken).toEqual([true])
  })

  it('reads no session record when the organization only asked for the remaining limits', async () => {
    const { schedule, collectUsage, collectPrompts } = setup({ due: () => Response.json({ version: 1, enabled: true, nextCheckMs: 15 * MINUTE, usageSince: null, promptsSince: null }) })
    await schedule.tick()
    expect(collectUsage).not.toHaveBeenCalled()
    expect(collectPrompts).not.toHaveBeenCalled()
  })

  it('sends typed prompts only when the organization asked for them, with or without direct usage', async () => {
    const { schedule, requests, collectUsage, collectPrompts, taken } = setup({ due: () => Response.json({ version: 1, enabled: true, nextCheckMs: 15 * MINUTE, usageSince: null, promptsSince: 2_000 }) })
    await schedule.tick()
    expect(collectUsage).not.toHaveBeenCalled()
    expect(collectPrompts).toHaveBeenCalledWith({ since: 2_000, send: expect.any(Function) })
    expect(paths(requests)).toEqual(['due', 'report', 'prompts'])
    expect(requests[2].body).toEqual({ machineId: 'pc-a', prompts: [typedPrompt] })
    expect(taken).toEqual([true])
  })

  it('collects direct usage also when no remaining limit could be read, and keeps what Studio refused', async () => {
    const { schedule, requests, taken } = setup({ readers: [async () => null], usage: () => new Response('no', { status: 403 }),
      due: () => Response.json({ version: 1, enabled: true, nextCheckMs: 15 * MINUTE, usageSince: 1_000 }) })
    await schedule.tick()
    expect(paths(requests)).toEqual(['due', 'usage'])
    expect(taken).toEqual([false])
  })
})
