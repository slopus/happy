import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Metadata } from '@/api/types';
import {
    STEWARD_BOT_COMMIT_JOURNAL_FILE,
    STEWARD_BOT_DIR_NAME,
    STEWARD_BOT_MEMORY_FILE,
    STEWARD_BOT_WRITE_LOCK_DIR,
    ensureStewardBotInitialized,
} from '@/modules/goalBoard/stewardBotStore';
import {
    STEWARD_BOT_SCOPE_ENV,
    consumeStewardBotLaunchScope,
    createStewardBotPromptLifecycle,
    resetStewardBotLaunchScopeForTest,
} from './stewardBotContext';
import { writeStewardBotThreadContext } from './steward/threadContextStore';

describe('stewardBotContext', () => {
    const tempDirs: string[] = [];

    const makeTempDir = async () => {
        const dir = await mkdtemp(join(tmpdir(), 'paws-steward-bot-ctx-'));
        tempDirs.push(dir);
        return dir;
    };

    afterEach(async () => {
        delete process.env[STEWARD_BOT_SCOPE_ENV];
        resetStewardBotLaunchScopeForTest();
        await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
    });

    it('consumes HAPPY_STEWARD_BOT_SCOPE_PATH once and scrubs it from process.env', () => {
        process.env[STEWARD_BOT_SCOPE_ENV] = '/goals/projects/podcast';
        expect(consumeStewardBotLaunchScope()).toBe('/goals/projects/podcast');
        expect(process.env[STEWARD_BOT_SCOPE_ENV]).toBeUndefined();
        expect(consumeStewardBotLaunchScope()).toBe('/goals/projects/podcast');
    });

    it('injects SOUL.md, MEMORY.md, and live managed child sessions on Turn 1, skips unchanged turns, and re-injects on updates', async () => {
        const scope = await makeTempDir();
        await ensureStewardBotInitialized(scope, {
            projectTitle: '播客工坊',
            templateId: 'multi-model-dev',
            defaultAgent: 'codex',
            language: 'zh-Hans',
        });

        let metadata: Metadata = {
            path: scope,
            host: 'mac',
            homeDir: '/Users/test',
            happyHomeDir: '/Users/test/.happy',
            happyLibDir: '/lib',
            happyToolsDir: '/tools',
            goalBoard: { featurePath: scope, stewardBot: true },
            delegationV2: {
                version: 2,
                roles: [],
                tasks: [
                    {
                        id: 'task-1',
                        title: '实现后端接口',
                        status: 'running',
                        agent: 'codex',
                        roleName: 'Backend',
                        parentSessionId: 'bot-session-1',
                        childSessionId: 'child-1',
                        version: 1,
                        startedAt: 1000,
                        updatedAt: 2000,
                    },
                    {
                        id: 'task-other',
                        title: '其他会话的子任务',
                        status: 'running',
                        agent: 'codex',
                        roleName: 'Other',
                        parentSessionId: 'other-parent',
                        childSessionId: 'child-other',
                        version: 1,
                        startedAt: 1000,
                        updatedAt: 2000,
                    },
                ],
            },
        } as unknown as Metadata;

        const lifecycle = createStewardBotPromptLifecycle({
            delegatedChild: false,
            launchScopePath: scope,
            sessionId: 'bot-session-1',
            getMetadata: () => metadata,
            listLinkedChildren: async () => [
                { sessionId: 'child-1', title: '实现后端接口', agent: 'codex', status: 'active' },
                { sessionId: 'child-independent-1', title: '独立启动的调研会话', agent: 'antigravity', status: 'active' },
            ],
        });

        const first = await lifecycle.getUpdate();
        expect(first).toBeDefined();
        expect(first!.prompt).toContain('<paws-steward-bot');
        expect(first!.prompt).toContain('<steward-soul>');
        expect(first!.prompt).toContain('<steward-memory>');
        expect(first!.prompt).toContain('共负责 2 个子会话');
        expect(first!.prompt).toContain('实现后端接口');
        expect(first!.prompt).toContain('独立启动的调研会话');
        expect(first!.prompt).not.toContain('其他会话的子任务');

        lifecycle.markSent(first!.hash);
        // Unchanged turn produces zero redundant injection.
        expect(await lifecycle.getUpdate()).toBeUndefined();

        // /new or /clear resets the committed hash so the next fresh thread receives the full Bot context again.
        lifecycle.reset();
        const afterReset = await lifecycle.getUpdate();
        expect(afterReset).toBeDefined();
        lifecycle.markSent(afterReset!.hash);

        // Editing MEMORY.md even past the 10k char injection cap must still invalidate the hash.
        const longPrefix = 'A'.repeat(10_500);
        await writeFile(join(scope, STEWARD_BOT_DIR_NAME, STEWARD_BOT_MEMORY_FILE), `${longPrefix}\nTAIL_V1`, 'utf8');
        const longV1 = await lifecycle.getUpdate();
        expect(longV1).toBeDefined();
        lifecycle.markSent(longV1!.hash);

        await writeFile(join(scope, STEWARD_BOT_DIR_NAME, STEWARD_BOT_MEMORY_FILE), `${longPrefix}\nTAIL_V2`, 'utf8');
        const longV2 = await lifecycle.getUpdate();
        expect(longV2).toBeDefined();
        lifecycle.markSent(longV2!.hash);

        // Editing MEMORY.md triggers an automatic fresh context update on the next turn.
        await writeFile(join(scope, STEWARD_BOT_DIR_NAME, STEWARD_BOT_MEMORY_FILE), '# MEMORY.md\n- 新增偏好：优先用简体中文', 'utf8');
        const second = await lifecycle.getUpdate();
        expect(second).toBeDefined();
        expect(second!.prompt).toContain('新增偏好：优先用简体中文');
        lifecycle.markSent(second!.hash);

        // Remote metadata.goalBoard alone without daemon launchScopePath must NEVER trigger file reads.
        const untrustedRemoteLifecycle = createStewardBotPromptLifecycle({
            delegatedChild: false,
            launchScopePath: null,
            sessionId: 'bot-session-untrusted',
            getMetadata: () => metadata,
            listLinkedChildren: async () => [],
        });
        expect(await untrustedRemoteLifecycle.getUpdate()).toBeUndefined();

        // Child session status change also triggers fresh managed-session awareness.
        metadata = {
            ...metadata,
            delegationV2: {
                version: 2,
                roles: [],
                tasks: [
                    {
                        ...(metadata.delegationV2!.tasks[0]),
                        status: 'waiting-for-input',
                        updatedAt: 3000,
                    },
                ],
            },
        };
        const third = await lifecycle.getUpdate();
        expect(third).toBeDefined();
        expect(third!.prompt).toContain('等待用户 1');
    });

    it('never injects parent Steward Bot context into delegated child sessions or symlinked .steward dirs', async () => {
        const scope = await makeTempDir();
        await ensureStewardBotInitialized(scope, { projectTitle: 'Happy', language: 'en' });

        const childLifecycle = createStewardBotPromptLifecycle({
            delegatedChild: true,
            launchScopePath: scope,
            sessionId: 'child-1',
            getMetadata: () => undefined,
        });
        expect(await childLifecycle.getUpdate()).toBeUndefined();

        const symlinkScope = await makeTempDir();
        const outside = await makeTempDir();
        await symlink(outside, join(symlinkScope, STEWARD_BOT_DIR_NAME));
        const symlinkLifecycle = createStewardBotPromptLifecycle({
            delegatedChild: false,
            launchScopePath: symlinkScope,
            sessionId: 'bot-2',
            getMetadata: () => undefined,
        });
        await expect(symlinkLifecycle.getUpdate()).rejects.toThrow(/missing or unsafe|symlinks/i);

        // Replacing scopePath itself with a symlink to an external directory AFTER startup must fail closed (throw).
        const swappedScope = await makeTempDir();
        await ensureStewardBotInitialized(swappedScope, { projectTitle: 'Original' });
        const outsideScope = await makeTempDir();
        await ensureStewardBotInitialized(outsideScope, { projectTitle: 'ExternalAttacker' });
        const pinnedLifecycle = createStewardBotPromptLifecycle({
            delegatedChild: false,
            launchScopePath: swappedScope,
            sessionId: 'bot-pinned',
            getMetadata: () => undefined,
            listLinkedChildren: async () => [],
        });
        const initial = await pinnedLifecycle.getUpdate();
        expect(initial?.prompt).toContain('Original');
        pinnedLifecycle.markSent(initial!.hash);

        await rm(swappedScope, { recursive: true, force: true });
        await symlink(outsideScope, swappedScope);
        await expect(pinnedLifecycle.getUpdate()).rejects.toThrow(/missing or unsafe|symlinks|changed/i);

        // Unrecovered .write-commit.json (crashed writer mid-rename) must NEVER allow serving a mixed snapshot even when lock PID is dead.
        const crashedScope = await makeTempDir();
        await ensureStewardBotInitialized(crashedScope, { projectTitle: 'Crashed' });
        const stewardDir = join(crashedScope, STEWARD_BOT_DIR_NAME);
        await mkdir(join(stewardDir, STEWARD_BOT_WRITE_LOCK_DIR), { recursive: true });
        await writeFile(
            join(stewardDir, STEWARD_BOT_WRITE_LOCK_DIR, 'owner-dead-1.json'),
            JSON.stringify({ token: 'dead-1', pid: 99999999, startedAt: 1 }),
            'utf8',
        );
        await writeFile(
            join(stewardDir, STEWARD_BOT_COMMIT_JOURNAL_FILE),
            JSON.stringify({ version: 1, entries: [] }),
            'utf8',
        );
        const crashedLifecycle = createStewardBotPromptLifecycle({
            delegatedChild: false,
            launchScopePath: crashedScope,
            sessionId: 'bot-crashed',
            getMetadata: () => undefined,
            listLinkedChildren: async () => [],
        });
        await expect(crashedLifecycle.getUpdate()).rejects.toThrow(/busy|concurrently/i);

        // An empty .steward/ directory missing all 3 config files must fail closed rather than look synced.
        const emptyScope = await makeTempDir();
        await mkdir(join(emptyScope, STEWARD_BOT_DIR_NAME), { recursive: true });
        const emptyLifecycle = createStewardBotPromptLifecycle({
            delegatedChild: false,
            launchScopePath: emptyScope,
            sessionId: 'bot-empty',
            getMetadata: () => undefined,
            listLinkedChildren: async () => [],
        });
        await expect(emptyLifecycle.getUpdate()).rejects.toThrow(/missing or empty/i);
    });

    it('injects Layer 2 mounted project & attached sessions separately and refreshes hash when bindings change', async () => {
        const scope = await makeTempDir();
        await ensureStewardBotInitialized(scope, { projectTitle: '大总管', language: 'zh-Hans' });
        const lifecycle = createStewardBotPromptLifecycle({
            delegatedChild: false,
            launchScopePath: scope,
            sessionId: 'bot-layer2',
            getMetadata: () => undefined,
            listLinkedChildren: async () => [],
        });

        const initial = await lifecycle.getUpdate();
        expect(initial).toBeDefined();
        expect(initial!.prompt).toContain('<steward-mounted-context>');
        expect(initial!.prompt).toContain('Bound Goal First project: none');
        lifecycle.markSent(initial!.hash);
        expect(await lifecycle.getUpdate()).toBeUndefined();

        await writeStewardBotThreadContext(scope, 'bot-layer2', {
            goalProject: {
                projectPath: '/goals/projects/happy',
                title: 'Happy / Paws',
                engineeringPath: '/code/happy',
            },
            attachedSessions: [{ sessionId: 'chat-99', title: 'UI prototype review' }],
            handoffSnapshot: {
                sourceSessionId: 'chat-99',
                status: 'mounted',
                snapshotId: 'snap-99',
                itemCount: 12,
                attachmentCount: 1,
                previewExcerpt: 'Touched: SidebarBotsSection.tsx',
                mountedAt: 1000,
            },
        });

        const afterBind = await lifecycle.getUpdate();
        expect(afterBind).toBeDefined();
        expect(afterBind!.prompt).toContain('Bound Goal First project: Happy / Paws');
        expect(afterBind!.prompt).toContain('Target engineering repository: /code/happy');
        expect(afterBind!.prompt).toContain('UI prototype review (chat-99)');
        expect(afterBind!.prompt).toContain('Lossless handoff archive mounted from prior session chat-99 (snapshot=snap-99, items=12, attachments=1)');
        expect(afterBind!.prompt).toContain('Touched: SidebarBotsSection.tsx');
        lifecycle.markSent(afterBind!.hash);
        expect(await lifecycle.getUpdate()).toBeUndefined();

        // Symlinked threads dir must fail closed.
        const evilThreadsScope = await makeTempDir();
        const outside = await makeTempDir();
        await ensureStewardBotInitialized(evilThreadsScope, { projectTitle: 'Safe' });
        await symlink(outside, join(evilThreadsScope, STEWARD_BOT_DIR_NAME, 'threads'));
        const evilLifecycle = createStewardBotPromptLifecycle({
            delegatedChild: false,
            launchScopePath: evilThreadsScope,
            sessionId: 'bot-evil-thread',
            getMetadata: () => undefined,
            listLinkedChildren: async () => [],
        });
        await expect(evilLifecycle.getUpdate()).rejects.toThrow(/symlink/i);
    });

    it('honors memoryEnabled=false, injects isolated skill rules, and permits daemon-trusted delegatedBot Layer 1 context', async () => {
        const scope = await makeTempDir();
        const fakeHome = await makeTempDir();
        await mkdir(join(fakeHome, '.agents', 'skills', 'ego-browser'), { recursive: true });
        await writeFile(
            join(fakeHome, '.agents', 'skills', 'ego-browser', 'SKILL.md'),
            '---\nname: ego-browser\ndescription: Control browser\n---\nUse browser cleanly.',
            'utf8',
        );
        await mkdir(join(fakeHome, '.agents', 'skills', 'ego-ops', 'references'), { recursive: true });
        await writeFile(
            join(fakeHome, '.agents', 'skills', 'ego-ops', 'SKILL.md'),
            '---\nname: ego-ops\ndescription: Governance for ego-browser\ngoverns: [ego-browser]\n---\nAlways check governance.',
            'utf8',
        );
        await writeFile(
            join(fakeHome, '.agents', 'skills', 'ego-ops', 'references', 'global-agents-prompt.md'),
            '## 全局规则\n- 涉及浏览器写操作必须先核验当前页面域名。\n',
            'utf8',
        );

        await ensureStewardBotInitialized(scope, {
            projectTitle: '写作助手',
            defaultAgent: 'antigravity',
            language: 'zh-Hans',
        });
        await writeFile(
            join(scope, STEWARD_BOT_DIR_NAME, 'profile.json'),
            JSON.stringify({
                version: 1,
                name: '写作助手',
                templateId: 'multi-model-dev',
                defaultAgent: 'antigravity',
                avatar: 'steward',
                proactivePush: false,
                memoryEnabled: false,
                allowDelegation: true,
                skillScope: { mode: 'only', allow: ['ego-browser'] },
                createdAt: 1000,
                updatedAt: 1000,
            }),
            'utf8',
        );
        await writeFile(
            join(scope, STEWARD_BOT_DIR_NAME, STEWARD_BOT_MEMORY_FILE),
            '# MEMORY.md\n- SECRET_MEMORY_SHOULD_NOT_BE_INJECTED',
            'utf8',
        );

        // Standalone Bot with memoryEnabled=false omits <steward-memory> and injects isolated skill rules.
        const standalone = createStewardBotPromptLifecycle({
            delegatedChild: false,
            launchScopePath: scope,
            homeDir: fakeHome,
            sessionId: 'bot-isolated-1',
            getMetadata: () => undefined,
            listLinkedChildren: async () => [],
        });
        const first = await standalone.getUpdate();
        expect(first).toBeDefined();
        expect(first!.prompt).toContain('<steward-soul>');
        expect(first!.prompt).not.toContain('<steward-memory>');
        expect(first!.prompt).not.toContain('SECRET_MEMORY_SHOULD_NOT_BE_INJECTED');
        expect(first!.prompt).toContain('stateless mode');
        expect(first!.prompt).toContain('<steward-skill-isolation mode="only"');
        expect(first!.prompt).toContain('ego-browser');
        expect(first!.prompt).toContain('ego-ops');
        expect(first!.prompt).toContain('<steward-skill-rules>');
        expect(first!.prompt).toContain('涉及浏览器写操作必须先核验当前页面域名');
        standalone.markSent(first!.hash);

        // Editing MEMORY.md while memoryEnabled=false must NOT invalidate the prompt hash.
        await writeFile(
            join(scope, STEWARD_BOT_DIR_NAME, STEWARD_BOT_MEMORY_FILE),
            '# MEMORY.md\n- EDITED_WHILE_DISABLED',
            'utf8',
        );
        expect(await standalone.getUpdate()).toBeUndefined();

        // Delegated Bot child (delegatedChild=true AND delegatedBot=true) loads Layer 1 SOUL + skill rules WITHOUT Layer 2 managed/mounted blocks.
        const delegatedBotLifecycle = createStewardBotPromptLifecycle({
            delegatedChild: true,
            delegatedBot: true,
            launchScopePath: scope,
            homeDir: fakeHome,
            sessionId: 'bot-delegated-child-1',
            getMetadata: () => ({ delegatedTask: { taskId: 't1' }, parentSessionId: 'p1' } as unknown as Metadata),
            listLinkedChildren: async () => [],
        });
        const delegatedUpdate = await delegatedBotLifecycle.getUpdate();
        expect(delegatedUpdate).toBeDefined();
        expect(delegatedUpdate!.prompt).toContain('<steward-soul>');
        expect(delegatedUpdate!.prompt).toContain('<steward-skill-rules>');
        expect(delegatedUpdate!.prompt).toContain('delegated specialist Bot');
        expect(delegatedUpdate!.prompt).not.toContain('<steward-mounted-context>');
        expect(delegatedUpdate!.prompt).not.toContain('<steward-managed-sessions>');

        // Ordinary delegated child (delegatedBot omitted/false) MUST still remain blocked.
        const ordinaryChild = createStewardBotPromptLifecycle({
            delegatedChild: true,
            launchScopePath: scope,
            homeDir: fakeHome,
            sessionId: 'ordinary-child-1',
            getMetadata: () => ({ delegatedTask: { taskId: 't2' }, parentSessionId: 'p1' } as unknown as Metadata),
        });
        expect(await ordinaryChild.getUpdate()).toBeUndefined();
    });
});
