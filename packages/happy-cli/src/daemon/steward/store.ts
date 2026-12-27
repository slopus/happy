import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import * as z from 'zod';
import {
    DEFAULT_STEWARD_AUTO_ADVANCE_MAX_STEPS,
    DEFAULT_STEWARD_CONFIG,
    StewardRoutingSchema, changeStewardRouting,
    StewardConfigPatchSchema,
    StewardConfigSchema,
    StewardEffortSchema,
    StewardEngineSchema,
    StewardFeedbackSchema,
    StewardJudgmentRecordSchema,
    StewardMemoryPolaritySchema,
    StewardMemoryRuleSchema,
    StewardModeSchema,
    StewardTalkativenessSchema,
    StewardUsageBucketSchema,
    createEmptyStewardUsageBucket,
    type StewardConfig,
    type StewardConfigPatch,
    type StewardFeedback,
    type StewardJudgmentRecord,
    type StewardMemoryPolarity,
    type StewardMemoryRule,
    type StewardMemoryScope,
    type StewardMemoryState,
    type StewardModelUsage,
    type StewardTokenUsage,
    type StewardUsageBucket,
    type StewardUsageStats,
} from '@slopus/happy-wire';
import { resolveStewardLocale, sanitizeSummary } from './prompt';

const STATE_SCHEMA_VERSION = 2 as const;
const MAX_PERSISTED_LOGS = 200;
const MAX_PERSISTED_MEMORIES = 120;
const MAX_DAILY_BUCKETS = 35;
const MAX_MUTED_SESSIONS = 500;
const MAX_EVALUATED_TURN_KEYS = 500;
const MAX_TRACKED_SESSIONS = 200;
const MAX_SEEN_TURNS_PER_SESSION = 80;
const MAX_APPLIED_LOG_REFS = 400;

/**
 * Default-free persisted config schema so an existing state file with missing
 * or empty `{}` config NEVER silently materializes `enabled: true` (P1-3).
 */
const PersistedStewardConfigSchema = z.object({
    routing: StewardRoutingSchema.optional(),
    enabled: z.boolean(),
    mode: StewardModeSchema,
    talkativeness: StewardTalkativenessSchema.optional(),
    autoAdvanceMaxSteps: z.number().int().min(1).max(30).optional(),
    engine: StewardEngineSchema,
    model: z.string().trim().min(1).max(128),
    effort: StewardEffortSchema,
    thresholds: z.object({
        minTurns: z.number().int().min(1).max(20),
        minChars: z.number().int().min(0).max(2000),
        cooldownTurns: z.number().int().min(0).max(20),
        allowWithDraft: z.boolean(),
    }),
});

const MANUAL_EDIT_LABELS = new Set(['手动编辑', '手動編輯', 'Manual edit']);

function stewardMemoryCopy(language?: string | null) {
    const locale = resolveStewardLocale(language);
    if (locale === 'en') {
        return {
            accepted: 'Accepted',
            dismissed: 'Dismissed',
            thumbsUp: 'Upvoted',
            thumbsDown: 'Downvoted',
            manualEdit: 'Manual edit',
            similarTurn: 'Similar conversation step',
            reduceHint: (label: string) => `Show less: ${label}`,
            reduceOrCorrect: (label: string) => `Reduce or adjust this hint: ${label}`,
        };
    }
    if (locale === 'zh-Hant') {
        return {
            accepted: '採納',
            dismissed: '忽略',
            thumbsUp: '按讚認可',
            thumbsDown: '倒讚糾偏',
            manualEdit: '手動編輯',
            similarTurn: '同類對話節點',
            reduceHint: (label: string) => `減少提醒：${label}`,
            reduceOrCorrect: (label: string) => `減少或糾正這類提醒：${label}`,
        };
    }
    return {
        accepted: '采纳',
        dismissed: '忽略',
        thumbsUp: '点赞认可',
        thumbsDown: '点踩纠偏',
        manualEdit: '手动编辑',
        similarTurn: '同类对话节点',
        reduceHint: (label: string) => `减少提醒：${label}`,
        reduceOrCorrect: (label: string) => `减少或纠正这类提醒：${label}`,
    };
}

export class StewardStoreError extends Error {
    readonly errorCode: string;

    constructor(errorCode: string, message: string) {
        super(message);
        this.name = 'StewardStoreError';
        this.errorCode = errorCode;
    }
}

const SessionTurnTrackerSchema = z.object({
    turnSeq: z.number().int().nonnegative().default(0),
    lastSuggestedSeq: z.number().int().nonnegative().nullable().default(null),
    seenTurnIds: z.array(z.string()).default([]),
    updatedAt: z.number().int().nonnegative().default(0),
});

const AppliedFeedbackRefSchema = z.object({
    feedback: StewardFeedbackSchema,
    memoryId: z.string().min(1).nullable().default(null),
    polarity: StewardMemoryPolaritySchema,
});

const AppliedOutcomeRefSchema = z.object({
    outcome: z.enum(['accepted', 'dismissed']),
    memoryId: z.string().min(1).nullable().default(null),
    polarity: StewardMemoryPolaritySchema.nullable().default(null),
});

const UsageStoreSchema = z.object({
    daily: z.record(z.string(), StewardUsageBucketSchema).default({}),
    all: StewardUsageBucketSchema.default(() => createEmptyStewardUsageBucket()),
});

type SessionTurnTracker = z.infer<typeof SessionTurnTrackerSchema>;
type AppliedFeedbackRef = z.infer<typeof AppliedFeedbackRefSchema>;
type AppliedOutcomeRef = z.infer<typeof AppliedOutcomeRefSchema>;
type UsageStoreData = z.infer<typeof UsageStoreSchema>;

interface PersistedStewardState {
    version: number;
    revision: number;
    config: StewardConfig;
    memories: StewardMemoryRule[];
    logs: StewardJudgmentRecord[];
    mutedSessionIds: string[];
    sessionTurns: Record<string, SessionTurnTracker>;
    evaluatedTurnKeys: string[];
    appliedFeedbackByLogId: Record<string, AppliedFeedbackRef>;
    appliedOutcomeByLogId: Record<string, AppliedOutcomeRef>;
    usage: UsageStoreData;
}

function createEmptyModelUsage(): StewardModelUsage {
    return {
        runs: 0,
        reportedRuns: 0,
        inputReportedRuns: 0,
        cachedReportedRuns: 0,
        outputReportedRuns: 0,
        inputTokens: 0,
        cachedInputTokens: 0,
        outputTokens: 0,
    };
}

function createDefaultState(): PersistedStewardState {
    return {
        version: STATE_SCHEMA_VERSION,
        revision: 0,
        config: {
            ...DEFAULT_STEWARD_CONFIG,
            thresholds: { ...DEFAULT_STEWARD_CONFIG.thresholds },
        },
        memories: [],
        logs: [],
        mutedSessionIds: [],
        sessionTurns: {},
        evaluatedTurnKeys: [],
        appliedFeedbackByLogId: {},
        appliedOutcomeByLogId: {},
        usage: {
            daily: {},
            all: createEmptyStewardUsageBucket(),
        },
    };
}

function cloneState(state: PersistedStewardState): PersistedStewardState {
    return structuredClone(state);
}

function dayKey(timestampMs: number): string {
    const d = new Date(timestampMs);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function modelBucketKey(engine: string, model: string, effort?: string | null): string {
    const label = engine === 'codex' ? 'Codex' : engine === 'antigravity' ? 'AGY' : 'Claude';
    return effort ? `${label} · ${model} (${effort})` : `${label} · ${model}`;
}

function turnCacheKey(sessionId: string, turnId: string): string {
    return `${sessionId}::${turnId}`;
}

function mergeUsageBuckets(buckets: StewardUsageBucket[]): StewardUsageBucket {
    const out = createEmptyStewardUsageBucket();
    for (const bucket of buckets) {
        out.runs += bucket.runs;
        out.silent += bucket.silent;
        out.suggested += bucket.suggested;
        out.accepted += bucket.accepted;
        out.dismissed += bucket.dismissed;
        out.cancelled += bucket.cancelled;
        out.errors += bucket.errors ?? 0;
        out.totalDurationMs += bucket.totalDurationMs;
        for (const [modelKey, row] of Object.entries(bucket.byModel)) {
            const target = out.byModel[modelKey] ?? createEmptyModelUsage();
            target.runs += row.runs;
            target.reportedRuns += row.reportedRuns;
            target.inputReportedRuns += row.inputReportedRuns ?? 0;
            target.cachedReportedRuns += row.cachedReportedRuns ?? 0;
            target.outputReportedRuns += row.outputReportedRuns ?? 0;
            target.inputTokens += row.inputTokens;
            target.cachedInputTokens += row.cachedInputTokens;
            target.outputTokens += row.outputTokens;
            out.byModel[modelKey] = target;
        }
    }
    return out;
}

function applyRunToBucket(
    bucket: StewardUsageBucket,
    input: {
        modelKey: string;
        outcome: StewardJudgmentRecord['outcome'];
        durationMs: number;
        usage: StewardTokenUsage;
    },
): void {
    bucket.runs += 1;
    bucket.totalDurationMs += Math.max(0, Math.round(input.durationMs));
    if (input.outcome === 'suggested' || input.outcome === 'option_recommended') {
        bucket.suggested += 1;
    } else if (input.outcome === 'cancelled') {
        bucket.cancelled += 1;
    } else if (input.outcome === 'error') {
        bucket.errors += 1;
    } else {
        bucket.silent += 1;
    }

    const row = bucket.byModel[input.modelKey] ?? createEmptyModelUsage();
    row.runs += 1;
    const hasInput = input.usage.inputTokens !== null;
    const hasCached = input.usage.cachedInputTokens !== null;
    const hasOutput = input.usage.outputTokens !== null;
    if (input.usage.reported && (hasInput || hasCached || hasOutput)) {
        row.reportedRuns += 1;
        if (hasInput) {
            row.inputReportedRuns += 1;
            row.inputTokens += input.usage.inputTokens!;
        }
        if (hasCached) {
            row.cachedReportedRuns += 1;
            row.cachedInputTokens += input.usage.cachedInputTokens!;
        }
        if (hasOutput) {
            row.outputReportedRuns += 1;
            row.outputTokens += input.usage.outputTokens!;
        }
    }
    bucket.byModel[input.modelKey] = row;
}

async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
    await mkdir(dirname(filePath), { recursive: true });
    const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
    await writeFile(tempPath, JSON.stringify(data, null, 2), 'utf8');
    await rename(tempPath, filePath);
}

/**
 * Parse an array item-by-item so one malformed entry never drops the whole list (P2-7).
 */
function parseItemsSafely<T>(raw: unknown, schema: z.ZodType<T>, repair?: (item: unknown) => unknown): T[] {
    if (!Array.isArray(raw)) return [];
    const valid: T[] = [];
    for (const item of raw) {
        const direct = schema.safeParse(item);
        if (direct.success) {
            valid.push(direct.data);
            continue;
        }
        if (repair) {
            const repaired = schema.safeParse(repair(item));
            if (repaired.success) {
                valid.push(repaired.data);
            }
        }
    }
    return valid;
}

function repairLegacyLogItem(item: unknown): unknown {
    if (!item || typeof item !== 'object') return item;
    const obj = item as Record<string, unknown>;
    if (typeof obj.summary === 'string' && obj.summary.length > 320) {
        return { ...obj, summary: sanitizeSummary(obj.summary, 'Steward record') };
    }
    return item;
}

function parseRecordSafely<T>(raw: unknown, schema: z.ZodType<T>): Record<string, T> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, T> = {};
    for (const [k, v] of Object.entries(raw)) {
        const parsed = schema.safeParse(v);
        if (parsed.success) out[k] = parsed.data;
    }
    return out;
}

function parsePersistedState(raw: unknown): PersistedStewardState {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new StewardStoreError('storage-corrupt', 'Steward state root must be an object');
    }
    const base = createDefaultState();
    const obj = raw as Record<string, unknown>;

    if (typeof obj.revision === 'number' && Number.isInteger(obj.revision) && obj.revision >= 0) {
        base.revision = obj.revision;
    }

    // Existing v2 state file MUST contain an explicit valid config (never default enabled=true on `{}` or missing config, P1-3).
    const parsedConfig = PersistedStewardConfigSchema.safeParse(obj.config);
    if (!parsedConfig.success) {
        throw new StewardStoreError('storage-corrupt', 'Steward config is missing or corrupted');
    }
    base.config = {
        ...parsedConfig.data,
        talkativeness: parsedConfig.data.talkativeness ?? 'chatty',
        autoAdvanceMaxSteps: parsedConfig.data.autoAdvanceMaxSteps ?? DEFAULT_STEWARD_AUTO_ADVANCE_MAX_STEPS,
    };

    base.memories = trimMemoriesPreservingNegatives(parseItemsSafely(obj.memories, StewardMemoryRuleSchema));
    base.logs = parseItemsSafely(obj.logs, StewardJudgmentRecordSchema, repairLegacyLogItem).slice(0, MAX_PERSISTED_LOGS);

    if (Array.isArray(obj.mutedSessionIds)) {
        base.mutedSessionIds = obj.mutedSessionIds.filter((x): x is string => typeof x === 'string').slice(-MAX_MUTED_SESSIONS);
    }
    base.sessionTurns = parseRecordSafely(obj.sessionTurns, SessionTurnTrackerSchema);
    if (Array.isArray(obj.evaluatedTurnKeys)) {
        base.evaluatedTurnKeys = obj.evaluatedTurnKeys.filter((x): x is string => typeof x === 'string').slice(-MAX_EVALUATED_TURN_KEYS);
    }
    base.appliedFeedbackByLogId = parseRecordSafely(obj.appliedFeedbackByLogId, AppliedFeedbackRefSchema);
    base.appliedOutcomeByLogId = parseRecordSafely(obj.appliedOutcomeByLogId, AppliedOutcomeRefSchema);

    const parsedUsage = UsageStoreSchema.safeParse(obj.usage);
    if (parsedUsage.success) {
        base.usage = parsedUsage.data;
    }
    return base;
}

type ReadJsonResult =
    | { status: 'missing' }
    | { status: 'ok'; data: unknown };

/**
 * Distinguish genuinely missing files (ENOENT) from unreadable or corrupt files
 * so EIO/EACCES/bad JSON never silently resets enabled=true or overwrites state (P1-3).
 */
async function readJsonFileChecked(filePath: string): Promise<ReadJsonResult> {
    let text: string;
    try {
        text = await readFile(filePath, 'utf8');
    } catch (error: any) {
        if (error && typeof error === 'object' && error.code === 'ENOENT') {
            return { status: 'missing' };
        }
        throw new StewardStoreError('storage-unreadable', 'Unable to read steward state file');
    }
    try {
        return { status: 'ok', data: JSON.parse(text) };
    } catch {
        throw new StewardStoreError('storage-corrupt', 'Steward state file is corrupted');
    }
}

/**
 * Keep negative suppression rules prioritized so accumulating positive rules
 * can never evict older negative preferences beyond MAX_PERSISTED_MEMORIES (P2-6).
 */
function trimMemoriesPreservingNegatives(memories: StewardMemoryRule[]): StewardMemoryRule[] {
    if (memories.length <= MAX_PERSISTED_MEMORIES) return memories;
    const negatives = memories.filter(item => item.polarity === 'negative');
    const positives = memories.filter(item => item.polarity !== 'negative');
    const keptNegatives = negatives.slice(0, MAX_PERSISTED_MEMORIES);
    const remainingSlots = Math.max(0, MAX_PERSISTED_MEMORIES - keptNegatives.length);
    const keptPositives = positives.slice(0, remainingSlots);
    return [...keptNegatives, ...keptPositives].sort((a, b) => b.updatedAt - a.updatedAt);
}

function trimMapByCount<T>(record: Record<string, T>, maxEntries: number): void {
    const keys = Object.keys(record);
    if (keys.length <= maxEntries) return;
    const drop = keys.length - maxEntries;
    for (let i = 0; i < drop; i++) {
        delete record[keys[i]];
    }
}

function trimSessionTrackers(trackers: Record<string, SessionTurnTracker>): void {
    const entries = Object.entries(trackers);
    if (entries.length <= MAX_TRACKED_SESSIONS) return;
    entries.sort((a, b) => a[1].updatedAt - b[1].updatedAt);
    const drop = entries.length - MAX_TRACKED_SESSIONS;
    for (let i = 0; i < drop; i++) {
        delete trackers[entries[i][0]];
    }
}

export interface StewardAdvisePreFlight {
    revision: number;
    config: StewardConfig;
    muted: boolean;
    memories: StewardMemoryRule[];
    alreadyEvaluated: boolean;
    turnSeq: number;
    lastSuggestedSeq: number | null;
    stats: StewardUsageStats;
}

export class StewardStore {
    private readonly dir: string;
    private readonly statePath: string;
    private queue: Promise<unknown> = Promise.resolve();

    private loaded = false;
    private state: PersistedStewardState = createDefaultState();

    constructor(baseDir: string) {
        this.dir = baseDir;
        this.statePath = join(this.dir, 'steward-state.json');
    }

    private runExclusive<T>(fn: () => Promise<T>): Promise<T> {
        const next = this.queue.then(fn, fn);
        this.queue = next.then(() => undefined, () => undefined);
        return next;
    }

    private async ensureLoaded(): Promise<void> {
        if (this.loaded) return;
        const single = await readJsonFileChecked(this.statePath);
        if (single.status === 'ok') {
            this.state = parsePersistedState(single.data);
            this.loaded = true;
            return;
        }
        // Seamless one-time read fallback if legacy split files exist on disk.
        const [legacyConfig, legacyMemories, legacyLogs, legacySessions, legacyUsage] = await Promise.all([
            readJsonFileChecked(join(this.dir, 'config.json')),
            readJsonFileChecked(join(this.dir, 'memories.json')),
            readJsonFileChecked(join(this.dir, 'logs.json')),
            readJsonFileChecked(join(this.dir, 'sessions.json')),
            readJsonFileChecked(join(this.dir, 'usage.json')),
        ]);
        const migrated = createDefaultState();
        if (legacyConfig.status === 'ok') {
            const parsed = PersistedStewardConfigSchema.safeParse(legacyConfig.data);
            if (!parsed.success) {
                throw new StewardStoreError('storage-corrupt', 'Legacy steward config is corrupted');
            }
            migrated.config = {
                ...parsed.data,
                talkativeness: parsed.data.talkativeness ?? 'chatty',
                autoAdvanceMaxSteps: parsed.data.autoAdvanceMaxSteps ?? DEFAULT_STEWARD_AUTO_ADVANCE_MAX_STEPS,
            };
        }
        if (legacyMemories.status === 'ok') {
            migrated.memories = trimMemoriesPreservingNegatives(parseItemsSafely(legacyMemories.data, StewardMemoryRuleSchema));
        }
        if (legacyLogs.status === 'ok') {
            migrated.logs = parseItemsSafely(legacyLogs.data, StewardJudgmentRecordSchema, repairLegacyLogItem).slice(0, MAX_PERSISTED_LOGS);
        }
        if (legacySessions.status === 'ok' && legacySessions.data && typeof legacySessions.data === 'object' && !Array.isArray(legacySessions.data)) {
            const ls = legacySessions.data as Record<string, unknown>;
            if (Array.isArray(ls.mutedSessionIds)) {
                migrated.mutedSessionIds = ls.mutedSessionIds.filter((x): x is string => typeof x === 'string').slice(-MAX_MUTED_SESSIONS);
            }
        }
        if (legacyUsage.status === 'ok') {
            const parsed = UsageStoreSchema.safeParse(legacyUsage.data);
            if (parsed.success) migrated.usage = parsed.data;
        }
        this.state = migrated;
        this.loaded = true;
    }

    /**
     * Transactional atomic write: mutate a cloned copy, bump revision, persist to
     * single file via tmp+rename, and only commit to memory once rename succeeds (P2-14).
     */
    private async mutate<T>(fn: (draft: PersistedStewardState) => { changed: boolean; result: T }): Promise<T> {
        return this.runExclusive(async () => {
            await this.ensureLoaded();
            const draft = cloneState(this.state);
            const { changed, result } = fn(draft);
            if (!changed) return result;
            draft.revision += 1;
            await atomicWriteJson(this.statePath, draft);
            this.state = draft;
            return result;
        });
    }

    private computeUsageStatsFrom(state: PersistedStewardState, nowMs: number): StewardUsageStats {
        const todayKey = dayKey(nowMs);
        const today = state.usage.daily[todayKey]
            ? mergeUsageBuckets([state.usage.daily[todayKey]])
            : createEmptyStewardUsageBucket();

        const last7Keys = new Set<string>();
        for (let i = 0; i < 7; i++) {
            last7Keys.add(dayKey(nowMs - i * 86_400_000));
        }
        const last7Buckets = Object.entries(state.usage.daily)
            .filter(([key]) => last7Keys.has(key))
            .map(([, bucket]) => bucket);

        return {
            today,
            last7d: mergeUsageBuckets(last7Buckets),
            all: mergeUsageBuckets([state.usage.all]),
        };
    }

    private trimOldDailyBuckets(state: PersistedStewardState): void {
        const keys = Object.keys(state.usage.daily).sort();
        if (keys.length <= MAX_DAILY_BUCKETS) return;
        const dropCount = keys.length - MAX_DAILY_BUCKETS;
        for (let i = 0; i < dropCount; i++) {
            delete state.usage.daily[keys[i]];
        }
    }

    // Recover the small gap between a durable task and its outcome, including
    // after a restart. Check the in-memory task index, never scan task files.
    async reconcileAssignments(hasTask: (sessionId: string, logId: string) => boolean, nowMs: number): Promise<void> {
        const missing = await this.runExclusive(async () => {
            await this.ensureLoaded();
            return this.state.logs.filter(log => log.outcome === 'suggested' && log.suggestion?.assignment
                && hasTask(log.sessionId, log.id)).map(log => log.id);
        });
        for (const id of missing) await this.recordOutcome(id, 'accepted', nowMs);
    }

    async getSnapshotData(sessionId?: string, nowMs = Date.now()): Promise<{
        revision: number;
        config: StewardConfig;
        sessionMuted: boolean;
        recentLogs: StewardJudgmentRecord[];
        memories: StewardMemoryRule[];
        stats: StewardUsageStats;
    }> {
        return this.runExclusive(async () => {
            await this.ensureLoaded();
            const filtered = sessionId
                ? this.state.logs.filter(l => l.sessionId === sessionId)
                : this.state.logs;
            return {
                revision: this.state.revision,
                config: structuredClone(this.state.config),
                sessionMuted: sessionId ? this.state.mutedSessionIds.includes(sessionId) : false,
                recentLogs: filtered.slice(0, 30).map(l => structuredClone(l)),
                memories: this.state.memories.map(m => structuredClone(m)),
                stats: this.computeUsageStatsFrom(this.state, nowMs),
            };
        });
    }

    async getConfig(): Promise<StewardConfig> {
        return this.runExclusive(async () => {
            await this.ensureLoaded();
            return structuredClone(this.state.config);
        });
    }

    async isSessionMuted(sessionId: string): Promise<boolean> {
        return this.runExclusive(async () => {
            await this.ensureLoaded();
            return this.state.mutedSessionIds.includes(sessionId);
        });
    }

    async getUsageStats(nowMs = Date.now()): Promise<StewardUsageStats> {
        return this.runExclusive(async () => {
            await this.ensureLoaded();
            return this.computeUsageStatsFrom(this.state, nowMs);
        });
    }

    async updateConfig(rawPatch: StewardConfigPatch): Promise<StewardConfig> {
        const patch = StewardConfigPatchSchema.parse(rawPatch);
        return this.mutate(draft => {
            const nextThresholds = {
                ...draft.config.thresholds,
                ...(patch.thresholds?.minTurns !== undefined ? { minTurns: patch.thresholds.minTurns } : {}),
                ...(patch.thresholds?.minChars !== undefined ? { minChars: patch.thresholds.minChars } : {}),
                ...(patch.thresholds?.cooldownTurns !== undefined ? { cooldownTurns: patch.thresholds.cooldownTurns } : {}),
                ...(patch.thresholds?.allowWithDraft !== undefined ? { allowWithDraft: patch.thresholds.allowWithDraft } : {}),
            };
            const engineChanged = patch.engine !== undefined && patch.engine !== draft.config.engine;
            const modelChanged = patch.model !== undefined && patch.model !== draft.config.model;
            const merged = StewardConfigSchema.parse({
                enabled: patch.enabled !== undefined ? patch.enabled : draft.config.enabled,
                mode: patch.mode !== undefined ? patch.mode : draft.config.mode,
                talkativeness: patch.talkativeness !== undefined ? patch.talkativeness : (draft.config.talkativeness ?? 'chatty'),
                autoAdvanceMaxSteps: patch.autoAdvanceMaxSteps !== undefined ? patch.autoAdvanceMaxSteps : draft.config.autoAdvanceMaxSteps,
                engine: patch.engine !== undefined ? patch.engine : draft.config.engine,
                model: patch.model ?? (engineChanged ? 'default' : draft.config.model),
                effort: patch.effort ?? (engineChanged || modelChanged ? 'default' : draft.config.effort),
                thresholds: nextThresholds,
                routing: patch.routingChange ? changeStewardRouting(draft.config.routing, patch.routingChange) : draft.config.routing,
            });
            draft.config = merged;
            return { changed: true, result: structuredClone(merged) };
        });
    }

    async setSessionMuted(sessionId: string, muted: boolean): Promise<boolean> {
        return this.mutate(draft => {
            const set = new Set(draft.mutedSessionIds);
            if (muted) set.add(sessionId);
            else set.delete(sessionId);
            draft.mutedSessionIds = [...set].slice(-MAX_MUTED_SESSIONS);
            return { changed: true, result: muted };
        });
    }

    /**
     * Reads current pre-flight gate inputs and durably advances the session's
     * monotonic observed-turn ordinal once per distinct eligible turnId (P1-2, P2-15).
     */
    async prepareAdvise(
        sessionId: string,
        turnId: string,
        hasDraft = false,
        nowMs = Date.now(),
    ): Promise<StewardAdvisePreFlight> {
        return this.mutate(draft => {
            const key = turnCacheKey(sessionId, turnId);
            const alreadyEvaluated = draft.evaluatedTurnKeys.includes(key);
            const muted = draft.mutedSessionIds.includes(sessionId);
            const draftBlocked = hasDraft && !draft.config.thresholds.allowWithDraft;
            const existingTracker = draft.sessionTurns[sessionId];
            let changed = false;
            let turnSeq = existingTracker?.turnSeq ?? 0;
            const lastSuggestedSeq = existingTracker?.lastSuggestedSeq ?? null;

            if (draft.config.enabled && !muted && !draftBlocked && !alreadyEvaluated) {
                let tracker = existingTracker;
                if (!tracker) {
                    tracker = { turnSeq: 0, lastSuggestedSeq: null, seenTurnIds: [], updatedAt: nowMs };
                    draft.sessionTurns[sessionId] = tracker;
                }
                if (!tracker.seenTurnIds.includes(turnId)) {
                    tracker.turnSeq += 1;
                    tracker.seenTurnIds.push(turnId);
                    if (tracker.seenTurnIds.length > MAX_SEEN_TURNS_PER_SESSION) {
                        tracker.seenTurnIds = tracker.seenTurnIds.slice(-MAX_SEEN_TURNS_PER_SESSION);
                    }
                    tracker.updatedAt = nowMs;
                    trimSessionTrackers(draft.sessionTurns);
                    changed = true;
                }
                turnSeq = tracker.turnSeq;
            }

            return {
                changed,
                result: {
                    revision: changed ? draft.revision + 1 : draft.revision,
                    config: structuredClone(draft.config),
                    muted,
                    memories: draft.memories.map(m => structuredClone(m)),
                    alreadyEvaluated,
                    turnSeq,
                    lastSuggestedSeq,
                    stats: this.computeUsageStatsFrom(draft, nowMs),
                },
            };
        });
    }

    private applyJudgmentToDraft(
        draft: PersistedStewardState,
        rawRecord: StewardJudgmentRecord,
        opts?: { recordUsage?: boolean; markEvaluated?: boolean; suggestedTurnSeq?: number },
    ): { record: StewardJudgmentRecord; stats: StewardUsageStats; revision: number } {
        const record = StewardJudgmentRecordSchema.parse({
            ...rawRecord,
            summary: sanitizeSummary(rawRecord.summary, 'Steward judgment'),
        });
        draft.logs.unshift(record);
        if (draft.logs.length > MAX_PERSISTED_LOGS) {
            draft.logs = draft.logs.slice(0, MAX_PERSISTED_LOGS);
        }

        if (opts?.markEvaluated !== false && record.outcome !== 'cancelled') {
            const key = turnCacheKey(record.sessionId, record.turnId);
            if (!draft.evaluatedTurnKeys.includes(key)) {
                draft.evaluatedTurnKeys.push(key);
                if (draft.evaluatedTurnKeys.length > MAX_EVALUATED_TURN_KEYS) {
                    draft.evaluatedTurnKeys = draft.evaluatedTurnKeys.slice(-MAX_EVALUATED_TURN_KEYS);
                }
            }
        }

        if (opts?.recordUsage !== false) {
            const key = dayKey(record.createdAt);
            const dailyBucket = draft.usage.daily[key] ?? createEmptyStewardUsageBucket();
            const mKey = modelBucketKey(record.engine, record.model, record.effort);
            const payload = {
                modelKey: mKey,
                outcome: record.outcome,
                durationMs: record.durationMs,
                usage: record.usage,
            };
            applyRunToBucket(dailyBucket, payload);
            applyRunToBucket(draft.usage.all, payload);
            draft.usage.daily[key] = dailyBucket;
            this.trimOldDailyBuckets(draft);
        }

        if (typeof opts?.suggestedTurnSeq === 'number' && record.outcome === 'suggested') {
            const tracker = draft.sessionTurns[record.sessionId] ?? {
                turnSeq: opts.suggestedTurnSeq,
                lastSuggestedSeq: null,
                seenTurnIds: [record.turnId],
                updatedAt: record.createdAt,
            };
            tracker.lastSuggestedSeq = opts.suggestedTurnSeq;
            tracker.updatedAt = record.createdAt;
            draft.sessionTurns[record.sessionId] = tracker;
            trimSessionTrackers(draft.sessionTurns);
        }

        return {
            record: structuredClone(record),
            stats: this.computeUsageStatsFrom(draft, record.createdAt),
            revision: draft.revision + 1,
        };
    }

    async appendJudgment(
        rawRecord: StewardJudgmentRecord,
        opts?: { recordUsage?: boolean; markEvaluated?: boolean; suggestedTurnSeq?: number },
    ): Promise<{ record: StewardJudgmentRecord; stats: StewardUsageStats; revision: number }> {
        return this.mutate(draft => ({
            changed: true,
            result: this.applyJudgmentToDraft(draft, rawRecord, opts),
        }));
    }

    /**
     * Re-verify live config, mute state, and preference memories INSIDE the same exclusive
     * store mutation that appends the judgment so no queued revoke/mute/disable can interleave
     * between live verification and disk commit (P2-3).
     */
    async commitJudgment(
        sessionId: string,
        resolve: (live: {
            config: StewardConfig;
            sessionMuted: boolean;
            memories: StewardMemoryRule[];
        }) => {
            record: StewardJudgmentRecord;
            opts?: { recordUsage?: boolean; markEvaluated?: boolean; suggestedTurnSeq?: number };
            cancelled?: boolean;
        } | null,
    ): Promise<{ record: StewardJudgmentRecord; stats: StewardUsageStats; revision: number; cancelled?: boolean } | null> {
        return this.mutate(draft => {
            const decision = resolve({
                config: structuredClone(draft.config),
                sessionMuted: draft.mutedSessionIds.includes(sessionId),
                memories: draft.memories.map(m => structuredClone(m)),
            });
            if (!decision) {
                return { changed: false, result: null };
            }
            const committed = this.applyJudgmentToDraft(draft, decision.record, decision.opts);
            return {
                changed: true,
                result: {
                    ...committed,
                    ...(decision.cancelled ? { cancelled: true } : {}),
                },
            };
        });
    }

    private decrementMemoryEvidence(draft: PersistedStewardState, memoryId: string): void {
        const idx = draft.memories.findIndex(item => item.id === memoryId);
        if (idx === -1) return;
        const target = draft.memories[idx];
        // Manually edited rules are user-authored and isolated from passive/historical evidence rollback (P2-7).
        if (MANUAL_EDIT_LABELS.has(target.evidenceLabel)) return;
        target.evidenceCount = Math.max(0, target.evidenceCount - 1);
        // Never delete a revoked rule tombstone so later feedback flips cannot resurrect it (P2-7).
        if (target.evidenceCount === 0 && target.state !== 'revoked') {
            draft.memories.splice(idx, 1);
        }
    }

    private applyPreferenceEvidenceInDraft(
        draft: PersistedStewardState,
        input: {
            preferredMemoryId?: string | null;
            key: string;
            polarity: StewardMemoryPolarity;
            scope: StewardMemoryScope;
            scopeTarget: string | null;
            trigger: string;
            choice: string;
            evidenceLabel: string;
            note?: string | null;
            nowMs: number;
        },
    ): StewardMemoryRule | undefined {
        // When the judgment cited a specific matchedPreferenceId and polarity aligns,
        // credit that exact rule instead of accidentally updating a different same-key rule (R6 P2-1).
        const existingById = input.preferredMemoryId
            ? draft.memories.find(
                item => item.id === input.preferredMemoryId
                    && item.kind === 'preference'
                    && item.polarity === input.polarity,
            )
            : undefined;
        const existing = existingById ?? draft.memories.find(
            item => item.kind === 'preference'
                && item.key === input.key
                && item.polarity === input.polarity
                && item.scope === input.scope
                && (item.scopeTarget ?? null) === input.scopeTarget,
        );
        if (existing) {
            // Respect revoked rules: passive feedback/outcomes NEVER resurrect a revoked rule (P2-6).
            if (existing.state === 'revoked') {
                return undefined;
            }
            existing.evidenceCount += 1;
            // Preserve manual-edit authorship label so passive acceptance never re-exposes a manual rule to rollback (R6 P2-1).
            if (!MANUAL_EDIT_LABELS.has(existing.evidenceLabel)) {
                existing.evidenceLabel = input.evidenceLabel;
            }
            if (input.note) {
                existing.choice = input.choice.slice(0, 400);
                existing.note = input.note.slice(0, 400);
            }
            existing.updatedAt = input.nowMs;
            draft.memories.sort((a, b) => b.updatedAt - a.updatedAt);
            return structuredClone(existing);
        }

        const rule: StewardMemoryRule = StewardMemoryRuleSchema.parse({
            id: randomUUID(),
            key: input.key,
            kind: 'preference', // NEVER auto-promotes to action_grant (confirmation-ops invariant)
            polarity: input.polarity,
            scope: input.scope,
            scopeTarget: input.scopeTarget,
            trigger: input.trigger.slice(0, 400),
            choice: input.choice.slice(0, 400),
            state: 'active',
            evidenceCount: 1,
            evidenceLabel: input.evidenceLabel,
            note: input.note ? input.note.slice(0, 400) : null,
            supersedes: null,
            createdAt: input.nowMs,
            updatedAt: input.nowMs,
        });
        draft.memories.unshift(rule);
        draft.memories = trimMemoriesPreservingNegatives(draft.memories);
        // Never return a ghost rule if capacity trimming dropped it (P2-6).
        const persisted = draft.memories.find(item => item.id === rule.id);
        return persisted ? structuredClone(persisted) : undefined;
    }

    async recordOutcome(
        logId: string,
        outcome: 'accepted' | 'dismissed',
        nowMs = Date.now(),
        language?: string,
    ): Promise<{ record: StewardJudgmentRecord | null; stats: StewardUsageStats; memory?: StewardMemoryRule; revision: number }> {
        return this.mutate<{ record: StewardJudgmentRecord | null; stats: StewardUsageStats; memory?: StewardMemoryRule; revision: number }>(draft => {
            const record = draft.logs.find(item => item.id === logId);
            if (!record) {
                return {
                    changed: false,
                    result: { record: null, stats: this.computeUsageStatsFrom(draft, nowMs), revision: draft.revision },
                };
            }
            const alreadyDecided = record.outcome === 'accepted' || record.outcome === 'dismissed' || Boolean(draft.appliedOutcomeByLogId[logId]);
            if (alreadyDecided) {
                return {
                    changed: false,
                    result: {
                        record: structuredClone(record),
                        stats: this.computeUsageStatsFrom(draft, nowMs),
                        revision: draft.revision,
                    },
                };
            }

            record.outcome = outcome;
            const key = dayKey(record.createdAt);
            const daily = draft.usage.daily[key] ?? createEmptyStewardUsageBucket();
            if (outcome === 'accepted') {
                daily.accepted += 1;
                draft.usage.all.accepted += 1;
            } else {
                daily.dismissed += 1;
                draft.usage.all.dismissed += 1;
            }
            draft.usage.daily[key] = daily;

            let memory: StewardMemoryRule | undefined;
            const copy = stewardMemoryCopy(language ?? record.language);
            const memoryKey = record.memoryKey || record.suggestion?.memoryKey || record.optionRecommendation?.memoryKey;
            const polarity: StewardMemoryPolarity = outcome === 'accepted' ? 'positive' : 'negative';
            // Explicit thumbs feedback already recorded for this log takes precedence over passive outcome (P2-7).
            const hasExplicitFeedback = Boolean(draft.appliedFeedbackByLogId[logId]);
            // Dismissing a capsule with × only hides that single item; only explicit thumbs-down creates a
            // negative suppression rule so users can freely dismiss without permanently muting a whole category.
            // A confirmed dispatch is also not an endorsement of its eventual result.
            if (outcome === 'accepted' && memoryKey && !hasExplicitFeedback && !record.suggestion?.assignment && record.suggestion?.kind !== 'commentary') {
                const trigger = record.suggestion?.reason
                    || record.optionRecommendation?.basis
                    || record.summary;
                const choice = record.suggestion?.ctaLabel || record.optionRecommendation?.optionText || record.summary;
                const matchedPrefId = record.optionRecommendation?.matchedPreferenceId || record.suggestion?.matchedPreferenceId || null;
                memory = this.applyPreferenceEvidenceInDraft(draft, {
                    preferredMemoryId: matchedPrefId,
                    key: memoryKey,
                    polarity: 'positive',
                    scope: record.projectPath ? 'project' : 'global',
                    scopeTarget: record.projectPath ?? null,
                    trigger,
                    choice,
                    evidenceLabel: copy.accepted,
                    nowMs,
                });
            }

            draft.appliedOutcomeByLogId[logId] = {
                outcome,
                memoryId: memory?.id ?? null,
                polarity: memory ? polarity : null,
            };
            trimMapByCount(draft.appliedOutcomeByLogId, MAX_APPLIED_LOG_REFS);

            return {
                changed: true,
                result: {
                    record: structuredClone(record),
                    stats: this.computeUsageStatsFrom(draft, nowMs),
                    revision: draft.revision + 1,
                    ...(memory ? { memory } : {}),
                },
            };
        });
    }

    async recordFeedback(
        logId: string,
        feedback: StewardFeedback,
        note?: string | null,
        nowMs = Date.now(),
        language?: string,
    ): Promise<{ record: StewardJudgmentRecord | null; memory?: StewardMemoryRule }> {
        return this.mutate<{ record: StewardJudgmentRecord | null; memory?: StewardMemoryRule }>(draft => {
            const record = draft.logs.find(item => item.id === logId);
            if (!record) return { changed: false, result: { record: null } };

            const trimmedNote = note?.trim() || null;
            record.feedback = feedback;
            if (trimmedNote !== null) {
                record.feedbackNote = trimmedNote.slice(0, 400);
            } else if (draft.appliedFeedbackByLogId[logId]?.feedback !== feedback) {
                record.feedbackNote = null;
            }

            const polarity: StewardMemoryPolarity = feedback === 'up' ? 'positive' : 'negative';
            const priorFeedback = draft.appliedFeedbackByLogId[logId];

            // Case 1: Same polarity repeat (e.g., thumbs-down followed by adding a note) -> idempotent! (P2-6)
            if (priorFeedback && priorFeedback.feedback === feedback) {
                const existingMem = priorFeedback.memoryId
                    ? draft.memories.find(m => m.id === priorFeedback.memoryId)
                    : undefined;
                if (existingMem && existingMem.state === 'active' && trimmedNote) {
                    existingMem.choice = trimmedNote.slice(0, 400);
                    existingMem.note = trimmedNote.slice(0, 400);
                    existingMem.updatedAt = nowMs;
                    draft.memories.sort((a, b) => b.updatedAt - a.updatedAt);
                }
                return {
                    changed: true,
                    result: {
                        record: structuredClone(record),
                        ...(existingMem && existingMem.state === 'active' ? { memory: structuredClone(existingMem) } : {}),
                    },
                };
            }

            // Case 2: Flipping feedback polarity -> roll back prior opposite evidence cleanly (P2-6).
            if (priorFeedback) {
                if (priorFeedback.memoryId) {
                    this.decrementMemoryEvidence(draft, priorFeedback.memoryId);
                }
                delete draft.appliedFeedbackByLogId[logId];
            }
            const priorOutcome = draft.appliedOutcomeByLogId[logId];
            if (priorOutcome?.memoryId && priorOutcome.polarity && priorOutcome.polarity !== polarity) {
                this.decrementMemoryEvidence(draft, priorOutcome.memoryId);
                priorOutcome.memoryId = null;
                priorOutcome.polarity = null;
            }

            const copy = stewardMemoryCopy(language ?? record.language);
            const rawMemoryKey = record.memoryKey
                || record.suggestion?.memoryKey
                || record.optionRecommendation?.memoryKey;
            // Commentary feedback must ALWAYS remain isolated in the commentary namespace so
            // an untrusted model memoryKey (e.g. "suggest-delegate") can never suppress unrelated actions.
            const memoryKey = record.suggestion?.kind === 'commentary'
                ? (rawMemoryKey && rawMemoryKey.startsWith('commentary:') && rawMemoryKey !== 'commentary:note'
                    ? rawMemoryKey
                    : `commentary-${record.id.slice(0, 8)}`)
                : (rawMemoryKey || `feedback-${record.id.slice(0, 8)}`);
            const trigger = record.suggestion?.reason || record.summary || copy.similarTurn;
            const choice = trimmedNote
                ? trimmedNote
                : feedback === 'up'
                    ? (record.suggestion?.ctaLabel || record.optionRecommendation?.optionText || record.summary)
                    : copy.reduceOrCorrect(record.suggestion?.ctaLabel || record.summary);

            const matchedPrefId = polarity === 'positive'
                ? (record.optionRecommendation?.matchedPreferenceId || record.suggestion?.matchedPreferenceId || null)
                : null;
            const memory = this.applyPreferenceEvidenceInDraft(draft, {
                preferredMemoryId: matchedPrefId,
                key: memoryKey,
                polarity,
                scope: record.projectPath ? 'project' : 'global',
                scopeTarget: record.projectPath ?? null,
                trigger,
                choice,
                evidenceLabel: feedback === 'up' ? copy.thumbsUp : copy.thumbsDown,
                note: trimmedNote,
                nowMs,
            });

            // ALWAYS record appliedFeedbackByLogId even if matching rule is revoked/capped so
            // subsequent passive recordOutcome never injects conflicting evidence (P2-7).
            draft.appliedFeedbackByLogId[logId] = {
                feedback,
                memoryId: memory?.id ?? null,
                polarity,
            };
            trimMapByCount(draft.appliedFeedbackByLogId, MAX_APPLIED_LOG_REFS);

            return {
                changed: true,
                result: {
                    record: structuredClone(record),
                    ...(memory ? { memory } : {}),
                },
            };
        });
    }

    async upsertMemory(input: {
        id?: string;
        key?: string;
        polarity: StewardMemoryPolarity;
        scope: StewardMemoryScope;
        scopeTarget?: string | null;
        trigger: string;
        choice: string;
        note?: string | null;
        language?: string;
    }, nowMs = Date.now()): Promise<StewardMemoryRule> {
        return this.mutate(draft => {
            if (input.id) {
                const existing = draft.memories.find(item => item.id === input.id);
                // Reject editing an unknown ID instead of silently inserting on a different machine (P1-4).
                if (!existing) {
                    throw new StewardStoreError('not-found', 'Preference rule not found on this machine');
                }
                if (existing.kind !== 'preference') {
                    throw new StewardStoreError('forbidden', 'Only preference rules can be edited in Phase 1');
                }
                const copy = stewardMemoryCopy(input.language);
                existing.polarity = input.polarity;
                existing.scope = input.scope;
                // Honor explicit `scopeTarget: null` to clear a project path back to wildcard (R6 P2-5).
                existing.scopeTarget = input.scope === 'global'
                    ? null
                    : (input.scopeTarget !== undefined ? input.scopeTarget : (existing.scopeTarget ?? null));
                existing.trigger = input.trigger.trim().slice(0, 400);
                existing.choice = input.choice.trim().slice(0, 400);
                existing.note = input.note !== undefined ? (input.note ? input.note.trim().slice(0, 400) : null) : (existing.note ?? null);
                existing.state = 'active';
                // Mark as user-authored and detach prior auto-evidence links so old log feedback
                // can never decrement or delete a manually edited rule (P2-7).
                existing.evidenceLabel = copy.manualEdit;
                existing.evidenceCount = Math.max(1, existing.evidenceCount);
                for (const ref of Object.values(draft.appliedOutcomeByLogId)) {
                    if (ref.memoryId === existing.id) {
                        ref.memoryId = null;
                        ref.polarity = null;
                    }
                }
                for (const ref of Object.values(draft.appliedFeedbackByLogId)) {
                    if (ref.memoryId === existing.id) {
                        ref.memoryId = null;
                    }
                }
                existing.updatedAt = nowMs;
                draft.memories.sort((a, b) => b.updatedAt - a.updatedAt);
                return { changed: true, result: structuredClone(existing) };
            }

            const copy = stewardMemoryCopy(input.language);
            const rule: StewardMemoryRule = StewardMemoryRuleSchema.parse({
                id: randomUUID(),
                key: input.key?.trim() || `custom-${randomUUID().slice(0, 8)}`,
                kind: 'preference',
                polarity: input.polarity,
                scope: input.scope,
                scopeTarget: input.scope === 'global' ? null : (input.scopeTarget ?? null),
                trigger: input.trigger.trim().slice(0, 400),
                choice: input.choice.trim().slice(0, 400),
                state: 'active',
                evidenceCount: 1,
                evidenceLabel: copy.manualEdit,
                note: input.note ? input.note.trim().slice(0, 400) : null,
                supersedes: null,
                createdAt: nowMs,
                updatedAt: nowMs,
            });
            draft.memories.unshift(rule);
            draft.memories = trimMemoriesPreservingNegatives(draft.memories);
            // Reject explicitly when 120-rule negative priority cap prevents persisting a new positive rule (P2-6).
            if (!draft.memories.some(item => item.id === rule.id)) {
                throw new StewardStoreError('memory-limit-reached', 'Preference memory limit reached; remove an existing rule first');
            }
            return { changed: true, result: structuredClone(rule) };
        });
    }

    async toggleMemoryState(id: string, state: StewardMemoryState, nowMs = Date.now()): Promise<StewardMemoryRule | null> {
        return this.mutate(draft => {
            const existing = draft.memories.find(item => item.id === id);
            if (!existing) return { changed: false, result: null };
            existing.state = state;
            existing.updatedAt = nowMs;
            return { changed: true, result: structuredClone(existing) };
        });
    }

    async deleteMemory(id: string): Promise<boolean> {
        return this.mutate(draft => {
            const before = draft.memories.length;
            draft.memories = draft.memories.filter(item => item.id !== id);
            if (draft.memories.length === before) return { changed: false, result: false };
            return { changed: true, result: true };
        });
    }
}
