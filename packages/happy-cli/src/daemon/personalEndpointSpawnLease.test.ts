import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { Script } from 'node:vm'
import * as os from 'node:os'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'
import { buildPersonalEndpointEnvironment, PERSONAL_ENDPOINT_BINDING_ENV, personalEndpointMarker } from './personalLlmEndpoint'
import { prepareWorkMachineNewSession } from './workMachineNewSession'
import { selectTmuxSpawn } from './tmuxSpawnSelection'
import { buildManagedSessionSpawnEnvironment, buildSpawnRequestEnvironment, isUnsafeRequestKey, overlayManagedCredentialEnvironment, requestEnvironmentReachingSession, stripManagedCredentialConflicts, verifyAiAuthSelection } from './sessionEnv'
import { buildEnvKeyReport, encodeEnvKeyReport, ENV_KEY_REPORT_ENV } from '@/aplus/envKeyReport'
import { guestMatches } from '@/sandbox/sharedSimulator'
import { applySimulatorLaunch, simulatorLaunch } from '@/sandbox/iosSimulator'

// Execute the actual daemon closure with process/network boundaries replaced. This catches
// early returns and rejected promises without starting a daemon or copying its cleanup logic.
const source = ts.createSourceFile('run.ts', readFileSync(new URL('./run.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true)
let initializer: ts.Expression | undefined
function find(node: ts.Node): void {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'spawnSessionUnchecked') initializer = node.initializer
    ts.forEachChild(node, find)
}
find(source)
if (!initializer) throw new Error('Daemon spawn entry point missing')
const compiled = new Script(ts.transpileModule(`(${initializer.getText(source)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText)
const selection = { kind: 'personal-endpoint', issuer: 'https://studio.test', ownerUserId: 'owner', endpointId: 'ep', generation: 1, ticket: 'a'.repeat(43) } as const
const options = { directory: '/fixture', agent: 'claude', aiAuthSelection: selection, mcpConfigProjectId: 'project' }
type Result = { type: string; sessionId?: string; errorMessage?: string }
function fixture(sharedEnvironment: Record<string, string> = {}) {
    const claim = vi.fn()
    const rule = { machineId: 'pc', userId: 'u', companyId: 'org', projectId: 'project', accountId: 'account' }
    const env = buildPersonalEndpointEnvironment(selection, 'pc', { version: 1, leaseId: 'lease', baseUrl: 'http://127.0.0.1:1234/inference/lease', relayToken: 'relay-secret-long-value', model: 'local-model', modelTiers: {}, maxContextTokens: 32768, apiTimeoutMs: 30000, workspace: { projectId: 'project' }, purpose: 'start' })
    const release = vi.fn(async () => undefined)
    const acquire = vi.fn(async () => env)
    const overlay = vi.fn(async (_selection: unknown, value: Record<string, string>) => value)
    const inject = vi.fn((): Record<string, string> => ({}))
    const spawn = vi.fn(async (): Promise<Result> => ({ type: 'success', sessionId: 'child' }))
    const deps = {
        applySimulatorLaunch, simulatorLaunch, guestMatches, readGuestPolicy: () => rule,
        authenticatedAccountId: async () => 'account', mcpCallerGrantConsumer: { consume: () => ({ ok: true, grant: 'test' }) },
        join, process, os, logger: { debug: vi.fn(), warn: vi.fn() }, fs: { access: vi.fn(async () => undefined) },
        launchReadiness: { isReady: () => true }, standaloneWindows: undefined,
        configuration: { happyHomeDir: '/fixture/home' }, machineId: 'pc',
        prepareAdditionalDirectories: async () => ({ accepted: [], skipped: [] }),
        resolveDaemonAllowedRoot: () => undefined, resolveDaemonApprovedRoots: () => undefined,
        prepareAgentPlanLaunch: () => ({ ok: true, environment: {}, claim }),
        readTrustedStudioOrigin: () => 'https://studio.test', agentPlanThreadsDir: () => '/fixture/threads', agentPlanGrantConsumer: {},
        normalizeSessionSource: () => undefined, ownedMachineLaunches: new Map(), machineRotationFor: async () => null,
        personalEndpointEnvironment: acquire, PERSONAL_ENDPOINT_BINDING_ENV, readSetupTokenResumeSelection: () => undefined,
        applyManualPersonal: overlay, readAppliedOrgLlmEndpoint: () => undefined, personalEndpointMarker,
        injectMcpCallerGrant: inject, stripManagedCredentialConflicts, buildSpawnRequestEnvironment,
        injectCheckpointSpawnContext: (value: object) => value, buildSessionRequesterEnv: () => ({}), expandEnvironmentVariables: (value: object) => value,
        ENV_KEY_REPORT_ENV, encodeEnvKeyReport, buildEnvKeyReport, isUnsafeRequestKey, requestEnvironmentReachingSession,
        releasePersonalEndpointEnvironment: release, pendingMachineStarts: new Set(),
        credentials: { token: 'fixture' }, managedIdentity: { status: 'inactive' }, lessonStudioOrigin: undefined,
        applyLessonLaunchEnvironment: async ({ environment }: { environment: object }) => ({ environment, decision: { owner: 'none', reason: 'fixture' } }),
        overlayManagedCredentialEnvironment, orgScopeHintEnvironment: () => ({}), replaceApprovedWriteRootsInEnvironment: () => undefined,
        resolveSandboxTrustFloor: () => 'fixture', browserTaskBroker: undefined, browserTaskLineage: () => ({}),
        sharedSessionEnv: () => sharedEnvironment,
        browserTaskSpawnSeed: () => ({ registration: undefined, environment: {} }),
        prepareLaunchMcpServers: () => ({ environment: {}, report: async () => undefined }),
        shouldFilterSpawnCredentials: () => false, resolveInheritedSpawnEnvironment: () => ({}), isTmuxAvailable: async () => false, selectTmuxSpawn,
        ownedPipeOnlyLaunch: undefined, contextOwnedChildren: new Map(), resolveRegularSpawnAgentArgs: () => ['claude'],
        applyAppliedAiAuthSourceEnv: (value: object) => value, applyConfirmedPromptDeliveryFlag: (value: object) => value,
        buildManagedSessionSpawnEnvironment, verifyAiAuthSelection, writeScopeRuntime: undefined, spawnTrackedHappyProcess: spawn,
        workMachine: null, prepareWorkMachineNewSession, daemonCreatedSessionMetadata: () => ({ path: '/fixture' }),
        persistDaemonCreatedSession: async () => ({ status: 'committed' }),
    }
    const start = compiled.runInNewContext(deps) as (input: typeof options) => Promise<Result>
    return { claim, rule, start: (patch = {}) => start({ ...options, ...patch }), release, acquire, overlay, inject, spawn, env }
}

describe('personal relay custody during daemon start', () => {
    it('releases a just-acquired lease when credential overlay throws', async () => {
        const f = fixture(); f.overlay.mockRejectedValueOnce(new Error('overlay-rejected'))
        expect(await f.start()).toMatchObject({ type: 'error', errorMessage: expect.stringContaining('overlay-rejected') })
        expect(f.acquire).toHaveBeenCalledOnce()
        expect(f.release).toHaveBeenCalledExactlyOnceWith(f.env)
    })
    it('releases when launch preparation throws after applying the credential', async () => {
        const f = fixture(); f.inject.mockImplementationOnce(() => { throw new Error('mcp-rejected') })
        expect(await f.start()).toMatchObject({ type: 'error', errorMessage: expect.stringContaining('mcp-rejected') })
        expect(f.acquire).toHaveBeenCalledOnce()
        expect(f.release).toHaveBeenCalledExactlyOnceWith(f.env)
    })
    it('releases when invalid environment validation returns before finishSpawn', async () => {
        const f = fixture(); f.inject.mockReturnValueOnce({ BAD: '${UNSET_FIXTURE_VARIABLE}' })
        expect(await f.start()).toMatchObject({ type: 'error', errorMessage: expect.stringContaining('Session environment is invalid') })
        expect(f.acquire).toHaveBeenCalledOnce()
        expect(f.spawn).not.toHaveBeenCalled()
        expect(f.release).toHaveBeenCalledExactlyOnceWith(f.env)
    })
    it('awaits and releases a rejected child spawn', async () => {
        const f = fixture(); f.spawn.mockRejectedValueOnce(new Error('spawn-rejected'))
        expect(await f.start()).toMatchObject({ type: 'error', errorMessage: expect.stringContaining('spawn-rejected') })
        expect(f.spawn).toHaveBeenCalledOnce()
        expect(f.release).toHaveBeenCalledExactlyOnceWith(f.env)
    })
    it('releases a child launch refusal once', async () => {
        const f = fixture(); f.spawn.mockResolvedValueOnce({ type: 'error', errorMessage: 'child-refused' })
        expect(await f.start()).toMatchObject({ type: 'error', errorMessage: 'child-refused' })
        expect(f.spawn).toHaveBeenCalledOnce()
        expect(f.release).toHaveBeenCalledExactlyOnceWith(f.env)
    })
    it('transfers custody on confirmed success without releasing the live child relay', async () => {
        const f = fixture()
        expect(await f.start()).toMatchObject({ type: 'success', sessionId: 'child', appliedAiAuthSource: 'personal-endpoint' })
        expect(f.spawn).toHaveBeenCalledOnce()
        expect(f.release).not.toHaveBeenCalled()
    })
    it('preserves the shared browser endpoints alongside the personal relay on spawn', async () => {
        const endpoints = {
            HAPPY_BROWSER_TASK_RUNTIME_URL: 'http://127.0.0.1:4321',
            HAPPY_BROWSER_TASK_BROKER_SOCKET: '/tmp/공용 브라우저/broker.sock',
            HAPPY_BROWSER_TASK_TENANCY: 'shared', HAPPY_BROWSER_TASK_HOST_MODE: 'dedicated-host',
        }
        const session = fixture(endpoints)
        expect(await session.start()).toMatchObject({ type: 'success', appliedAiAuthSource: 'personal-endpoint' })
        expect(session.spawn).toHaveBeenCalledWith(expect.objectContaining({ env: expect.objectContaining(endpoints) }))
        expect(session.release).not.toHaveBeenCalled()
    })
})

it.each(['vm', 'mac'])('checks %s and account before spending the plan grant', async kind => {
    const request = { [simulatorLaunch]: kind + ':["org","u","project"]', mcpCallerGrantEnvelope: 'valid' }
    for (const scenario of ['allowed', 'personal', 'missing binding', 'wrong account', 'wrong project']) {
        const f = fixture()
        f.inject.mockReturnValueOnce({ SAYCODE_AGENT_DEPTH: '0', HAPPY_PROJECT_SANDBOX_CONFIG: '{"enabled":true}' })
        if (kind === 'mac') Object.assign(f.rule, { local: true })
        if (scenario === 'wrong account') f.rule.accountId = 'other'
        if (scenario === 'wrong project') f.rule.projectId = 'other'
        const result = await f.start({ ...request, ...(scenario === 'personal' && { [simulatorLaunch]: true }),
            ...(scenario === 'missing binding' && { mcpCallerGrantEnvelope: undefined }) })
        if (scenario === 'allowed') {
            expect(result, result.errorMessage).toMatchObject({ type: 'success' })
            expect(f.claim).toHaveBeenCalledOnce()
        } else {
            expect(result).toMatchObject({ type: 'error', errorMessage: expect.stringContaining('IOS_SIMULATOR_UNAVAILABLE') })
            expect(f.claim).not.toHaveBeenCalled()
            expect(f.spawn).not.toHaveBeenCalled()
        }
    }
})
