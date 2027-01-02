import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BrowserRuntimeError } from './contracts'
import { PROFILE_PROVISIONING_WAIT_MS, brokerRequest, createBrokerGrantSource, createNativeBrokerRequest } from './brokerGrantSource'

const SECRET = 'synthetic-session-secret-0123456789abcdef'
const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })

/** A fake broker on a real unix socket; `reply` decides each response. */
async function fakeBroker(reply: (body: Record<string, unknown>, req: IncomingMessage, count: number) => { status: number; body: unknown }) {
    const dir = await mkdtemp(join(tmpdir(), 'abp-grant-source-'))
    const socketPath = join(dir, 'broker.sock')
    const requests: Array<{ path: string; secret: string | undefined; body: Record<string, unknown> }> = []
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
        let raw = ''
        req.on('data', (chunk) => { raw += chunk })
        req.on('end', () => {
            const body = JSON.parse(raw || '{}') as Record<string, unknown>
            requests.push({ path: req.url ?? '', secret: req.headers['x-abp-session-secret'] as string | undefined, body })
            const answer = reply(body, req, requests.length)
            res.writeHead(answer.status, { 'content-type': 'application/json' })
            res.end(JSON.stringify(answer.body))
        })
    })
    await new Promise<void>((resolve) => server.listen(socketPath, resolve))
    cleanups.push(() => rm(dir, { recursive: true, force: true }), () => new Promise((resolve) => server.close(resolve)))
    return { socketPath, requests }
}

const ok = (token: string, expiresAtMs: number) => ({ status: 200, body: { ok: true, result: { token, grantId: `g-${token}`, expiresAtMs } } })

describe('broker grant source', () => {
    it('rejects a truncated broker response instead of leaving bind pending', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'abp-cut-'))
        const socketPath = join(dir, 'broker.sock')
        const server = createServer((_request, response) => {
            response.writeHead(200, { 'content-length': 40 })
            response.end('{')
            response.socket?.end()
        })
        await new Promise<void>(resolve => server.listen(socketPath, resolve))
        cleanups.push(() => rm(dir, { recursive: true, force: true }), () => new Promise(resolve => server.close(resolve)))
        await expect(brokerRequest(socketPath, 'POST', '/v1/sessions/bind', {})).rejects.toMatchObject({ code: 'ECONNRESET' })
    }, 2500)
    it('rejects all callers when the conversation changes during shared preparation', async () => {
        let session = 'first'
        const broker = await fakeBroker(() => {
            session = 'second'
            return ok('old', Date.now() + 3600000)
        })
        const token = createBrokerGrantSource({ socketPath: broker.socketPath, sessionSecret: SECRET, agentSessionId: () => session, profileId: 'default' })
        const results = await Promise.allSettled([token(), token()])
        expect(results.map(result => result.status)).toEqual(['rejected', 'rejected'])
        expect(broker.requests).toHaveLength(1)
        await expect(token()).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    })
    it('requests a grant for this session and profile with the session secret, and caches it', async () => {
        let now = 1_000_000
        const broker = await fakeBroker((_body, _req, count) => ok(`t${count}`, 1_000_000 + 55 * 60_000))
        const token = createBrokerGrantSource({ socketPath: broker.socketPath, sessionSecret: SECRET, agentSessionId: () => 'session-1', profileId: 'profile-a', now: () => now })
        expect(await token()).toBe('t1')
        now += 49 * 60_000
        expect(await token()).toBe('t1')
        expect(broker.requests).toEqual([{ path: '/v1/agent-grants', secret: SECRET, body: { schemaVersion: 1, agentSessionId: 'session-1', profileId: 'profile-a' } }])
    })

    it("reports the profile the broker granted (a shared machine picks the session user's), else the requested one", async () => {
        const named = await fakeBroker(() => ({ status: 200, body: { ok: true, result: { token: 't', grantId: 'g', expiresAtMs: Date.now() + 55 * 60_000, profileId: 'u-0123456789abcdef' } } }))
        const shared = createBrokerGrantSource({ socketPath: named.socketPath, sessionSecret: SECRET, agentSessionId: () => 'session-1', profileId: 'default' })
        expect(await shared.grantedProfileId()).toBe('u-0123456789abcdef')
        // An older Runtime does not name it: the requested profile.
        const plain = await fakeBroker(() => ok('t', Date.now() + 55 * 60_000))
        const dedicated = createBrokerGrantSource({ socketPath: plain.socketPath, sessionSecret: SECRET, agentSessionId: () => 'session-1', profileId: 'main' })
        expect(await dedicated.grantedProfileId()).toBe('main')
    })

    it("waits up to 90 s while the user's profile is created, then gets the grant", async () => {
        const provisioning = { status: 503, body: { ok: false, error: { code: 'PROFILE_PROVISIONING', message: 'being created', retryable: true, mayHaveSideEffects: false } } }
        // The Runtime is recreated with the new profile meanwhile: unreachable and unavailable for a while too.
        const unavailable = { status: 503, body: { ok: false, error: { code: 'RUNTIME_UNAVAILABLE', message: 'closed', retryable: true, mayHaveSideEffects: false } } }
        const broker = await fakeBroker((_body, _req, count) => count < 10 ? provisioning : count < 14 ? unavailable : ok('t', Date.now() + 55 * 60_000))
        const token = createBrokerGrantSource({ socketPath: broker.socketPath, sessionSecret: SECRET, agentSessionId: () => 'session-1', profileId: 'default', retryDelaysMs: [1], provisioningWaitMs: 5_000, provisioningPollMs: 1 })
        expect(await token()).toBe('t')
    })

    it('gives up on a profile still not created after the wait, and passes a refusal on with its reason', async () => {
        const broker = await fakeBroker(() => ({ status: 503, body: { ok: false, error: { code: 'PROFILE_PROVISIONING', message: 'being created', retryable: true, mayHaveSideEffects: false } } }))
        const slow = createBrokerGrantSource({ socketPath: broker.socketPath, sessionSecret: SECRET, agentSessionId: () => 'session-1', profileId: 'default', retryDelaysMs: [1], provisioningWaitMs: 30, provisioningPollMs: 5 })
        await expect(slow()).rejects.toMatchObject({ code: 'PROFILE_PROVISIONING' })
        const refused = await fakeBroker(() => ({ status: 503, body: { ok: false, error: { code: 'PROFILE_UNAVAILABLE', message: 'not enough memory', retryable: false, mayHaveSideEffects: false } } }))
        const full = createBrokerGrantSource({ socketPath: refused.socketPath, sessionSecret: SECRET, agentSessionId: () => 'session-1', profileId: 'default', retryDelaysMs: [1] })
        await expect(full()).rejects.toMatchObject({ code: 'PROFILE_UNAVAILABLE', message: expect.stringMatching(/not enough memory/) })
        expect(refused.requests).toHaveLength(1)
    })

    it('renews five minutes before expiry, once for concurrent callers', async () => {
        let now = 1_000_000
        const broker = await fakeBroker((_body, _req, count) => ok(`t${count}`, now + 55 * 60_000))
        const token = createBrokerGrantSource({ socketPath: broker.socketPath, sessionSecret: SECRET, agentSessionId: () => 'session-1', profileId: 'profile-a', now: () => now })
        await token()
        now += 50 * 60_000
        expect(await Promise.all([token(), token(), token()])).toEqual(['t2', 't2', 't2'])
        expect(broker.requests).toHaveLength(2)
    })

    it('waits while the daemon has not bound the session yet', async () => {
        const broker = await fakeBroker((_body, _req, count) => count < 3
            ? { status: 409, body: { ok: false, error: { code: 'CONFLICT', message: 'not bound', retryable: true, mayHaveSideEffects: false } } }
            : ok('t3', Date.now() + 55 * 60_000))
        const token = createBrokerGrantSource({ socketPath: broker.socketPath, sessionSecret: SECRET, agentSessionId: () => 'session-1', profileId: 'profile-a', retryDelaysMs: [1, 1, 1] })
        expect(await token()).toBe('t3')
    })

    it('never treats a misleading refusal as a transient renewal failure', async () => {
        const broker = await fakeBroker((_body, _req, count) => count === 1 ? ok('old', Date.now() + 60_000)
            : { status: 403, body: { ok: false, error: { code: 'SCOPE_DENIED', message: 'broker unreachable', retryable: true, mayHaveSideEffects: false } } })
        const token = createBrokerGrantSource({ socketPath: broker.socketPath, sessionSecret: SECRET, agentSessionId: () => 'session-1', profileId: 'profile-a', retryDelaysMs: [1] })
        expect(await token()).toBe('old')
        await expect(token()).rejects.toMatchObject({ code: 'SCOPE_DENIED' })
        expect(broker.requests).toHaveLength(2)
    })

    it('fails closed as UNAUTHORIZED after a revoke, without echoing the secret', async () => {
        const broker = await fakeBroker(() => ({ status: 401, body: { ok: false, error: { code: 'UNAUTHORIZED', message: 'session is not registered', retryable: false, mayHaveSideEffects: false } } }))
        const token = createBrokerGrantSource({ socketPath: broker.socketPath, sessionSecret: SECRET, agentSessionId: () => 'session-1', profileId: 'profile-a' })
        const error = await token().catch((caught: unknown) => caught)
        expect(error).toBeInstanceOf(BrowserRuntimeError)
        expect(error).toMatchObject({ code: 'UNAUTHORIZED' })
        expect(String((error as Error).message)).not.toContain(SECRET)
    })

    it("passes the broker's reason for a refused scope on (e.g. no attested user on a shared machine)", async () => {
        const broker = await fakeBroker(() => ({ status: 403, body: { ok: false, error: { code: 'SCOPE_DENIED', message: 'the session has no attested user; start a new chat from Studio', retryable: false, mayHaveSideEffects: false } } }))
        const token = createBrokerGrantSource({ socketPath: broker.socketPath, sessionSecret: SECRET, agentSessionId: () => 'session-1', profileId: 'default' })
        await expect(token()).rejects.toMatchObject({ code: 'SCOPE_DENIED', message: expect.stringMatching(/no attested user/) })
    })

    it('waits 45 s by default for a profile being created, inside the 60 s tool timeout of Codex MCP clients', () => {
        expect(PROFILE_PROVISIONING_WAIT_MS).toBe(45_000)
    })

    it('reports an unreachable broker as UNAUTHORIZED grant unavailability', async () => {
        const token = createBrokerGrantSource({ socketPath: join(tmpdir(), 'abp-no-such-broker.sock'), sessionSecret: SECRET, agentSessionId: () => 'session-1', profileId: 'profile-a', retryDelaysMs: [] })
        await expect(token()).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    })

    it('exposes a daemon-side request helper that sends the daemon token', async () => {
        const broker = await fakeBroker((_body, req) => ({ status: 200, body: { ok: true, result: { seen: req.headers['x-abp-daemon-token'] } } }))
        expect(await brokerRequest(broker.socketPath, 'POST', '/v1/sessions/register', { 'x-abp-daemon-token': 'synthetic' }, { schemaVersion: 1 }))
            .toEqual({ status: 200, body: { ok: true, result: { seen: 'synthetic' } } })
    })
})

it('native transport signs each immutable request after checking the current service generation', async () => {
    let generation = 'a'.repeat(43), sent = 0
    const h = await fakeBroker((body, req) => {
        if (req.url === '/v1/native/challenge') return { status: 200, body: { ok: true, result: { schemaVersion: 1, machineId: 'm', workspaceId: 'w', generation } } }
        expect(req.headers['x-abp-daemon-token']).toBeUndefined()
        expect(req.headers['x-abp-native-command']).toBe(`signed-${++sent}`)
        expect(body).toEqual({ schemaVersion: 1 })
        return { status: 200, body: { ok: true, result: {} } }
    })
    const commands: unknown[] = [], body = { schemaVersion: 1 }
    const request = createNativeBrokerRequest({ socketPath: h.socketPath, machineId: 'm', workspaceId: 'w', issue: async command => {
        commands.push(command); body.schemaVersion = 99
        return { token: `signed-${commands.length}`, expiresAtMs: Date.now() + 60000 }
    } })
    await request(h.socketPath, 'POST', '/v1/sessions/register', {}, body)
    generation = 'b'.repeat(43)
    await request(h.socketPath, 'POST', '/v1/sessions/register', {}, { schemaVersion: 1 })
    expect(commands).toEqual(['a', 'b'].map(letter => ({ generation: letter.repeat(43), method: 'POST', path: '/v1/sessions/register', body: '{"schemaVersion":1}' })))
})
it('native transport refuses another service scope and never retries an uncertain operation', async () => {
    let machineId = 'other', issued = 0, dispatched = 0
    const h = await fakeBroker((_body, req) => req.url === '/v1/native/challenge'
        ? { status: 200, body: { ok: true, result: { schemaVersion: 1, machineId, workspaceId: 'w', generation: 'a'.repeat(43) } } }
        : (dispatched++, { status: 500, body: { ok: false } }))
    const request = createNativeBrokerRequest({ socketPath: h.socketPath, machineId: 'm', workspaceId: 'w', issue: async () => {
        issued++; return { token: 'signed', expiresAtMs: Date.now() + 60000 }
    } })
    await expect(request(h.socketPath, 'GET', '/v1/sessions', {})).rejects.toThrow('NATIVE_SCOPE_CHANGED')
    expect(issued).toBe(0)
    machineId = 'm'
    expect((await request(h.socketPath, 'POST', '/v1/sessions/register', {}, { schemaVersion: 1 })).status).toBe(500)
    expect(issued).toBe(1); expect(dispatched).toBe(1)
    await expect(request('other-socket', 'GET', '/v1/sessions', {})).rejects.toThrow('NATIVE_SCOPE_CHANGED')
    await expect(request(h.socketPath, 'GET', '/v1/sessions', { 'x-abp-daemon-token': 'legacy' })).rejects.toThrow('NATIVE_SCOPE_CHANGED')
})
