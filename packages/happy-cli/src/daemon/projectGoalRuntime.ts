import { digest } from '@/modules/goalBoard/parser';
import { isStableTaskId } from '@/modules/goalBoard/taskIdentity';
import axios from 'axios';
import { createHash } from 'node:crypto';
import { GoalProjectConversationCandidateSchema, type GoalProjectConversationCandidate } from '@slopus/happy-wire';
import { realpath } from 'node:fs/promises';
import type { Metadata } from '@/api/types';
import { decodeBase64, decrypt, encodeBase64, encrypt } from '@/api/encryption';
import type { ProjectGoalDependencies, ProjectSession } from '@/modules/goalBoard/projectService';
import type { TrackedSession } from './types';
import { independentTaskMessage } from './independentSessions';
import { createProjectConversationCatalog, type ProjectConversationRawHeader } from './projectConversationCatalog';
import { createProjectConversationIndex, type ProjectConversationIndexEncryption } from './projectConversationIndex';

type HistorySession = ProjectConversationRawHeader;

const METADATA_CACHE_MAX_ENTRIES = 4_000;

interface SlimSessionMetadata {
    machineId?: unknown;
    path?: unknown;
    name?: string;
    summary?: { text: string };
    goalBoard?: { featurePath?: unknown; taskId?: unknown };
    lifecycleState?: unknown;
}

const INVALID_PRIMITIVE_SENTINEL = 1;

function projectSmallScalar(value: unknown): unknown {
    if (value === null || value === undefined || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') {
        return value;
    }
    return INVALID_PRIMITIVE_SENTINEL;
}

/**
 * Projects only the small fields needed by goal history/classification,
 * dropping large per-session payloads like `skills` (~19 KB) and `models` (~14 KB)
 * so catalog scans cannot retain or churn gigabytes of V8 heap.
 */
function projectSlimMetadata(value: unknown): SlimSessionMetadata | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const raw = value as Record<string, unknown>;
    const slim: SlimSessionMetadata = {};
    if ('machineId' in raw) slim.machineId = projectSmallScalar(raw.machineId);
    if ('path' in raw) slim.path = projectSmallScalar(raw.path);
    if (typeof raw.name === 'string') slim.name = raw.name;
    if (
        raw.summary
        && typeof raw.summary === 'object'
        && !Array.isArray(raw.summary)
        && typeof (raw.summary as Record<string, unknown>).text === 'string'
    ) {
        slim.summary = { text: (raw.summary as Record<string, unknown>).text as string };
    }
    if (raw.goalBoard && typeof raw.goalBoard === 'object' && !Array.isArray(raw.goalBoard)) {
        const gb = raw.goalBoard as Record<string, unknown>;
        const projectedBoard: { featurePath?: unknown; taskId?: unknown } = {};
        if ('featurePath' in gb) projectedBoard.featurePath = projectSmallScalar(gb.featurePath);
        if ('taskId' in gb) projectedBoard.taskId = projectSmallScalar(gb.taskId);
        slim.goalBoard = projectedBoard;
    }
    if ('lifecycleState' in raw) {
        slim.lifecycleState = projectSmallScalar(raw.lifecycleState);
    }
    return slim;
}

function cloneSlimMetadata(slim: SlimSessionMetadata): Metadata {
    return {
        ...slim,
        ...(slim.summary ? { summary: { text: slim.summary.text } } : {}),
        ...(slim.goalBoard ? { goalBoard: { ...slim.goalBoard } } : {}),
    } as Metadata;
}

/** Production relay adapter. Account keys remain in the daemon, never in Task receipts. */
export function createProjectGoalRuntime(options: {
    serverUrl: string; token: string; machineId: string; legacyKey?: Uint8Array;
    findSession: (id: string) => TrackedSession | undefined;
    now?: () => number; indexEncryption?: ProjectConversationIndexEncryption; indexPath?: string;
}): Pick<ProjectGoalDependencies, 'history' | 'send' | 'conversationCatalog' | 'conversationIndex' | 'releaseConversationCatalog' | 'disposeConversationCatalog'> {
    const headers = { Authorization: `Bearer ${options.token}` };
    const encryptionFor = (id: string) => options.findSession(id)?.encryption ?? (options.legacyKey ? { encryptionKey: options.legacyKey, encryptionVariant: 'legacy' as const } : null);

    // Bounded LRU cache of slim decrypted metadata keyed by `(sessionId, metadataVersion, keyFingerprint)`.
    // Only entries with a numeric metadataVersion are cached so immutable server revisions are never stale.
    const keyFingerprintCache = new WeakMap<Uint8Array, string>();
    const fingerprintKey = (key: Uint8Array, variant: 'legacy' | 'dataKey'): string => {
        let digestHex = keyFingerprintCache.get(key);
        if (!digestHex) {
            digestHex = createHash('sha256').update(key).digest('hex').slice(0, 16);
            keyFingerprintCache.set(key, digestHex);
        }
        return `${variant}:${digestHex}`;
    };
    const slimMetadataCache = new Map<string, SlimSessionMetadata | null>();
    const readSlimMetadata = (
        raw: Readonly<ProjectConversationRawHeader>,
        key: { encryptionKey: Uint8Array; encryptionVariant: 'legacy' | 'dataKey' },
    ): SlimSessionMetadata | null => {
        const cacheKey = typeof raw.metadataVersion === 'number' && Number.isSafeInteger(raw.metadataVersion) && raw.metadataVersion >= 0
            ? JSON.stringify([raw.id, raw.metadataVersion, fingerprintKey(key.encryptionKey, key.encryptionVariant)])
            : null;
        if (cacheKey !== null && slimMetadataCache.has(cacheKey)) {
            const hit = slimMetadataCache.get(cacheKey)!;
            // Refresh LRU order
            slimMetadataCache.delete(cacheKey);
            slimMetadataCache.set(cacheKey, hit);
            return hit;
        }
        let decrypted: unknown;
        try {
            decrypted = decrypt(key.encryptionKey, key.encryptionVariant, decodeBase64(raw.metadata));
        } catch {
            return null;
        }
        const slim = projectSlimMetadata(decrypted);
        if (cacheKey !== null && slim !== null) {
            if (slimMetadataCache.size >= METADATA_CACHE_MAX_ENTRIES) {
                const oldestKey = slimMetadataCache.keys().next().value;
                if (oldestKey !== undefined) slimMetadataCache.delete(oldestKey);
            }
            slimMetadataCache.set(cacheKey, slim);
        }
        return slim;
    };

    // Singleflight coalescing for history() prevents concurrent goalProjectRead/goalTaskHistory bursts
    // from triggering N simultaneous full `/v2/sessions` scans and multi-GB V8 spikes, while preserving
    // conversationCatalog()'s own per-project snapshot isolation.
    let inFlightHistoryCatalog: Promise<HistorySession[]> | null = null;
    const readCatalog = async (maxBytes?: number) => {
        const sessions: HistorySession[] = [];
        let bytes = 2;
        let cursor: string | undefined;
        const seenCursors = new Set<string>();
        // Exhaust a finite catalog. V1's 150 recent sessions cannot prove
        // that an older Task has never been executed. There are no timers.
        do {
            const response = await axios.get(`${options.serverUrl}/v2/sessions`, {
                params: { limit: 200, view: 'catalog', ...(cursor ? { cursor } : {}) }, headers, timeout: 15000,
            });
            if (!Array.isArray(response.data.sessions)) throw new Error('Invalid session catalog');
            for (const row of response.data.sessions) {
                const header: HistorySession = { id: row.id, metadata: row.metadata, metadataVersion: row.metadataVersion,
                    dataEncryptionKey: row.dataEncryptionKey ?? null, seq: row.seq, updatedAt: row.updatedAt, active: row.active };
                if (maxBytes !== undefined) {
                    bytes += Buffer.byteLength(JSON.stringify(header)) + 1;
                    if (bytes > maxBytes) throw new Error('Conversation catalog snapshot byte limit exceeded');
                }
                sessions.push(header);
            }
            if (!response.data.hasNext) break;
            const next = response.data.nextCursor;
            if (typeof next !== 'string' || seenCursors.has(next) || sessions.length >= 20000) throw new Error('Full task history could not be verified');
            seenCursors.add(next); cursor = next;
        } while (cursor);
        return sessions;
    };
    const readHistoryCatalog = (): Promise<HistorySession[]> => {
        if (inFlightHistoryCatalog) return inFlightHistoryCatalog;
        const promise = readCatalog().finally(() => {
            if (inFlightHistoryCatalog === promise) {
                inFlightHistoryCatalog = null;
            }
        });
        inFlightHistoryCatalog = promise;
        return promise;
    };
    const index = createProjectConversationIndex({ serverUrl: options.serverUrl, machineId: options.machineId, path: options.indexPath, encryption: options.indexEncryption });
    const classify = (raw: Readonly<ProjectConversationRawHeader>): GoalProjectConversationCandidate | null | undefined => {
        const key = encryptionFor(raw.id);
        if (!key) return undefined;
        const value = readSlimMetadata(raw, key);
        if (!value) return undefined;
        if (value.machineId === undefined || value.machineId === null || value.machineId === '') return null;
        if (typeof value.machineId !== 'string') return undefined;
        if (value.machineId !== options.machineId) return null;
        if (typeof value.path !== 'string' || !value.path) return undefined;
        const title = typeof value.name === 'string' ? value.name : typeof value.summary?.text === 'string' ? value.summary.text : '';
        const candidate = GoalProjectConversationCandidateSchema.safeParse({ sessionId: raw.id, metadataVersion: raw.metadataVersion,
            directory: value.path, title: title.slice(0, 2048),
            ...(value.goalBoard?.featurePath !== undefined ? { featurePath: value.goalBoard.featurePath } : {}),
            ...(value.goalBoard?.taskId !== undefined ? { taskId: value.goalBoard.taskId } : {}),
            ...(value.lifecycleState !== undefined ? { lifecycleState: value.lifecycleState } : {}),
        });
        return candidate.success ? candidate.data : undefined;
    };
    const catalog = createProjectConversationCatalog(() => readCatalog(64 * 1024 * 1024), options.now, async (rows, generation) => ({
        entries: await index.classify(rows, classify, generation), ...(index.supported ? { indexSupported: true as const } : {}),
    }));
    return {
        disposeConversationCatalog: () => { catalog.dispose(); index.dispose(); slimMetadataCache.clear(); inFlightHistoryCatalog = null; },
        conversationCatalog: (projectPath, input) => catalog.page(projectPath, input),
        conversationIndex: async (projectPath, input) => {
            const rows = catalog.read(projectPath, input.snapshotId, input.catalogFingerprint);
            const generation = catalog.generation(projectPath, input.snapshotId, input.catalogFingerprint);
            const applied = await index.record(rows, input.entries, generation);
            return { success: true, applied };
        },
        releaseConversationCatalog: (projectPath, snapshotId) => catalog.release(projectPath, snapshotId),
        send: async (sessionId, prompt, localId) => {
            const child = options.findSession(sessionId);
            if (!child?.encryption) throw new Error('Task session encryption is unavailable');
            const e = child.encryption;
            const message = independentTaskMessage(prompt, 'default');
            message.meta.sentFrom = 'paws-goal-project';
            const response = await axios.post(`${options.serverUrl}/v3/sessions/${encodeURIComponent(sessionId)}/messages`, {
                messages: [{ localId, content: encodeBase64(encrypt(e.encryptionKey, e.encryptionVariant, message)) }],
            }, { headers, timeout: 15000 });
            if (!Array.isArray(response.data?.messages) || !response.data.messages.some((message: { localId?: unknown }) => message.localId === localId)) throw new Error('Task submission acknowledgement is missing');
        },
        history: async (featurePath, tasks, historyOptions) => {
            const sessions = historyOptions?.snapshotId
                ? catalog.read(featurePath, historyOptions.snapshotId, historyOptions.catalogFingerprint)
                : (historyOptions?.fresh || historyOptions?.headerCandidates)
                    ? await readCatalog()
                    : await readHistoryCatalog();
            const candidates = historyOptions?.headerCandidates;
            const candidateById = candidates ? new Map(candidates.map(candidate => [candidate.sessionId, candidate])) : undefined;
            if (candidates) {
                if (sessions.some(session => typeof session.id !== 'string' || !Number.isInteger(session.metadataVersion) || session.metadataVersion! < 0))
                    throw new Error('Invalid session catalog metadata');
                const pairs = [...new Map(sessions.map(session => [session.id, session.metadataVersion!])).entries()]
                    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
                const fingerprint = createHash('sha256').update(JSON.stringify(pairs)).digest('hex');
                if (historyOptions?.catalogFingerprint !== fingerprint) throw new Error('Session catalog changed; refresh conversations');
                if (candidateById!.size !== candidates.length) throw new Error('Conversation candidate identities are duplicated');
                const authoritative = new Map(sessions.map(session => [session.id, session]));
                for (const candidate of candidates) {
                    const raw = authoritative.get(candidate.sessionId);
                    if (!raw) throw new Error('Conversation candidate is outside the authenticated session catalog');
                    if (raw.metadataVersion !== candidate.metadataVersion) throw new Error('Session metadata changed; refresh conversations');
                }
            }
            const overrideById = historyOptions?.associationOverrides ? new Map<string, NonNullable<typeof historyOptions.associationOverrides>[number]>() : undefined;
            if (overrideById && historyOptions?.associationOverrides) {
                for (const row of historyOptions.associationOverrides) {
                    if (!overrideById.has(row.sessionId)) overrideById.set(row.sessionId, row);
                }
            }
            const realpathCache = new Map<string, string>();
            const resolveDirectory = async (path: string): Promise<string> => {
                const cached = realpathCache.get(path);
                if (cached !== undefined) return cached;
                const resolved = await realpath(path).catch(() => path);
                realpathCache.set(path, resolved);
                return resolved;
            };
            const result: ProjectSession[] = [];
            for (const raw of sessions) {
                const candidate = candidateById?.get(raw.id);
                const override = overrideById?.get(raw.id);
                // A durable reassociation can precede its encrypted metadata projection, so old header filters must not hide its current owner.
                if (candidateById && !candidate && !override?.target) continue;
                const encryption = candidate ? null : encryptionFor(raw.id);
                if (!candidate && !encryption) { if (historyOptions?.headersOnly) throw new Error('Complete session history encryption is unavailable'); continue; }
                let metadata: Metadata | null;
                if (candidate) {
                    metadata = { path: candidate.directory, machineId: options.machineId,
                        ...(candidate.featurePath ? { goalBoard: { featurePath: candidate.featurePath, ...(candidate.taskId ? { taskId: candidate.taskId } : {}) } } : {}),
                        lifecycleState: candidate.lifecycleState } as Metadata;
                } else {
                    const slim = readSlimMetadata(raw, encryption!);
                    metadata = slim ? cloneSlimMetadata(slim) : null;
                }
                if (!metadata) { if (historyOptions?.headersOnly) throw new Error('Complete session history could not be decrypted'); continue; }
                if (metadata.machineId !== options.machineId || typeof metadata.path !== 'string') continue;
                if (override) {
                    // Metadata is an encrypted client projection; a failed projection must not revive an old owner.
                    metadata.goalBoard = override.metadataBinding ?? undefined;
                    metadata.goalAssociationRevision = override.revision;
                    metadata.goalAssociationSuppressed = override.suppressAutomatic;
                }
                if (override && !override.target) continue;
                const directory = await resolveDirectory(metadata.path);
                const task = tasks.find(task => {
                    const directories = task.directories ?? [task.directory];
                    const binding = metadata.goalBoard;
                    if (task.sessionIds?.includes(raw.id)) return !binding?.taskId || !isStableTaskId(binding.taskId) || binding.taskId === task.id;
                    if (!binding) return directories.includes(directory) || directories.includes(metadata.path);
                    if (isStableTaskId(task.id) && binding.taskId === task.id) return true;
                    return (binding.featurePath === (task.featurePath ?? featurePath) && (binding.taskId ?? '') === task.id) ||
                        directories.some(path => digest(`${path}/index.md`) === binding.taskId);
                });
                if (!task) continue;
                let executed = raw.seq > 0;
                // Ready events do not consume first execution. Only a complete
                // decrypted ready-only transcript can establish an empty chat.
                if (!historyOptions?.headersOnly && raw.seq > 0 && raw.seq <= 150) {
                    const messages = await axios.get(`${options.serverUrl}/v1/sessions/${encodeURIComponent(raw.id)}/messages`, { headers, timeout: 15000 });
                    const rows = messages.data.messages as Array<{ seq: number; content: { t: string; c?: string } }>;
                    const ordered = [...rows].sort((a, b) => a.seq - b.seq);
                    executed = ordered.length !== raw.seq || ordered.some((row, index) => {
                        const content = row.content?.t === 'encrypted' && row.content.c
                            ? decrypt(encryption!.encryptionKey, encryption!.encryptionVariant, decodeBase64(row.content.c)) as any : null;
                        return row.seq !== index + 1 || !(content?.role === 'agent' && content.content?.type === 'event' && content.content.data?.type === 'ready');
                    });
                }
                result.push({ sessionId: raw.id, directory: task.directory, title: candidate?.title || metadata.summary?.text || metadata.name || task.title || raw.id,
                    updatedAt: raw.updatedAt, executed, active: raw.active, metadata });
            }
            return result;
        },
    };
}
