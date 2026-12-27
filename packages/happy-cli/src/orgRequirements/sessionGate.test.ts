import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentState } from '@/api/types';
import { createToolPolicyRuntime } from '@/toolPolicy/runtime';
import { createLiteRuntimeTurnGate, createSessionOrgRequirementsGate, liteRuntimeAgent } from './sessionGate';
import { ORG_SCOPE_HINT_ENV } from './gate';

const doc = (items: Record<string, unknown>) => ({ schemaVersion: 1, companyId: 'c1', revision: 2, modelPolicyUpdatedAt: null, issuedAt: 1, items });

function stubStudio(items: Record<string, unknown>, delay = 0) {
    vi.stubEnv('HAPPY_APLUS_MCP_CONFIG_URL', 'http://studio.test/api/me/mcp-config');
    const fetchMock = vi.fn(async () => {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        return new Response(JSON.stringify({ mcpServers: {}, requirementsStatus: 'ok', requirements: doc(items) }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
}

function session() {
    let state: AgentState = {};
    return { sessionId: 's1', updateAgentState: (update: (current: AgentState) => AgentState) => { state = update(state); }, state: () => state };
}

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('session gate assembly', () => {
    it('keeps opencode apart from an ACP agent Studio has no key for', () => {
        expect(liteRuntimeAgent('opencode')).toBe('opencode');
        expect(liteRuntimeAgent('grok')).toBe('grok');
        expect(liteRuntimeAgent('some-acp-agent')).toBe('acp');
    });

    it('makes no gate for a managed run or with the switch off, and still drops the project hint', () => {
        const env: NodeJS.ProcessEnv = { [ORG_SCOPE_HINT_ENV]: 'p1' };
        expect(createSessionOrgRequirementsGate({ agent: 'claude', credentials: null, machineId: 'm', session: session(), env })).toBeNull();
        expect(env[ORG_SCOPE_HINT_ENV]).toBeUndefined();
        expect(createSessionOrgRequirementsGate({ agent: 'claude', credentials: { token: 't' }, machineId: 'm', session: session(), env: { HAPPY_ORG_REQUIREMENTS: 'off' } })).toBeNull();
    });

    it('publishes the agentState field only once there is something to say', async () => {
        stubStudio({ 'permissions.mode': { kind: 'ceiling', max: 'default' } });
        const s = session();
        const org = createSessionOrgRequirementsGate({ agent: 'codex', credentials: { token: 't' }, machineId: 'm', session: s })!;
        expect(s.state()).toEqual({});
        await org.lookup();
        expect(s.state().orgRequirements).toEqual({ state: 'ok', revision: 2 });
    });

    it('preserves linked computer access across remote refresh and applies a new organization block', async () => {
        vi.stubEnv('HAPPY_APLUS_STUDIO_ORIGIN', 'https://studio.test');
        vi.stubEnv('HAPPY_APLUS_MCP_CONFIG_URL', 'https://studio.test/api/me/mcp-config');
        const workMachineExecution = { sessionId: 's1', token: () => 'wmx_test-proof' };
        const toolName = 'mcp__happy__local_tool_control';
        let requirements = doc({});
        const fetchMock = vi.fn(async (_url: unknown, init: RequestInit) => {
            const headers = new Headers(init.headers);
            if (headers.get('X-Aplus-Work-Machine-Execution') !== workMachineExecution.token()
                || headers.get('Authorization') !== `Bearer ${workMachineExecution.token()}`
                || headers.get('X-Aplus-Mcp-Lifecycle') !== 'requirements-refresh'
                || headers.get('X-Aplus-Session-Id') !== workMachineExecution.sessionId) {
                return new Response(null, { status: 403 });
            }
            return Response.json({ mcpServers: {}, requirementsStatus: 'ok', requirements });
        });
        vi.stubGlobal('fetch', fetchMock);
        const happyHomeDir = mkdtempSync(join(tmpdir(), 'remote-policy-refresh-'));
        vi.stubEnv('HAPPY_LESSON_DAEMON_HOME', happyHomeDir);
        const input = { agent: 'codex' as const, credentials: { token: 't' }, machineId: 'm', session: session(), workMachineExecution };
        const org = createSessionOrgRequirementsGate(input)!;
        org.gate.onRequirements({ kind: 'response', status: 'ok', requirements: doc({}) });
        const approve = vi.fn(async () => ({ approved: false, policyGrant: 'once' as const }));
        const runtime = createToolPolicyRuntime({
            happyHomeDir, sessionId: () => 's1', publishRecent: () => {},
            approver: () => ({ requestPolicyApproval: approve }), unattended: () => false, terminalPrompt: () => false,
            orgRules: () => org.gate.toolRules(), chromeScope: () => org.gate.confirmedScope(),
            grantTtlMs: null, rpc: { registerHandler: () => {} },
        });
        const snapshot = (windowId: number) => runtime.protectedAccess.run({
            toolName, binding: 's1',
            target: { tool: 'buzzni.computer-control', machine: 'm', generalControl: true },
            args: { action: 'run', extensionId: 'buzzni.computer-control', operation: 'snapshot', parameters: { windowId } },
        }, new AbortController().signal, async () => windowId);

        try {
            await expect(snapshot(1)).resolves.toBe(1);
            await org.lookup();
            await expect(snapshot(2)).resolves.toBe(2);
            expect(approve).not.toHaveBeenCalled();

            requirements = { ...doc({ 'tools.rules': { kind: 'rules', rules: [{ id: 'block-computer', tool: toolName, decision: 'blocked', since: 3 }] } }), revision: 3 };
            await org.lookup();
            await expect(snapshot(3)).rejects.toThrow('TOOL_ACCESS_POLICY_DENIED');
            expect(approve).not.toHaveBeenCalled();
        } finally {
            runtime.dispose();
            rmSync(happyHomeDir, { recursive: true, force: true });
        }
    });

    it('passes the verified plan model to the session gate without relaxing ordinary sessions', async () => {
        stubStudio({ 'ai.models': { kind: 'allowedSet', values: ['claude:claude-opus-5-5'], default: null, source: 'member' } });
        const planModel = 'deepseek/deepseek-v4.1-flash-eco';
        const input = { agent: 'claude' as const, credentials: { token: 't' }, machineId: 'm', session: session() };
        const plan = createSessionOrgRequirementsGate({ ...input, planModel })!;
        const ordinary = createSessionOrgRequirementsGate({ ...input, session: { ...session(), sessionId: 'ordinary' } })!;
        await plan.lookup();
        await ordinary.lookup();
        const turn = { permissionMode: 'default', model: planModel, modelOrigin: 'explicit' as const };
        expect(plan.gate.checkTurn(turn)).toMatchObject({ kind: 'run' });
        expect(ordinary.gate.checkTurn(turn)).toMatchObject({ kind: 'refuse' });
    });

    it('leaves an organization endpoint session model to its binding and still applies the ceiling', async () => {
        stubStudio({
            'ai.models': { kind: 'allowedSet', values: ['claude:claude-opus-5-5'], default: null, source: 'member' },
            'permissions.mode': { kind: 'ceiling', max: 'default' },
        });
        const input = { agent: 'claude' as const, credentials: { token: 't' }, machineId: 'm' };
        const modelBinding = `b1:e1:t1:3:snap1:${Buffer.from('deepseek/deepseek-v4.1-flash-eco').toString('base64url')}`;
        const endpoint = createSessionOrgRequirementsGate({ ...input, session: session(), env: { HAPPY_AI_AUTH_SOURCE: 'org-endpoint', HAPPY_AI_AUTH_ORG_ENDPOINT_BINDING: modelBinding } })!;
        const tiered = createSessionOrgRequirementsGate({ ...input, session: { ...session(), sessionId: 'tiered' }, env: { HAPPY_AI_AUTH_SOURCE: 'org-endpoint', HAPPY_AI_AUTH_ORG_ENDPOINT_BINDING: 'b1:e1:t1:3' } })!;
        const personal = createSessionOrgRequirementsGate({ ...input, session: { ...session(), sessionId: 'personal' }, env: { HAPPY_AI_AUTH_SOURCE: 'personal-endpoint' } })!;
        await endpoint.lookup();
        await tiered.lookup();
        await personal.lookup();
        const turn = { permissionMode: 'bypassPermissions', model: 'deepseek/deepseek-v4.1-flash-eco', modelOrigin: 'explicit' as const };
        const verdict = endpoint.gate.checkTurn(turn);
        expect(verdict).toMatchObject({ kind: 'run', permissionMode: 'default', modeClamped: true });
        expect(verdict).not.toHaveProperty('substituteModel');
        expect(endpoint.gate.modelAllowed('claude-sonnet-5-5')).toBe(true);
        // A manual tier endpoint folds an alias onto its tier model, and Studio checked no model policy for it.
        expect(tiered.gate.restrictsModels()).toBe(true);
        expect(tiered.gate.modelAllowed('sonnet')).toBe(false);
        expect(tiered.gate.checkTurn({ permissionMode: 'default', model: 'sonnet', modelOrigin: 'explicit' })).toMatchObject({ kind: 'refuse' });
        expect(personal.gate.restrictsModels()).toBe(true);
        expect(personal.gate.checkTurn(turn)).toMatchObject({ kind: 'refuse' });
    });

    it('leaves a personal endpoint outside the model list once an administrator allowed it, under every other requirement', async () => {
        const requirements = { ...doc({
            'ai.models': { kind: 'allowedSet', values: ['claude:claude-opus-5-5'], default: null, source: 'member' },
            'permissions.mode': { kind: 'ceiling', max: 'default' },
        }), personalEndpointsExempt: true };
        const fetchMock = stubStudio({});
        fetchMock.mockImplementation(async () => new Response(JSON.stringify({ mcpServers: {}, requirementsStatus: 'ok', requirements }), { status: 200 }));
        const input = { agent: 'claude' as const, credentials: { token: 't' }, machineId: 'm' };
        const binding = JSON.stringify({ endpointId: 'ep', generation: 1, issuer: 'https://studio.test', ownerUserId: 'a', machineId: 'm', name: '우리 집 서버', model: 'qwen', workspace: { personalChatId: 'chat' } });
        const gateFor = async (sessionId: string, env: NodeJS.ProcessEnv) => {
            const created = createSessionOrgRequirementsGate({ ...input, session: { ...session(), sessionId }, env })!;
            await created.lookup();
            return created.gate;
        };
        const personal = await gateFor('personal', { HAPPY_AI_AUTH_SOURCE: 'personal-endpoint', HAPPY_AI_AUTH_PERSONAL_ENDPOINT_BINDING: binding });
        const turn = { permissionMode: 'bypassPermissions', model: 'qwen', modelOrigin: 'explicit' as const };
        expect(personal.restrictsModels()).toBe(false);
        expect(personal.checkTurn(turn)).toMatchObject({ kind: 'run', permissionMode: 'default', modeClamped: true });
        // The exemption is for the person's own server only: an ordinary session, and one that merely names the source, keep the list.
        expect((await gateFor('ordinary', {})).checkTurn(turn)).toMatchObject({ kind: 'refuse' });
        expect((await gateFor('unbound', { HAPPY_AI_AUTH_SOURCE: 'personal-endpoint' })).checkTurn(turn)).toMatchObject({ kind: 'refuse' });
    });
});

describe('runtimes without a ceiling or tool-rule gate (R10.7)', () => {
    it('runs every turn as before without an organization gate', async () => {
        await expect(createLiteRuntimeTurnGate(null)({ model: 'gemini-2.5-pro' })).resolves.toEqual({ kind: 'run' });
    });

    it('refuses every turn while a ceiling applies, after waiting for the first lookup', async () => {
        const fetchMock = stubStudio({ 'permissions.mode': { kind: 'ceiling', max: 'acceptEdits' } }, 20);
        const org = createSessionOrgRequirementsGate({ agent: 'gemini', credentials: { token: 't' }, machineId: 'm', session: session() });
        const turn = createLiteRuntimeTurnGate(org);
        await expect(turn({ model: 'gemini-2.5-pro' })).resolves.toMatchObject({ kind: 'refuse', message: expect.stringContaining('지킬 수 없어') });
        await expect(turn({})).resolves.toMatchObject({ kind: 'refuse' });
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('judges only the model when nothing else applies', async () => {
        stubStudio({ 'ai.models': { kind: 'allowedSet', values: ['gemini:gemini-2.5-flash', 'grok:*'], default: null, source: 'organization' } });
        const gemini = createLiteRuntimeTurnGate(createSessionOrgRequirementsGate({ agent: 'gemini', credentials: { token: 't' }, machineId: 'm', session: session() }));
        await expect(gemini({ model: 'gemini-2.5-pro' })).resolves.toMatchObject({ kind: 'refuse' });
        await expect(gemini({ model: 'gemini-2.5-flash' })).resolves.toEqual({ kind: 'run' });
        await expect(gemini({})).resolves.toEqual({ kind: 'run', substituteModel: 'gemini-2.5-flash' });
        const grok = createLiteRuntimeTurnGate(createSessionOrgRequirementsGate({ agent: 'grok', credentials: { token: 't' }, machineId: 'm', session: session() }));
        await expect(grok({})).resolves.toEqual({ kind: 'run' });
    });
});
