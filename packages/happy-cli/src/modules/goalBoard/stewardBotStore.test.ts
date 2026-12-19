import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { STEWARD_BOT_UNINITIALIZED_REVISION } from '@slopus/happy-wire';
import {
    STEWARD_BOT_COMMIT_JOURNAL_FILE,
    STEWARD_BOT_DIR_NAME,
    STEWARD_BOT_MEMORY_FILE,
    STEWARD_BOT_SOUL_FILE,
    STEWARD_BOT_WRITE_LOCK_DIR,
    ensureStewardBotInitialized,
    readStewardBotConfig,
    writeStewardBotConfig,
} from './stewardBotStore';

describe('stewardBotStore', () => {
    const tempDirs: string[] = [];

    const makeTempDir = async () => {
        const dir = await mkdtemp(join(tmpdir(), 'paws-steward-bot-store-'));
        tempDirs.push(dir);
        return dir;
    };

    afterEach(async () => {
        await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
    });

    it('returns an uninitialized read-only preview without touching disk', async () => {
        const scope = await makeTempDir();
        const config = await readStewardBotConfig(scope, {
            projectTitle: '播客工坊',
            language: 'zh-Hans',
        });
        expect(config.initialized).toBe(false);
        expect(config.revision).toBe(STEWARD_BOT_UNINITIALIZED_REVISION);
        expect(config.profile.name).toBe('播客工坊 小总管');
        expect(config.soul).toContain('SOUL.md');
        expect(config.memory).toContain('MEMORY.md');

        await expect(readFile(join(scope, STEWARD_BOT_DIR_NAME, STEWARD_BOT_SOUL_FILE), 'utf8')).rejects.toThrow();

        // Two concurrent first saves using STEWARD_BOT_UNINITIALIZED_REVISION: second must fail with CONFLICT.
        const firstSave = await writeStewardBotConfig(scope, {
            scopePath: scope,
            expectedRevision: STEWARD_BOT_UNINITIALIZED_REVISION,
            profile: { name: 'First Bot', templateId: 'blank', defaultAgent: 'codex', proactivePush: true },
            soul: '# First Soul',
            memory: '# First Memory',
        }, { projectTitle: '播客工坊' });
        expect(firstSave.success).toBe(true);

        const secondSave = await writeStewardBotConfig(scope, {
            scopePath: scope,
            expectedRevision: STEWARD_BOT_UNINITIALIZED_REVISION,
            profile: { name: 'Second Bot', templateId: 'blank', defaultAgent: 'claude', proactivePush: true },
            soul: '# Second Soul',
            memory: '# Second Memory',
        }, { projectTitle: '播客工坊' });
        expect(secondSave).toMatchObject({ success: false, code: 'CONFLICT' });
    });

    it('initializes .steward/ files once and never overwrites customized SOUL.md or MEMORY.md', async () => {
        const scope = await makeTempDir();
        const first = await ensureStewardBotInitialized(scope, {
            projectTitle: '播客工坊',
            templateId: 'multi-model-dev',
            defaultAgent: 'codex',
            language: 'zh-Hans',
        });
        expect(first.initialized).toBe(true);

        const customSoul = '# SOUL.md · 自定义\n只做精炼异步汇报。';
        const customMemory = '# MEMORY.md · 自定义\n- 偏好先给 3 条结论。';
        const saved = await writeStewardBotConfig(scope, {
            scopePath: scope,
            expectedRevision: first.revision,
            profile: {
                name: '播客主理人',
                templateId: 'staged-creation',
                defaultAgent: 'antigravity',
                proactivePush: true,
            },
            soul: customSoul,
            memory: customMemory,
        }, { projectTitle: '播客工坊' });
        expect(saved.success).toBe(true);
        if (!saved.success) throw new Error('expected success');
        expect(saved.profile.name).toBe('播客主理人');

        // Re-initializing (e.g. launching a new Bot session) must keep customized SOUL.md, MEMORY.md AND saved profile fields intact.
        const second = await ensureStewardBotInitialized(scope, {
            projectTitle: '播客工坊',
            templateId: 'multi-model-dev',
            defaultAgent: 'codex',
            language: 'zh-Hans',
        });
        expect(second.soul).toBe(customSoul);
        expect(second.memory).toBe(customMemory);
        expect(second.profile.name).toBe('播客主理人');
        expect(second.profile.defaultAgent).toBe('antigravity');
        expect(second.profile.templateId).toBe('staged-creation');
    });

    it('detects optimistic concurrency conflicts on stale expectedRevision', async () => {
        const scope = await makeTempDir();
        const init = await ensureStewardBotInitialized(scope, {
            projectTitle: 'Happy',
            language: 'en',
        });
        const firstWrite = await writeStewardBotConfig(scope, {
            scopePath: scope,
            expectedRevision: init.revision,
            profile: {
                name: 'Happy Steward',
                templateId: 'multi-model-dev',
                defaultAgent: 'codex',
                proactivePush: true,
            },
            soul: '# Updated Soul v2',
            memory: init.memory,
        }, { projectTitle: 'Happy' });
        expect(firstWrite.success).toBe(true);

        const staleWrite = await writeStewardBotConfig(scope, {
            scopePath: scope,
            expectedRevision: init.revision,
            profile: {
                name: 'Stale Name',
                templateId: 'blank',
                defaultAgent: 'claude',
                proactivePush: false,
            },
            soul: '# Stale overwrite',
            memory: '# Stale memory',
        }, { projectTitle: 'Happy' });
        expect(staleWrite.success).toBe(false);
        if (staleWrite.success) throw new Error('expected conflict');
        expect(staleWrite.code).toBe('CONFLICT');
        expect(staleWrite.current?.soul).toBe('# Updated Soul v2');
    });

    it('refuses symlinked .steward directories and symlinked SOUL/MEMORY files', async () => {
        const scope = await makeTempDir();
        const outside = await makeTempDir();
        await writeFile(join(outside, 'secret.txt'), 'TOP_SECRET', 'utf8');
        await symlink(outside, join(scope, STEWARD_BOT_DIR_NAME));

        await expect(readStewardBotConfig(scope, { projectTitle: 'Bad' })).rejects.toThrow(/symlink/i);
        await expect(ensureStewardBotInitialized(scope, { projectTitle: 'Bad' })).rejects.toThrow(/symlink/i);

        const scope2 = await makeTempDir();
        await ensureStewardBotInitialized(scope2, { projectTitle: 'Bad2' });
        await rm(join(scope2, STEWARD_BOT_DIR_NAME, STEWARD_BOT_MEMORY_FILE));
        await symlink(join(outside, 'secret.txt'), join(scope2, STEWARD_BOT_DIR_NAME, STEWARD_BOT_MEMORY_FILE));

        await expect(readStewardBotConfig(scope2, { projectTitle: 'Bad2' })).rejects.toThrow(/symlink/i);
    });

    it('keeps revision language-independent on partial configs and rejects missing expectedRevision', async () => {
        const scope = await makeTempDir();
        await ensureStewardBotInitialized(scope, { projectTitle: 'Podcast', language: 'en' });
        await rm(join(scope, STEWARD_BOT_DIR_NAME, STEWARD_BOT_MEMORY_FILE));

        const enRead = await readStewardBotConfig(scope, { projectTitle: 'Podcast', language: 'en' });
        expect(enRead.initialized).toBe(true);

        // Saving with a different language context must still match the on-disk raw revision (zero false conflict).
        const zhWrite = await writeStewardBotConfig(scope, {
            scopePath: scope,
            expectedRevision: enRead.revision,
            profile: { name: 'Podcast Bot', templateId: 'blank', defaultAgent: 'codex', proactivePush: true },
            soul: enRead.soul,
            memory: '# Restored Memory',
        }, { projectTitle: 'Podcast', language: 'zh-Hans' });
        expect(zhWrite.success).toBe(true);

        // Omitting/empty expectedRevision must fail with CONFLICT rather than overwriting.
        const missingRev = await writeStewardBotConfig(scope, {
            scopePath: scope,
            expectedRevision: '',
            profile: { name: 'Unsafe', templateId: 'blank', defaultAgent: 'codex', proactivePush: true },
            soul: '# Overwrite',
            memory: '# Overwrite',
        }, { projectTitle: 'Podcast' });
        expect(missingRev).toMatchObject({ success: false, code: 'CONFLICT' });
    });

    it('recovers an interrupted mid-rename commit journal cleanly on read, and halts without overwriting external edits or unmasking mixed state', async () => {
        const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

        // 1) Happy-path crash recovery: SOUL committed to v2, MEMORY still at exact v1 with intact staged v2 temp.
        const scope = await makeTempDir();
        const init = await ensureStewardBotInitialized(scope, { projectTitle: 'Recovery', language: 'en' });
        const dir = join(scope, STEWARD_BOT_DIR_NAME);

        const soulV2 = '# SOUL v2 (committed before crash)';
        const memoryV2 = '# MEMORY v2 (pending staged temp)';
        await writeFile(join(dir, STEWARD_BOT_SOUL_FILE), soulV2, 'utf8');
        await writeFile(join(dir, '.MEMORY.md.99999999.crashed.tmp'), memoryV2, 'utf8');
        await mkdir(join(dir, STEWARD_BOT_WRITE_LOCK_DIR), { recursive: true });
        await writeFile(
            join(dir, STEWARD_BOT_WRITE_LOCK_DIR, 'owner-dead-9999.json'),
            JSON.stringify({ token: 'dead-9999', pid: 99999999, startedAt: 1 }),
            'utf8',
        );
        await writeFile(
            join(dir, STEWARD_BOT_COMMIT_JOURNAL_FILE),
            JSON.stringify({
                version: 1,
                entries: [
                    {
                        filename: STEWARD_BOT_SOUL_FILE,
                        tmpName: '.SOUL.md.99999999.crashed.tmp',
                        sha256: sha(soulV2),
                        previousSha256: sha(init.soul),
                    },
                    {
                        filename: STEWARD_BOT_MEMORY_FILE,
                        tmpName: '.MEMORY.md.99999999.crashed.tmp',
                        sha256: sha(memoryV2),
                        previousSha256: sha(init.memory),
                    },
                ],
            }),
            'utf8',
        );

        const recovered = await readStewardBotConfig(scope, { projectTitle: 'Recovery', language: 'en' });
        expect(recovered.soul).toBe(soulV2);
        expect(recovered.memory).toBe(memoryV2);
        await expect(readFile(join(dir, STEWARD_BOT_COMMIT_JOURNAL_FILE), 'utf8')).rejects.toThrow();

        // 2) External edit after crash: MEMORY was edited externally to v3 -> recovery MUST halt, keep external edit AND keep journal!
        const scopeExt = await makeTempDir();
        const initExt = await ensureStewardBotInitialized(scopeExt, { projectTitle: 'ExtEdit', language: 'en' });
        const dirExt = join(scopeExt, STEWARD_BOT_DIR_NAME);
        const externalMemory = '# MEMORY v3 (edited externally by human)';
        await writeFile(join(dirExt, STEWARD_BOT_SOUL_FILE), soulV2, 'utf8');
        await writeFile(join(dirExt, STEWARD_BOT_MEMORY_FILE), externalMemory, 'utf8');
        await writeFile(join(dirExt, '.MEMORY.md.99999999.crashed.tmp'), memoryV2, 'utf8');
        await writeFile(
            join(dirExt, STEWARD_BOT_COMMIT_JOURNAL_FILE),
            JSON.stringify({
                version: 1,
                entries: [
                    {
                        filename: STEWARD_BOT_SOUL_FILE,
                        tmpName: '.SOUL.md.99999999.crashed.tmp',
                        sha256: sha(soulV2),
                        previousSha256: sha(initExt.soul),
                    },
                    {
                        filename: STEWARD_BOT_MEMORY_FILE,
                        tmpName: '.MEMORY.md.99999999.crashed.tmp',
                        sha256: sha(memoryV2),
                        previousSha256: sha(initExt.memory),
                    },
                ],
            }),
            'utf8',
        );
        await expect(readStewardBotConfig(scopeExt, { projectTitle: 'ExtEdit', language: 'en' })).rejects.toThrow(/modified externally/i);
        expect(await readFile(join(dirExt, STEWARD_BOT_MEMORY_FILE), 'utf8')).toBe(externalMemory);
        expect(await readFile(join(dirExt, STEWARD_BOT_COMMIT_JOURNAL_FILE), 'utf8')).toContain(STEWARD_BOT_MEMORY_FILE);

        // 3) Missing staged temp while MEMORY still at v1 -> recovery MUST halt and preserve journal (never unmask mixed SOUL v2 + MEMORY v1).
        const scopeMissing = await makeTempDir();
        const initMissing = await ensureStewardBotInitialized(scopeMissing, { projectTitle: 'MissingTmp', language: 'en' });
        const dirMissing = join(scopeMissing, STEWARD_BOT_DIR_NAME);
        await writeFile(join(dirMissing, STEWARD_BOT_SOUL_FILE), soulV2, 'utf8');
        await writeFile(
            join(dirMissing, STEWARD_BOT_COMMIT_JOURNAL_FILE),
            JSON.stringify({
                version: 1,
                entries: [
                    {
                        filename: STEWARD_BOT_SOUL_FILE,
                        tmpName: '.SOUL.md.99999999.crashed.tmp',
                        sha256: sha(soulV2),
                        previousSha256: sha(initMissing.soul),
                    },
                    {
                        filename: STEWARD_BOT_MEMORY_FILE,
                        tmpName: '.MEMORY.md.99999999.missing.tmp',
                        sha256: sha(memoryV2),
                        previousSha256: sha(initMissing.memory),
                    },
                ],
            }),
            'utf8',
        );
        await expect(readStewardBotConfig(scopeMissing, { projectTitle: 'MissingTmp', language: 'en' })).rejects.toThrow(/missing or corrupted/i);
        expect(await readFile(join(dirMissing, STEWARD_BOT_COMMIT_JOURNAL_FILE), 'utf8')).toContain(STEWARD_BOT_MEMORY_FILE);
    });
});
