import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'

const request = z.object({
  issuer: z.string().url().max(2048), userId: z.string().min(1).max(128),
  grant: z.string().min(1).max(16384), provider: z.enum(['claude', 'codex']),
}).strict()
const descriptor = z.object({ version: z.literal(1), readOnlyPolicy: z.literal(1).optional(), port: z.number().int().min(1).max(65535), secret: z.string().regex(/^[a-f0-9]{64}$/) })
const record = z.discriminatedUnion('state', [
  z.object({ state: z.literal('on'), at: z.number().finite().nonnegative() }),
  z.object({ state: z.literal('off'), at: z.number().finite().nonnegative(), source: z.literal('disconnect') }),
])
const result = z.object({
  version: z.literal(1), machineId: z.string(), userId: z.string(),
  registrations: z.object({ claude: record.optional(), codex: record.optional() }),
})
const refusal = z.enum(['personal-ai-not-signed-in', 'personal-ai-signed-out', 'personal-ai-wrong-pc',
  'personal-ai-replayed', 'personal-ai-forbidden', 'personal-ai-invalid', 'personal-ai-bridge-unavailable'])

// Desktop verifies the single-use grant and owns the registry. Return only the decision.
export async function checkPersonalAiPolicy(raw: unknown, machineId: string) {
  const parsed = request.safeParse(raw)
  if (!parsed.success) return { status: 'invalid' }
  const { provider, ...input } = parsed.data
  let bridge
  try {
    bridge = descriptor.parse(JSON.parse(await readFile(join(homedir(), '.aplus', 'personal-ai-registration-bridge.json'), 'utf8')))
    // Older bridges ignore readOnly. Do not send a grant to one through a read RPC.
    if (bridge.readOnlyPolicy !== 1) return { status: 'legacy' }
  } catch (error) {
    return { status: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'invalid' }
  }
  try {
    const response = await fetch(`http://127.0.0.1:${bridge.port}/registry`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/json', 'X-Saycode-Bridge': bridge.secret },
      body: JSON.stringify({ ...input, readOnly: true }),
    })
    const body = await response.json() as { error?: unknown } | null
    if (!response.ok) return { status: refusal.safeParse(body?.error).data ?? 'invalid' }
    const data = result.parse(body)
    if (data.userId !== input.userId || data.machineId !== machineId) return { status: 'invalid' }
    return { status: data.registrations[provider]?.state === 'off' ? 'disabled' : 'allowed' }
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') return { status: 'timeout' }
    return { status: error instanceof TypeError ? 'unreachable' : 'invalid' }
  }
}
