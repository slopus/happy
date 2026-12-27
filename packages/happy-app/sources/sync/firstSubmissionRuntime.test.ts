import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { machineRPC, alert, confirm, push, hydrate, applyAssociations, send, project } = vi.hoisted(() => ({
    machineRPC: vi.fn(), alert: vi.fn(), confirm: vi.fn(), push: vi.fn(), hydrate: vi.fn(), applyAssociations: vi.fn(), send: vi.fn(), project: vi.fn(),
}));
vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000002' }));
vi.mock('./apiSocket', () => ({ apiSocket: { machineRPC }, getHappyClientId: () => 'web' }));
vi.mock('./serverConfig', () => ({ getServerUrl: () => 'https://test' }));
vi.mock('@/auth/tokenStorage', () => ({ TokenStorage: { getCredentials: async () => ({ token: 'bearer', secret: 'secret' }) } }));
vi.mock('./sync', () => ({ sync: { sendMessage: send, awaitLocalMessageProjection: project } }));
vi.mock('./ensureSessionHydratedWithRetry', () => ({ ensureSessionHydratedWithRetry: hydrate }));
vi.mock('./sessionAssociations', () => ({ applyPendingSessionAssociations: applyAssociations }));
vi.mock('./storage', () => ({ storage: { getState: () => ({
    machines: { 'machine-1': { id: 'machine-1', metadata: { homeDir: '/Users/test', happyHomeDir: '/Users/test/.happy' } } },
    sessions: { 'session-1': { metadata: { machineId: 'machine-1', path: '/repo' } } },
}) } }));
vi.mock('@/hooks/useSpawnSession', () => ({ configureSpawnedSession: vi.fn() }));
vi.mock('@/modal', () => ({ Modal: { alert, confirm } }));
vi.mock('expo-router', () => ({ router: { push } }));
vi.mock('@/text', async () => { const { en } = await import('@/text/_default'); return { t: (key: string) => key.startsWith('codexAccounts.')
    ? key.split('.').reduce((value: any, part) => value?.[part], en) : key }; });
vi.mock('./sessionStartupTrace', () => ({ traceStartup: vi.fn() }));
vi.mock('./sessionStartupTraceRuntime', () => ({ sessionStartupTraceRuntime: { begin: vi.fn(), bindSession: vi.fn() } }));

import { MMKV } from '@/persistence/deviceStorage';
import { firstSubmission } from './firstSubmissionRuntime';
import { clearFirstSubmissionScope, setFirstSubmissionScope } from './firstSubmissionScope';

const input = { text: 'hello', prompt: 'hello', machineId: 'machine-1', path: '/repo',
    agent: 'codex' as const, worktreeKey: null, attachments: [] };
let saved: Map<string, string>;
let writeSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
    writeSpy = vi.spyOn(MMKV.prototype, 'set');
    saved = new Map();
    vi.stubGlobal('localStorage', {
        getItem: (key: string) => saved.get(key) ?? null,
        setItem: (key: string, value: string) => saved.set(key, value),
    });
    machineRPC.mockReset(); alert.mockReset(); confirm.mockReset(); push.mockReset();
    hydrate.mockReset().mockResolvedValue(true); applyAssociations.mockReset().mockResolvedValue(undefined);
    send.mockReset().mockResolvedValue({ type: 'queued', sessionId: 'session-1', localIds: ['local-1'] });
    project.mockReset().mockResolvedValue(true);
    confirm.mockResolvedValue(true);
    setFirstSubmissionScope('account/server', 'https://test');
});
afterEach(() => { clearFirstSubmissionScope(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('first submission launch errors', () => {
    it('awaits both associations before queueing and retries a failed save on the already spawned session', async () => {
        machineRPC.mockResolvedValue({ type: 'success', sessionId: 'session-1' });
        applyAssociations.mockRejectedValueOnce(new Error('metadata-save-failed'));
        const accepted = vi.fn();
        const associations = { goal: { kind: 'project' as const, projectPath: '/goals/paws', featurePath: '/goals/paws', title: 'Paws', projectTitle: 'Paws' },
            films: [{ projectId: 'film-1', projectPath: '/films/demo', title: 'Demo' }] };
        expect(await firstSubmission.submit({ ...input, agent: 'claude', associations }, { images: [], accepted })).toBe(false);
        expect(applyAssociations).toHaveBeenCalledWith('session-1', { machineId: 'machine-1', path: '/repo', associations });
        expect(send).not.toHaveBeenCalled(); expect(accepted).not.toHaveBeenCalled();
        expect(firstSubmission.getSnapshot()).toMatchObject({ sessionId: 'session-1', retry: 'hydrate', associations });
        expect(await firstSubmission.retry()).toBe(true);
        expect(machineRPC).toHaveBeenCalledOnce(); expect(applyAssociations).toHaveBeenCalledTimes(2);
        expect(send).toHaveBeenCalledOnce(); expect(accepted).toHaveBeenCalledOnce();
    });

    it('does not queue an old account submission when account ownership changes during association saving', async () => {
        machineRPC.mockResolvedValue({ type: 'success', sessionId: 'session-1' });
        let resolve!: () => void;
        applyAssociations.mockImplementationOnce(() => new Promise<void>(done => { resolve = done; }));
        const associations = { goal: null, films: [{ projectId: 'film-1', projectPath: '/films/demo', title: 'Demo' }] };
        const accepted = vi.fn();
        const pending = firstSubmission.submit({ ...input, agent: 'claude', associations }, { images: [], accepted });
        await vi.waitFor(() => expect(applyAssociations).toHaveBeenCalledOnce());
        setFirstSubmissionScope('other-account/server', 'https://test'); resolve();
        expect(await pending).toBe(false);
        expect(send).not.toHaveBeenCalled(); expect(accepted).not.toHaveBeenCalled();
        expect(firstSubmission.getSnapshot()).toBeNull();
    });

    it('keeps an empty Home choice from suppressing automatic Goal First association', async () => {
        machineRPC.mockResolvedValue({ type: 'success', sessionId: 'session-1' });
        expect(await firstSubmission.submit({ ...input, agent: 'claude', associations: { goal: null, films: [] } }, { images: [] })).toBe(true);
        expect(applyAssociations).not.toHaveBeenCalled(); expect(send).toHaveBeenCalledOnce();
    });
    it('carries the selected native connection through durable submission and rejects a new account binding', async () => {
        vi.stubGlobal('fetch', async () => Response.json({ grant: 'a'.repeat(43), expiresAt: '2026-09-11T00:01:00Z',
            profile: { id: '00000000-0000-4000-8000-000000000001', displayName: 'Work', credentialVersion: 1 } }));
        machineRPC.mockResolvedValue({ type: 'error', errorMessage: 'must not dispatch' });
        expect(await firstSubmission.submit({ ...input, expectedCodexAccountProfileId: null }, { images: [] })).toBe(false);
        expect(firstSubmission.getSnapshot()).toMatchObject({ expectedCodexAccountProfileId: null, failure: 'spawn' });
        expect(machineRPC).not.toHaveBeenCalled();
        expect(writeSpy.mock.calls.some(([, value]) => String(value).includes('"expectedCodexAccountProfileId":null'))).toBe(true);
    });
    it('surfaces an unavailable bound account through the actual owner/runtime/ops flow without persisting it', async () => {
        const error = 'codex-account-unavailable';
        const instruction = /paws codex account upload/i;
        vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error, auth: 'must-not-escape' }), { status: 409 }));

        expect(await firstSubmission.submit(input, { images: [] })).toBe(false);

        expect(firstSubmission.getSnapshot()).toMatchObject({ phase: 'failed', failure: 'spawn', text: 'hello' });
        expect(confirm).toHaveBeenCalledWith('common.error', expect.stringMatching(instruction), { cancelText: 'common.cancel', confirmText: 'Open Device Environment' });
        expect(confirm.mock.calls[0][1]).toContain('Device Environment');
        expect(confirm.mock.calls[0][1]).not.toContain('must-not-escape');
        expect(push).toHaveBeenCalledWith('/settings/device-environment');
        expect(alert).not.toHaveBeenCalled();
        expect(machineRPC).not.toHaveBeenCalled();
        expect([...saved.values()].join('')).not.toContain(error);
        expect([...saved.values()].join('')).not.toContain('must-not-escape');
        expect(JSON.stringify(firstSubmission.getSnapshot())).not.toContain(error);
    });

    it('ignores a recovery confirmation after its account scope changes', async () => {
        confirm.mockImplementation(async () => { setFirstSubmissionScope('new-account/server', 'https://test'); return true; });
        vi.stubGlobal('fetch', async () => Response.json({ error: 'codex-account-unavailable' }, { status: 409 }));
        expect(await firstSubmission.submit(input, { images: [] })).toBe(false);
        expect(confirm).toHaveBeenCalledOnce(); expect(push).not.toHaveBeenCalled();
    });

    it('shows the generic fallback for an empty launch error and never persists the grant', async () => {
        vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ grant: 'a'.repeat(43),
            expiresAt: '2026-09-11T00:01:00Z', profile: { id: '00000000-0000-4000-8000-000000000001', displayName: 'Work', credentialVersion: 1 } })));
        machineRPC.mockResolvedValue({ type: 'error', errorMessage: '' });

        expect(await firstSubmission.submit(input, { images: [] })).toBe(false);

        expect(alert).toHaveBeenCalledWith('common.error', 'newSession.submissionFailed');
        expect(confirm).not.toHaveBeenCalled(); expect(push).not.toHaveBeenCalled();
        expect(firstSubmission.getSnapshot()).toMatchObject({ phase: 'failed', failure: 'spawn' });
        expect([...saved.values()].join('')).not.toContain('a'.repeat(43));
        expect(JSON.stringify(firstSubmission.getSnapshot())).not.toContain('a'.repeat(43));
    });

    it('does not show a late launch error after switching accounts', async () => {
        let resolve!: (response: Response) => void;
        vi.stubGlobal('fetch', () => new Promise<Response>((done) => { resolve = done; }));
        const submitted = firstSubmission.submit(input, { images: [] });
        await vi.waitFor(() => expect(resolve).toBeTypeOf('function'));
        setFirstSubmissionScope('other-account/server', 'https://test');
        resolve(new Response(JSON.stringify({ error: 'codex-account-unbound' }), { status: 409 }));
        expect(await submitted).toBe(false);
        expect(alert).not.toHaveBeenCalled();
        expect(firstSubmission.getSnapshot()).toBeNull();
    });

    it('auto-approves directory creation only for valid direct scratch workspace directories', async () => {
        machineRPC.mockResolvedValue({ type: 'success', sessionId: 'session-1' });

        expect(await firstSubmission.submit(
            { ...input, agent: 'claude', path: '/Users/test/.happy/scratch/2026-12-27-abcd1234', isScratch: true },
            { images: [], directory: '/Users/test/.happy/scratch/2026-12-27-abcd1234' },
        )).toBe(true);
        expect(machineRPC).toHaveBeenCalledWith(
            'machine-1',
            'spawn-happy-session',
            expect.objectContaining({
                directory: '/Users/test/.happy/scratch/2026-12-27-abcd1234',
                approvedNewDirectoryCreation: true,
            }),
            expect.anything(),
        );
        expect(confirm).not.toHaveBeenCalled();

        for (const unsafeDirectory of [
            '~/.happy/scratch/2026-12-27-abcd1234',
            '__scratch__',
            '/Users/test/.happy/scratch',
            '/Users/test/.happy/scratch/2026-12-27-abcd1234/nested',
            '/Users/test/.happy-dev/scratch/2026-12-27-abcd1234',
        ]) {
            await firstSubmission.dismiss();
            machineRPC.mockClear();
            expect(await firstSubmission.submit(
                { ...input, agent: 'claude', path: unsafeDirectory },
                { images: [], directory: unsafeDirectory },
            )).toBe(true);
            expect(machineRPC).toHaveBeenCalledWith(
                'machine-1',
                'spawn-happy-session',
                expect.objectContaining({
                    directory: unsafeDirectory,
                    approvedNewDirectoryCreation: false,
                }),
                expect.anything(),
            );
        }
    });
});
