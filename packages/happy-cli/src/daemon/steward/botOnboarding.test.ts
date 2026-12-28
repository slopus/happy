import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGlobalStewardBotService } from './globalBotService';
import { loadStewardBotTurnContext } from '../stewardBotContext';

describe('Steward Bot first-run onboarding persistence and prompt injection', () => {
    const tempDirs: string[] = [];

    afterEach(async () => {
        while (tempDirs.length > 0) {
            const dir = tempDirs.pop()!;
            await rm(dir, { recursive: true, force: true });
        }
    });

    it('persists template and custom onboarding configs on create, propagates on launch, and omits mount nagging when skipMountChecklist is true', async () => {
        const root = await mkdtemp(join(tmpdir(), 'paws-bot-onboard-'));
        tempDirs.push(root);
        const botsRoot = join(root, 'bots');
        const spawn = vi.fn().mockResolvedValue({ type: 'success', sessionId: 'sess-onboard-1' });
        const service = createGlobalStewardBotService({ botsRoot, spawn });

        const created = await service.create({
            requestId: 'req-create-video',
            botId: 'jacky-video',
            templateId: 'visual-creator',
            name: 'Jacky 视频工作室',
            onboarding: {
                enabled: true,
                version: 1,
                skipMountChecklist: true,
                welcomeMessage: '视频工坊已就位。',
                autoPrompt: '请先介绍并给我今天选题选项。',
                defaultAssetPaths: ['/assets/jacky-2d-chibi-warm/pack.json'],
            },
            language: 'zh-Hans',
        });

        expect(created.success).toBe(true);
        if (!created.success) throw new Error('expected create success');
        expect(created.bot.onboarding).toMatchObject({
            enabled: true,
            version: 1,
            skipMountChecklist: true,
            defaultAssetPaths: ['/assets/jacky-2d-chibi-warm/pack.json'],
        });

        const launched = await service.launch({
            requestId: 'req-launch-video',
            botId: 'jacky-video',
            language: 'zh-Hans',
        });
        expect(launched.success).toBe(true);
        expect(spawn).toHaveBeenCalledWith(expect.objectContaining({
            stewardBotBinding: expect.objectContaining({
                botId: 'jacky-video',
                onboarding: expect.objectContaining({
                    enabled: true,
                    skipMountChecklist: true,
                }),
            }),
        }));
        // defaultAssetPaths must be omitted from compact launch binding env (daemon reads from profile.json).
        const spawnArg = spawn.mock.calls[0]?.[0];
        expect(spawnArg.stewardBotBinding.onboarding.defaultAssetPaths).toBeUndefined();

        // authorizeBotScope preserves onboarding across resume while omitting defaultAssetPaths.
        const authorized = await service.authorizeBotScope('jacky-video');
        expect(authorized?.onboarding).toMatchObject({
            enabled: true,
            skipMountChecklist: true,
            welcomeMessage: '视频工坊已就位。',
        });
        expect(authorized?.onboarding?.defaultAssetPaths).toBeUndefined();

        const loaded = await loadStewardBotTurnContext({
            scopePath: created.bot.scopePath,
            sessionId: 'sess-onboard-1',
            metadata: null,
            listLinkedChildren: async () => [],
        });
        expect(loaded.prompt).toContain('/assets/jacky-2d-chibi-warm/pack.json');
        expect(loaded.prompt).toContain('On first-run onboarding');
        expect(loaded.prompt).not.toContain('Bound Goal First project: none');

        // Verify configWrite can clear onboarding with null cleanly
        const currentCfg = await service.configRead({ botId: 'jacky-video' });
        expect(currentCfg.success).toBe(true);
        if (!currentCfg.success) throw new Error('expected configRead success');
        const updated = await service.configWrite({
            botId: 'jacky-video',
            expectedRevision: currentCfg.revision,
            profile: {
                name: currentCfg.profile.name,
                templateId: currentCfg.profile.templateId,
                defaultAgent: currentCfg.profile.defaultAgent,
                proactivePush: currentCfg.profile.proactivePush,
                onboarding: null,
            },
            soul: currentCfg.soul,
            memory: currentCfg.memory,
        });
        expect(updated.success).toBe(true);
        if (updated.success) {
            expect(updated.profile.onboarding).toBeUndefined();
        }
    });
});
