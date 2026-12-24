import { mkdtemp, mkdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GLOBAL_STEWARD_BOT_ID } from '@slopus/happy-wire';
import { createGlobalStewardBotService } from './globalBotService';

describe('globalBotService', () => {
    const tempDirs: string[] = [];

    async function makeTempDir() {
        const dir = await mkdtemp(join(tmpdir(), 'paws-global-bot-test-'));
        tempDirs.push(dir);
        return dir;
    }

    afterEach(async () => {
        for (const dir of tempDirs.splice(0)) {
            await rm(dir, { recursive: true, force: true });
        }
    });

    it('auto-seeds the built-in global steward bot with Gemini default and supports optimistic SOUL/MEMORY edits', async () => {
        const root = await makeTempDir();
        const spawn = vi.fn().mockResolvedValue({ type: 'success', sessionId: 'sess-global-1' });
        const service = createGlobalStewardBotService({ botsRoot: root, spawn });

        const listRes = await service.list({ language: 'zh-Hans' });
        expect(listRes.success).toBe(true);
        if (!listRes.success) return;
        expect(listRes.bots).toHaveLength(1);
        expect(listRes.bots[0]).toMatchObject({
            botId: GLOBAL_STEWARD_BOT_ID,
            scope: 'global',
            name: '大总管',
            avatar: 'steward',
            defaultAgent: 'antigravity',
            initialized: true,
        });

        const readRes = await service.configRead({ botId: GLOBAL_STEWARD_BOT_ID, language: 'zh-Hans' });
        expect(readRes.success).toBe(true);
        if (!readRes.success) return;
        expect(readRes.soul).toContain('全局大总管');
        expect(readRes.memory).toContain('全局决策画像');

        const writeRes = await service.configWrite({
            botId: GLOBAL_STEWARD_BOT_ID,
            expectedRevision: readRes.revision,
            profile: {
                name: '我的大总管',
                templateId: 'multi-model-dev',
                defaultAgent: 'codex',
                avatar: 'steward',
                proactivePush: true,
            },
            soul: '# Custom Soul',
            memory: '# Custom Memory',
        });
        expect(writeRes.success).toBe(true);
        if (!writeRes.success) return;
        expect(writeRes.profile.name).toBe('我的大总管');
        expect(writeRes.profile.defaultAgent).toBe('codex');

        // Stale revision must be rejected with CONFLICT.
        const conflictRes = await service.configWrite({
            botId: GLOBAL_STEWARD_BOT_ID,
            expectedRevision: readRes.revision,
            profile: {
                name: 'Stale',
                templateId: 'multi-model-dev',
                defaultAgent: 'antigravity',
                proactivePush: true,
            },
            soul: '# Stale',
            memory: '# Stale',
        });
        expect(conflictRes.success).toBe(false);
        if (conflictRes.success) return;
        expect(conflictRes.code).toBe('CONFLICT');
    });

    it('launches global steward bot idempotently with daemon-trusted scope and binding', async () => {
        const root = await makeTempDir();
        const workDir = await makeTempDir();
        const spawn = vi.fn().mockResolvedValue({ type: 'success', sessionId: 'sess-global-2' });
        const service = createGlobalStewardBotService({ botsRoot: root, defaultWorkingDirectory: workDir, spawn });

        const first = await service.launch({ botId: GLOBAL_STEWARD_BOT_ID, requestId: 'req-launch-1', language: 'zh-Hans' });
        expect(first.success).toBe(true);
        if (!first.success) return;
        expect(first.sessionId).toBe('sess-global-2');
        expect(spawn).toHaveBeenCalledTimes(1);
        expect(spawn.mock.calls[0][0]).toMatchObject({
            agent: 'antigravity',
            stewardBotBinding: {
                botId: GLOBAL_STEWARD_BOT_ID,
                scope: 'global',
                name: '大总管',
                avatar: 'steward',
            },
        });

        // Identical retry deduplicates cleanly.
        const second = await service.launch({ botId: GLOBAL_STEWARD_BOT_ID, requestId: 'req-launch-1', language: 'zh-Hans' });
        expect(second).toEqual(first);
        expect(spawn).toHaveBeenCalledTimes(1);

        // Reusing requestId with different params fails closed.
        const mismatch = await service.launch({ botId: GLOBAL_STEWARD_BOT_ID, requestId: 'req-launch-1', agent: 'codex' });
        expect(mismatch.success).toBe(false);

        // Explicitly supplied non-existent working directory fails closed instead of silently falling back.
        const missingDir = await service.launch({
            botId: GLOBAL_STEWARD_BOT_ID,
            requestId: 'req-launch-bad-dir',
            directory: join(root, 'does-not-exist'),
        });
        expect(missingDir.success).toBe(false);
        expect(spawn).toHaveBeenCalledTimes(1);
    });

    it('rejects symlinked, uninitialized, or invalid bot directories during authorization', async () => {
        const root = await makeTempDir();
        const outside = await makeTempDir();
        await symlink(outside, join(root, 'evil-bot'));
        await mkdir(join(root, 'empty-uninit-bot'), { recursive: true });
        const service = createGlobalStewardBotService({
            botsRoot: root,
            spawn: vi.fn(),
        });

        expect(await service.authorizeBotScope('evil-bot')).toBeNull();
        expect(await service.authorizeBotScope('empty-uninit-bot')).toBeNull();
        expect(await service.authorizeBotScope('../escape')).toBeNull();
        await service.list({});
        const authorized = await service.authorizeBotScope(GLOBAL_STEWARD_BOT_ID);
        expect(authorized).toMatchObject({ name: '大总管', avatar: 'steward' });
    });

    it('deletes custom Bots with built-in, path, and requestId protections', async () => {
        const root = await makeTempDir();
        const outside = await makeTempDir();
        const service = createGlobalStewardBotService({ botsRoot: root, spawn: vi.fn() });

        const created = await service.create({ requestId: 'req-create-delete', templateId: 'arch-reviewer', language: 'zh-Hans' });
        expect(created.success).toBe(true);
        if (!created.success) return;

        const deleted = await service.delete({ requestId: 'req-delete-1', botId: created.bot.botId });
        expect(deleted).toEqual({ success: true, deleted: true, botId: created.bot.botId });
        expect(await service.list({ language: 'zh-Hans' })).toMatchObject({ success: true, bots: [{ botId: GLOBAL_STEWARD_BOT_ID }] });

        expect(await service.delete({ requestId: 'req-delete-1', botId: created.bot.botId })).toEqual(deleted);
        expect(await service.delete({ requestId: 'req-delete-fresh', botId: created.bot.botId })).toEqual({
            success: true,
            deleted: false,
            botId: created.bot.botId,
        });
        const mismatch = await service.delete({ requestId: 'req-delete-1', botId: 'another-bot' });
        expect(mismatch).toMatchObject({ success: false, code: 'INVALID' });

        const builtin = await service.delete({ requestId: 'req-delete-global', botId: GLOBAL_STEWARD_BOT_ID });
        expect(builtin).toMatchObject({ success: false, code: 'FORBIDDEN' });
        const invalidPath = await service.delete({ requestId: 'req-delete-path', botId: '../escape' });
        expect(invalidPath).toMatchObject({ success: false, code: 'INVALID' });

        await mkdir(join(root, 'empty-uninit-bot'), { recursive: true });
        const uninitializedDelete = await service.delete({ requestId: 'req-delete-uninitialized', botId: 'empty-uninit-bot' });
        expect(uninitializedDelete).toMatchObject({ success: false, code: 'FORBIDDEN' });

        await symlink(outside, join(root, 'evil-bot'));
        const symlinkDelete = await service.delete({ requestId: 'req-delete-symlink', botId: 'evil-bot' });
        expect(symlinkDelete).toMatchObject({ success: false, code: 'FORBIDDEN' });
    });

    it('authorizes goal-first-ops project on launch, prefers its engineeringPath as cwd, and persists Layer 2 thread context', async () => {
        const root = await makeTempDir();
        const fallbackHome = await makeTempDir();
        const repoDir = await makeTempDir();
        const projectArchive = await makeTempDir();
        const spawn = vi.fn().mockResolvedValue({ type: 'success', sessionId: 'sess-bound-1' });

        const service = createGlobalStewardBotService({
            botsRoot: root,
            defaultWorkingDirectory: fallbackHome,
            spawn,
            authorizeGoalProject: async ({ projectPath }) => (
                projectPath === projectArchive
                    ? {
                        projectPath: projectArchive,
                        title: 'Happy / Paws',
                        engineeringPath: repoDir,
                    }
                    : null
            ),
            authorizeProjectScope: async (scopePath) => (
                scopePath === projectArchive
                    ? {
                        scopePath: projectArchive,
                        defaultGoalProject: {
                            projectPath: projectArchive,
                            title: 'Happy / Paws',
                            engineeringPath: repoDir,
                        },
                    }
                    : null
            ),
        });

        // Unauthorized goal project fails closed without spawning.
        const rejected = await service.launch({
            botId: GLOBAL_STEWARD_BOT_ID,
            requestId: 'req-unauth-proj',
            goalProject: { projectPath: '/etc/evil', title: 'Evil' },
        });
        expect(rejected.success).toBe(false);
        expect(spawn).not.toHaveBeenCalled();

        // Authorized goal project resolves spawn directory to engineeringPath and persists Layer 2 context.
        const launched = await service.launch({
            botId: GLOBAL_STEWARD_BOT_ID,
            requestId: 'req-auth-proj',
            goalProject: { projectPath: projectArchive, title: 'Client Title Ignored' },
            attachedSessions: [
                { sessionId: 'prior-1', title: 'Prototype discussion' },
                { sessionId: 'prior-1', title: 'Duplicate' },
            ],
            threadTitle: 'M2a Bot upgrades',
        });
        expect(launched.success).toBe(true);
        expect(spawn).toHaveBeenCalledTimes(1);
        expect(spawn.mock.calls[0][0]).toMatchObject({
            directory: await import('node:fs/promises').then(fs => fs.realpath(repoDir)),
            stewardBotBinding: {
                botId: GLOBAL_STEWARD_BOT_ID,
                goalProject: { projectPath: projectArchive, title: 'Happy / Paws', engineeringPath: repoDir },
                attachedSessions: [{ sessionId: 'prior-1', title: 'Prototype discussion' }],
                threadTitle: 'M2a Bot upgrades',
            },
        });

        const readGlobal = await service.threadContextRead({
            botId: GLOBAL_STEWARD_BOT_ID,
            sessionId: 'sess-bound-1',
        });
        expect(readGlobal.success).toBe(true);
        if (!readGlobal.success) return;
        expect(readGlobal.context).toMatchObject({
            sessionId: 'sess-bound-1',
            goalProject: { projectPath: projectArchive, title: 'Happy / Paws', engineeringPath: repoDir },
            attachedSessions: [{ sessionId: 'prior-1', title: 'Prototype discussion' }],
            threadTitle: 'M2a Bot upgrades',
        });

        // Partial update preserves goalProject while updating attachedSessions (and excludes self).
        const patched = await service.threadContextWrite({
            botId: GLOBAL_STEWARD_BOT_ID,
            sessionId: 'sess-bound-1',
            attachedSessions: [
                { sessionId: 'sess-bound-1', title: 'Self should drop' },
                { sessionId: 'prior-2', title: 'Review thread' },
            ],
        });
        expect(patched.success).toBe(true);
        if (!patched.success) return;
        expect(patched.context.goalProject?.title).toBe('Happy / Paws');
        expect(patched.context.attachedSessions).toEqual([{ sessionId: 'prior-2', title: 'Review thread' }]);

        // Unbinding goalProject clears Layer 2 project cleanly.
        const unbound = await service.threadContextWrite({
            botId: GLOBAL_STEWARD_BOT_ID,
            sessionId: 'sess-bound-1',
            goalProject: null,
        });
        expect(unbound.success).toBe(true);
        if (!unbound.success) return;
        expect(unbound.context.goalProject).toBeNull();
        expect(unbound.context.attachedSessions).toEqual([{ sessionId: 'prior-2', title: 'Review thread' }]);

        // Project-scoped Steward Bot defaults to its own project and allows attaching sessions.
        const projectRead = await service.threadContextRead({
            scopePath: projectArchive,
            sessionId: 'proj-sess-1',
        });
        expect(projectRead.success).toBe(true);
        if (!projectRead.success) return;
        expect(projectRead.context.goalProject?.title).toBe('Happy / Paws');

        // Unauthorized project scope fails closed.
        const badScope = await service.threadContextRead({
            scopePath: fallbackHome,
            sessionId: 'proj-sess-1',
        });
        expect(badScope.success).toBe(false);

        // Thread session authorization fails closed when sessionId does not belong to the requested scope.
        const guardedService = createGlobalStewardBotService({
            botsRoot: root,
            defaultWorkingDirectory: fallbackHome,
            spawn,
            authorizeThreadSession: async ({ sessionId, botId }) => (
                sessionId === 'sess-bound-1' && botId === GLOBAL_STEWARD_BOT_ID
            ),
        });
        const allowedRead = await guardedService.threadContextRead({
            botId: GLOBAL_STEWARD_BOT_ID,
            sessionId: 'sess-bound-1',
        });
        expect(allowedRead.success).toBe(true);

        const forbiddenRead = await guardedService.threadContextRead({
            botId: GLOBAL_STEWARD_BOT_ID,
            sessionId: 'other-session-999',
        });
        expect(forbiddenRead.success).toBe(false);
        if (!forbiddenRead.success) {
            expect(forbiddenRead.code).toBe('FORBIDDEN');
        }

        const forbiddenWrite = await guardedService.threadContextWrite({
            botId: GLOBAL_STEWARD_BOT_ID,
            sessionId: 'other-session-999',
            attachedSessions: [{ sessionId: 'prior-1' }],
        });
        expect(forbiddenWrite.success).toBe(false);
        if (!forbiddenWrite.success) {
            expect(forbiddenWrite.code).toBe('FORBIDDEN');
        }
    });

    it('creates specialist template bots and custom blank bots idempotently, preserves custom names on relaunch, and blocks duplicates/symlinks', async () => {
        const root = await makeTempDir();
        const workDir = await makeTempDir();
        const repoDir = await makeTempDir();
        const spawn = vi.fn().mockResolvedValue({ type: 'success', sessionId: 'sess-spec-1' });
        const service = createGlobalStewardBotService({ botsRoot: root, defaultWorkingDirectory: workDir, spawn });

        // Create a specialist template bot.
        const created = await service.create({
            requestId: 'req-create-rev',
            templateId: 'arch-reviewer',
            language: 'zh-Hans',
        });
        expect(created.success).toBe(true);
        if (!created.success) return;
        expect(created.created).toBe(true);
        expect(created.bot).toMatchObject({
            botId: 'arch-reviewer',
            name: '架构审稿 & 排障官',
            avatar: 'reviewer',
            defaultAgent: 'codex',
            initialized: true,
        });

        // Retrying with the exact same requestId deduplicates cleanly.
        const retrySame = await service.create({
            requestId: 'req-create-rev',
            templateId: 'arch-reviewer',
            language: 'zh-Hans',
        });
        expect(retrySame).toEqual(created);

        // Reusing requestId with different params fails closed.
        const retryMismatch = await service.create({
            requestId: 'req-create-rev',
            templateId: 'ui-designer',
            language: 'zh-Hans',
        });
        expect(retryMismatch.success).toBe(false);

        // Creating the same specialist bot again with a new requestId returns ALREADY_EXISTS with existing summary.
        const duplicate = await service.create({
            requestId: 'req-create-rev-2',
            templateId: 'arch-reviewer',
            language: 'zh-Hans',
        });
        expect(duplicate.success).toBe(false);
        if (!duplicate.success) {
            expect(duplicate.code).toBe('ALREADY_EXISTS');
            expect(duplicate.existing?.botId).toBe('arch-reviewer');
        }

        // Cannot recreate or overwrite built-in global-steward.
        const overwriteGlobal = await service.create({
            requestId: 'req-overwrite-global',
            botId: GLOBAL_STEWARD_BOT_ID,
            name: 'Fake',
        });
        expect(overwriteGlobal.success).toBe(false);
        if (!overwriteGlobal.success) {
            expect(overwriteGlobal.code).toBe('FORBIDDEN');
        }

        // Create a blank custom bot with explicit mascot, name, and engineeringPath.
        const blank = await service.create({
            requestId: 'req-create-blank-1',
            name: '发布值班助手',
            mascot: 'ops',
            defaultAgent: 'codex',
            engineeringPath: repoDir,
            language: 'zh-Hans',
        });
        expect(blank.success).toBe(true);
        if (!blank.success) return;
        expect(blank.bot.botId).toMatch(/^custom-[a-f0-9]{8}$/);
        expect(blank.bot.name).toBe('发布值班助手');
        // Wire avatar stays strictly within legacy 6 values while mascot preserves 'ops'.
        expect(blank.bot.avatar).toBe('release');
        expect(blank.bot.mascot).toBe('ops');
        expect(blank.bot.defaultAgent).toBe('codex');

        // Launching the custom Codex bot preserves its saved custom name and forwards codexSessionGrant!
        const validGrant = 'a'.repeat(43);
        const launched = await service.launch({
            botId: blank.bot.botId,
            requestId: 'req-launch-custom-1',
            codexSessionGrant: validGrant,
            language: 'zh-Hans',
        });
        expect(launched.success).toBe(true);
        if (!launched.success) return;
        expect(launched.bot.name).toBe('发布值班助手');
        expect(spawn).toHaveBeenLastCalledWith(expect.objectContaining({
            agent: 'codex',
            codexSessionGrant: validGrant,
            stewardBotBinding: expect.objectContaining({
                avatar: 'release',
                mascot: 'ops',
            }),
        }));
        const configAfterLaunch = await service.configRead({ botId: blank.bot.botId, language: 'zh-Hans' });
        expect(configAfterLaunch.success).toBe(true);
        if (configAfterLaunch.success) {
            expect(configAfterLaunch.profile.name).toBe('发布值班助手');
        }

        // List returns global-steward first plus both created bots.
        const listed = await service.list({ language: 'zh-Hans' });
        expect(listed.success).toBe(true);
        if (listed.success) {
            expect(listed.bots[0].botId).toBe(GLOBAL_STEWARD_BOT_ID);
            expect(listed.bots.map(b => b.botId)).toContain('arch-reviewer');
            expect(listed.bots.map(b => b.botId)).toContain(blank.bot.botId);
        }

        // Reject symlink squatting on a target botId directory.
        const outside = await makeTempDir();
        await symlink(outside, join(root, 'symlink-bot'));
        const symlinkCreate = await service.create({
            requestId: 'req-symlink-bot',
            botId: 'symlink-bot',
            name: 'Evil',
        });
        expect(symlinkCreate.success).toBe(false);
        if (!symlinkCreate.success) {
            expect(symlinkCreate.code).toBe('FORBIDDEN');
        }
    });

    it('mounts lossless handoff history on launch and degrades honestly to metadata-only on mount failure', async () => {
        const root = await makeTempDir();
        const workDir = await makeTempDir();
        const spawn = vi.fn()
            .mockResolvedValueOnce({ type: 'success', sessionId: 'sess-handoff-bot-1' })
            .mockResolvedValueOnce({ type: 'success', sessionId: 'sess-handoff-bot-2' });
        const mountHandoffHistory = vi.fn()
            .mockResolvedValueOnce({
                sourceSessionId: 'ord-session-1',
                status: 'mounted' as const,
                snapshotId: 'snap-lossless-1',
                itemCount: 24,
                attachmentCount: 3,
                previewExcerpt: 'Context map preview',
                mountedAt: 123456,
            })
            .mockRejectedValueOnce(new Error('Source session key evicted'));

        const service = createGlobalStewardBotService({
            botsRoot: root,
            defaultWorkingDirectory: workDir,
            spawn,
            mountHandoffHistory,
        });

        const mountedLaunch = await service.launch({
            botId: GLOBAL_STEWARD_BOT_ID,
            requestId: 'req-handoff-ok',
            handoffSourceSessionId: 'ord-session-1',
            attachedSessions: [{ sessionId: 'ord-session-1', title: 'Old discussion' }],
            threadTitle: '接手 · Old discussion',
            language: 'zh-Hans',
        });
        expect(mountedLaunch.success).toBe(true);
        if (!mountedLaunch.success) return;
        expect(mountedLaunch.handoff).toMatchObject({
            sourceSessionId: 'ord-session-1',
            status: 'mounted',
            snapshotId: 'snap-lossless-1',
            itemCount: 24,
            attachmentCount: 3,
        });
        expect(mountHandoffHistory).toHaveBeenCalledWith({
            sourceSessionId: 'ord-session-1',
            targetSessionId: 'sess-handoff-bot-1',
        });

        const persistedCtx = await service.threadContextRead({
            botId: GLOBAL_STEWARD_BOT_ID,
            sessionId: 'sess-handoff-bot-1',
        });
        expect(persistedCtx.success).toBe(true);
        if (persistedCtx.success) {
            expect(persistedCtx.context.handoffSnapshot?.status).toBe('mounted');
            expect(persistedCtx.context.attachedSessions).toEqual([{ sessionId: 'ord-session-1', title: 'Old discussion' }]);
        }

        // Mount failure must NOT fail the already-spawned launch; records honest metadata-only fallback.
        const fallbackLaunch = await service.launch({
            botId: GLOBAL_STEWARD_BOT_ID,
            requestId: 'req-handoff-fallback',
            handoffSourceSessionId: 'ord-session-2',
            language: 'zh-Hans',
        });
        expect(fallbackLaunch.success).toBe(true);
        if (!fallbackLaunch.success) return;
        expect(fallbackLaunch.handoff).toMatchObject({
            sourceSessionId: 'ord-session-2',
            status: 'metadata-only',
            reason: 'Source session key evicted',
        });
        const fallbackCtx = await service.threadContextRead({
            botId: GLOBAL_STEWARD_BOT_ID,
            sessionId: 'sess-handoff-bot-2',
        });
        expect(fallbackCtx.success).toBe(true);
        if (fallbackCtx.success) {
            expect(fallbackCtx.context.attachedSessions).toEqual([{ sessionId: 'ord-session-2' }]);
            expect(fallbackCtx.context.handoffSnapshot?.status).toBe('metadata-only');
        }

        // Ineligible handoff source rejected by authorizeHandoffSource must NOT leak into attachedSessions or call mount.
        const spawnBlocked = vi.fn().mockResolvedValue({ type: 'success', sessionId: 'sess-handoff-bot-3' });
        const mountBlocked = vi.fn();
        const guarded = createGlobalStewardBotService({
            botsRoot: root,
            defaultWorkingDirectory: workDir,
            spawn: spawnBlocked,
            authorizeHandoffSource: async () => ({ allowed: false, reason: 'Privileged delegated worker cannot be handed off.' }),
            mountHandoffHistory: mountBlocked,
        });
        const blockedLaunch = await guarded.launch({
            botId: GLOBAL_STEWARD_BOT_ID,
            requestId: 'req-handoff-blocked',
            handoffSourceSessionId: 'delegated-secret-1',
            attachedSessions: [{ sessionId: 'delegated-secret-1', title: 'Secret' }],
        });
        expect(blockedLaunch.success).toBe(true);
        if (!blockedLaunch.success) return;
        expect(mountBlocked).not.toHaveBeenCalled();
        expect(blockedLaunch.handoff).toMatchObject({
            sourceSessionId: 'delegated-secret-1',
            status: 'metadata-only',
            reason: 'Privileged delegated worker cannot be handed off.',
        });
        expect(spawnBlocked.mock.calls[0][0].stewardBotBinding?.attachedSessions).toBeUndefined();
    });

    it('persists model/effort/memory/delegation/skillScope, forwards them on launch, and enforces delegation eligibility', async () => {
        const root = await makeTempDir();
        const workDir = await makeTempDir();
        const spawn = vi.fn().mockResolvedValue({ type: 'success', sessionId: 'sess-iso-1' });
        const service = createGlobalStewardBotService({ botsRoot: root, defaultWorkingDirectory: workDir, spawn });

        const created = await service.create({
            requestId: 'req-create-isolated',
            name: '硬隔离写作助手',
            defaultAgent: 'antigravity',
            model: 'gemini-3-pro',
            effort: 'high',
            memoryEnabled: false,
            allowDelegation: true,
            skillScope: { mode: 'only', allow: ['ego-browser', 'essay-polish'] },
            language: 'zh-Hans',
        });
        expect(created.success).toBe(true);
        if (!created.success) return;
        expect(created.bot).toMatchObject({
            name: '硬隔离写作助手',
            defaultAgent: 'antigravity',
            model: 'gemini-3-pro',
            effort: 'high',
            memoryEnabled: false,
            allowDelegation: true,
            skillScope: { mode: 'only', allow: ['ego-browser', 'essay-polish'] },
        });

        // Launch forwards botModel, botEffort, botSkillScope, and stewardBotBinding fields,
        // and uses the Bot's own scopePath (not defaultWorkingDirectory / host `~`) when no project is bound.
        const launched = await service.launch({
            botId: created.bot.botId,
            requestId: 'req-launch-isolated',
            language: 'zh-Hans',
        });
        expect(launched.success).toBe(true);
        expect(spawn).toHaveBeenLastCalledWith(expect.objectContaining({
            directory: created.bot.scopePath,
            agent: 'antigravity',
            botModel: 'gemini-3-pro',
            botEffort: 'high',
            botSkillScope: { mode: 'only', allow: ['ego-browser', 'essay-polish'] },
            stewardBotBinding: expect.objectContaining({
                botId: created.bot.botId,
                memoryEnabled: false,
                skillScope: { mode: 'only', allow: ['ego-browser', 'essay-polish'] },
            }),
        }));
        expect(spawn.mock.calls.at(-1)?.[0]?.directory).not.toBe(workDir);

        // resolveDelegatableBot & listDelegatableBots return allowed Antigravity/Codex bots.
        const resolved = await service.resolveDelegatableBot(created.bot.botId);
        expect(resolved).toMatchObject({
            botId: created.bot.botId,
            name: '硬隔离写作助手',
            agent: 'antigravity',
            model: 'gemini-3-pro',
            effort: 'high',
            memoryEnabled: false,
            skillScope: { mode: 'only', allow: ['ego-browser', 'essay-polish'] },
        });
        const delegatable = await service.listDelegatableBots();
        expect(delegatable.some(b => b.botId === created.bot.botId)).toBe(true);

        // Claude bot with allowDelegation=true is excluded from listDelegatableBots (delegation service fails closed on agent=claude).
        const claudeBot = await service.create({
            requestId: 'req-create-claude',
            name: 'Claude 独立 Bot',
            defaultAgent: 'claude',
            allowDelegation: true,
            skillScope: { mode: 'none', allow: [] },
        });
        expect(claudeBot.success).toBe(true);
        if (!claudeBot.success) return;
        const resolvedClaude = await service.resolveDelegatableBot(claudeBot.bot.botId);
        expect(resolvedClaude).toMatchObject({ agent: 'claude', allowDelegation: true });
        expect((await service.listDelegatableBots()).some(b => b.botId === claudeBot.bot.botId)).toBe(false);

        // configWrite clears model/effort with null and updates allowDelegation=false.
        const readRes = await service.configRead({ botId: created.bot.botId });
        expect(readRes.success).toBe(true);
        if (!readRes.success) return;
        const written = await service.configWrite({
            botId: created.bot.botId,
            expectedRevision: readRes.revision,
            soul: readRes.soul,
            memory: readRes.memory,
            profile: {
                name: readRes.profile.name,
                templateId: readRes.profile.templateId,
                defaultAgent: readRes.profile.defaultAgent,
                avatar: readRes.profile.avatar,
                mascot: readRes.profile.mascot,
                proactivePush: readRes.profile.proactivePush,
                model: null,
                effort: null,
                memoryEnabled: true,
                allowDelegation: false,
                skillScope: { mode: 'inherit', allow: [] },
            },
        });
        expect(written.success).toBe(true);
        if (!written.success) return;
        expect(written.profile.model).toBeUndefined();
        expect(written.profile.effort).toBeUndefined();
        expect(written.profile.memoryEnabled).toBe(true);
        expect(written.profile.allowDelegation).toBe(false);
        expect(written.profile.skillScope).toEqual({ mode: 'inherit', allow: [] });
        const resolvedAfterDisable = await service.resolveDelegatableBot(created.bot.botId);
        expect(resolvedAfterDisable?.allowDelegation).toBe(false);
        expect((await service.listDelegatableBots()).some(b => b.botId === created.bot.botId)).toBe(false);

        // skillCatalog RPC returns a valid schema response.
        const catalogRes = await service.skillCatalog({});
        expect(catalogRes.success).toBe(true);
        if (catalogRes.success) {
            expect(Array.isArray(catalogRes.skills)).toBe(true);
            expect(catalogRes.totalSkills).toBe(catalogRes.skills.length);
        }
    });
});
