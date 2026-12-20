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
});
