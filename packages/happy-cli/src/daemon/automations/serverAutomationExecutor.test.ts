import { afterEach, describe, expect, it, vi } from 'vitest'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { execFileSync } from 'node:child_process'
import { fetchAutomationProjectEnvironment } from './automationProjectEnvironment'
import { exchangeAutomationMcpCallerGrant } from './automationMcpCallerGrant'
import { preflightAutomationConnectors } from './automationConnectorPreflight'
import { readExpectedConnectors } from '@/aplus/fetchAplusMcpServers'
import { expandEnvironmentVariables } from '@/utils/expandEnvVars'
import { buildConnectorToolGuidance, listExpectedMcpServices } from '@/aplus/connectorToolGuidance'
import { buildClaudeSystemPromptOptions } from '@/claude/claudePrompt'

import {
  MAX_GITHUB_WORKER_SESSIONS,
  NEVER_RUN_AT,
  runServerAutomationTick,
  type ServerAutomationExecutorInput,
  DIRTY_WORKTREE_RETENTION_MS,
  DIRTY_WORKTREE_WARN_AFTER_ATTEMPTS,
  MAX_GITHUB_WORKER_RUNTIME_MS,
  RUN_HEARTBEAT_MAX_MS,
} from './serverAutomationExecutor'

// 상한을 상수에서 끌어와 만든다. 개수를 하드코딩하면 상한을 올릴 때 테스트가
// "한계에 도달했다" 를 더는 재현하지 못하면서 조용히 통과한다.
const workerSessionIds = (prefix: string, count = MAX_GITHUB_WORKER_SESSIONS) => Array.from(
  { length: count },
  (_, index) => `${prefix}-${index + 1}`,
)
import type { AutomationMcpCallerGrantResult } from './automationMcpCallerGrant'
import type { EncryptedServerAutomation } from './serverAutomationCache'
import type { ServerAutomationRuntimeState } from './serverAutomationRuntimeStore'
import { MAX_WORKTREE_CLEANUP_ATTEMPTS } from './worktreeCleanupGiveUp'
import { AGENT_TASK_CLIENT_PATH } from './agentTaskClient'
import { withInboxItemInstruction } from './automationDomain'
import { buildScheduledRunPrompt } from '@/utils/scheduledRunPrompt'
import { buildSandboxRuntimeConfig } from '@/sandbox/config'

function cacheRecord(generation = 2, migrationPending = false) {
  return {
    automationId: 'automation-1', revision: 2, generation, payloadVersion: 1 as const,
    payloadCiphertext: 'encrypted-payload', machineKeyVersion: 1,
    machineKeyEnvelope: 'encrypted-envelope', paused: false, migrationPending, enabledAt: 1,
    runRequestedAt: null,
  }
}

function runtime(initial: ServerAutomationRuntimeState) {
  let state = structuredClone(initial)
  return {
    read: vi.fn(() => structuredClone(state)),
    write: vi.fn((next: ServerAutomationRuntimeState) => { state = structuredClone(next) }),
    state: () => structuredClone(state),
  }
}

function setup(options: { generation?: number; migrationPending?: boolean; claim?: { ok: boolean; value?: any; error?: string } } = {}) {
  const now = 1_000_000
  const store = runtime({
    schedules: [{ automationId: 'automation-1', generation: 2, nextRunAt: now, lastSessionId: null }],
    pendingReports: [],
  })
  const transport = {
    claim: vi.fn(async (_input: any): Promise<any> => options.claim ?? ({ ok: false, error: 'offline' })),
    start: vi.fn(async (_input: any): Promise<any> => ({ ok: true, value: { runLeaseExpiresAt: now + 300_000 } })),
    heartbeat: vi.fn(async (_input: any): Promise<any> => ({ ok: true, value: { runLeaseExpiresAt: now + 300_000 } })),
    report: vi.fn(async (_input: any): Promise<any> => ({ ok: true, value: { idempotent: false } })),
  }
  const runScript = vi.fn(async () => ({ ok: true, stdout: '' }))
  const queryGithubPullRequests = vi.fn<ServerAutomationExecutorInput['queryGithubPullRequests']>(async () => ({
    ok: true,
    pullRequests: [],
  }))
  const queryGithubPullRequestFiles = vi.fn<
    ServerAutomationExecutorInput['queryGithubPullRequestFiles']
  >(async () => ({ ok: true, files: [] }))
  const queryGithubIssues = vi.fn<ServerAutomationExecutorInput['queryGithubIssues']>(async () => ({
    ok: true,
    issues: [],
  }))
  const notifyGithubTrigger = vi.fn<ServerAutomationExecutorInput['notifyGithubTrigger']>()
  const resolveGithubIssueProgressMarkerIdentity = vi.fn<ServerAutomationExecutorInput['resolveGithubIssueProgressMarkerIdentity']>(async () => ({
    ok: true,
    actor: 'automation-bot',
    repository: 'acme/app',
  }))
  const createGithubIssueProgressMarker = vi.fn<ServerAutomationExecutorInput['createGithubIssueProgressMarker']>(async () => ({
    ok: true,
    reactionId: 321,
  }))
  const removeGithubIssueProgressMarker = vi.fn<ServerAutomationExecutorInput['removeGithubIssueProgressMarker']>(async () => ({
    ok: true,
    removed: true,
  }))
  const dispatchAgentTask = vi.fn<ServerAutomationExecutorInput['dispatchAgentTask']>(async () => ({
    ok: true,
    dispatch: null,
  }))
  const maintainAgentTaskLease = vi.fn<ServerAutomationExecutorInput['maintainAgentTaskLease']>()
  const ensureReviewObjects = vi.fn<NonNullable<ServerAutomationExecutorInput['ensureReviewObjects']>>(
    async () => ({ ok: true, fetched: [] }),
  )
  const spawnSession = vi.fn<ServerAutomationExecutorInput['spawnSession']>(async () => ({
    ok: true as const,
    sessionId: 'session-1',
  }))
  const resumeSession = vi.fn<ServerAutomationExecutorInput['resumeSession']>(async () => ({
    ok: false as const,
    error: 'target session unavailable',
    shouldFallback: true,
  }))
  const resolveProjectEnvironment = vi.fn(async () => ({ ok: true as const, environmentVariables: { PROJECT_SECRET: 'project-value', GROUP_ONLY: 'group-value' } }))
  const resolveMcpSpawnContext = vi.fn(async (): Promise<AutomationMcpCallerGrantResult> => ({
    ok: true as const,
    value: {
      mcpCallerGrant: 'SIGNED-GRANT', mcpConfigProjectId: 'P-1', bindingStatus: 'BOUND',
      connectorPolicy: 'required', requiredConnectors: ['gmail'],
    },
  }))
  const preflightMcpConnectors = vi.fn<ServerAutomationExecutorInput['preflightMcpConnectors']>(async () => ({
    ok: true as const, availableConnectors: ['gmail'],
  }))
  const linkSession = vi.fn(async (): Promise<{ ok: boolean; error?: string; skipped?: boolean }> => ({ ok: true }))
  const decryptPayload = vi.fn((_automation: EncryptedServerAutomation, _machineSecretKey: Uint8Array) => ({
    name: 'name', schedule: { kind: 'interval' as const, minutes: 15 }, prompt: 'prompt',
    directory: '/repo', scriptCommand: null, suppressSilent: false, agent: 'claude' as const,
  }))
  const logDebug = vi.fn()
  const prepareGithubWorktree = vi.fn<ServerAutomationExecutorInput['prepareGithubWorktree']>(async ({ runId, onPlanned }) => {
    const plan = {
      directory: `/isolated/${runId}`,
      worktreePath: `/isolated/${runId}`,
      repositoryRoot: '/repo',
    }
    onPlanned(plan)
    return { ok: true as const, ...plan }
  })
  const discardGithubWorktree = vi.fn<ServerAutomationExecutorInput['discardGithubWorktree']>(async () => ({
    ok: true as const,
  }))
  const input: ServerAutomationExecutorInput = {
    cache: { read: () => ({
      cursor: 1n, serverTime: now, syncedAt: now, pendingAcknowledgements: [],
      automations: [cacheRecord(options.generation, options.migrationPending)],
    }) },
    runtimeStore: store,
    machineSecretKey: new Uint8Array(32),
    now,
    transport,
    decryptPayload,
    runScript,
    queryGithubPullRequests,
    queryGithubPullRequestFiles,
    queryGithubIssues,
    notifyGithubTrigger,
    resolveGithubIssueProgressMarkerIdentity,
    createGithubIssueProgressMarker,
    removeGithubIssueProgressMarker,
    dispatchAgentTask,
    ensureReviewObjects,
    maintainAgentTaskLease,
    resolveProjectEnvironment,
    resolveMcpSpawnContext,
    preflightMcpConnectors,
    linkSession,
    resumeSession,
    spawnSession,
    prepareGithubWorktree,
    discardGithubWorktree,
    isSessionRunning: vi.fn(() => false),
    stopSession: vi.fn(() => true),
    isDirectoryInUse: vi.fn(() => false),
    randomId: () => 'report-1',
    logDebug,
  }
  return {
    input, store, transport, decryptPayload, logDebug, runScript, queryGithubPullRequests, queryGithubPullRequestFiles,
    stopSession: input.stopSession,
    queryGithubIssues, notifyGithubTrigger, dispatchAgentTask, maintainAgentTaskLease,
    ensureReviewObjects,
    resolveGithubIssueProgressMarkerIdentity, createGithubIssueProgressMarker,
    removeGithubIssueProgressMarker,
    resolveMcpSpawnContext, preflightMcpConnectors, linkSession, resumeSession, spawnSession,
    prepareGithubWorktree, discardGithubWorktree, now,
  }
}

describe('legacy workspace preclaim admission', () => {
  it('defers worktree cleanup without spending its retry budget when the workspace is busy', async () => {
    const f = setup()
    const cache = f.input.cache.read()
    f.input.cache.read = () => ({ ...cache, automations: cache.automations.map(row => ({ ...row, paused: true })) })
    const worktree = { automationId: 'automation-1', generation: 2, runId: 'old', repositoryRoot: '/repo',
      worktreePath: '/isolated/old', directory: '/isolated/old', sessionId: null, createdAt: 1, cleanupAttempts: 3 }
    f.store.write({ ...f.store.read(), githubWorktrees: [worktree] })
    const reserveLegacyDispatch = vi.fn(async () => ({ acquired: false as const, reason: 'workspace-busy' as const, sessions: ['isolated'] }))
    Object.assign(f.input, { reserveLegacyDispatch })
    await runServerAutomationTick(f.input)
    expect(reserveLegacyDispatch).toHaveBeenCalledWith(['/repo', '/isolated/old'])
    expect(f.discardGithubWorktree).not.toHaveBeenCalled()
    expect(f.store.state().githubWorktrees).toEqual([worktree])
  })

  it('continues with another folder when a dispatch handoff cannot be confirmed', async () => {
    const f = setup({ claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-1' } } })
    const cache = f.input.cache.read()
    f.input.cache.read = () => ({ ...cache, automations: [...cache.automations,
      { ...cache.automations[0], automationId: 'automation-2' }] })
    const state = f.store.read()
    f.store.write({ ...state, schedules: [...state.schedules, { ...state.schedules[0], automationId: 'automation-2' }] })
    const original = f.decryptPayload(cacheRecord(), new Uint8Array(32))
    f.input.decryptPayload = row => ({ ...original, directory: row.automationId === 'automation-1' ? '/repo' : '/other' })
    const finish = vi.fn(async () => undefined).mockRejectedValueOnce(new Error('WORKSPACE_DISPATCH_HANDOFF_UNCONFIRMED'))
    Object.assign(f.input, { reserveLegacyDispatch: vi.fn(async () => ({ acquired: true as const, finish })) })
    expect(await runServerAutomationTick(f.input)).toEqual([
      { automationId: 'automation-1', outcome: 'WOKE' }, { automationId: 'automation-2', outcome: 'WOKE' },
    ])
    expect(f.spawnSession).toHaveBeenCalledTimes(2)
    expect(finish).toHaveBeenCalledTimes(2)
    expect(f.logDebug).toHaveBeenCalledWith(expect.stringContaining('handoff unconfirmed'))
  })

  it.each(['busy', 'unconfirmed'] as const)('preserves the original once occurrence when workspace admission is %s', async reason => {
    const f = setup({ claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-1' } } })
    const original = f.decryptPayload(cacheRecord(), new Uint8Array(32))
    f.input.decryptPayload = () => ({ ...original, schedule: { kind: 'once-zoned', date: '1970-01-01', hour: 0, minute: 16, timeZone: 'UTC' }, scriptCommand: 'probe' })
    const reserveLegacyDispatch = vi.fn(async () => {
      if (reason === 'unconfirmed') throw new Error('WORKSPACE_REPOSITORY_IDENTITY_UNCONFIRMED')
      return { acquired: false as const, reason: 'workspace-busy' as const, sessions: ['isolated'] }
    })
    Object.assign(f.input, { reserveLegacyDispatch })
    const originalSchedules = f.store.read().schedules
    expect(await runServerAutomationTick(f.input)).toEqual([])
    expect(reserveLegacyDispatch).toHaveBeenCalledWith(['/repo'])
    expect(f.store.read().schedules).toEqual(originalSchedules.map(schedule => ({ ...schedule,
      contextAdmissionDeferred: { revision: cacheRecord().revision, scheduledFor: schedule.nextRunAt } })))
    expect(f.transport.claim).not.toHaveBeenCalled()
    expect(f.runScript).not.toHaveBeenCalled()
    expect(f.spawnSession).not.toHaveBeenCalled()
  })

  it('retains an overdue legacy once occurrence for reconfirmation instead of silently spending it', async () => {
    const f = setup({ claim: { ok: false, error: 'claim-denied' } })
    const original = f.decryptPayload(cacheRecord(), new Uint8Array(32))
    f.input.decryptPayload = () => ({ ...original, schedule: { kind: 'once-zoned', date: '1970-01-01', hour: 0, minute: 16, timeZone: 'UTC' } })
    const finish = vi.fn(async () => undefined)
    Object.assign(f.input, { reserveLegacyDispatch: vi.fn(async () => ({ acquired: true as const, finish })) })
    const due = f.store.read().schedules[0].nextRunAt
    f.input.now += 120_000
    await runServerAutomationTick(f.input)
    expect(f.store.read().schedules[0]).toMatchObject({ nextRunAt: due,
      contextAdmissionHold: { code: 'CLAIM_RECONFIRMATION_REQUIRED', revision: 2, scheduledFor: due } })
    expect(f.store.read().schedules[0].spentOnceAt).toBeUndefined()
    await runServerAutomationTick(f.input)
    expect(f.transport.claim).toHaveBeenCalledOnce()
    expect(finish).toHaveBeenCalledOnce()
    expect(f.transport.start).not.toHaveBeenCalled()
  })

  it('holds the reservation through execution and releases it even after a refused claim', async () => {
    const f = setup()
    const finish = vi.fn(async () => undefined)
    Object.assign(f.input, { reserveLegacyDispatch: vi.fn(async () => ({ acquired: true as const, finish })) })
    f.transport.claim.mockImplementation(async () => {
      expect(finish).not.toHaveBeenCalled()
      return { ok: false, error: 'offline' }
    })
    await runServerAutomationTick(f.input)
    expect(f.transport.claim).toHaveBeenCalledOnce()
    expect(finish).toHaveBeenCalledOnce()
  })
})

// #3556: daemon/run.ts와 동일하게 실제 exchange/preflight를 연결한다.
// 외부 HTTP 응답과 세션 spawn만 fixture이며, fetch/SDK initialize/tools/list는 mock하지 않는다.
describe('예약 자동화 커넥터 실제 HTTP 경로 (#3556)', () => {
  afterEach(() => vi.unstubAllEnvs())

  async function runWithConnectorGateway(
    mode: 'ready' | 'missing' | 'auth' | 'empty' | 'config-error',
    agent: 'claude' | 'codex' = 'claude',
  ) {
    for (const key of [
      'HAPPY_APLUS_EXPECTED_CONNECTORS', 'HAPPY_APLUS_EXPECTED_MCP_SERVICES',
      'HAPPY_BROWSER_VIEWER_SCOPE_REQUIRED', 'HAPPY_BROWSER_VIEWER_KEY',
    ]) vi.stubEnv(key, undefined)
    const fixture = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    const payload = fixture.decryptPayload(cacheRecord(), new Uint8Array(32))
    fixture.input.decryptPayload = () => ({ ...payload, agent })
    const requests: Array<{ path: string; method?: string; authorization?: string; grant?: string; body: any }> = []
    const providers = ['gmail', 'google-drive']
    let baseUrl = ''
    const server = createServer((req, res) => {
      void (async () => {
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(Buffer.from(chunk))
        const raw = Buffer.concat(chunks).toString()
        const body = raw ? JSON.parse(raw) : null
        const path = new URL(req.url!, baseUrl).pathname
        requests.push({
          path, method: req.method, body,
          authorization: req.headers.authorization,
          grant: req.headers['x-aplus-caller-grant'] as string | undefined,
        })
        const json = (status: number, value: unknown) => {
          res.writeHead(status, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify(value))
        }
        if (path === '/api/automation/mcp-caller-grant') {
          json(200, {
            grant: 'LOCAL-SIGNED-GRANT', expiresAt: Date.now() + 120_000,
            projectId: 'P-1', bindingStatus: 'BOUND',
            connectorPolicy: 'required', requiredConnectors: providers,
          })
          return
        }
        if (path === '/api/me/mcp-config') {
          if (mode === 'config-error') return json(400, { error: 'bad config request' })
          json(200, {
            mcpServers: Object.fromEntries((mode === 'missing' ? ['google-drive'] : providers).map((name) => [name, {
              type: 'http', url: `${baseUrl}/mcp/connector/${name}`,
              headers: { Authorization: `Bearer LOCAL-CAPABILITY-${name}` },
            }])),
            connectorReadiness: { expected: providers },
          })
          return
        }
        if (!providers.some((name) => path === `/mcp/connector/${name}`)) {
          return json(404, { error: 'unexpected fixture path' })
        }
        if (mode === 'auth' && path.endsWith('/gmail')) return json(401, { error: 'expired' })
        if (req.method !== 'POST') {
          res.writeHead(405).end()
          return
        }
        if (body.method === 'initialize') {
          return json(200, {
            jsonrpc: '2.0', id: body.id,
            result: {
              protocolVersion: body.params.protocolVersion,
              capabilities: { tools: {} }, serverInfo: { name: 'local-connector-fixture', version: '1.0.0' },
            },
          })
        }
        if (body.method === 'notifications/initialized') {
          res.writeHead(202).end()
          return
        }
        if (body.method === 'tools/list') {
          return json(200, {
            jsonrpc: '2.0', id: body.id,
            result: { tools: mode === 'empty' && path.endsWith('/gmail') ? [] : [{
              name: path.endsWith('/gmail') ? 'gmail_search_messages' : 'drive_list_files',
              inputSchema: { type: 'object', properties: {} },
            }] },
          })
        }
        json(400, { error: 'unexpected MCP request' })
      })().catch((error) => {
        res.writeHead(500).end(String(error))
      })
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('local gateway did not bind TCP')
    baseUrl = `http://127.0.0.1:${address.port}`
    const connection = { configUrl: `${baseUrl}/api/me/mcp-config`, machineToken: 'LOCAL-MACHINE-TOKEN', machineId: 'M-1' }
    fixture.input.resolveMcpSpawnContext = (run) => exchangeAutomationMcpCallerGrant({ ...connection, ...run })
    fixture.input.preflightMcpConnectors = (input) => preflightAutomationConnectors({ ...connection, ...input })
    try {
      const result = await runServerAutomationTick(fixture.input)
      return { ...fixture, result, requests }
    } finally {
      const closed = new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
      server.closeAllConnections()
      await closed
    }
  }

  it('실제 grant 교환과 Gmail·Drive initialize/tools/list를 통과한 뒤 세션에 연결 문맥을 전달한다', async () => {
    const { result, requests, spawnSession, transport } = await runWithConnectorGateway('ready')
    expect(result).toEqual([{ automationId: 'automation-1', outcome: 'WOKE' }])
    expect(requests[0]).toMatchObject({
      path: '/api/automation/mcp-caller-grant', method: 'POST', authorization: 'Bearer LOCAL-MACHINE-TOKEN',
      body: { machineId: 'M-1', runId: 'run-1', claimToken: 'claim-token' },
    })
    expect(requests.find((request) => request.path === '/api/me/mcp-config')).toMatchObject({
      method: 'GET', authorization: 'Bearer LOCAL-MACHINE-TOKEN', grant: 'LOCAL-SIGNED-GRANT',
    })
    for (const provider of ['gmail', 'google-drive']) {
      expect(requests.filter((request) => request.path === `/mcp/connector/${provider}` && request.method === 'POST')
        .map((request) => request.body.method)).toEqual(['initialize', 'notifications/initialized', 'tools/list'])
      expect(requests.find((request) => request.path === `/mcp/connector/${provider}`))
        .toMatchObject({ authorization: `Bearer LOCAL-CAPABILITY-${provider}` })
    }
    expect(spawnSession).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      sessionSource: 'schedule',
      expectedConnectors: ['gmail', 'google-drive'],
      mcpSpawnContext: expect.objectContaining({ mcpCallerGrant: 'LOCAL-SIGNED-GRANT', mcpConfigProjectId: 'P-1' }),
    }))
    expect(transport.report).toHaveBeenCalledWith(expect.objectContaining({ status: 'COMPLETED', outcome: 'WOKE' }))
  })

  it.each([
    ['missing', 'CONNECTOR_CONFIG_MISSING'],
    ['auth', 'CONNECTOR_AUTH_REQUIRED'],
    ['empty', 'TOOL_INVENTORY_EMPTY'],
    ['config-error', 'CONFIG_UNAVAILABLE'],
  ] as const)('%s 응답을 실제 함수로 판별하고 %s로 보고하며 spawn을 차단한다', async (mode, failureCode) => {
    const { result, spawnSession, transport, requests } = await runWithConnectorGateway(mode)
    expect(result).toEqual([{ automationId: 'automation-1', outcome: 'ERROR' }])
    expect(spawnSession).not.toHaveBeenCalled()
    expect(transport.report).toHaveBeenCalledWith(expect.objectContaining({
      status: 'FAILED', outcome: 'ERROR', failureCode, sessionId: null,
    }))
    if (mode === 'empty') {
      expect(requests.some((request) => request.path.endsWith('/gmail') && request.body?.method === 'tools/list')).toBe(true)
    }
  })

  it.each([undefined, false])('별도 Claude 시스템 지침 생성기는 연결된 서비스의 탐색 안내를 유지한다 (Saycode prompt=%s)', async (enabled) => {
    const { result } = await runWithConnectorGateway('ready')
    expect(result).toEqual([{ automationId: 'automation-1', outcome: 'WOKE' }])
    // claudeRemote.ts가 쓰는 실제 생성 함수 조합을 검사한다. LLM 실행 자체는 아니다.
    const services = listExpectedMcpServices({
      expectedConnectors: readExpectedConnectors(), expectedMcpServices: [], configuredServerNames: [],
    })
    expect(services).toEqual(['gmail', 'google-drive'])
    const options = buildClaudeSystemPromptOptions({
      saycodeSystemPrompt: '', saycodeSystemPromptEnabled: enabled,
      connectorGuidance: buildConnectorToolGuidance(services),
    })
    expect(options.appendSystemPrompt).toContain('gmail, google-drive')
    expect(options.appendSystemPrompt).toContain('perform deferred MCP tool discovery')
    expect(options.appendSystemPrompt).toContain('same-named claude.ai connector is a different integration')
    expect(options.appendSystemPrompt).toContain('Do not recommend claude.ai connector reauthorization')
  })

  it.each(['claude', 'codex'] as const)('%s 예약 자동화 initialPrompt에 커넥터 진단·재연동 판단 지침을 전달한다 (#3556 재현)', async (agent) => {
    const { spawnSession, result } = await runWithConnectorGateway('ready', agent)
    expect(result).toEqual([{ automationId: 'automation-1', outcome: 'WOKE' }])
    expect(spawnSession).toHaveBeenCalledOnce()
    const prompt = spawnSession.mock.calls[0]![0].initialPrompt
    expect(prompt.startsWith('## 예약 자동화 진단 지침\n')).toBe(true)
    expect(prompt).toContain('already-registered scheduled task')
    expect(prompt).toContain('Do not create, register, or resume a schedule')
    expect(prompt.match(/## 예약 자동화 진단 지침/g)).toHaveLength(1)
    for (const label of ['연동 판단', '고장 판단', '사용자 요구', '보고', '안전']) {
      expect(prompt).toContain(`[${label}]`)
    }
    expect(prompt).toContain('현재 세션의 도구 목록만으로 미연동을 단정하지')
    expect(prompt).toContain('실제 도구 탐색·호출')
    expect(prompt).toContain('재연동·설정 변경')
    expect(prompt.endsWith(`\n\n${withInboxItemInstruction('prompt')}`)).toBe(true)
    expect(spawnSession.mock.calls[0]![0].agent).toBe(agent)
  })

  // Saycode specs/scheduled-missed-run-policy R1: the line carries the run's start time on the schedule's clock.
  it.each([
    [{ kind: 'daily-zoned' as const, hour: 9, minute: 0, timeZone: 'Asia/Seoul' }, 'Asia/Seoul'],
    [{ kind: 'interval' as const, minutes: 15 }, Intl.DateTimeFormat().resolvedOptions().timeZone],
  ])('새 세션 예약 회차 initialPrompt에 실제 실행 시각 줄을 Original task 앞에 넣는다 (%o)', async (schedule, zone) => {
    const fixture = setup({ claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } } })
    const payload = fixture.decryptPayload(cacheRecord(), new Uint8Array(32))
    fixture.input.decryptPayload = () => ({ ...payload, schedule })
    // The tick snapshot (input.now) is older than the start when claim/start replies are slow.
    const startedAt = fixture.now + 65_000
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(startedAt)
    try {
      await expect(runServerAutomationTick(fixture.input)).resolves.toEqual([{ automationId: 'automation-1', outcome: 'WOKE' }])
    } finally {
      vi.useRealTimers()
    }
    const prompt = fixture.spawnSession.mock.calls[0]![0].initialPrompt
    expect(prompt).not.toContain(buildScheduledRunPrompt('prompt', { at: fixture.now, timeZone: zone }).split('\n').find(line => line.startsWith('[CURRENT RUN TIME:')))
    const expected = buildScheduledRunPrompt('prompt', { at: startedAt, timeZone: zone }).split('\n')
    const runTimeLine = expected[expected.indexOf('Original task:') - 1]!
    expect(runTimeLine).toMatch(new RegExp(`^\\[CURRENT RUN TIME: .+ \\(${zone}, UTC[+-]\\d{2}:\\d{2}\\)\\]$`))
    expect(prompt).toContain(`\n${runTimeLine}\nOriginal task:\n\nprompt`)
    expect(prompt.match(/\[CURRENT RUN TIME:/g)).toHaveLength(1)
  })
})

describe('runServerAutomationTick', () => {
  afterEach(() => vi.useRealTimers())

  it('fails closed without running user code when the server claim fails', async () => {
    const { input, store, transport, runScript, spawnSession, now } = setup()

    await expect(runServerAutomationTick(input)).resolves.toEqual([])
    expect(transport.start).not.toHaveBeenCalled()
    expect(runScript).not.toHaveBeenCalled()
    expect(spawnSession).not.toHaveBeenCalled()
    expect(store.state().schedules[0]!.nextRunAt).toBe(now)
  })

  it('consumes a new immediate run request without changing the automation generation', async () => {
    const { input, store, transport, now } = setup()
    store.write({
      ...store.read(),
      schedules: [{
        automationId: 'automation-1', generation: 2, nextRunAt: now + 900_000,
        lastSessionId: null, runRequestRevision: null,
      }],
    })
    input.cache = { read: () => ({
      cursor: 1n, serverTime: now, syncedAt: now, pendingAcknowledgements: [],
      automations: [{ ...cacheRecord(), revision: 3, runRequestedAt: now - 1_000 }],
    }) }

    await runServerAutomationTick(input)

    expect(transport.claim).toHaveBeenCalledWith({
      automationId: 'automation-1', generation: 2, scheduledFor: now - 1_000,
    })
    expect(store.state().schedules[0]).toMatchObject({ runRequestRevision: 3 })
  })

  it('keeps an immediate run request due while another run is active', async () => {
    const { input, store, transport, now, logDebug } = setup({ claim: { ok: false, error: 'active-run' } })
    const requestedAt = now - 1_000
    store.write({
      ...store.read(),
      schedules: [{
        automationId: 'automation-1', generation: 2, nextRunAt: now + 900_000,
        lastSessionId: null, runRequestRevision: null,
      }],
    })
    input.cache = { read: () => ({
      cursor: 1n, serverTime: now, syncedAt: now, pendingAcknowledgements: [],
      automations: [{ ...cacheRecord(), revision: 3, runRequestedAt: requestedAt }],
    }) }

    await runServerAutomationTick(input)

    expect(transport.claim).toHaveBeenCalledWith({
      automationId: 'automation-1', generation: 2, scheduledFor: requestedAt,
    })
    expect(store.state().schedules[0]!.nextRunAt).toBe(requestedAt)
    // 2026-10-25 — 버려진 run 의 lease 가 남은 6분 동안 매 틱 여기로 와서 조용히 넘어갔다.
    // 로그 한 줄이 없으면 "due 인데 안 돈다" 를 설명할 수 없다.
    expect(logDebug).toHaveBeenCalledWith(expect.stringContaining('automation-1 claim refused: active-run'))
  })

  it('keeps the manual occurrence through a busy session and starts it only once after a delay', async () => {
    const { input, store, transport, now, spawnSession } = setup()
    const requestedAt = now - 1_000
    const cache = input.cache.read()
    input.cache.read = () => ({ ...cache, automations: [{ ...cacheRecord(), revision: 3, runRequestedAt: requestedAt }] })
    store.write({ ...store.read(), schedules: [{
      automationId: 'automation-1', generation: 2, nextRunAt: now + 900_000, lastSessionId: 'session-busy',
    }] })
    input.isSessionRunning = () => true
    await runServerAutomationTick(input)
    input.now = now + 10_000
    await runServerAutomationTick(input)
    expect(transport.claim).not.toHaveBeenCalled()

    // Outside the normal 90-second window the server accepts only the exact manual request time.
    input.isSessionRunning = () => false
    input.now = now + 600_000
    transport.claim.mockImplementation(async ({ scheduledFor }) => scheduledFor === requestedAt
      ? { ok: true, value: { runId: 'run-1', claimToken: 'claim-1' } }
      : { ok: false, error: 'claim-denied' })
    await runServerAutomationTick(input)
    await runServerAutomationTick(input)
    expect(transport.claim.mock.calls.map(([claim]) => claim.scheduledFor)).toEqual([requestedAt])
    expect(transport.start).toHaveBeenCalledTimes(1)
    expect(spawnSession).toHaveBeenCalledTimes(1)
    expect(store.state().schedules[0]).not.toHaveProperty('deferredRunRequestAt')
    expect(store.state().schedules[0]!.nextRunAt).toBe(input.now + 900_000)
  })

  it.each(['gemini', 'opencode'] as const)('starts a deferred manual %s run when the previous process stays alive but its turn has ended', async agent => {
    const { input, store, transport, now, spawnSession, decryptPayload } = setup({
      claim: { ok: true, value: { runId: 'run-idle', claimToken: 'claim-idle' } },
    })
    const requestedAt = now - 1_000
    const cache = input.cache.read()
    input.cache.read = () => ({ ...cache, automations: [{ ...cacheRecord(), revision: 3, runRequestedAt: requestedAt }] })
    input.decryptPayload = (row, key) => ({ ...decryptPayload(row, key), agent })
    store.write({ ...store.read(), schedules: [{
      automationId: 'automation-1', generation: 2, nextRunAt: now + 900_000, lastSessionId: 'previous',
    }] })
    input.isSessionRunning = () => true
    const idle = { thinking: false, hasOpenToolCall: false, lastTurnEndAt: now - 5_000, updatedAt: now }
    for (const report of [
      undefined, { ...idle, lastTurnEndAt: undefined }, { ...idle, thinking: true }, { ...idle, hasOpenToolCall: true },
      { ...idle, pendingUserInput: true }, { ...idle, launchedBackgroundJob: true }, { ...idle, lastUserInteractionAt: now },
      { ...idle, lastTurnEndAt: now - 200_000, updatedAt: now - 180_000 },
    ]) {
      input.getSessionRuntime = () => report
      await runServerAutomationTick(input)
      input.now += 1_000
    }
    expect(transport.claim).not.toHaveBeenCalled()
    input.getSessionRuntime = id => id === 'previous' ? { ...idle, updatedAt: input.now } : undefined
    await runServerAutomationTick(input)
    await runServerAutomationTick(input)
    expect(transport.claim.mock.calls.map(([claim]) => claim.scheduledFor)).toEqual([requestedAt])
    expect(spawnSession).toHaveBeenCalledTimes(1)
  })

  it('keeps the overlap guard for a regular occurrence even after a clean turn end', async () => {
    const { input, store, transport, now, decryptPayload } = setup()
    input.decryptPayload = (row, key) => ({ ...decryptPayload(row, key), agent: 'gemini' as const })
    store.write({ ...store.read(), schedules: [{
      automationId: 'automation-1', generation: 2, nextRunAt: now, lastSessionId: 'previous',
    }] })
    input.isSessionRunning = () => true
    input.getSessionRuntime = () => ({ thinking: false, hasOpenToolCall: false, lastTurnEndAt: now - 5_000, updatedAt: now })
    await runServerAutomationTick(input)
    expect(transport.claim).not.toHaveBeenCalled()
  })

  it('uses a newer request instead of the old deferred time after a second click', async () => {
    const { input, store, transport, now } = setup()
    const cache = input.cache.read()
    input.cache.read = () => ({ ...cache, automations: [{ ...cacheRecord(), revision: 4, runRequestedAt: now }] })
    store.write({ ...store.read(), schedules: [{
      automationId: 'automation-1', generation: 2, nextRunAt: now - 500, lastSessionId: null,
      runRequestRevision: 3, deferredRunRequestAt: now - 5_000,
    }] })
    await runServerAutomationTick(input)
    expect(transport.claim).toHaveBeenCalledWith(expect.objectContaining({ scheduledFor: now }))
  })

  it.each([false, true])('advances a scheduled slot when another run is already active (previous manual run: %s)', async (previousManual) => {
    const { input, store, transport, now } = setup({ claim: { ok: false, error: 'active-run' } })
    if (previousManual) {
      const cache = input.cache.read()
      input.cache.read = () => ({ ...cache, automations: [{ ...cacheRecord(), runRequestedAt: now - 900_000 }] })
      store.write({ ...store.read(), schedules: [{ ...store.state().schedules[0]!, runRequestRevision: 2 }] })
    }

    await runServerAutomationTick(input)

    expect(transport.claim).toHaveBeenCalledWith({
      automationId: 'automation-1', generation: 2, scheduledFor: now,
    })
    expect(store.state().schedules[0]!.nextRunAt).toBe(now + 15 * 60_000)
  })

  it('isolates a corrupt encrypted row so other automations still tick', async () => {
    const { input, decryptPayload, logDebug, transport, now } = setup()
    const corrupt = { ...cacheRecord(), automationId: 'automation-corrupt' }
    input.cache = { read: () => ({
      cursor: 1n, serverTime: now, syncedAt: now, pendingAcknowledgements: [],
      automations: [corrupt, cacheRecord()],
    }) }
    decryptPayload.mockImplementation((automation) => {
      if (automation.automationId === corrupt.automationId) throw new Error('automation-decrypt-failed')
      return {
        name: 'name', schedule: { kind: 'interval' as const, minutes: 15 }, prompt: 'prompt',
        directory: '/repo', scriptCommand: null, suppressSilent: false, agent: 'claude' as const,
      }
    })
    await expect(runServerAutomationTick(input)).resolves.toEqual([])
    expect(transport.claim).toHaveBeenCalledWith(expect.objectContaining({ automationId: 'automation-1' }))
    expect(logDebug).toHaveBeenCalledWith(expect.stringContaining('automation-corrupt'))
  })

  it('does not claim while legacy scheduler ownership is still staged', async () => {
    const { input, transport, runScript, spawnSession } = setup({ migrationPending: true })

    await expect(runServerAutomationTick(input)).resolves.toEqual([])
    expect(transport.claim).not.toHaveBeenCalled()
    expect(runScript).not.toHaveBeenCalled()
    expect(spawnSession).not.toHaveBeenCalled()
  })

  it('backs off an ended marker cleanup when the claimed run cannot start', async () => {
    const { input, store, transport, now } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'Issue triage', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Triage', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'issue_opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubIssueProgressMarkers: [{
        automationId: 'automation-1', generation: 2, sessionId: 'ended-session',
        issueNumber: 12, actor: 'automation-bot', repository: 'acme/app', reactionId: 321,
      }],
    })
    transport.start.mockResolvedValue({ ok: false, error: 'start unavailable' })

    await expect(runServerAutomationTick(input)).resolves.toEqual([])
    expect(store.state().githubIssueProgressMarkers).toEqual([expect.objectContaining({
      sessionId: 'ended-session', cleanupRetryAt: now + 15 * 60_000,
    })])

    await expect(runServerAutomationTick(input)).resolves.toEqual([])
    expect(transport.claim).toHaveBeenCalledTimes(1)
    expect(transport.start).toHaveBeenCalledTimes(1)
  })

  it('runs only after claim and start, then durably retries the same completion report', async () => {
    const { input, store, transport, resolveMcpSpawnContext, linkSession, spawnSession, logDebug } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token', claimExpiresAt: 1_100_000, serverTime: 1_000_000 } },
    })
    transport.report
      .mockResolvedValueOnce({ ok: false, error: 'offline' })
      .mockResolvedValueOnce({ ok: true, value: { idempotent: true } })

    await expect(runServerAutomationTick(input)).resolves.toEqual([{ automationId: 'automation-1', outcome: 'WOKE' }])
    expect(transport.claim.mock.invocationCallOrder[0]).toBeLessThan(transport.start.mock.invocationCallOrder[0]!)
    expect(transport.start.mock.invocationCallOrder[0]).toBeLessThan(spawnSession.mock.invocationCallOrder[0]!)
    expect(resolveMcpSpawnContext).toHaveBeenCalledWith({ runId: 'run-1', claimToken: 'claim-token' })
    expect(spawnSession).toHaveBeenCalledWith(expect.objectContaining({
      mcpSpawnContext: expect.objectContaining({
        mcpCallerGrant: 'SIGNED-GRANT', mcpConfigProjectId: 'P-1',
        connectorPolicy: 'required', requiredConnectors: ['gmail'],
      }),
      expectedConnectors: ['gmail'],
    }))
    expect(store.state().pendingReports).toEqual([expect.objectContaining({
      runId: 'run-1', claimToken: 'claim-token', reportId: 'report-1', outcome: 'WOKE',
    })])

    await runServerAutomationTick(input)
    expect(transport.report).toHaveBeenCalledTimes(2)
    expect(transport.report.mock.calls[1]![0]).toEqual(transport.report.mock.calls[0]![0])
    expect(linkSession).toHaveBeenCalledWith({
      runId: 'run-1', claimToken: 'claim-token', sessionId: 'session-1',
    })
    expect(store.state().pendingReports).toEqual([])
    expect(transport.claim).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(logDebug.mock.calls)).not.toContain('SIGNED-GRANT')
  })

  it('keeps a successful report durable until the spawned session is linked to its project', async () => {
    const { input, store, transport, linkSession } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    transport.report
      .mockResolvedValueOnce({ ok: true, value: { idempotent: false } })
      .mockResolvedValueOnce({ ok: true, value: { idempotent: true } })
    linkSession
      .mockResolvedValueOnce({ ok: false, error: 'project link unavailable' })
      .mockResolvedValueOnce({ ok: true })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'WOKE' },
    ])
    expect(store.state().pendingReports).toEqual([expect.objectContaining({
      runId: 'run-1', sessionId: 'session-1',
    })])

    await runServerAutomationTick(input)
    expect(transport.report).toHaveBeenCalledTimes(2)
    expect(linkSession).toHaveBeenCalledTimes(2)
    expect(store.state().pendingReports).toEqual([])
    expect(transport.claim).toHaveBeenCalledTimes(1)
  })

  it('keeps retrying the project link while the daemon has no Aplus config, within the 24h window', async () => {
    const { input, store, transport, linkSession } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    transport.report.mockResolvedValue({ ok: true, value: { idempotent: false } })
    linkSession.mockResolvedValue({ ok: true, skipped: true })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'WOKE' },
    ])
    expect(store.state().pendingReports).toEqual([expect.objectContaining({
      runId: 'run-1', sessionId: 'session-1',
    })])

    // A due interval schedule would otherwise reclaim and start a second run on
    // this tick too — reject that claim to isolate the pending-report flush.
    transport.claim.mockResolvedValueOnce({ ok: false, error: 'not due yet' })
    input.now += 60 * 60 * 1000 // +1h, well inside the 24h giveup window
    await runServerAutomationTick(input)
    expect(linkSession).toHaveBeenCalledTimes(2)
    expect(store.state().pendingReports).toEqual([expect.objectContaining({
      runId: 'run-1', sessionId: 'session-1',
    })])
  })

  it('gives up linking after the 24h retry window and stops carrying the report', async () => {
    const { input, store, transport, linkSession, logDebug } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    transport.report.mockResolvedValue({ ok: true, value: { idempotent: false } })
    linkSession.mockResolvedValue({ ok: true, skipped: true })

    await runServerAutomationTick(input)
    expect(store.state().pendingReports).toHaveLength(1)

    // Isolate the flush (see comment above): reject the reclaim so this tick
    // only exercises the give-up path for the already-pending report.
    transport.claim.mockResolvedValueOnce({ ok: false, error: 'not due yet' })
    input.now += 25 * 60 * 60 * 1000 // past the 24h giveup window
    await runServerAutomationTick(input)
    expect(store.state().pendingReports).toEqual([])
    expect(logDebug).toHaveBeenCalledWith(expect.stringContaining('gave up'))
  })

  it('fails before spawn when the execution policy cannot be resolved', async () => {
    const { input, transport, resolveMcpSpawnContext, spawnSession, logDebug } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    resolveMcpSpawnContext.mockResolvedValue({
      ok: false,
      error: 'caller grant exchange returned 409',
      code: 'EXECUTION_PRINCIPAL_UNBOUND',
    })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'ERROR' },
    ])

    expect(spawnSession).not.toHaveBeenCalled()
    expect(logDebug).toHaveBeenCalledWith(expect.stringContaining('caller grant exchange returned 409'))
    expect(transport.report).toHaveBeenCalledWith(expect.objectContaining({
      runId: 'run-1', status: 'FAILED', outcome: 'ERROR', sessionId: null,
      failureCode: 'EXECUTION_PRINCIPAL_UNBOUND',
    }))
  })

  it('allows degraded spawn only for an optional connector policy', async () => {
    const {
      input, transport, resolveMcpSpawnContext, preflightMcpConnectors, spawnSession,
    } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    resolveMcpSpawnContext.mockResolvedValue({
      ok: true,
      value: {
        mcpConfigProjectId: 'P-1', bindingStatus: 'BOUND', connectorPolicy: 'optional',
        requiredConnectors: ['gmail'],
      },
    })
    preflightMcpConnectors.mockResolvedValue({
      ok: false, code: 'GRANT_MISSING', unavailableConnectors: ['gmail'],
    })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'WOKE' },
    ])

    expect(spawnSession).toHaveBeenCalledTimes(1)
    expect(spawnSession.mock.calls[0]![0]).not.toHaveProperty('mcpSpawnContext')
    expect(spawnSession).toHaveBeenCalledWith(expect.objectContaining({ expectedConnectors: ['gmail'] }))
    expect(transport.report).toHaveBeenCalledWith(expect.objectContaining({
      runId: 'run-1', status: 'COMPLETED', outcome: 'WOKE', sessionId: 'session-1',
      degradedCode: 'GRANT_MISSING',
    }))
  })

  it('blocks a required connector automation when tool inventory is unavailable', async () => {
    const { input, preflightMcpConnectors, spawnSession, transport } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    preflightMcpConnectors.mockResolvedValue({
      ok: false, code: 'TOOL_INVENTORY_EMPTY', unavailableConnectors: ['gmail'],
    })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'ERROR' },
    ])
    expect(spawnSession).not.toHaveBeenCalled()
    expect(transport.report).toHaveBeenCalledWith(expect.objectContaining({
      status: 'FAILED', outcome: 'ERROR', sessionId: null,
      failureCode: 'TOOL_INVENTORY_EMPTY',
    }))
  })

  it('issues the caller grant only after the wake gate decides to spawn a session', async () => {
    const { input, runScript, resolveMcpSpawnContext, spawnSession } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'name', schedule: { kind: 'interval' as const, minutes: 15 }, prompt: 'prompt',
      directory: '/repo', scriptCommand: 'check-if-needed', suppressSilent: false, agent: 'claude' as const,
    }))
    runScript.mockResolvedValue({ ok: true, stdout: '{"wakeAgent": false}' })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'SKIPPED_GATE' },
    ])

    expect(runScript).toHaveBeenCalled()
    expect(resolveMcpSpawnContext).not.toHaveBeenCalled()
    expect(spawnSession).not.toHaveBeenCalled()
  })

  it('resets a stale local schedule when the server generation changes', async () => {
    const { input, store, transport, now } = setup({ generation: 3 })

    await runServerAutomationTick(input)
    expect(transport.claim).not.toHaveBeenCalled()
    expect(store.state().schedules).toEqual([expect.objectContaining({
      automationId: 'automation-1', generation: 3, nextRunAt: now + 15 * 60_000,
    })])
  })

  it.each(['claim-denied', 'already-claimed'])('advances without catch-up or user code after %s', async (error) => {
    const { input, store, transport, runScript, spawnSession, now } = setup({ claim: { ok: false, error } })

    await expect(runServerAutomationTick(input)).resolves.toEqual([])
    expect(store.state().schedules[0]!.nextRunAt).toBe(now + 15 * 60_000)
    expect(transport.start).not.toHaveBeenCalled()
    expect(runScript).not.toHaveBeenCalled()
    expect(spawnSession).not.toHaveBeenCalled()
  })

  it('keeps a GitHub backlog eligible for the next tick after a stale claim is rejected', async () => {
    const { input, store, transport, now } = setup({ claim: { ok: false, error: 'claim-denied' } })
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: {
          snapshot: [], highestPrNumber: 12, processed: [],
          pending: [{
            id: 'opened:12:head-sha', event: 'opened',
            pr: {
              number: 12, title: 'PR 12', url: 'https://github.test/o/r/pull/12',
              author: { login: 'bob' }, baseRefName: 'main', headRefName: 'pr-12',
              isDraft: false, state: 'OPEN', mergedAt: null, labels: [], changedFiles: 0, files: [],
            },
          }],
        },
      }],
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'PR review', schedule: { kind: 'github' as const, minutes: 15 as const }, prompt: 'Review',
      directory: '/repo', scriptCommand: null, suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: null,
      },
    }))

    await expect(runServerAutomationTick(input)).resolves.toEqual([])

    expect(store.state().schedules[0]!.nextRunAt).toBe(now + 1)
    expect(transport.start).not.toHaveBeenCalled()
  })

  it('keeps the due for a later retry when the server is unreachable', async () => {
    const { input, store, transport, spawnSession, now } = setup()
    transport.claim.mockRejectedValue(new Error('socket disconnected'))

    await expect(runServerAutomationTick(input)).rejects.toThrow('socket disconnected')
    expect(store.state().schedules[0]!.nextRunAt).toBe(now)
    expect(spawnSession).not.toHaveBeenCalled()
  })

  it('does not run user code when pause or generation wins between claim and start', async () => {
    const { input, store, transport, runScript, spawnSession, now } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'token' } },
    })
    transport.start.mockResolvedValue({ ok: false, error: 'claim-cancelled' })

    await expect(runServerAutomationTick(input)).resolves.toEqual([])
    expect(store.state().schedules[0]!.nextRunAt).toBe(now + 15 * 60_000)
    expect(runScript).not.toHaveBeenCalled()
    expect(spawnSession).not.toHaveBeenCalled()
  })

  it('heartbeats a long-running started execution before reporting it', async () => {
    vi.useFakeTimers()
    const { input, transport, spawnSession } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'token' } },
    })
    spawnSession.mockImplementation(() => new Promise((resolve) => {
      setTimeout(() => resolve({ ok: true, sessionId: 'session-1' }), 61_000)
    }))

    const running = runServerAutomationTick(input)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(transport.heartbeat).toHaveBeenCalledWith({ runId: 'run-1', claimToken: 'token' })
    await vi.advanceTimersByTimeAsync(1_000)
    await running
    expect(transport.report).toHaveBeenCalled()
  })

  // 틱 워치독이 멈춘 틱을 버려도 그 틱의 heartbeat interval 은 finally 에 닿지 못해 계속
  // lease 를 잇는다. 그러면 서버는 다음 claim 에 active-run 을 돌려주고, 그 자동화 하나는
  // 데몬 재시작 전까지 조용히 막힌다. 실행이 끝나지 않으면 heartbeat 를 스스로 멈춰 lease 가
  // 만료되게 한다.
  it('stopsHeartbeatingAnExecutionThatNeverSettlesSoTheLeaseCanLapse', async () => {
    vi.useFakeTimers()
    const { input, transport, spawnSession, logDebug } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'token' } },
    })
    spawnSession.mockImplementation(() => new Promise(() => {}))

    void runServerAutomationTick(input)
    await vi.advanceTimersByTimeAsync(RUN_HEARTBEAT_MAX_MS)
    const renewalsAtCap = transport.heartbeat.mock.calls.length
    expect(renewalsAtCap).toBe(RUN_HEARTBEAT_MAX_MS / 60_000)

    await vi.advanceTimersByTimeAsync(RUN_HEARTBEAT_MAX_MS)
    expect(transport.heartbeat).toHaveBeenCalledTimes(renewalsAtCap)
    const stopped = logDebug.mock.calls.map(([line]) => String(line)).find((line) => line.includes('run=run-1 heartbeat stopped'))
    expect(stopped).toBeDefined()
    // 10분 멈춤의 위치를 알 수 있어야 한다 — 2026-10-25 11:39 의 정지는 이 한 줄이 없어 단계를 특정하지 못했다.
    expect(stopped).toContain('last step: spawn-session')
  })

  it('abandonsARunAtTheNextStepOnceTheTickSignalIsAborted', async () => {
    const { input, transport, spawnSession, logDebug } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'token' } },
    })
    const controller = new AbortController()
    input.signal = controller.signal
    const resolveMcpSpawnContext = input.resolveMcpSpawnContext
    input.resolveMcpSpawnContext = async (run) => {
      // 이 await 가 돌아오는 사이 워치독이 tick 을 버렸다.
      controller.abort()
      return resolveMcpSpawnContext(run)
    }

    await runServerAutomationTick(input)

    expect(spawnSession).not.toHaveBeenCalled()
    expect(transport.report).toHaveBeenCalledWith(expect.objectContaining({
      runId: 'run-1', status: 'FAILED', outcome: 'ERROR', failureCode: 'TICK_ABANDONED',
    }))
    expect(logDebug).toHaveBeenCalledWith(expect.stringContaining('run=run-1 abandoned at '))
  })

  it('stopsBeforeTheNextAutomationOnceTheTickIsAbandoned', async () => {
    const { input, transport, logDebug } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'token' } },
    })
    const controller = new AbortController()
    controller.abort()
    input.signal = controller.signal

    await expect(runServerAutomationTick(input)).resolves.toEqual([])

    expect(transport.claim).not.toHaveBeenCalled()
    expect(logDebug).toHaveBeenCalledWith(expect.stringContaining('tick abandoned'))
  })

  // 2026-09-12 프로덕션 — aplus 트리거 설정을 저장하자 generation 이 13 → 14 로 올랐고,
  // pruneRuntimeState 가 옛 generation 의 githubTriggers 행을 통째로 버렸다. 다음 폴링이
  // "baseline recorded from 100 pull requests; nothing fires until a newer one appears" 를
  // 남기며 처음부터 다시 시작했고, 그 사이 열린 PR #3784·#3785·#3786 은 baseline 에
  // 흡수돼 영영 발화하지 않았다. 로그 한 줄 말고는 PR 쪽에 흔적이 없어 "왜 리뷰가 안
  // 돌지" 로만 보였다.
  //
  // 고수위(highestPrNumber)·processed 는 "저장소에서 무엇을 이미 봤나" 이지 자동화
  // 설정이 아니다. 프롬프트나 필터를 고쳤다고 PR #3786 을 안 본 것이 되지 않는다.
  it('carries the GitHub trigger high-water state across an automation edit', async () => {
    const { input, store, queryGithubPullRequests, spawnSession, logDebug } = setup({
      generation: 3,
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'PR review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Review {pr.number}: {pr.title}', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'codex' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: true, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      schedules: [{ automationId: 'automation-1', generation: 3, nextRunAt: 1_000_000, lastSessionId: null }],
      // 편집 직전의 상태: 10번까지 봤고 10번은 이미 처리했다.
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 10, processed: ['10:opened'], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 'run-scoped-token', GH_REPO: 'acme/app' },
      pullRequests: [{
        number: 11, title: 'Add search', url: 'https://github.test/o/r/pull/11', author: { login: 'alice' },
        baseRefName: 'main', headRefName: 'feature/search', isDraft: false, state: 'OPEN', mergedAt: null,
        labels: [], changedFiles: 1, files: [{ path: 'apps/web/page.tsx' }],
      }],
    })

    await runServerAutomationTick(input)

    // 다시 baseline 을 잡으면 11번도 묻힌다.
    expect(logDebug.mock.calls.map(([line]) => String(line)).filter((line) => /baseline recorded/.test(line)))
      .toHaveLength(0)
    expect(spawnSession).toHaveBeenCalledWith(expect.objectContaining({
      initialPrompt: expect.stringContaining('Review 11: Add search'),
      sessionSource: 'github-trigger',
    }))
    const carried = store.state().githubTriggers?.[0]
    expect(carried?.generation).toBe(3)
    expect(carried?.state.processed).toEqual(expect.arrayContaining(['10:opened', '11:opened']))
  })

  // 같은 사고가 다른 문으로도 들어온다. payloads 는 복호에 성공한 자동화만 담으므로,
  // 일시적 복호 실패(머신 키 문제 등)에도 트리거 행이 버려져 baseline 이 초기화된다.
  // 복호가 안 되면 트리거가 사라졌는지 알 수 없다 — 모르면 지우지 않는다.
  it('keeps the GitHub trigger state when the payload cannot be decrypted', async () => {
    const { input, store, queryGithubPullRequests } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => { throw new Error('machine key unavailable') })
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 10, processed: ['10:opened'], pending: [] },
      }],
    })

    await runServerAutomationTick(input)

    expect(store.state().githubTriggers?.[0]?.state)
      .toMatchObject({ highestPrNumber: 10, processed: ['10:opened'] })
    expect(queryGithubPullRequests).not.toHaveBeenCalled()
  })

  // 반대로 트리거를 실제로 뗀 자동화의 행은 남길 이유가 없다.
  it('drops the GitHub trigger state once the automation no longer has a trigger', async () => {
    const { input, store } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'Plain', schedule: { kind: 'interval' as const, minutes: 15 as const },
      prompt: 'run', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'codex' as const,
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 10, processed: ['10:opened'], pending: [] },
      }],
    })

    await runServerAutomationTick(input)

    expect(store.state().githubTriggers).toEqual([])
  })

  // 편집 시점에 아직 처리 못 한 이벤트는 고수위 아래라 다시 발견되지 않는다 — 같이
  // 넘기지 않으면 그것도 조용히 사라진다.
  it('carries a queued GitHub event across an automation edit', async () => {
    const { input, store, queryGithubPullRequests, spawnSession } = setup({
      generation: 3,
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'PR review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Review {pr.number}: {pr.title}', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'codex' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: true, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    const queued = {
      id: '9:opened', event: 'opened' as const,
      pr: {
        number: 9, title: 'Queued before the edit', url: 'https://github.test/o/r/pull/9',
        author: { login: 'alice' }, baseRefName: 'main', headRefName: 'feature/queued',
        isDraft: false, state: 'OPEN', mergedAt: null, labels: [], changedFiles: 1,
        files: [{ path: 'apps/web/page.tsx' }],
      },
    }
    store.write({
      ...store.read(),
      schedules: [{ automationId: 'automation-1', generation: 3, nextRunAt: 1_000_000, lastSessionId: null }],
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 10, processed: [], pending: [queued] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 'run-scoped-token', GH_REPO: 'acme/app' },
      pullRequests: [],
    })

    await runServerAutomationTick(input)

    expect(spawnSession).toHaveBeenCalledWith(expect.objectContaining({
      initialPrompt: expect.stringContaining('Review 9: Queued before the edit'),
    }))
  })

  // 2026-09-12~13 프로덕션 — 리뷰를 끝내고 결과까지 제출한(HTTP 200) 워커가 24시간
  // 동안 살아 있었다. 워커가 /complete 를 보낸 python 이 urlopen 에 timeout 을 주지
  // 않아 stalled 연결에서 영원히 블록됐고, 그 명령이 안 끝나니 턴도 세션도 끝나지
  // 않았다(로그의 exec_command_begin 13 / end 12). 최근 AgentTask 워커 10건 중 3건이
  // 같은 모양이었고 두 건은 17~24시간이었다.
  //
  // 그동안 그 세션은 MAX_GITHUB_WORKER_SESSIONS 6칸 중 하나와 worktree 를 붙들고
  // 있는다. 프롬프트로 timeout 을 지시해도 어떤 명령이든 매달릴 수 있으므로, 플랫폼이
  // 상한을 둔다. 리뷰는 보통 수 분, lease 는 5분이라 2시간은 충분히 관대하다.
  it('stops a GitHub worker session that has outlived the runtime cap', async () => {
    const { input, store, stopSession, logDebug } = setup()
    const now = 1_000_000
    store.write({
      ...store.read(),
      githubWorktrees: [{
        automationId: 'automation-1', generation: 2, runId: 'run-stuck',
        repositoryRoot: '/repo', worktreePath: '/isolated/run-stuck', directory: '/isolated/run-stuck',
        sessionId: 'stuck-session', createdAt: now - MAX_GITHUB_WORKER_RUNTIME_MS - 1,
      }],
    })
    input.isSessionRunning = vi.fn(() => true)

    await runServerAutomationTick(input)

    expect(stopSession).toHaveBeenCalledWith('stuck-session')
    const stopped = logDebug.mock.calls.map(([line]) => String(line))
      .filter((line) => /worker session/.test(line) && /stuck-session/.test(line))
    expect(stopped).toHaveLength(1)
    expect(stopped[0]).toContain('automation-1')
  })

  it('leaves a GitHub worker session alone while it is still within the cap', async () => {
    const { input, store, stopSession } = setup()
    const now = 1_000_000
    store.write({
      ...store.read(),
      githubWorktrees: [{
        automationId: 'automation-1', generation: 2, runId: 'run-busy',
        repositoryRoot: '/repo', worktreePath: '/isolated/run-busy', directory: '/isolated/run-busy',
        sessionId: 'busy-session', createdAt: now - MAX_GITHUB_WORKER_RUNTIME_MS + 60_000,
      }],
    })
    input.isSessionRunning = vi.fn(() => true)

    await runServerAutomationTick(input)

    expect(stopSession).not.toHaveBeenCalled()
  })

  // 상수를 기준으로 시각을 계산하는 위 테스트들은 값 자체를 고정하지 못한다 — 상한을
  // 0 으로 바꿔도 통과한다(뮤테이션에서 드러났다). 정상 리뷰는 수 분이고 lease 는
  // 5분이므로, 30분짜리는 절대 끊지 말고 3시간짜리는 반드시 끊어야 한다.
  it.each([
    [30 * 60_000, false],
    [3 * 60 * 60_000, true],
  ])('stops a worker only when it has been running far beyond a normal review (%ims)', async (ageMs, expected) => {
    const { input, store, stopSession } = setup()
    store.write({
      ...store.read(),
      githubWorktrees: [{
        automationId: 'automation-1', generation: 2, runId: 'run-x',
        repositoryRoot: '/repo', worktreePath: '/isolated/run-x', directory: '/isolated/run-x',
        sessionId: 'worker-session', createdAt: 1_000_000 - ageMs,
      }],
    })
    input.isSessionRunning = vi.fn(() => true)

    await runServerAutomationTick(input)

    expect(stopSession).toHaveBeenCalledTimes(expected ? 1 : 0)
  })

  // 매 틱 SIGTERM 을 다시 보내면 로그가 도배되고 종료 중인 프로세스를 계속 때린다.
  it('does not keep stopping the same worker session every tick', async () => {
    const { input, store, stopSession } = setup()
    const now = 1_000_000
    store.write({
      ...store.read(),
      githubWorktrees: [{
        automationId: 'automation-1', generation: 2, runId: 'run-stuck',
        repositoryRoot: '/repo', worktreePath: '/isolated/run-stuck', directory: '/isolated/run-stuck',
        sessionId: 'stuck-session', createdAt: now - MAX_GITHUB_WORKER_RUNTIME_MS - 1,
      }],
    })
    input.isSessionRunning = vi.fn(() => true)

    await runServerAutomationTick(input)
    await runServerAutomationTick(input)

    expect(stopSession).toHaveBeenCalledTimes(1)
  })

  it('persists a matching GitHub event before starting a session with the rendered prompt', async () => {
    const {
      input, store, queryGithubPullRequests, spawnSession, createGithubIssueProgressMarker,
      removeGithubIssueProgressMarker,
    } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'PR review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Review {pr.number}: {pr.title}', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'codex' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: true, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
      githubIssueProgressMarkers: [{
        automationId: 'automation-1', generation: 1, sessionId: 'ended-issue-session',
        issueNumber: 9, actor: 'automation-bot', repository: 'acme/old-app', reactionId: 300,
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 'run-scoped-token', GH_REPO: 'acme/app' },
      pullRequests: [{
        number: 10, title: 'Add search', url: 'https://github.test/o/r/pull/10', author: { login: 'alice' },
        baseRefName: 'main', headRefName: 'feature/search', isDraft: false, state: 'OPEN', mergedAt: null,
        labels: [], changedFiles: 1, files: [{ path: 'apps/web/page.tsx' }],
      }],
    })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'WOKE' },
    ])
    expect(queryGithubPullRequests).toHaveBeenCalledWith(expect.objectContaining({
      cwd: '/repo', githubCredentialId: 'credential-1', runId: 'run-1', claimToken: 'claim-token',
    }))
    expect(spawnSession).toHaveBeenCalledWith(expect.objectContaining({
      initialPrompt: expect.stringMatching(
        /^\[주의\].*외부 사용자가 임의로 작성할 수 있는 데이터.*\n\nReview 10: Add search$/,
      ),
      agent: 'codex',
      environmentVariables: { GH_TOKEN: 'run-scoped-token', GH_REPO: 'acme/app' },
    }))
    expect(store.state().githubTriggers?.[0]?.state.processed).toContain('10:opened')
    expect(spawnSession.mock.calls[0]![0].initialPrompt).not.toContain('## 예약 자동화 진단 지침')
    expect(createGithubIssueProgressMarker).not.toHaveBeenCalled()
    expect(removeGithubIssueProgressMarker).toHaveBeenCalledWith(expect.objectContaining({
      issueNumber: 9,
      repository: 'acme/old-app',
      reactionId: 300,
    }))
    expect(store.state().githubIssueProgressMarkers).toEqual([])
  })

  it('spawns an issue_opened session with the issue-rendered prompt and persists the high-water state', async () => {
    const {
      input, store, queryGithubPullRequests, queryGithubIssues, spawnSession,
      resolveGithubIssueProgressMarkerIdentity, createGithubIssueProgressMarker,
    } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'Issue triage', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Triage {issue.number}: {issue.title} ({issue.url})', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'claude' as const,
      model: 'sonnet', effort: 'high',
      githubTrigger: {
        event: 'issue_opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: {
          snapshot: [], highestPrNumber: 0, processed: [], pending: [],
          highestIssueNumber: 11, pendingIssues: [],
        },
      }],
    })
    queryGithubIssues.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 'run-scoped-token', GH_REPO: 'acme/app' },
      issues: [{
        number: 12, title: 'Search is broken', url: 'https://github.test/o/r/issues/12',
        author: { login: 'alice' }, labels: [{ name: 'bug' }],
      }],
    })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'WOKE' },
    ])
    expect(queryGithubIssues).toHaveBeenCalledWith(expect.objectContaining({
      cwd: '/repo', githubCredentialId: 'credential-1', runId: 'run-1', claimToken: 'claim-token',
    }))
    expect(queryGithubPullRequests).not.toHaveBeenCalled()
    expect(spawnSession).toHaveBeenCalledWith(expect.objectContaining({
      initialPrompt: expect.stringMatching(
        /^\[주의\].*이슈 제목·작성자·라벨.*\n\nTriage 12: Search is broken \(https:\/\/github\.test\/o\/r\/issues\/12\)$/,
      ),
      agent: 'claude',
      model: 'sonnet',
      effort: 'high',
      environmentVariables: { GH_TOKEN: 'run-scoped-token', GH_REPO: 'acme/app' },
    }))
    expect(store.state().githubTriggers?.[0]?.state.processed).toContain('12:issue_opened')
    expect(spawnSession.mock.calls[0]![0].initialPrompt).not.toContain('## 예약 자동화 진단 지침')
    expect(store.state().githubTriggers?.[0]?.state.highestIssueNumber).toBe(12)
    expect(spawnSession.mock.invocationCallOrder[0]).toBeLessThan(
      resolveGithubIssueProgressMarkerIdentity.mock.invocationCallOrder[0]!,
    )
    expect(resolveGithubIssueProgressMarkerIdentity).toHaveBeenCalledWith({
      cwd: '/repo',
      githubEnvironment: { GH_TOKEN: 'run-scoped-token', GH_REPO: 'acme/app' },
    })
    expect(createGithubIssueProgressMarker).toHaveBeenCalledWith({
      cwd: '/repo',
      githubEnvironment: { GH_TOKEN: 'run-scoped-token', GH_REPO: 'acme/app' },
      issueNumber: 12,
      actor: 'automation-bot',
      repository: 'acme/app',
    })
    expect(store.state().githubIssueProgressMarkers).toEqual([{
      automationId: 'automation-1', generation: 2, sessionId: 'session-1', issueNumber: 12,
      actor: 'automation-bot', repository: 'acme/app', reactionId: 321,
    }])
  })

  it('keeps an issue session successful and reports typed degradation when the progress reaction fails', async () => {
    const {
      input, store, transport, queryGithubIssues, createGithubIssueProgressMarker,
    } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'Issue triage', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Triage {issue.number}', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'issue_opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: {
          snapshot: [], highestPrNumber: 0, processed: [], pending: [],
          highestIssueNumber: 11, pendingIssues: [],
        },
      }],
    })
    queryGithubIssues.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 'run-scoped-token', GH_REPO: 'acme/app' },
      issues: [{
        number: 12, title: 'Search is broken', url: 'https://github.test/o/r/issues/12',
        author: { login: 'alice' }, labels: [],
      }],
    })
    createGithubIssueProgressMarker.mockResolvedValue({ ok: false, error: 'reaction denied' })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'WOKE' },
    ])
    expect(transport.report).toHaveBeenCalledWith(expect.objectContaining({
      outcome: 'WOKE',
      sessionId: 'session-1',
      degradedCode: 'GITHUB_ISSUE_PROGRESS_MARKER_CREATE_FAILED',
    }))
    expect(store.state().githubIssueProgressMarkers).toEqual([expect.objectContaining({
      sessionId: 'session-1', issueNumber: 12, actor: 'automation-bot',
      repository: 'acme/app', reactionId: null,
    })])
  })

  it('removes a persisted issue progress marker after restart when its session is no longer running', async () => {
    const {
      input, store, queryGithubIssues, resolveGithubIssueProgressMarkerIdentity,
      removeGithubIssueProgressMarker,
    } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'Issue triage', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Triage', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'issue_opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: {
          snapshot: [], highestPrNumber: 0, processed: [], pending: [],
          highestIssueNumber: 12, pendingIssues: [],
        },
      }],
      githubIssueProgressMarkers: [{
        automationId: 'automation-1', generation: 2, sessionId: 'ended-session',
        issueNumber: 12, actor: 'automation-bot', repository: 'acme/old-app', reactionId: 321,
      }],
    })
    queryGithubIssues.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 'run-scoped-token', GH_REPO: 'acme/new-app' },
      issues: [],
    })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'SKIPPED_GATE' },
    ])
    expect(resolveGithubIssueProgressMarkerIdentity).toHaveBeenCalledWith({
      cwd: '/repo',
      githubEnvironment: { GH_TOKEN: 'run-scoped-token', GH_REPO: 'acme/old-app' },
    })
    expect(removeGithubIssueProgressMarker).toHaveBeenCalledWith({
      cwd: '/repo',
      githubEnvironment: { GH_TOKEN: 'run-scoped-token', GH_REPO: 'acme/old-app' },
      issueNumber: 12,
      actor: 'automation-bot',
      repository: 'acme/old-app',
      reactionId: 321,
    })
    expect(store.state().githubIssueProgressMarkers).toEqual([])
  })

  it('brings a future GitHub schedule forward to clean an ended issue marker on the next daemon tick', async () => {
    const {
      input, store, transport, queryGithubIssues, removeGithubIssueProgressMarker, now,
    } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'Issue triage', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Triage', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'issue_opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      schedules: [{
        automationId: 'automation-1', generation: 2, nextRunAt: now + 15 * 60_000,
        lastSessionId: null,
      }],
      githubIssueProgressMarkers: [{
        automationId: 'automation-1', generation: 2, sessionId: 'ended-session',
        issueNumber: 12, actor: 'automation-bot', repository: 'acme/app', reactionId: 321,
      }],
    })
    queryGithubIssues.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 'run-scoped-token', GH_REPO: 'acme/app' },
      issues: [],
    })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'SKIPPED_GATE' },
    ])
    expect(transport.claim).toHaveBeenCalledWith({
      automationId: 'automation-1', generation: 2, scheduledFor: now,
    })
    expect(removeGithubIssueProgressMarker).toHaveBeenCalled()
    expect(store.state().githubIssueProgressMarkers).toEqual([])
  })

  it('retains a failed issue marker cleanup and reports typed degradation for retry', async () => {
    const {
      input, store, transport, queryGithubIssues, removeGithubIssueProgressMarker, now,
    } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'Issue triage', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Triage', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'issue_opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubIssueProgressMarkers: [{
        automationId: 'automation-1', generation: 2, sessionId: 'ended-session',
        issueNumber: 12, actor: 'automation-bot', repository: 'acme/app', reactionId: null,
      }],
    })
    queryGithubIssues.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 'run-scoped-token', GH_REPO: 'acme/app' },
      issues: [],
    })
    removeGithubIssueProgressMarker.mockResolvedValue({ ok: false, error: 'GitHub unavailable' })

    await runServerAutomationTick(input)

    expect(transport.report).toHaveBeenCalledWith(expect.objectContaining({
      outcome: 'SKIPPED_GATE',
      degradedCode: 'GITHUB_ISSUE_PROGRESS_MARKER_CLEANUP_FAILED',
    }))
    expect(store.state().githubIssueProgressMarkers).toEqual([expect.objectContaining({
      sessionId: 'ended-session', reactionId: null, cleanupRetryAt: now + 15 * 60_000,
    })])

    await expect(runServerAutomationTick(input)).resolves.toEqual([])
    expect(transport.claim).toHaveBeenCalledTimes(1)
    expect(removeGithubIssueProgressMarker).toHaveBeenCalledTimes(1)
  })

  it('keeps marker cleanup degradation when optional connector preflight also degrades the spawned session', async () => {
    const {
      input, store, transport, queryGithubIssues, removeGithubIssueProgressMarker,
      resolveMcpSpawnContext, preflightMcpConnectors,
    } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'Issue triage', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Triage {issue.number}', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'issue_opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: {
          snapshot: [], highestPrNumber: 0, processed: [], highestIssueNumber: 12, pending: [],
          pendingIssues: [{
            id: '12:issue_opened', event: 'issue_opened',
            issue: {
              number: 12, title: 'Search is broken', url: 'https://github.test/o/r/issues/12',
              author: { login: 'alice' }, labels: [],
            },
          }],
        },
      }],
      githubIssueProgressMarkers: [{
        automationId: 'automation-1', generation: 1, sessionId: 'ended-session',
        issueNumber: 11, actor: 'automation-bot', repository: 'acme/app', reactionId: 300,
      }],
    })
    queryGithubIssues.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 'run-scoped-token', GH_REPO: 'acme/app' },
      issues: [],
    })
    removeGithubIssueProgressMarker.mockResolvedValue({ ok: false, error: 'GitHub unavailable' })
    resolveMcpSpawnContext.mockResolvedValue({
      ok: true,
      value: {
        mcpConfigProjectId: 'P-1', bindingStatus: 'BOUND', connectorPolicy: 'optional',
        requiredConnectors: ['gmail'],
      },
    })
    preflightMcpConnectors.mockResolvedValue({
      ok: false, code: 'GRANT_MISSING', unavailableConnectors: ['gmail'],
    })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'WOKE' },
    ])
    expect(transport.report).toHaveBeenCalledWith(expect.objectContaining({
      outcome: 'WOKE',
      degradedCode: 'GITHUB_ISSUE_PROGRESS_MARKER_CLEANUP_FAILED',
    }))
  })

  it('does not remove an issue marker while its session is still running', async () => {
    const {
      input, store, queryGithubIssues, resolveGithubIssueProgressMarkerIdentity,
      removeGithubIssueProgressMarker,
    } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.isSessionRunning = vi.fn((sessionId) => sessionId === 'active-session')
    input.decryptPayload = vi.fn(() => ({
      name: 'Issue triage', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Triage', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'issue_opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubIssueProgressMarkers: [{
        automationId: 'automation-1', generation: 2, sessionId: 'active-session',
        issueNumber: 12, actor: 'automation-bot', repository: 'acme/app', reactionId: 321,
      }],
    })
    queryGithubIssues.mockResolvedValue({ ok: true, issues: [] })

    await runServerAutomationTick(input)

    expect(resolveGithubIssueProgressMarkerIdentity).not.toHaveBeenCalled()
    expect(removeGithubIssueProgressMarker).not.toHaveBeenCalled()
    expect(store.state().githubIssueProgressMarkers).toEqual([expect.objectContaining({
      sessionId: 'active-session', reactionId: 321,
    })])
  })

  it('keeps a shared issue reaction while another owning session is still running', async () => {
    const {
      input, store, queryGithubIssues, removeGithubIssueProgressMarker,
    } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.isSessionRunning = vi.fn((sessionId) => sessionId === 'other-active-session')
    input.decryptPayload = vi.fn(() => ({
      name: 'Issue triage', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Triage', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'issue_opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubIssueProgressMarkers: [{
        automationId: 'automation-1', generation: 2, sessionId: 'ended-session',
        issueNumber: 12, actor: 'automation-bot', repository: 'acme/app', reactionId: 321,
      }, {
        automationId: 'automation-2', generation: 1, sessionId: 'other-active-session',
        issueNumber: 12, actor: 'AUTOMATION-BOT', repository: 'ACME/APP', reactionId: 321,
      }],
    })
    queryGithubIssues.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 'run-scoped-token', GH_REPO: 'acme/app' },
      issues: [],
    })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'SKIPPED_GATE' },
    ])

    expect(removeGithubIssueProgressMarker).not.toHaveBeenCalled()
    expect(store.state().githubIssueProgressMarkers).toEqual([expect.objectContaining({
      automationId: 'automation-2', sessionId: 'other-active-session', reactionId: 321,
    })])
  })

  it('does not create an issue progress marker when session spawn fails', async () => {
    const {
      input, store, queryGithubIssues, spawnSession,
      resolveGithubIssueProgressMarkerIdentity, createGithubIssueProgressMarker,
    } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'Issue triage', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Triage', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'issue_opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: {
          snapshot: [], highestPrNumber: 0, processed: [], pending: [],
          highestIssueNumber: 11, pendingIssues: [],
        },
      }],
    })
    queryGithubIssues.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 'run-scoped-token', GH_REPO: 'acme/app' },
      issues: [{
        number: 12, title: 'Search is broken', url: 'https://github.test/o/r/issues/12',
        author: { login: 'alice' }, labels: [],
      }],
    })
    spawnSession.mockResolvedValue({ ok: false, error: 'spawn failed' })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'ERROR' },
    ])
    expect(resolveGithubIssueProgressMarkerIdentity).not.toHaveBeenCalled()
    expect(createGithubIssueProgressMarker).not.toHaveBeenCalled()
    expect(store.state().githubIssueProgressMarkers ?? []).toEqual([])
  })

  // .137 이후 query.error 자체가 자기 서술적이라 executor 가 접두사를 또 붙이면
  // "GitHub query failed: GitHub query failed:" 로 두 번 찍힌다.
  it('does not repeat the failure prefix the query already carries', async () => {
    const { input, logDebug, queryGithubPullRequests } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'PR review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Review {pr.number}', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: null,
      },
    }))
    queryGithubPullRequests.mockResolvedValue({
      ok: false,
      error: 'GitHub query failed: HTTP 504: We could not respond in time',
    })

    await runServerAutomationTick(input)

    const line = logDebug.mock.calls.map((call) => String(call[0]))
      .find((message) => message.includes('GitHub query failed'))
    expect(line).toBeDefined()
    expect(line!.match(/GitHub query failed/g)).toHaveLength(1)
    expect(line).toContain('HTTP 504')
  })

  // 권한이 없으면 gh 는 오류가 아니라 빈 배열을 돌려준다. 첫 baseline 이 조용히
  // 0건으로 기록되면 운영자는 어떤 로그도 못 본다 — 이 사고에서 가장 오래 헤맨 지점.
  it('records the observed count when an issue baseline is first established', async () => {
    const { input, logDebug, queryGithubIssues } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'Issue triage', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Triage {issue.number}', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'issue_opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: null,
      },
    }))
    queryGithubIssues.mockResolvedValue({ ok: true, issues: [] })

    await runServerAutomationTick(input)

    const line = logDebug.mock.calls.map((call) => String(call[0]))
      .find((message) => message.includes('baseline'))
    expect(line).toBeDefined()
    expect(line).toContain('0')
    // 0건은 "이슈가 없다" 와 "실행 계정이 이슈를 못 읽는다" 를 구분하지 못한다.
    expect(line!.toLowerCase()).toContain('permission')
  })

  // AC9 로 계약이 바뀌었다 — 목록 조회는 경로 필터 유무와 무관하게 항상 가볍고,
  // 파일은 이벤트를 유발하는 PR 에만 따로 받는다.
  it.each([
    ['keeps the list query light even when a path filter exists', ['projects/api/*'], false],
    ['keeps the list query light when no path filter is set', [], false],
  ])('%s', async (_label, paths, expected) => {
    const { input, queryGithubPullRequests } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'PR review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Review {pr.number}', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths },
        action: 'start-session' as const,
        githubCredentialId: null,
      },
    }))

    await runServerAutomationTick(input)

    expect(queryGithubPullRequests).toHaveBeenCalledWith(
      expect.objectContaining({ includeChangedFiles: expected }),
    )
  })

  it('fetches files only for the pull requests that derive an event', async () => {
    const { input, queryGithubPullRequests, queryGithubPullRequestFiles, store } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'PR review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Review {pr.number}', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: ['api/'] },
        action: 'start-session' as const, githubCredentialId: null,
      },
    }))
    store.write({
      ...store.state(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 10, processed: [], pending: [] },
      }],
    })
    const row = (n: number) => ({
      number: n, title: 't', url: 'u', author: { login: 'a' }, baseRefName: 'main',
      headRefName: 'f', isDraft: false, state: 'OPEN' as const, mergedAt: null,
      labels: [], changedFiles: 0, files: [],
    })
    queryGithubPullRequests.mockResolvedValue({ ok: true, pullRequests: [row(9), row(11)] })

    await runServerAutomationTick(input)

    // 목록 조회는 파일 없이, 파일은 후보 11 에만.
    expect(queryGithubPullRequests).toHaveBeenCalledWith(
      expect.objectContaining({ includeChangedFiles: false }),
    )
    expect(queryGithubPullRequestFiles).toHaveBeenCalledWith(
      expect.objectContaining({ numbers: [11] }),
    )
  })

  it('does not fetch files when no pull request derives an event', async () => {
    const { input, queryGithubPullRequests, queryGithubPullRequestFiles, store } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'PR review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Review {pr.number}', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: ['api/'] },
        action: 'start-session' as const, githubCredentialId: null,
      },
    }))
    store.write({
      ...store.state(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 99, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({ ok: true, pullRequests: [] })

    await runServerAutomationTick(input)

    expect(queryGithubPullRequestFiles).not.toHaveBeenCalled()
  })

  it('collects an issue baseline without firing on the first observation (fail-closed)', async () => {
    const { input, store, queryGithubIssues, notifyGithubTrigger, spawnSession } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'Issue triage', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Triage {issue.number}', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'issue_opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: null,
      },
    }))
    queryGithubIssues.mockResolvedValue({
      ok: true,
      issues: [{
        number: 42, title: 'Old issue', url: 'https://github.test/o/r/issues/42',
        author: { login: 'bob' }, labels: [],
      }],
    })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'SKIPPED_GATE' },
    ])
    expect(spawnSession).not.toHaveBeenCalled()
    expect(notifyGithubTrigger).not.toHaveBeenCalled()
    expect(store.state().githubTriggers?.[0]?.state.highestIssueNumber).toBe(42)
  })

  it('notifies issue_opened events without starting an LLM session', async () => {
    const {
      input, store, queryGithubIssues, notifyGithubTrigger, resolveMcpSpawnContext, spawnSession,
      createGithubIssueProgressMarker,
    } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'Issue alert', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Opened {issue.number} by {issue.author}', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'issue_opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'notify' as const,
        githubCredentialId: null,
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: {
          snapshot: [], highestPrNumber: 0, processed: [], pending: [],
          highestIssueNumber: 0, pendingIssues: [],
        },
      }],
    })
    queryGithubIssues.mockResolvedValue({
      ok: true,
      issues: [{
        number: 5, title: 'Docs typo', url: 'https://github.test/o/r/issues/5',
        author: { login: 'bob' }, labels: [],
      }],
    })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'WOKE' },
    ])
    expect(notifyGithubTrigger).toHaveBeenCalledWith({
      title: 'Issue alert',
      body: 'Opened 5 by bob',
      url: 'https://github.test/o/r/issues/5',
    })
    expect(resolveMcpSpawnContext).not.toHaveBeenCalled()
    expect(spawnSession).not.toHaveBeenCalled()
    expect(createGithubIssueProgressMarker).not.toHaveBeenCalled()
  })

  it('forwards escalation handles so the server comment can mention them', async () => {
    // 2026-08-31 — hsmoa 프롬프트의 "high 이면 @eunchong 을 멘션하라" 가 한 번도
    // 동작하지 않은 이유는 코멘트를 워커가 아니라 서버가 조립하기 때문이다. 담당자는
    // 설정에만 있고 서버는 자동화 payload 를 복호화할 수 없으므로, 데몬이 dispatch 에
    // 실어 보내야 서버가 알 수 있다.
    const { input, store, queryGithubPullRequests, dispatchAgentTask } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'AgentTask review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Review safely', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'codex' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: true, authors: [], paths: [] },
        action: 'agent-task-review' as const,
        githubCredentialId: 'credential-1',
        escalateTo: ['eunchong'],
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 'github-secret', GH_REPO: 'acme/app' },
      pullRequests: [],
    })

    await runServerAutomationTick(input)

    expect(dispatchAgentTask).toHaveBeenCalledWith(expect.objectContaining({
      escalateTo: ['eunchong'],
    }))
  })

  it.each(['ready', 'empty', 'failed', 'unbound', 'reserved', 'expansion', 'http'] as const)('reviews in the dispatched worktree with project environment: %s', async (mode) => {
    // 2026-09-01 프로덕션 — PR #317 리뷰가 "대상 SHA 테스트를 실행하지 못했다" 고
    // 보고했다. AgentTask 워커만 프로젝트 디렉터리에서 그대로 돌아 HEAD 가 사용자가
    // 마지막에 둔 커밋이었기 때문이다(start-session 리뷰는 전용 worktree 를 받는다).
    // 그래서 워커는 git show 로 파일을 한 장씩 읽는 우회를 하고 테스트는 포기했다.
    const { input, store, queryGithubPullRequests, dispatchAgentTask,
      prepareGithubWorktree, spawnSession } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'AgentTask review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Review safely', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'codex' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: true, authors: [], paths: [] },
        action: 'agent-task-review' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 'github-secret', GH_REPO: 'acme/app' },
      pullRequests: [],
    })
    dispatchAgentTask.mockResolvedValue({
      ok: true,
      dispatch: {
        taskId: 'review-1', type: 'pr_review.v1', agentRunId: 'automation:run-1',
        claimToken: 'claim-secret', completeToken: 'complete-secret',
        controlUrl: 'https://studio.test/api/agent-tasks',
        input: { prNumber: 317, baseSha: 'b'.repeat(40), headSha: 'c'.repeat(40) },
        context: [{ kind: 'diff', body: 'diff --git a/x b/x' }],
      },
    })

    if (mode === 'failed') {
      input.resolveProjectEnvironment = vi.fn(async () => ({ ok: false as const, error: 'lookup failed' }))
    } else if (mode === 'unbound') {
      input.resolveProjectEnvironment = vi.fn(async () => ({
        ok: false as const,
        error: 'project environment execution principal is unbound',
        code: 'EXECUTION_PRINCIPAL_UNBOUND' as const,
      }))
    } else if (mode === 'empty') {
      input.resolveProjectEnvironment = vi.fn(async () => ({ ok: true as const, environmentVariables: {} }))
    } else if (mode === 'reserved') {
      input.resolveProjectEnvironment = vi.fn(async () => ({ ok: true as const, environmentVariables: {
        PROJECT_SECRET: 'project-value', GROUP_ONLY: 'group-value',
        HAPPY_HOME_DIR: '/untrusted', HAPPY_PROJECT_SANDBOX_CONFIG: '{}',
        HAPPY_APLUS_MCP_CALLER_GRANT: 'injected', SAYCODE_AGENT_ROOT: '/untrusted',
        APLUS_AGENT_TASK_CLAIM_TOKEN: 'injected', GH_TOKEN: 'injected',
        ANTHROPIC_AUTH_TOKEN: 'injected', OPENAI_API_KEY: 'injected', openai_api_key: 'injected',
        OPENAI_TEST_MODEL: 'test-model', GITHUB_WEBHOOK_SECRET: 'app-secret',
      } }))
    } else if (mode === 'expansion') {
      input.resolveProjectEnvironment = vi.fn(async () => ({ ok: true as const, environmentVariables: {
        PROJECT_SECRET: 'project-value', GROUP_ONLY: 'group-value',
        LEAKED_PROVIDER_KEY: '${ANTHROPIC_API_KEY}',
        LEAKED_GITHUB_TOKEN: 'x-${GH_TOKEN}-y',
        MAIL_FROM: '${APP_NAME} <no-reply@example.test>',
      } }))
    }
    let server: ReturnType<typeof createServer> | undefined
    const requests: unknown[] = []
    const childEnvironments: unknown[] = []
    if (mode === 'http') {
      server = createServer((req, res) => {
        void (async () => {
          const chunks: Buffer[] = []
          for await (const chunk of req) chunks.push(Buffer.from(chunk))
          requests.push({ url: req.url, authorization: req.headers.authorization, body: JSON.parse(Buffer.concat(chunks).toString()) })
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ projectId: 'P-1', environmentVariables: { PROJECT_SECRET: 'project-value', GROUP_ONLY: 'group-value' } }))
        })().catch(() => res.writeHead(500).end())
      })
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('fixture did not listen')
      input.resolveProjectEnvironment = vi.fn((run) => fetchAutomationProjectEnvironment({
        ...run, configUrl: `http://127.0.0.1:${address.port}/api/me/mcp-config`,
        machineId: 'M-1', machineToken: 'fixture-machine-token',
      }))
      spawnSession.mockImplementation(async ({ environmentVariables }) => {
        // A real subprocess verifies that the resolved values survive the spawn
        // environment boundary. The model and Git worktree creation are fixtures.
        const actual = execFileSync(process.execPath, ['-e', 'process.stdout.write(JSON.stringify([process.env.PROJECT_SECRET, process.env.GROUP_ONLY]))'], { env: environmentVariables, encoding: 'utf8' })
        childEnvironments.push(JSON.parse(actual))
        return { ok: true, sessionId: 'session-1' }
      })
    }
    let result
    try {
      result = await runServerAutomationTick(input)
    } finally {
      if (server) {
        server.closeAllConnections()
        await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()))
      }
    }
    if (mode === 'http') {
      expect(childEnvironments).toHaveLength(spawnSession.mock.calls.length)
      for (const actual of childEnvironments) expect(actual).toEqual(['project-value', 'group-value'])
      expect(requests.length).toBeGreaterThan(0)
      expect(requests).toHaveLength(vi.mocked(input.resolveProjectEnvironment).mock.calls.length)
      for (const request of requests) expect(request).toEqual({
        url: '/api/automation/project-environment', authorization: 'Bearer fixture-machine-token',
        body: { machineId: 'M-1', runId: 'run-1', claimToken: 'claim-token' },
      })
    }
    if (mode === 'failed' || mode === 'unbound') {
      expect(result).toEqual([{ automationId: 'automation-1', outcome: 'ERROR' }])
      expect(dispatchAgentTask).not.toHaveBeenCalled()
      expect(spawnSession).not.toHaveBeenCalled()
      expect(input.resumeSession).not.toHaveBeenCalled()
      expect(input.transport.report).toHaveBeenCalledWith(expect.objectContaining({
        failureCode: mode === 'unbound'
          ? 'EXECUTION_PRINCIPAL_UNBOUND'
          : 'PROJECT_ENVIRONMENT_UNAVAILABLE',
      }))
      return
    }

    expect(result!.length).toBeGreaterThan(0)
    for (const outcome of result!) expect(outcome).toEqual({ automationId: 'automation-1', outcome: 'WOKE' })
    if (mode === 'reserved') expect(spawnSession.mock.calls[0]![0].environmentVariables).toMatchObject({
      OPENAI_TEST_MODEL: 'test-model', GITHUB_WEBHOOK_SECRET: 'app-secret',
    })

    // 이벤트가 아니라 dispatch 가 준 SHA 여야 한다 — 큐에서 나온 task 는 지금
    // planned 이벤트와 다른 PR 일 수 있다.
    expect(prepareGithubWorktree).toHaveBeenCalledWith(expect.objectContaining({
      directory: '/repo',
      pullRequest: { number: 317, expectedHeadSha: 'c'.repeat(40) },
    }))
    expect(spawnSession).toHaveBeenCalledWith(expect.objectContaining({
      directory: '/isolated/run-1',
      environmentVariables: expect.objectContaining(mode === 'empty' ? {} : { PROJECT_SECRET: 'project-value', GROUP_ONLY: 'group-value' }),
    }))
    const workerEnv = spawnSession.mock.calls[0]![0].environmentVariables!
    expect(workerEnv.APLUS_AGENT_TASK_CLAIM_TOKEN).toBe('claim-secret')
    expect(JSON.parse(workerEnv.HAPPY_PROJECT_SANDBOX_CONFIG)).toMatchObject({ enabled: true, sessionIsolation: 'strict', denyWritePaths: ['.env'] })
    for (const key of ['HAPPY_HOME_DIR', 'HAPPY_APLUS_MCP_CALLER_GRANT', 'SAYCODE_AGENT_ROOT', 'GH_TOKEN', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY', 'openai_api_key']) {
      expect(workerEnv).not.toHaveProperty(key)
    }
    if (mode === 'empty') expect(workerEnv).not.toHaveProperty('PROJECT_SECRET')
    if (mode === 'expansion') {
      // 프로젝트 값은 데몬 환경을 가리키는 참조가 아니다. run.ts 의 spawnSession 은
      // 받은 env 를 바로 이 함수로 데몬 process.env 에 대해 확장하므로, ${VAR} 를
      // 실은 값이 그대로 실리면 위의 키 필터가 막아 둔 데몬 자격증명을 값 한 단계로
      // 되읽는다. 남은 ${ 는 같은 통과의 미해결 검사에 걸려 리뷰 spawn 을 죽인다.
      const expanded = expandEnvironmentVariables(workerEnv, {
        ANTHROPIC_API_KEY: 'daemon-anthropic-key',
        GH_TOKEN: 'daemon-github-token',
      })
      expect(JSON.stringify(expanded)).not.toContain('daemon-anthropic-key')
      expect(JSON.stringify(expanded)).not.toContain('daemon-github-token')
      for (const value of Object.values(expanded)) expect(value).not.toContain('${')
      // 확장 입력이 되지 않는 평범한 프로젝트 값은 그대로 남는다.
      expect(workerEnv).toMatchObject({ PROJECT_SECRET: 'project-value', GROUP_ONLY: 'group-value' })
    }
    expect(input.resolveProjectEnvironment).toHaveBeenCalledWith({ runId: 'run-1', claimToken: 'claim-token' })
    expect(JSON.stringify(store.state())).not.toContain('project-value')
    expect(spawnSession.mock.calls[0]![0].initialPrompt).not.toContain('## 예약 자동화 진단 지침')
  })

  it('skips a merged PR whose branch is gone instead of falling back', async () => {
    // 2026-09-01 프로덕션 — happy #319 가 머지되며 브랜치가 삭제됐고, 그 이벤트를
    // 처리하던 AgentTask 리뷰가 worktree 준비에 실패하자 프로젝트 디렉터리로
    // 폴백해 워커를 띄웠다. 삭제된 브랜치는 되돌릴 수 없는 실패라 폴백해도 리뷰할
    // 대상이 없다 — 이벤트를 소비하고 끊어야 한다. AgentTask 폴백을 영구 실패
    // 판정보다 앞에 두어 생긴 문제다.
    const { input, store, queryGithubPullRequests, dispatchAgentTask,
      prepareGithubWorktree, spawnSession, logDebug } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'AgentTask review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Review safely', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'codex' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: true, authors: [], paths: [] },
        action: 'agent-task-review' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 'github-secret', GH_REPO: 'acme/app' },
      pullRequests: [],
    })
    dispatchAgentTask.mockResolvedValue({
      ok: true,
      dispatch: {
        taskId: 'review-1', type: 'pr_review.v1', agentRunId: 'automation:run-1',
        claimToken: 'claim-secret', completeToken: 'complete-secret',
        controlUrl: 'https://studio.test/api/agent-tasks',
        input: { prNumber: 319, baseSha: 'b'.repeat(40), headSha: 'c'.repeat(40) },
        context: [{ kind: 'diff', body: 'diff --git a/x b/x' }],
      },
    })
    prepareGithubWorktree.mockResolvedValue({
      ok: false,
      error: "GitHub pull request checkout failed: fatal: couldn't find remote ref refs/heads/gone",
      cleaned: true,
    })

    await runServerAutomationTick(input)

    expect(spawnSession).not.toHaveBeenCalled()
    expect(logDebug).toHaveBeenCalledWith(expect.stringContaining('permanently unavailable'))
    expect(logDebug).not.toHaveBeenCalledWith(expect.stringContaining('project directory instead'))
  })

  it('still reviews in the project directory when the worktree cannot be prepared', async () => {
    // dispatch 시점에 서버가 task 를 이미 확정했다. 여기서 중단하면 그 task 는 워커
    // 없이 lease 만료까지 남는다. worktree 는 있으면 좋은 것이지 전제가 아니므로,
    // 실패하면 사유를 남기고 기존처럼 프로젝트 디렉터리에서 리뷰한다.
    const { input, store, queryGithubPullRequests, dispatchAgentTask,
      prepareGithubWorktree, spawnSession, logDebug } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'AgentTask review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Review safely', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'codex' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: true, authors: [], paths: [] },
        action: 'agent-task-review' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 'github-secret', GH_REPO: 'acme/app' },
      pullRequests: [],
    })
    dispatchAgentTask.mockResolvedValue({
      ok: true,
      dispatch: {
        taskId: 'review-1', type: 'pr_review.v1', agentRunId: 'automation:run-1',
        claimToken: 'claim-secret', completeToken: 'complete-secret',
        controlUrl: 'https://studio.test/api/agent-tasks',
        input: { prNumber: 317, baseSha: 'b'.repeat(40), headSha: 'c'.repeat(40) },
        context: [{ kind: 'diff', body: 'diff --git a/x b/x' }],
      },
    })
    prepareGithubWorktree.mockResolvedValue({
      ok: false, error: 'worktree add failed: disk full', cleaned: true,
    })

    await runServerAutomationTick(input)

    expect(spawnSession).toHaveBeenCalledWith(expect.objectContaining({ directory: '/repo' }))
    expect(logDebug).toHaveBeenCalledWith(expect.stringContaining('disk full'))
  })

  it('provisions the review commits before the pr_review worker starts', async () => {
    // 2026-08-31 프로덕션 — hsmoa_backend AgentTask 리뷰가 "전달된 baseSha/headSha 가
    // 워크스페이스에 없어 호출부 검증과 소스 SHA 테스트를 실행하지 못했다" 고 보고했다.
    // 프로젝트 워크스페이스가 기본 브랜치 단일 refspec 의 shallow clone 이었고,
    // preset 은 워커가 스스로 checkout·조회하는 것을 금지한다. 워커가 아니라 여기서
    // 객체를 준비해 줘야 리뷰가 diff 밖 문맥을 볼 수 있다.
    const { input, store, queryGithubPullRequests, dispatchAgentTask, ensureReviewObjects } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'AgentTask review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Follow project review rules', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'codex' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: true, authors: [], paths: [] },
        action: 'agent-task-review' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 'github-secret', GH_REPO: 'acme/app' },
      pullRequests: [],
    })
    dispatchAgentTask.mockResolvedValue({
      ok: true,
      dispatch: {
        taskId: 'review-1', type: 'pr_review.v1', agentRunId: 'automation:run-1',
        claimToken: 'claim-secret', completeToken: 'complete-secret',
        controlUrl: 'https://studio.test/api/agent-tasks',
        input: { baseSha: 'b'.repeat(40), headSha: 'c'.repeat(40) },
        context: [{ kind: 'diff', body: 'diff --git a/x b/x' }],
      },
    })

    await runServerAutomationTick(input)

    expect(ensureReviewObjects).toHaveBeenCalledWith(expect.objectContaining({
      directory: '/repo',
      shas: ['b'.repeat(40), 'c'.repeat(40)],
    }))
  })

  it('starts the worker anyway when the review commits cannot be fetched', async () => {
    // 객체가 없어도 immutable diff artifact 로 리뷰는 가능하다. 여기서 멈추면 고칠 수
    // 있었던 리뷰까지 잃는다. 다만 왜 문맥이 없는지는 남긴다 (AGENTS.md §1.13).
    const { input, store, queryGithubPullRequests, dispatchAgentTask, ensureReviewObjects,
      spawnSession, logDebug } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'AgentTask review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Follow project review rules', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'codex' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: true, authors: [], paths: [] },
        action: 'agent-task-review' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 'github-secret', GH_REPO: 'acme/app' },
      pullRequests: [],
    })
    dispatchAgentTask.mockResolvedValue({
      ok: true,
      dispatch: {
        taskId: 'review-1', type: 'pr_review.v1', agentRunId: 'automation:run-1',
        claimToken: 'claim-secret', completeToken: 'complete-secret',
        controlUrl: 'https://studio.test/api/agent-tasks',
        input: { baseSha: 'b'.repeat(40), headSha: 'c'.repeat(40) },
        context: [{ kind: 'diff', body: 'diff --git a/x b/x' }],
      },
    })
    ensureReviewObjects.mockResolvedValue({ ok: false, error: 'remote hung up unexpectedly' })

    await runServerAutomationTick(input)

    expect(spawnSession).toHaveBeenCalled()
    expect(logDebug).toHaveBeenCalledWith(expect.stringContaining('remote hung up unexpectedly'))
  })

  it('fails closed when issue_opened is combined with agent-task-review', async () => {
    const { input, queryGithubIssues, dispatchAgentTask, spawnSession } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'Issue review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Review', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'issue_opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'agent-task-review' as const,
        githubCredentialId: 'credential-1',
      },
    }))

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'ERROR' },
    ])
    expect(queryGithubIssues).not.toHaveBeenCalled()
    expect(dispatchAgentTask).not.toHaveBeenCalled()
    expect(spawnSession).not.toHaveBeenCalled()
  })

  it('passes the payload model/effort seed to spawn and omits absent seeds', async () => {
    const { input, spawnSession } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'name', schedule: { kind: 'interval' as const, minutes: 15 }, prompt: 'prompt',
      directory: '/repo', scriptCommand: null, suppressSilent: false, agent: 'claude' as const,
      model: null, effort: null,
    }))

    await runServerAutomationTick(input)
    const spawned = spawnSession.mock.calls[0]![0]
    expect(spawned).not.toHaveProperty('model')
    expect(spawned).not.toHaveProperty('effort')
  })

  it('dispatches AgentTask continuations on a poll without putting capabilities in the prompt', async () => {
    const {
      input, store, queryGithubPullRequests, dispatchAgentTask, maintainAgentTaskLease,
      resolveMcpSpawnContext, spawnSession,
    } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'AgentTask review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Follow project review rules', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'codex' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: true, authors: [], paths: [] },
        action: 'agent-task-review' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 'github-secret', GH_REPO: 'acme/app' },
      pullRequests: [],
    })
    dispatchAgentTask.mockResolvedValueOnce({
      ok: true,
      dispatch: {
        taskId: 'apply-1', type: 'review_apply.v1', agentRunId: 'automation:run-1',
        claimToken: 'claim-secret', completeToken: 'complete-secret',
        controlUrl: 'https://studio.test/api/agent-tasks',
        input: { reviewedHeadSha: 'a'.repeat(40) }, context: [{ kind: 'review', body: { findings: [] } }],
      },
    })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'WOKE' },
      { automationId: 'automation-1', outcome: 'SKIPPED_GATE' },
    ])
    expect(dispatchAgentTask).toHaveBeenCalledWith({
      runId: 'run-1', claimToken: 'claim-token', credentialId: 'credential-1', event: null,
    })
    // 2026-08-31 — 담당자 소환은 서버가 조립하는 코멘트에서만 가능하므로, 설정값이
    // dispatch 를 타고 서버까지 가야 한다. 지정하지 않은 자동화는 필드가 없다.
    expect(dispatchAgentTask.mock.calls[0]![0]).not.toHaveProperty('escalateTo')
    const spawned = spawnSession.mock.calls[0]![0]
    expect(spawned.initialPrompt).toContain('Task ID: apply-1')
    expect(spawned.initialPrompt).not.toContain('## 예약 자동화 진단 지침')
    expect(spawned.initialPrompt).toContain('[Review apply quality contract]')
    expect(spawned.initialPrompt).toContain('PLAUSIBLE-only')
    expect(spawned.initialPrompt).toContain('Record an applied or skipped decision')
    // 2026-09-02 — apply 가 작성자 브랜치에 직접 push 해 원하지 않은 커밋이 들어갔다.
    // 되돌리려면 revert 가 이력에 남는다. 수정은 스택 PR 로 제안한다 — 머지하면
    // 반영, 닫으면 흔적 없이 폐기. 독립 리뷰의 review-fix/ 관례를 그대로 쓴다.
    expect(spawned.initialPrompt).toMatch(/never push to the pull request'?s own branch/i)
    expect(spawned.initialPrompt).toContain('review-fix/<prNumber>-<reviewedHeadSha7>')
    expect(spawned.initialPrompt).toMatch(/base (is|=) the reviewed pull request'?s head branch/i)
    // 2026-09-03 — 스택 PR 만 보면 어느 리뷰에서 나온 수정인지 알 수 없다. 본문에서
    // 원본 PR 로 되돌아갈 수 있어야 한다.
    expect(spawned.initialPrompt).toMatch(/body.*link(s)? back to the reviewed pull request/i)
    expect(spawned.initialPrompt).toContain('https://github.com/<repository>/pull/<prNumber>')
    // "Fixes #N" 같은 종결 키워드는 원본을 닫아 버릴 수 있다.
    const bodyLine = spawned.initialPrompt.split('\n').find((line) => line.includes('link back to the reviewed pull request'))
    expect(bodyLine).toMatch(/closing keyword/i)
    expect(spawned.initialPrompt).toContain('"fixBranch"')
    expect(spawned.initialPrompt).toContain('"fixPrUrl"')
    expect(spawned.initialPrompt).toMatch(/retries network failures and 5xx responses/i)
    // 2026-09-12 프로덕션 — 워커가 urlopen 에 timeout 을 주지 않아 stalled 연결에서
    // 영원히 블록됐고, 결과 제출(HTTP 200) 뒤에도 세션이 24시간 살아 있었다. 지시에
    // 없으면 워커는 timeout 을 쓰지 않는다.
    expect(spawned.initialPrompt).toMatch(/timeout/i)
    expect(spawned.initialPrompt).not.toContain('claim-secret')
    expect(spawned.initialPrompt).not.toContain('complete-secret')
    expect(spawned.filterInheritedCredentials).toBe(true)
    expect(resolveMcpSpawnContext).not.toHaveBeenCalled()
    expect(spawned).not.toHaveProperty('mcpSpawnContext')
    expect(spawned.environmentVariables).toMatchObject({
      APLUS_AGENT_TASK_ID: 'apply-1',
      APLUS_AGENT_TASK_CLAIM_TOKEN: 'claim-secret',
      APLUS_AGENT_TASK_COMPLETE_TOKEN: 'complete-secret',
      GH_TOKEN: 'github-secret',
    })
    expect(maintainAgentTaskLease).toHaveBeenCalledWith(expect.objectContaining({ taskId: 'apply-1' }))
  })

  it('resumes the original creator session for review_apply before spawning a new worker', async () => {
    const {
      input, store, queryGithubPullRequests, dispatchAgentTask, maintainAgentTaskLease,
      resumeSession, spawnSession, linkSession, logDebug,
    } = setup({ claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } } })
    input.decryptPayload = vi.fn(() => ({
      name: 'AgentTask review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Apply verified findings', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'codex' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: true, authors: [], paths: [] },
        action: 'agent-task-review' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      schedules: store.read().schedules.map((schedule) => ({
        ...schedule,
        lastSessionId: 'previous-worker-session',
      })),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 'github-secret', GH_REPO: 'acme/app' },
      pullRequests: [],
    })
    dispatchAgentTask.mockResolvedValue({
      ok: true,
      dispatch: {
        taskId: 'apply-1', type: 'review_apply.v1', agentRunId: 'automation:run-1',
        claimToken: 'claim-secret', completeToken: 'complete-secret',
        targetSessionId: 'creator-session', controlUrl: 'https://studio.test/api/agent-tasks',
        input: { reviewedHeadSha: 'a'.repeat(40) },
        context: [{ kind: 'review', body: { findings: [] } }],
      },
    })
    resumeSession.mockResolvedValue({ ok: true, sessionId: 'creator-session' })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'WOKE' },
    ])

    expect(resumeSession).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 'creator-session', directory: '/repo', exitAfterFirstTurn: true,
      initialPrompt: expect.stringContaining('Task ID: apply-1'),
      environmentVariables: expect.objectContaining({
        PROJECT_SECRET: 'project-value',
        APLUS_AGENT_TASK_ID: 'apply-1',
        APLUS_AGENT_TASK_CLAIM_TOKEN: 'claim-secret',
        GH_TOKEN: 'github-secret',
      }),
    }))
    const resumeInput = resumeSession.mock.calls[0]![0]
    expect(resumeInput.initialPrompt).not.toContain('claim-secret')
    expect(resumeInput.initialPrompt).not.toContain('complete-secret')
    expect(spawnSession).not.toHaveBeenCalled()
    expect(maintainAgentTaskLease).toHaveBeenCalledOnce()
    expect(linkSession).not.toHaveBeenCalled()
    expect(store.read().schedules[0]?.lastSessionId).toBeNull()
    expect(logDebug).toHaveBeenCalledWith(
      '[server-automation] resumed original requester session creator-session for review_apply task apply-1',
    )
  })

  // aplus-dev-studio specs/e2ee-machine-control-boundary R13 — the client sealed the review
  // automation, not the session the server names; under strict that session is not resumed.
  it('runs review_apply in a new worker instead of resuming the session the server names, under strict', async () => {
    const {
      input, store, queryGithubPullRequests, dispatchAgentTask, resumeSession, spawnSession, logDebug,
    } = setup({ claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } } })
    input.resumeServerChosenSession = false
    input.decryptPayload = vi.fn(() => ({
      name: 'AgentTask review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Apply verified findings', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'codex' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: true, authors: [], paths: [] },
        action: 'agent-task-review' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 'github-secret', GH_REPO: 'acme/app' },
      pullRequests: [],
    })
    dispatchAgentTask.mockResolvedValue({
      ok: true,
      dispatch: {
        taskId: 'apply-1', type: 'review_apply.v1', agentRunId: 'automation:run-1',
        claimToken: 'claim-secret', completeToken: 'complete-secret',
        targetSessionId: 'unrelated-session', controlUrl: 'https://studio.test/api/agent-tasks',
        input: { reviewedHeadSha: 'a'.repeat(40) },
        context: [{ kind: 'review', body: { findings: [] } }],
      },
    })

    await runServerAutomationTick(input)

    expect(resumeSession).not.toHaveBeenCalled()
    expect(spawnSession).toHaveBeenCalledWith(expect.objectContaining({
      directory: '/repo',
      initialPrompt: expect.stringContaining('Task ID: apply-1'),
    }))
    // It stands in for the requester's own session, so clients must not hide it as an unattended run.
    expect(spawnSession.mock.calls[0]![0].sessionSource).toBeUndefined()
    expect(logDebug).toHaveBeenCalledWith(
      '[server-automation] strict machine control: not resuming server-named session unrelated-session'
      + ' for review_apply task apply-1; using a new apply worker',
    )
  })

  it('runs review_apply in a worktree at the reviewed head when the project directory has moved on', async () => {
    const {
      input, store, queryGithubPullRequests, dispatchAgentTask, resumeSession, spawnSession,
      prepareGithubWorktree,
    } = setup({ claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } } })
    input.decryptPayload = vi.fn(() => ({
      name: 'AgentTask review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Apply verified findings', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'codex' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: true, authors: [], paths: [] },
        action: 'agent-task-review' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 'github-secret', GH_REPO: 'acme/app' },
      pullRequests: [],
    })
    dispatchAgentTask.mockResolvedValue({
      ok: true,
      dispatch: {
        taskId: 'apply-1', type: 'review_apply.v1', agentRunId: 'automation:run-1',
        claimToken: 'claim-secret', completeToken: 'complete-secret',
        targetSessionId: 'creator-session', controlUrl: 'https://studio.test/api/agent-tasks',
        input: { prNumber: 12896, reviewedHeadSha: 'b'.repeat(40) },
        context: [{ kind: 'review', body: { findings: [] } }],
      },
    })
    resumeSession.mockResolvedValue({ ok: true, sessionId: 'creator-session' })
    input.readHeadSha = vi.fn(async () => 'd'.repeat(40))

    await runServerAutomationTick(input)

    // 2026-09-01 프로덕션 — PR #12896 의 apply 가 아무것도 반영하지 못하고 stale 로
    // 끝났다. 원격 PR 은 열려 있고 원격 head 도 리뷰 SHA 와 같았지만, 재개된 사용자
    // 세션의 디렉터리는 사용자가 마지막에 둔 커밋이었다. 워커는 계약대로 행동했다 —
    // 잘못은 어긋난 HEAD 위에서 apply 를 시작하게 둔 쪽에 있다.
    //
    // 사용자가 PR 을 올린 뒤 계속 일하는 것이 정상이므로, 이건 드문 경우가 아니라
    // 기본 경로다. 재개 전에 판정해서 어긋나면 리뷰 대상 head 로 체크아웃한다.
    expect(resumeSession).not.toHaveBeenCalled()
    expect(prepareGithubWorktree).toHaveBeenCalledWith(expect.objectContaining({
      directory: '/repo',
      pullRequest: { number: 12896, expectedHeadSha: 'b'.repeat(40) },
    }))
    expect(spawnSession).toHaveBeenCalledWith(expect.objectContaining({
      directory: '/isolated/run-1',
      sessionSource: 'github-trigger',
    }))
  })

  it('keeps resuming the creator session for review_apply while the project directory is on the reviewed head', async () => {
    const {
      input, store, queryGithubPullRequests, dispatchAgentTask, resumeSession, spawnSession,
      prepareGithubWorktree,
    } = setup({ claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } } })
    input.decryptPayload = vi.fn(() => ({
      name: 'AgentTask review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Apply verified findings', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'codex' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: true, authors: [], paths: [] },
        action: 'agent-task-review' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 'github-secret', GH_REPO: 'acme/app' },
      pullRequests: [],
    })
    dispatchAgentTask.mockResolvedValue({
      ok: true,
      dispatch: {
        taskId: 'apply-1', type: 'review_apply.v1', agentRunId: 'automation:run-1',
        claimToken: 'claim-secret', completeToken: 'complete-secret',
        targetSessionId: 'creator-session', controlUrl: 'https://studio.test/api/agent-tasks',
        input: { prNumber: 12896, reviewedHeadSha: 'b'.repeat(40) },
        context: [{ kind: 'review', body: { findings: [] } }],
      },
    })
    resumeSession.mockResolvedValue({ ok: true, sessionId: 'creator-session' })
    input.readHeadSha = vi.fn(async () => 'b'.repeat(40))

    await runServerAutomationTick(input)

    // HEAD 가 맞으면 사용자 세션에서 그대로 반영한다 — 원 리뷰 대화의 맥락과
    // "내 세션에서 고쳐진다" 는 가시성은 worktree 로 옮기면 잃는 것들이다.
    expect(prepareGithubWorktree).not.toHaveBeenCalled()
    expect(resumeSession).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 'creator-session', directory: '/repo',
    }))
    expect(spawnSession).not.toHaveBeenCalled()
  })

  it('does not resume the creator session for review_apply when the project HEAD cannot be read', async () => {
    const {
      input, store, queryGithubPullRequests, dispatchAgentTask, resumeSession, spawnSession,
      prepareGithubWorktree,
    } = setup({ claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } } })
    input.decryptPayload = vi.fn(() => ({
      name: 'AgentTask review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Apply verified findings', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'codex' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: true, authors: [], paths: [] },
        action: 'agent-task-review' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 'github-secret', GH_REPO: 'acme/app' },
      pullRequests: [],
    })
    dispatchAgentTask.mockResolvedValue({
      ok: true,
      dispatch: {
        taskId: 'apply-1', type: 'review_apply.v1', agentRunId: 'automation:run-1',
        claimToken: 'claim-secret', completeToken: 'complete-secret',
        targetSessionId: 'creator-session', controlUrl: 'https://studio.test/api/agent-tasks',
        input: { prNumber: 12896, reviewedHeadSha: 'b'.repeat(40) },
        context: [{ kind: 'review', body: { findings: [] } }],
      },
    })
    resumeSession.mockResolvedValue({ ok: true, sessionId: 'creator-session' })
    input.readHeadSha = vi.fn(async () => null)

    await runServerAutomationTick(input)

    // 모르면 어긋난 것으로 다룬다. 확인하지 못한 채 사용자 디렉터리에서 시작하면
    // 우리가 고치려는 그 조용한 stale 로 되돌아간다.
    expect(resumeSession).not.toHaveBeenCalled()
    expect(prepareGithubWorktree).toHaveBeenCalledWith(expect.objectContaining({
      pullRequest: { number: 12896, expectedHeadSha: 'b'.repeat(40) },
    }))
  })

  it('falls back to one new apply worker when the original creator session cannot resume', async () => {
    const { input, store, queryGithubPullRequests, dispatchAgentTask, resumeSession, spawnSession } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'AgentTask review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Apply verified findings', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: true, authors: [], paths: [] },
        action: 'agent-task-review' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({ ok: true, pullRequests: [] })
    dispatchAgentTask.mockResolvedValueOnce({
      ok: true,
      dispatch: {
        taskId: 'apply-1', type: 'review_apply.v1', agentRunId: 'automation:run-1',
        claimToken: 'claim-secret', completeToken: 'complete-secret',
        targetSessionId: 'creator-session', controlUrl: 'https://studio.test/api/agent-tasks',
        input: { reviewedHeadSha: 'a'.repeat(40) }, context: [],
      },
    })
    resumeSession.mockResolvedValue({
      ok: false,
      error: 'target session is still running',
      shouldFallback: true,
    })

    await runServerAutomationTick(input)

    expect(resumeSession).toHaveBeenCalledOnce()
    expect(spawnSession).toHaveBeenCalledOnce()
  })

  it('leaves review_apply pending instead of spawning a competing worker while the creator session is busy', async () => {
    const {
      input, store, queryGithubPullRequests, dispatchAgentTask,
      maintainAgentTaskLease, resumeSession, spawnSession,
    } = setup({ claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } } })
    input.decryptPayload = vi.fn(() => ({
      name: 'AgentTask review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Apply verified findings', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: true, authors: [], paths: [] },
        action: 'agent-task-review' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({ ok: true, pullRequests: [] })
    dispatchAgentTask.mockResolvedValue({
      ok: true,
      dispatch: {
        taskId: 'apply-1', type: 'review_apply.v1', agentRunId: 'automation:run-1',
        claimToken: 'claim-secret', completeToken: 'complete-secret',
        targetSessionId: 'creator-session', controlUrl: 'https://studio.test/api/agent-tasks',
        input: { reviewedHeadSha: 'a'.repeat(40) }, context: [],
      },
    })
    resumeSession.mockResolvedValue({
      ok: false,
      error: 'target session is still running',
      shouldFallback: false,
    })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'ERROR' },
    ])

    expect(resumeSession).toHaveBeenCalledOnce()
    expect(spawnSession).not.toHaveBeenCalled()
    expect(maintainAgentTaskLease).not.toHaveBeenCalled()
  })

  // 2026-08-26 프로덕션 — 서버가 dispatch:null 과 함께 사유를 보내기 시작했는데
  // 이 실행기가 그걸 로그로 남기지 않으면 데몬 로그에는 여전히 아무것도 안 남고
  // "실행했는데 아무 일도 안 일어남" 이 반복된다. SKIPPED_GATE 로 조용히
  // 빠지기 전에 사유를 logDebug 로 남긴다.
  it('logs the reason before skipping when the server explains an empty dispatch', async () => {
    const { input, store, queryGithubPullRequests, dispatchAgentTask, spawnSession, logDebug } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'AgentTask review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Review safely', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: true, authors: [], paths: [] },
        action: 'agent-task-review' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      pullRequests: [{
        number: 17, title: 'Review me', url: 'https://github.test/o/r/pull/17', author: { login: 'alice' },
        baseRefName: 'main', headRefName: 'feature/review', isDraft: false, state: 'OPEN', mergedAt: null,
        labels: [], changedFiles: 1, files: [{ path: 'src/index.ts' }],
      }],
    })
    dispatchAgentTask.mockResolvedValue({ ok: true, dispatch: null, reason: 'queue-empty' })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'SKIPPED_GATE' },
    ])

    expect(store.state().githubTriggers?.[0]?.state.processed).toContain('17:opened')
    expect(spawnSession).not.toHaveBeenCalled()
    expect(logDebug).toHaveBeenCalledWith(expect.stringContaining('queue-empty'))
  })

  // 2026-08-26 프로덕션 — 서버가 dispatch 를 정상적으로 돌려줬는데(pr_review.v1,
  // scriptCommand 없음) worker 가 스폰되지 않았고 데몬 로그에 아무 흔적도 없었다.
  // spawnSession 이 반환하는 error 를 이 실행기가 완전히 버리고 있었다 — 사유를
  // 아는 코드가 그것을 버리는 같은 패턴이 dispatch 이후 spawn 단계에도 있었다.
  it('logs the spawn error instead of silently discarding it after a successful dispatch', async () => {
    const {
      input, store, queryGithubPullRequests, dispatchAgentTask, spawnSession, logDebug,
    } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'AgentTask review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Review safely', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: true, authors: [], paths: [] },
        action: 'agent-task-review' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      pullRequests: [{
        number: 17, title: 'Review me', url: 'https://github.test/o/r/pull/17', author: { login: 'alice' },
        baseRefName: 'main', headRefName: 'feature/review', isDraft: false, state: 'OPEN', mergedAt: null,
        labels: [], changedFiles: 1, files: [{ path: 'src/index.ts' }],
      }],
    })
    dispatchAgentTask.mockResolvedValue({
      ok: true,
      dispatch: {
        taskId: 'task-1', type: 'pr_review.v1', agentRunId: 'automation:run-1',
        claimToken: 'claim-secret', completeToken: 'complete-secret', targetSessionId: null,
        input: { prNumber: 17 }, context: [], controlUrl: 'https://studio.example/api/agent-tasks',
      },
    })
    spawnSession.mockResolvedValue({ ok: false, error: 'directory does not exist' })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'ERROR' },
    ])

    expect(store.state().githubTriggers?.[0]?.state.processed).toContain('17:opened')
    expect(logDebug).toHaveBeenCalledWith(expect.stringContaining('directory does not exist'))
  })

  it('leaves a GitHub event pending when the AgentTask bridge fails', async () => {
    const { input, store, queryGithubPullRequests, dispatchAgentTask, spawnSession } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'AgentTask review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Review safely', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: true, authors: [], paths: [] },
        action: 'agent-task-review' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      pullRequests: [{
        number: 17, title: 'Review me', url: 'https://github.test/o/r/pull/17', author: { login: 'alice' },
        baseRefName: 'main', headRefName: 'feature/review', isDraft: false, state: 'OPEN', mergedAt: null,
        labels: [], changedFiles: 1, files: [{ path: 'src/index.ts' }],
      }],
    })
    dispatchAgentTask.mockResolvedValue({ ok: false, error: 'temporary bridge failure' })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'ERROR' },
    ])

    expect(store.state().githubTriggers?.[0]?.state.processed).not.toContain('17:opened')
    expect(spawnSession).not.toHaveBeenCalled()
  })

  it.each(['pr_review.v1', 'testing.v1'] as const)(
    'does not grant the repository credential to a %s session',
    async (taskType) => {
      const {
        input, store, queryGithubPullRequests, dispatchAgentTask, spawnSession, prepareGithubWorktree,
      } = setup({
        claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
      })
      input.decryptPayload = vi.fn(() => ({
        name: 'AgentTask review', schedule: { kind: 'github' as const, minutes: 15 as const },
        prompt: 'Review safely', directory: '/repo', scriptCommand: null,
        suppressSilent: false, agent: 'claude' as const,
        githubTrigger: {
          event: 'opened' as const,
          filter: { baseBranch: null, label: null, excludeDraft: true, authors: [], paths: [] },
          action: 'agent-task-review' as const,
          githubCredentialId: 'credential-1',
        },
      }))
      store.write({
        ...store.read(),
        githubTriggers: [{
          automationId: 'automation-1', generation: 2,
          state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
        }],
      })
      queryGithubPullRequests.mockResolvedValue({
        ok: true,
        githubEnvironment: { GH_TOKEN: 'must-not-reach-reviewer', GH_REPO: 'acme/app' },
        pullRequests: [],
      })
      dispatchAgentTask.mockResolvedValue({
        ok: true,
        dispatch: {
          taskId: 'read-only-1', type: taskType, agentRunId: 'automation:run-1',
          claimToken: 'claim-secret', completeToken: 'complete-secret',
          controlUrl: 'https://studio.test/api/agent-tasks',
          input: { headSha: 'a'.repeat(40) }, context: [],
        },
      })

      await runServerAutomationTick(input)
      const spawned = spawnSession.mock.calls[0]![0]
      const spawnedEnvironment = spawned.environmentVariables!
      expect(spawned.filterInheritedCredentials).toBe(true)
      expect(spawnedEnvironment).toEqual(expect.objectContaining({
        APLUS_AGENT_TASK_ID: 'read-only-1',
      }))
      expect(spawnedEnvironment).not.toHaveProperty('GH_TOKEN')
      expect(spawnedEnvironment).not.toHaveProperty('GH_REPO')
      // 2026-09-04 프로덕션 — 리뷰 워커 31건이 뜨자마자 exit 1 로 죽어 3시간 동안
      // 리뷰가 한 건도 완료되지 않았다:
      //   [aplus] MCP topology mismatch expected=gmail,google-drive,knoi,slack
      //           configured=(none) missing=... attempt=2  → 세션 종료
      // 서버 로그가 원인을 확정했다 — expected 는 서버가 만든 값이 아니라 워커가
      // 헤더로 보낸 값이고, 출처는 데몬에서 상속된 HAPPY_APLUS_EXPECTED_CONNECTORS 다.
      // 공용 머신에서 다른 계정 세션이 커넥터를 요구하며 그 값을 남기면 그때부터
      // 모든 리뷰가 죽는다.
      //
      // AgentTask 워커는 filterInheritedCredentials 로 사용자 토큰을 떼고 돌아
      // caller 가 (bearer-unmatched) 이므로 개인 커넥터를 받을 수단이 구조적으로 없다.
      // 기대치가 비어 있지 않으면 100% mismatch 다. 리뷰는 커넥터를 쓰지 않으므로
      // 기대치를 명시적으로 비운다 — 상속에 맡기면 옆 세션에 좌우된다.
      expect(spawnedEnvironment.HAPPY_APLUS_EXPECTED_CONNECTORS).toBe('[]')
      expect(spawnedEnvironment.HAPPY_APLUS_EXPECTED_MCP_SERVICES).toBe('[]')
      expect(prepareGithubWorktree).not.toHaveBeenCalled()
      // 2026-08-31 프로덕션 — pr_review 워커가 리뷰를 끝내고도 결과를 제출하지 못했다:
      //   "결과 제출 요청이 로컬 셸 보간으로 손상되어 HTTP 400 으로 거부됐고,
      //    프로토콜에 따라 재시도하지 못했습니다."
      // 지시가 "POST /complete with ... result" 라고만 해서 워커가 셸에서 JSON 을
      // 조립했고, 리뷰 본문의 따옴표·백틱·$ 가 보간을 타며 본문이 깨졌다. 바로 다음
      // 줄의 "4xx 는 재시도하지 말라" 규칙까지 정확히 지켜 조용히 끝났다.
      // 제출 방법을 못박아 셸을 경유하지 않게 한다.
      //
      // 2026-10-17 프로덕션 — 그 뒤에도 4건이 curl 을 손으로 짜며 봉투(version·token·
      // agentRunId·idempotencyKey) 없이 결과만 보내 400 UNSUPPORTED_VERSION 으로
      // 거절됐다. 봉투는 데몬이 넘긴 클라이언트가 채우고, 워커는 결과 파일만 만든다.
      expect(spawnedEnvironment.APLUS_AGENT_TASK_CLIENT).toBe(AGENT_TASK_CLIENT_PATH)
      expect(spawnedEnvironment.APLUS_AGENT_TASK_NODE).toBe(process.execPath)
      expect(spawned.initialPrompt).toContain('"$APLUS_AGENT_TASK_NODE" "$APLUS_AGENT_TASK_CLIENT" complete <result-file>')
      expect(spawned.initialPrompt).not.toMatch(/curl/i)
      // 데몬 재시작 뒤에는 데몬 타이머가 없으므로 워커 heartbeat 가 lease 의 안전망이다.
      expect(spawned.initialPrompt).toMatch(/run heartbeat at least every 30 seconds/i)
      expect(spawned.initialPrompt).toMatch(/write the result json to a file.*never (build|assemble|echo).*shell/i)
      // 4xx 는 재시도로 풀리지 않지만 조용히 끝나서도 안 된다. 이번 사고에서 400 은
      // 워커 세션 안에서만 보였고 서버·데몬 로그에는 아무 흔적이 없었다.
      expect(spawned.initialPrompt).toMatch(/4xx.*status code and response body/i)
    // 2026-09-03 프로덕션 — 워커가 리뷰를 끝내고 /complete 에서 409 를 받자 규약대로
    // /fail 을 불러 task 를 failed 로 닫았다. pr_review 는 maxAttempts 1 이고 dedupe 가
    // cycle-1 이라 그 PR 은 다시 리뷰되지 않았다. 지시가 워커에게 자기 작업을 파괴하게
    // 시킨 것이다 — 결과가 유효하면 /fail 은 하지 말아야 한다.
    expect(spawned.initialPrompt).toMatch(/do not run fail (if|when) (the )?(work|result)/i)
    const failLine = spawned.initialPrompt.split('\n').find((line) => line.startsWith('Run fail'))
    expect(failLine).toMatch(/only when you could not produce a result/i)
      if (taskType === 'pr_review.v1') {
        // 2026-09-01 검증 — 리뷰 워커가 대상 SHA worktree 에서 돌기 시작하자 그 다음
        // 층이 드러났다: worktree 는 빈 체크아웃이라 node_modules 가 없고,
        // permissionMode 'read-only' 와 샌드박스가 함께 설치를 막아 vitest 를 실행하지
        // 못했다. 이제 강제는 샌드박스 한 곳에서만 한다 — 이중으로 걸면 어느 쪽이
        // 막았는지 알 수 없고, review_apply 도 permissionMode 없이 도는 것과 어긋난다.
        expect(spawned).not.toHaveProperty('permissionMode')
        expect(spawned.initialPrompt).toContain('[PR review quality contract]')
        expect(spawned.initialPrompt).toContain('correctness, regressions, contracts, security, tests, and resources')
        expect(spawned.initialPrompt).toContain('[CONFIRMED] or [PLAUSIBLE]')
        expect(spawned.initialPrompt).toContain('concrete input/state -> incorrect outcome')
        expect(spawned.initialPrompt.indexOf('[PR review quality contract]'))
          .toBeGreaterThan(spawned.initialPrompt.indexOf('Additional project instructions: Review safely'))
        // 설정 모양이 아니라 그 설정이 만들어 내는 쓰기 경로를 본다. 모양만 고정하면
        // sessionIsolation 해석이 바뀌어도 테스트가 눈치채지 못한다.
        const sandboxConfig = JSON.parse(spawnedEnvironment.HAPPY_PROJECT_SANDBOX_CONFIG!)
        expect(sandboxConfig).toMatchObject({ enabled: true, networkMode: 'allowed' })
        const runtimeConfig = buildSandboxRuntimeConfig(sandboxConfig, '/review/worktree')
        // 리뷰 worktree 가 쓰기 가능해야 의존성을 설치해 대상 SHA 테스트를 돌릴 수 있다.
        expect(runtimeConfig.filesystem.allowWrite).toContain('/review/worktree')
        // 완화한 것은 worktree 하나뿐이다 — 자격증명 읽기는 그대로 막혀 있어야 한다.
        expect(runtimeConfig.filesystem.denyRead).toEqual(
          expect.arrayContaining([expect.stringContaining('/.ssh'), expect.stringContaining('/.aws')]),
        )
      } else {
        expect(spawned).not.toHaveProperty('permissionMode')
        expect(spawnedEnvironment).not.toHaveProperty('HAPPY_PROJECT_SANDBOX_CONFIG')
      }
    },
  )

  it('tells the pr_review worker how to install dependencies before running the target checks', async () => {
    const { input, store, queryGithubPullRequests, dispatchAgentTask, spawnSession } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'AgentTask review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Review safely', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: true, authors: [], paths: [] },
        action: 'agent-task-review' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 'must-not-reach-reviewer', GH_REPO: 'acme/app' },
      pullRequests: [],
    })
    dispatchAgentTask.mockResolvedValue({
      ok: true,
      dispatch: {
        taskId: 'install-1', type: 'pr_review.v1' as const, agentRunId: 'automation:run-1',
        claimToken: 'claim-secret', completeToken: 'complete-secret',
        controlUrl: 'https://studio.test/api/agent-tasks',
        input: { headSha: 'a'.repeat(40) }, context: [],
      },
    })

    await runServerAutomationTick(input)
    const prompt = spawnSession.mock.calls[0]![0].initialPrompt

    // 2026-09-01 프로덕션 — worktree 를 받고도 테스트를 못 돌렸다:
    //   "ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL: Command vitest not found.
    //    Dependencies were not installed because PR review is read-only."
    // 워커는 지시를 정확히 따랐다. 설치가 허용된다는 사실을 알려주지 않으면
    // 쓰기 권한만 열어도 그대로 포기한다.
    expect(prompt).toMatch(/install .*dependencies/i)
    // 설치 스크립트는 PR 작성자가 쓴 임의 코드다. 실행 시점을 테스트 하나로 좁힌다.
    expect(prompt).toContain('--ignore-scripts')
    // 완화한 것은 "돌려보기" 까지다. 리뷰가 PR 을 고치기 시작하면 안 된다.
    expect(prompt).toMatch(/never commit, push/i)
    // 설치 실패를 조용히 넘기면 "검사를 안 했다" 가 "검사가 통과했다" 로 보인다.
    expect(prompt).toMatch(/install fails[^\n]*not_run/i)
  })

  it('records notify-only GitHub events without issuing an MCP grant or starting an LLM session', async () => {
    const {
      input, store, queryGithubPullRequests, notifyGithubTrigger, resolveMcpSpawnContext, spawnSession,
      prepareGithubWorktree,
    } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'PR notification', schedule: { kind: 'github' as const, minutes: 15 as const }, prompt: 'Opened {pr.number}',
      directory: '/repo', scriptCommand: null, suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'notify' as const,
        githubCredentialId: null,
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      pullRequests: [{
        number: 11, title: 'Docs', url: 'https://github.test/o/r/pull/11', author: { login: 'bob' },
        baseRefName: 'main', headRefName: 'docs', isDraft: false, state: 'OPEN', mergedAt: null,
        labels: [], changedFiles: 1, files: [{ path: 'README.md' }],
      }],
    })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'WOKE' },
    ])
    expect(notifyGithubTrigger).toHaveBeenCalledWith({
      title: 'PR notification',
      body: 'Opened 11',
      url: 'https://github.test/o/r/pull/11',
    })
    expect(resolveMcpSpawnContext).not.toHaveBeenCalled()
    expect(spawnSession).not.toHaveBeenCalled()
    expect(prepareGithubWorktree).not.toHaveBeenCalled()
  })

  it('polls first, then drains multiple queued GitHub events in the same daemon tick', async () => {
    const { input, store, transport, queryGithubPullRequests, notifyGithubTrigger, now } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'PR notification', schedule: { kind: 'github' as const, minutes: 15 as const }, prompt: 'Opened {pr.number}',
      directory: '/repo', scriptCommand: null, suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'notify' as const,
        githubCredentialId: null,
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      pullRequests: [11, 12, 13, 14, 15].map((number) => ({
        number, title: `PR ${number}`, url: `https://github.test/o/r/pull/${number}`,
        author: { login: 'bob' }, baseRefName: 'main', headRefName: `pr-${number}`,
        isDraft: false, state: 'OPEN', mergedAt: null, labels: [], changedFiles: 0, files: [],
      })),
    })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'WOKE' },
      { automationId: 'automation-1', outcome: 'WOKE' },
      { automationId: 'automation-1', outcome: 'WOKE' },
      { automationId: 'automation-1', outcome: 'WOKE' },
    ])

    expect(transport.report.mock.calls.map(([report]) => ({
      queueDepth: report.queueDepth,
      queuePosition: report.queuePosition,
      queueTotal: report.queueTotal,
      notificationOnly: report.notificationOnly,
    }))).toEqual([
      { queueDepth: 5, queuePosition: 0, queueTotal: 5, notificationOnly: false },
      { queueDepth: 4, queuePosition: 1, queueTotal: 5, notificationOnly: true },
      { queueDepth: 3, queuePosition: 2, queueTotal: 5, notificationOnly: true },
      { queueDepth: 2, queuePosition: 3, queueTotal: 5, notificationOnly: true },
      { queueDepth: 1, queuePosition: 4, queueTotal: 5, notificationOnly: true },
    ])
    expect(notifyGithubTrigger).toHaveBeenCalledTimes(4)
    expect(transport.report.mock.calls.map(([report]) => report.queueEstimatedAt)).toEqual([
      now + 60_000, now + 60_000, now + 60_000, now + 60_000, now + 60_000,
    ])
    expect(store.state().githubQueueProgress).toEqual([{
      automationId: 'automation-1', generation: 2, total: 5, completed: 4,
    }])
    expect(store.state().schedules[0]!.nextRunAt).toBe(now + 5)
  })

  it('returns an empty GitHub poll to its configured cadence', async () => {
    const { input, store, transport, now } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'PR notification', schedule: { kind: 'github' as const, minutes: 15 as const }, prompt: 'Opened',
      directory: '/repo', scriptCommand: null, suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'notify' as const,
        githubCredentialId: null,
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'SKIPPED_GATE' },
    ])

    expect(transport.report).toHaveBeenCalledWith(expect.objectContaining({ queueDepth: 0 }))
    expect(store.state().schedules[0]!.nextRunAt).toBe(now + 15 * 60_000)
  })

  it('keeps the original batch total when draining a pre-existing queue without progress metadata', async () => {
    const { input, store, transport, notifyGithubTrigger } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'PR notification', schedule: { kind: 'github' as const, minutes: 15 as const }, prompt: 'Opened',
      directory: '/repo', scriptCommand: null, suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'notify' as const,
        githubCredentialId: null,
      },
    }))
    const pr = (number: number) => ({
      number, title: `PR ${number}`, url: `https://github.test/o/r/pull/${number}`,
      author: { login: 'bob' }, baseRefName: 'main', headRefName: `pr-${number}`,
      isDraft: false, state: 'OPEN', mergedAt: null, labels: [], changedFiles: 0, files: [],
    })
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: {
          snapshot: [pr(11), pr(12)], highestPrNumber: 12, processed: [],
          pending: [
            { id: 'opened:11:head-11', event: 'opened', pr: pr(11) },
            { id: 'opened:12:head-12', event: 'opened', pr: pr(12) },
          ],
        },
      }],
    })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'WOKE' },
      { automationId: 'automation-1', outcome: 'WOKE' },
    ])

    expect(transport.report.mock.calls.map(([report]) => ({
      depth: report.queueDepth, position: report.queuePosition, total: report.queueTotal,
    }))).toEqual([
      { depth: 1, position: 1, total: 2 },
      { depth: 0, position: 2, total: 2 },
    ])
    expect(notifyGithubTrigger).toHaveBeenCalledTimes(2)
  })

  it.each(['empty', 'failed'] as const)('fills AgentTask slots four per tick, resumes a freed slot, and stops on %s dispatch', async (ending) => {
    const { input, store, transport, dispatchAgentTask, spawnSession } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'PR review', schedule: { kind: 'github' as const, minutes: 15 as const }, prompt: 'Review',
      directory: '/repo', scriptCommand: null, suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'agent-task-review' as const, githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    const running = new Set<string>()
    input.isSessionRunning = vi.fn((id) => running.has(id))
    spawnSession.mockImplementation(async () => {
      const sessionId = `review-${spawnSession.mock.calls.length}`
      running.add(sessionId)
      return { ok: true, sessionId }
    })
    dispatchAgentTask.mockResolvedValue({
      ok: true,
      dispatch: {
        taskId: 'review-task', type: 'pr_review.v1', agentRunId: 'automation:run-1',
        claimToken: 'claim-secret', completeToken: 'complete-secret',
        controlUrl: 'https://studio.test/api/agent-tasks', input: {}, context: [],
      },
    })

    for (const count of [4, 8, 12, 15]) {
      await runServerAutomationTick(input)
      expect(spawnSession).toHaveBeenCalledTimes(count)
      expect(running.size).toBe(count)
      expect(store.state().schedules[0]!.nextRunAt).toBeLessThanOrEqual(input.now + 60_000)
      input.now += 60_000
    }
    await runServerAutomationTick(input)
    expect(spawnSession).toHaveBeenCalledTimes(15)
    expect(dispatchAgentTask).toHaveBeenCalledTimes(15)
    expect(transport.claim).toHaveBeenCalledTimes(15)

    running.delete('review-1')
    input.now += 60_000
    await runServerAutomationTick(input)
    expect(spawnSession).toHaveBeenCalledTimes(16)
    expect(running.size).toBe(15)

    running.delete('review-2')
    dispatchAgentTask.mockResolvedValue(ending === 'empty'
      ? { ok: true, dispatch: null }
      : { ok: false, error: 'bridge unavailable' })
    input.now += 60_000
    await runServerAutomationTick(input)
    expect(dispatchAgentTask).toHaveBeenCalledTimes(17)
    expect(spawnSession).toHaveBeenCalledTimes(16)
    expect(store.state().schedules[0]!.nextRunAt).toBe(input.now + 15 * 60_000)
  })

  it('starts another queued review while below the GitHub worker concurrency limit', async () => {
    const { input, store, transport, queryGithubPullRequests, spawnSession } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'PR review', schedule: { kind: 'github' as const, minutes: 15 as const }, prompt: 'Review',
      directory: '/repo', scriptCommand: null, suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: null,
      },
    }))
    store.write({
      ...store.read(),
      githubActiveSessions: [{ automationId: 'automation-1', generation: 2, sessionIds: workerSessionIds('active-review', MAX_GITHUB_WORKER_SESSIONS - 1) }],
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: {
          snapshot: [], highestPrNumber: 12, processed: [],
          pending: [{
            id: 'opened:12:head-sha', event: 'opened',
            pr: {
              number: 12, title: 'PR 12', url: 'https://github.test/o/r/pull/12',
              author: { login: 'bob' }, baseRefName: 'main', headRefName: 'pr-12',
              isDraft: false, state: 'OPEN', mergedAt: null, labels: [], changedFiles: 0, files: [],
            },
          }],
        },
      }],
    })
    input.isSessionRunning = vi.fn(() => true)

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'WOKE' },
    ])

    expect(queryGithubPullRequests).toHaveBeenCalledTimes(1)
    expect(transport.claim).toHaveBeenCalledTimes(1)
    expect(transport.start).toHaveBeenCalledTimes(1)
    expect(transport.report).toHaveBeenCalledTimes(1)
    expect(spawnSession).toHaveBeenCalledTimes(1)
    expect(store.state().githubActiveSessions).toEqual([{
      automationId: 'automation-1', generation: 2,
      sessionIds: [...workerSessionIds('active-review', MAX_GITHUB_WORKER_SESSIONS - 1), 'session-1'],
    }])
  })

  it('keeps a queued review pending at the GitHub worker concurrency limit', async () => {
    const { input, store, transport, now } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'PR review', schedule: { kind: 'github' as const, minutes: 15 as const }, prompt: 'Review',
      directory: '/repo', scriptCommand: null, suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: null,
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: {
          snapshot: [], highestPrNumber: 12, processed: [],
          pending: [{
            id: 'opened:12:head-sha', event: 'opened',
            pr: {
              number: 12, title: 'PR 12', url: 'https://github.test/o/r/pull/12',
              author: { login: 'bob' }, baseRefName: 'main', headRefName: 'pr-12',
              isDraft: false, state: 'OPEN', mergedAt: null, labels: [], changedFiles: 0, files: [],
            },
          }],
        },
      }],
      githubActiveSessions: [{
        automationId: 'automation-1', generation: 2,
        sessionIds: workerSessionIds('review'),
      }],
    })
    input.isSessionRunning = vi.fn(() => true)

    await expect(runServerAutomationTick(input)).resolves.toEqual([])

    expect(transport.claim).not.toHaveBeenCalled()
    expect(store.state().schedules[0]!.nextRunAt).toBe(now + 1)
  })

  it('counts still-running workers from an older automation generation', async () => {
    const { input, store, transport, queryGithubPullRequests, spawnSession, now } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'PR review', schedule: { kind: 'github' as const, minutes: 15 as const }, prompt: 'Review',
      directory: '/repo', scriptCommand: null, suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: null,
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
      githubActiveSessions: [{
        automationId: 'automation-1', generation: 1,
        sessionIds: workerSessionIds('old-review'),
      }],
    })
    input.isSessionRunning = vi.fn(() => true)
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      pullRequests: [{
        number: 13, title: 'PR 13', url: 'https://github.test/o/r/pull/13',
        author: { login: 'bob' }, baseRefName: 'main', headRefName: 'pr-13',
        isDraft: false, state: 'OPEN', mergedAt: null, labels: [], changedFiles: 0, files: [],
      }],
    })

    await expect(runServerAutomationTick(input)).resolves.toEqual([])

    expect(transport.claim).toHaveBeenCalledTimes(1)
    expect(spawnSession).not.toHaveBeenCalled()
    expect(store.state().githubActiveSessions).toEqual([{
      automationId: 'automation-1', generation: 1,
      sessionIds: workerSessionIds('old-review'),
    }])
    expect(store.state().schedules[0]!.nextRunAt).toBe(now + 1)
  })

  it('fails closed when the selected GitHub credential cannot query the repository', async () => {
    const {
      input, store, transport, queryGithubPullRequests, resolveMcpSpawnContext, spawnSession, now,
    } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'PR review', schedule: { kind: 'github' as const, minutes: 15 as const }, prompt: 'Review',
      directory: '/repo', scriptCommand: null, suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: 'missing-credential',
      },
    }))
    store.write({
      ...store.read(),
      githubIssueProgressMarkers: [{
        automationId: 'automation-1', generation: 1, sessionId: 'ended-issue-session',
        issueNumber: 9, actor: 'automation-bot', repository: 'acme/app', reactionId: 300,
      }],
    })
    queryGithubPullRequests.mockResolvedValue({ ok: false, error: 'credential unavailable' })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'ERROR' },
    ])
    expect(queryGithubPullRequests).toHaveBeenCalledTimes(1)
    expect(resolveMcpSpawnContext).not.toHaveBeenCalled()
    expect(spawnSession).not.toHaveBeenCalled()
    expect(store.state().githubIssueProgressMarkers).toEqual([expect.objectContaining({
      sessionId: 'ended-issue-session', cleanupRetryAt: now + 15 * 60_000,
    })])

    await expect(runServerAutomationTick(input)).resolves.toEqual([])
    expect(transport.claim).toHaveBeenCalledTimes(1)
    expect(queryGithubPullRequests).toHaveBeenCalledTimes(1)
  })

  it('starts at most four GitHub-triggered sessions in one daemon tick', async () => {
    const {
      input, store, transport, queryGithubPullRequests, spawnSession, prepareGithubWorktree, now,
    } = setup()
    const automationIds = ['automation-1', 'automation-2', 'automation-3', 'automation-4', 'automation-5']
    store.write({
      schedules: automationIds.map((automationId) => ({
        automationId, generation: 2, nextRunAt: now, lastSessionId: null,
      })),
      githubTriggers: automationIds.map((automationId) => ({
        automationId, generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      })),
      pendingReports: [],
    })
    input.cache = { read: () => ({
      cursor: 1n, serverTime: now, syncedAt: now, pendingAcknowledgements: [],
      automations: automationIds.map((automationId) => ({ ...cacheRecord(), automationId })),
    }) }
    input.decryptPayload = vi.fn(() => ({
      name: 'PR review', schedule: { kind: 'github' as const, minutes: 15 as const }, prompt: 'Review',
      directory: '/repo', scriptCommand: null, suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: null,
      },
    }))
    transport.claim.mockImplementation(async ({ automationId }: { automationId: string }) => ({
      ok: true,
      value: { runId: `run-${automationId}`, claimToken: `claim-${automationId}` },
    }))
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      pullRequests: [{
        number: 10, title: 'Add search', url: 'https://github.test/o/r/pull/10', author: { login: 'alice' },
        baseRefName: 'main', headRefName: 'feature/search', isDraft: false, state: 'OPEN', mergedAt: null,
        labels: [], changedFiles: 1, files: [{ path: 'apps/web/page.tsx' }],
      }],
    })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'WOKE' },
      { automationId: 'automation-2', outcome: 'WOKE' },
      { automationId: 'automation-3', outcome: 'WOKE' },
      { automationId: 'automation-4', outcome: 'WOKE' },
    ])
    expect(transport.claim).toHaveBeenCalledTimes(9)
    expect(spawnSession).toHaveBeenCalledTimes(4)
    expect(prepareGithubWorktree).toHaveBeenCalledTimes(4)
    expect(spawnSession.mock.calls.map(([call]) => call.directory)).toEqual([
      '/isolated/run-automation-1',
      '/isolated/run-automation-2',
      '/isolated/run-automation-3',
      '/isolated/run-automation-4',
    ])
    expect(new Set(spawnSession.mock.calls.map(([call]) => call.directory)).size).toBe(4)
    expect(spawnSession.mock.calls.some(([call]) => call.directory === '/repo')).toBe(false)
    expect(queryGithubPullRequests).toHaveBeenCalledTimes(9)
    expect(store.state().schedules.find((item) => item.automationId === 'automation-5')?.nextRunAt).toBe(now + 1)
  })

  it('counts a newly timed-out worker against the concurrency limit in the same tick', async () => {
    const {
      input, store, transport, spawnSession, now,
    } = setup()
    // 살아있는 세션 상한-1 개 + 이번 틱에 타임아웃된 워커 1개 = 상한
    const liveSessions = workerSessionIds('review', MAX_GITHUB_WORKER_SESSIONS - 1)
    const automationIds = ['automation-1', 'automation-2', 'automation-3']
    const pendingEvent = {
      id: 'opened:10:head-sha', event: 'opened' as const,
      pr: {
        number: 10, title: 'Add search', url: 'https://github.test/o/r/pull/10',
        author: { login: 'alice' }, baseRefName: 'main', headRefName: 'feature/search',
        headRefOid: 'a'.repeat(40), isDraft: false, state: 'OPEN', mergedAt: null,
        labels: [], changedFiles: 0, files: [],
      },
    }
    store.write({
      schedules: automationIds.map((automationId) => ({
        automationId, generation: 2, nextRunAt: now, lastSessionId: null,
      })),
      githubTriggers: automationIds.map((automationId) => ({
        automationId, generation: 2,
        state: { snapshot: [], highestPrNumber: 10, processed: [], pending: [pendingEvent] },
      })),
      githubActiveSessions: [{
        automationId: 'older-automation', generation: 1,
        sessionIds: liveSessions,
      }],
      pendingReports: [],
    })
    input.cache = { read: () => ({
      cursor: 1n, serverTime: now, syncedAt: now, pendingAcknowledgements: [],
      automations: automationIds.map((automationId) => ({ ...cacheRecord(), automationId })),
    }) }
    input.decryptPayload = vi.fn(() => ({
      name: 'PR review', schedule: { kind: 'github' as const, minutes: 15 as const }, prompt: 'Review',
      directory: '/repo', scriptCommand: null, suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: null,
      },
    }))
    transport.claim.mockImplementation(async ({ automationId }: { automationId: string }) => ({
      ok: true,
      value: { runId: `run-${automationId}`, claimToken: `claim-${automationId}` },
    }))
    input.isSessionRunning = vi.fn((sessionId) => liveSessions.includes(sessionId))
    input.isDirectoryInUse = vi.fn((directory) => directory === '/isolated/run-automation-1')
    spawnSession.mockResolvedValue({ ok: false, error: 'Session webhook timeout for PID 101' })

    await runServerAutomationTick(input)

    expect(spawnSession).toHaveBeenCalledTimes(1)
    expect(transport.claim).toHaveBeenCalledTimes(1)
    expect(store.state().githubWorktrees).toEqual([expect.objectContaining({
      runId: 'run-automation-1', sessionId: null,
    })])
    expect(store.state().schedules.filter((schedule) => schedule.nextRunAt === now + 1)
      .map((schedule) => schedule.automationId)).toEqual(['automation-2', 'automation-3'])
  })

  it('keeps a GitHub event pending instead of spawning in the shared directory when worktree preparation fails', async () => {
    const {
      input, store, transport, queryGithubPullRequests, spawnSession, prepareGithubWorktree,
    } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'PR review', schedule: { kind: 'github' as const, minutes: 15 as const }, prompt: 'Review',
      directory: '/repo', scriptCommand: null, suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: null,
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      pullRequests: [{
        number: 10, title: 'Add search', url: 'https://github.test/o/r/pull/10', author: { login: 'alice' },
        baseRefName: 'main', headRefName: 'feature/search', isDraft: false, state: 'OPEN', mergedAt: null,
        labels: [], changedFiles: 1, files: [{ path: 'apps/web/page.tsx' }],
      }],
    })
    prepareGithubWorktree.mockResolvedValue({ ok: false, error: 'worktree checkout failed' } as never)

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'ERROR' },
    ])

    expect(prepareGithubWorktree).toHaveBeenCalledTimes(1)
    expect(spawnSession).not.toHaveBeenCalled()
    expect(transport.report).toHaveBeenLastCalledWith(expect.objectContaining({
      status: 'FAILED', outcome: 'ERROR', sessionId: null,
    }))
    expect(store.state().githubTriggers?.[0]?.state.pending).toHaveLength(1)
  })

  it('discards the isolated worktree and keeps the event pending when session spawn fails', async () => {
    const {
      input, store, queryGithubPullRequests, spawnSession, prepareGithubWorktree, discardGithubWorktree,
    } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'PR review', schedule: { kind: 'github' as const, minutes: 15 as const }, prompt: 'Review',
      directory: '/repo', scriptCommand: null, suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: null,
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      pullRequests: [{
        number: 10, title: 'Add search', url: 'https://github.test/o/r/pull/10', author: { login: 'alice' },
        baseRefName: 'main', headRefName: 'feature/search', headRefOid: 'a'.repeat(40),
        isDraft: false, state: 'OPEN', mergedAt: null,
        labels: [], changedFiles: 1, files: [{ path: 'apps/web/page.tsx' }],
      }],
    })
    spawnSession.mockResolvedValue({ ok: false, error: 'spawn failed' })

    await expect(runServerAutomationTick(input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'ERROR' },
    ])

    expect(prepareGithubWorktree).toHaveBeenCalledTimes(1)
    expect(discardGithubWorktree).toHaveBeenCalledWith({
      repositoryRoot: '/repo', worktreePath: '/isolated/run-1',
    })
    expect(store.state().githubTriggers?.[0]?.state.pending).toHaveLength(1)
  })

  it('keeps the isolated worktree when a timed-out spawn process still uses its directory', async () => {
    const {
      input, store, queryGithubPullRequests, spawnSession, discardGithubWorktree, now,
    } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'PR review', schedule: { kind: 'github' as const, minutes: 15 as const }, prompt: 'Review',
      directory: '/repo', scriptCommand: null, suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: null,
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      pullRequests: [{
        number: 10, title: 'Add search', url: 'https://github.test/o/r/pull/10', author: { login: 'alice' },
        baseRefName: 'main', headRefName: 'feature/search', headRefOid: 'a'.repeat(40),
        isDraft: false, state: 'OPEN', mergedAt: null, labels: [], changedFiles: 0, files: [],
      }],
    })
    spawnSession.mockResolvedValue({ ok: false, error: 'Session webhook timeout for PID 101' })
    input.isDirectoryInUse = vi.fn((directory) => directory === '/isolated/run-1')

    await runServerAutomationTick(input)

    expect(discardGithubWorktree).not.toHaveBeenCalled()
    expect(store.state().githubWorktrees).toEqual([expect.objectContaining({
      runId: 'run-1', sessionId: null, cleanupRetryAt: now + 60_000,
    })])
    expect(store.state().githubTriggers?.[0]?.state.pending).toHaveLength(1)
  })

  it('journals before preparation and atomically associates the spawned session with event consumption', async () => {
    const {
      input, store, queryGithubPullRequests, prepareGithubWorktree,
    } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'PR review', schedule: { kind: 'github' as const, minutes: 15 as const }, prompt: 'Review',
      directory: '/repo/apps/web', scriptCommand: null, suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: null,
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 0, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      pullRequests: [{
        number: 10, title: 'Add search', url: 'https://github.test/o/r/pull/10', author: { login: 'alice' },
        baseRefName: 'main', headRefName: 'feature/search', headRefOid: 'a'.repeat(40),
        isDraft: false, state: 'OPEN', mergedAt: null, labels: [], changedFiles: 0, files: [],
      }],
    })

    await runServerAutomationTick(input)

    expect(prepareGithubWorktree.mock.calls[0]?.[0].onPlanned).toEqual(expect.any(Function))
    expect(store.state().githubWorktrees).toEqual([{
      automationId: 'automation-1', generation: 2, runId: 'run-1',
      repositoryRoot: '/repo', worktreePath: '/isolated/run-1', directory: '/isolated/run-1',
      sessionId: 'session-1', createdAt: 1_000_000,
    }])
    expect(store.write.mock.calls.some(([state]) => (
      state.githubWorktrees?.some((entry) => entry.sessionId === 'session-1')
        && state.githubTriggers?.some((entry) => entry.state.pending.length > 0)
    ))).toBe(false)
  })

  it('removes a journaled worktree after restart when its session is no longer running', async () => {
    const { input, store, discardGithubWorktree } = setup()
    input.cache = { read: () => ({
      cursor: 0n, serverTime: 0, syncedAt: 0, pendingAcknowledgements: [], automations: [],
    }) }
    store.write({
      ...store.read(),
      githubWorktrees: [{
        automationId: 'automation-1', generation: 2, runId: 'run-old',
        repositoryRoot: '/repo', worktreePath: '/isolated/run-old', directory: '/isolated/run-old',
        sessionId: 'ended-session', createdAt: 1,
      }],
    })

    await runServerAutomationTick(input)

    expect(discardGithubWorktree).toHaveBeenCalledWith({
      repositoryRoot: '/repo', worktreePath: '/isolated/run-old',
    })
    expect(store.state().githubWorktrees).toEqual([])
  })

  it('preserves a dirty ended worktree in the journal for manual recovery', async () => {
    const { input, store, discardGithubWorktree, logDebug, now } = setup()
    input.cache = { read: () => ({
      cursor: 0n, serverTime: 0, syncedAt: 0, pendingAcknowledgements: [], automations: [],
    }) }
    store.write({
      ...store.read(),
      githubWorktrees: [{
        automationId: 'automation-1', generation: 2, runId: 'run-old',
        repositoryRoot: '/repo', worktreePath: '/isolated/run-old', directory: '/isolated/run-old',
        sessionId: 'ended-session', createdAt: 1,
      }],
    })
    discardGithubWorktree.mockResolvedValue({ ok: false, dirty: true, error: 'worktree is dirty' })

    await runServerAutomationTick(input)

    expect(store.state().githubWorktrees).toEqual([expect.objectContaining({
      worktreePath: '/isolated/run-old', cleanupRetryAt: now + 15 * 60_000,
    })])
    expect(logDebug).toHaveBeenCalledWith(expect.stringContaining('worktree is dirty'))
  })

  it('stays quiet about an unsupported glob while another prefix still fires', async () => {
    // 경고가 발화한 실행에도 붙으면 매 tick 노이즈가 되고, 진짜 멈춘 자동화가
    // 그 안에 묻힌다. 필터가 실제로 아무것도 못 고른 순간에만 말한다.
    const { input, store, logDebug, queryGithubPullRequests,
      queryGithubPullRequestFiles, spawnSession } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'PR review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Review {pr.number}', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'codex' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: {
          baseBranch: null, label: null, excludeDraft: true, authors: [],
          paths: ['projects/*/src', 'apps/web/*'],
        },
        action: 'start-session' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 9, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 't', GH_REPO: 'acme/app' },
      pullRequests: [{
        number: 10, title: 'Add search', url: 'https://github.test/o/r/pull/10',
        author: { login: 'alice' }, baseRefName: 'main', headRefName: 'feature/search',
        isDraft: false, state: 'OPEN', mergedAt: null, labels: [], changedFiles: 0, files: [],
      }],
    })
    queryGithubPullRequestFiles.mockResolvedValue({
      ok: true,
      files: [{ number: 10, changedFiles: 1, files: [{ path: 'apps/web/page.tsx' }] }],
    })

    await runServerAutomationTick(input)

    expect(spawnSession).toHaveBeenCalled()
    expect(logDebug).not.toHaveBeenCalledWith(expect.stringContaining('path filter matched nothing'))
  })

  it('warns when an unsupported path glob silently filters every candidate out', async () => {
    // 2026-08-31 프로덕션 — 경로 필터가 `projects/x/*` 로 저장돼 리터럴 비교에서
    // 전부 탈락했고, hsmoa_backend 리뷰 자동화 두 개가 한 건도 돌지 않았다.
    // 후행 glob 은 이제 매처가 받아주지만, 그 자리를 넘어서는 glob 은 여전히
    // 지원하지 않는다. 그때 아무 말 없이 0건이 되면 "필터가 제대로 걸렀다" 와
    // "필터가 고장났다" 를 사용자가 구분할 수 없다.
    const { input, store, logDebug, queryGithubPullRequests,
      queryGithubPullRequestFiles, spawnSession } = setup({
      claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } },
    })
    input.decryptPayload = vi.fn(() => ({
      name: 'PR review', schedule: { kind: 'github' as const, minutes: 15 as const },
      prompt: 'Review {pr.number}', directory: '/repo', scriptCommand: null,
      suppressSilent: false, agent: 'codex' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: {
          baseBranch: null, label: null, excludeDraft: true, authors: [],
          paths: ['projects/*/src'],
        },
        action: 'start-session' as const,
        githubCredentialId: 'credential-1',
      },
    }))
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: { snapshot: [], highestPrNumber: 9, processed: [], pending: [] },
      }],
    })
    queryGithubPullRequests.mockResolvedValue({
      ok: true,
      githubEnvironment: { GH_TOKEN: 't', GH_REPO: 'acme/app' },
      pullRequests: [{
        number: 10, title: 'Add search', url: 'https://github.test/o/r/pull/10',
        author: { login: 'alice' }, baseRefName: 'main', headRefName: 'feature/search',
        isDraft: false, state: 'OPEN', mergedAt: null, labels: [], changedFiles: 0, files: [],
      }],
    })
    queryGithubPullRequestFiles.mockResolvedValue({
      ok: true,
      files: [{ number: 10, changedFiles: 1, files: [{ path: 'projects/web/src/index.ts' }] }],
    })

    await runServerAutomationTick(input)

    expect(queryGithubPullRequestFiles).toHaveBeenCalled()
    expect(spawnSession).not.toHaveBeenCalled()
    expect(logDebug).toHaveBeenCalledWith(expect.stringContaining('projects/*/src'))
    expect(logDebug).toHaveBeenCalledWith(expect.stringContaining('path filter'))
  })

  it('counts each failed cleanup so a stuck worktree cannot be retried forever', async () => {
    const { input, store, discardGithubWorktree, now } = setup()
    input.cache = { read: () => ({
      cursor: 0n, serverTime: 0, syncedAt: 0, pendingAcknowledgements: [], automations: [],
    }) }
    store.write({
      ...store.read(),
      githubWorktrees: [{
        automationId: 'automation-1', generation: 2, runId: 'run-old',
        repositoryRoot: '/repo', worktreePath: '/isolated/run-old', directory: '/isolated/run-old',
        sessionId: 'ended-session', createdAt: 1, cleanupAttempts: 3,
      }],
    })
    discardGithubWorktree.mockResolvedValue({ ok: false, dirty: false, error: 'boom' })

    await runServerAutomationTick(input)

    expect(store.state().githubWorktrees).toEqual([expect.objectContaining({
      worktreePath: '/isolated/run-old', cleanupAttempts: 4, cleanupRetryAt: now + 60_000,
    })])
  })

  // 2026-09-05 프로덕션 — dirty 보류는 자동화를 worktree 게이트에 걸어 그 저장소의
  // 리뷰를 통째로 멈춘다. 그런데 로그는 15분마다 같은 debug 한 줄이라 큐가 멈춘
  // 사실이 어디에도 드러나지 않았다(aplus#3447 이 2시간 넘게 대기, 사용자가 물어봐서
  // 발견). 보류가 오래가면 결과를 말한다.
  async function runDirtyCleanup(cleanupAttempts: number) {
    const { input, store, discardGithubWorktree, logDebug } = setup()
    input.cache = { read: () => ({
      cursor: 0n, serverTime: 0, syncedAt: 0, pendingAcknowledgements: [], automations: [],
    }) }
    store.write({
      ...store.read(),
      githubWorktrees: [{
        automationId: 'automation-1', generation: 2, runId: 'run-old',
        repositoryRoot: '/repo', worktreePath: '/isolated/run-old', directory: '/isolated/run-old',
        sessionId: 'ended-session', createdAt: 1, cleanupAttempts,
      }],
    })
    discardGithubWorktree.mockResolvedValue({
      ok: false, dirty: true, error: 'GitHub automation worktree is dirty (notes.md)',
    })

    await runServerAutomationTick(input)
    return logDebug
  }

  // 2026-09-10 — 이 경고는 처음에 "GitHub queue is blocked" 라고 썼는데 틀린 말이었다.
  // 큐를 막는 것은 dirty 가 아니라 *프로세스가 붙어 있음*(isDirectoryInUse) 이다
  // (trackLivePendingGithubWorktrees). dirty 만으로는 디스크만 찬다. 09-05 사고에서
  // 큐를 막은 진짜 원인은 좀비 프로세스였고 dirty 는 누적 원인이었을 뿐인데 둘을
  // 합쳐 읽었다. 경고는 사실만 말한다: 지워지지 않고 남아 있다.
  it('says the dirty worktree is being kept once the hold has lasted', async () => {
    const logDebug = await runDirtyCleanup(DIRTY_WORKTREE_WARN_AFTER_ATTEMPTS - 1)

    const kept = logDebug.mock.calls.map(([line]) => String(line)).filter((line) => /is being kept/.test(line))
    expect(kept).toHaveLength(1)
    expect(kept[0]).toContain('automation-1')
    expect(kept[0]).toContain('notes.md')
    expect(kept[0]).not.toMatch(/queue is blocked/)
  })

  it('does not warn while the hold is still young', async () => {
    const logDebug = await runDirtyCleanup(0)

    expect(logDebug.mock.calls.map(([line]) => String(line)).filter((line) => /is being kept/.test(line)))
      .toHaveLength(0)
  })

  it('never gives up on a dirty worktree, however many attempts it has taken', async () => {
    // dirty 는 고장이 아니라 "사람이 회수할 작업물이 남아 있다" 는 의도된 보류다.
    // 예산으로 이것까지 지우면 자동화가 사람의 작업물을 조용히 버리게 된다.
    const { input, store, discardGithubWorktree, now } = setup()
    input.cache = { read: () => ({
      cursor: 0n, serverTime: 0, syncedAt: 0, pendingAcknowledgements: [], automations: [],
    }) }
    store.write({
      ...store.read(),
      githubWorktrees: [{
        automationId: 'automation-1', generation: 2, runId: 'run-old',
        repositoryRoot: '/repo', worktreePath: '/isolated/run-old', directory: '/isolated/run-old',
        sessionId: 'ended-session', createdAt: 1,
        cleanupAttempts: MAX_WORKTREE_CLEANUP_ATTEMPTS + 50,
      }],
    })
    discardGithubWorktree.mockResolvedValue({ ok: false, dirty: true, error: 'worktree is dirty' })

    await runServerAutomationTick(input)

    expect(store.state().githubWorktrees).toEqual([expect.objectContaining({
      worktreePath: '/isolated/run-old', cleanupRetryAt: now + 15 * 60_000,
    })])
  })

  // 2026-11-09 프로덕션 — "사람이 회수할 때까지" 지키던 dirty worktree 가 최장 59일, 63개
  // (38GB)까지 쌓였고 아무도 회수하지 않았다. 기한이 지나면 변경을 보관하고 지운다.
  it('archives and removes a dirty worktree kept past the retention window', async () => {
    const { input, store, discardGithubWorktree, logDebug, now } = setup()
    input.cache = { read: () => ({
      cursor: 0n, serverTime: 0, syncedAt: 0, pendingAcknowledgements: [], automations: [],
    }) }
    store.write({
      ...store.read(),
      githubWorktrees: [{
        automationId: 'automation-1', generation: 2, runId: 'run-old',
        repositoryRoot: '/repo', worktreePath: '/isolated/run-old', directory: '/isolated/run-old',
        sessionId: 'ended-session', createdAt: now - DIRTY_WORKTREE_RETENTION_MS, cleanupAttempts: 600,
      }],
    })
    discardGithubWorktree.mockImplementation(async (request) => (
      request.archive ? { ok: true } : { ok: false, dirty: true, error: 'worktree is dirty' }
    ))

    await runServerAutomationTick(input)

    expect(discardGithubWorktree).toHaveBeenCalledWith({
      repositoryRoot: '/repo', worktreePath: '/isolated/run-old', archive: true,
    })
    expect(store.state().githubWorktrees).toEqual([])
    expect(logDebug).toHaveBeenCalledWith(expect.stringContaining('archived'))
  })

  it('archives a worktree the attempt budget gave up on instead of abandoning it on disk', async () => {
    // 서브모듈 저장소가 깨져 `git status` 부터 실패하던 worktree 58개가 예산을 다 쓰고
    // journal 에서만 빠져 디스크에 남았다. 버리기 전에 서브모듈을 보지 않는 보관 정리를 한 번 해 본다.
    const { input, store, discardGithubWorktree, logDebug } = setup()
    input.cache = { read: () => ({
      cursor: 0n, serverTime: 0, syncedAt: 0, pendingAcknowledgements: [], automations: [],
    }) }
    store.write({
      ...store.read(),
      githubWorktrees: [{
        automationId: 'automation-1', generation: 2, runId: 'run-old',
        repositoryRoot: '/repo', worktreePath: '/isolated/run-old', directory: '/isolated/run-old',
        sessionId: 'ended-session', createdAt: 1,
        cleanupAttempts: MAX_WORKTREE_CLEANUP_ATTEMPTS - 1,
      }],
    })
    discardGithubWorktree.mockImplementation(async (request) => (
      request.archive ? { ok: true } : { ok: false, dirty: false, error: 'status failed' }
    ))

    await runServerAutomationTick(input)

    expect(discardGithubWorktree).toHaveBeenLastCalledWith({
      repositoryRoot: '/repo', worktreePath: '/isolated/run-old', archive: true,
    })
    expect(store.state().githubWorktrees).toEqual([])
    expect(logDebug).toHaveBeenCalledWith(expect.stringContaining('archived'))
    expect(logDebug).not.toHaveBeenCalledWith(expect.stringContaining('giving up'))
  })

  it('gives up loudly once the cleanup attempt budget is spent', async () => {
    // 2026-08-30 프로덕션 — 서브모듈 때문에 remove 가 거부되자 재시도 상한이 없어
    // 누적 1,192회 실패하며 worktree 11개가 2.3GB 를 물고 있었다. 실패는 debug 로그에만
    // 쌓였고 아무도 몰랐다. 예산을 다 쓰면 멈추고, 남은 경로를 사람이 볼 수 있게 알린다.
    const { input, store, discardGithubWorktree, logDebug } = setup()
    input.cache = { read: () => ({
      cursor: 0n, serverTime: 0, syncedAt: 0, pendingAcknowledgements: [], automations: [],
    }) }
    store.write({
      ...store.read(),
      githubWorktrees: [{
        automationId: 'automation-1', generation: 2, runId: 'run-old',
        repositoryRoot: '/repo', worktreePath: '/isolated/run-old', directory: '/isolated/run-old',
        sessionId: 'ended-session', createdAt: 1,
        cleanupAttempts: MAX_WORKTREE_CLEANUP_ATTEMPTS - 1,
      }],
    })
    discardGithubWorktree.mockResolvedValue({ ok: false, dirty: false, error: 'boom' })

    await runServerAutomationTick(input)

    // journal 에서 빠져야 다음 tick 이 다시 시도하지 않는다.
    expect(store.state().githubWorktrees).toEqual([])
    expect(logDebug).toHaveBeenCalledWith(expect.stringContaining('giving up'))
    expect(logDebug).toHaveBeenCalledWith(expect.stringContaining('/isolated/run-old'))

    discardGithubWorktree.mockClear()
    await runServerAutomationTick(input)
    expect(discardGithubWorktree).not.toHaveBeenCalled()
  })

  it('does not clean a journaled worktree while its session remains live after restart', async () => {
    const { input, store, discardGithubWorktree } = setup()
    input.cache = { read: () => ({
      cursor: 0n, serverTime: 0, syncedAt: 0, pendingAcknowledgements: [], automations: [],
    }) }
    input.isSessionRunning = vi.fn((sessionId) => sessionId === 'live-session')
    store.write({
      ...store.read(),
      githubWorktrees: [{
        automationId: 'automation-1', generation: 2, runId: 'run-old',
        repositoryRoot: '/repo', worktreePath: '/isolated/run-old', directory: '/isolated/run-old',
        sessionId: 'live-session', createdAt: 1,
      }],
    })

    await runServerAutomationTick(input)

    expect(discardGithubWorktree).not.toHaveBeenCalled()
    expect(store.state().githubWorktrees).toHaveLength(1)
  })

  it.each([null, 'ended-original-session'])('does not clean while a restarted session uses the directory (old session %s)', async (sessionId) => {
    const { input, store, discardGithubWorktree } = setup()
    input.cache = { read: () => ({
      cursor: 0n, serverTime: 0, syncedAt: 0, pendingAcknowledgements: [], automations: [],
    }) }
    input.isDirectoryInUse = vi.fn((directory) => directory === '/isolated/run-old/apps/web')
    store.write({
      ...store.read(),
      githubWorktrees: [{
        automationId: 'automation-1', generation: 2, runId: 'run-old',
        repositoryRoot: '/repo', worktreePath: '/isolated/run-old',
        directory: '/isolated/run-old/apps/web', sessionId, createdAt: 1,
      }],
    })

    await runServerAutomationTick(input)

    expect(discardGithubWorktree).not.toHaveBeenCalled()
    expect(store.state().githubWorktrees).toHaveLength(1)
  })

  it('does not retry a pending event while a timed-out worker still owns its journaled directory', async () => {
    const { input, store, transport, queryGithubPullRequests, spawnSession } = setup()
    input.decryptPayload = vi.fn(() => ({
      name: 'PR review', schedule: { kind: 'github' as const, minutes: 15 as const }, prompt: 'Review',
      directory: '/repo', scriptCommand: null, suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: null,
      },
    }))
    input.isDirectoryInUse = vi.fn((directory) => directory === '/isolated/run-old')
    store.write({
      ...store.read(),
      githubTriggers: [{
        automationId: 'automation-1', generation: 2,
        state: {
          snapshot: [], highestPrNumber: 10, processed: [],
          pending: [{
            id: '10:opened', event: 'opened',
            pr: {
              number: 10, title: 'Add search', url: 'https://github.test/o/r/pull/10',
              author: { login: 'alice' }, baseRefName: 'main', headRefName: 'feature/search',
              headRefOid: 'a'.repeat(40), isDraft: false, state: 'OPEN', mergedAt: null,
              labels: [], changedFiles: 0, files: [],
            },
          }],
        },
      }],
      githubWorktrees: [{
        automationId: 'automation-1', generation: 2, runId: 'run-old',
        repositoryRoot: '/repo', worktreePath: '/isolated/run-old', directory: '/isolated/run-old',
        sessionId: null, createdAt: 1,
      }],
    })

    await runServerAutomationTick(input)

    expect(transport.claim).not.toHaveBeenCalled()
    expect(queryGithubPullRequests).not.toHaveBeenCalled()
    expect(spawnSession).not.toHaveBeenCalled()
    expect(store.state().githubTriggers?.[0]?.state.pending).toHaveLength(1)
  })
})

// Windows 정식 빌드의 데몬은 세션만 Job 런처로 묶을 수 있다. 스크립트 조건과
// GitHub 트리거는 Job 밖에서 cmd·gh·git 을 띄우므로 실행 대신 사유를 남긴다.
describe('host commands disallowed (Windows standalone runtime)', () => {
  const claimed = { claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } } }

  it('still spawns a prompt-only scheduled session', async () => {
    const fixture = setup(claimed)
    fixture.input.hostCommandsAllowed = false

    await expect(runServerAutomationTick(fixture.input)).resolves.toEqual([
      { automationId: 'automation-1', outcome: 'WOKE' },
    ])
    expect(fixture.spawnSession).toHaveBeenCalledTimes(1)
  })

  it('reports a script-gated automation as unsupported without running the script', async () => {
    const fixture = setup(claimed)
    fixture.input.hostCommandsAllowed = false
    fixture.input.decryptPayload = vi.fn(() => ({
      name: 'name', schedule: { kind: 'interval' as const, minutes: 15 }, prompt: 'prompt',
      directory: '/repo', scriptCommand: 'check-if-needed', suppressSilent: false, agent: 'claude' as const,
    }))

    await runServerAutomationTick(fixture.input)

    expect(fixture.runScript).not.toHaveBeenCalled()
    expect(fixture.spawnSession).not.toHaveBeenCalled()
    expect(fixture.transport.report).toHaveBeenCalledWith(expect.objectContaining({
      status: 'FAILED', outcome: 'ERROR', sessionId: null, failureCode: 'HOST_COMMANDS_UNSUPPORTED',
    }))
  })

  // tick 단위 worktree 정리도 git 을 Job 밖에서 띄운다. 기록은 남겨 두고 정리만 건너뛴다.
  it.each([
    { hostCommandsAllowed: undefined, discards: true },
    { hostCommandsAllowed: false, discards: false },
  ])('discards a finished journaled worktree only when host commands are allowed ($hostCommandsAllowed)', async ({ hostCommandsAllowed, discards }) => {
    const fixture = setup()
    if (hostCommandsAllowed !== undefined) fixture.input.hostCommandsAllowed = hostCommandsAllowed
    const journaled = {
      automationId: 'automation-1', generation: 2, runId: 'run-done',
      repositoryRoot: '/repo', worktreePath: '/isolated/run-done', directory: '/isolated/run-done',
      sessionId: 'done-session', createdAt: fixture.now - 60_000,
    }
    fixture.store.write({ ...fixture.store.read(), githubWorktrees: [journaled] })

    await runServerAutomationTick(fixture.input)

    expect(fixture.discardGithubWorktree).toHaveBeenCalledTimes(discards ? 1 : 0)
    if (!discards) expect(fixture.store.state().githubWorktrees).toEqual([journaled])
  })

  // review #856 — worktrees put back for resumed Chats are removed on the same tick, under the same gate.
  it.each([
    { hostCommandsAllowed: undefined, sweeps: true },
    { hostCommandsAllowed: false, sweeps: false },
  ])('sweeps restored worktrees only when host commands are allowed ($hostCommandsAllowed)', async ({ hostCommandsAllowed, sweeps }) => {
    const fixture = setup()
    if (hostCommandsAllowed !== undefined) fixture.input.hostCommandsAllowed = hostCommandsAllowed
    const sweepRestoredWorktrees = vi.fn(async () => {})
    fixture.input.sweepRestoredWorktrees = sweepRestoredWorktrees

    await runServerAutomationTick(fixture.input)

    expect(sweepRestoredWorktrees).toHaveBeenCalledTimes(sweeps ? 1 : 0)
  })

  it('reports a GitHub trigger as unsupported without querying GitHub or preparing a worktree', async () => {
    const fixture = setup(claimed)
    fixture.input.hostCommandsAllowed = false
    fixture.input.decryptPayload = vi.fn(() => ({
      name: 'PR review', schedule: { kind: 'github' as const, minutes: 15 as const }, prompt: 'Review',
      directory: '/repo', scriptCommand: null, suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: null,
      },
    }))

    await runServerAutomationTick(fixture.input)

    expect(fixture.queryGithubPullRequests).not.toHaveBeenCalled()
    expect(fixture.prepareGithubWorktree).not.toHaveBeenCalled()
    expect(fixture.spawnSession).not.toHaveBeenCalled()
    expect(fixture.transport.report).toHaveBeenCalledWith(expect.objectContaining({
      status: 'FAILED', outcome: 'ERROR', sessionId: null, failureCode: 'HOST_COMMANDS_UNSUPPORTED',
    }))
  })
})


describe('isolated scheduled conversation admission', () => {
  function isolatedSetup() {
    const f = setup({ claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-1' } } })
    const cache = f.input.cache.read()
    f.input.cache.read = () => ({ ...cache, automations: [{ ...cache.automations[0], payloadVersion: 6 }] })
    const payload = f.input.decryptPayload(cacheRecord(), new Uint8Array(32))
    f.input.decryptPayload = () => ({ ...payload, conversation: { sessionId: 'manual' }, contextPolicy: { kind: 'isolated', reference: null } })
    f.input.resolveMcpSpawnContext = async () => ({ ok: true, value: { mcpCallerGrant: 'grant',
      mcpConfigProjectId: 'chat:c', bindingStatus: 'BOUND', connectorPolicy: 'optional', requiredConnectors: [] } })
    return f
  }

  it.each(['reference', 'input'])('holds a one-time isolated occurrence before claim when its %s is unavailable', async reason => {
    const f = isolatedSetup(), original = f.input.decryptPayload(cacheRecord(), new Uint8Array(32))
    const previousResult = { automationId: 'automation-1', status: 'NONE_ELIGIBLE' }
    f.input.decryptPayload = () => ({ ...original, ...(reason === 'input' ? { prompt: 'x'.repeat(65536) } : {}),
      contextPolicy: { kind: 'isolated', reference: reason === 'reference' ? { kind: 'previous-result', maxBytes: 16384 } : null },
      schedule: { kind: 'once-zoned', date: '1970-01-01', hour: 0, minute: 16, timeZone: 'UTC' } })
    const prepare = vi.fn(async () => { if (reason === 'reference') throw new Error('AUTOMATION_REFERENCE_HTTP_404'); return {} })
    Object.assign(f.input, { prepareIsolatedContext: prepare })
    const dispatch = vi.fn(async () => ({ state: 'started' as const, sessionId: 'automation-run:run-1' }))
    f.input.dispatchIsolatedContext = dispatch
    expect(await runServerAutomationTick(f.input)).toEqual([])
    expect(f.transport.claim).not.toHaveBeenCalled(); expect(dispatch).not.toHaveBeenCalled()
    expect(f.transport.report).not.toHaveBeenCalled()
    const due = f.store.state().schedules[0].nextRunAt
    expect(due).toBeLessThanOrEqual(f.now)
    f.input.decryptPayload = () => ({ ...original,
      contextPolicy: { kind: 'isolated', reference: { kind: 'previous-result', maxBytes: 16384 } },
      schedule: { kind: 'once-zoned', date: '1970-01-01', hour: 0, minute: 16, timeZone: 'UTC' } })
    prepare.mockImplementation(async () => ({ previousResult }))
    await runServerAutomationTick(f.input)
    expect(f.transport.claim).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ scheduledFor: due }))
    expect(dispatch).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ previousResult }))
  })

  it('preserves an overdue isolated once occurrence for reconfirmation after the server refuses its claim', async () => {
    const f = isolatedSetup(), original = f.input.decryptPayload(cacheRecord(), new Uint8Array(32))
    f.input.decryptPayload = () => ({ ...original, schedule: { kind: 'once-zoned', date: '1970-01-01', hour: 0, minute: 16, timeZone: 'UTC' } })
    f.input.now = f.now + 120_000
    f.transport.claim.mockResolvedValue({ ok: false, error: 'claim-denied' })
    f.input.dispatchIsolatedContext = vi.fn(async () => ({ state: 'started' as const, sessionId: 'automation-run:run-1' }))
    const due = f.store.read().schedules[0].nextRunAt
    await runServerAutomationTick(f.input)
    expect(f.store.read().schedules[0]).toMatchObject({ nextRunAt: due,
      contextAdmissionHold: { code: 'CLAIM_RECONFIRMATION_REQUIRED', revision: 2, scheduledFor: due } })
    expect(f.store.read().schedules[0].spentOnceAt).toBeUndefined()
    await runServerAutomationTick(f.input)
    expect(f.transport.claim).toHaveBeenCalledOnce()
    expect(f.transport.start).not.toHaveBeenCalled(); expect(f.input.dispatchIsolatedContext).not.toHaveBeenCalled()
  })

  it('dispatches an authorized immutable v6 run without touching manual delivery, resume or project links', async () => {
    const f = isolatedSetup()
    f.input.isSessionWaitingForUser = () => true
    const deliver = vi.fn(async () => ({ ok: true as const, sessionId: 'manual' })); f.input.deliverConversation = deliver
    const dispatch = vi.fn(async () => ({ state: 'started' as const, sessionId: 'automation-run:run-1' }))
    f.input.dispatchIsolatedContext = dispatch
    expect(await runServerAutomationTick(f.input)).toEqual([{ automationId: 'automation-1', outcome: 'WOKE' }])
    expect(dispatch).toHaveBeenCalledWith({ automationId: 'automation-1', generation: 2, revision: 2,
      runId: 'run-1', claimToken: 'claim-1', payload: f.input.decryptPayload(cacheRecord(), new Uint8Array(32)),
      environmentVariables: { PROJECT_SECRET: 'project-value', GROUP_ONLY: 'group-value' },
      mcpSpawnContext: expect.objectContaining({ mcpCallerGrant: 'grant', mcpConfigProjectId: 'chat:c' }) })
    expect(f.input.resolveProjectEnvironment).toHaveBeenCalledWith({ runId: 'run-1', claimToken: 'claim-1', conversationSessionId: 'manual',
      conversationDirectory: f.input.decryptPayload(cacheRecord(), new Uint8Array(32)).directory })
    expect(deliver).not.toHaveBeenCalled(); expect(f.spawnSession).not.toHaveBeenCalled(); expect(f.resumeSession).not.toHaveBeenCalled()
    expect(f.linkSession).not.toHaveBeenCalled()
    expect(f.transport.report).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'WOKE', sessionId: 'automation-run:run-1' }))
  })

  it.each(['waiting', 'needs-attention', 'wrong-session'] as const)('reports %s without falling back to the manual context', async state => {
    const f = isolatedSetup()
    f.input.dispatchIsolatedContext = async () => ({ state: state === 'wrong-session' ? 'started' : state,
      sessionId: state === 'wrong-session' ? 'manual' : 'automation-run:run-1', reason: 'workspace-busy' })
    await runServerAutomationTick(f.input)
    expect(f.transport.report).toHaveBeenCalledWith(expect.objectContaining({
      outcome: 'ERROR',
      failureCode: state === 'waiting' ? 'AUTOMATION_DEFERRED_OWNER_UNCONFIRMED' : state === 'needs-attention' ? 'AUTOMATION_START_UNCONFIRMED' : 'AUTOMATION_EXECUTION_IDENTITY_CONFLICT',
    }))
    expect(f.spawnSession).not.toHaveBeenCalled(); expect(f.resumeSession).not.toHaveBeenCalled()
  })

  it.each([false, true])('holds an unready isolated once occurrence while continuing legacy work (missed record=%s)', async missedRunRecord => {
    const f = isolatedSetup(), isolated = f.input.decryptPayload(cacheRecord(), new Uint8Array(32))
    const cache = f.input.cache.read(), legacy = { ...cache.automations[0], automationId: 'legacy', payloadVersion: 1 as const }
    f.input.cache.read = () => ({ ...cache, missedRunRecord, automations: [...cache.automations, legacy] })
    const recordMissed = vi.fn(async () => ({ ok: true })); Object.assign(f.transport, { recordMissed })
    const state = f.store.read()
    f.store.write({ ...state, schedules: [...state.schedules, { ...state.schedules[0], automationId: 'legacy' }] })
    f.input.decryptPayload = row => row.automationId === 'legacy' ? { ...isolated, conversation: undefined, contextPolicy: undefined }
      : { ...isolated, schedule: { kind: 'once-zoned', date: '1970-01-01', hour: 0, minute: 16, timeZone: 'UTC' } }
    const dispatch = vi.fn(async () => ({ state: 'started' as const, sessionId: 'automation-run:run-1' }))
    f.input.dispatchIsolatedContext = dispatch
    f.input.isolatedContextReady = false
    expect(await runServerAutomationTick(f.input)).toEqual([{ automationId: 'legacy', outcome: 'WOKE' }])
    expect(f.transport.claim.mock.calls.map(([row]) => row.automationId)).toEqual(['legacy'])
    expect(f.spawnSession).toHaveBeenCalledOnce(); expect(dispatch).not.toHaveBeenCalled()
    expect(recordMissed).not.toHaveBeenCalled()
    const held = f.store.state().schedules.find(row => row.automationId === 'automation-1')!
    expect(held.nextRunAt).toBeLessThanOrEqual(f.now)
    expect(f.transport.report).not.toHaveBeenCalledWith(expect.objectContaining({ automationId: 'automation-1' }))
    f.transport.claim.mockClear()
    f.input.isolatedContextReady = true
    expect(await runServerAutomationTick(f.input)).toEqual([{ automationId: 'automation-1', outcome: 'WOKE' }])
    expect(f.transport.claim.mock.calls.map(([row]) => row.automationId)).toEqual(['automation-1'])
    expect(dispatch).toHaveBeenCalledOnce()
    expect(f.transport.claim).toHaveBeenCalledWith(expect.objectContaining({ scheduledFor: held.nextRunAt }))
  })

  it.each(['unready', 'reference'])('keeps an overdue isolated occurrence due before missed-run recording while held for %s', async reason => {
    const f = isolatedSetup(), original = f.input.decryptPayload(cacheRecord(), new Uint8Array(32))
    const cache = f.input.cache.read(); f.input.cache.read = () => ({ ...cache, missedRunRecord: true })
    f.input.now = f.now + 120_000
    f.input.decryptPayload = () => ({ ...original, contextPolicy: { kind: 'isolated', reference: { kind: 'previous-result', maxBytes: 16384 } },
      schedule: { kind: 'once-zoned', date: '1970-01-01', hour: 0, minute: 16, timeZone: 'UTC' } })
    const recordMissed = vi.fn(async () => ({ ok: true })); Object.assign(f.transport, { recordMissed })
    f.input.isolatedContextReady = reason !== 'unready'
    f.input.prepareIsolatedContext = vi.fn(async () => { throw new Error('AUTOMATION_REFERENCE_UNAVAILABLE') })
    f.input.dispatchIsolatedContext = vi.fn(async () => ({ state: 'started' as const, sessionId: 'automation-run:run-1' }))
    const originalSchedule = f.store.read().schedules[0]
    await runServerAutomationTick(f.input); await runServerAutomationTick(f.input)
    expect(recordMissed).not.toHaveBeenCalled(); expect(f.transport.claim).not.toHaveBeenCalled()
    expect(f.transport.report).not.toHaveBeenCalled(); expect(f.input.dispatchIsolatedContext).not.toHaveBeenCalled()
    expect(f.store.read().schedules[0]).toMatchObject(originalSchedule)
  })

  it.each(['unready', 'reference', 'legacy'])('preserves the original held once for reconfirmation after %s recovers beyond the claim window', async reason => {
    const f = isolatedSetup(), original = f.input.decryptPayload(cacheRecord(), new Uint8Array(32)), cache = f.input.cache.read()
    f.input.cache.read = () => ({ ...cache, missedRunRecord: true, automations: cache.automations.map(row => ({ ...row,
      ...(reason === 'legacy' ? { payloadVersion: 1 as const } : {}) })) })
    f.input.decryptPayload = () => ({ ...original, conversation: reason === 'legacy' ? undefined : original.conversation,
      contextPolicy: reason === 'legacy' ? undefined : { kind: 'isolated', reference: { kind: 'previous-result', maxBytes: 16384 } },
      schedule: { kind: 'once-zoned', date: '1970-01-01', hour: 0, minute: 16, timeZone: 'UTC' } })
    const recordMissed = vi.fn(async () => ({ ok: true })); Object.assign(f.transport, { recordMissed })
    const prepare = vi.fn(async (): Promise<{ previousResult?: unknown }> => { throw new Error('AUTOMATION_REFERENCE_UNAVAILABLE') })
    f.input.prepareIsolatedContext = prepare; f.input.isolatedContextReady = reason !== 'unready'
    let blocked = true
    if (reason === 'legacy') f.input.reserveLegacyDispatch = async () => blocked
      ? { acquired: false, reason: 'workspace-busy', sessions: [] } : { acquired: true, finish: async () => {} }
    f.input.dispatchIsolatedContext = vi.fn(async () => ({ state: 'started' as const, sessionId: 'automation-run:run-1' }))
    await runServerAutomationTick(f.input)
    const due = f.store.read().schedules[0].nextRunAt
    blocked = false; f.input.isolatedContextReady = true; f.input.now = f.now + 120_000
    prepare.mockResolvedValue({ previousResult: { automationId: 'automation-1', status: 'NONE_ELIGIBLE' } })
    f.transport.claim.mockResolvedValue({ ok: false, error: 'claim-denied' })
    await runServerAutomationTick(f.input)
    expect(recordMissed).not.toHaveBeenCalled()
    expect(f.transport.claim).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ scheduledFor: due }))
    expect(f.store.read().schedules[0]).toMatchObject({ nextRunAt: due, contextAdmissionHold: {
      code: 'CLAIM_RECONFIRMATION_REQUIRED', revision: cache.automations[0].revision, scheduledFor: due } })
    expect(f.input.dispatchIsolatedContext).not.toHaveBeenCalled(); expect(f.spawnSession).not.toHaveBeenCalled()
  })

  it.each(['revision', 'due'])('does not let a stale admission %s suppress ordinary offline missed recording', async changed => {
    const f = isolatedSetup(), original = f.input.decryptPayload(cacheRecord(), new Uint8Array(32)), cache = f.input.cache.read()
    f.input.cache.read = () => ({ ...cache, missedRunRecord: true }); f.input.now = f.now + 120_000
    f.input.decryptPayload = () => ({ ...original, schedule: { kind: 'once-zoned', date: '1970-01-01', hour: 0, minute: 16, timeZone: 'UTC' } })
    const state = f.store.read(), due = state.schedules[0].nextRunAt
    f.store.write({ ...state, schedules: state.schedules.map(row => ({ ...row, contextAdmissionDeferred: {
      revision: cache.automations[0].revision + (changed === 'revision' ? 1 : 0), scheduledFor: due + (changed === 'due' ? 1 : 0) } })) })
    const recordMissed = vi.fn(async () => ({ ok: true })); Object.assign(f.transport, { recordMissed })
    await runServerAutomationTick(f.input)
    expect(recordMissed).toHaveBeenCalledOnce(); expect(f.transport.claim).not.toHaveBeenCalled()
    expect(f.store.read().schedules[0].contextAdmissionDeferred).toBeUndefined()
  })

  it('still records an offline isolated once that was never held by admission', async () => {
    const f = isolatedSetup(), original = f.input.decryptPayload(cacheRecord(), new Uint8Array(32)), cache = f.input.cache.read()
    f.input.cache.read = () => ({ ...cache, missedRunRecord: true }); f.input.now = f.now + 120_000
    f.input.decryptPayload = () => ({ ...original, schedule: { kind: 'once-zoned', date: '1970-01-01', hour: 0, minute: 16, timeZone: 'UTC' } })
    const recordMissed = vi.fn(async () => ({ ok: true })); Object.assign(f.transport, { recordMissed })
    await runServerAutomationTick(f.input)
    expect(recordMissed).toHaveBeenCalledOnce(); expect(f.transport.claim).not.toHaveBeenCalled()
    expect(f.store.read().schedules[0].nextRunAt).toBeGreaterThan(f.input.now!)
  })

  it('keeps a deferred one-time run active under its durable runtime owner instead of reporting completion or claiming another occurrence', async () => {
    const f = isolatedSetup(), original = f.input.decryptPayload(cacheRecord(), new Uint8Array(32))
    f.input.decryptPayload = () => ({ ...original, schedule: { kind: 'once-zoned', date: '1970-01-01', hour: 0, minute: 16, timeZone: 'UTC' } })
    const dispatch = vi.fn(async () => ({ state: 'waiting' as const, sessionId: 'automation-run:run-1', deferred: true as const }))
    f.input.dispatchIsolatedContext = dispatch
    expect(await runServerAutomationTick(f.input)).toEqual([{ automationId: 'automation-1', outcome: 'SKIPPED_GATE' }])
    expect(f.transport.start).toHaveBeenCalledOnce()
    expect(f.transport.report).not.toHaveBeenCalled()
    expect(f.store.read().pendingReports).toEqual([])
    expect(f.store.read().schedules[0].nextRunAt).toBe(NEVER_RUN_AT)
    await runServerAutomationTick(f.input)
    expect(f.transport.claim).toHaveBeenCalledOnce()
    expect(dispatch).toHaveBeenCalledOnce()
  })

  it('refuses revoked target access before invoking the isolated runtime', async () => {
    const f = isolatedSetup(), dispatch = vi.fn()
    f.input.dispatchIsolatedContext = dispatch
    f.input.resolveProjectEnvironment = async () => ({ ok: false, error: 'revoked' })
    await runServerAutomationTick(f.input)
    expect(dispatch).not.toHaveBeenCalled()
    expect(f.transport.report).toHaveBeenCalledWith(expect.objectContaining({ failureCode: 'CONVERSATION_TARGET_UNAVAILABLE' }))
  })

  it('refuses an isolated policy without an isolated launcher instead of delivering into the manual session', async () => {
    const f = setup({ claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-1' } } });
    const base = f.input.decryptPayload(cacheRecord(), new Uint8Array(32));
    f.input.decryptPayload = () => ({ ...base, conversation: { sessionId: 'manual' },
      contextPolicy: { kind: 'isolated', reference: null } });
    f.input.resolveMcpSpawnContext = async () => ({ ok: true, value: { mcpCallerGrant: 'grant',
      mcpConfigProjectId: 'chat:c', bindingStatus: 'BOUND', connectorPolicy: 'optional', requiredConnectors: [] } });
    const deliver = vi.fn(async () => ({ ok: true as const, sessionId: 'manual' }));
    f.input.deliverConversation = deliver;
    expect(await runServerAutomationTick(f.input)).toEqual([{ automationId: 'automation-1', outcome: 'ERROR' }]);
    expect(deliver).not.toHaveBeenCalled();
    expect(f.spawnSession).not.toHaveBeenCalled();
    expect(f.resumeSession).not.toHaveBeenCalled();
    expect(f.transport.report).toHaveBeenCalledWith(expect.objectContaining({ failureCode: 'ISOLATED_CONTEXT_UNSUPPORTED' }));
  });

  it('keeps isolated cancellation pending without touching a manual or legacy session', async () => {
    const f = setup();
    const base = f.input.decryptPayload(cacheRecord(), new Uint8Array(32));
    f.input.decryptPayload = () => ({ ...base, conversation: { sessionId: 'manual' },
      contextPolicy: { kind: 'isolated', reference: null } });
    const cache = f.input.cache.read();
    f.input.cache.read = () => ({ ...cache, automations: [], pendingCancellations: [cacheRecord()] });
    const state = f.store.read(); state.schedules[0].lastSessionId = 'previous-legacy-run'; f.store.write(state);
    const cancel = vi.fn(async () => true); f.input.cancelScheduledSession = cancel;
    const markCancelled = vi.fn(); f.input.cache.markCancelled = markCancelled;
    await runServerAutomationTick(f.input);
    expect(cancel).not.toHaveBeenCalled();
    expect(markCancelled).not.toHaveBeenCalled();
  });

  it.each([false, true])('routes isolated cancellation only through the original run-owned adapter (confirmed=%s)', async confirmed => {
    const f = setup(), record = { ...cacheRecord(), payloadVersion: 6 as const };
    const base = f.input.decryptPayload(cacheRecord(), new Uint8Array(32));
    f.input.decryptPayload = () => ({ ...base, conversation: { sessionId: 'manual' }, contextPolicy: { kind: 'isolated', reference: null } });
    const cache = f.input.cache.read();
    f.input.cache.read = () => ({ ...cache, automations: [], pendingCancellations: [record] });
    const cancel = vi.fn(async () => confirmed), manualCancel = vi.fn(async () => true), markCancelled = vi.fn();
    f.input.cancelScheduledSession = manualCancel; f.input.cache.markCancelled = markCancelled;
    const input = { ...f.input, cancelIsolatedContext: cancel };
    await runServerAutomationTick(input);
    expect(cancel).toHaveBeenCalledExactlyOnceWith({ automationId: record.automationId, revision: record.revision, generation: record.generation });
    expect(manualCancel).not.toHaveBeenCalled(); expect(f.spawnSession).not.toHaveBeenCalled(); expect(f.resumeSession).not.toHaveBeenCalled();
    expect(markCancelled.mock.calls).toEqual(confirmed ? [[[{ automationId: record.automationId, revision: record.revision }]]] : []);
  });
});

describe('ordinary scheduled conversation execution', () => {
  it('keeps deletion pending until the sealed ordinary target is stopped, without resuming it', async () => {
    const f = setup(); const cache = f.input.cache.read(); const record = cacheRecord();
    f.input.cache.read = () => ({ ...cache, automations: [], pendingCancellations: [record] });
    const markCancelled = vi.fn(); f.input.cache.markCancelled = markCancelled;
    const payload = f.input.decryptPayload(record, new Uint8Array(32));
    f.input.decryptPayload = () => ({ ...payload, conversation: { sessionId: 'ordinary' } });
    const cancel = vi.fn(async (_input: { sessionId: string; directory: string }) => false); f.input.cancelScheduledSession = cancel;
    await runServerAutomationTick(f.input); expect(markCancelled).not.toHaveBeenCalled();
    cancel.mockResolvedValue(true); await runServerAutomationTick(f.input);
    expect(cancel).toHaveBeenCalledWith({ sessionId: 'ordinary', directory: payload.directory });
    expect(markCancelled).toHaveBeenCalledWith([{ automationId: record.automationId, revision: record.revision }]);
    expect(f.spawnSession).not.toHaveBeenCalled(); expect(f.resumeSession).not.toHaveBeenCalled();
  });
  it('retains a legacy cancellation target through reconciliation and retries until shutdown is confirmed', async () => {
    const f = setup(); const record = cacheRecord();
    const cache = f.input.cache.read();
    let pending = [record];
    f.input.cache.read = () => ({ ...cache, automations: [], pendingCancellations: pending });
    const markCancelled = vi.fn(() => { pending = [] }); f.input.cache.markCancelled = markCancelled;
    const state = f.store.read(); state.schedules[0].lastSessionId = 'legacy-worker'; f.store.write(state);
    const cancel = vi.fn(async (_input: { sessionId: string; directory: string }) => false); f.input.cancelScheduledSession = cancel;
    await runServerAutomationTick(f.input);
    expect(markCancelled).not.toHaveBeenCalled();
    cancel.mockResolvedValue(true); await runServerAutomationTick(f.input);
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(cancel.mock.calls[1][0]).toMatchObject({ sessionId: 'legacy-worker' });
    expect(markCancelled).toHaveBeenCalledTimes(1);
    expect(f.store.read().schedules).toEqual([]);
  });
  it('does not acknowledge a legacy cancellation merely because its session target is unavailable', async () => {
    const f = setup(); const cache = f.input.cache.read();
    f.input.cache.read = () => ({ ...cache, automations: [], pendingCancellations: [cacheRecord()] });
    const markCancelled = vi.fn(); f.input.cache.markCancelled = markCancelled;
    await runServerAutomationTick(f.input);
    expect(markCancelled).not.toHaveBeenCalled();
  });
  it.each(['none', 'required'] as const)('rejects the %s connector policy instead of weakening it in an ordinary session', async connectorPolicy => {
    const f = setup({ claim: { ok: true, value: { runId: 'r', claimToken: 't' } } });
    f.input.resolveMcpSpawnContext = async () => ({ ok: true, value: { mcpCallerGrant: 'grant', mcpConfigProjectId: 'chat:c', bindingStatus: 'BOUND', connectorPolicy, requiredConnectors: [] } });
    const base = f.input.decryptPayload(cacheRecord(), new Uint8Array(32));
    f.input.decryptPayload = () => ({ ...base, conversation: { sessionId: 'ordinary' } });
    const deliver = vi.fn(); f.input.deliverConversation = deliver;
    expect(await runServerAutomationTick(f.input)).toEqual([{ automationId: 'automation-1', outcome: 'ERROR' }]);
    expect(deliver).not.toHaveBeenCalled(); expect(f.spawnSession).not.toHaveBeenCalled();
  });
  it('delivers consecutive due runs to the same ordinary session while its provider stays alive', async () => {
    const f = setup({ claim: { ok: true, value: { runId: 'r', claimToken: 't' } } });
    f.input.resolveMcpSpawnContext = async () => ({ ok: true, value: { mcpCallerGrant: 'grant', mcpConfigProjectId: 'chat:c', bindingStatus: 'BOUND', connectorPolicy: 'optional', requiredConnectors: [] } });
    const base = f.input.decryptPayload(cacheRecord(), new Uint8Array(32));
    f.input.decryptPayload = () => ({ ...base, conversation: { sessionId: 'ordinary' } });
    f.input.isSessionRunning = () => true;
    const deliver = vi.fn(async () => ({ ok: true as const, sessionId: 'ordinary' })); f.input.deliverConversation = deliver;
    for (let i = 0; i < 3; i++) { f.input.now = 1000000 + i * 15 * 60000; await runServerAutomationTick(f.input); }
    expect(deliver).toHaveBeenCalledTimes(3); expect(f.spawnSession).not.toHaveBeenCalled(); expect(f.resumeSession).not.toHaveBeenCalled();
    expect(f.input.resolveProjectEnvironment).toHaveBeenCalledWith({ runId: 'r', claimToken: 't', conversationSessionId: 'ordinary' });
  });
  it('hands the preflighted connector grant to the ordinary conversation so a stopped one resumes with connectors', async () => {
    const f = setup({ claim: { ok: true, value: { runId: 'r', claimToken: 't' } } });
    const context = { mcpCallerGrant: 'grant', mcpConfigProjectId: 'chat:c', bindingStatus: 'BOUND' as const, connectorPolicy: 'optional' as const, requiredConnectors: [] };
    f.input.resolveMcpSpawnContext = async () => ({ ok: true, value: context });
    const base = f.input.decryptPayload(cacheRecord(), new Uint8Array(32));
    f.input.decryptPayload = () => ({ ...base, conversation: { sessionId: 'ordinary' } });
    const deliver = vi.fn(async () => ({ ok: true as const, sessionId: 'ordinary' })); f.input.deliverConversation = deliver;
    await runServerAutomationTick(f.input);
    expect(deliver).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'ordinary', mcpSpawnContext: context }));
  });
  // Saycode specs/automation-result-channel-delivery R9: the turn is told the app sends its result only when it does.
  it('tells the conversation turn the app sends its result only when a result target is set', async () => {
    const run = async (delivery: unknown) => {
      const f = setup({ claim: { ok: true, value: { runId: 'r', claimToken: 't' } } });
      f.input.resolveMcpSpawnContext = async () => ({ ok: true, value: { mcpCallerGrant: 'grant', mcpConfigProjectId: 'chat:c', bindingStatus: 'BOUND', connectorPolicy: 'optional', requiredConnectors: [] } });
      const base = f.input.decryptPayload(cacheRecord(), new Uint8Array(32));
      f.input.decryptPayload = () => ({ ...base, conversation: { sessionId: 'ordinary' }, ...(delivery ? { delivery } : {}) } as never);
      const deliver = vi.fn(async () => ({ ok: true as const, sessionId: 'ordinary' })); f.input.deliverConversation = deliver;
      await runServerAutomationTick(f.input);
      return (deliver.mock.calls[0] as unknown[] | undefined)?.[0] as { resultTargetMachineId?: string } | undefined;
    };
    const target = { machineId: 'm', connectionId: 'c', grantKey: 'k' };
    expect((await run({ version: 1, result: target, failure: null }))?.resultTargetMachineId).toBe('m');
    expect((await run({ version: 1, result: null, failure: target }))?.resultTargetMachineId).toBeUndefined();
    expect((await run(null))?.resultTargetMachineId).toBeUndefined();
  });
  it('revalidates the Project directory on each timer and never delivers after access is revoked', async () => {
    const f = setup({ claim: { ok: true, value: { runId: 'r', claimToken: 't' } } });
    f.input.resolveMcpSpawnContext = async () => ({ ok: true, value: { mcpCallerGrant: 'grant', mcpConfigProjectId: 'project', bindingStatus: 'BOUND', connectorPolicy: 'optional', requiredConnectors: [] } });
    const base = f.input.decryptPayload(cacheRecord(), new Uint8Array(32));
    f.input.decryptPayload = () => ({ ...base, conversation: { sessionId: 'ordinary' } });
    const deliver = vi.fn(async () => ({ ok: true as const, sessionId: 'ordinary' })); f.input.deliverConversation = deliver;
    const authority = vi.fn(async () => ({ ok: true as const, environmentVariables: {} })); f.input.resolveProjectEnvironment = authority;
    await runServerAutomationTick(f.input);
    expect(authority).toHaveBeenCalledWith({ runId: 'r', claimToken: 't', conversationSessionId: 'ordinary', conversationDirectory: base.directory });
    expect(deliver).toHaveBeenCalledOnce();
    f.input.now += 15 * 60000;
    f.input.resolveProjectEnvironment = async () => ({ ok: false, error: 'access revoked' });
    await runServerAutomationTick(f.input);
    expect(deliver).toHaveBeenCalledOnce(); expect(f.spawnSession).not.toHaveBeenCalled(); expect(f.resumeSession).not.toHaveBeenCalled();
  });
  it('does not spawn a replacement when ordinary delivery fails', async () => {
    const f = setup({ claim: { ok: true, value: { runId: 'r', claimToken: 't' } } });
    f.input.resolveMcpSpawnContext = async () => ({ ok: true, value: { mcpCallerGrant: 'grant', mcpConfigProjectId: 'chat:c', bindingStatus: 'BOUND', connectorPolicy: 'optional', requiredConnectors: [] } });
    const base = f.input.decryptPayload(cacheRecord(), new Uint8Array(32)); f.input.decryptPayload = () => ({ ...base, conversation: { sessionId: 'ordinary' } });
    f.input.deliverConversation = async () => ({ ok: false, error: 'target unavailable' });
    expect(await runServerAutomationTick(f.input)).toEqual([{ automationId: 'automation-1', outcome: 'ERROR' }]); expect(f.spawnSession).not.toHaveBeenCalled();
  });
  // A Project that moved to another work PC leaves its conversations on the old one; the run says so instead of a bare error.
  it('reports the conversation as unavailable when it is not on this work PC', async () => {
    const f = setup({ claim: { ok: true, value: { runId: 'r', claimToken: 't' } } });
    f.input.resolveMcpSpawnContext = async () => ({ ok: true, value: { mcpCallerGrant: 'grant', mcpConfigProjectId: 'project', bindingStatus: 'BOUND', connectorPolicy: 'optional', requiredConnectors: [] } });
    const base = f.input.decryptPayload(cacheRecord(), new Uint8Array(32)); f.input.decryptPayload = () => ({ ...base, conversation: { sessionId: 'on-old-pc' } });
    f.input.deliverConversation = async () => ({ ok: false, error: 'conversation target unavailable' });
    await runServerAutomationTick(f.input);
    expect(f.transport.report).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'ERROR', failureCode: 'CONVERSATION_TARGET_UNAVAILABLE' }));
  });
});

// specs/automation-unreachable-retry — 프롬프트가 세션에 닿기 전 연결 실패는 같은 run 으로
// 서버 run lease(5분) 안에서 약 1·2·4분 뒤 다시 시도하고, 재시도가 남은 동안은 실패를 보고하지 않는다.
describe('unreachable pre-model retry', () => {
  const MINUTE = 60_000
  const LEASE = 5 * MINUTE
  const unreachableGrant = { ok: false as const, error: 'caller grant exchange failed', unreachable: 'ENOTFOUND' }
  const okGrant = { ok: true as const, value: {
    mcpCallerGrant: 'SIGNED-GRANT', mcpConfigProjectId: 'P-1', bindingStatus: 'BOUND' as const,
    connectorPolicy: 'required' as const, requiredConnectors: ['gmail'],
  } }
  const settle = () => new Promise((resolve) => setImmediate(resolve))

  /**
   * serverReachable: 데몬↔Saycode 서버 소켓은 살아 있어 heartbeat 가 lease 를 잇는다(Studio 만 VPN 뒤).
   * false 면 heartbeat 도 실패해 lease 가 start 시각 + 5분에 끝난다.
   */
  function retrySetup(intervalMinutes = 120, options: { serverReachable?: boolean } = {}) {
    const f = setup({ claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-1' } } })
    const base = f.input.decryptPayload(cacheRecord(), new Uint8Array(32))
    f.input.decryptPayload = () => ({ ...base, schedule: { kind: 'interval' as const, minutes: intervalMinutes } })
    f.transport.start.mockImplementation(async () => ({ ok: true, value: { runLeaseExpiresAt: f.input.now + LEASE } }))
    f.transport.heartbeat.mockImplementation(async () => (options.serverReachable === false
      ? { ok: false, error: 'run-not-running' }
      : { ok: true, value: { runLeaseExpiresAt: f.input.now + LEASE } }))
    const grantCalledAt: number[] = []
    const tickAt = async (offsetMs: number) => {
      f.input.now = f.now + offsetMs
      const outcomes = await runServerAutomationTick(f.input)
      await settle()
      return outcomes
    }
    f.resolveMcpSpawnContext.mockImplementation(async () => {
      grantCalledAt.push(f.input.now - f.now)
      return unreachableGrant
    })
    return { ...f, tickAt, grantCalledAt }
  }

  it('does not consume an existing retry while another workspace owner blocks dispatch', async () => {
    const f = retrySetup()
    await f.tickAt(0)
    const retry = f.store.state().unreachableRetries![0]
    const beforeCalls = f.resolveMcpSpawnContext.mock.calls.length
    const reserveLegacyDispatch = vi.fn(async () => ({ acquired: false as const, reason: 'workspace-busy' as const, sessions: ['isolated'] }))
    Object.assign(f.input, { reserveLegacyDispatch })
    await f.tickAt(MINUTE)
    expect(reserveLegacyDispatch).toHaveBeenCalledWith(['/repo'])
    expect(f.store.state().unreachableRetries).toEqual([expect.objectContaining({
      attempt: retry.attempt, retryAt: retry.retryAt, report: retry.report,
    })])
    expect(f.resolveMcpSpawnContext).toHaveBeenCalledTimes(beforeCalls)
    expect(f.transport.claim).toHaveBeenCalledOnce()
  })

  it('runs the same run once the VPN comes up a couple of minutes after the laptop wakes', async () => {
    const f = retrySetup()
    // 깨어난 직후 Studio 이름 풀이 실패 두 번, 2분째 VPN 이 붙는다.
    f.resolveMcpSpawnContext
      .mockResolvedValueOnce(unreachableGrant)
      .mockResolvedValueOnce(unreachableGrant)
      .mockResolvedValue(okGrant)

    await expect(f.tickAt(0)).resolves.toEqual([])
    expect(f.transport.report).not.toHaveBeenCalled()
    expect(f.store.state().unreachableRetries).toEqual([expect.objectContaining({
      automationId: 'automation-1', attempt: 1, retryAt: f.now + MINUTE, leaseExpiresAt: f.now + LEASE,
      report: expect.objectContaining({ runId: 'run-1', status: 'FAILED', failureCode: 'GRANT_EXCHANGE_FAILED' }),
    })])

    await f.tickAt(30_000)
    expect(f.transport.heartbeat).toHaveBeenCalledWith({ runId: 'run-1', claimToken: 'claim-1' })
    // 서버가 돌려준 새 만료 시각을 기억한다.
    expect(f.store.state().unreachableRetries).toEqual([expect.objectContaining({ leaseExpiresAt: f.now + 30_000 + LEASE })])

    await expect(f.tickAt(MINUTE)).resolves.toEqual([])
    expect(f.store.state().unreachableRetries).toEqual([expect.objectContaining({ attempt: 2, retryAt: f.now + 2 * MINUTE })])

    await expect(f.tickAt(2 * MINUTE)).resolves.toEqual([{ automationId: 'automation-1', outcome: 'WOKE' }])
    expect(f.transport.claim).toHaveBeenCalledTimes(1)
    expect(f.transport.start).toHaveBeenCalledTimes(1)
    expect(f.resolveMcpSpawnContext).toHaveBeenCalledTimes(3)
    expect(f.resolveMcpSpawnContext).toHaveBeenLastCalledWith({ runId: 'run-1', claimToken: 'claim-1' })
    expect(f.spawnSession).toHaveBeenCalledTimes(1)
    expect(f.transport.report).toHaveBeenCalledTimes(1)
    expect(f.transport.report).toHaveBeenCalledWith(expect.objectContaining({
      runId: 'run-1', status: 'COMPLETED', outcome: 'WOKE', sessionId: 'session-1',
    }))
    const state = f.store.state()
    expect(state.unreachableRetries).toEqual([])
    // 재시도 성공이 정규 주기를 재시도 시각 기준으로 밀지 않는다.
    expect(state.schedules[0]).toMatchObject({ nextRunAt: f.now + 120 * MINUTE, lastSessionId: 'session-1' })

    await f.tickAt(3 * MINUTE)
    expect(f.spawnSession).toHaveBeenCalledTimes(1)
    expect(f.transport.claim).toHaveBeenCalledTimes(1)
  })

  it('takes the third retry four minutes in while heartbeats keep the lease alive', async () => {
    const f = retrySetup()
    for (const offset of [0, 1, 2]) await f.tickAt(offset * MINUTE)
    expect(f.store.state().unreachableRetries).toEqual([expect.objectContaining({ attempt: 3, retryAt: f.now + 4 * MINUTE })])
  })

  it('finishes every retry inside the lease when the server cannot be reached either', async () => {
    const f = retrySetup(120, { serverReachable: false })

    for (const offset of [0, 1, 2]) {
      await expect(f.tickAt(offset * MINUTE)).resolves.toEqual([])
      expect(f.transport.report).not.toHaveBeenCalled()
    }
    // heartbeat 가 lease 를 잇지 못하면 마지막 재시도를 lease 만료 1분 30초 전으로 당긴다.
    const lastRetryAt = LEASE - 90_000
    expect(f.store.state().unreachableRetries).toEqual([expect.objectContaining({ attempt: 3, retryAt: f.now + lastRetryAt })])

    await expect(f.tickAt(lastRetryAt)).resolves.toEqual([{ automationId: 'automation-1', outcome: 'ERROR' }])
    expect(f.grantCalledAt).toEqual([0, MINUTE, 2 * MINUTE, lastRetryAt])
    expect(Math.max(...f.grantCalledAt)).toBeLessThan(LEASE)
    expect(f.transport.claim).toHaveBeenCalledTimes(1)
    expect(f.transport.report).toHaveBeenCalledTimes(1)
    expect(f.transport.report).toHaveBeenCalledWith(expect.objectContaining({
      runId: 'run-1', status: 'FAILED', outcome: 'ERROR', failureCode: 'GRANT_EXCHANGE_FAILED_AFTER_3_RETRIES',
    }))
    expect(f.store.state().unreachableRetries).toEqual([])
    expect(f.logDebug).toHaveBeenCalledWith(expect.stringContaining('unreachable after 3 automatic retries'))
  })

  it('keeps a due retry alive while the previous session of the automation is still running', async () => {
    const f = retrySetup()
    f.resolveMcpSpawnContext.mockResolvedValueOnce(unreachableGrant).mockResolvedValue(okGrant)
    await f.tickAt(0)
    const state = f.store.read()
    f.store.write({ ...state, schedules: [{ ...state.schedules[0]!, lastSessionId: 'previous-session' }] })
    let previousRunning = true
    f.input.isSessionRunning = vi.fn(() => previousRunning)

    await f.tickAt(MINUTE)
    expect(f.spawnSession).not.toHaveBeenCalled()
    expect(f.transport.heartbeat).toHaveBeenLastCalledWith({ runId: 'run-1', claimToken: 'claim-1' })
    expect(f.store.state().unreachableRetries).toEqual([expect.objectContaining({ attempt: 1 })])
    expect(f.store.state().schedules[0]!.nextRunAt).toBe(f.now + 120 * MINUTE)

    previousRunning = false
    await f.tickAt(2 * MINUTE)
    expect(f.spawnSession).toHaveBeenCalledTimes(1)
    expect(f.transport.report).toHaveBeenCalledTimes(1)
    expect(f.transport.report).toHaveBeenCalledWith(expect.objectContaining({ runId: 'run-1', outcome: 'WOKE' }))
  })

  it('leaves the retry to the regular run when that run comes first', async () => {
    const f = retrySetup(2)

    await f.tickAt(0)
    expect(f.transport.report).not.toHaveBeenCalled()
    // 1분 재시도도 실패하면 다음 재시도(+2분)가 정규 실행(+2분)과 겹치므로 지금 기록한다.
    await expect(f.tickAt(MINUTE)).resolves.toEqual([{ automationId: 'automation-1', outcome: 'ERROR' }])
    expect(f.transport.report).toHaveBeenCalledTimes(1)
    expect(f.transport.report).toHaveBeenCalledWith(expect.objectContaining({ failureCode: 'GRANT_EXCHANGE_FAILED_AFTER_1_RETRIES' }))
    expect(f.store.state().unreachableRetries).toEqual([])

    const short = retrySetup(1)
    await expect(short.tickAt(0)).resolves.toEqual([{ automationId: 'automation-1', outcome: 'ERROR' }])
    expect(short.transport.report).toHaveBeenCalledWith(expect.objectContaining({ failureCode: 'GRANT_EXCHANGE_FAILED' }))
    expect(short.store.state().unreachableRetries ?? []).toEqual([])
  })

  it.each([
    ['a grant refusal that is not a connectivity failure', (f: ReturnType<typeof retrySetup>) => {
      f.resolveMcpSpawnContext.mockResolvedValue({ ok: false, error: 'caller grant exchange returned 400' })
    }],
    ['a spawn failure, after which the prompt may already be in flight', (f: ReturnType<typeof retrySetup>) => {
      f.resolveMcpSpawnContext.mockResolvedValue(okGrant)
      f.spawnSession.mockResolvedValue({ ok: false, error: 'connect ECONNREFUSED' })
    }],
    ['a script automation, whose script already ran', (f: ReturnType<typeof retrySetup>) => {
      const base = f.input.decryptPayload(cacheRecord(), new Uint8Array(32))
      f.input.decryptPayload = () => ({ ...base, scriptCommand: 'check.sh' })
      f.runScript.mockResolvedValue({ ok: true, stdout: '{"wakeAgent":true}' })
    }],
    ['a server that sent no lease deadline', (f: ReturnType<typeof retrySetup>) => {
      f.transport.start.mockResolvedValue({ ok: true })
    }],
  ])('reports immediately for %s', async (_label, arrange) => {
    const f = retrySetup()
    arrange(f)

    await expect(f.tickAt(0)).resolves.toEqual([{ automationId: 'automation-1', outcome: 'ERROR' }])
    expect(f.transport.report).toHaveBeenCalledWith(expect.objectContaining({ status: 'FAILED', outcome: 'ERROR' }))
    expect(f.store.state().unreachableRetries ?? []).toEqual([])
  })

  it('retries a scheduled conversation whose target could not be confirmed for lack of a network', async () => {
    const f = retrySetup()
    f.resolveMcpSpawnContext.mockResolvedValue({ ok: true, value: { mcpCallerGrant: 'grant', mcpConfigProjectId: 'chat:c', bindingStatus: 'BOUND', connectorPolicy: 'optional', requiredConnectors: [] } })
    const base = f.input.decryptPayload(cacheRecord(), new Uint8Array(32))
    f.input.decryptPayload = () => ({ ...base, conversation: { sessionId: 'ordinary' } })
    const deliver = vi.fn(async () => ({ ok: true as const, sessionId: 'ordinary' })); f.input.deliverConversation = deliver
    f.input.resolveProjectEnvironment = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: 'project environment request failed', unreachable: 'ECONNREFUSED' })
      .mockResolvedValue({ ok: true, environmentVariables: {} })

    await f.tickAt(0)
    expect(deliver).not.toHaveBeenCalled()
    expect(f.transport.report).not.toHaveBeenCalled()

    await f.tickAt(MINUTE)
    expect(deliver).toHaveBeenCalledTimes(1)
    expect(f.transport.report).toHaveBeenCalledTimes(1)
    expect(f.transport.report).toHaveBeenCalledWith(expect.objectContaining({ runId: 'run-1', outcome: 'WOKE' }))
  })

  it('discards a retry the previous daemon process held and records its failure with the retries it ran', async () => {
    const f = retrySetup()
    const state = f.store.read()
    f.store.write({
      ...state,
      schedules: [{ ...state.schedules[0]!, nextRunAt: f.now + 60 * MINUTE }],
      unreachableRetries: [{
        ownerId: 'previous-daemon', automationId: 'automation-1', generation: 2, attempt: 2, retryAt: f.now,
        leaseExpiresAt: f.now + LEASE,
        report: {
          runId: 'run-0', claimToken: 'claim-0', reportId: 'report-0', status: 'FAILED', outcome: 'ERROR',
          sessionId: null, detailCiphertext: null, failureCode: 'GRANT_EXCHANGE_FAILED',
        },
      }],
    })

    await f.tickAt(0)
    expect(f.spawnSession).not.toHaveBeenCalled()
    expect(f.resolveMcpSpawnContext).not.toHaveBeenCalled()
    expect(f.transport.report).toHaveBeenCalledTimes(1)
    expect(f.transport.report).toHaveBeenCalledWith(expect.objectContaining({
      runId: 'run-0', reportId: 'report-0', status: 'FAILED', failureCode: 'GRANT_EXCHANGE_FAILED_AFTER_1_RETRIES',
    }))
    expect(f.store.state()).toMatchObject({ unreachableRetries: [], pendingReports: [] })
    expect(f.logDebug).toHaveBeenCalledWith(expect.stringContaining('because the daemon restarted'))
  })

  it('records the held failure instead of retrying once the user pauses the automation', async () => {
    const f = retrySetup()
    await f.tickAt(0)
    const cache = f.input.cache.read()
    f.input.cache.read = () => ({ ...cache, automations: [{ ...cacheRecord(), paused: true }] })

    await f.tickAt(MINUTE)
    expect(f.resolveMcpSpawnContext).toHaveBeenCalledTimes(1)
    expect(f.transport.report).toHaveBeenCalledTimes(1)
    expect(f.transport.report).toHaveBeenCalledWith(expect.objectContaining({ runId: 'run-1', status: 'FAILED' }))
    expect(f.logDebug).toHaveBeenCalledWith(expect.stringContaining('because the automation was paused'))
  })

  it('records the held failure once the run lease has run out', async () => {
    const f = retrySetup(120, { serverReachable: false })
    await f.tickAt(0)
    // 틱이 오래 멈춰(잠자기 등) 재시도 시각을 놓치고 lease 도 지났다 — 서버가 거절할 재시도는 하지 않는다.
    await f.tickAt(LEASE)
    expect(f.resolveMcpSpawnContext).toHaveBeenCalledTimes(1)
    expect(f.transport.report).toHaveBeenCalledWith(expect.objectContaining({ runId: 'run-1', failureCode: 'GRANT_EXCHANGE_FAILED' }))
    expect(f.store.state().unreachableRetries).toEqual([])
    expect(f.logDebug).toHaveBeenCalledWith(expect.stringContaining('because the run lease ran out'))
  })

  it('drops a held failure the server refuses because the run was already cancelled', async () => {
    const f = retrySetup()
    await f.tickAt(0)
    // 대화 보관·삭제로 서버가 run 을 CANCELLED 로 바꾸고 자동화도 목록에서 빠졌다.
    const cache = f.input.cache.read()
    f.input.cache.read = () => ({ ...cache, automations: [] })
    f.transport.report.mockResolvedValueOnce({ ok: false, error: 'run-not-running' })

    await f.tickAt(30_000)
    expect(f.transport.report).toHaveBeenCalledTimes(1)
    expect(f.store.state()).toMatchObject({ unreachableRetries: [], pendingReports: [] })
    expect(f.logDebug).toHaveBeenCalledWith(expect.stringContaining('run-not-running'))
  })

  it('keeps the regular run due until the server has taken the held failure', async () => {
    const f = retrySetup()
    await f.tickAt(0)
    // 정규 시각이 보류 중에 다가왔다(예: 일정 재계산).
    const state = f.store.read()
    f.store.write({ ...state, schedules: [{ ...state.schedules[0]!, nextRunAt: f.now + 30_000 }] })
    f.transport.report.mockResolvedValueOnce({ ok: false, error: 'invalid-input' })

    await expect(f.tickAt(30_000)).resolves.toEqual([])
    // 보류 run 이 서버에서 아직 RUNNING 이므로 claim 하면 active-run 으로 회차를 넘겨 버린다.
    expect(f.transport.claim).toHaveBeenCalledTimes(1)
    expect(f.store.state().schedules[0]!.nextRunAt).toBe(f.now + 30_000)
    expect(f.store.state().unreachableRetries).toEqual([expect.objectContaining({ releasing: true })])

    f.transport.claim.mockResolvedValue({ ok: true, value: { runId: 'run-2', claimToken: 'claim-2' } })
    f.resolveMcpSpawnContext.mockResolvedValue(okGrant)
    await expect(f.tickAt(60_000)).resolves.toEqual([{ automationId: 'automation-1', outcome: 'WOKE' }])
    expect(f.transport.report.mock.calls.map(([report]) => [report.runId, report.status])).toEqual([
      ['run-1', 'FAILED'], ['run-1', 'FAILED'], ['run-2', 'COMPLETED'],
    ])
    expect(f.transport.claim).toHaveBeenLastCalledWith(expect.objectContaining({ scheduledFor: f.now + 30_000 }))
    expect(f.store.state().unreachableRetries).toEqual([])
  })

  it('gives a run-now request a fresh run without running the held one again', async () => {
    const f = retrySetup()
    f.resolveMcpSpawnContext.mockResolvedValueOnce(unreachableGrant).mockResolvedValue(okGrant)
    await f.tickAt(0)
    const cache = f.input.cache.read()
    f.input.cache.read = () => ({
      ...cache,
      automations: [{ ...cacheRecord(), revision: 3, runRequestedAt: f.now + 30_000 }],
    })
    f.transport.claim.mockResolvedValue({ ok: true, value: { runId: 'run-2', claimToken: 'claim-2' } })

    await f.tickAt(30_000)
    // 보류한 실패가 먼저 기록되어 서버의 active run 이 비워진 뒤 새 run 을 claim 한다.
    expect(f.transport.report.mock.calls.map(([report]) => [report.runId, report.status])).toEqual([
      ['run-1', 'FAILED'], ['run-2', 'COMPLETED'],
    ])
    expect(f.transport.report.mock.invocationCallOrder[0]).toBeLessThan(f.transport.claim.mock.invocationCallOrder[1]!)
    expect(f.spawnSession).toHaveBeenCalledTimes(1)

    await f.tickAt(MINUTE)
    expect(f.spawnSession).toHaveBeenCalledTimes(1)
    expect(f.transport.claim).toHaveBeenCalledTimes(2)
  })

  // specs/_archive/automation-result-delivery R7 — 보류 중인 실패는 알리지 않고, 최종 실패가 확정될 때만 한 번 알린다.
  function withDelivery(f: ReturnType<typeof retrySetup>) {
    const delivery = { runFailed: vi.fn(async () => 'sent' as const), runStarted: vi.fn() }
    f.input.delivery = delivery
    return delivery
  }

  it('tells delivery about a failure only once it is final, after the retries ran', async () => {
    const f = retrySetup(120, { serverReachable: false })
    const delivery = withDelivery(f)
    for (const offset of [0, 1, 2]) await f.tickAt(offset * MINUTE)
    expect(delivery.runFailed).not.toHaveBeenCalled()

    await f.tickAt(LEASE - 90_000)
    expect(delivery.runFailed).toHaveBeenCalledTimes(1)
    expect(delivery.runFailed).toHaveBeenCalledWith(expect.objectContaining({
      automationId: 'automation-1', runId: 'run-1', failureCode: 'GRANT_EXCHANGE_FAILED_AFTER_3_RETRIES',
      payload: expect.objectContaining({ name: 'name' }),
    }))
    expect(delivery.runStarted).not.toHaveBeenCalled()
  })

  it('tells delivery about a held failure when it is settled instead of retried', async () => {
    const f = retrySetup()
    const delivery = withDelivery(f)
    await f.tickAt(0)
    const cache = f.input.cache.read()
    f.input.cache.read = () => ({ ...cache, automations: [{ ...cacheRecord(), paused: true }] })

    await f.tickAt(MINUTE)
    await f.tickAt(2 * MINUTE)
    expect(delivery.runFailed).toHaveBeenCalledTimes(1)
    expect(delivery.runFailed).toHaveBeenCalledWith(expect.objectContaining({ automationId: 'automation-1', runId: 'run-1', failureCode: 'GRANT_EXCHANGE_FAILED' }))
  })

  it('tells delivery a conversation run started and waits for its turn', async () => {
    const f = retrySetup()
    const delivery = withDelivery(f)
    f.resolveMcpSpawnContext.mockResolvedValue({ ok: true, value: { mcpCallerGrant: 'grant', mcpConfigProjectId: 'chat:c', bindingStatus: 'BOUND', connectorPolicy: 'optional', requiredConnectors: [] } })
    const base = f.input.decryptPayload(cacheRecord(), new Uint8Array(32))
    f.input.decryptPayload = () => ({ ...base, conversation: { sessionId: 'ordinary' } })
    f.input.deliverConversation = vi.fn(async () => ({ ok: true as const, sessionId: 'ordinary' }))

    await f.tickAt(0)
    expect(delivery.runStarted).toHaveBeenCalledWith(expect.objectContaining({
      automationId: 'automation-1', runId: 'run-1', sessionId: 'ordinary', awaitsTurn: true,
    }))
    expect(delivery.runFailed).not.toHaveBeenCalled()
  })

  // Saycode specs/automation-result-delivery-shared-pc R2 — the principal Studio judged for the run goes to delivery.
  it('hands delivery the run principal Studio judged for a started run', async () => {
    const f = retrySetup()
    const delivery = withDelivery(f)
    f.resolveMcpSpawnContext.mockResolvedValue({ ok: true, value: { mcpCallerGrant: 'grant', mcpConfigProjectId: 'chat:c', bindingStatus: 'BOUND', connectorPolicy: 'optional', requiredConnectors: [], principalUserId: 'U-creator' } })
    const base = f.input.decryptPayload(cacheRecord(), new Uint8Array(32))
    f.input.decryptPayload = () => ({ ...base, conversation: { sessionId: 'ordinary' } })
    f.input.deliverConversation = vi.fn(async () => ({ ok: true as const, sessionId: 'ordinary' }))

    await f.tickAt(0)
    expect(delivery.runStarted).toHaveBeenCalledWith(expect.objectContaining({ runId: 'run-1', principalUserId: 'U-creator' }))
  })

  it('names no principal for a failure that never reached Studio', async () => {
    const f = retrySetup(1)
    const delivery = withDelivery(f)
    await f.tickAt(0)
    expect(delivery.runFailed).toHaveBeenCalledTimes(1)
    expect(delivery.runFailed.mock.calls[0]).not.toEqual([expect.objectContaining({ principalUserId: expect.anything() })])
  })

  it('keeps reporting the run when delivery itself breaks', async () => {
    const f = retrySetup(1)
    f.input.delivery = {
      runFailed: vi.fn(async () => { throw new Error('ledger unwritable') }),
      runStarted: vi.fn(() => { throw new Error('ledger unwritable') }),
    }
    await expect(f.tickAt(0)).resolves.toEqual([{ automationId: 'automation-1', outcome: 'ERROR' }])
    expect(f.transport.report).toHaveBeenCalledTimes(1)
  })

})

describe('pending report queue', () => {
  it('replays an internal execution report without replacing the display chat session mapping', async () => {
    const f = setup()
    f.store.write({ ...f.store.read(), pendingReports: [{
      runId: 'run-isolated', claimToken: 'claim', reportId: 'receipt-isolated', status: 'COMPLETED',
      outcome: 'WOKE', sessionId: 'automation-run:run-isolated', detailCiphertext: null,
    }] })
    await runServerAutomationTick(f.input)
    expect(f.transport.report).toHaveBeenCalledWith(expect.objectContaining({ runId: 'run-isolated' }))
    expect(f.linkSession).not.toHaveBeenCalled()
    expect(f.store.state().pendingReports).toEqual([])
  })

  it('drops a report the server refuses for good and still sends the reports queued behind it', async () => {
    const f = setup()
    const state = f.store.read()
    const report = (id: string) => ({
      runId: `run-${id}`, claimToken: `claim-${id}`, reportId: `report-${id}`, status: 'FAILED' as const,
      outcome: 'ERROR' as const, sessionId: null, detailCiphertext: null, failureCode: 'GRANT_EXCHANGE_FAILED',
    })
    f.store.write({ ...state, pendingReports: [report('cancelled'), report('gone'), report('ok'), report('later')] })
    f.transport.report.mockImplementation(async (input: { runId: string }) => (
      input.runId === 'run-cancelled' ? { ok: false, error: 'run-not-running' }
        : input.runId === 'run-gone' ? { ok: false, error: 'claim-not-found' }
          : input.runId === 'run-later' ? { ok: false, error: 'invalid-input' }
            : { ok: true, value: { idempotent: false } }))

    await runServerAutomationTick(f.input)
    expect(f.transport.report.mock.calls.map(([input]) => input.runId).slice(0, 4))
      .toEqual(['run-cancelled', 'run-gone', 'run-ok', 'run-later'])
    // 일시 실패는 다음 틱에 다시 보낸다.
    expect(f.store.state().pendingReports.map((item) => item.runId)).toEqual(['run-later'])
    expect(f.logDebug).toHaveBeenCalledWith(expect.stringContaining('run=run-cancelled'))
  })
})


describe('one-time and weekly schedules (desktop-schedule-kinds)', () => {
  // now = 1_000_000 (1970-01-01T00:16:40Z). 1969-12-31 00:00 is past in every time zone,
  // 1970-01-02 09:00 is ahead in every time zone.
  const pastOnce = { kind: 'once' as const, date: '1969-12-31', hour: 0, minute: 0 }
  const futureOnce = { kind: 'once' as const, date: '1970-01-02', hour: 9, minute: 0 }

  function withSchedule(fixture: ReturnType<typeof setup>, schedule: unknown) {
    const payload = fixture.decryptPayload(cacheRecord(), new Uint8Array(32))
    fixture.input.decryptPayload = () => ({ ...payload, schedule } as never)
  }

  it('runs a due one-time schedule once and then never claims it again', async () => {
    const fixture = setup({ claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } } })
    withSchedule(fixture, pastOnce)

    await runServerAutomationTick(fixture.input)
    expect(fixture.transport.claim).toHaveBeenCalledTimes(1)
    expect(fixture.store.state().schedules[0]!.nextRunAt).toBe(NEVER_RUN_AT)

    const weekLater = fixture.now + 7 * 86_400_000
    fixture.input.now = weekLater
    fixture.input.cache = { read: () => ({
      cursor: 1n, serverTime: weekLater, syncedAt: weekLater, pendingAcknowledgements: [],
      automations: [cacheRecord()],
    }) }
    await runServerAutomationTick(fixture.input)
    expect(fixture.transport.claim).toHaveBeenCalledTimes(1)
  })

  it('does not backfill a one-time schedule saved after its time', async () => {
    const fixture = setup({ generation: 3, claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } } })
    withSchedule(fixture, pastOnce)

    await runServerAutomationTick(fixture.input)

    expect(fixture.transport.claim).not.toHaveBeenCalled()
    expect(fixture.store.state().schedules[0]).toMatchObject({ generation: 3, nextRunAt: NEVER_RUN_AT })
  })

  it('re-arms a finished one-time schedule when an edit sets a new time', async () => {
    const fixture = setup({ generation: 3 })
    fixture.store.write({ ...fixture.store.read(), schedules: [
      { automationId: 'automation-1', generation: 2, nextRunAt: NEVER_RUN_AT, lastSessionId: 'session-old' },
    ] })
    withSchedule(fixture, futureOnce)

    await runServerAutomationTick(fixture.input)

    expect(fixture.transport.claim).not.toHaveBeenCalled()
    expect(fixture.store.state().schedules[0]).toMatchObject({
      generation: 3, nextRunAt: new Date(1970, 0, 2, 9, 0).getTime(),
    })
  })

  // 처음 보는 generation 이 시각을 조금 넘겨 동기화돼도(keepAlive 20초 + 틱 60초) 서버 claim 창(-90초)
  // 안이면 그 회차를 실행한다. now - 40초 = 현지 시각 분 경계(1970-01-01 xx:16:00 UTC 기준).
  function justPassedOnce(now: number) {
    const at = new Date(now - 40_000)
    const pad = (value: number) => String(value).padStart(2, '0')
    return {
      at: at.getTime(),
      schedule: {
        kind: 'once' as const,
        date: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`,
        hour: at.getHours(),
        minute: at.getMinutes(),
      },
    }
  }

  it('runs a due time-zoned one-time schedule once and then never claims it again', async () => {
    const fixture = setup({ claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } } })
    withSchedule(fixture, { ...pastOnce, kind: 'once-zoned', timeZone: 'Asia/Seoul' })

    await runServerAutomationTick(fixture.input)
    expect(fixture.transport.claim).toHaveBeenCalledTimes(1)
    expect(fixture.store.state().schedules[0]!.nextRunAt).toBe(NEVER_RUN_AT)
  })

  it('places a time-zoned one-time schedule at that zone\'s wall clock', async () => {
    const fixture = setup({ generation: 3 })
    fixture.store.write({ ...fixture.store.read(), schedules: [] })
    withSchedule(fixture, { kind: 'once-zoned', date: '1970-01-02', hour: 9, minute: 0, timeZone: 'Asia/Seoul' })

    await runServerAutomationTick(fixture.input)

    expect(fixture.store.state().schedules[0]).toMatchObject({ generation: 3, nextRunAt: Date.UTC(1970, 0, 2, 0, 0) })
  })

  it('claims a one-time schedule first seen shortly after its time', async () => {
    const fixture = setup({ generation: 3, claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } } })
    fixture.store.write({ ...fixture.store.read(), schedules: [] })
    const once = justPassedOnce(fixture.now)
    withSchedule(fixture, once.schedule)

    await runServerAutomationTick(fixture.input)

    expect(fixture.transport.claim).toHaveBeenCalledWith(expect.objectContaining({ generation: 3, scheduledFor: once.at }))
  })

  it('claims a pending one-time schedule whose edit is first seen shortly after its time', async () => {
    const fixture = setup({ generation: 3, claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } } })
    const once = justPassedOnce(fixture.now)
    fixture.store.write({ ...fixture.store.read(), schedules: [
      { automationId: 'automation-1', generation: 2, nextRunAt: once.at, lastSessionId: null },
    ] })
    withSchedule(fixture, once.schedule)

    await runServerAutomationTick(fixture.input)

    expect(fixture.transport.claim).toHaveBeenCalledWith(expect.objectContaining({ generation: 3, scheduledFor: once.at }))
  })

  it('does not run a spent one-time schedule again when an edit or resume lands right after it ran', async () => {
    // 서버의 같은 회차 거절은 generation 단위라, 새 generation 으로 같은 시각을 claim 하면 두 번 실행된다.
    const fixture = setup({ claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } } })
    const once = justPassedOnce(fixture.now)
    fixture.store.write({ ...fixture.store.read(), schedules: [
      { automationId: 'automation-1', generation: 2, nextRunAt: once.at, lastSessionId: null },
    ] })
    withSchedule(fixture, once.schedule)
    await runServerAutomationTick(fixture.input)
    expect(fixture.transport.claim).toHaveBeenCalledTimes(1)
    expect(fixture.store.state().schedules[0]).toMatchObject({ nextRunAt: NEVER_RUN_AT, spentOnceAt: once.at })

    // 편집·재개가 두 번 이어져도(generation 3 → 4) 소진 기록이 넘어가 같은 회차를 다시 claim 하지 않는다.
    for (const generation of [3, 4]) {
      fixture.input.cache = { read: () => ({
        cursor: 1n, serverTime: fixture.now, syncedAt: fixture.now, pendingAcknowledgements: [],
        automations: [cacheRecord(generation)],
      }) }
      await runServerAutomationTick(fixture.input)
      expect(fixture.store.state().schedules[0]).toMatchObject({ generation, nextRunAt: NEVER_RUN_AT, spentOnceAt: once.at })
    }
    expect(fixture.transport.claim).toHaveBeenCalledTimes(1)
  })

  it('records a one-time occurrence the server already ran as spent', async () => {
    const fixture = setup({ claim: { ok: false, error: 'already-claimed' } })
    const once = justPassedOnce(fixture.now)
    fixture.store.write({ ...fixture.store.read(), schedules: [
      { automationId: 'automation-1', generation: 2, nextRunAt: once.at, lastSessionId: null },
    ] })
    withSchedule(fixture, once.schedule)

    await runServerAutomationTick(fixture.input)

    expect(fixture.store.state().schedules[0]).toMatchObject({ nextRunAt: NEVER_RUN_AT, spentOnceAt: once.at })
  })

  it('claims a spent one-time schedule re-armed to a time that passed before the daemon saw it', async () => {
    // 다시 켜기로 1분 안쪽 시각을 골랐는데 동기화가 그 시각을 넘긴 경우 — 이전 회차와 시각이 다르면 유예한다.
    const fixture = setup({ generation: 3, claim: { ok: true, value: { runId: 'run-2', claimToken: 'claim-token' } } })
    const once = justPassedOnce(fixture.now)
    fixture.store.write({ ...fixture.store.read(), schedules: [
      { automationId: 'automation-1', generation: 2, nextRunAt: NEVER_RUN_AT, lastSessionId: 'session-1', spentOnceAt: once.at - 86_400_000 },
    ] })
    withSchedule(fixture, once.schedule)

    await runServerAutomationTick(fixture.input)

    expect(fixture.transport.claim).toHaveBeenCalledWith(expect.objectContaining({ generation: 3, scheduledFor: once.at }))
  })

  it('does not reach back before the automation was enabled', async () => {
    const fixture = setup({ generation: 3, claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } } })
    fixture.store.write({ ...fixture.store.read(), schedules: [] })
    const once = justPassedOnce(fixture.now)
    withSchedule(fixture, once.schedule)
    fixture.input.cache = { read: () => ({
      cursor: 1n, serverTime: fixture.now, syncedAt: fixture.now, pendingAcknowledgements: [],
      automations: [{ ...cacheRecord(3), enabledAt: once.at + 1 }],
    }) }

    await runServerAutomationTick(fixture.input)

    expect(fixture.transport.claim).not.toHaveBeenCalled()
  })

  it('claims a Friday-only schedule at 17:00 and does not start outside that slot', async () => {
    const fixture = setup({ claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } } })
    withSchedule(fixture, { kind: 'weekly', days: [5], hour: 17, minute: 0 })
    fixture.store.write({ ...fixture.store.read(), schedules: [] })
    const friday = new Date(2026, 11, 4, 17).getTime()
    const cache = fixture.input.cache.read()!
    const tick = async (now: number) => runServerAutomationTick({
      ...fixture.input, now, cache: { read: () => ({ ...cache, serverTime: now, syncedAt: now }) },
    })

    await tick(new Date(2026, 11, 3, 17).getTime())
    await tick(friday - 60_000)
    expect(fixture.transport.claim).not.toHaveBeenCalled()
    expect(fixture.spawnSession).not.toHaveBeenCalled()

    await tick(friday)
    expect(fixture.transport.claim).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ scheduledFor: friday }))
    expect(fixture.spawnSession).toHaveBeenCalledTimes(1)

    await tick(friday + 60_000)
    await tick(new Date(2026, 11, 5, 17).getTime())
    expect(fixture.transport.claim).toHaveBeenCalledTimes(1)
    expect(fixture.spawnSession).toHaveBeenCalledTimes(1)
  })

  it('places a weekly schedule on its next selected weekday after a run', async () => {
    const fixture = setup({ claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } } })
    const weekday = new Date(fixture.now).getDay()
    withSchedule(fixture, { kind: 'weekly', days: [(weekday + 2) % 7], hour: 9, minute: 0 })

    await runServerAutomationTick(fixture.input)

    expect(fixture.transport.claim).toHaveBeenCalledTimes(1)
    const base = new Date(fixture.now)
    expect(fixture.store.state().schedules[0]!.nextRunAt)
      .toBe(new Date(base.getFullYear(), base.getMonth(), base.getDate() + 2, 9, 0).getTime())
  })
})

// Saycode specs/scheduled-usage-limit-hold — 한도에 막힌 대화의 예약은 풀릴 때까지 쉬고 첫 회차만 이력에 남긴다.
describe('scheduled run usage limit hold', () => {
  const MIN = 60_000
  function held(options: { policy?: string; conversation?: string; payload?: Record<string, unknown> } = {}) {
    const f = setup({ claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } } })
    const state = f.store.read()
    state.schedules[0]!.lastSessionId = 'session-old'
    f.store.write(state)
    const payload = f.decryptPayload(cacheRecord(), new Uint8Array(32))
    f.input.decryptPayload = () => ({ ...payload,
      ...(options.policy ? { missedRunPolicy: options.policy } : {}),
      ...(options.conversation ? { conversation: { sessionId: options.conversation } } : {}), ...options.payload } as never)
    let recorded = false
    const hold = { active: true, asked: [] as string[] }
    f.input.usageLimitHold = async (sessionId) => {
      hold.asked.push(sessionId)
      return hold.active ? { recorded: () => recorded, markRecorded: () => { recorded = true } } : null
    }
    const at = (now: number) => { f.input.now = now; const cache = f.input.cache.read(); f.input.cache.read = () => ({ ...cache, serverTime: now, syncedAt: now }) }
    return { ...f, hold, at }
  }

  it('records the first held run as a usage limit, passes the next ones silently and runs again once it lifts', async () => {
    const f = held()
    const delivery = { runFailed: vi.fn(async () => 'skipped' as const), runStarted: vi.fn(), turnFinished: vi.fn() }
    f.input.delivery = delivery as never
    expect(await runServerAutomationTick(f.input)).toEqual([{ automationId: 'automation-1', outcome: 'ERROR' }])
    expect(f.hold.asked).toEqual(['session-old'])
    expect(f.transport.report).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 'FAILED', outcome: 'ERROR', sessionId: null, failureCode: 'USAGE_LIMIT' }))
    expect(delivery.runFailed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ failureCode: 'USAGE_LIMIT' }))
    expect(f.resolveMcpSpawnContext).not.toHaveBeenCalled()
    expect(f.store.state().schedules[0]).toMatchObject({ nextRunAt: f.now + 15 * MIN, lastSessionId: 'session-old' })

    f.at(f.now + 15 * MIN)
    await runServerAutomationTick(f.input)
    expect(f.transport.claim).toHaveBeenCalledOnce()
    expect(f.store.state().schedules[0]!.nextRunAt).toBe(f.now + 30 * MIN)

    f.hold.active = false
    f.at(f.now + 30 * MIN)
    expect(await runServerAutomationTick(f.input)).toEqual([{ automationId: 'automation-1', outcome: 'WOKE' }])
    expect(f.spawnSession).toHaveBeenCalledOnce()
  })

  it('tries the first held run again when its claim did not get through', async () => {
    const f = held()
    f.transport.claim.mockResolvedValueOnce({ ok: false, error: 'offline' })
    await runServerAutomationTick(f.input)
    await runServerAutomationTick(f.input)
    expect(f.transport.report).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ failureCode: 'USAGE_LIMIT' }))
  })

  it('asks about the conversation it continues, not an earlier one', async () => {
    const f = held({ conversation: 'ordinary' })
    await runServerAutomationTick(f.input)
    expect(f.hold.asked).toEqual(['ordinary'])
  })

  it('keeps the occurrence due for a schedule that runs once when it can', async () => {
    const f = held({ policy: 'catch_up_once' })
    const cache = f.input.cache.read()
    f.input.cache.read = () => ({ ...cache, missedRunRecord: true, catchUpClaim: true })
    await runServerAutomationTick(f.input)
    expect(f.transport.claim).not.toHaveBeenCalled()
    expect(f.store.state().schedules[0]!.nextRunAt).toBe(f.now)
  })

  // A one-time schedule has no later occurrence to run once the limit lifts, and Codex does not use the Claude login.
  it.each([
    ['a one-time schedule', { schedule: { kind: 'once', date: '1970-01-01', hour: 0, minute: 0 } }],
    ['a schedule moved to another AI', { agent: 'codex' }],
  ])('does not hold %s', async (_name, payload) => {
    const f = held({ payload })
    await runServerAutomationTick(f.input)
    expect(f.hold.asked).toEqual([])
    expect(f.transport.report).not.toHaveBeenCalledWith(expect.objectContaining({ failureCode: 'USAGE_LIMIT' }))
  })

  it('never holds a run the user asked for now', async () => {
    const f = held()
    const cache = f.input.cache.read()
    f.input.cache.read = () => ({ ...cache, automations: [{ ...cacheRecord(), runRequestedAt: f.now }] })
    expect(await runServerAutomationTick(f.input)).toEqual([{ automationId: 'automation-1', outcome: 'WOKE' }])
    expect(f.hold.asked).toEqual([])
  })
})

// aplus-dev-studio-desktop #2196 — 서버 예약도 렌더러 경로처럼 대상 대화가 사용자 답을 기다리면 회차를 건너뛴다.
// 계약: outcome SKIPPED_GATE + sessionId(기다리는 대화). 스크립트 게이트의 SKIPPED_GATE는 sessionId가 늘 null이다.
describe('scheduled run waiting gate', () => {
  const claimed = { claim: { ok: true, value: { runId: 'run-1', claimToken: 'claim-token' } } }
  function withLastSession(fixture: ReturnType<typeof setup>, sessionId: string) {
    const state = fixture.store.read()
    state.schedules[0]!.lastSessionId = sessionId
    fixture.store.write(state)
  }
  function asConversation(fixture: ReturnType<typeof setup>, sessionId: string) {
    const payload = fixture.decryptPayload(cacheRecord(), new Uint8Array(32))
    fixture.input.decryptPayload = () => ({ ...payload, conversation: { sessionId } })
    fixture.input.resolveMcpSpawnContext = async () => ({ ok: true, value: { mcpCallerGrant: 'grant', mcpConfigProjectId: 'chat:c', bindingStatus: 'BOUND', connectorPolicy: 'optional', requiredConnectors: [] } })
  }

  it.each([false, true])('preserves the live previous worker through an edit or resume (waiting=%s)', async waiting => {
    const f = setup({ generation: 3, ...claimed })
    withLastSession(f, 'session-old')
    f.input.isSessionRunning = () => true
    f.input.isSessionWaitingForUser = () => waiting
    const cache = f.input.cache.read()
    f.input.cache.read = () => ({ ...cache, automations: [{ ...cacheRecord(3), runRequestedAt: f.now }] })
    await runServerAutomationTick(f.input)
    expect(f.store.state().schedules[0]).toMatchObject({ generation: 3, lastSessionId: 'session-old' })
    expect(f.spawnSession).not.toHaveBeenCalled()
    if (waiting) expect(f.transport.report).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'SKIPPED_GATE', sessionId: 'session-old' }))
    else expect(f.transport.claim).not.toHaveBeenCalled()
  })

  it('reports a skipped run naming the waiting previous conversation instead of holding it as an overlap', async () => {
    const f = setup(claimed)
    withLastSession(f, 'session-old')
    f.input.isSessionRunning = vi.fn(() => true)
    f.input.isSessionWaitingForUser = vi.fn((sessionId: string) => sessionId === 'session-old')

    expect(await runServerAutomationTick(f.input)).toEqual([{ automationId: 'automation-1', outcome: 'SKIPPED_GATE' }])

    expect(f.transport.claim).toHaveBeenCalledOnce()
    expect(f.transport.report).toHaveBeenCalledWith(expect.objectContaining({
      status: 'COMPLETED', outcome: 'SKIPPED_GATE', sessionId: 'session-old', failureCode: null, degradedCode: null,
    }))
    expect(f.resolveMcpSpawnContext).not.toHaveBeenCalled()
    expect(f.runScript).not.toHaveBeenCalled()
    expect(f.spawnSession).not.toHaveBeenCalled()
    // 기다리는 대화는 이미 앞 회차가 연결했다 — 건너뛴 회차가 다시 연결하지 않는다.
    expect(f.linkSession).not.toHaveBeenCalled()
    expect(f.store.state().schedules[0]).toMatchObject({ nextRunAt: f.now + 15 * 60_000, lastSessionId: 'session-old' })
    expect(f.store.state().pendingReports).toEqual([])
  })

  it('skips a conversation schedule whose target conversation waits for the user', async () => {
    const f = setup(claimed)
    asConversation(f, 'ordinary')
    f.input.isSessionRunning = vi.fn(() => true)
    f.input.isSessionWaitingForUser = vi.fn(() => true)
    const deliver = vi.fn(async () => ({ ok: true as const, sessionId: 'ordinary' }))
    f.input.deliverConversation = deliver

    expect(await runServerAutomationTick(f.input)).toEqual([{ automationId: 'automation-1', outcome: 'SKIPPED_GATE' }])
    expect(deliver).not.toHaveBeenCalled()
    expect(f.transport.report).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'SKIPPED_GATE', sessionId: 'ordinary' }))
  })

  it('ignores a wait on a conversation that is no longer running', async () => {
    const f = setup(claimed)
    asConversation(f, 'ordinary')
    f.input.isSessionRunning = vi.fn(() => false)
    f.input.isSessionWaitingForUser = vi.fn(() => true)
    const deliver = vi.fn(async () => ({ ok: true as const, sessionId: 'ordinary' }))
    f.input.deliverConversation = deliver

    expect(await runServerAutomationTick(f.input)).toEqual([{ automationId: 'automation-1', outcome: 'WOKE' }])
    expect(deliver).toHaveBeenCalledOnce()
  })

  it('asks a run that opens a new conversation for the inbox summary line, but delivers a continued conversation its prompt as registered', async () => {
    const f = setup(claimed)
    await runServerAutomationTick(f.input)
    expect(f.spawnSession.mock.calls[0]![0].initialPrompt.endsWith(withInboxItemInstruction('prompt'))).toBe(true)

    const c = setup(claimed)
    asConversation(c, 'ordinary')
    const deliver = vi.fn(async (_input: { prompt: string }) => ({ ok: true as const, sessionId: 'ordinary' }))
    c.input.deliverConversation = deliver as never
    await runServerAutomationTick(c.input)
    expect(deliver.mock.calls[0]![0].prompt).toBe('prompt')
  })
})

// aplus-dev-studio specs/scheduled-missed-run-policy R4·R5·R7 — a schedule left stale by sleep or
// shutdown is written to the server as one missed row before the daemon moves on.
describe('놓친 예약 회차 기록', () => {
  const T = Date.UTC(2026, 10, 7, 9, 0)
  const MIN = 60_000

  function stale(options: {
    nextRunAt: number
    record?: { ok: boolean; value?: any; error?: string }
    serverRecords?: boolean
    claim?: { ok: boolean; value?: any; error?: string }
  }) {
    const fixture = setup({ claim: options.claim })
    const base = fixture.input.cache.read
    fixture.input.cache = { read: () => ({ ...base(), ...(options.serverRecords === false ? {} : { missedRunRecord: true }) }) }
    fixture.input.now = T
    fixture.store.write({
      ...fixture.store.read(),
      schedules: [{ automationId: 'automation-1', generation: 2, nextRunAt: options.nextRunAt, lastSessionId: null }],
    })
    const recordMissed = vi.fn(async (_input: any): Promise<any> => options.record ?? ({ ok: true, value: { runId: 'missed-1', idempotent: false } }))
    Object.assign(fixture.input.transport, { recordMissed })
    return { ...fixture, recordMissed }
  }

  it('records the whole gap as one report and moves to the next slot only after the server stores it', async () => {
    const { input, store, transport, recordMissed, spawnSession } = stale({ nextRunAt: T - 185 * MIN })

    await runServerAutomationTick(input)

    expect(recordMissed).toHaveBeenCalledTimes(1)
    expect(recordMissed).toHaveBeenCalledWith({
      automationId: 'automation-1', generation: 2, firstMissedAt: T - 185 * MIN, missedCount: 13,
      failureCode: 'MISSED_OFFLINE',
    })
    // The 15 minute grid resumes at the first slot after the gap; nothing is claimed or run late.
    expect(store.state().schedules[0]!.nextRunAt).toBe(T + 10 * MIN)
    expect(transport.claim).not.toHaveBeenCalled()
    expect(spawnSession).not.toHaveBeenCalled()
  })

  it('keeps the stale schedule when the server does not confirm, and reports the same gap next tick', async () => {
    const { input, store, transport, recordMissed } = stale({ nextRunAt: T - 185 * MIN, record: { ok: false, error: 'ack-timeout' } })

    await runServerAutomationTick(input)
    expect(store.state().schedules[0]!.nextRunAt).toBe(T - 185 * MIN)
    expect(transport.claim).not.toHaveBeenCalled()

    // A daemon restart re-reads the same stale schedule; the report names the same first slot,
    // so the server's slot fence absorbs it.
    recordMissed.mockResolvedValue({ ok: true, value: { runId: 'missed-1', idempotent: true } })
    await runServerAutomationTick(input)
    expect(recordMissed.mock.calls.map(([call]) => call.firstMissedAt)).toEqual([T - 185 * MIN, T - 185 * MIN])
    expect(store.state().schedules[0]!.nextRunAt).toBe(T + 10 * MIN)
  })

  it('falls back to the existing claim path when the server refuses the record', async () => {
    const { input, store, transport, recordMissed } = stale({
      nextRunAt: T - 185 * MIN, record: { ok: false, error: 'claim-denied' }, claim: { ok: false, error: 'claim-denied' },
    })

    await runServerAutomationTick(input)

    expect(recordMissed).toHaveBeenCalledTimes(1)
    expect(transport.claim).toHaveBeenCalledWith(expect.objectContaining({ scheduledFor: T - 185 * MIN }))
    expect(store.state().schedules[0]!.nextRunAt).toBe(T + 15 * MIN)
  })

  it('behaves exactly as before against a server that does not advertise missed-run records', async () => {
    const { input, store, transport, recordMissed } = stale({
      nextRunAt: T - 185 * MIN, serverRecords: false, claim: { ok: false, error: 'claim-denied' },
    })

    await runServerAutomationTick(input)

    expect(recordMissed).not.toHaveBeenCalled()
    expect(transport.claim).toHaveBeenCalledWith(expect.objectContaining({ scheduledFor: T - 185 * MIN }))
    expect(store.state().schedules[0]!.nextRunAt).toBe(T + 15 * MIN)
  })

  it('claims a slot that is still inside the claim window right after recording the gap before it', async () => {
    const { input, store, transport, recordMissed } = stale({
      nextRunAt: T - 180 * MIN, claim: { ok: false, error: 'already-claimed' },
    })

    await runServerAutomationTick(input)

    expect(recordMissed).toHaveBeenCalledWith(expect.objectContaining({ firstMissedAt: T - 180 * MIN, missedCount: 12 }))
    expect(transport.claim).toHaveBeenCalledWith({ automationId: 'automation-1', generation: 2, scheduledFor: T })
    expect(store.state().schedules[0]!.nextRunAt).toBe(T + 15 * MIN)
  })

  it('does not record a delay inside the claim window', async () => {
    const { input, transport, recordMissed } = stale({ nextRunAt: T - 60_000, claim: { ok: false, error: 'already-claimed' } })

    await runServerAutomationTick(input)

    expect(recordMissed).not.toHaveBeenCalled()
    expect(transport.claim).toHaveBeenCalledWith(expect.objectContaining({ scheduledFor: T - 60_000 }))
  })

  it('does not record a stale run-now request or a GitHub trigger', async () => {
    const runNow = stale({ nextRunAt: T - 185 * MIN, claim: { ok: false, error: 'claim-denied' } })
    const base = runNow.input.cache.read
    runNow.input.cache = { read: () => {
      const state = base()
      return { ...state, automations: state.automations.map((row) => ({ ...row, runRequestedAt: T - 185 * MIN })) }
    } }
    await runServerAutomationTick(runNow.input)
    expect(runNow.recordMissed).not.toHaveBeenCalled()

    const github = stale({ nextRunAt: T - 185 * MIN, claim: { ok: false, error: 'claim-denied' } })
    github.input.decryptPayload = vi.fn(() => ({
      name: 'PR review', schedule: { kind: 'github' as const, minutes: 15 as const }, prompt: 'Review',
      directory: '/repo', scriptCommand: null, suppressSilent: false, agent: 'claude' as const,
      githubTrigger: {
        event: 'opened' as const,
        filter: { baseBranch: null, label: null, excludeDraft: false, authors: [], paths: [] },
        action: 'start-session' as const,
        githubCredentialId: null,
      },
    }))
    await runServerAutomationTick(github.input)
    expect(github.recordMissed).not.toHaveBeenCalled()
  })

  it('retries when the server could not store the gap instead of moving on without a record', async () => {
    const { input, store, transport, recordMissed } = stale({ nextRunAt: T - 185 * MIN, record: { ok: false, error: 'record-failed' } })

    await runServerAutomationTick(input)

    expect(recordMissed).toHaveBeenCalledTimes(1)
    expect(transport.claim).not.toHaveBeenCalled()
    expect(store.state().schedules[0]!.nextRunAt).toBe(T - 185 * MIN)
  })

  it('reports the rest of the gap from the next slot, in the same tick, when the first slot had actually run', async () => {
    // Its claim reached the server before the PC went down, but the daemon never heard back.
    const { input, store, transport, recordMissed } = stale({ nextRunAt: T - 185 * MIN })
    recordMissed.mockResolvedValueOnce({ ok: false, error: 'already-claimed' })

    await runServerAutomationTick(input)

    expect(recordMissed.mock.calls.map(([call]) => [call.firstMissedAt, call.missedCount])).toEqual([
      [T - 185 * MIN, 13], [T - 170 * MIN, 12],
    ])
    expect(transport.claim).not.toHaveBeenCalled()
    expect(store.state().schedules[0]!.nextRunAt).toBe(T + 10 * MIN)
  })

  it('claims the next slot right away when it is still inside the claim window after an already-run first slot', async () => {
    const { input, transport, recordMissed } = stale({ nextRunAt: T - 15 * MIN - 60_000, record: { ok: false, error: 'already-claimed' }, claim: { ok: false, error: 'already-claimed' } })

    await runServerAutomationTick(input)

    expect(recordMissed).toHaveBeenCalledTimes(1)
    expect(transport.claim).toHaveBeenCalledWith(expect.objectContaining({ scheduledFor: T - 60_000 }))
  })

  it('gives up on a gap the server never confirms after several ticks and lets later slots run', async () => {
    const { input, store, transport, recordMissed } = stale({
      nextRunAt: T - 185 * MIN, record: { ok: false, error: 'record-failed' }, claim: { ok: false, error: 'claim-denied' },
    })

    for (let tick = 0; tick < 4; tick++) await runServerAutomationTick(input)
    expect(transport.claim).not.toHaveBeenCalled()
    expect(store.state().schedules[0]!.nextRunAt).toBe(T - 185 * MIN)

    await runServerAutomationTick(input)
    expect(recordMissed).toHaveBeenCalledTimes(5)
    expect(transport.claim).toHaveBeenCalledTimes(1)
    expect(store.state().schedules[0]!.nextRunAt).toBe(T + 15 * MIN)
  })

  it.each([
    { delay: 3 * 60 * MIN, poll: false },
    { delay: 15 * MIN + 1, poll: true },
  ])('keeps the original time of an expired manual run behind a busy session (poll=$poll)', async ({ delay, poll }) => {
    const requestedAt = T - delay
    const fixture = stale({ nextRunAt: requestedAt, claim: { ok: false, error: 'claim-denied' } })
    const base = fixture.input.cache.read
    fixture.input.cache = { read: () => {
      const state = base()
      return { ...state, automations: state.automations.map((row) => ({ ...row, runRequestedAt: requestedAt })) }
    } }
    fixture.store.write({ ...fixture.store.read(), schedules: [{ automationId: 'automation-1', generation: 2, nextRunAt: requestedAt, lastSessionId: 'session-busy', runRequestRevision: 2 }] })
    // The previous run is still going when the request comes due: the request waits a tick.
    fixture.input.now = requestedAt + 1_000
    fixture.input.isSessionRunning = vi.fn(() => true)
    await runServerAutomationTick(fixture.input)
    expect(fixture.store.state().schedules[0]).toMatchObject({ nextRunAt: requestedAt + 1_001, deferredRunRequestAt: requestedAt })

    // Even if the PC checks every minute, the retry clock cannot extend the server's manual window.
    if (poll) {
      for (let elapsed = MIN; elapsed < delay; elapsed += MIN) {
        fixture.input.now = requestedAt + elapsed
        await runServerAutomationTick(fixture.input)
      }
    }
    expect(fixture.transport.claim).not.toHaveBeenCalled()
    fixture.input.now = T
    fixture.input.isSessionRunning = vi.fn(() => false)
    await runServerAutomationTick(fixture.input)
    expect(fixture.recordMissed).not.toHaveBeenCalled()
    expect(fixture.transport.claim).toHaveBeenCalledWith(expect.objectContaining({ scheduledFor: requestedAt }))
    expect(fixture.store.state().schedules[0]!).not.toHaveProperty('deferredRunRequestAt')
    expect(fixture.store.state().schedules[0]!.nextRunAt).toBeGreaterThan(T)
    fixture.input.now = T + 1
    await runServerAutomationTick(fixture.input)
    expect(fixture.transport.claim).toHaveBeenCalledTimes(1)
    expect(fixture.spawnSession).not.toHaveBeenCalled()
  })

  it('keeps deferring behind a still-running previous session instead of recording', async () => {
    const { input, store, recordMissed } = stale({ nextRunAt: T - 185 * MIN })
    store.write({ ...store.read(), schedules: [{ automationId: 'automation-1', generation: 2, nextRunAt: T - 185 * MIN, lastSessionId: 'session-busy' }] })
    input.isSessionRunning = vi.fn(() => true)

    await runServerAutomationTick(input)

    expect(recordMissed).not.toHaveBeenCalled()
    expect(store.state().schedules[0]!.nextRunAt).toBe(T + 1)
  })
})

// aplus-dev-studio specs/scheduled-missed-run-policy R11~R13 — an automation opted into "run once when back"
// runs its latest missed slot once, late, and collapses the rest into one row.
describe('돌아오면 1회 실행', () => {
  const T = Date.UTC(2026, 10, 7, 9, 0)
  const MIN = 60_000

  function back(options: {
    nextRunAt?: number
    policy?: 'catch_up_once' | 'skip' | 'default' | null
    serverCatchesUp?: boolean
    record?: { ok: boolean; value?: any; error?: string }
    claim?: { ok: boolean; value?: any; error?: string }
    schedule?: unknown
    enabledAt?: number
    generation?: number
  }) {
    const fixture = setup({ claim: options.claim ?? { ok: true, value: { runId: 'run-late', claimToken: 'claim-token' } } })
    const base = fixture.input.cache.read
    fixture.input.cache = { read: () => {
      const state = base()
      return {
        ...state, missedRunRecord: true, ...(options.serverCatchesUp === false ? {} : { catchUpClaim: true }),
        automations: state.automations.map((row) => ({
          ...row, ...(options.enabledAt !== undefined ? { enabledAt: options.enabledAt } : {}),
          ...(options.generation !== undefined ? { generation: options.generation } : {}),
        })),
      }
    } }
    fixture.input.now = T
    fixture.store.write({
      ...fixture.store.read(),
      schedules: options.nextRunAt === undefined ? [] : [{ automationId: 'automation-1', generation: 2, nextRunAt: options.nextRunAt, lastSessionId: null }],
    })
    const payload = fixture.decryptPayload(cacheRecord(), new Uint8Array(32))
    const policy = options.policy === undefined ? 'catch_up_once' : options.policy
    fixture.input.decryptPayload = () => ({
      ...payload,
      ...(options.schedule ? { schedule: options.schedule } : {}),
      ...(policy === null ? {} : { missedRunPolicy: policy }),
    } as never)
    const recordMissed = vi.fn(async (_input: any): Promise<any> => options.record ?? ({ ok: true, value: { runId: 'missed-1', idempotent: false } }))
    Object.assign(fixture.input.transport, { recordMissed })
    return { ...fixture, recordMissed }
  }

  it('records the earlier slots as one collapsed row and runs the latest slot once, on its own time', async () => {
    const { input, store, transport, recordMissed, spawnSession } = back({ nextRunAt: T - 185 * MIN })

    await runServerAutomationTick(input)

    // 13 slots at 15 minutes: 12 collapse, the 13th (5 minutes ago) runs late.
    expect(recordMissed).toHaveBeenCalledTimes(1)
    expect(recordMissed).toHaveBeenCalledWith({
      automationId: 'automation-1', generation: 2, firstMissedAt: T - 185 * MIN, missedCount: 12, failureCode: 'MISSED_COLLAPSED',
    })
    expect(transport.claim).toHaveBeenCalledTimes(1)
    expect(transport.claim).toHaveBeenCalledWith({ automationId: 'automation-1', generation: 2, scheduledFor: T - 5 * MIN, catchUp: true })
    expect(recordMissed.mock.invocationCallOrder[0]!).toBeLessThan(transport.claim.mock.invocationCallOrder[0]!)
    expect(spawnSession).toHaveBeenCalledTimes(1)
    expect(store.state().schedules[0]!.nextRunAt).toBe(T + 15 * MIN)

    await runServerAutomationTick(input)
    expect(transport.claim).toHaveBeenCalledTimes(1)
  })

  it.each(['skip', 'default', null] as const)('runs nothing late for the %s policy', async (policy) => {
    const { input, store, transport, recordMissed } = back({ nextRunAt: T - 185 * MIN, policy })

    await runServerAutomationTick(input)

    expect(recordMissed).toHaveBeenCalledWith(expect.objectContaining({ missedCount: 13, failureCode: 'MISSED_OFFLINE' }))
    expect(transport.claim).not.toHaveBeenCalled()
    expect(store.state().schedules[0]!.nextRunAt).toBe(T + 10 * MIN)
  })

  it('keeps the default rule against a server that does not accept late claims', async () => {
    const { input, transport, recordMissed } = back({ nextRunAt: T - 185 * MIN, serverCatchesUp: false })

    await runServerAutomationTick(input)

    expect(recordMissed).toHaveBeenCalledWith(expect.objectContaining({ missedCount: 13, failureCode: 'MISSED_OFFLINE' }))
    expect(transport.claim).not.toHaveBeenCalled()
  })

  it('does not run the late slot twice when the claim answer is lost and the daemon tries again', async () => {
    const { input, store, transport, recordMissed, spawnSession } = back({ nextRunAt: T - 185 * MIN, claim: { ok: false, error: 'ack-timeout' } })

    await runServerAutomationTick(input)
    // The collapsed row is stored; only the late slot is left to claim.
    expect(store.state().schedules[0]!.nextRunAt).toBe(T - 5 * MIN)

    // The first claim did reach the server: the same slot is refused, and nothing is recorded again.
    transport.claim.mockResolvedValue({ ok: false, error: 'already-claimed' })
    await runServerAutomationTick(input)
    expect(transport.claim.mock.calls.map(([call]) => [call.scheduledFor, call.catchUp])).toEqual([
      [T - 5 * MIN, true], [T - 5 * MIN, true],
    ])
    expect(recordMissed).toHaveBeenCalledTimes(1)
    expect(spawnSession).not.toHaveBeenCalled()
    expect(store.state().schedules[0]!.nextRunAt).toBe(T + 15 * MIN)
  })

  it('keeps the whole gap for the next tick when the collapsed row is not confirmed', async () => {
    const { input, store, transport } = back({ nextRunAt: T - 185 * MIN, record: { ok: false, error: 'ack-timeout' } })

    await runServerAutomationTick(input)

    expect(transport.claim).not.toHaveBeenCalled()
    expect(store.state().schedules[0]!.nextRunAt).toBe(T - 185 * MIN)
  })

  it('does not run late once the collapsed row has failed to store several times', async () => {
    // The schedule would move past the gap it never recorded; give the gap up like the default rule does.
    const { input, transport, spawnSession, recordMissed } = back({
      nextRunAt: T - 185 * MIN, record: { ok: false, error: 'record-failed' }, claim: { ok: false, error: 'claim-denied' },
    })

    for (let tick = 0; tick < 5; tick++) await runServerAutomationTick(input)

    expect(recordMissed).toHaveBeenCalledTimes(5)
    expect(transport.claim).toHaveBeenCalledTimes(1)
    expect(transport.claim).toHaveBeenCalledWith({ automationId: 'automation-1', generation: 2, scheduledFor: T - 185 * MIN })
    expect(spawnSession).not.toHaveBeenCalled()
  })

  it('still runs an opted-in one-time occurrence late once after the workspace held it before its claim', async () => {
    const once = { kind: 'once-zoned' as const, date: '2026-11-07', hour: 6, minute: 0, timeZone: 'UTC' }
    const slot = Date.UTC(2026, 10, 7, 6, 0)
    const { input, transport, spawnSession, recordMissed } = back({ schedule: once, enabledAt: T - 4 * 60 * MIN, generation: 3 })
    const reserve = vi.fn()
      .mockResolvedValueOnce({ acquired: false as const, reason: 'workspace-busy' as const, sessions: ['other'] })
      .mockResolvedValue({ acquired: true as const, finish: vi.fn(async () => undefined) })
    Object.assign(input, { reserveLegacyDispatch: reserve })

    await runServerAutomationTick(input)
    expect(transport.claim).not.toHaveBeenCalled()

    input.now = T + 5 * MIN
    await runServerAutomationTick(input)
    expect(recordMissed).not.toHaveBeenCalled()
    expect(transport.claim).toHaveBeenCalledWith({ automationId: 'automation-1', generation: 3, scheduledFor: slot, catchUp: true })
    expect(spawnSession).toHaveBeenCalledTimes(1)
  })

  it('moves on without a second try when another run still holds the automation', async () => {
    const { input, store, transport, spawnSession } = back({ nextRunAt: T - 185 * MIN, claim: { ok: false, error: 'active-run' } })

    await runServerAutomationTick(input)
    await runServerAutomationTick(input)

    expect(transport.claim).toHaveBeenCalledTimes(1)
    expect(spawnSession).not.toHaveBeenCalled()
    expect(store.state().schedules[0]!.nextRunAt).toBe(T + 15 * MIN)
  })

  it('lets a slot still inside the claim window be the one run and collapses the gap before it', async () => {
    const daily = { kind: 'daily-zoned' as const, hour: 9, minute: 0, timeZone: 'UTC' }
    const { input, transport, recordMissed } = back({ nextRunAt: T - 24 * 60 * MIN, schedule: daily })
    input.now = T + 30_000

    await runServerAutomationTick(input)

    expect(recordMissed).toHaveBeenCalledWith(expect.objectContaining({ firstMissedAt: T - 24 * 60 * MIN, missedCount: 1, failureCode: 'MISSED_COLLAPSED' }))
    expect(transport.claim).toHaveBeenCalledTimes(1)
    expect(transport.claim).toHaveBeenCalledWith({ automationId: 'automation-1', generation: 2, scheduledFor: T })
  })

  it('runs a one-time schedule late once when the PC was off right after saving it, then never again', async () => {
    // Saved at 05:00 for 06:00; the daemon first sees this generation at 09:00.
    const once = { kind: 'once-zoned' as const, date: '2026-11-07', hour: 6, minute: 0, timeZone: 'UTC' }
    const slot = Date.UTC(2026, 10, 7, 6, 0)
    const { input, store, transport, recordMissed, spawnSession } = back({ schedule: once, enabledAt: T - 4 * 60 * MIN, generation: 3 })

    await runServerAutomationTick(input)

    expect(recordMissed).not.toHaveBeenCalled()
    expect(transport.claim).toHaveBeenCalledWith({ automationId: 'automation-1', generation: 3, scheduledFor: slot, catchUp: true })
    expect(spawnSession).toHaveBeenCalledTimes(1)
    expect(store.state().schedules[0]).toMatchObject({ generation: 3, nextRunAt: NEVER_RUN_AT, spentOnceAt: slot })

    // An edit or resume (new generation) after it ran does not bring the spent slot back.
    const base = input.cache.read
    input.cache = { read: () => ({ ...base(), automations: base().automations.map((row) => ({ ...row, generation: 4 })) }) }
    await runServerAutomationTick(input)
    expect(transport.claim).toHaveBeenCalledTimes(1)
    expect(store.state().schedules[0]).toMatchObject({ generation: 4, nextRunAt: NEVER_RUN_AT })
  })

  it('leaves a one-time schedule without the opt-in exactly as before', async () => {
    const once = { kind: 'once-zoned' as const, date: '2026-11-07', hour: 6, minute: 0, timeZone: 'UTC' }
    const { input, store, transport } = back({ schedule: once, enabledAt: T - 4 * 60 * MIN, generation: 3, policy: null })

    await runServerAutomationTick(input)

    expect(transport.claim).not.toHaveBeenCalled()
    expect(store.state().schedules[0]).toMatchObject({ generation: 3, nextRunAt: NEVER_RUN_AT })
  })
})

it('holds the due occurrence across an unreadable key and resumes once on the next tick', async () => {
  const { input, store, transport, now, decryptPayload } = setup({ claim: { ok: true, value: { runId: 'run-1', claimToken: 'token' } } })
  const before = store.state().schedules
  const ready = vi.fn()
  Object.assign(input, { onSchedulesReady: ready })
  decryptPayload.mockImplementationOnce(() => { throw new Error('PAYLOAD_FORGED') })
  await runServerAutomationTick(input)
  expect(transport.claim).not.toHaveBeenCalled()
  expect(store.state().schedules).toEqual(before)
  expect(ready).not.toHaveBeenCalled()
  await runServerAutomationTick(input)
  expect(ready).toHaveBeenCalledWith([expect.objectContaining({ automationId: 'automation-1', machineKeyVersion: 1 })])
  await runServerAutomationTick(input)
  expect(transport.claim).toHaveBeenCalledTimes(1)
  expect(transport.claim).toHaveBeenCalledWith({ automationId: 'automation-1', generation: 2, scheduledFor: now })
})

it('cleans an old isolated tombstone only through a confirmed run journal, without opening a retired envelope', async () => {
  const f = setup(), state = f.input.cache.read()
  const cancel = vi.fn(async () => true), finished = vi.fn(), manual = vi.fn(async () => true)
  f.input.cache.read = () => ({ ...state, automations: [], pendingCancellations: [{ ...cacheRecord(), payloadVersion: 6 }] })
  f.input.cache.markCancelled = finished
  f.input.cancelIsolatedContext = cancel
  f.input.cancelScheduledSession = manual
  f.input.decryptPayload = () => { throw new Error('PAYLOAD_FORGED') }
  await runServerAutomationTick(f.input)
  expect(cancel).toHaveBeenCalledWith({ automationId: 'automation-1', generation: 2, revision: 2 })
  expect(finished).toHaveBeenCalledTimes(1)
  expect(manual).not.toHaveBeenCalled()
})
