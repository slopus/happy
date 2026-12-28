import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, realpath, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import {
    GLOBAL_STEWARD_BOT_ID,
    StewardBotConfigReadRequestSchema,
    StewardBotConfigWriteRequestSchema,
    StewardBotCreateRequestSchema,
    StewardBotDeleteRequestSchema,
    StewardBotIdSchema,
    StewardBotLaunchRequestSchema,
    StewardBotListRequestSchema,
    StewardBotSkillCatalogRequestSchema,
    StewardBotThreadContextReadRequestSchema,
    StewardBotThreadContextWriteRequestSchema,
    buildBlankStewardBotDefaults,
    buildGlobalStewardSeedDefaults,
    getStewardBotTemplate,
    normalizeStewardBotSkillScope,
    toLegacyStewardBotAvatar,
    type DelegatableBotSummary,
    type GoalProjectStewardConfigData,
    type StewardBotConfigData,
    type StewardBotConfigResponse,
    type StewardBotCreateResponse,
    type StewardBotDeleteResponse,
    type StewardBotGoalProjectRef,
    type StewardBotHandoffSnapshot,
    type StewardBotLaunchResponse,
    type StewardBotListResponse,
    type StewardBotSkillCatalogResponse,
    type StewardBotSkillScope,
    type StewardBotSummary,
    type StewardBotThreadContextResponse,
} from '@slopus/happy-wire';
import { scanLocalSkillCatalog } from './botSkillIsolation';
import {
    StewardBotAlreadyExistsError,
    ensureStewardBotInitialized,
    readStewardBotConfig,
    writeStewardBotConfig,
    type StewardBotFallbackMeta,
} from '@/modules/goalBoard/stewardBotStore';
import {
    readStewardBotThreadContext,
    sanitizeAttachedSessions,
    writeStewardBotThreadContext,
} from './threadContextStore';
import type { SpawnSessionOptions, SpawnSessionResult } from '@/modules/common/registerCommonHandlers';

export interface AuthorizedProjectScope {
    scopePath: string;
    defaultGoalProject: StewardBotGoalProjectRef;
}

export interface GlobalStewardBotServiceOptions {
    botsRoot: string;
    defaultWorkingDirectory?: string;
    spawn: (options: SpawnSessionOptions) => Promise<SpawnSessionResult>;
    /** Fail-closed verifier that resolves a requested goal-first-ops project/feature into canonical metadata. */
    authorizeGoalProject?: (input: { projectPath: string; featurePath?: string }) => Promise<StewardBotGoalProjectRef | null>;
    /** Fail-closed verifier for project-scoped Steward Bot archive directories. */
    authorizeProjectScope?: (scopePath: string) => Promise<AuthorizedProjectScope | null>;
    /** Fail-closed verifier that binds a sessionId to the authorized bot/project scope before thread-context reads/writes. */
    authorizeThreadSession?: (input: { sessionId: string; botId?: string; scopePath: string }) => Promise<boolean>;
    /** Pre-spawn verifier for handoffSourceSessionId so ineligible/privileged sessions never enter Layer 2 bindings. */
    authorizeHandoffSource?: (sourceSessionId: string) => Promise<{ allowed: boolean; reason?: string }>;
    /** Optional lossless portable history mounter for ordinary-session handoff into a fresh Steward Bot thread. */
    mountHandoffHistory?: (input: { sourceSessionId: string; targetSessionId: string }) => Promise<StewardBotHandoffSnapshot>;
}

export interface ResolvedDelegatableBot {
    botId: string;
    name: string;
    agent: 'codex' | 'antigravity' | 'claude';
    model?: string;
    effort?: string;
    memoryEnabled: boolean;
    allowDelegation: boolean;
    skillScope: StewardBotSkillScope;
    scopePath: string;
    avatar: StewardBotSummary['avatar'];
    mascot?: StewardBotSummary['mascot'];
    summary: string;
}

export interface GlobalStewardBotService {
    readonly botsRoot: string;
    list(raw: unknown): Promise<StewardBotListResponse>;
    create(raw: unknown): Promise<StewardBotCreateResponse>;
    delete(raw: unknown): Promise<StewardBotDeleteResponse>;
    configRead(raw: unknown): Promise<StewardBotConfigResponse>;
    configWrite(raw: unknown): Promise<StewardBotConfigResponse>;
    launch(raw: unknown): Promise<StewardBotLaunchResponse>;
    skillCatalog(raw?: unknown): Promise<StewardBotSkillCatalogResponse>;
    threadContextRead(raw: unknown): Promise<StewardBotThreadContextResponse>;
    threadContextWrite(raw: unknown): Promise<StewardBotThreadContextResponse>;
    authorizeBotScope(botId: string): Promise<{ scopePath: string; name: string; avatar: StewardBotSummary['avatar']; mascot?: StewardBotSummary['mascot']; skillScope?: StewardBotSkillScope; memoryEnabled?: boolean; onboarding?: StewardBotSummary['onboarding'] } | null>;
    resolveDelegatableBot(botId: string): Promise<ResolvedDelegatableBot | null>;
    listDelegatableBots(): Promise<DelegatableBotSummary[]>;
}

const BOTS_ROOT_CREATE_LOCK_DIR = '.steward-bots-create.lock';
const BOTS_LOCK_OWNER_PATTERN = /^owner-[a-f0-9-]+\.json$/i;
const O_NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const O_NONBLOCK = constants.O_NONBLOCK ?? 0;

function sleep(ms: number): Promise<void> {
    return new Promise(resolveWait => setTimeout(resolveWait, ms));
}

function isPidAlive(pid: number): boolean {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'EPERM';
    }
}

async function readRootLockOwnerPid(filePath: string): Promise<number | null> {
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
        handle = await open(filePath, constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
        const info = await handle.stat();
        if (!info.isFile() || info.size > 4096) return null;
        const buf = Buffer.alloc(info.size);
        let offset = 0;
        while (offset < info.size) {
            const { bytesRead } = await handle.read(buf, offset, info.size - offset, offset);
            if (bytesRead <= 0) break;
            offset += bytesRead;
        }
        const parsed = JSON.parse(buf.subarray(0, offset).toString('utf8')) as { pid?: unknown };
        return typeof parsed.pid === 'number' ? parsed.pid : null;
    } catch {
        return null;
    } finally {
        await handle?.close().catch(() => undefined);
    }
}

function buildFallbackMeta(botId: string, language?: string): StewardBotFallbackMeta {
    if (botId === GLOBAL_STEWARD_BOT_ID) {
        const seed = buildGlobalStewardSeedDefaults(language);
        return {
            projectTitle: seed.name,
            botName: seed.name,
            explicitBotName: false,
            templateId: seed.templateId,
            defaultAgent: seed.defaultAgent,
            avatar: seed.avatar,
            mascot: seed.avatar,
            defaultSoul: seed.soul,
            defaultMemory: seed.memory,
            language,
        };
    }
    const specialist = getStewardBotTemplate(botId, language);
    if (specialist) {
        return {
            projectTitle: specialist.name,
            botName: specialist.name,
            explicitBotName: false,
            templateId: specialist.workflowTemplateId,
            defaultAgent: specialist.defaultAgent,
            avatar: specialist.avatar,
            mascot: specialist.mascot,
            defaultSoul: specialist.soul,
            defaultMemory: specialist.memory,
            ...(specialist.onboarding ? { onboarding: specialist.onboarding } : {}),
            language,
        };
    }
    return {
        projectTitle: botId,
        botName: botId,
        explicitBotName: false,
        templateId: 'blank',
        defaultAgent: 'antigravity',
        avatar: 'project',
        mascot: 'project',
        language,
    };
}

function toSummary(botId: string, data: GoalProjectStewardConfigData): StewardBotSummary {
    const resolvedMascot = data.profile.mascot ?? data.profile.avatar ?? (botId === GLOBAL_STEWARD_BOT_ID ? 'steward' : 'project');
    const legacyAvatar = toLegacyStewardBotAvatar(resolvedMascot);
    return {
        botId,
        scope: 'global',
        name: data.profile.name,
        avatar: legacyAvatar,
        mascot: resolvedMascot,
        templateId: data.profile.templateId,
        defaultAgent: data.profile.defaultAgent,
        ...(data.profile.model ? { model: data.profile.model } : {}),
        ...(data.profile.effort ? { effort: data.profile.effort } : {}),
        ...(data.profile.memoryEnabled !== undefined ? { memoryEnabled: data.profile.memoryEnabled } : {}),
        ...(data.profile.allowDelegation !== undefined ? { allowDelegation: data.profile.allowDelegation } : {}),
        ...(data.profile.skillScope ? { skillScope: data.profile.skillScope } : {}),
        ...(data.profile.onboarding ? { onboarding: data.profile.onboarding } : {}),
        scopePath: data.scopePath,
        ...(data.profile.engineeringPath ? { engineeringPath: data.profile.engineeringPath } : {}),
        proactivePush: data.profile.proactivePush,
        initialized: data.initialized,
        updatedAt: data.profile.updatedAt,
    };
}

function toConfigData(botId: string, data: GoalProjectStewardConfigData): StewardBotConfigData {
    const resolvedMascot = data.profile.mascot ?? data.profile.avatar ?? (botId === GLOBAL_STEWARD_BOT_ID ? 'steward' : 'project');
    return {
        ...data,
        botId,
        scope: 'global',
        avatar: toLegacyStewardBotAvatar(resolvedMascot),
        mascot: resolvedMascot,
    };
}

async function isExistingNonSymlinkDirectory(target: string): Promise<string | null> {
    const trimmed = target.trim();
    if (!trimmed || !isAbsolute(trimmed)) return null;
    try {
        const info = await lstat(trimmed);
        if (info.isSymbolicLink() || !info.isDirectory()) return null;
        return await realpath(trimmed);
    } catch {
        return null;
    }
}

async function resolveExistingDirectory(target: string): Promise<string | null> {
    const trimmed = target.trim();
    if (!trimmed || !isAbsolute(trimmed)) return null;
    try {
        const resolved = await realpath(trimmed);
        const info = await lstat(resolved);
        return info.isDirectory() ? resolved : null;
    } catch {
        return null;
    }
}

export function createGlobalStewardBotService(options: GlobalStewardBotServiceOptions): GlobalStewardBotService {
    const configuredRoot = resolve(options.botsRoot);
    const launchDedupe = new Map<string, { fingerprint: string; inFlight: boolean; promise: Promise<StewardBotLaunchResponse> }>();
    const createDedupe = new Map<string, { fingerprint: string; inFlight: boolean; promise: Promise<StewardBotCreateResponse> }>();
    const deleteDedupe = new Map<string, { fingerprint: string; inFlight: boolean; promise: Promise<StewardBotDeleteResponse> }>();
    let rootCreateChain: Promise<unknown> = Promise.resolve();

    function pruneCompletedMap<T extends { inFlight: boolean }>(map: Map<string, T>): void {
        if (map.size <= 128) return;
        for (const [key, entry] of map.entries()) {
            if (!entry.inFlight) {
                map.delete(key);
                if (map.size <= 128) break;
            }
        }
    }

    /** Cross-process directory lock protecting botsRoot quota checks, directory creation, and initial seed. */
    async function withBotsRootCreateLock<T>(realRoot: string, fn: () => Promise<T>): Promise<T> {
        const prev = rootCreateChain;
        let releaseInProcess!: () => void;
        const gate = new Promise<void>(resolveGate => { releaseInProcess = resolveGate; });
        rootCreateChain = prev.then(() => gate);
        await prev;

        const lockDir = join(realRoot, BOTS_ROOT_CREATE_LOCK_DIR);
        const token = randomUUID();
        const ownerFileName = `owner-${token}.json`;
        const tmpDir = join(realRoot, `.${BOTS_ROOT_CREATE_LOCK_DIR}.tmp.${process.pid}.${token}`);
        const deadline = Date.now() + 5_000;
        let acquired = false;
        let stagedCreated = false;
        try {
            await mkdir(tmpDir, { recursive: false, mode: 0o700 });
            stagedCreated = true;
            await writeFile(
                join(tmpDir, ownerFileName),
                JSON.stringify({ token, pid: process.pid, startedAt: Date.now() }),
                { encoding: 'utf8', mode: 0o600, flag: 'wx' },
            );

            while (!acquired) {
                try {
                    await rename(tmpDir, lockDir);
                    acquired = true;
                    stagedCreated = false;
                } catch (error) {
                    const code = (error as NodeJS.ErrnoException).code;
                    if (code !== 'ENOTEMPTY' && code !== 'EEXIST') throw error;
                    const lockStat = await lstat(lockDir).catch(() => null);
                    if (lockStat && !lockStat.isSymbolicLink() && lockStat.isDirectory()) {
                        const entries = await readdir(lockDir).catch(() => [] as string[]);
                        let removedDead = false;
                        for (const entry of entries) {
                            if (!BOTS_LOCK_OWNER_PATTERN.test(entry)) continue;
                            const pid = await readRootLockOwnerPid(join(lockDir, entry));
                            if (pid !== null && !isPidAlive(pid)) {
                                await unlink(join(lockDir, entry)).catch(() => undefined);
                                removedDead = true;
                            }
                        }
                        if (removedDead || entries.length === 0) {
                            await rmdir(lockDir).catch(() => undefined);
                            if (Date.now() < deadline) continue;
                        }
                    }
                    if (Date.now() >= deadline) {
                        throw new Error('Steward Bots create lock timed out; please retry.');
                    }
                    await sleep(20);
                }
            }
            return await fn();
        } finally {
            if (acquired) {
                await unlink(join(lockDir, ownerFileName)).catch(() => undefined);
                await rmdir(lockDir).catch(() => undefined);
            } else if (stagedCreated) {
                await unlink(join(tmpDir, ownerFileName)).catch(() => undefined);
                await rmdir(tmpDir).catch(() => undefined);
            }
            releaseInProcess();
        }
    }

    async function ensureBotsRoot(): Promise<string> {
        await mkdir(configuredRoot, { recursive: true, mode: 0o700 });
        const info = await lstat(configuredRoot);
        if (info.isSymbolicLink() || !info.isDirectory()) {
            throw new Error('Global Steward Bots root must be a real directory.');
        }
        return realpath(configuredRoot);
    }

    async function resolveBotScopeDir(botId: string, createIfMissing: boolean): Promise<string | null> {
        const parsedId = StewardBotIdSchema.safeParse(botId);
        if (!parsedId.success) return null;
        const realRoot = await ensureBotsRoot();
        const candidate = join(realRoot, parsedId.data);
        if (createIfMissing) {
            await mkdir(candidate, { recursive: false, mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
                if (error.code !== 'EEXIST') throw error;
            });
        }
        const realDir = await isExistingNonSymlinkDirectory(candidate);
        if (!realDir || realDir !== join(realRoot, parsedId.data)) {
            return null;
        }
        return realDir;
    }

    async function ensureGlobalDefaultSeeded(language?: string): Promise<{ scopePath: string; config: GoalProjectStewardConfigData }> {
        const scopePath = await resolveBotScopeDir(GLOBAL_STEWARD_BOT_ID, true);
        if (!scopePath) {
            throw new Error('Global Steward Bot directory is unavailable.');
        }
        const config = await ensureStewardBotInitialized(scopePath, buildFallbackMeta(GLOBAL_STEWARD_BOT_ID, language));
        return { scopePath, config };
    }

    return {
        botsRoot: configuredRoot,

        async authorizeBotScope(botId: string) {
            const parsedId = StewardBotIdSchema.safeParse(botId);
            if (!parsedId.success) return null;
            const scopePath = await resolveBotScopeDir(parsedId.data, false).catch(() => null);
            if (!scopePath) return null;
            try {
                const config = await readStewardBotConfig(scopePath, buildFallbackMeta(parsedId.data));
                if (!config.initialized) return null;
                const resolvedMascot = config.profile.mascot ?? config.profile.avatar ?? (parsedId.data === GLOBAL_STEWARD_BOT_ID ? 'steward' : 'project');
                const bindingOnboarding = config.profile.onboarding
                    ? (() => {
                        const { defaultAssetPaths: _omitted, ...rest } = config.profile.onboarding;
                        return rest;
                    })()
                    : undefined;
                return {
                    scopePath,
                    name: config.profile.name,
                    avatar: toLegacyStewardBotAvatar(resolvedMascot),
                    mascot: resolvedMascot,
                    ...(config.profile.skillScope ? { skillScope: config.profile.skillScope } : {}),
                    ...(config.profile.memoryEnabled !== undefined ? { memoryEnabled: config.profile.memoryEnabled } : {}),
                    ...(bindingOnboarding ? { onboarding: bindingOnboarding } : {}),
                };
            } catch {
                return null;
            }
        },

        async resolveDelegatableBot(botId: string): Promise<ResolvedDelegatableBot | null> {
            const parsedId = StewardBotIdSchema.safeParse(botId);
            if (!parsedId.success) return null;
            const scopePath = await resolveBotScopeDir(parsedId.data, false).catch(() => null);
            if (!scopePath) return null;
            try {
                const config = await readStewardBotConfig(scopePath, buildFallbackMeta(parsedId.data));
                if (!config.initialized) return null;
                const resolvedMascot = config.profile.mascot ?? config.profile.avatar ?? (parsedId.data === GLOBAL_STEWARD_BOT_ID ? 'steward' : 'project');
                const soulFirstLine = config.soul
                    .split(/\r?\n/)
                    .map(line => line.replace(/^#+\s*/, '').replace(/^[-*]\s*/, '').trim())
                    .find(line => line.length > 0) ?? config.profile.name;
                return {
                    botId: parsedId.data,
                    name: config.profile.name,
                    agent: config.profile.defaultAgent,
                    ...(config.profile.model ? { model: config.profile.model } : {}),
                    ...(config.profile.effort ? { effort: config.profile.effort } : {}),
                    memoryEnabled: config.profile.memoryEnabled !== false,
                    allowDelegation: config.profile.allowDelegation === true,
                    skillScope: normalizeStewardBotSkillScope(config.profile.skillScope),
                    scopePath,
                    avatar: toLegacyStewardBotAvatar(resolvedMascot),
                    mascot: resolvedMascot,
                    summary: soulFirstLine.slice(0, 380),
                };
            } catch {
                return null;
            }
        },

        async listDelegatableBots(): Promise<DelegatableBotSummary[]> {
            const listed = await this.list({});
            if (!listed.success) return [];
            const out: DelegatableBotSummary[] = [];
            for (const bot of listed.bots) {
                if (bot.allowDelegation !== true) continue;
                if (bot.defaultAgent !== 'codex' && bot.defaultAgent !== 'antigravity') continue;
                const resolved = await this.resolveDelegatableBot(bot.botId);
                if (!resolved || !resolved.allowDelegation) continue;
                out.push({
                    botId: resolved.botId,
                    name: resolved.name,
                    agent: bot.defaultAgent,
                    ...(resolved.model ? { model: resolved.model } : {}),
                    ...(resolved.effort ? { effort: resolved.effort } : {}),
                    memoryEnabled: resolved.memoryEnabled,
                    skillScopeMode: resolved.skillScope.mode,
                    ...(resolved.skillScope.mode === 'only' ? { skills: resolved.skillScope.allow } : {}),
                    summary: resolved.summary,
                });
            }
            return out;
        },

        async skillCatalog(raw?: unknown): Promise<StewardBotSkillCatalogResponse> {
            const parsed = StewardBotSkillCatalogRequestSchema.safeParse(raw);
            if (!parsed.success) {
                return { success: false, error: 'Invalid stewardBotSkillCatalog request.' };
            }
            try {
                const catalog = scanLocalSkillCatalog();
                return {
                    success: true,
                    totalSkills: catalog.totalSkills,
                    skills: catalog.skills.slice(0, 500),
                };
            } catch (error) {
                return {
                    success: false,
                    error: error instanceof Error ? error.message : 'Failed to scan local skills catalog.',
                };
            }
        },

        async list(raw: unknown): Promise<StewardBotListResponse> {
            const parsed = StewardBotListRequestSchema.safeParse(raw ?? {});
            if (!parsed.success) {
                return { success: false, error: 'Invalid stewardBotList request.' };
            }
            try {
                const realRoot = await ensureBotsRoot();
                const seeded = await ensureGlobalDefaultSeeded(parsed.data.language);
                const summaries: StewardBotSummary[] = [toSummary(GLOBAL_STEWARD_BOT_ID, seeded.config)];
                const entries = await readdir(realRoot, { withFileTypes: true });
                for (const entry of entries) {
                    if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name === GLOBAL_STEWARD_BOT_ID) continue;
                    const idParsed = StewardBotIdSchema.safeParse(entry.name);
                    if (!idParsed.success) continue;
                    const dir = await resolveBotScopeDir(idParsed.data, false);
                    if (!dir) continue;
                    try {
                        const config = await readStewardBotConfig(dir, buildFallbackMeta(idParsed.data, parsed.data.language));
                        if (config.initialized) {
                            summaries.push(toSummary(idParsed.data, config));
                        }
                    } catch {
                        // Skip unreadable bot folders without breaking the list.
                    }
                }
                summaries.sort((a, b) => {
                    if (a.botId === GLOBAL_STEWARD_BOT_ID) return -1;
                    if (b.botId === GLOBAL_STEWARD_BOT_ID) return 1;
                    return b.updatedAt - a.updatedAt || a.name.localeCompare(b.name);
                });
                return {
                    success: true,
                    botsRoot: realRoot,
                    bots: summaries.slice(0, 100),
                };
            } catch (error) {
                return {
                    success: false,
                    error: error instanceof Error ? error.message : 'Failed to list Steward Bots.',
                };
            }
        },

        async create(raw: unknown): Promise<StewardBotCreateResponse> {
            const parsed = StewardBotCreateRequestSchema.safeParse(raw);
            if (!parsed.success) {
                return { success: false, code: 'INVALID', error: 'Invalid stewardBotCreate request.' };
            }
            const {
                requestId,
                templateId,
                botId: requestedBotId,
                name: requestedName,
                avatar: requestedAvatar,
                mascot: requestedMascot,
                defaultAgent: requestedAgent,
                model: requestedModel,
                effort: requestedEffort,
                memoryEnabled: requestedMemoryEnabled,
                allowDelegation: requestedAllowDelegation,
                skillScope: requestedSkillScope,
                onboarding: requestedOnboarding,
                engineeringPath: requestedEngineeringPath,
                soul: requestedSoul,
                memory: requestedMemory,
                language,
            } = parsed.data;

            const normalizedSkillScope = requestedSkillScope ? normalizeStewardBotSkillScope(requestedSkillScope) : undefined;

            const fingerprint = createHash('sha256')
                .update(JSON.stringify([
                    templateId ?? null,
                    requestedBotId ?? null,
                    requestedName ?? null,
                    requestedAvatar ?? null,
                    requestedMascot ?? null,
                    requestedAgent ?? null,
                    requestedModel ?? null,
                    requestedEffort ?? null,
                    requestedMemoryEnabled ?? null,
                    requestedAllowDelegation ?? null,
                    normalizedSkillScope ?? null,
                    requestedOnboarding ?? null,
                    requestedEngineeringPath ?? null,
                    requestedSoul ?? null,
                    requestedMemory ?? null,
                    language ?? null,
                ]))
                .digest('hex');

            const existingDedupe = createDedupe.get(requestId);
            if (existingDedupe) {
                if (existingDedupe.fingerprint !== fingerprint) {
                    return {
                        success: false,
                        code: 'INVALID',
                        error: 'This requestId was already used with different create parameters.',
                    };
                }
                return existingDedupe.promise;
            }

            const dedupeEntry: { fingerprint: string; inFlight: boolean; promise: Promise<StewardBotCreateResponse> } = {
                fingerprint,
                inFlight: true,
                promise: Promise.resolve({ success: false, code: 'INVALID', error: 'Uninitialized' }),
            };
            const deleteIfCurrent = () => {
                if (createDedupe.get(requestId) === dedupeEntry) {
                    createDedupe.delete(requestId);
                }
            };

            const run = (async (): Promise<StewardBotCreateResponse> => {
                try {
                    const specialist = templateId ? getStewardBotTemplate(templateId, language) : null;
                    const blankDefaults = buildBlankStewardBotDefaults(language);
                    const targetBotId = requestedBotId ?? specialist?.id ?? `custom-${randomUUID().slice(0, 8)}`;

                    if (targetBotId === GLOBAL_STEWARD_BOT_ID) {
                        deleteIfCurrent();
                        return {
                            success: false,
                            code: 'FORBIDDEN',
                            error: 'The built-in Global Steward Bot cannot be recreated or overwritten.',
                        };
                    }

                    let canonicalEngineeringPath: string | undefined;
                    const trimmedEngineering = requestedEngineeringPath?.trim();
                    if (trimmedEngineering) {
                        const resolvedDir = await resolveExistingDirectory(trimmedEngineering);
                        if (!resolvedDir) {
                            deleteIfCurrent();
                            return {
                                success: false,
                                code: 'INVALID',
                                error: 'Engineering directory must be an existing absolute directory.',
                            };
                        }
                        canonicalEngineeringPath = resolvedDir;
                    }

                    const realRoot = await ensureBotsRoot();
                    return await withBotsRootCreateLock(realRoot, async () => {
                        const entries = await readdir(realRoot, { withFileTypes: true });
                        const existingDirCount = entries.filter(
                            e => e.isDirectory() && !e.isSymbolicLink() && !e.name.startsWith('.'),
                        ).length;

                        const candidatePath = join(realRoot, targetBotId);
                        const existingScope = await resolveBotScopeDir(targetBotId, false);
                        let createdFreshDir = false;
                        if (existingScope) {
                            const existingConfig = await readStewardBotConfig(
                                existingScope,
                                buildFallbackMeta(targetBotId, language),
                            );
                            if (existingConfig.initialized) {
                                deleteIfCurrent();
                                return {
                                    success: false,
                                    code: 'ALREADY_EXISTS',
                                    error: `Steward Bot "${targetBotId}" already exists.`,
                                    existing: toSummary(targetBotId, existingConfig),
                                };
                            }
                        } else if (existingDirCount >= 100) {
                            deleteIfCurrent();
                            return {
                                success: false,
                                code: 'INVALID',
                                error: 'Maximum Steward Bots limit (100) reached.',
                            };
                        } else {
                            // Reject symlink/file squatting on the target bot directory before mkdir.
                            const candidateStat = await lstat(candidatePath).catch(() => null);
                            if (candidateStat && (candidateStat.isSymbolicLink() || !candidateStat.isDirectory())) {
                                deleteIfCurrent();
                                return {
                                    success: false,
                                    code: 'FORBIDDEN',
                                    error: `Refusing to create Steward Bot over non-directory path "${targetBotId}".`,
                                };
                            }
                            createdFreshDir = !candidateStat;
                        }

                        const scopePath = await resolveBotScopeDir(targetBotId, true);
                        if (!scopePath) {
                            deleteIfCurrent();
                            return {
                                success: false,
                                code: 'FORBIDDEN',
                                error: `Steward Bot directory "${targetBotId}" is unavailable or unsafe.`,
                            };
                        }

                        const finalName = (requestedName?.trim() || specialist?.name || blankDefaults.name).slice(0, 120);
                        const finalMascot = requestedMascot ?? requestedAvatar ?? specialist?.mascot ?? blankDefaults.mascot;
                        const finalAvatar = toLegacyStewardBotAvatar(finalMascot);
                        const finalAgent = requestedAgent ?? specialist?.defaultAgent ?? blankDefaults.defaultAgent;
                        const finalWorkflowTemplate = specialist?.workflowTemplateId ?? blankDefaults.workflowTemplateId;
                        const finalSoul = requestedSoul ?? specialist?.soul ?? blankDefaults.soul;
                        const finalMemory = requestedMemory ?? specialist?.memory ?? blankDefaults.memory;
                        const finalOnboarding = requestedOnboarding ?? specialist?.onboarding;

                        try {
                            const initializedConfig = await ensureStewardBotInitialized(scopePath, {
                                projectTitle: finalName,
                                botName: finalName,
                                createOnly: true,
                                explicitBotName: true,
                                templateId: finalWorkflowTemplate,
                                explicitTemplateId: true,
                                defaultAgent: finalAgent,
                                explicitDefaultAgent: true,
                                ...(requestedModel?.trim() ? { model: requestedModel.trim() } : {}),
                                ...(requestedEffort?.trim() ? { effort: requestedEffort.trim() } : {}),
                                ...(requestedMemoryEnabled !== undefined ? { memoryEnabled: requestedMemoryEnabled } : {}),
                                ...(requestedAllowDelegation !== undefined ? { allowDelegation: requestedAllowDelegation } : {}),
                                ...(normalizedSkillScope ? { skillScope: normalizedSkillScope } : {}),
                                ...(finalOnboarding ? { onboarding: finalOnboarding } : {}),
                                avatar: finalAvatar,
                                mascot: finalMascot,
                                ...(canonicalEngineeringPath
                                    ? { engineeringPath: canonicalEngineeringPath, explicitEngineeringPath: true }
                                    : {}),
                                defaultSoul: finalSoul,
                                defaultMemory: finalMemory,
                                language,
                            });
                            return {
                                success: true,
                                created: true,
                                bot: toSummary(targetBotId, initializedConfig),
                            };
                        } catch (initError) {
                            if (initError instanceof StewardBotAlreadyExistsError) {
                                deleteIfCurrent();
                                return {
                                    success: false,
                                    code: 'ALREADY_EXISTS',
                                    error: `Steward Bot "${targetBotId}" already exists.`,
                                    existing: toSummary(targetBotId, initError.current),
                                };
                            }
                            if (createdFreshDir) {
                                const cleanupStat = await lstat(candidatePath).catch(() => null);
                                if (cleanupStat && !cleanupStat.isSymbolicLink() && cleanupStat.isDirectory()) {
                                    await rm(candidatePath, { recursive: true, force: true }).catch(() => undefined);
                                }
                            }
                            throw initError;
                        }
                    });
                } catch (error) {
                    deleteIfCurrent();
                    return {
                        success: false,
                        code: 'INVALID',
                        error: error instanceof Error ? error.message : 'Failed to create Steward Bot.',
                    };
                } finally {
                    dedupeEntry.inFlight = false;
                    pruneCompletedMap(createDedupe);
                }
            })();

            dedupeEntry.promise = run;
            createDedupe.set(requestId, dedupeEntry);
            pruneCompletedMap(createDedupe);
            return run;
        },

        async delete(raw: unknown): Promise<StewardBotDeleteResponse> {
            const parsed = StewardBotDeleteRequestSchema.safeParse(raw);
            if (!parsed.success) {
                return { success: false, code: 'INVALID', error: 'Invalid stewardBotDelete request.' };
            }
            const { requestId, botId } = parsed.data;
            const fingerprint = createHash('sha256').update(JSON.stringify([botId])).digest('hex');
            const existing = deleteDedupe.get(requestId);
            if (existing) {
                if (existing.fingerprint !== fingerprint) {
                    return {
                        success: false,
                        code: 'INVALID',
                        error: 'This requestId was already used with different delete parameters.',
                    };
                }
                return existing.promise;
            }

            const dedupeEntry: { fingerprint: string; inFlight: boolean; promise: Promise<StewardBotDeleteResponse> } = {
                fingerprint,
                inFlight: true,
                promise: Promise.resolve({ success: false, code: 'INVALID', error: 'Uninitialized' }),
            };
            deleteDedupe.set(requestId, dedupeEntry);
            let completedResponse: StewardBotDeleteResponse | undefined;
            const run = (async (): Promise<StewardBotDeleteResponse> => {
                try {
                    if (botId === GLOBAL_STEWARD_BOT_ID) {
                        completedResponse = {
                            success: false,
                            code: 'FORBIDDEN',
                            error: 'The built-in Global Steward Bot cannot be deleted.',
                        };
                        return completedResponse;
                    }
                    const result = await withBotsRootCreateLock(await ensureBotsRoot(), async () => {
                        const realRoot = await ensureBotsRoot();
                        const expectedPath = join(realRoot, botId);
                        const target = await lstat(expectedPath).catch(() => null);
                        if (!target) {
                            return {
                                success: true as const,
                                deleted: false as const,
                                botId,
                            };
                        }
                        if (target.isSymbolicLink() || !target.isDirectory()) {
                            return {
                                success: false as const,
                                code: 'FORBIDDEN' as const,
                                error: `Refusing to delete unsafe Steward Bot path "${botId}".`,
                            };
                        }
                        const verifiedPath = await realpath(expectedPath).catch(() => null);
                        if (!verifiedPath || verifiedPath !== expectedPath || !verifiedPath.startsWith(`${realRoot}/`)) {
                            return {
                                success: false as const,
                                code: 'FORBIDDEN' as const,
                                error: 'Refusing to delete Steward Bot path outside the configured root.',
                            };
                        }
                        const config = await readStewardBotConfig(
                            verifiedPath,
                            buildFallbackMeta(botId, parsed.data.language),
                        );
                        if (!config.initialized) {
                            return {
                                success: false as const,
                                code: 'FORBIDDEN' as const,
                                error: `Refusing to delete uninitialized Steward Bot directory "${botId}".`,
                            };
                        }
                        await rm(verifiedPath, { recursive: true, force: false });
                        return { success: true as const, deleted: true, botId };
                    });
                    completedResponse = result;
                    return result;
                } catch (error) {
                    completedResponse = {
                        success: false,
                        code: 'INVALID',
                        error: error instanceof Error ? error.message : 'Failed to delete Steward Bot.',
                    };
                    return completedResponse;
                } finally {
                    dedupeEntry.inFlight = false;
                    pruneCompletedMap(deleteDedupe);
                }
            })();
            dedupeEntry.promise = run;
            pruneCompletedMap(deleteDedupe);
            return run;
        },

        async configRead(raw: unknown): Promise<StewardBotConfigResponse> {
            const parsed = StewardBotConfigReadRequestSchema.safeParse(raw);
            if (!parsed.success) {
                return { success: false, code: 'INVALID', error: 'Invalid stewardBotConfigRead request.' };
            }
            const { botId, language } = parsed.data;
            try {
                if (botId === GLOBAL_STEWARD_BOT_ID) {
                    const seeded = await ensureGlobalDefaultSeeded(language);
                    return { success: true, ...toConfigData(botId, seeded.config) };
                }
                const scopePath = await resolveBotScopeDir(botId, false);
                if (!scopePath) {
                    return { success: false, code: 'NOT_FOUND', error: `Steward Bot "${botId}" was not found.` };
                }
                const config = await readStewardBotConfig(scopePath, buildFallbackMeta(botId, language));
                return { success: true, ...toConfigData(botId, config) };
            } catch (error) {
                return {
                    success: false,
                    code: 'INVALID',
                    error: error instanceof Error ? error.message : 'Failed to read Steward Bot config.',
                };
            }
        },

        async configWrite(raw: unknown): Promise<StewardBotConfigResponse> {
            const parsed = StewardBotConfigWriteRequestSchema.safeParse(raw);
            if (!parsed.success) {
                return { success: false, code: 'INVALID', error: 'Invalid stewardBotConfigWrite request.' };
            }
            const { botId, language } = parsed.data;
            try {
                const scopePath = await resolveBotScopeDir(botId, botId === GLOBAL_STEWARD_BOT_ID);
                if (!scopePath) {
                    return { success: false, code: 'NOT_FOUND', error: `Steward Bot "${botId}" was not found.` };
                }
                const result = await writeStewardBotConfig(
                    scopePath,
                    {
                        scopePath,
                        expectedRevision: parsed.data.expectedRevision,
                        profile: parsed.data.profile,
                        soul: parsed.data.soul,
                        memory: parsed.data.memory,
                        language,
                    },
                    buildFallbackMeta(botId, language),
                    async (engineeringPath: string) => {
                        const resolvedDir = await resolveExistingDirectory(engineeringPath);
                        if (!resolvedDir) {
                            throw new Error('Engineering directory must be an existing absolute directory.');
                        }
                        return resolvedDir;
                    },
                );
                if (!result.success) {
                    return {
                        success: false,
                        code: result.code,
                        error: result.error,
                        ...(result.current ? { current: toConfigData(botId, result.current) } : {}),
                    };
                }
                return { success: true, ...toConfigData(botId, result) };
            } catch (error) {
                return {
                    success: false,
                    code: 'INVALID',
                    error: error instanceof Error ? error.message : 'Failed to save Steward Bot config.',
                };
            }
        },

        async launch(raw: unknown): Promise<StewardBotLaunchResponse> {
            const parsed = StewardBotLaunchRequestSchema.safeParse(raw);
            if (!parsed.success) {
                return { success: false, error: 'Invalid stewardBotLaunch request.' };
            }
            const {
                botId,
                requestId,
                agent,
                codexSessionGrant,
                directory,
                goalProject,
                attachedSessions,
                handoffSourceSessionId,
                threadTitle,
                language,
            } = parsed.data;
            const redactGrant = (msg: string) => (codexSessionGrant ? msg.replaceAll(codexSessionGrant, '[redacted]') : msg);
            const fingerprint = createHash('sha256')
                .update(JSON.stringify([
                    botId,
                    agent ?? null,
                    directory ?? null,
                    goalProject ?? null,
                    attachedSessions ?? null,
                    handoffSourceSessionId ?? null,
                    threadTitle ?? null,
                ]))
                .digest('hex');

            const existing = launchDedupe.get(requestId);
            if (existing) {
                if (existing.fingerprint !== fingerprint) {
                    return { success: false, error: 'This requestId was already used with different launch parameters.' };
                }
                return existing.promise;
            }

            const dedupeEntry: { fingerprint: string; inFlight: boolean; promise: Promise<StewardBotLaunchResponse> } = {
                fingerprint,
                inFlight: true,
                promise: Promise.resolve({ success: false, error: 'Uninitialized' }),
            };
            const deleteIfCurrent = () => {
                if (launchDedupe.get(requestId) === dedupeEntry) {
                    launchDedupe.delete(requestId);
                }
            };
            const run = (async (): Promise<StewardBotLaunchResponse> => {
                try {
                    const scopePath = await resolveBotScopeDir(botId, botId === GLOBAL_STEWARD_BOT_ID);
                    if (!scopePath) {
                        deleteIfCurrent();
                        return { success: false, error: `Steward Bot "${botId}" was not found.` };
                    }
                    let authorizedGoalProject: StewardBotGoalProjectRef | undefined;
                    if (goalProject) {
                        if (!options.authorizeGoalProject) {
                            deleteIfCurrent();
                            return { success: false, error: 'Goal First project binding is not enabled on this daemon.' };
                        }
                        const verifiedProject = await options.authorizeGoalProject({
                            projectPath: goalProject.projectPath,
                            featurePath: goalProject.featurePath,
                        });
                        if (!verifiedProject) {
                            deleteIfCurrent();
                            return { success: false, error: 'Selected Goal First project is unavailable or unauthorized.' };
                        }
                        authorizedGoalProject = verifiedProject;
                    }

                    const config = await ensureStewardBotInitialized(scopePath, buildFallbackMeta(botId, language));
                    const targetAgent = agent ?? config.profile.defaultAgent;
                    const normalizedScope = normalizeStewardBotSkillScope(config.profile.skillScope);
                    let spawnDir = scopePath;
                    if (directory) {
                        const resolvedExplicit = await resolveExistingDirectory(directory);
                        if (!resolvedExplicit) {
                            deleteIfCurrent();
                            return { success: false, error: 'Requested working directory must be an existing absolute directory.' };
                        }
                        spawnDir = resolvedExplicit;
                    } else {
                        // Hard-isolated Bots must NOT default to the host home directory (`~`), because
                        // `~/.agents/skills/` sits directly inside `~` and is discovered as a workspace
                        // customization root by Antigravity (`agy`) / Codex / Claude. Prefer the Bot's
                        // own `scopePath` unless a project or engineering directory is explicitly bound.
                        const candidateDirs = normalizedScope.mode !== 'inherit'
                            ? [
                                authorizedGoalProject?.engineeringPath,
                                config.profile.engineeringPath,
                                scopePath,
                                options.defaultWorkingDirectory,
                            ]
                            : [
                                authorizedGoalProject?.engineeringPath,
                                config.profile.engineeringPath,
                                options.defaultWorkingDirectory,
                                scopePath,
                            ];
                        for (const candidate of candidateDirs) {
                            if (!candidate) continue;
                            const resolved = await resolveExistingDirectory(candidate);
                            if (resolved) {
                                spawnDir = resolved;
                                break;
                            }
                        }
                    }

                    let handoffSourceAllowed = Boolean(handoffSourceSessionId);
                    let handoffRejectionReason: string | undefined;
                    if (handoffSourceSessionId && options.authorizeHandoffSource) {
                        const verdict = await options.authorizeHandoffSource(handoffSourceSessionId).catch(error => ({
                            allowed: false,
                            reason: error instanceof Error ? error.message : 'Unable to verify handoff source session.',
                        }));
                        handoffSourceAllowed = verdict.allowed;
                        handoffRejectionReason = verdict.reason;
                    }

                    const filteredAttached = handoffSourceSessionId && !handoffSourceAllowed
                        ? (attachedSessions ?? []).filter(item => item.sessionId !== handoffSourceSessionId)
                        : attachedSessions;
                    const mergedAttached = handoffSourceSessionId && handoffSourceAllowed
                        ? [
                            ...(filteredAttached ?? []),
                            ...((filteredAttached ?? []).some(item => item.sessionId === handoffSourceSessionId)
                                ? []
                                : [{ sessionId: handoffSourceSessionId }]),
                        ]
                        : filteredAttached;
                    const cleanAttached = sanitizeAttachedSessions('', mergedAttached);
                    const cleanThreadTitle = threadTitle?.trim() || undefined;
                    const summary = toSummary(botId, config);
                    const profileModel = targetAgent === config.profile.defaultAgent ? config.profile.model : undefined;
                    const profileEffort = targetAgent === config.profile.defaultAgent ? config.profile.effort : undefined;
                    const result = await options.spawn({
                        directory: spawnDir,
                        agent: targetAgent,
                        ...(targetAgent === 'codex' && codexSessionGrant ? { codexSessionGrant } : {}),
                        ...(targetAgent === 'codex' && profileModel ? { model: profileModel } : {}),
                        ...(targetAgent === 'codex' && profileEffort ? { effort: profileEffort as SpawnSessionOptions['effort'] } : {}),
                        ...(profileModel ? { botModel: profileModel } : {}),
                        ...(profileEffort ? { botEffort: profileEffort } : {}),
                        ...(normalizedScope.mode !== 'inherit' ? { botSkillScope: normalizedScope } : {}),
                        stewardBotScopePath: scopePath,
                        stewardBotBinding: {
                            botId,
                            scope: 'global',
                            name: summary.name,
                            avatar: summary.avatar,
                            ...(summary.mascot ? { mascot: summary.mascot } : {}),
                            scopePath,
                            ...(normalizedScope.mode !== 'inherit' ? { skillScope: normalizedScope } : {}),
                            ...(config.profile.memoryEnabled !== undefined ? { memoryEnabled: config.profile.memoryEnabled } : {}),
                            ...(config.profile.onboarding ? {
                                onboarding: (() => {
                                    // Daemon reads defaultAssetPaths directly from profile.json; omit from env binding to keep env payload compact.
                                    const { defaultAssetPaths: _omitted, ...rest } = config.profile.onboarding;
                                    return rest;
                                })(),
                            } : {}),
                            ...(authorizedGoalProject ? { goalProject: authorizedGoalProject } : {}),
                            ...(cleanAttached.length > 0 ? { attachedSessions: cleanAttached } : {}),
                            ...(cleanThreadTitle ? { threadTitle: cleanThreadTitle } : {}),
                        },
                        approvedNewDirectoryCreation: false,
                    });
                    if (result.type !== 'success' || !result.sessionId) {
                        const message = result.type === 'error'
                            ? redactGrant(result.errorMessage)
                            : 'Failed to launch Steward Bot session.';
                        deleteIfCurrent();
                        return { success: false, error: message };
                    }
                    let handoffSnapshot: StewardBotHandoffSnapshot | undefined;
                    if (handoffSourceSessionId) {
                        if (!handoffSourceAllowed) {
                            handoffSnapshot = {
                                sourceSessionId: handoffSourceSessionId,
                                status: 'metadata-only',
                                reason: (handoffRejectionReason || 'Source session is ineligible for lossless handoff mounting.').slice(0, 500),
                                mountedAt: Date.now(),
                            };
                        } else if (options.mountHandoffHistory) {
                            try {
                                handoffSnapshot = await options.mountHandoffHistory({
                                    sourceSessionId: handoffSourceSessionId,
                                    targetSessionId: result.sessionId,
                                });
                            } catch (mountError) {
                                handoffSnapshot = {
                                    sourceSessionId: handoffSourceSessionId,
                                    status: 'metadata-only',
                                    reason: mountError instanceof Error
                                        ? redactGrant(mountError.message).slice(0, 500)
                                        : 'Failed to mount lossless handoff snapshot.',
                                    mountedAt: Date.now(),
                                };
                            }
                        } else {
                            handoffSnapshot = {
                                sourceSessionId: handoffSourceSessionId,
                                status: 'metadata-only',
                                reason: 'Daemon handoff archive mount is unavailable.',
                                mountedAt: Date.now(),
                            };
                        }
                    }
                    if (authorizedGoalProject || cleanAttached.length > 0 || cleanThreadTitle || handoffSnapshot) {
                        // Never fail an already-spawned live session (or clear dedupe) if post-spawn context write errors.
                        await writeStewardBotThreadContext(scopePath, result.sessionId, {
                            ...(authorizedGoalProject ? { goalProject: authorizedGoalProject } : {}),
                            ...(cleanAttached.length > 0 ? { attachedSessions: cleanAttached } : {}),
                            ...(cleanThreadTitle ? { threadTitle: cleanThreadTitle } : {}),
                            ...(handoffSnapshot ? { handoffSnapshot } : {}),
                        }).catch(() => undefined);
                    }
                    return {
                        success: true,
                        sessionId: result.sessionId,
                        bot: summary,
                        ...(handoffSnapshot ? { handoff: handoffSnapshot } : {}),
                    };
                } catch (error) {
                    deleteIfCurrent();
                    return {
                        success: false,
                        error: redactGrant(error instanceof Error ? error.message : 'Failed to launch Steward Bot.'),
                    };
                } finally {
                    dedupeEntry.inFlight = false;
                    pruneCompletedMap(launchDedupe);
                }
            })();

            dedupeEntry.promise = run;
            launchDedupe.set(requestId, dedupeEntry);
            pruneCompletedMap(launchDedupe);
            return run;
        },

        async threadContextRead(raw: unknown): Promise<StewardBotThreadContextResponse> {
            const parsed = StewardBotThreadContextReadRequestSchema.safeParse(raw);
            if (!parsed.success) {
                return { success: false, code: 'INVALID', error: 'Invalid stewardBotThreadContextRead request.' };
            }
            try {
                let targetScopePath: string | null = null;
                let fallbackGoalProject: StewardBotGoalProjectRef | null = null;
                if (parsed.data.botId) {
                    targetScopePath = await resolveBotScopeDir(parsed.data.botId, parsed.data.botId === GLOBAL_STEWARD_BOT_ID);
                    if (!targetScopePath) {
                        return { success: false, code: 'NOT_FOUND', error: `Steward Bot "${parsed.data.botId}" was not found.` };
                    }
                    if (parsed.data.botId === GLOBAL_STEWARD_BOT_ID) {
                        await ensureStewardBotInitialized(targetScopePath, buildFallbackMeta(parsed.data.botId));
                    }
                } else if (parsed.data.scopePath) {
                    if (!options.authorizeProjectScope) {
                        return { success: false, code: 'FORBIDDEN', error: 'Project Steward scope authorization is unavailable.' };
                    }
                    const authorized = await options.authorizeProjectScope(parsed.data.scopePath);
                    if (!authorized) {
                        return { success: false, code: 'FORBIDDEN', error: 'Unauthorized Steward Bot scope.' };
                    }
                    targetScopePath = authorized.scopePath;
                    fallbackGoalProject = authorized.defaultGoalProject;
                }
                if (!targetScopePath) {
                    return { success: false, code: 'NOT_FOUND', error: 'Steward Bot scope was not found.' };
                }
                if (options.authorizeThreadSession) {
                    const allowed = await options.authorizeThreadSession({
                        sessionId: parsed.data.sessionId,
                        ...(parsed.data.botId ? { botId: parsed.data.botId } : {}),
                        scopePath: targetScopePath,
                    });
                    if (!allowed) {
                        return { success: false, code: 'FORBIDDEN', error: 'Session does not belong to this Steward Bot scope.' };
                    }
                }
                const context = await readStewardBotThreadContext(targetScopePath, parsed.data.sessionId, fallbackGoalProject);
                return { success: true, context };
            } catch (error) {
                return {
                    success: false,
                    code: 'INVALID',
                    error: error instanceof Error ? error.message : 'Failed to read Steward Bot thread context.',
                };
            }
        },

        async threadContextWrite(raw: unknown): Promise<StewardBotThreadContextResponse> {
            const parsed = StewardBotThreadContextWriteRequestSchema.safeParse(raw);
            if (!parsed.success) {
                return { success: false, code: 'INVALID', error: 'Invalid stewardBotThreadContextWrite request.' };
            }
            try {
                let targetScopePath: string | null = null;
                let fallbackGoalProject: StewardBotGoalProjectRef | null = null;
                if (parsed.data.botId) {
                    targetScopePath = await resolveBotScopeDir(parsed.data.botId, parsed.data.botId === GLOBAL_STEWARD_BOT_ID);
                    if (!targetScopePath) {
                        return { success: false, code: 'NOT_FOUND', error: `Steward Bot "${parsed.data.botId}" was not found.` };
                    }
                    await ensureStewardBotInitialized(targetScopePath, buildFallbackMeta(parsed.data.botId));
                } else if (parsed.data.scopePath) {
                    if (!options.authorizeProjectScope) {
                        return { success: false, code: 'FORBIDDEN', error: 'Project Steward scope authorization is unavailable.' };
                    }
                    const authorized = await options.authorizeProjectScope(parsed.data.scopePath);
                    if (!authorized) {
                        return { success: false, code: 'FORBIDDEN', error: 'Unauthorized Steward Bot scope.' };
                    }
                    targetScopePath = authorized.scopePath;
                    fallbackGoalProject = authorized.defaultGoalProject;
                }
                if (!targetScopePath) {
                    return { success: false, code: 'NOT_FOUND', error: 'Steward Bot scope was not found.' };
                }
                if (options.authorizeThreadSession) {
                    const allowed = await options.authorizeThreadSession({
                        sessionId: parsed.data.sessionId,
                        ...(parsed.data.botId ? { botId: parsed.data.botId } : {}),
                        scopePath: targetScopePath,
                    });
                    if (!allowed) {
                        return { success: false, code: 'FORBIDDEN', error: 'Session does not belong to this Steward Bot scope.' };
                    }
                }

                let nextGoalProject: StewardBotGoalProjectRef | null | undefined = undefined;
                if (parsed.data.goalProject !== undefined) {
                    if (parsed.data.goalProject === null) {
                        nextGoalProject = null;
                    } else {
                        if (!options.authorizeGoalProject) {
                            return { success: false, code: 'FORBIDDEN', error: 'Goal First project binding is unavailable.' };
                        }
                        const verifiedProject = await options.authorizeGoalProject({
                            projectPath: parsed.data.goalProject.projectPath,
                            featurePath: parsed.data.goalProject.featurePath,
                        });
                        if (!verifiedProject) {
                            return { success: false, code: 'FORBIDDEN', error: 'Selected Goal First project is unavailable or unauthorized.' };
                        }
                        nextGoalProject = verifiedProject;
                    }
                }

                const context = await writeStewardBotThreadContext(
                    targetScopePath,
                    parsed.data.sessionId,
                    {
                        ...(nextGoalProject !== undefined ? { goalProject: nextGoalProject } : {}),
                        ...(parsed.data.attachedSessions !== undefined ? { attachedSessions: parsed.data.attachedSessions } : {}),
                        ...(parsed.data.threadTitle !== undefined ? { threadTitle: parsed.data.threadTitle } : {}),
                    },
                    fallbackGoalProject,
                );
                return { success: true, context };
            } catch (error) {
                return {
                    success: false,
                    code: 'INVALID',
                    error: error instanceof Error ? error.message : 'Failed to update Steward Bot thread context.',
                };
            }
        },
    };
}
