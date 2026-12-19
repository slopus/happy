import { isAbsolute, join } from 'node:path';
import { homedir } from 'node:os';
import { realpath, stat } from 'node:fs/promises';
import {
    AntigravityModelCatalogRequestSchema,
    AntigravityModelCatalogSchema,
    ANTIGRAVITY_MODEL_CATALOG_MAX_AGE_MS,
    type AntigravityModelCatalog,
} from '@slopus/happy-wire';
import { AcpBackend } from './AcpBackend';
import { DefaultTransport } from '@/agent/transport';
import { resolveExecutable } from '@/environment/processRunner';
import type { RpcHandlerManager } from '@/api/rpc/RpcHandlerManager';
import type { Metadata } from '@/api/types';
import { readAntigravityModelCatalogContext } from './antigravityModelCatalogContext';
import {
    extractConfigOptionsFromPayload,
    extractModelStateFromPayload,
    mergeAcpSessionConfigIntoMetadata,
    mergeAntigravityLegacyEfforts,
} from './sessionConfigMetadata';

// A returned catalog does not hold up its caller while the old child exits.
// The next native probe still owns this gate only after cleanup has finished.
let nativeProbeAvailable: Promise<void> = Promise.resolve();
type CatalogReadOptions = { refresh?: boolean; expectedObservedAt?: number };

/** Only initialize/session-new are used. No Happy session, prompt, MCP tools or configuration changes are published. */
export async function readAntigravityModelCatalog(options: {
    directory: string;
    command?: string;
    args?: string[];
    timeoutMs?: number;
}): Promise<AntigravityModelCatalog> {
    const command =
        options.command ?? (await resolveExecutable('agy', process.env.PATH, [join(homedir(), '.local/bin/agy')]));
    if (!command) throw new Error('Antigravity is not installed on this machine');
    const timeoutMs = options.timeoutMs ?? 15_000;
    const transport = new DefaultTransport('antigravity');
    transport.getInitTimeout = () => timeoutMs;
    const backend = new AcpBackend({
        agentName: 'antigravity',
        cwd: options.directory,
        command,
        args: options.args ?? ['acp'],
        startupAttempts: 1,
        transportHandler: transport,
        mcpServers: {},
        permissionHandler: { handleToolCall: async () => ({ decision: 'denied' }) },
    });
    let metadata: Metadata = {
        path: options.directory,
        host: '',
        flavor: 'antigravity',
        homeDir: '',
        happyHomeDir: '',
        happyLibDir: '',
        happyToolsDir: '',
    };
    let categorized = false;
    backend.onMessage((message) => {
        if (message.type !== 'event') return;
        if (message.name === 'config_options_update') {
            const configOptions = extractConfigOptionsFromPayload(message.payload);
            if (configOptions) {
                categorized = configOptions.some((option) => option.type === 'select' && option.category === 'model');
                metadata = mergeAcpSessionConfigIntoMetadata(metadata, { configOptions });
            }
        } else if (message.name === 'models_update') {
            const models = extractModelStateFromPayload(message.payload);
            if (models)
                metadata = categorized
                    ? mergeAntigravityLegacyEfforts(metadata, models)
                    : mergeAcpSessionConfigIntoMetadata(metadata, { models });
        }
    });
    const previousProbe = nativeProbeAvailable;
    let releaseProbe!: () => void;
    let rejectProbe!: (error: unknown) => void;
    const nextProbe = new Promise<void>((resolve, reject) => { releaseProbe = resolve; rejectProbe = reject; });
    nativeProbeAvailable = previousProbe.then(() => nextProbe);
    void nativeProbeAvailable.catch(() => { /* A failed cleanup closes the gate instead of piling up children. */ });
    await previousProbe;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let succeeded = false;
    try {
        await Promise.race([
            backend.startSession(),
            new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error('Antigravity model catalog timed out')), timeoutMs);
            }),
        ]);
        if (!metadata.models) throw new Error('Antigravity did not report a model catalog');
        const catalog = AntigravityModelCatalogSchema.parse({
            source: 'antigravity-native',
            observedAt: Date.now(),
            directory: options.directory,
            models: metadata.models,
            currentModelCode: metadata.currentModelCode,
            thoughtLevels: metadata.thoughtLevels,
            currentThoughtLevelCode: metadata.currentThoughtLevelCode,
        });
        succeeded = true;
        return catalog;
    } finally {
        if (timer) clearTimeout(timer);
        const cleanup = backend.dispose();
        void cleanup.then(releaseProbe, rejectProbe);
        if (!succeeded) await cleanup;
    }
}

const MAX_DIRECTORY_SNAPSHOTS = 32;

/** Fresh directory snapshots and optimistic same-account fallbacks share one serialized native reader. */
export function createAntigravityModelCatalogReader(
    read: (directory: string) => Promise<AntigravityModelCatalog>,
    options: { context?: () => Promise<string>; now?: () => number } = {},
) {
    const inFlight = new Map<string, { context: string; promise: Promise<AntigravityModelCatalog> }>();
    const snapshots = new Map<string, AntigravityModelCatalog>();
    let latest: AntigravityModelCatalog | undefined;
    let currentContext: string | undefined;
    let queue: Promise<unknown> = Promise.resolve();
    const now = options.now ?? Date.now;
    const refresh = (directory: string, context: string): Promise<AntigravityModelCatalog> => {
        const key = JSON.stringify([context, directory]);
        const existing = inFlight.get(key);
        if (existing) return existing.promise;
        const pending = queue.then(() => read(directory))
            .then(catalog => {
                if (currentContext === context) {
                    snapshots.delete(directory);
                    snapshots.set(directory, catalog);
                    if (snapshots.size > MAX_DIRECTORY_SNAPSHOTS) snapshots.delete(snapshots.keys().next().value!);
                    latest = catalog;
                }
                return catalog;
            })
            .finally(() => {
                inFlight.delete(key);
            });
        queue = pending.catch(() => {});
        inFlight.set(key, { context, promise: pending });
        return pending;
    };
    return async (directory: string, request: CatalogReadOptions = {}): Promise<AntigravityModelCatalog> => {
        const context = await (options.context?.() ?? Promise.resolve('native'));
        if (currentContext !== context) {
            currentContext = context;
            snapshots.clear();
            latest = undefined;
        }
        const snapshot = snapshots.get(directory);
        if (request.refresh) {
            // The stale response and its automatic refresh can cross in transit.
            // Only a newer, verified target-directory snapshot fulfils that read.
            if (snapshot && request.expectedObservedAt !== undefined && snapshot.observedAt > request.expectedObservedAt) return snapshot;
            return refresh(directory, context);
        }
        if (snapshot && now() - snapshot.observedAt < ANTIGRAVITY_MODEL_CATALOG_MAX_AGE_MS) return snapshot;
        const warming = [...inFlight.values()].find(entry => entry.context === context)?.promise;
        const pending = refresh(directory, context);
        const fallback = snapshot ?? latest;
        if (fallback) {
            void pending.catch(() => { /* Keep the last successful snapshot for the next user action. */ });
            return fallback;
        }
        if (warming) {
            // Startup prewarm can finish before a second directory is verified.
            // Its provenance lets the UI show options while joining this probe.
            void pending.catch(() => {});
            return warming.catch(() => pending);
        }
        return pending;
    };
}
export function registerAntigravityModelCatalogHandler(
    registrar: Pick<RpcHandlerManager, 'registerHandler'>,
    read = createAntigravityModelCatalogReader(
        (directory) => readAntigravityModelCatalog({ directory }),
        { context: readAntigravityModelCatalogContext },
    ),
) {
    const readDirectory = async (directory: string, request: CatalogReadOptions = {}): Promise<AntigravityModelCatalog> => {
        if (!isAbsolute(directory)) throw new Error('Model catalog requires an absolute working directory');
        const target = await realpath(directory);
        if (!(await stat(target)).isDirectory()) throw new Error('Model catalog working directory is unavailable');
        const catalog = AntigravityModelCatalogSchema.parse(await read(target, request));
        return catalog.directory === target ? { ...catalog, directory } : catalog;
    };
    registrar.registerHandler('antigravity-model-catalog', async (raw: unknown) => {
        const { directory, ...request } = AntigravityModelCatalogRequestSchema.parse(raw);
        return readDirectory(directory, request);
    });
    let warmed = false;
    return async (): Promise<void> => {
        if (warmed) return;
        warmed = true;
        await readDirectory(homedir());
    };
}
