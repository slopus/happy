/**
 * Happy-side client of the Runtime broker socket (D4).
 *
 * The session process (outside the claude sandbox) obtains its agent grant
 * from the broker with its per-session secret and renews it 5 minutes before
 * expiry; the broker re-checks registration and revocation on every request.
 * The daemon uses `brokerRequest` with its daemon token to register, bind and
 * revoke sessions. Secrets travel only in headers and are never logged.
 */
import { request } from 'node:http'
import { BrowserRuntimeError, type RuntimeErrorBody } from './contracts'

const RENEW_BEFORE_EXPIRY_MS = 5 * 60_000
const REQUEST_TIMEOUT_MS = 10_000
/** Shared machines: how long a session waits while its user's profile is created, inside Codex MCP clients' 60 s tool timeout. */
export const PROFILE_PROVISIONING_WAIT_MS = 45_000
/** A freshly spawned session may ask before the daemon bound its id. */
const DEFAULT_RETRY_DELAYS_MS = [250, 500, 1_000, 2_000, 4_000]

export interface BrokerReply { status: number; body: { ok?: boolean; result?: unknown; error?: RuntimeErrorBody } }

export function brokerRequest(socketPath: string, method: 'GET' | 'POST', path: string, headers: Record<string, string>, body?: unknown): Promise<BrokerReply> {
    return new Promise((resolve, reject) => {
        const req = request({ socketPath, method, path, timeout: REQUEST_TIMEOUT_MS, headers: { 'content-type': 'application/json', ...headers } }, (res) => {
            let raw = ''
            const interrupted = () => reject(Object.assign(new Error('broker response interrupted'), { code: res.statusCode === 200 ? 'ECONNRESET' : 'BROKER_RESPONSE_FAILED' }))
            res.on('aborted', interrupted)
            res.on('error', interrupted)
            res.setEncoding('utf8')
            res.on('data', (chunk: string) => { raw += chunk })
            res.on('end', () => {
                try { resolve({ status: res.statusCode ?? 0, body: raw ? JSON.parse(raw) as BrokerReply['body'] : {} }) } catch { reject(new Error('broker reply is not JSON')) }
            })
        })
        req.on('timeout', () => req.destroy(Object.assign(new Error('broker request timed out'), { code: 'ETIMEDOUT' })))
        req.on('error', reject)
        req.end(body === undefined ? undefined : JSON.stringify(body))
    })
}

export interface NativeBrokerRequestOptions {
    socketPath: string
    machineId: string
    workspaceId: string
    /** Authenticated Core issuer. Never derived from a session-user attestation. */
    issue(command: { generation: string; method: 'GET' | 'POST'; path: string; body: string }, signal?: AbortSignal): Promise<{ token: string; expiresAtMs: number }>
}

/** Each attempt gets a new one-use signature. No token is cached or replayed,
 * and no uncertain mutation is retried by this transport. */
export function createNativeBrokerRequest(options: NativeBrokerRequestOptions, transport: typeof brokerRequest = brokerRequest, signal?: AbortSignal): typeof brokerRequest {
    const { socketPath, machineId, workspaceId, issue } = options
    return async (socket, method, path, headers, body) => {
        signal?.throwIfAborted()
        if (socket !== socketPath || Object.keys(headers).length) throw new Error('NATIVE_SCOPE_CHANGED')
        // Snapshot before the asynchronous challenge/issuer calls; the bytes that
        // are signed must also be the bytes eventually sent to the service.
        const raw = body === undefined ? '' : JSON.stringify(body)
        if (typeof raw !== 'string' || Buffer.byteLength(raw) > 16384 || (method === 'GET' && raw)) throw new Error('NATIVE_INVALID_REQUEST')
        const immutableBody: unknown = raw ? JSON.parse(raw) : undefined
        const reply = await transport(socketPath, 'GET', '/v1/native/challenge', {})
        const challenge = reply.body.result as Record<string, unknown> | undefined
        if (reply.status !== 200 || !reply.body.ok || !challenge ||
            Object.keys(challenge).sort().join(',') !== 'generation,machineId,schemaVersion,workspaceId' ||
            challenge.schemaVersion !== 1 || challenge.machineId !== machineId || challenge.workspaceId !== workspaceId ||
            typeof challenge.generation !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(challenge.generation)) throw new Error('NATIVE_SCOPE_CHANGED')
        signal?.throwIfAborted()
        const signed = await issue({ generation: challenge.generation, method, path, body: raw }, signal)
        signal?.throwIfAborted()
        if (!signed || typeof signed.token !== 'string' || !signed.token || signed.token.length > 8192 ||
            !Number.isSafeInteger(signed.expiresAtMs) || signed.expiresAtMs <= Date.now()) throw new Error('NATIVE_AUTHORIZATION_UNAVAILABLE')
        return transport(socketPath, method, path, { 'x-abp-native-command': signed.token }, immutableBody)
    }
}

export interface BrokerGrantSourceOptions {
    socketPath: string
    sessionSecret: string
    /** Read at request time: the Happy session id the daemon bound the registration to. */
    agentSessionId: () => string
    profileId: string
    now?: () => number
    retryDelaysMs?: readonly number[]
    /** Shared machines: how long to wait while the user's profile is created (default 45 s), polling this often (3 s). */
    provisioningWaitMs?: number
    provisioningPollMs?: number
}

/** A token getter for RuntimeClient, and the profile its grants are for. */
export interface BrokerGrantSource {
    (): Promise<string>
    /** The profile the broker granted: on a shared machine the session user's, whatever was requested. */
    grantedProfileId(): Promise<string>
}

export function createBrokerGrantSource(options: BrokerGrantSourceOptions): BrokerGrantSource {
    const now = options.now ?? Date.now
    const delays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS
    let current: { token: string; expiresAtMs: number } | undefined
    let grantedProfileId: string | undefined
    let pending: Promise<string> | undefined
    let conversation: string | undefined
    const checkedSession = () => {
        const session = options.agentSessionId()
        if (!session || (conversation !== undefined && conversation !== session)) {
            current = undefined
            throw new BrowserRuntimeError('UNAUTHORIZED', 'browser task session changed')
        }
        conversation = session
        return session
    }

    const fetchGrant = async (): Promise<string> => {
        // Set once the broker says the user's profile is being created: that takes a new browser and a new
        // Runtime (unreachable, then unavailable for a while), so every transient answer is waited out until then.
        let provisioningUntil: number | undefined
        for (let attempt = 0; ; attempt++) {
            const agentSessionId = checkedSession()
            let reply: BrokerReply | undefined
            try {
                reply = await brokerRequest(options.socketPath, 'POST', '/v1/agent-grants', { 'x-abp-session-secret': options.sessionSecret },
                    { schemaVersion: 1, agentSessionId, profileId: options.profileId })
            } catch (error) {
                if (!['ENOENT', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE'].includes((error as NodeJS.ErrnoException)?.code ?? '')) {
                    throw new BrowserRuntimeError('UNAUTHORIZED', 'invalid browser broker response')
                }
                reply = undefined
            }
            checkedSession()
            const result = reply?.body.result as { token?: unknown; expiresAtMs?: unknown; profileId?: unknown } | undefined
            if (reply?.status === 200 && typeof result?.token === 'string' && typeof result.expiresAtMs === 'number') {
                current = { token: result.token, expiresAtMs: result.expiresAtMs }
                // Older Runtimes do not name it: the requested profile.
                grantedProfileId = typeof result.profileId === 'string' ? result.profileId : options.profileId
                return result.token
            }
            // Retry only what can resolve by itself: an unreachable broker or a not-yet-bound session.
            const code = reply?.body.error?.code
            const transient = !reply || (reply.status === 503 && code === 'RUNTIME_UNAVAILABLE' && reply.body.error?.retryable === true)
            const retryable = transient || (reply?.body.error?.retryable === true && (
                (reply.status === 409 && code === 'CONFLICT') || (reply.status === 503 && code === 'PROFILE_PROVISIONING')))
            if (code === 'PROFILE_PROVISIONING') provisioningUntil ??= Date.now() + (options.provisioningWaitMs ?? PROFILE_PROVISIONING_WAIT_MS)
            if (retryable && provisioningUntil !== undefined && Date.now() < provisioningUntil) {
                await new Promise((resolve) => setTimeout(resolve, options.provisioningPollMs ?? 3_000))
                continue
            }
            if (!retryable || attempt >= delays.length || provisioningUntil !== undefined) {
                if (transient && current && now() < current.expiresAtMs) return current.token
                // The agent is told what the user can do: wait for the profile, or ask the operator (the reason).
                if (code === 'PROFILE_PROVISIONING' || code === 'PROFILE_UNAVAILABLE' || code === 'SCOPE_DENIED')
                    throw new BrowserRuntimeError(code, reply?.body.error?.message ?? 'browser profile unavailable', code === 'PROFILE_PROVISIONING')
                throw new BrowserRuntimeError('UNAUTHORIZED', `browser task grant is unavailable (${code ?? 'broker unreachable'})`)
            }
            await new Promise((resolve) => setTimeout(resolve, delays[attempt]))
        }
    }

    const token = async (): Promise<string> => {
        checkedSession()
        if (current && now() < current.expiresAtMs - RENEW_BEFORE_EXPIRY_MS) return current.token
        pending ??= fetchGrant().catch((error: unknown) => {
            current = undefined
            throw error
        }).finally(() => { pending = undefined })
        return pending
    }
    return Object.assign(token, {
        grantedProfileId: async () => {
            await token()
            return grantedProfileId ?? options.profileId
        },
    })
}
