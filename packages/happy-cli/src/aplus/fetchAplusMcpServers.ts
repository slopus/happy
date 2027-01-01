/**
 * Aplus auto-mcp-config fetcher — specs/20260525-company-mcp-server P6(b).
 *
 * 부트 시 web-ui (`/api/me/mcp-config`) 에 happyToken 으로 GET → 응답의
 * `mcpServers` 를 그대로 각 agent runner 의 mcpServers 에 머지한다.
 *
 * 동작 정책:
 *  - `HAPPY_APLUS_MCP_CONFIG_URL` 가 설정돼 있을 때만 시도 — 미설정이면 no-op.
 *  - 실패해도 throw 하지 않는다 (graceful degrade). MCP 가 없을 뿐 세션은 정상.
 *  - 타임아웃 3 초 (사용자 부트 체감 지연 최소화).
 */

import { fetchWithinOrigin } from './originBoundFetch'
import { logger } from '@/ui/logger'
import { OrgRequirementsStatusSchema, ORG_REQUIREMENTS_VERSION_HEADER, type McpRuntimeServerStatus } from '@slopus/happy-wire'
import type { OrgRequirementsFetchOutcome } from '@/orgRequirements/snapshot'
import { workMachineMcpHeaders, type WorkMachineMcpProof } from './workMachineMcpProof'
import { readMcpCallerGrant } from './mcpCallerGrantPipe'
import { grantExpiresWithin, reportMcpCallerGrantExpired } from './refreshMcpCallerGrant'
import { defaultIntegrationPolicyDir, noteSaycodeMcpServerNames, recordIntegrationPolicy } from '@/integrationPolicy/rule'
import { noteIntegrationReportRequest } from '@/integrationPolicy/report'
import { noteInputControlReportTarget } from '@/inputControl/report'
import { defaultInputControlPolicyDir, recordInputControlPolicy } from '@/inputControl/rule'

type McpHttpServerEntry = {
    type: 'http'
    url: string
    headers?: Record<string, string>
}

export type AplusMcpServersMap = Record<string, McpHttpServerEntry>

type MissingMcpService = {
    name: string
    reason: string
}

export type AplusMcpServersFetchResult =
    | { ok: true; servers: AplusMcpServersMap }
    | {
        ok: false
        reason: 'not-configured' | 'missing-machine-id' | 'http-error' | 'invalid-response' | 'timeout' | 'network-error'
        error: string
    }
    | {
        ok: false
        reason: 'connector-config-missing'
        error: string
        expected: string[]
        configured: string[]
        missing: string[]
    }
    | {
        ok: false
        reason: 'mcp-config-missing'
        error: string
        expected: string[]
        configured: string[]
        missing: MissingMcpService[]
    }

export function mcpConfigFailureStatuses(
    result: AplusMcpServersFetchResult,
    checkedAt = Date.now(),
): McpRuntimeServerStatus[] {
    if (result.ok || result.reason === 'not-configured' || result.reason === 'missing-machine-id') {
        return []
    }
    if (result.reason === 'connector-config-missing') {
        return result.missing.map((provider) => ({
            name: provider,
            status: 'connector-config-missing',
            error: result.error,
            checkedAt,
        }))
    }
    if (result.reason === 'mcp-config-missing') {
        return result.missing.map(({ name, reason }) => ({
            name,
            status: reason === 'connector-config-missing'
                ? 'connector-config-missing'
                : 'mcp-config-missing',
            error: result.error,
            checkedAt,
        }))
    }
    return [{
        name: 'aplus-config',
        status: 'config-fetch-failed',
        error: result.error,
        checkedAt,
    }]
}

/**
 * 이 프로세스가 설정 조회에 성공했으면, 이전 프로세스가 남긴 `aplus-config`
 * 실패 보고를 지운 목록. 지울 것이 없거나 조회가 실패했으면 `null`.
 *
 * 재개한 세션의 metadata 에는 이전 프로세스의 보고가 그대로 남는다. 만료된
 * grant 의 403 이 남아 있으면 Desktop 이 새 grant 로 정상인 대화에
 * '새 대화 필요'를 안내한다.
 */
export function withoutRecoveredConfigFailure<T extends { name: string }>(
    result: AplusMcpServersFetchResult,
    servers: readonly T[] | undefined,
): T[] | null {
    if (!result.ok || !servers?.some((server) => server.name === 'aplus-config')) return null
    return servers.filter((server) => server.name !== 'aplus-config')
}

const TIMEOUT_MS = 3000
const COMPUTER_RECHECK_TIMEOUT_MS = 1500
/** web-ui mcp-config 가 grant 서명·만료·scope 검증에 실패했을 때의 403 error. */
const INVALID_CALLER_GRANT_ERROR = 'Invalid MCP caller grant'

export type McpFetchContext = {
    sessionId?: string
    lifecycle?: 'spawn' | 'resume' | 'turn' | 'requirements-refresh'
    configUrl?: string
    projectId?: string
    callerGrant?: string
    workMachineExecution?: WorkMachineMcpProof
    expectedConnectors?: string[]
    /**
     * Organization requirements ride on this same response (aplus-dev-studio-desktop
     * specs/codexcli-org-requirements 결정 3). With a reader the request asks for them, and the reader
     * gets one outcome per fetch — after the retry, whatever the MCP part of the answer was.
     */
    onRequirements?: (outcome: OrgRequirementsFetchOutcome) => void
    /** One bounded requirements lookup. Never reconfigure connectors or browser routing. */
    computerPolicyRecheck?: true
}

function readExpectedNames(envName: string): string[] {
    try {
        const parsed = JSON.parse(process.env[envName] ?? '[]') as unknown
        if (!Array.isArray(parsed)) return []
        return [...new Set(parsed.filter(
            (provider): provider is string => typeof provider === 'string' && /^[a-z0-9-]{1,64}$/.test(provider),
        ))].sort()
    } catch {
        return []
    }
}

export function readExpectedConnectors(): string[] {
    return readExpectedNames('HAPPY_APLUS_EXPECTED_CONNECTORS')
}

export function readExpectedMcpServices(): string[] {
    return readExpectedNames('HAPPY_APLUS_EXPECTED_MCP_SERVICES')
}

/**
 * 이 세션 뒤에 Saycode 커넥터 플랫폼이 있는지.
 *
 * 설정 URL 은 데몬이 소유해 주입하므로(injectMcpCallerGrant), 값이 있다는 것은
 * 게이트웨이가 붙은 세션이라는 뜻이다. 반대로 값이 없으면 커넥터가 하나도
 * 없는 순수 로컬 실행이며, 진단할 플랫폼 자체가 존재하지 않는다.
 * 기대 목록이 비어 있는 두 상태를 구분하는 데 쓴다.
 */
export function isConnectorPlatformConfigured(): boolean {
    return Boolean(process.env.HAPPY_APLUS_MCP_CONFIG_URL)
}

/**
 * 대화를 열 때 있던 MCP 중 세션 동안 지켜야 할 이름.
 *
 * 조직 등록 MCP 는 외부 URL 을 정적 헤더로 직접 호출하므로, 조직이 사용을
 * 중단해도 이미 세션에 들어온 엔트리는 계속 동작한다. 중단을 다음 대화부터
 * 적용하는 편이 살아있는 대화에서 도구가 통째로 사라지는 것보다 낫다.
 *
 * 커넥터는 제외한다. 재연결이 필요해진 커넥터는 게이트웨이가 거부하므로
 * 유지해봐야 죽은 툴만 남는다.
 */
export function resolveMcpFloorServerNames(
    sessionStartServers: AplusMcpServersMap,
    sessionStartConnectors: string[],
): string[] {
    const connectors = new Set(sessionStartConnectors)
    return Object.keys(sessionStartServers).filter((name) => !connectors.has(name)).sort()
}

async function readErrorCode(res: Response): Promise<string | undefined> {
    try {
        const body = (await res.json()) as { error?: unknown }
        return typeof body?.error === 'string' ? body.error : undefined
    } catch {
        return undefined
    }
}

function correlationValue(value: string | undefined): string | undefined {
    const normalized = value?.trim()
    return normalized && /^[A-Za-z0-9._:-]{1,128}$/.test(normalized) ? normalized : undefined
}

function connectorNames(value: unknown): string[] | null {
    if (!Array.isArray(value)) return null
    if (value.some((provider) => typeof provider !== 'string' || !/^[a-z0-9-]{1,64}$/.test(provider))) {
        return null
    }
    return [...new Set(value)].sort()
}

function missingMcpServices(value: unknown): MissingMcpService[] | null {
    if (!Array.isArray(value)) return null
    const missing: MissingMcpService[] = []
    for (const entry of value) {
        if (!entry || typeof entry !== 'object') return null
        const { name, reason } = entry as { name?: unknown; reason?: unknown }
        if (
            typeof name !== 'string'
            || !/^[a-z0-9-]{1,64}$/.test(name)
            || typeof reason !== 'string'
            || !/^[a-z0-9-]{1,64}$/.test(reason)
        ) {
            return null
        }
        missing.push({ name, reason })
    }
    return missing
}

export type AplusMcpConfigSnapshot = {
    result: AplusMcpServersFetchResult
    servers: AplusMcpServersMap
}

function snapshot(
    result: AplusMcpServersFetchResult,
    servers: AplusMcpServersMap = {},
): AplusMcpConfigSnapshot {
    return { result, servers }
}

export async function fetchAplusMcpConfigSnapshot(
    token: string,
    machineId: string,
    context: McpFetchContext = {},
): Promise<AplusMcpConfigSnapshot> {
    const requirements: { outcome?: OrgRequirementsFetchOutcome } = {}
    const integration: { body?: Record<string, unknown> } = {}
    const fetched = await fetchConfigSnapshot(token, machineId, context, requirements, integration)
    context.onRequirements?.(requirements.outcome ?? { kind: 'failed' })
    if (context.computerPolicyRecheck) return fetched
    // aplus-dev-studio-desktop specs/org-integration-control R8a — the account's integration rule rides on the same answer.
    // Without a config URL or machine there is no Studio to ask: nothing is recorded.
    const unasked = !fetched.result.ok && (fetched.result.reason === 'not-configured' || fetched.result.reason === 'missing-machine-id')
    const answer = integration.body ? { kind: 'response' as const, body: integration.body } : { kind: 'failed' as const }
    // aplus-dev-studio-desktop specs/org-control-org-scope R14 — the rules follow the conversation's organization.
    const conversation = { projectId: context.projectId, sessionId: context.sessionId }
    if (!unasked) recordIntegrationPolicy(token, answer, defaultIntegrationPolicyDir(), conversation)
    // aplus-dev-studio-desktop specs/org-input-control R13 — and its input control rule, read before every turn.
    if (!unasked) recordInputControlPolicy(token, answer, defaultInputControlPolicyDir(), conversation)
    if (fetched.result.ok) noteSaycodeMcpServerNames(Object.keys(fetched.servers))
    const configUrl = context.configUrl ?? process.env.HAPPY_APLUS_MCP_CONFIG_URL
    if (integration.body && configUrl) {
        noteIntegrationReportRequest(integration.body, { configUrl, token, machineId })
        noteInputControlReportTarget(integration.body, { configUrl, token, machineId })
    }
    return fetched
}

async function fetchConfigSnapshot(
    token: string,
    machineId: string,
    context: McpFetchContext,
    requirements: { outcome?: OrgRequirementsFetchOutcome },
    integration: { body?: Record<string, unknown> } = {},
): Promise<AplusMcpConfigSnapshot> {
    const configuredUrl = context.configUrl ?? process.env.HAPPY_APLUS_MCP_CONFIG_URL
    if (!configuredUrl) {
        logger.debug('[aplus] HAPPY_APLUS_MCP_CONFIG_URL 미설정 — aplus MCP 자동등록 skip')
        requirements.outcome = { kind: 'not-configured' }
        return snapshot({ ok: false, reason: 'not-configured', error: 'mcp-config URL is not configured' })
    }
    if (!machineId) {
        logger.debug('[aplus] machineId 없음 — aplus MCP 자동등록 skip')
        requirements.outcome = { kind: 'not-configured' }
        return snapshot({ ok: false, reason: 'missing-machine-id', error: 'machineId is missing' })
    }
    let configUrl: string
    try {
        const parsed = new URL(configuredUrl)
        if (context.projectId) parsed.searchParams.set('project_id', context.projectId)
        configUrl = parsed.toString()
    } catch {
        return snapshot({ ok: false, reason: 'not-configured', error: 'mcp-config URL is invalid' })
    }
    const callerGrant = context.callerGrant ?? readMcpCallerGrant()
    const expected = context.expectedConnectors ?? readExpectedConnectors()
    const sessionId = correlationValue(context.sessionId)
    const lifecycle = context.lifecycle
        ?? (process.env.HAPPY_APLUS_MCP_INITIAL_LIFECYCLE === 'resume' ? 'resume' : undefined)
        ?? (process.env.HAPPY_APLUS_MCP_INITIAL_LIFECYCLE === 'spawn' ? 'spawn' : undefined)

    for (let attempt = 0; attempt < 2; attempt++) {
        const proof = context.workMachineExecution
            && workMachineMcpHeaders(configUrl, context.workMachineExecution, context.sessionId)
        if (proof === null) return snapshot({ ok: false, reason: 'http-error', error: 'Work machine execution proof is unavailable for this MCP configuration URL' })
        const ctl = new AbortController()
        const timer = setTimeout(() => ctl.abort(), context.computerPolicyRecheck ? COMPUTER_RECHECK_TIMEOUT_MS : TIMEOUT_MS)
        try {
            // Carries the account token, the caller grant and the machine id: redirects stay within Studio's origin.
            const res = await fetchWithinOrigin(fetch, configUrl, {
                method: 'GET',
                ...(proof || context.computerPolicyRecheck ? { redirect: 'error' } : {}),
                headers: {
                    'Authorization': `Bearer ${proof?.['X-Aplus-Work-Machine-Execution'] ?? token}`,
                    'X-Aplus-Machine-Id': machineId,
                    ...(callerGrant ? { 'X-Aplus-Caller-Grant': callerGrant } : {}),
                    ...(expected.length > 0 ? { 'X-Aplus-Expected-Connectors': expected.join(',') } : {}),
                    ...(sessionId ? { 'X-Aplus-Session-Id': sessionId } : {}),
                    ...(lifecycle ? { 'X-Aplus-Mcp-Lifecycle': lifecycle } : {}),
                    ...(context.onRequirements ? { [ORG_REQUIREMENTS_VERSION_HEADER]: '1' } : {}),
                    ...proof,
                },
                signal: ctl.signal,
            })
            if (!res.ok) {
                // 5xx 는 일시적일 수 있다. 여기서 바로 포기하면 세션이 A+ MCP
                // 0개로 시작한다. 4xx 는 재시도해도 같은 답이므로 그대로 둔다.
                if (res.status >= 500 && !context.computerPolicyRecheck && attempt === 0) {
                    logger.debug(`[aplus] mcp-config 응답 ${res.status} — retry`)
                    continue
                }
                logger.debug(`[aplus] mcp-config 응답 ${res.status} — skip`)
                // grant 가 만료돼 거절되면 이 대화는 새로 켠 커넥터를 받지 못한 채 마지막 설정으로
                // 계속 돈다. 조용히 넘기지 않고 대화를 다시 시작하라고 알린다. 같은 error 는 기기 회수·
                // 접근 상실에도 오는데, 그때는 다시 시작해도 낫지 않으므로 실제로 만료된 grant 만 알린다.
                if (res.status === 403 && callerGrant && grantExpiresWithin(callerGrant, 0, Date.now())
                    && await readErrorCode(res) === INVALID_CALLER_GRANT_ERROR) {
                    reportMcpCallerGrantExpired(callerGrant)
                }
                return snapshot({ ok: false, reason: 'http-error', error: `mcp-config responded with ${res.status}` })
            }
            const body = (await res.json()) as {
                mcpServers?: AplusMcpServersMap
                browserViewerRouting?: { required?: unknown; viewerKey?: unknown }
                connectorReadiness?: { expected?: unknown }
                mcpReadiness?: { expected?: unknown; configured?: unknown; missing?: unknown }
                requirementsStatus?: unknown
                requirements?: unknown
            }
            if (body && typeof body === 'object') {
                integration.body = body as Record<string, unknown>
                const status = OrgRequirementsStatusSchema.safeParse(body.requirementsStatus)
                requirements.outcome = { kind: 'response', status: status.success ? status.data : undefined, requirements: body.requirements }
            }
            if (!body?.mcpServers || typeof body.mcpServers !== 'object') {
                logger.debug('[aplus] mcp-config 응답에 mcpServers 없음 — skip')
                return snapshot({ ok: false, reason: 'invalid-response', error: 'mcp-config response is invalid' })
            }
            if (context.computerPolicyRecheck) return snapshot({ ok: true, servers: body.mcpServers }, body.mcpServers)
            const keys = Object.keys(body.mcpServers)
            if (body.browserViewerRouting?.required === true) {
                process.env.HAPPY_BROWSER_VIEWER_SCOPE_REQUIRED = '1'
                const viewerKey = body.browserViewerRouting.viewerKey
                if (typeof viewerKey === 'string' && /^bv1_[A-Za-z0-9_-]{32}$/.test(viewerKey)) {
                    process.env.HAPPY_BROWSER_VIEWER_KEY = viewerKey
                } else {
                    delete process.env.HAPPY_BROWSER_VIEWER_KEY
                }
            } else {
                delete process.env.HAPPY_BROWSER_VIEWER_SCOPE_REQUIRED
                delete process.env.HAPPY_BROWSER_VIEWER_KEY
            }
            const authoritativeExpected = connectorNames(body.connectorReadiness?.expected)
            if (authoritativeExpected) {
                process.env.HAPPY_APLUS_EXPECTED_CONNECTORS = JSON.stringify(authoritativeExpected)
            }
            const authoritativeMcpExpected = connectorNames(body.mcpReadiness?.expected)
            const authoritativeMcpConfigured = connectorNames(body.mcpReadiness?.configured)
            const authoritativeMcpMissing = missingMcpServices(body.mcpReadiness?.missing)
            if (authoritativeMcpExpected) {
                process.env.HAPPY_APLUS_EXPECTED_MCP_SERVICES = JSON.stringify(authoritativeMcpExpected)
            }
            if (
                authoritativeMcpExpected
                && authoritativeMcpConfigured
                && authoritativeMcpMissing
                && authoritativeMcpMissing.length > 0
            ) {
                const missingNames = authoritativeMcpMissing.map(({ name }) => name)
                logger.debug(
                    `[aplus] MCP topology mismatch expected=${authoritativeMcpExpected.join(',')}`
                    + ` configured=${authoritativeMcpConfigured.join(',') || '(none)'}`
                    + ` missing=${missingNames.join(',')} attempt=${attempt + 1}`,
                )
                if (attempt === 0) continue
                return snapshot({
                    ok: false,
                    reason: 'mcp-config-missing',
                    error: `Expected MCP service configuration is missing: ${missingNames.join(', ')}`,
                    expected: authoritativeMcpExpected,
                    configured: authoritativeMcpConfigured,
                    missing: authoritativeMcpMissing,
                }, body.mcpServers)
            }
            const currentExpected = authoritativeExpected ?? expected
            const configured = currentExpected.filter((provider) => keys.includes(provider))
            const missing = currentExpected.filter((provider) => !configured.includes(provider))
            if (missing.length > 0) {
                logger.debug(
                    `[aplus] connector topology mismatch expected=${currentExpected.join(',')}`
                    + ` configured=${configured.join(',') || '(none)'}`
                    + ` missing=${missing.join(',')} attempt=${attempt + 1}`,
                )
                if (attempt === 0) continue
                return snapshot({
                    ok: false,
                    reason: 'connector-config-missing',
                    error: `Expected connector configuration is missing: ${missing.join(', ')}`,
                    expected: currentExpected,
                    configured,
                    missing,
                }, body.mcpServers)
            }
            logger.debug(`[aplus] mcp-config 받음 — 등록: ${keys.join(', ')}`)
            return snapshot({ ok: true, servers: body.mcpServers }, body.mcpServers)
        } catch {
            const timedOut = ctl.signal.aborted
            // timeout/네트워크 오류도 일시적이다. 한 번은 다시 시도한다.
            if (!context.computerPolicyRecheck && attempt === 0) {
                logger.debug(`[aplus] mcp-config fetch 실패 — retry: ${timedOut ? 'timeout' : 'network error'}`)
                continue
            }
            logger.debug(`[aplus] mcp-config fetch 실패 — skip: ${timedOut ? 'timeout' : 'network error'}`)
            return snapshot(timedOut
                ? { ok: false, reason: 'timeout', error: 'mcp-config request timed out' }
                : { ok: false, reason: 'network-error', error: 'mcp-config network request failed' })
        } finally {
            clearTimeout(timer)
        }
    }
    return snapshot({ ok: false, reason: 'invalid-response', error: 'mcp-config response is invalid' })
}

export async function fetchAplusMcpServersResult(
    token: string,
    machineId: string,
    context: McpFetchContext = {},
): Promise<AplusMcpServersFetchResult> {
    return (await fetchAplusMcpConfigSnapshot(token, machineId, context)).result
}

export async function fetchAplusMcpServers(token: string, machineId: string): Promise<AplusMcpServersMap> {
    return (await fetchAplusMcpConfigSnapshot(token, machineId)).servers
}

/**
 * The names of the servers `/api/me/mcp-config` would give a session started with `childEnv` — the
 * same URL (with its project) and caller grant the session process reads. For the daemon's
 * `launchMcpDropped` answer (launchMcpServers.ts): one attempt, no retry, and unlike the session
 * fetch above it writes nothing to `process.env`, which in the daemon is every later session's.
 * The body carries capability tokens; only its keys are read and nothing of it is logged.
 * `null` when there is nothing to ask or no usable answer.
 */
export async function fetchAplusMcpServerNames(
    childEnv: Record<string, string | undefined>,
    token: string,
    machineId: string | undefined,
): Promise<string[] | null> {
    const configUrl = childEnv.HAPPY_APLUS_MCP_CONFIG_URL
    if (!configUrl || !machineId) return null
    const callerGrant = childEnv.HAPPY_APLUS_MCP_CALLER_GRANT
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS)
    try {
        const res = await fetchWithinOrigin(fetch, configUrl, {
            method: 'GET',
            headers: {
                'Authorization': `Bearer ${token}`,
                'X-Aplus-Machine-Id': machineId,
                ...(callerGrant ? { 'X-Aplus-Caller-Grant': callerGrant } : {}),
            },
            signal: ctl.signal,
        })
        if (!res.ok) return null
        const body = await res.json() as { mcpServers?: unknown }
        return body?.mcpServers && typeof body.mcpServers === 'object' && !Array.isArray(body.mcpServers)
            ? Object.keys(body.mcpServers)
            : null
    } catch {
        return null
    } finally {
        clearTimeout(timer)
    }
}
