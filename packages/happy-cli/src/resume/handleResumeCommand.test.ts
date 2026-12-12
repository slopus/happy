import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_SCOPED_ENV_KEYS } from '@/daemon/sessionEnvironment';

const mocks = vi.hoisted(() => ({
    mockExistsSync: vi.fn(),
    mockSpawnHappyCLI: vi.fn(),
    mockResolveLocalReconnectableSession: vi.fn(),
    mockHasLocalHappyAgentAuth: vi.fn(),
    mockResolveHappySession: vi.fn(),
    mockListDaemonSessions: vi.fn(),
    mockReadPersistedSessions: vi.fn(),
}));

vi.mock('@/daemon/controlClient', () => ({
    listDaemonSessions: mocks.mockListDaemonSessions,
}));

vi.mock('@/persistence', () => ({
    readPersistedSessions: mocks.mockReadPersistedSessions,
}));

vi.mock('node:fs', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:fs')>();
    return {
        ...actual,
        existsSync: mocks.mockExistsSync,
    };
});

vi.mock('@/utils/spawnHappyCLI', () => ({
    spawnHappyCLI: mocks.mockSpawnHappyCLI,
}));

vi.mock('./localResumeStore', () => {
    class MockLocalResumeSessionError extends Error {
        constructor(
            message: string,
            public readonly code: 'not_found' | 'ambiguous' | 'unavailable',
        ) {
            super(message);
            this.name = 'LocalResumeSessionError';
        }
    }

    return {
        LocalResumeSessionError: MockLocalResumeSessionError,
        resolveLocalReconnectableSession: mocks.mockResolveLocalReconnectableSession,
    };
});

vi.mock('@/resume/localHappyAgentAuth', () => ({
    hasLocalHappyAgentAuth: mocks.mockHasLocalHappyAgentAuth,
}));

vi.mock('./resolveHappySession', async () => {
    const actual = await vi.importActual<typeof import('./resolveHappySession')>('./resolveHappySession');
    return {
        ...actual,
        resolveHappySession: mocks.mockResolveHappySession,
    };
});

import { spawnHappyCLI } from '@/utils/spawnHappyCLI';

import { buildResumeLaunch, formatResumeHelp, handleResumeCommand, parseResumeCommandArgs } from './handleResumeCommand';
import { LocalResumeSessionError } from './localResumeStore';

function createChildProcess(exitCode: number | null = 0) {
    const handlers = new Map<string, (...args: any[]) => void>();
    return {
        once: vi.fn((event: string, handler: (...args: any[]) => void) => {
            handlers.set(event, handler);
            if (event === 'exit') {
                queueMicrotask(() => handler(exitCode, null));
            }
            return undefined;
        }),
    };
}

function createReconnectableSession() {
    return {
        id: 'session-1',
        active: false,
        metadata: {
            path: '/tmp/repo',
            flavor: 'codex',
            codexThreadId: '019ccca5-726b-7c61-b914-16de27dfab6e',
            host: 'localhost',
            homeDir: '/tmp',
            happyHomeDir: '/tmp/.happy',
            happyLibDir: '/tmp/happy',
            happyToolsDir: '/tmp/happy/tools',
        },
        seq: 42,
        metadataVersion: 7,
        agentStateVersion: 9,
        encryptionKey: new Uint8Array([1, 2, 3, 4]),
        encryptionVariant: 'dataKey' as const,
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.mockExistsSync.mockReturnValue(true);
    mocks.mockSpawnHappyCLI.mockReturnValue(createChildProcess());
    mocks.mockResolveLocalReconnectableSession.mockRejectedValue(
        new LocalResumeSessionError('no local session', 'not_found'),
    );
    mocks.mockHasLocalHappyAgentAuth.mockReturnValue(false);
    mocks.mockListDaemonSessions.mockResolvedValue([]);
    mocks.mockReadPersistedSessions.mockReturnValue({});
});

afterEach(() => {
    vi.unstubAllEnvs();
});

describe('parseResumeCommandArgs', () => {
    it('parses the happy session id', () => {
        expect(parseResumeCommandArgs(['cmmij8olq00dp5jcxr3wtbpau'])).toEqual({
            showHelp: false,
            sessionId: 'cmmij8olq00dp5jcxr3wtbpau',
        });
    });

    it('recognizes help flags', () => {
        expect(parseResumeCommandArgs(['--help'])).toEqual({
            showHelp: true,
            sessionId: '',
        });
    });

    it('rejects missing session ids', () => {
        expect(() => parseResumeCommandArgs([])).toThrow(
            'Happy session ID is required: happy resume <session-id>',
        );
    });
});

describe('buildResumeLaunch', () => {
    it('builds an Antigravity (agy) resume command from the ACP session ID', () => {
        const metadata = {
            path: '/tmp/repo',
            flavor: 'agy',
            acpSessionId: 'bff0083a-d2d2-4930-a7a5-7766ee68e84b',
            host: 'localhost',
            homeDir: '/tmp',
            happyHomeDir: '/tmp/.happy',
            happyLibDir: '/tmp/happy',
            happyToolsDir: '/tmp/happy/tools',
        };
        expect(buildResumeLaunch({ id: 'session-3', active: false, metadata }, { startedBy: 'daemon' })).toEqual({
            cwd: '/tmp/repo',
            args: ['agy', '--resume', 'bff0083a-d2d2-4930-a7a5-7766ee68e84b', '--started-by', 'daemon'],
        });
        expect(() => buildResumeLaunch({ id: 'session-4', active: false, metadata: { ...metadata, acpSessionId: undefined } }))
            .toThrow('missing its Antigravity session ID');
    });

    it('builds a Codex resume command', () => {
        expect(buildResumeLaunch({
            id: 'session-1',
            active: false,
            metadata: {
                path: '/tmp/p1-control-flow',
                flavor: 'codex',
                codexThreadId: '019ccca5-726b-7c61-b914-16de27dfab6e',
                host: 'localhost',
                homeDir: '/tmp',
                happyHomeDir: '/tmp/.happy',
                happyLibDir: '/tmp/happy',
                happyToolsDir: '/tmp/happy/tools',
            },
        })).toEqual({
            cwd: '/tmp/p1-control-flow',
            args: ['codex', '--resume', '019ccca5-726b-7c61-b914-16de27dfab6e'],
        });
    });

    it('builds a Claude resume command', () => {
        expect(buildResumeLaunch({
            id: 'session-2',
            active: false,
            metadata: {
                path: '/tmp/repo',
                flavor: 'claude',
                claudeSessionId: '93a9705e-bc6a-406d-8dce-8acc014dedbd',
                host: 'localhost',
                homeDir: '/tmp',
                happyHomeDir: '/tmp/.happy',
                happyLibDir: '/tmp/happy',
                happyToolsDir: '/tmp/happy/tools',
            },
        })).toEqual({
            cwd: '/tmp/repo',
            args: ['claude', '--resume', '93a9705e-bc6a-406d-8dce-8acc014dedbd'],
        });
    });

    it('rejects unsupported flavors', () => {
        expect(() => buildResumeLaunch({
            id: 'session-3',
            active: false,
            metadata: {
                path: '/tmp/repo',
                flavor: 'gemini',
                host: 'localhost',
                homeDir: '/tmp',
                happyHomeDir: '/tmp/.happy',
                happyLibDir: '/tmp/happy',
                happyToolsDir: '/tmp/happy/tools',
            },
        })).toThrow('Happy session session-3 uses unsupported flavor "gemini".');
    });
});

describe('formatResumeHelp', () => {
    it('mentions the session id command shape', () => {
        expect(formatResumeHelp()).toContain('happy resume <happy-session-id>');
    });
});

describe('handleResumeCommand', () => {
    it('resumes from local persisted encryption data without legacy agent.key auth', async () => {
        const session = createReconnectableSession();
        mocks.mockResolveLocalReconnectableSession.mockResolvedValue(session);
        for (const key of SESSION_SCOPED_ENV_KEYS) {
            vi.stubEnv(key, `stale-${key}`);
        }

        await handleResumeCommand(['session-1']);

        expect(mocks.mockHasLocalHappyAgentAuth).not.toHaveBeenCalled();
        expect(mocks.mockResolveHappySession).not.toHaveBeenCalled();
        expect(spawnHappyCLI).toHaveBeenCalledWith(['codex', '--resume', session.metadata.codexThreadId], {
            cwd: '/tmp/repo',
            stdio: 'inherit',
            env: expect.objectContaining({
                HAPPY_RECONNECT_SESSION_ID: 'session-1',
                HAPPY_RECONNECT_ENCRYPTION_KEY: 'AQIDBA==',
                HAPPY_RECONNECT_ENCRYPTION_VARIANT: 'dataKey',
                HAPPY_RECONNECT_SEQ: '42',
                HAPPY_RECONNECT_METADATA_VERSION: '7',
                HAPPY_RECONNECT_AGENT_STATE_VERSION: '9',
            }),
        });
        const spawnedEnv = mocks.mockSpawnHappyCLI.mock.calls[0][1].env;
        expect(spawnedEnv).not.toHaveProperty('HAPPY_FORK_CODEX_THREAD_ID');
        expect(spawnedEnv).not.toHaveProperty('CODEX_THREAD_ID');
    });

    it('does not suggest happy-agent auth login when no local resume data or agent.key exists', async () => {
        mocks.mockResolveLocalReconnectableSession.mockRejectedValue(
            new LocalResumeSessionError(
                'Cannot resume Happy session "missing" on this machine: no local session encryption data found at /tmp/.happy/sessions.json.',
                'not_found',
            ),
        );
        mocks.mockHasLocalHappyAgentAuth.mockReturnValue(false);

        let thrown: unknown;
        try {
            await handleResumeCommand(['missing']);
        } catch (error) {
            thrown = error;
        }

        expect(thrown).toBeInstanceOf(Error);
        expect((thrown as Error).message).toContain('no local session encryption data found');
        expect((thrown as Error).message).not.toContain('happy-agent auth login');
    });

    it('falls back to legacy account credentials only when agent.key is already present', async () => {
        mocks.mockHasLocalHappyAgentAuth.mockReturnValue(true);
        mocks.mockResolveHappySession.mockResolvedValue({
            id: 'legacy-session',
            active: false,
            metadata: {
                path: '/tmp/repo',
                flavor: 'claude',
                claudeSessionId: '93a9705e-bc6a-406d-8dce-8acc014dedbd',
                host: 'localhost',
                homeDir: '/tmp',
                happyHomeDir: '/tmp/.happy',
                happyLibDir: '/tmp/happy',
                happyToolsDir: '/tmp/happy/tools',
            },
        });
        for (const key of SESSION_SCOPED_ENV_KEYS) {
            vi.stubEnv(key, `stale-${key}`);
        }

        await handleResumeCommand(['legacy-session']);

        expect(mocks.mockResolveHappySession).toHaveBeenCalledWith('legacy-session');
        expect(spawnHappyCLI).toHaveBeenCalledWith(['claude', '--resume', '93a9705e-bc6a-406d-8dce-8acc014dedbd'], expect.objectContaining({
            cwd: '/tmp/repo',
            env: expect.any(Object),
            stdio: 'inherit',
        }));
        const spawnedEnv = mocks.mockSpawnHappyCLI.mock.calls[0][1].env;
        for (const key of SESSION_SCOPED_ENV_KEYS) {
            expect(spawnedEnv).not.toHaveProperty(key);
        }
    });

    it('refuses while the daemon runs a live process for the session', async () => {
        mocks.mockResolveLocalReconnectableSession.mockResolvedValue(createReconnectableSession());
        mocks.mockListDaemonSessions.mockResolvedValue([{ startedBy: 'daemon', happySessionId: 'session-1', pid: process.pid }]);

        await expect(handleResumeCommand(['session-1'])).rejects.toThrow(`Session session-1 is already running (PID ${process.pid})`);
        expect(spawnHappyCLI).not.toHaveBeenCalled();
    });

    it('refuses while the saved owner PID from this boot is still alive', async () => {
        mocks.mockResolveLocalReconnectableSession.mockResolvedValue(createReconnectableSession());
        mocks.mockReadPersistedSessions.mockReturnValue({
            'session-1': { metadata: { hostPid: process.pid }, savedAt: Date.now() },
        });

        await expect(handleResumeCommand(['session-1'])).rejects.toThrow('Session session-1 may still be running');
        expect(spawnHappyCLI).not.toHaveBeenCalled();
    });

    it('ignores a daemon-listed process that has exited', async () => {
        mocks.mockResolveLocalReconnectableSession.mockResolvedValue(createReconnectableSession());
        mocks.mockListDaemonSessions.mockResolvedValue([{ startedBy: 'terminal', happySessionId: 'session-1', pid: 2 ** 22 + 12345 }]);

        await handleResumeCommand(['session-1']);

        expect(spawnHappyCLI).toHaveBeenCalledTimes(1);
    });
});
