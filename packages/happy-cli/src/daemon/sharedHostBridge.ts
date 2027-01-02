import { createHash, randomUUID, verify, X509Certificate, type KeyObject } from 'node:crypto'
import { createServer, isIP, type Socket } from 'node:net'
import { chmodSync, chownSync, mkdtempSync, rmdirSync } from 'node:fs'
import { connect, createSecureContext } from 'node:tls'
import { z } from 'zod'
import type { ChildProcess } from 'node:child_process'

const fingerprint = z.string().regex(/^[a-f0-9]{64}$/)
const scopeSchema = z.object({ machineId: z.string().min(1), workspaceId: z.string().min(1), guest: fingerprint, host: fingerprint,
    platform: z.enum(['darwin', 'win32']), generation: z.string().regex(/^[a-zA-Z0-9_-]{8,64}$/) })
const signedLease = z.object({ payload: z.string().max(4096), signature: z.string().max(128) }).strict()
const configuration = z.object({ lease: signedLease, generation: scopeSchema.shape.generation, guest: fingerprint,
    address: z.string().refine(value => isIP(value) !== 0), port: z.number().int().positive().max(65535),
    ca: z.string(), cert: z.string(), key: z.string() }).strict()

export function verifyHostLease(token: z.infer<typeof signedLease>, issuer: KeyObject, scope: unknown, now: number) {
    const expected = scopeSchema.strict().parse(scope)
    if (issuer.asymmetricKeyType !== 'ed25519' || !verify(null, Buffer.from('abp-host-v1:' + token.payload), issuer, Buffer.from(token.signature, 'base64url'))) throw new Error('Invalid host signature')
    const lease = scopeSchema.extend({ isolation: z.literal('separate-agent-identities-v1'), issuedAt: z.number().int().safe(), expiresAt: z.number().int().safe() })
        .strict().parse(JSON.parse(Buffer.from(token.payload, 'base64url').toString()))
    if (Object.entries(expected).some(([key, value]) => lease[key as keyof typeof expected] !== value) ||
        lease.issuedAt > now || lease.expiresAt <= now || lease.expiresAt - lease.issuedAt > 86_400_000) throw new Error('Host lease out of scope')
    return lease.expiresAt
}

export async function openSharedBridge(raw: unknown, issuer: KeyObject, machineId: string, workspaceId: string, platform: NodeJS.Platform, agentGid?: number) {
    const config = configuration.parse(raw)
    const host = createHash('sha256').update(new X509Certificate(config.cert).raw).digest('hex')
    const { guest, generation } = config
    const expiresAt = verifyHostLease(config.lease, issuer, { machineId, workspaceId, platform, host, guest, generation }, Date.now())
    const secureContext = createSecureContext({ ca: config.ca, key: config.key, cert: config.cert, minVersion: 'TLSv1.3' })
    const binding = createHash('sha256').update(JSON.stringify([machineId, workspaceId, generation])).digest('hex')
    const connections = new Set<Socket>()
    const revokedCallbacks = new Set<() => void>()
    let revoked = false
    const active = () => !revoked && Date.now() < expiresAt
    const revoke = () => {
        if (revoked) return
        revoked = true
        for (const connection of connections) connection.destroy()
        for (const callback of revokedCallbacks) callback()
        revokedCallbacks.clear()
    }
    const timer = setTimeout(revoke, expiresAt - Date.now()).unref()
    const listener = (lane: 'runtime' | 'broker') => createServer({ pauseOnConnect: true }, local => {
        if (!active() || connections.size >= 256) { local.destroy(); return }
        const protocol = `abp-${lane}-${binding}`
        let remote: ReturnType<typeof connect>
        try {
            remote = connect({ host: config.address, port: config.port, secureContext, rejectUnauthorized: true,
                ALPNProtocols: [protocol], checkServerIdentity: (_, certificate) => certificate.raw && createHash('sha256').update(certificate.raw).digest('hex') === guest ? undefined : new Error('Guest mismatch') })
        } catch { local.destroy(); return }
        const close = () => {
            connections.delete(local)
            connections.delete(remote)
            local.destroy()
            remote.destroy()
        }
        connections.add(local)
        connections.add(remote)
        local.on('error', close).once('close', close)
        remote.on('error', close).once('close', close).setTimeout(5000, close)
        remote.once('secureConnect', () => {
            if (!active() || !remote.authorized || remote.alpnProtocol !== protocol) return close()
            remote.setTimeout(90000)
            local.pipe(remote).pipe(local)
        })
    })
    const runtime = listener('runtime'), broker = listener('broker')
    const directory = platform === 'win32' ? undefined : mkdtempSync('/tmp/say-abp-')
    const socketPath = directory ? `${directory}/broker.sock` : `\\\\.\\pipe\\say-abp-${randomUUID()}`
    let stopped = false
    const stop = () => {
        if (stopped) return
        stopped = true
        clearTimeout(timer)
        revoke()
        runtime.close()
        broker.close(() => { if (directory) { try { rmdirSync(directory) } catch {} } })
    }
    try {
        await new Promise<void>((resolve, reject) => runtime.once('error', reject).listen(0, '127.0.0.1', resolve))
        await new Promise<void>((resolve, reject) => broker.once('error', reject).listen(socketPath, resolve))
        if (directory) {
            if (agentGid !== undefined) {
                if (!Number.isSafeInteger(agentGid) || agentGid <= 0) throw new Error('Invalid agent group')
                chownSync(directory, -1, agentGid)
                chownSync(socketPath, -1, agentGid)
            }
            chmodSync(socketPath, agentGid === undefined ? 0o600 : 0o660)
            chmodSync(directory, agentGid === undefined ? 0o700 : 0o710)
        }
        if (!active()) throw new Error('Expired host lease')
        const address = runtime.address()
        if (!address || typeof address === 'string') throw new Error('Missing runtime address')
        const url = `http://127.0.0.1:${address.port}`
        const onRevoke = (callback: () => void) => { if (active()) revokedCallbacks.add(callback); else callback() }
        return { active, revoke, stop, onRevoke, env: { HAPPY_BROWSER_TASK_RUNTIME_URL: url, HAPPY_BROWSER_TASK_BROKER_SOCKET: socketPath,
            HAPPY_BROWSER_TASK_TENANCY: 'shared', HAPPY_BROWSER_TASK_HOST_MODE: 'dedicated-host' } }
    } catch (error) { stop(); throw error }
}

export type SharedHostAdmission = (machineId: string) => Promise<{
    active: () => boolean
    onRevoke: (callback: () => void) => void
    stop: () => void
    env: Awaited<ReturnType<typeof openSharedBridge>>['env'] & { HAPPY_BROWSER_TASK_DAEMON_TOKEN_FILE: string }
}>

const endpoints = z.object({
    HAPPY_BROWSER_TASK_RUNTIME_URL: z.string().regex(/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/),
    HAPPY_BROWSER_TASK_BROKER_SOCKET: z.string().min(1),
    HAPPY_BROWSER_TASK_TENANCY: z.literal('shared'),
    HAPPY_BROWSER_TASK_HOST_MODE: z.literal('dedicated-host'),
}).strict()

export function verificationAdmission(child: ChildProcess, input: {
    issuer: string; workspaceId: string; config: unknown; daemonTokenFile: string; agentGid?: number
}): SharedHostAdmission {
    return machineId => new Promise((resolve, reject) => {
        const { daemonTokenFile, ...bootstrap } = input
        let live = true
        const callbacks = new Set<() => void>()
        const stop = () => {
            if (!live) return
            live = false
            clearTimeout(timeout)
            if (child.connected) child.disconnect()
            for (const callback of callbacks) callback()
            callbacks.clear()
            reject(new Error('Shared host unavailable'))
        }
        const timeout = setTimeout(stop, 5000).unref()
        child.once('error', stop).once('exit', stop).once('disconnect', stop)
        child.once('message', message => {
            const parsed = endpoints.safeParse(message)
            if (!live || !parsed.success) return stop()
            clearTimeout(timeout)
            child.once('message', stop)
            resolve({ active: () => live && child.connected, stop,
                onRevoke: callback => { if (live) callbacks.add(callback); else callback() },
                env: { ...parsed.data, HAPPY_BROWSER_TASK_DAEMON_TOKEN_FILE: daemonTokenFile } })
        })
        if (!child.connected) return stop()
        child.send({ ...bootstrap, machineId }, error => { if (error) stop() })
    })
}
