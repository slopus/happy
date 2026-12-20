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
    StewardBotThreadContextReadRequestSchema,
    StewardBotThreadContextWriteRequestSchema,
    buildGlobalStewardSeedDefaults,
    type GoalProjectStewardConfigData,
    type StewardBotConfigData,
    type StewardBotConfigResponse,
    type StewardBotGoalProjectRef,
    type StewardBotLaunchResponse,
    type StewardBotListResponse,
    type StewardBotSummary,
    type StewardBotThreadContextResponse,
} from '@slopus/happy-wire';
import {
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
}

export interface GlobalStewardBotService {
    readonly botsRoot: string;
    list(raw: unknown): Promise<StewardBotListResponse>;
    configRead(raw: unknown): Promise<StewardBotConfigResponse>;
    configWrite(raw: unknown): Promise<StewardBotConfigResponse>;
    launch(raw: unknown): Promise<StewardBotLaunchResponse>;
    threadContextRead(raw: unknown): Promise<StewardBotThreadContextResponse>;
    threadContextWrite(raw: unknown): Promise<StewardBotThreadContextResponse>;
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
    const launchDedupe = new Map<string, { fingerprint: string; inFlight: boolean; promise: Promise<StewardBotLaunchResponse> }>();

    function pruneCompletedDedupeEntries(): void {
        if (launchDedupe.size <= 128) return;
        for (const [key, entry] of launchDedupe.entries()) {
            if (!entry.inFlight) {
                launchDedupe.delete(key);
                if (launchDedupe.size <= 128) break;
            }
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
            const { botId, requestId, agent, directory, goalProject, attachedSessions, threadTitle, language } = parsed.data;
            const fingerprint = createHash('sha256')
                .update(JSON.stringify([
                    botId,
                    agent ?? null,
                    directory ?? null,
                    goalProject ?? null,
                    attachedSessions ?? null,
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
                    let spawnDir = scopePath;
                    if (directory) {
                        const resolvedExplicit = await resolveExistingDirectory(directory);
                        if (!resolvedExplicit) {
                            deleteIfCurrent();
                            return { success: false, error: 'Requested working directory must be an existing absolute directory.' };
                        }
                        spawnDir = resolvedExplicit;
                    } else {
                        const candidateDirs = [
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

                    const cleanAttached = sanitizeAttachedSessions('', attachedSessions);
                    const cleanThreadTitle = threadTitle?.trim() || undefined;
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
                            ...(authorizedGoalProject ? { goalProject: authorizedGoalProject } : {}),
                            ...(cleanAttached.length > 0 ? { attachedSessions: cleanAttached } : {}),
                            ...(cleanThreadTitle ? { threadTitle: cleanThreadTitle } : {}),
                        },
                        approvedNewDirectoryCreation: false,
                    });
                    if (result.type !== 'success' || !result.sessionId) {
                        const message = result.type === 'error'
                            ? result.errorMessage
                            : 'Failed to launch Steward Bot session.';
                        deleteIfCurrent();
                        return { success: false, error: message };
                    }
                    if (authorizedGoalProject || cleanAttached.length > 0 || cleanThreadTitle) {
                        await writeStewardBotThreadContext(scopePath, result.sessionId, {
                            ...(authorizedGoalProject ? { goalProject: authorizedGoalProject } : {}),
                            ...(cleanAttached.length > 0 ? { attachedSessions: cleanAttached } : {}),
                            ...(cleanThreadTitle ? { threadTitle: cleanThreadTitle } : {}),
                        });
                    }
                    return {
                        success: true,
                        sessionId: result.sessionId,
                        bot: summary,
                    };
                } catch (error) {
                    deleteIfCurrent();
                    return {
                        success: false,
                        error: error instanceof Error ? error.message : 'Failed to launch Steward Bot.',
                    };
                } finally {
                    dedupeEntry.inFlight = false;
                    pruneCompletedDedupeEntries();
                }
            })();

            dedupeEntry.promise = run;
            launchDedupe.set(requestId, dedupeEntry);
            pruneCompletedDedupeEntries();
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
