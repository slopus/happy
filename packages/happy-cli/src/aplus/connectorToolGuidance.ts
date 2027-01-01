import type { IntegrationRule } from '@/integrationPolicy/rule';

const INTERNAL_MCP_SERVERS = new Set(['happy', 'aplus-common', 'aplus-company']);

export function listExpectedMcpServices(input: {
    expectedConnectors: string[];
    expectedMcpServices: string[];
    configuredServerNames: string[];
    integrationRule?: IntegrationRule | null;
}): string[] {
    // The spawn named these; the organization may have stopped allowing one since. Both lists can name a connector.
    const disallowed = new Set(input.expectedConnectors.filter((name) => !connectorAllowed(input.integrationRule, name)));
    return [...new Set([
        ...[...input.expectedConnectors, ...input.expectedMcpServices].filter((name) => !disallowed.has(name)),
        ...input.configuredServerNames,
    ].filter((name) => (
        /^[a-z0-9-]{1,64}$/.test(name) && !INTERNAL_MCP_SERVERS.has(name)
    )))].sort();
}

function connectorAllowed(rule: IntegrationRule | null | undefined, name: string): boolean {
    if (!rule) return true;
    return name.startsWith('custom-') ? rule.customMcp : rule.allowed.has(`connector:${name}`);
}

/**
 * aplus-dev-studio-desktop specs/org-integration-control R39 — the server leaves a connector the organization does not
 * allow out of the session without saying so, and the rest of this guidance has the model report a missing service as a
 * connection problem: it told people to reconnect a service their organization had turned off.
 */
function integrationPolicyGuidance(rule: IntegrationRule | null | undefined): string {
    if (!rule) return '';
    const allowed = [...rule.allowed].filter((key) => key.startsWith('connector:')).map((key) => key.slice('connector:'.length)).sort();
    return [
        `The user's organization controls which service connectors Saycode can use. Connectors it allows: ${allowed.join(', ') || 'none'}.`,
        `Custom MCP connectors the user added: ${rule.customMcp ? 'allowed' : 'not allowed'}.`,
        'This does not cover GitHub, GitLab, MCP servers the organization registered, or any service whose tools are present in this session.',
        'Any other service connector is not allowed by the organization, even if it was expected or worked earlier in this conversation.',
        'When the user asks to use one, say that their organization has not allowed it and that they need to ask an organization administrator to allow it.',
        'Where the Connectors screen in Saycode offers an "연동 요청" (Request) button next to that connector, they can send the request to the administrator there.',
        'It is not a connection problem: do not say it was disconnected, and do not tell the user to connect or reconnect it.',
    ].join(' ');
}

/** For a provider whose prompt was fixed under `launched`: what to tell it when the rule is a different one now. */
export function integrationPolicyChangeGuidance(launched: IntegrationRule | null, current: IntegrationRule | null): string | undefined {
    const guidance = integrationPolicyGuidance(current);
    if (guidance === integrationPolicyGuidance(launched)) return undefined;
    return guidance
        ? `The organization's connector rule changed after this conversation started; this replaces the earlier one. ${guidance}`
        : 'The organization no longer controls which service connectors Saycode can use; an earlier statement that one is not allowed no longer applies.';
}

export function buildConnectorToolGuidance(
    expectedServices: string[],
    options?: { connectorPlatformConfigured?: boolean; integrationRule?: IntegrationRule | null },
): string {
    // 기대 목록이 빈 경우는 두 가지다: (a) 커넥터 플랫폼이 붙어 있는데 인벤토리를
    // 확정하지 못한 세션, (b) 커넥터 플랫폼 자체가 없는 순수 로컬 실행. (b) 에는
    // 진단할 게이트웨이가 없으므로 커넥터 복구 지침을 넣지 않는다. 넣으면 로컬
    // 세션이 "연동이 없다" 대신 "플랫폼 장애"를 보고하게 되고, 이 블록은
    // operational 로 분류돼 saycodeSystemPromptEnabled:false 로도 제거되지 않는다.
    if (expectedServices.length === 0 && options?.connectorPlatformConfigured !== true) return '';
    return [
        expectedServices.length > 0
            ? `Saycode expects these connected MCP services in this session: ${expectedServices.join(', ')}.`
            : 'No expected Saycode MCP services are listed here; this does not establish that no services are connected.',
        'Before saying a service is unavailable or choosing a browser fallback, perform deferred MCP tool discovery for that service.',
        'If an expected service is absent or unusable, report an MCP configuration, authentication, or runtime problem.',
        'Use only Saycode connector gateway state for that diagnosis; a same-named claude.ai connector is a different integration and is not evidence about Saycode authentication.',
        'A separate OpenAI or ChatGPT plugin catalog reporting installed: false is not evidence that a Saycode connector is disconnected; do not recommend plugin installation to repair Saycode caller authentication.',
        'Do not recommend claude.ai connector reauthorization as a fix unless the user explicitly asked about that separate integration.',
        'Do not claim that the integration is unsupported solely because its tools are not currently visible.',
        integrationPolicyGuidance(options?.integrationRule),
        // `listExpectedMcpServices` already left out what the rule turned off: an absent one of these did fail to load.
        options?.integrationRule && expectedServices.length > 0
            ? 'The rule blocks none of the expected services listed above; if one of those is absent, it is a configuration, authentication, or runtime problem.'
            : '',
    ].filter(Boolean).join(' ');
}
