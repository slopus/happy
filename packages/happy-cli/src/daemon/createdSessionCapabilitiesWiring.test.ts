/**
 * Saycode specs/chat-response-wait Phase 4 — a session the daemon creates exists before its process does, and a
 * client may write the first message in that gap. `capabilitiesBeforeStart` has its own test; this one sees that the
 * daemon puts its answer on those sessions. run.ts is one closure that cannot be called alone, so the source is read:
 * without the line every other test still passes.
 */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

describe('metadata of a session the daemon creates before its child starts', () => {
  it('carries what the child will advertise, for the agent that child runs', async () => {
    const source = await readFile(fileURLToPath(new URL('./run.ts', import.meta.url)), 'utf8')
    const start = source.indexOf('const daemonCreatedSessionMetadata = (options: SpawnSessionOptions): Metadata => (')
    expect(start).toBeGreaterThan(0)
    const body = source.slice(start, source.indexOf('const persistDaemonCreatedSession', start))

    // The same default as the flavor it records and the command it starts (resolveRegularSpawnAgentArgs).
    expect(body).toContain("flavor: options.agent ?? 'claude'")
    expect(body).toContain("...capabilitiesBeforeStart(options.agent ?? 'claude')")
  })
})
