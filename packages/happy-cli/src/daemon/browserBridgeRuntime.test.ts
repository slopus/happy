import { createServer, type AddressInfo } from 'node:net'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { configuration } from '@/configuration'
import { startDaemonControlServer } from './controlServer'
import { startBrowserBridgeRuntime } from './browserBridgeRuntime'
import { readBrowserBridgeOwnerHome, writeBrowserBridgeOwnerHome } from './browserBridgeOwner'
import { resolveBrowserNativeHostManifestPath } from './browserNativeHostRegistration'

const fixture = vi.hoisted(() => ({ home: '', port: 0, token: vi.fn(async () => 'test-only'), registrations: 0 }))
vi.mock('./browserBridgeToken', async original => ({
    ...await original<typeof import('./browserBridgeToken')>(), readOrCreateBrowserBridgeToken: fixture.token,
}))
vi.mock('./browserLocalSetupStore', async original => ({
    ...await original<typeof import('./browserLocalSetupStore')>(),
    localBrowserExtensionMetadata: () => ({ directory: '/test', id: 'a'.repeat(32), version: '1' }),
}))
vi.mock('./browserBridgeOwner', async original => {
    const real = await original<typeof import('./browserBridgeOwner')>()
    return { ...real, readBrowserBridgeOwnerHome: () => real.readBrowserBridgeOwnerHome(fixture.home),
        writeBrowserBridgeOwnerHome: (_user: string, home: string) => real.writeBrowserBridgeOwnerHome(fixture.home, home) }
})
vi.mock('./browserNativeHostRegistration', async original => {
    const real = await original<typeof import('./browserNativeHostRegistration')>()
    return { ...real, registerBrowserNativeHost: async (opts: Parameters<typeof real.registerBrowserNativeHost>[0]) => {
        fixture.registrations++
        return real.registerBrowserNativeHost({ ...opts, homeDir: fixture.home, platform: 'darwin' })
    } }
})
vi.mock('@/commands/browser', () => ({ resolveExtensionId: () => 'a'.repeat(32), resolveExtensionDir: () => '/test' }))
vi.mock('./browserBridgeServer', async original => {
    const real = await original<typeof import('./browserBridgeServer')>()
    return { ...real,
        startBrowserBridgeServer: (opts: Parameters<typeof real.startBrowserBridgeServer>[0]) =>
            real.startBrowserBridgeServer({ ...opts, host: '127.0.0.1', port: fixture.port }),
        retryBrowserBridgeServer: (opts: Parameters<typeof real.retryBrowserBridgeServer>[0]) =>
            real.retryBrowserBridgeServer({ ...opts, port: fixture.port, retryMs: 15 }),
    }
})

const start = () => startBrowserBridgeRuntime({ machineId: 'machine', getToken: () => 'unused', standaloneWindows: false })
const manifest = () => resolveBrowserNativeHostManifestPath({ platform: 'darwin', homeDir: fixture.home })!
beforeEach(async () => {
    fixture.home = await mkdtemp(join(tmpdir(), '브리지 테스트 '))
    fixture.port = fixture.registrations = 0
    fixture.token.mockClear()
    vi.stubEnv('HAPPY_BROWSER_BRIDGE_HOST', '127.0.0.1')
    vi.stubEnv('HAPPY_DISABLE_BROWSER_BRIDGE', undefined)
})
afterEach(async () => {
    vi.unstubAllEnvs()
    await rm(fixture.home, { recursive: true, force: true })
})

it('skips the shared token, registration, listener and owner for the isolated test build', async () => {
    vi.stubEnv('HAPPY_DISABLE_BROWSER_BRIDGE', '1')
    const runtime = await start()
    try {
        expect(fixture.token).not.toHaveBeenCalled()
        expect(fixture.registrations).toBe(0)
        expect(runtime.browserBridge).toBeUndefined()
        expect(runtime.browserLocalSetup).toBeUndefined()
        expect(await readBrowserBridgeOwnerHome(fixture.home)).toBeNull()
    } finally { await runtime.stopBrowserBridge() }
})

it('preserves the current host until real port takeover, then repairs a stale registration on status', async () => {
    const owner = createServer()
    await new Promise<void>(resolve => owner.listen(0, '127.0.0.1', resolve))
    fixture.port = (owner.address() as AddressInfo).port
    const runtime = await start()
    try {
        expect(fixture.registrations).toBe(0)
        expect(runtime.browserBridge?.heldPort).toBe(fixture.port)
        expect(await readBrowserBridgeOwnerHome(fixture.home)).toBeNull()
        owner.close()
        await vi.waitFor(() => expect(runtime.browserBridge?.heldPort).toBeNull(), { timeout: 3000 })
        expect(await readBrowserBridgeOwnerHome(fixture.home)).toBeTruthy()
        const expected = await readFile(manifest(), 'utf8')
        expect(JSON.parse(expected).path).toContain('happy-browser-native-host.mjs')
        const ownerHome = await readBrowserBridgeOwnerHome(fixture.home)
        await writeBrowserBridgeOwnerHome(fixture.home, '/stale')
        await writeFile(manifest(), '{"path":"/deleted/시험판"}')
        await runtime.browserLocalSetup!.status('bv1_' + 'a'.repeat(32))
        expect(await readFile(manifest(), 'utf8')).toBe(expected)
        expect(await readBrowserBridgeOwnerHome(fixture.home)).toBe(ownerHome)
    } finally {
        if (owner.listening) owner.close()
        await runtime.stopBrowserBridge()
    }
})

it('returns a specific disabled error on authenticated control routes, never a token or an upgrade request', async () => {
    vi.stubEnv('HAPPY_DISABLE_BROWSER_BRIDGE', '1')
    const control = await startDaemonControlServer({
        getChildren: () => [], stopSession: () => ({ status: 'not-found' } as any),
        spawnSession: async () => ({ type: 'error', errorMessage: 'unused' } as any), requestShutdown: () => {}, onHappySessionWebhook: () => {},
        portRegistry: { allocate: async () => ({ port: 30000, reused: false }), release: async () => false, readAll: async () => ({}) },
    })
    try {
        for (const path of ['request', 'local-setup/status', 'local-setup/begin']) {
            const res = await fetch(`http://127.0.0.1:${control.port}/browser/${path}`, {
                method: 'POST', headers: { Authorization: `Bearer ${control.controlSecret}`, 'Content-Type': 'application/json' }, body: '{}',
            })
            expect(res.status).toBe(503)
            expect(await res.json()).toMatchObject(path === 'request' ? { code: 'BRIDGE_DISABLED' } : { error: 'BRIDGE_DISABLED' })
        }
        const file = join(configuration.happyHomeDir, 'browser-local-setup.v1.json')
        const key = 'bv1_' + 'a'.repeat(32), other = 'bv1_' + 'b'.repeat(32)
        const grant = { profile: '테스트', pairingId: 'a'.repeat(32) }
        await writeFile(file, JSON.stringify({ version: 1, scopes: { [key]: grant, [other]: grant } }))
        const revoke = await fetch(`http://127.0.0.1:${control.port}/browser/local-setup/revoke`, {
            method: 'POST', headers: { Authorization: `Bearer ${control.controlSecret}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ viewerKey: 'bv1_' + 'a'.repeat(32) }),
        })
        expect(await revoke.json()).toMatchObject({ state: 'revoked' })
        expect(JSON.parse(await readFile(file, 'utf8')).scopes).toEqual({ [key]: null, [other]: grant })
    } finally { await control.stop() }
})

it('does not read a pairing credential when an RPC calls runPairing directly in a test build', async () => {
    vi.stubEnv('HAPPY_DISABLE_BROWSER_BRIDGE', '1')
    fixture.token.mockRejectedValueOnce(new Error('token accessed'))
    const { runPairing, parsePairArgs } = await import('../commands/browserPair')
    try {
        await expect(runPairing(parsePairArgs([]))).rejects.toThrow('BRIDGE_DISABLED')
        expect(fixture.token).not.toHaveBeenCalled()
    } finally { fixture.token.mockReset() }
})

it('registers the native helper for custom hosts without exposing local setup or claiming a local owner', async () => {
    vi.stubEnv('HAPPY_BROWSER_BRIDGE_HOST', '127.0.0.2')
    const runtime = await start()
    try {
        expect(fixture.registrations).toBe(1)
        expect(runtime.browserLocalSetup).toBeUndefined()
        expect(await readBrowserBridgeOwnerHome(fixture.home)).toBeNull()
    } finally { await runtime.stopBrowserBridge() }
})
