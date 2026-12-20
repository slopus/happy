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
});
