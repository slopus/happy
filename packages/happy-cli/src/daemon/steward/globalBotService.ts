import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, realpath } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import {
    GLOBAL_STEWARD_BOT_ID,
    StewardBotConfigReadRequestSchema,
    StewardBotConfigWriteRequestSchema,
    StewardBotIdSchema,
    StewardBotLaunchRequestSchema,
    StewardBotListRequestSchema,
    buildGlobalStewardSeedDefaults,
    type GoalProjectStewardConfigData,
    type StewardBotConfigData,
    type StewardBotConfigResponse,
    type StewardBotLaunchResponse,
    type StewardBotListResponse,
    type StewardBotSummary,
} from '@slopus/happy-wire';
import {
    ensureStewardBotInitialized,
    readStewardBotConfig,
    writeStewardBotConfig,
    type StewardBotFallbackMeta,
} from '@/modules/goalBoard/stewardBotStore';
import type { SpawnSessionOptions, SpawnSessionResult } from '@/modules/common/registerCommonHandlers';

export interface GlobalStewardBotServiceOptions {
    botsRoot: string;
    defaultWorkingDirectory?: string;
    spawn: (options: SpawnSessionOptions) => Promise<SpawnSessionResult>;
}

export interface GlobalStewardBotService {
    readonly botsRoot: string;
    list(raw: unknown): Promise<StewardBotListResponse>;
    configRead(raw: unknown): Promise<StewardBotConfigResponse>;
    configWrite(raw: unknown): Promise<StewardBotConfigResponse>;
    launch(raw: unknown): Promise<StewardBotLaunchResponse>;
    authorizeBotScope(botId: string): Promise<{ scopePath: string; name: string; avatar: StewardBotSummary['avatar'] } | null>;
}

function buildFallbackMeta(botId: string, language?: string): StewardBotFallbackMeta {
    if (botId === GLOBAL_STEWARD_BOT_ID) {
        const seed = buildGlobalStewardSeedDefaults(language);
        return {
            projectTitle: seed.name,
            botName: seed.name,
            templateId: seed.templateId,
            defaultAgent: seed.defaultAgent,
            avatar: seed.avatar,
            defaultSoul: seed.soul,
            defaultMemory: seed.memory,
            language,
        };
    }
    return {
        projectTitle: botId,
        botName: botId,
        templateId: 'blank',
        defaultAgent: 'antigravity',
        avatar: 'project',
        language,
    };
}

function toSummary(botId: string, data: GoalProjectStewardConfigData): StewardBotSummary {
    return {
        botId,
        scope: 'global',
        name: data.profile.name,
        avatar: data.profile.avatar ?? (botId === GLOBAL_STEWARD_BOT_ID ? 'steward' : 'project'),
        templateId: data.profile.templateId,
        defaultAgent: data.profile.defaultAgent,
        scopePath: data.scopePath,
        ...(data.profile.engineeringPath ? { engineeringPath: data.profile.engineeringPath } : {}),
        proactivePush: data.profile.proactivePush,
        initialized: data.initialized,
        updatedAt: data.profile.updatedAt,
    };
}

function toConfigData(botId: string, data: GoalProjectStewardConfigData): StewardBotConfigData {
    return {
        ...data,
        botId,
        scope: 'global',
        avatar: data.profile.avatar ?? (botId === GLOBAL_STEWARD_BOT_ID ? 'steward' : 'project'),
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
    const launchDedupe = new Map<string, { fingerprint: string; promise: Promise<StewardBotLaunchResponse> }>();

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
                return {
                    scopePath,
                    name: config.profile.name,
                    avatar: config.profile.avatar ?? (parsedId.data === GLOBAL_STEWARD_BOT_ID ? 'steward' : 'project'),
                };
            } catch {
                return null;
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
            const { botId, requestId, agent, directory, language } = parsed.data;
            const fingerprint = createHash('sha256')
                .update(JSON.stringify([botId, agent ?? null, directory ?? null]))
                .digest('hex');

            const existing = launchDedupe.get(requestId);
            if (existing) {
                if (existing.fingerprint !== fingerprint) {
                    return { success: false, error: 'This requestId was already used with different launch parameters.' };
                }
                return existing.promise;
            }

            const run = (async (): Promise<StewardBotLaunchResponse> => {
                try {
                    const scopePath = await resolveBotScopeDir(botId, botId === GLOBAL_STEWARD_BOT_ID);
                    if (!scopePath) {
                        return { success: false, error: `Steward Bot "${botId}" was not found.` };
                    }
                    const config = await ensureStewardBotInitialized(scopePath, buildFallbackMeta(botId, language));
                    const targetAgent = agent ?? config.profile.defaultAgent;
                    let spawnDir = scopePath;
                    if (directory) {
                        const resolvedExplicit = await resolveExistingDirectory(directory);
                        if (!resolvedExplicit) {
                            launchDedupe.delete(requestId);
                            return { success: false, error: 'Requested working directory must be an existing absolute directory.' };
                        }
                        spawnDir = resolvedExplicit;
                    } else {
                        const candidateDirs = [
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

                    const summary = toSummary(botId, config);
                    const result = await options.spawn({
                        directory: spawnDir,
                        agent: targetAgent,
                        stewardBotScopePath: scopePath,
                        stewardBotBinding: {
                            botId,
                            scope: 'global',
                            name: summary.name,
                            avatar: summary.avatar,
                            scopePath,
                        },
                        approvedNewDirectoryCreation: false,
                    });
                    if (result.type !== 'success' || !result.sessionId) {
                        const message = result.type === 'error'
                            ? result.errorMessage
                            : 'Failed to launch Steward Bot session.';
                        launchDedupe.delete(requestId);
                        return { success: false, error: message };
                    }
                    return {
                        success: true,
                        sessionId: result.sessionId,
                        bot: summary,
                    };
                } catch (error) {
                    launchDedupe.delete(requestId);
                    return {
                        success: false,
                        error: error instanceof Error ? error.message : 'Failed to launch Steward Bot.',
                    };
                }
            })();

            launchDedupe.set(requestId, { fingerprint, promise: run });
            if (launchDedupe.size > 128) {
                const oldest = launchDedupe.keys().next().value;
                if (oldest) launchDedupe.delete(oldest);
            }
            return run;
        },
    };
}
