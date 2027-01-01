import { afterEach, expect, it, vi } from 'vitest'
import { checkPersonalAiPolicy } from './personalAiPolicy'

const descriptor = vi.hoisted(() => ({ version: 1, port: 5432, secret: 'a'.repeat(64) }))
const readFile = vi.hoisted(() => vi.fn(async () => JSON.stringify({ ...descriptor, readOnlyPolicy: 1 })))
vi.mock('node:fs/promises', () => ({ readFile }))
afterEach(() => vi.unstubAllGlobals())
const request = { issuer: 'https://example.test', userId: 'me', grant: 'ticket', provider: 'claude' }
it.each([
  [{}, 'allowed'],
  [{ claude: { state: 'off', source: 'disconnect', at: 1 } }, 'disabled'],
  [{ claude: { state: 'off' } }, 'invalid'],
  [null, 'invalid'],
])('checks only authenticated, well-formed registrations %j', async (registrations, status) => {
  vi.stubGlobal('fetch', async () => Response.json({ version: 1, machineId: 'pc', userId: 'me', registrations }))
  expect(await checkPersonalAiPolicy(request, 'pc')).toEqual({ status })
  expect(await checkPersonalAiPolicy(request, 'another')).toEqual({ status: 'invalid' })
})
it('keeps only the public reason for a bridge refusal', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ error: 'personal-ai-not-signed-in', detail: 'private' }, { status: 403 }))
  expect(await checkPersonalAiPolicy(request, 'pc')).toEqual({ status: 'personal-ai-not-signed-in' })
})

it('never forwards a ticket to a Desktop that cannot enforce read-only requests', async () => {
  readFile.mockResolvedValueOnce(JSON.stringify(descriptor))
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  expect(await checkPersonalAiPolicy(request, 'pc')).toEqual({ status: 'legacy' })
  expect(fetch).not.toHaveBeenCalled()
})
it('forces read-only operation regardless of caller input', async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ error: 'personal-ai-forbidden' }, { status: 403 }))
  vi.stubGlobal('fetch', fetch)
  await checkPersonalAiPolicy(request, 'pc')
  expect(JSON.parse(String(fetch.mock.calls[0][1].body))).toMatchObject({ readOnly: true })
  expect(await checkPersonalAiPolicy({ ...request, readOnly: false }, 'pc')).toEqual({ status: 'invalid' })
  expect(fetch).toHaveBeenCalledOnce()
})
