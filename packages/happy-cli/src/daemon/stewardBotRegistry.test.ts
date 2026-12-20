import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { getRecordedStewardBotScope, isRecordedStewardBotIdentity, recordStewardBotIdentity } from './stewardBotRegistry';

describe('stewardBotRegistry', () => {
    const tempDirs: string[] = [];

    const makeHome = async () => {
        const dir = await mkdtemp(join(tmpdir(), 'paws-steward-reg-'));
        tempDirs.push(dir);
        return dir;
    };

    afterEach(async () => {
        await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
    });

    it('records authoritative Steward Bot session and Codex thread IDs without matching ordinary sessions', async () => {
        const home = await makeHome();
        expect(await isRecordedStewardBotIdentity({ sessionId: 'ordinary-1', codexThreadId: 'thread-ordinary', happyHomeDir: home })).toBe(false);

        await recordStewardBotIdentity({ sessionId: 'bot-1', happyHomeDir: home });
        expect(await isRecordedStewardBotIdentity({ sessionId: 'bot-1', happyHomeDir: home })).toBe(true);
        expect(await isRecordedStewardBotIdentity({ codexThreadId: 'thread-bot-1', happyHomeDir: home })).toBe(false);

        await recordStewardBotIdentity({ sessionId: 'bot-1', codexThreadId: 'thread-bot-1', claudeSessionId: 'claude-uuid-1', scopePath: '/home/.happy/bots/global-steward', happyHomeDir: home });
        expect(await isRecordedStewardBotIdentity({ codexThreadId: 'thread-bot-1', happyHomeDir: home })).toBe(true);
        expect(await isRecordedStewardBotIdentity({ claudeSessionId: 'claude-uuid-1', happyHomeDir: home })).toBe(true);
        expect(await getRecordedStewardBotScope('bot-1', home)).toBe('/home/.happy/bots/global-steward');
        expect(await getRecordedStewardBotScope('ordinary-2', home)).toBeNull();
        expect(await isRecordedStewardBotIdentity({ sessionId: 'ordinary-2', codexThreadId: 'thread-ordinary', claudeSessionId: 'claude-ordinary', happyHomeDir: home })).toBe(false);
    });

    it('fails closed when the registry file is corrupted', async () => {
        const home = await makeHome();
        await writeFile(join(home, 'steward-bot-sessions.json'), '{not-valid-json', 'utf8');
        await expect(
            isRecordedStewardBotIdentity({ sessionId: 'any', happyHomeDir: home }),
        ).rejects.toThrow();
        await expect(
            recordStewardBotIdentity({ sessionId: 'new-bot', happyHomeDir: home }),
        ).rejects.toThrow();
    });

    it('reclaims a dead-PID lock cleanly via atomic rename without losing concurrent registrations', async () => {
        const home = await makeHome();
        const lockDir = join(home, '.steward-bot-sessions.lock');
        await mkdir(lockDir, { recursive: true });
        await writeFile(
            join(lockDir, 'owner-dead-1111.json'),
            JSON.stringify({ token: 'dead-1111', pid: 99999999, startedAt: 1 }),
            'utf8',
        );
        await Promise.all([
            recordStewardBotIdentity({ sessionId: 'bot-a', happyHomeDir: home }),
            recordStewardBotIdentity({ sessionId: 'bot-b', codexThreadId: 'thread-b', happyHomeDir: home }),
        ]);
        expect(await isRecordedStewardBotIdentity({ sessionId: 'bot-a', happyHomeDir: home })).toBe(true);
        expect(await isRecordedStewardBotIdentity({ sessionId: 'bot-b', happyHomeDir: home })).toBe(true);
        expect(await isRecordedStewardBotIdentity({ codexThreadId: 'thread-b', happyHomeDir: home })).toBe(true);
    });
});
