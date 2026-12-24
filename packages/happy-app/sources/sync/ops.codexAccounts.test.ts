import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { machineRPC, getCredentials, ensureSessionHydrated } = vi.hoisted(() => ({
    machineRPC: vi.fn(), getCredentials: vi.fn(), ensureSessionHydrated: vi.fn(),
}));
vi.mock('./apiSocket', () => ({ apiSocket: { machineRPC }, getHappyClientId: () => 'web' }));
vi.mock('./serverConfig', () => ({ getServerUrl: () => 'https://test' }));
vi.mock('./sync', () => ({ sync: { ensureSessionHydrated } }));
vi.mock('@/auth/tokenStorage', () => ({ TokenStorage: { getCredentials } }));
import { codexListRewindPoints, forkAndSpawn, machineLaunchStewardBot, machineResumeSession, machineSpawnNewSession, machineStartGoalPreviewChat } from './ops';

let grants: string[];
let requests: { url: string; body: unknown }[];
beforeEach(() => {
    grants = []; requests = [];
    getCredentials.mockReset().mockResolvedValue({ token: 'paws-bearer', secret: 'paws-secret' });
    ensureSessionHydrated.mockReset().mockResolvedValue(true);
    machineRPC.mockReset().mockResolvedValue({ type: 'success', sessionId: 'paws-new' });
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        requests.push({ url, body: JSON.parse(init.body as string) });
        const grant = String.fromCharCode(97 + grants.length).repeat(43);
        grants.push(grant);
        return new Response(JSON.stringify({ grant, expiresAt: '2026-09-11T00:01:00Z',
            profile: { id: '00000000-0000-4000-8000-000000000001', displayName: 'Work', credentialVersion: 1 } }));
    });
});
afterEach(() => vi.unstubAllGlobals());

describe('transparent Codex grants', () => {
    it('does not resume after its Web owner disconnects during credential preparation', async () => {
        let current = true;
        vi.stubGlobal('fetch', async () => { current = false; return Response.json({ grant: 'a'.repeat(43), expiresAt: '2026-09-11T00:01:00Z', profile: { id: '00000000-0000-4000-8000-000000000001', displayName: 'Work', credentialVersion: 1 } }); });
        const result = await machineResumeSession({ machineId: 'm1', sessionId: 's1', agent: 'codex', isCurrent: () => current } as any);
        expect(result).toMatchObject({ type: 'error' });
        expect(machineRPC).not.toHaveBeenCalled();
    });

    it.each([null, '00000000-0000-4000-8000-000000000002'])('rejects a changed connection before RPC (expected %s)', async (expectedCodexAccountProfileId) => {
        expect(await machineSpawnNewSession({ machineId: 'm1', directory: '/repo', agent: 'codex', expectedCodexAccountProfileId }))
            .toMatchObject({ type: 'error', codexAccountErrorCode: 'binding-version-conflict' });
        expect(machineRPC).not.toHaveBeenCalled();
    });

    it('does not fall back to native after the selected account is unbound', async () => {
        vi.stubGlobal('fetch', async () => Response.json({ error: 'codex-account-unbound' }, { status: 409 }));
        expect(await machineSpawnNewSession({ machineId: 'm1', directory: '/repo', agent: 'codex',
            expectedCodexAccountProfileId: '00000000-0000-4000-8000-000000000001' }))
            .toMatchObject({ type: 'error', codexAccountErrorCode: 'binding-version-conflict' });
        expect(machineRPC).not.toHaveBeenCalled();
    });

    it('starts on the matching selected account without forwarding the expected scope to the daemon', async () => {
        expect(await machineSpawnNewSession({ machineId: 'm1', directory: '/repo', agent: 'codex',
            expectedCodexAccountProfileId: '00000000-0000-4000-8000-000000000001' }))
            .toEqual({ type: 'success', sessionId: 'paws-new' });
        expect(machineRPC.mock.calls[0][2]).not.toHaveProperty('expectedCodexAccountProfileId');
        expect(machineRPC.mock.calls[0][2].codexSessionGrant).toBe('a'.repeat(43));
    });

    it('starts on the matching selected native connection without a grant', async () => {
        vi.stubGlobal('fetch', async () => Response.json({ error: 'codex-account-unbound' }, { status: 409 }));
        expect(await machineSpawnNewSession({ machineId: 'm1', directory: '/repo', agent: 'codex', expectedCodexAccountProfileId: null }))
            .toEqual({ type: 'success', sessionId: 'paws-new' });
        expect(machineRPC.mock.calls[0][2]).not.toHaveProperty('codexSessionGrant');
    });
    it('uses the full startup RPC for native Magpie without acquiring a ChatGPT grant', async () => {
        const magpieModel = 'openrouter/google/gemini-4-argon';
        expect(await machineSpawnNewSession({ machineId: 'm1', directory: '/repo', agent: 'codex',
            expectedCodexAccountProfileId: null, magpieModel })).toEqual({ type: 'success', sessionId: 'paws-new' });
        expect(requests).toEqual([]);
        expect(machineRPC.mock.calls[0][1]).toBe('spawn-happy-session');
        expect(machineRPC.mock.calls[0][2]).toMatchObject({ model: { connection: 'magpie', id: magpieModel }, agent: 'codex' });
        expect(machineRPC.mock.calls[0][2]).not.toHaveProperty('codexSessionGrant');
    });

    it('rejects retired Personal launches and resumes before authorization or RPC', async () => {
        expect(await machineSpawnNewSession({ machineId: 'm1', directory: '/repo', agent: 'personal' as any, resumeCodexThreadId: 'misleading' }))
            .toEqual({ type: 'error', errorMessage: 'personal-agent-retired' });
        expect(await machineResumeSession({ machineId: 'm1', sessionId: 'old', agent: 'personal' }))
            .toEqual({ type: 'error', errorMessage: 'personal-agent-retired' });
        expect(machineRPC).not.toHaveBeenCalled();
        expect(getCredentials).not.toHaveBeenCalled();
        expect(requests).toEqual([]);
    });
    it('uses the same machine-bound authorization for a preview empty chat without sending task text', async () => {
        await machineStartGoalPreviewChat('m1', { featurePath: '/archive', taskId: 'task', requestId: 'open-once', agent: 'codex' });
        expect(requests).toEqual([{ url: 'https://test/v1/codex-session-grants', body: { machineId: 'm1' } }]);
        expect(machineRPC).toHaveBeenCalledExactlyOnceWith('m1', 'previewGoalTaskLaunch', {
            featurePath: '/archive', taskId: 'task', requestId: 'open-once', agent: 'codex', action: 'chat', codexSessionGrant: 'a'.repeat(43),
        }, expect.any(Object));
    });
    it('distinguishes a lost startup response from an explicit rejection', async () => {
        machineRPC.mockRejectedValueOnce(new Error('operation has timed out'));
        expect(await machineSpawnNewSession({ machineId: 'm1', directory: '/repo', agent: 'codex' }))
            .toMatchObject({ type: 'error', outcomeUnknown: true });
        machineRPC.mockResolvedValueOnce({ type: 'error', errorMessage: 'directory unavailable' });
        const rejected = await machineSpawnNewSession({ machineId: 'm1', directory: '/repo', agent: 'codex' });
        expect(rejected).toEqual({ type: 'error', errorMessage: 'directory unavailable' });
    });

    it('obtains fresh grants for new, retry and native-resume spawns without an account selector', async () => {
        await machineSpawnNewSession({ machineId: 'm1', directory: '/repo', agent: 'codex', token: 'legacy-secret' });
        await machineSpawnNewSession({ machineId: 'm1', directory: '/repo', agent: 'codex', approvedNewDirectoryCreation: true });
        await machineSpawnNewSession({ machineId: 'm1', directory: '/repo', agent: 'codex', resumeCodexThreadId: 't1', parentSessionId: 's1' });
        expect(requests).toEqual(Array(3).fill({ url: 'https://test/v1/codex-session-grants', body: { machineId: 'm1' } }));
        expect(machineRPC.mock.calls.map((call) => call[2].codexSessionGrant)).toEqual(['a'.repeat(43), 'b'.repeat(43), 'c'.repeat(43)]);
        expect(machineRPC.mock.calls.every((call) => !('token' in call[2]) && !('profileId' in call[2]))).toBe(true);
    });

    it('requests a new machine-bound grant on each Codex session resume', async () => {
        for (let i = 0; i < 2; i++) await machineResumeSession({ machineId: 'm1', sessionId: 's1', agent: 'codex', effort: 'xhigh' });
        expect(requests).toHaveLength(2);
        expect(machineRPC.mock.calls.map((call) => call[2])).toEqual([
            { sessionId: 's1', effort: 'xhigh', codexSessionGrant: 'a'.repeat(43) },
            { sessionId: 's1', effort: 'xhigh', codexSessionGrant: 'b'.repeat(43) },
        ]);
    });

    it.each(['claude', 'gemini', 'opencode', 'openclaw'] as const)('never requests a grant for %s spawn or resume', async (agent) => {
        await machineSpawnNewSession({ machineId: 'm1', directory: '/repo', agent, token: 'existing-agent-token' });
        await machineResumeSession({ machineId: 'm1', sessionId: 's1', agent });
        expect(requests).toHaveLength(0);
        expect(getCredentials).not.toHaveBeenCalled();
        expect(machineRPC.mock.calls[0][2].token).toBe('existing-agent-token');
        expect(machineRPC.mock.calls.every((call) => !('codexSessionGrant' in call[2]))).toBe(true);
    });

    it.each([{}, { cutAfterItemId: 'item-1' }, { cutAfterItemId: 'item-1', retainSelectedTurn: true }])(
        'hands off explicit source history and mints a grant only for the final fork/duplicate spawn (%j)', async (options) => {
            machineRPC.mockImplementation(async (_machine, method) => {
                if (method === 'spawn-happy-session') return { type: 'success', sessionId: 's2' };
                expect(requests).toHaveLength(0);
                return { type: 'success', newCodexThreadId: 't2' };
            });
            expect(await forkAndSpawn({ kind: 'codex', machineId: 'm1', sessionId: 's1', directory: '/repo', codexThreadId: 't1' }, options))
                .toEqual({ type: 'success', sessionId: 's2' });
            expect(machineRPC.mock.calls[0][2]).toMatchObject({ sourceSessionId: 's1', codexThreadId: 't1' });
            expect(machineRPC.mock.calls[1][2]).toMatchObject({ parentSessionId: 's1', resumeCodexThreadId: 't2', codexSessionGrant: 'a'.repeat(43) });
            expect(requests).toHaveLength(1);
        },
    );

    it('lists rewind points using the explicit source audit without acquiring credentials', async () => {
        machineRPC.mockResolvedValue({ type: 'success', points: [] });
        await codexListRewindPoints({ machineId: 'm1', directory: '/repo', sourceSessionId: 's1', codexThreadId: 't1' });
        expect(machineRPC.mock.calls[0][2]).toMatchObject({ sourceSessionId: 's1', codexThreadId: 't1' });
        expect(requests).toHaveLength(0);
    });

    it.each(['codex-account-unavailable', 'profile-not-found'])('blocks RPC on bound-account error %s and keeps safe machine/RPC context', async (error) => {
        vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error, auth: 'must-not-escape' }), { status: 409 }));
        for (const result of [
            await machineSpawnNewSession({ machineId: 'm1', directory: '/repo', agent: 'codex' }),
            await machineResumeSession({ machineId: 'm1', sessionId: 's1', agent: 'codex' }),
        ]) {
            expect(result).toMatchObject({ type: 'error', errorMessage: expect.stringContaining('m1') });
            expect(JSON.stringify(result)).toContain('happy-session');
            expect(JSON.stringify(result)).not.toContain('must-not-escape');
        }
        expect(machineRPC).not.toHaveBeenCalled();
    });

    it('uses local machine Codex when no account is bound', async () => {
        vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: 'codex-account-unbound' }), { status: 409 }));
        const result = await machineSpawnNewSession({ machineId: 'm1', directory: '/repo', agent: 'codex' });
        expect(result).toEqual({ type: 'success', sessionId: 'paws-new' });
        expect(machineRPC).toHaveBeenCalledWith('m1', 'spawn-happy-session', expect.not.objectContaining({ codexSessionGrant: expect.anything() }), expect.anything());
    });

    it('uses local machine Codex when the app is signed out', async () => {
        getCredentials.mockResolvedValue(null);
        expect(await machineSpawnNewSession({ machineId: 'm1', directory: '/repo', agent: 'codex' }))
            .toEqual({ type: 'success', sessionId: 'paws-new' });
        expect(requests).toHaveLength(0);
        expect(machineRPC).toHaveBeenCalledWith('m1', 'spawn-happy-session', expect.not.objectContaining({ codexSessionGrant: expect.anything() }), expect.anything());
    });

    it.each(['throw', 'envelope'])('redacts the one-time grant from %s RPC errors', async (mode) => {
        machineRPC.mockImplementation(async () => {
            const message = `RPC rejected grant ${'a'.repeat(43)}`;
            if (mode === 'throw') throw new Error(message);
            return { error: message };
        });
        const result = await machineSpawnNewSession({ machineId: 'm1', directory: '/repo', agent: 'codex' });
        expect(result).toMatchObject({ type: 'error', errorMessage: expect.stringContaining('RPC rejected') });
        expect(JSON.stringify(result)).not.toContain('a'.repeat(43));
    });

    it('resolves omitted Steward Bot defaultAgent from daemon config for Codex grants without overriding agent', async () => {
        const makeBotConfigResponse = (defaultAgent: 'codex' | 'antigravity') => ({
            success: true,
            botId: 'custom-qa',
            scope: 'global',
            avatar: 'bug',
            initialized: true,
            scopePath: '/tmp/bots/custom-qa',
            soulPath: '/tmp/bots/custom-qa/.steward/SOUL.md',
            memoryPath: '/tmp/bots/custom-qa/.steward/MEMORY.md',
            profilePath: '/tmp/bots/custom-qa/.steward/profile.json',
            profile: {
                version: 1,
                name: 'QA Bot',
                templateId: 'blank',
                defaultAgent,
                avatar: 'bug',
                proactivePush: true,
                createdAt: 1000,
                updatedAt: 1000,
            },
            soul: '# SOUL',
            memory: '# MEMORY',
            revision: 'rev-1',
        });
        const makeLaunchOk = (defaultAgent: 'codex' | 'antigravity') => ({
            success: true,
            sessionId: `sess-${defaultAgent}`,
            bot: {
                botId: 'custom-qa',
                scope: 'global',
                name: 'QA Bot',
                avatar: 'bug',
                templateId: 'blank',
                defaultAgent,
                scopePath: '/tmp/bots/custom-qa',
                proactivePush: true,
                initialized: true,
                updatedAt: 1000,
            },
        });

        // 1. Codex defaultAgent on disk -> acquires fresh grant and pins authoritative agent (closing TOCTOU).
        machineRPC
            .mockResolvedValueOnce(makeBotConfigResponse('codex'))
            .mockResolvedValueOnce(makeLaunchOk('codex'));
        const codexRes = await machineLaunchStewardBot('m1', { botId: 'custom-qa', requestId: 'req-1' });
        expect(codexRes).toMatchObject({ success: true, sessionId: 'sess-codex' });
        expect(requests).toEqual([{ url: 'https://test/v1/codex-session-grants', body: { machineId: 'm1' } }]);
        expect(machineRPC.mock.calls[1][1]).toBe('stewardBotLaunch');
        expect(machineRPC.mock.calls[1][2]).toEqual({
            botId: 'custom-qa',
            requestId: 'req-1',
            agent: 'codex',
            codexSessionGrant: 'a'.repeat(43),
        });

        // 2. Antigravity defaultAgent on disk -> skips Codex grant and pins agent='antigravity' (blocks TOCTOU flip to ungranted codex).
        requests = [];
        machineRPC.mockReset()
            .mockResolvedValueOnce(makeBotConfigResponse('antigravity'))
            .mockResolvedValueOnce(makeLaunchOk('antigravity'));
        const agyRes = await machineLaunchStewardBot('m1', { botId: 'custom-qa', requestId: 'req-2' });
        expect(agyRes).toMatchObject({ success: true, sessionId: 'sess-antigravity' });
        expect(requests).toEqual([]);
        expect(machineRPC.mock.calls[1][2]).toEqual({ botId: 'custom-qa', requestId: 'req-2', agent: 'antigravity' });
        expect(machineRPC.mock.calls[1][2]).not.toHaveProperty('codexSessionGrant');

        // 3. Codex defaultAgent on disk + unbound machine -> proceeds without grant (local machine Codex fallback).
        grants = [];
        requests = [];
        machineRPC.mockReset()
            .mockResolvedValueOnce(makeBotConfigResponse('codex'))
            .mockResolvedValueOnce(makeLaunchOk('codex'));
        vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: 'codex-account-unbound' }), { status: 409 }));
        const unboundRes = await machineLaunchStewardBot('m1', { botId: 'custom-qa', requestId: 'req-unbound' });
        expect(unboundRes).toMatchObject({ success: true, sessionId: 'sess-codex' });
        expect(machineRPC.mock.calls[1][2]).toEqual({ botId: 'custom-qa', requestId: 'req-unbound', agent: 'codex' });
        expect(machineRPC.mock.calls[1][2]).not.toHaveProperty('codexSessionGrant');

        // 4. Codex defaultAgent on disk + revoked managed account -> fails closed instead of silent fallback.
        machineRPC.mockReset().mockResolvedValueOnce(makeBotConfigResponse('codex'));
        vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: 'codex-account-unavailable' }), { status: 409 }));
        const blockedRes = await machineLaunchStewardBot('m1', { botId: 'custom-qa', requestId: 'req-3' });
        expect(blockedRes).toMatchObject({ success: false });
        expect(machineRPC).toHaveBeenCalledTimes(1);

        // 5. stewardBotConfigRead failure -> fails closed and does NOT call stewardBotLaunch without grant check.
        machineRPC.mockReset().mockResolvedValueOnce({ success: false, code: 'INVALID', error: 'config timeout' });
        const failedConfigRes = await machineLaunchStewardBot('m1', { botId: 'custom-qa', requestId: 'req-4' });
        expect(failedConfigRes).toEqual({ success: false, error: 'config timeout' });
        expect(machineRPC).toHaveBeenCalledTimes(1);

        // 6. Explicit agent or pre-supplied grant skips extra stewardBotConfigRead RPC and redacts grant on launch error.
        grants = [];
        requests = [];
        vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
            requests.push({ url, body: JSON.parse(init.body as string) });
            const grant = 'z'.repeat(43);
            return new Response(JSON.stringify({ grant, expiresAt: '2026-09-11T00:01:00Z',
                profile: { id: '00000000-0000-4000-8000-000000000001', displayName: 'Work', credentialVersion: 1 } }));
        });
        machineRPC.mockReset().mockRejectedValueOnce(new Error(`launch failed with ${'z'.repeat(43)}`));
        const redactedRes = await machineLaunchStewardBot('m1', { botId: 'custom-qa', requestId: 'req-5', agent: 'codex' });
        expect(redactedRes).toEqual({ success: false, error: 'launch failed with [redacted]' });
        expect(machineRPC).toHaveBeenCalledTimes(1);
        expect(machineRPC.mock.calls[0][1]).toBe('stewardBotLaunch');
    });
});
