import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { BrowserBridge } from '@/daemon/browserBridge'
import { BrowserLocalSetup } from '@/daemon/browserLocalSetup'
import { readBrowserSetupPolicy, writeBrowserSetupPolicy } from '@/daemon/browserLocalSetupStore'
import { startDaemonControlServer } from '@/daemon/controlServer'
import { readDaemonControlPort } from '@/daemon/browserClient'
import { fetchBrowserExtensionScope, type ChromeProjectCaller } from '@/daemon/browserExtensionScope'
import { createPolicyGrantStore } from './grants'
import { createProtectedToolAccess } from './protectedToolAccess'
import { protectedBrowserRequest } from './protectedBrowserBridge'
import type { PolicyApprover } from './policyGate'

vi.mock('@/daemon/browserClient', async importOriginal => ({
    ...await importOriginal<typeof import('@/daemon/browserClient')>(),
    readDaemonControlPort: vi.fn(),
}))

afterEach(() => vi.unstubAllEnvs())

it('remembers basic Chrome access for the authenticated pairing and revokes it without disconnecting', async () => {
    const viewerKey = 'bv1_abcdefghijklmnopqrstuvwxyz012345'
    const authToken = 'fixture-auth-token'
    const delivered = vi.fn()
    const testHome = await mkdtemp(join(tmpdir(), 'happy-chrome-basic-'))
    const setupFile = join(testHome, 'browser-local-setup.v1.json')
    let policyRevision = 'a'.repeat(64)
    let mayRememberChrome = true
    const extensionScope = vi.fn<(_signal?: AbortSignal, _projectCaller?: ChromeProjectCaller) => Promise<{ viewerKey: string; account: string }>>(
        async () => ({ viewerKey, account: 'Fixture' }),
    )
    const persistPolicy = vi.fn(writeBrowserSetupPolicy)
    const approve = vi.fn<PolicyApprover['requestPolicyApproval']>(async request => ({
        approved: true, policyGrant: 'once', hostToolConsentVersion: 1,
        ...(request.args.chromeBasicAccessVersion === 1 ? { chromeBasicAccessConsent: 1 as const } : {}),
    }))
    const nextSession = (admit?: <T>(work: () => Promise<T>) => Promise<T>) => protectedBrowserRequest({
        access: () => access, signal: new AbortController().signal, admit,
    })
    const createAccess = () => createProtectedToolAccess({
        grants: createPolicyGrantStore(), approver: () => ({ requestPolicyApproval: approve }),
        unattended: () => false, checkPolicy: () => ({ revision: policyRevision, chromeRevision: policyRevision, mayRememberChrome }),
    })
    let access = createAccess()
    let bridge = new BrowserBridge({ authToken })
    const makeSetup = () => new BrowserLocalSetup({
        bridge, port: 41777, readToken: async () => authToken,
        extension: () => ({ directory: '/fixture', id: 'emaponnolfbhnoaabgiebjmbdlmoifke', version: '0.3.1' }),
        persistPolicy: policy => persistPolicy(setupFile, policy),
        extensionScope,
        settingsScope: async (token, origin) => token === `aps_${'a'.repeat(43)}` && origin === 'https://studio.test'
            ? viewerKey : 'bv1_abcdefghijklmnopqrstuvwxyz012346',
    })
    const start = async () => {
        const control = await startDaemonControlServer({ browserBridge: bridge, browserLocalSetup: makeSetup(),
            getChildren: () => [], stopSession: () => ({ status: 'not-found' } as any),
            spawnSession: async () => ({ type: 'error', errorMessage: 'unused' } as any),
            requestShutdown: () => {}, onHappySessionWebhook: () => {},
            portRegistry: { allocate: async () => ({ port: 30000, reused: false }), release: async () => false, readAll: async () => ({}) },
        })
        vi.mocked(readDaemonControlPort).mockResolvedValue(control)
        return control
    }
    const connect = (config: { token: string; viewerKey: string; pairingId: string; profile: string }) => {
        const ws = new class extends EventEmitter {
            send(raw: string) {
                const { id, method } = JSON.parse(raw)
                delivered(method)
                queueMicrotask(() => this.emit('message', JSON.stringify({ id, result: { tabs: [] } })))
            }
            close() { this.emit('close') }
        }()
        expect(bridge.handleConnection(ws, config)).toBe(true)
    }
    vi.stubEnv('HAPPY_BROWSER_VIEWER_KEY', viewerKey)
    const config = await makeSetup().connect('Work Chrome')
    connect(config)
    let control = await start()
    const post = async (path: string, body: unknown) => fetch(`http://127.0.0.1:${control.port}/browser/${path}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${control.controlSecret}` },
        body: JSON.stringify(body),
    })
    try {
        approve.mockImplementationOnce(async () => ({ approved: false, policyGrant: 'once' }))
        await expect(nextSession()('tabs_list', {})).rejects.toThrow('TOOL_ACCESS_DENIED')
        expect(delivered).not.toHaveBeenCalled()
        access.dispose(); access = createAccess()
        await nextSession()('tabs_open', { url: 'https://example.test/' })
        expect(approve.mock.calls.at(-1)?.[0].args).toMatchObject({ chromeBasicAccessVersion: 1 })
        await nextSession()('tabs_list', {})
        await nextSession()('snapshot', { tabId: 1 })
        await nextSession()('scroll', { tabId: 1, deltaY: 100 })
        await nextSession()('navigate', { tabId: 1, url: 'https://example.test/properties' })
        expect(approve).toHaveBeenCalledTimes(2)
        await nextSession()('click', { tabId: 1, ref: '@e1' })
        expect(approve.mock.calls.at(-1)?.[0].args).not.toHaveProperty('chromeBasicAccessVersion')
        expect(approve).toHaveBeenCalledTimes(3)
        await nextSession()('fill', { tabId: 1, ref: '@e2', value: 'fixture' })
        expect(approve.mock.calls.at(-1)?.[0].args).not.toHaveProperty('chromeBasicAccessVersion')
        expect(approve).toHaveBeenCalledTimes(4)

        access.dispose(); access = createAccess()
        await control.stop()
        bridge = new BrowserBridge({ authToken, setupPolicy: await readBrowserSetupPolicy(setupFile) })
        connect(config)
        control = await start()
        await nextSession()('snapshot', { tabId: 2 })
        expect(approve).toHaveBeenCalledTimes(4)

        const status = await (await post('local-setup/status', { viewerKey })).json()
        expect(status).toMatchObject({ state: 'connected', chromeBasicAccess: true })
        const dispatched = delivered.mock.calls.length
        await expect(nextSession(async work => {
            expect((await post('local-setup/revoke-basic', { viewerKey })).ok).toBe(true)
            return work()
        })('snapshot', { tabId: 2 })).rejects.toMatchObject({ code: 'CHROME_BASIC_ACCESS_CHANGED' })
        expect(delivered).toHaveBeenCalledTimes(dispatched)
        expect(await (await post('local-setup/status', { viewerKey })).json()).toMatchObject({ state: 'connected', chromeBasicAccess: false })
        await nextSession()('snapshot', { tabId: 2 })
        expect(approve).toHaveBeenCalledTimes(5)
        policyRevision = 'b'.repeat(64)
        await nextSession()('snapshot', { tabId: 2 })
        expect(approve).toHaveBeenCalledTimes(6)
        await nextSession()('navigate', { tabId: 2, url: 'file:///fixture/private' })
        expect(approve).toHaveBeenCalledTimes(7)
        expect(approve.mock.calls.at(-1)?.[0].args).not.toHaveProperty('chromeBasicAccessVersion')

        mayRememberChrome = false
        await nextSession()('snapshot', { tabId: 2 })
        expect(approve).toHaveBeenCalledTimes(8)
        expect(approve.mock.calls.at(-1)?.[0].args).not.toHaveProperty('chromeBasicAccessVersion')
        mayRememberChrome = true

        await makeSetup().revoke(viewerKey)
        const currentConfig = await makeSetup().connect('Work Chrome')
        connect(currentConfig)
        await nextSession()('snapshot', { tabId: 2 })
        expect(approve).toHaveBeenCalledTimes(9)

        expect((await post('local-setup/revoke-basic', { viewerKey })).ok).toBe(true)
        delivered.mockClear()
        extensionScope.mockRejectedValueOnce(new Error('SCOPE_UNAVAILABLE'))
        await expect(nextSession()('tabs_list', {})).rejects.toMatchObject({ code: 'CHROME_BASIC_ACCESS_OWNER_UNVERIFIED' })
        extensionScope.mockResolvedValueOnce({ viewerKey: 'bv1_abcdefghijklmnopqrstuvwxyz012346', account: 'Other' })
        await expect(nextSession()('tabs_list', {})).rejects.toMatchObject({ code: 'CHROME_BASIC_ACCESS_OWNER_MISMATCH' })
        persistPolicy.mockRejectedValueOnce(new Error('EACCES'))
        await expect(nextSession()('tabs_list', {})).rejects.toMatchObject({ code: 'CHROME_BASIC_ACCESS_SAVE_FAILED' })
        expect(delivered).not.toHaveBeenCalled()
        expect((await readBrowserSetupPolicy(setupFile))[viewerKey]?.basicAccess).not.toHaveProperty('policyRevision')

        approve.mockResolvedValueOnce({ approved: true, policyGrant: 'once', hostToolConsentVersion: 1 })
        await nextSession()('tabs_list', {})
        expect(delivered).toHaveBeenCalledExactlyOnceWith('tabs_list')
        expect((await readBrowserSetupPolicy(setupFile))[viewerKey]?.basicAccess).not.toHaveProperty('policyRevision')
        await nextSession()('tabs_list', {})
        expect((await readBrowserSetupPolicy(setupFile))[viewerKey]?.basicAccess).toHaveProperty('policyRevision', policyRevision)

        expect((await post('local-setup/revoke-basic', { viewerKey })).ok).toBe(true)
        const studio = vi.fn(async (_url: string, init: RequestInit) => {
            const headers = new Headers(init.headers)
            if (headers.get('Authorization') !== 'Bearer company-credential'
                || headers.get('X-Aplus-Caller-Grant') !== 'encoded.signature'
                || headers.get('X-Aplus-Project-Id') !== 'project-1') return new Response(null, { status: 401 })
            return Response.json({ viewerKey, account: { label: 'Fixture' } })
        })
        const checkStudio = (signal?: AbortSignal, projectCaller?: ChromeProjectCaller) =>
            fetchBrowserExtensionScope({ origin: 'https://studio.test', machineId: 'machine-1', token: 'company-credential',
                fetch: studio, signal, projectCaller })
        extensionScope.mockImplementationOnce(() => checkStudio())
        await expect(nextSession()('tabs_list', {})).rejects.toMatchObject({ code: 'CHROME_BASIC_ACCESS_OWNER_MISMATCH' })
        extensionScope.mockImplementationOnce(checkStudio)
        vi.stubEnv('HAPPY_APLUS_MCP_CALLER_GRANT', 'expired.signature')
        vi.stubEnv('HAPPY_APLUS_MCP_CONFIG_URL', 'https://studio.test/api/me/mcp-config?project_id=project-1')
        const dispatchedBeforeRefusal = delivered.mock.calls.length
        await expect(nextSession()('tabs_list', {})).rejects.toMatchObject({
            code: 'CHROME_BASIC_ACCESS_PROJECT_UNVERIFIED',
            message: expect.stringContaining('Reopen the Project conversation'),
        })
        expect(delivered).toHaveBeenCalledTimes(dispatchedBeforeRefusal)
        expect((await readBrowserSetupPolicy(setupFile))[viewerKey]?.basicAccess).not.toHaveProperty('policyRevision')

        extensionScope.mockImplementationOnce(checkStudio)
        vi.stubEnv('HAPPY_APLUS_MCP_CALLER_GRANT', 'encoded.signature')
        studio.mockResolvedValueOnce(Response.json({
            viewerKey: 'bv1_abcdefghijklmnopqrstuvwxyz012346', account: { label: 'Other' },
        }))
        await expect(nextSession()('tabs_list', {})).rejects.toMatchObject({ code: 'CHROME_BASIC_ACCESS_OWNER_MISMATCH' })
        expect(delivered).toHaveBeenCalledTimes(dispatchedBeforeRefusal)
        expect((await readBrowserSetupPolicy(setupFile))[viewerKey]?.basicAccess).not.toHaveProperty('policyRevision')

        extensionScope.mockImplementationOnce(checkStudio)
        await nextSession()('tabs_list', {})
        expect(studio).toHaveBeenCalledTimes(4)
        expect((await readBrowserSetupPolicy(setupFile))[viewerKey]?.basicAccess).toHaveProperty('policyRevision', policyRevision)
        const approvals = approve.mock.calls.length
        await nextSession()('scroll', { tabId: 2, deltaY: 100 })
        access.dispose(); access = createAccess()
        await control.stop()
        bridge = new BrowserBridge({ authToken, setupPolicy: await readBrowserSetupPolicy(setupFile) })
        connect(currentConfig)
        control = await start()
        await nextSession()('snapshot', { tabId: 2 })
        expect(studio).toHaveBeenCalledTimes(4)
        expect(approve).toHaveBeenCalledTimes(approvals)

        const { basicAccessGeneration } = await (await post('local-setup/status', { viewerKey })).json() as { basicAccessGeneration: string }
        const enable = { viewerKey, operationId: currentConfig.pairingId, basicAccessGeneration, studioOrigin: 'https://studio.test', studioToken: `aps_${'a'.repeat(43)}` }
        expect((await post('local-setup/allow-basic', { ...enable, studioToken: 'daemon-account-token' })).status).toBe(400)
        expect((await post('local-setup/allow-basic', { ...enable, studioOrigin: 'https://other.test' })).status).toBe(409)
        expect((await post('local-setup/allow-basic', { ...enable, studioToken: `aps_${'b'.repeat(43)}` })).status).toBe(409)
        expect((await post('local-setup/allow-basic', { ...enable, operationId: config.pairingId })).status).toBe(409)
        expect(await (await post('local-setup/allow-basic', enable)).json()).toEqual({ allowed: true })
        expect((await post('local-setup/allow-basic', enable)).status).toBe(409)
        expect((await readBrowserSetupPolicy(setupFile))[viewerKey]?.basicAccess).not.toHaveProperty('policyRevision')
        await control.stop()
        bridge = new BrowserBridge({ authToken, setupPolicy: await readBrowserSetupPolicy(setupFile) })
        connect(currentConfig)
        control = await start()
        policyRevision = 'c'.repeat(64)
        await nextSession()('snapshot', { tabId: 3 })
        expect(approve).toHaveBeenCalledTimes(approvals)
        await nextSession()('click', { tabId: 3, ref: '@e1' })
        expect(approve).toHaveBeenCalledTimes(approvals + 1)
        mayRememberChrome = false
        await nextSession()('snapshot', { tabId: 3 })
        expect(approve).toHaveBeenCalledTimes(approvals + 2)
        mayRememberChrome = true
        expect((await post('local-setup/revoke-basic', { viewerKey })).ok).toBe(true)

        vi.stubEnv('HAPPY_BROWSER_VIEWER_KEY', 'bv1_abcdefghijklmnopqrstuvwxyz012346')
        await expect(nextSession()('snapshot', { tabId: 2 })).rejects.toMatchObject({ code: 'NO_EXTENSION_CONNECTED' })
        expect(approve).toHaveBeenCalledTimes(approvals + 2)
        vi.stubEnv('HAPPY_BROWSER_VIEWER_KEY', viewerKey)
        const setup = makeSetup()
        const credentials = { studioOrigin: enable.studioOrigin, studioToken: enable.studioToken }
        const linked = await setup.begin(viewerKey, 'Work Chrome', 'oonefemjapkafdiibkllemkjdlmmblbc', credentials)
        connect(await setup.consume(linked.operationId))
        await nextSession()('click', { tabId: 3, ref: '@e1' })
        await nextSession()('fill', { tabId: 3, ref: '@e2', value: '한글' })
        expect(approve).toHaveBeenCalledTimes(approvals + 2)
        expect((await post('local-setup/revoke-basic', { viewerKey })).ok).toBe(true)
        await nextSession()('click', { tabId: 3, ref: '@e1' })
        expect(approve).toHaveBeenCalledTimes(approvals + 3)
    } finally { access.dispose(); await control.stop(); await rm(testHome, { recursive: true, force: true }) }
})

it('keeps legacy grants read-only and binds general controls to a new pairing', async () => {
    const { isChromeBasicOperation, GENERAL_CHROME_APPROVAL } = await import('@/daemon/chromeBasicAccess')
    for (const [method, args] of [['click', {tabId: 3, ref: '@e1'}], ['fill', {tabId: 3, ref: '@e2', value: '한글'}], ['screenshot', {tabId: 3}], ['tabs_close', {tabId: 3}]] as const) {
        expect(isChromeBasicOperation(method, args)).toBe(false)
        expect(isChromeBasicOperation(method, args, GENERAL_CHROME_APPROVAL)).toBe(true)
    }
    expect(isChromeBasicOperation('click', {ref: '@e1'}, GENERAL_CHROME_APPROVAL)).toBe(false)
    expect(isChromeBasicOperation('evaluate', {tabId: 3}, GENERAL_CHROME_APPROVAL)).toBe(false)
})

it.each(['BRIDGE_PORT_IN_USE', 'BRIDGE_DISABLED'] as const)('reports %s before pairing or asking for approval', async code => {
    const bridge = new BrowserBridge({ authToken: 'fixture' })
    bridge.setListenerUnavailable(41777)
    vi.stubEnv('HAPPY_DISABLE_BROWSER_BRIDGE', code === 'BRIDGE_DISABLED' ? '1' : undefined)
    const control = await startDaemonControlServer({ browserBridge: code === 'BRIDGE_DISABLED' ? undefined : bridge,
        getChildren: () => [], stopSession: () => ({ status: 'not-found' } as any),
        spawnSession: async () => ({ type: 'error', errorMessage: 'unused' } as any),
        requestShutdown: () => {}, onHappySessionWebhook: () => {},
        portRegistry: { allocate: async () => ({ port: 30000, reused: false }), release: async () => false, readAll: async () => ({}) },
    })
    vi.mocked(readDaemonControlPort).mockResolvedValue(control)
    const approve = vi.fn<PolicyApprover['requestPolicyApproval']>()
    const access = createProtectedToolAccess({
        grants: createPolicyGrantStore(), approver: () => ({ requestPolicyApproval: approve }),
        unattended: () => false, checkPolicy: () => ({ revision: 'a'.repeat(64), chromeRevision: 'a'.repeat(64), mayRememberChrome: false }),
    })
    try {
        const request = protectedBrowserRequest({ access: () => access, signal: new AbortController().signal })
        await expect(request('tabs_list', {})).rejects.toMatchObject({ code })
        expect(approve).not.toHaveBeenCalled()
    } finally { access.dispose(); await control.stop() }
})
