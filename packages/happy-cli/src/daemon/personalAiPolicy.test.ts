import { afterEach, expect, it, vi } from 'vitest'
import { checkPersonalAiPolicy } from './personalAiPolicy'

vi.mock('node:fs/promises', () => ({ readFile: async () => JSON.stringify({ version: 1, port: 5432, secret: 'a'.repeat(64) }) }))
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
