import { describe, expect, it } from 'vitest'
import { createHash, generateKeyPairSync, sign, X509Certificate } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { createServer, connect } from 'node:net'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openSharedBridge, verificationAdmission, verifyHostLease } from './sharedHostBridge'
import { agentBrowserMachineCapability, createBrowserTaskSessionBroker, sharedBrokerReady } from './browserTaskBroker'
import { startBroker } from '../browserRuntime/broker'
import { brokerRequest } from '../browserRuntime/brokerGrantSource'
import { AttentionOutbox } from '../browserRuntime/attention'
import { sharedProfileId } from '../browserRuntime/tenancy'
import { signSessionUserAttestation } from '../browserRuntime/auth'
import { INTERACTIVE_CAPABILITY_ISSUER, type MachineId, type PrincipalId, type WorkspaceId } from '../browserRuntime/contracts'
import { probePageView } from './agentBrowserSealedConsole'
import { assertMacServiceAcl, assertMacServiceIdentity, assertMacServicePath } from './sharedMacService'

it('accepts only the stock deletion denial on the Library ancestor', () => {
    const listing = 'drwxr-xr-x+ 1 root wheel 0 Jan 1 00:00 /Library\n 0: group:everyone deny delete\n'
    expect(() => assertMacServiceAcl(listing)).not.toThrow()
    for (const unsafe of [listing.replace('/Library', '/Library/SaycodeABP'), listing.replace('deny', 'allow'), listing + ' 1: user:guest allow write\n', listing.split('\n')[0]]) {
        expect(() => assertMacServiceAcl(unsafe)).toThrow()
    }
})

const issuer = generateKeyPairSync('ed25519')
const now = Date.now()
const scope = { machineId: '공용 Mac', workspaceId: '조직', guest: 'a'.repeat(64), host: 'b'.repeat(64), platform: 'darwin', generation: 'isolated-01' }
const lease = { ...scope, isolation: 'separate-agent-identities-v1', issuedAt: now, expiresAt: now + 60000 }
const encode = (value: object) => {
    const payload = Buffer.from(JSON.stringify(value)).toString('base64url')
    return { payload, signature: sign(null, Buffer.from('abp-host-v1:' + payload), issuer.privateKey).toString('base64url') }
}

describe('shared desktop host admission', () => {
    it('rejects privileged, overlapping or unprotected Mac service identities and files', () => {
        const identity = { uid: 410, gid: 411, groups: [411, 412], agentGid: 412, daemonUid: 413, vmUid: 414 }
        expect(() => assertMacServiceIdentity(identity)).not.toThrow()
        for (const change of [{ uid: 0 }, { groups: [80, 412] }, { groups: [411] }, { agentGid: 411 }, { vmUid: 410 }, { daemonUid: 414 }]) {
            expect(() => assertMacServiceIdentity({ ...identity, ...change })).toThrow()
        }
        const file = { uid: 0, gid: 411, mode: 0o100640, nlink: 1 }
        expect(() => assertMacServicePath(file, 411, 'secret')).not.toThrow()
        for (const change of [{ uid: 410 }, { mode: 0o100644 }, { mode: 0o100660 }, { gid: 412 }, { mode: 0o120640 }, { nlink: 2 }]) {
            expect(() => assertMacServicePath({ ...file, ...change }, 411, 'secret')).toThrow()
        }
        expect(() => assertMacServicePath({ ...file, mode: 0o40775 }, 411, 'directory')).toThrow()
    })
    it.skipIf(process.platform !== 'darwin')('probes through a separate service, binds both TLS lanes and cuts open connections', async () => {
        const dir = mkdtempSync(join(tmpdir(), '공용-host-'))
        const certificate = (name: string) => {
            const path = join(dir, name)
            execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj',`/CN=${name}`,'-keyout',path,'-out',path+'.crt'], { windowsHide: true, stdio: 'ignore' })
            const cert = readFileSync(path+'.crt','utf8')
            return { cert, key: readFileSync(path,'utf8'), pin: createHash('sha256').update(new X509Certificate(cert).raw).digest('hex') }
        }
        const host = certificate('host'), guest = certificate('guest')
        const runtime = createServer(socket => socket.once('data', () => socket.end('HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{"ok":true,"features":{"sharedPageView":1}}')))
        const users = ['user-1','user-2'] as PrincipalId[]
        const identity = { machineId: scope.machineId as MachineId, workspaceId: scope.workspaceId as WorkspaceId }
        const token = 'synthetic-daemon-token-0123456789abcdef'
        const tokenFile = join(dir, 'token')
        writeFileSync(tokenFile, token, { mode: 0o600 })
        const path = `/tmp/abp-${process.pid}-${Date.now()}.sock`
        const modulePath = '../../scripts/agent-browser/shared-guest.mjs'
        const { guestService } = await import(modulePath)
        await once(runtime.listen(0,'127.0.0.1'), 'listening')
        const broker = await startBroker({ socketPath: path, stateDir: dir, identity, tenancyMode: 'shared',
            profiles: new Map(users.map(user => [sharedProfileId(user), user])),
            assignments: new Map(users.map((user,index) => [sharedProfileId(user), String(index+1).repeat(32)])),
            trustedIssuers: [{ kid:'k1', publicKeyPem: issuer.publicKey.export({ type:'spki', format:'pem' }).toString() }],
            allowedOrigins: ['https://shop.example'], agentKey:'synthetic-agent-key-0123456789abcdef',
            daemonTokenSha256: createHash('sha256').update(token).digest('hex'), attention: await AttentionOutbox.open(dir), revokeGrant: async () => {} })
        const settings = { ...scope, host: host.pin, guest: guest.pin }
        const binding = { schemaVersion: 2, authMode: 'production', tenancyMode: 'shared', machineId: scope.machineId, workspaceId: scope.workspaceId,
            runtimePort: (runtime.address() as {port:number}).port, brokerSocketPath: path }
        const server = guestService({ ...settings, ...guest, ca: host.cert }, binding)
        await once(server.listen(0,'127.0.0.1'), 'listening')
        const child = spawn(process.execPath, ['--import','tsx','scripts/agent-browser/shared-host.ts'], { stdio:['ignore','ignore','inherit','ipc'], windowsHide: true })
        try {
            const config = { lease: encode({ ...lease, ...settings }), guest: guest.pin, generation: scope.generation, address:'127.0.0.1', port:server.address().port,
                cert:host.cert, key:host.key, ca: guest.cert }
            const service = await verificationAdmission(child, { issuer: issuer.publicKey.export({ type:'spki', format:'pem' }).toString(),
                workspaceId: scope.workspaceId, config, daemonTokenFile: tokenFile })(scope.machineId)
            const { env } = service
            expect(await probePageView(env)).toBe(env.HAPPY_BROWSER_TASK_RUNTIME_URL)
            expect(agentBrowserMachineCapability(env,true,true)?.protocol).toBe(3)
            expect(agentBrowserMachineCapability(env,true)?.protocol).toBe(2)
            for (const change of [{ generation:'isolated-02' }, { guest:'0'.repeat(64) }]) {
                const invalid = await openSharedBridge({ ...config, ...change, lease: encode({ ...lease, ...settings, ...change }) }, issuer.publicKey, scope.machineId, scope.workspaceId, 'darwin')
                try { expect(await probePageView(invalid.env)).toBeNull() } finally { invalid.stop() }
            }
            const daemon = createBrowserTaskSessionBroker(env)!
            expect(await sharedBrokerReady(env, service.active)).toBe(true)
            expect(await sharedBrokerReady(env, () => false)).toBe(false)
            const wrongToken = join(dir, 'wrong')
            writeFileSync(wrongToken, 'wrong-daemon-token', { mode: 0o600 })
            expect(await sharedBrokerReady({ ...env, HAPPY_BROWSER_TASK_DAEMON_TOKEN_FILE: wrongToken }, service.active)).toBe(false)
            const plain = await daemon.register()
            if (!plain || !('sessionSecret' in plain)) throw new Error('Missing unverified registration')
            expect(await daemon.bind(plain.registrationId, 'plain')).toBe(true)
            const denied = await brokerRequest(env.HAPPY_BROWSER_TASK_BROKER_SOCKET, 'POST', '/v1/agent-grants',
                { 'x-abp-session-secret': plain.sessionSecret }, { schemaVersion: 1, agentSessionId: 'plain', profileId: sharedProfileId(users[0]) })
            expect(denied.body.error?.code).toBe('SCOPE_DENIED')
            const sessions = ['세션1','세션2','세션3']
            for (const [index, agentSessionId] of sessions.entries()) {
                const principalId = users[index % 2]
                const attestation = signSessionUserAttestation({ ...identity, principalId, kind:'session-user', iss:INTERACTIVE_CAPABILITY_ISSUER,
                    aud:identity.machineId, issuedAtMs:now, expiresAtMs:now+600000 }, { kid:'k1', privateKey:issuer.privateKey })
                const registration = await daemon.register(undefined, attestation)
                if (!registration || !('sessionSecret' in registration)) throw new Error('Registration refused')
                expect(await daemon.bind(registration.registrationId, agentSessionId)).toBe(true)
                const grant = (session: string) => brokerRequest(env.HAPPY_BROWSER_TASK_BROKER_SOCKET,'POST','/v1/agent-grants',
                    { 'x-abp-session-secret':registration.sessionSecret }, { schemaVersion:1, agentSessionId:session, profileId:sharedProfileId(users[1-index%2]) })
                expect((await grant(agentSessionId)).body.result).toMatchObject({ profileId:sharedProfileId(principalId) })
                for (const other of sessions.filter(session => session !== agentSessionId)) expect((await grant(other)).status).toBeGreaterThanOrEqual(400)
                await daemon.revoke({ registrationId: registration.registrationId })
                expect((await grant(agentSessionId)).status).toBeGreaterThanOrEqual(400)
            }
            const socket = connect(env.HAPPY_BROWSER_TASK_BROKER_SOCKET)
            await once(socket,'connect')
            const closed = once(socket,'close')
            let revoked = 0
            service.onRevoke(() => { revoked++ })
            service.stop()
            service.stop()
            await closed
            expect(service.active()).toBe(false)
            expect(revoked).toBe(1)
            expect(await probePageView(env)).toBeNull()
        } finally {
            child.kill(); server.close(); await broker.close(); runtime.close(); rmSync(dir, { recursive:true, force:true })
        }
    }, 15000)
    it.each(['darwin', 'win32'])('binds the administrator lease to the actual %s host and guest', platform => {
        const token = encode({ ...lease, platform })
        const expected = { ...scope, platform }
        expect(verifyHostLease(token, issuer.publicKey, expected, now)).toBe(lease.expiresAt)
        for (const key of Object.keys(expected)) expect(() => verifyHostLease(token, issuer.publicKey, { ...expected, [key]: 'other' }, now)).toThrow()
        expect(() => verifyHostLease(token, issuer.publicKey, expected, lease.expiresAt)).toThrow()
        expect(() => verifyHostLease(token, issuer.publicKey, expected, now - 1)).toThrow()
        expect(() => verifyHostLease(token, generateKeyPairSync('ed25519').publicKey, expected, now)).toThrow()
    })
    it('refuses same-account agents and unbounded permits', () => {
        for (const change of [{ isolation: 'same-user' }, { expiresAt: now + 86400001 }, { expiresAt: null }]) {
            expect(() => verifyHostLease(encode({ ...lease, ...change }), issuer.publicKey, scope, now)).toThrow()
        }
    })
})
