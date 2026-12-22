import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    createCodexModelCatalogReader,
    readCodexModelCatalog,
    type CodexModelCatalogClient,
} from './codexModelCatalog';

const tempDirs: string[] = [];
function makeTempDir() {
    const dir = mkdtempSync(join(tmpdir(), 'codex-model-catalog-'));
    tempDirs.push(dir);
    return dir;
}

afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true });
    }
});

describe('readCodexModelCatalog', () => {
    it('reads paginated visible models for native Codex and disconnects cleanly', async () => {
        const dir = makeTempDir();
        const disconnect = vi.fn().mockResolvedValue(undefined);
        const listModels = vi.fn()
            .mockResolvedValueOnce({
                data: [
                    {
                        model: 'gpt-6.3-astra',
                        displayName: 'GPT-6.3-Astra',
                        description: 'Latest frontier model',
                        hidden: false,
                        isDefault: true,
                        supportedReasoningEfforts: [
                            { reasoningEffort: 'low', description: '' },
                            { reasoningEffort: 'high', description: '' },
                            { reasoningEffort: 'max', description: '' },
                        ],
                        defaultReasoningEffort: 'high',
                        serviceTiers: [{ id: 'priority', name: 'Fast', description: 'Priority processing' }],
                    },
                    {
                        model: 'hidden-internal',
                        displayName: 'Hidden',
                        description: '',
                        hidden: true,
                        isDefault: false,
                        supportedReasoningEfforts: [],
                        defaultReasoningEffort: 'medium',
                    },
                ],
                nextCursor: 'page-2',
            })
            .mockResolvedValueOnce({
                data: [
                    {
                        model: 'gpt-6.2-sol',
                        displayName: 'GPT-6.2-Sol',
                        description: 'Fast coding model',
                        hidden: false,
                        isDefault: false,
                        supportedReasoningEfforts: [{ reasoningEffort: 'medium', description: '' }],
                        defaultReasoningEffort: 'medium',
                    },
                ],
                nextCursor: null,
            });
        let capturedEnv: NodeJS.ProcessEnv | undefined;
        let capturedCwd: string | undefined;
        const client: CodexModelCatalogClient = {
            connect: vi.fn().mockResolvedValue(undefined),
            listModels,
            disconnect,
        };

        const catalog = await readCodexModelCatalog(
            { directory: dir },
            {
                env: { HAPPY_CODEX_PROXY_URL: 'http://127.0.0.1:10802' },
                resolveConnection: () => ({ type: 'spawn' }),
                createClient: (_conn, env, cwd) => {
                    capturedEnv = env;
                    capturedCwd = cwd;
                    return client;
                },
            },
        );

        expect(catalog.source).toBe('codex-native');
        expect(catalog.profileId).toBeUndefined();
        expect(catalog.models).toEqual([
            {
                code: 'gpt-6.3-astra',
                value: 'GPT-6.3-Astra',
                isDefault: true,
                description: 'Latest frontier model',
                supportedEffortLevels: ['low', 'high', 'max'],
                serviceTiers: [{ id: 'priority', name: 'Fast', description: 'Priority processing' }],
            },
            {
                code: 'gpt-6.2-sol',
                value: 'GPT-6.2-Sol',
                description: 'Fast coding model',
                supportedEffortLevels: ['medium'],
                serviceTiers: [],
            },
        ]);
        expect(capturedEnv?.HTTPS_PROXY).toBe('http://127.0.0.1:10802');
        expect(capturedCwd).toBeTruthy();
        expect(disconnect).toHaveBeenCalledWith({ waitForExit: true });
    });

    it('uses isolated managed Codex account probe lifecycle and finalizes credentials even on error', async () => {
        const dir = makeTempDir();
        const grant = 'a'.repeat(43);
        const launch = {
            profileId: 'profile-123',
            environment: vi.fn((base: NodeJS.ProcessEnv) => ({ ...base, CODEX_HOME: '/tmp/isolated-home' })),
        };
        const prepareProbe = vi.fn().mockResolvedValue(launch);
        const finishProbe = vi.fn().mockResolvedValue(true);
        const disconnect = vi.fn().mockResolvedValue(undefined);
        const client: CodexModelCatalogClient = {
            connect: vi.fn().mockResolvedValue(undefined),
            listModels: vi.fn().mockResolvedValue({
                data: [{
                    model: 'gpt-6.3-astra',
                    displayName: 'GPT-6.3-Astra',
                    description: 'Latest',
                    hidden: false,
                    isDefault: true,
                    supportedReasoningEfforts: [{ reasoningEffort: 'high', description: '' }],
                    defaultReasoningEffort: 'high',
                }],
                nextCursor: null,
            }),
            disconnect,
        };

        const catalog = await readCodexModelCatalog(
            { directory: dir, codexSessionGrant: grant },
            {
                api: {} as any,
                machineId: 'machine-1',
                env: {},
                prepareProbe: prepareProbe as any,
                finishProbe: finishProbe as any,
                createClient: (_conn, env) => {
                    expect(env.CODEX_HOME).toBe('/tmp/isolated-home');
                    return client;
                },
            },
        );

        expect(prepareProbe).toHaveBeenCalledWith(expect.anything(), 'machine-1', grant);
        expect(finishProbe).toHaveBeenCalledWith(launch);
        expect(disconnect).toHaveBeenCalledWith({ waitForExit: true });
        expect(catalog.source).toBe('codex-account');
        expect(catalog.profileId).toBe('profile-123');
        expect(catalog.models[0]?.code).toBe('gpt-6.3-astra');

        // Failure path must still disconnect and finalize probe credentials, while redacting raw provider errors.
        const failingClient: CodexModelCatalogClient = {
            connect: vi.fn().mockRejectedValue(new Error('secret-token-leak-details')),
            listModels: vi.fn(),
            disconnect: vi.fn().mockResolvedValue(undefined),
        };
        finishProbe.mockClear();
        await expect(readCodexModelCatalog(
            { directory: dir, codexSessionGrant: grant },
            {
                api: {} as any,
                machineId: 'machine-1',
                env: {},
                prepareProbe: prepareProbe as any,
                finishProbe: finishProbe as any,
                createClient: () => failingClient,
            },
        )).rejects.toThrow('Could not read the Codex model catalog');
        expect(failingClient.disconnect).toHaveBeenCalledWith({ waitForExit: true });
        expect(finishProbe).toHaveBeenCalledWith(launch);

        // When producer shutdown cannot be confirmed, finishProbe MUST NOT run so activeHomes stays protected.
        const stuckClient: CodexModelCatalogClient = {
            connect: vi.fn().mockResolvedValue(undefined),
            listModels: vi.fn().mockRejectedValue(new Error('rpc-timeout-with-proxy-url')),
            disconnect: vi.fn().mockRejectedValue(new Error('child did not exit')),
        };
        finishProbe.mockClear();
        await expect(readCodexModelCatalog(
            { directory: dir, codexSessionGrant: grant },
            {
                api: {} as any,
                machineId: 'machine-1',
                env: {},
                prepareProbe: prepareProbe as any,
                finishProbe: finishProbe as any,
                createClient: () => stuckClient,
            },
        )).rejects.toThrow('Codex model catalog shutdown could not be confirmed');
        expect(stuckClient.disconnect).toHaveBeenCalledWith({ waitForExit: true });
        expect(finishProbe).not.toHaveBeenCalled();
    });

    it('sanitizes missing directory errors without leaking host filesystem paths', async () => {
        await expect(readCodexModelCatalog({ directory: '/nonexistent/secret-host-path-xyz' }))
            .rejects.toThrow('Model catalog working directory is unavailable');
    });

    it('rejects relative directories and deduplicates concurrent native reads only', async () => {
        const dir = makeTempDir();
        let resolveFirst!: (value: any) => void;
        const read = vi.fn().mockImplementation(() => new Promise(resolve => { resolveFirst = resolve; }));
        const reader = createCodexModelCatalogReader(read);

        await expect(reader({ directory: 'relative/path' })).rejects.toThrow(/absolute/i);

        const p1 = reader({ directory: dir });
        const p2 = reader({ directory: dir });
        await vi.waitFor(() => {
            expect(read).toHaveBeenCalledTimes(1);
        });
        resolveFirst({ source: 'codex-native', observedAt: 1, models: [{ code: 'gpt-6.3-astra', value: 'Astra' }] });
        await expect(Promise.all([p1, p2])).resolves.toHaveLength(2);

        const grantedRead = vi.fn().mockResolvedValue({
            source: 'codex-account',
            observedAt: 2,
            profileId: 'p1',
            models: [{ code: 'gpt-6.3-astra', value: 'Astra' }],
        });
        const grantedReader = createCodexModelCatalogReader(grantedRead);
        await Promise.all([
            grantedReader({ directory: dir, codexSessionGrant: 'a'.repeat(43) }),
            grantedReader({ directory: dir, codexSessionGrant: 'b'.repeat(43) }),
        ]);
        expect(grantedRead).toHaveBeenCalledTimes(2);
    });
});
