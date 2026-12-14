import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getProjectPath } from '@/claude/utils/path';
import { TranscriptMoveError, copyTranscriptBetweenLogins, findCodexRollouts } from './moveTranscript';

describe('copyTranscriptBetweenLogins', () => {
    let root: string;
    const directory = '/work/app';
    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), 'happy-move-'));
    });
    afterEach(() => {
        rmSync(root, { recursive: true, force: true });
    });

    const write = (path: string, text: string) => {
        mkdirSync(join(path, '..'), { recursive: true });
        writeFileSync(path, text);
    };

    it('copies a Claude conversation and its sidecar into the other config dir', async () => {
        const from = { CLAUDE_CONFIG_DIR: join(root, 'personal') };
        const to = { CLAUDE_CONFIG_DIR: join(root, 'work') };
        const id = '0b7f1d8e-1111-4222-8333-444455556666';
        write(join(getProjectPath(directory, from), `${id}.jsonl`), '{"line":1}\n');
        write(join(getProjectPath(directory, from), id, 'subagents', 'a.jsonl'), 'sub');

        await copyTranscriptBetweenLogins('claude', { directory, claudeSessionId: id }, from, to);

        expect(readFileSync(join(getProjectPath(directory, to), `${id}.jsonl`), 'utf8')).toBe('{"line":1}\n');
        expect(readFileSync(join(getProjectPath(directory, to), id, 'subagents', 'a.jsonl'), 'utf8')).toBe('sub');
    });

    it('overwrites an older copy when switching back', async () => {
        const from = { CLAUDE_CONFIG_DIR: join(root, 'personal') };
        const to = { CLAUDE_CONFIG_DIR: join(root, 'work') };
        const id = '0b7f1d8e-1111-4222-8333-444455556666';
        write(join(getProjectPath(directory, from), `${id}.jsonl`), 'newer');
        write(join(getProjectPath(directory, to), `${id}.jsonl`), 'older');

        await copyTranscriptBetweenLogins('claude', { directory, claudeSessionId: id }, from, to);

        expect(readFileSync(join(getProjectPath(directory, to), `${id}.jsonl`), 'utf8')).toBe('newer');
    });

    it('refuses when the Claude conversation is missing or not started', async () => {
        const from = { CLAUDE_CONFIG_DIR: join(root, 'personal') };
        const to = { CLAUDE_CONFIG_DIR: join(root, 'work') };
        await expect(copyTranscriptBetweenLogins('claude', { directory, claudeSessionId: 'abc' }, from, to)).rejects.toBeInstanceOf(TranscriptMoveError);
        await expect(copyTranscriptBetweenLogins('claude', { directory }, from, to)).rejects.toThrow(/send it a message first/);
    });

    it('copies every Codex rollout piece of the thread, keeping its path and name', async () => {
        const from = { CODEX_HOME: join(root, 'codex-a') };
        const to = { CODEX_HOME: join(root, 'codex-b') };
        const thread = '019a0000-aaaa-7bbb-8ccc-dddddddddddd';
        const own = join('sessions', '2026', '12', '01', `rollout-2026-12-01T10-00-00-${thread}.jsonl`);
        const reverted = join('sessions', '2026', '12', '02', `rollout-2026-12-02T09-00-00-${thread}_r2.jsonl`);
        const other = join('sessions', '2026', '12', '01', 'rollout-2026-12-01T10-00-00-019a0000-ffff-7bbb-8ccc-dddddddddddd.jsonl');
        write(join(from.CODEX_HOME, own), 'own');
        write(join(from.CODEX_HOME, reverted), 'reverted');
        write(join(from.CODEX_HOME, other), 'other');

        expect((await findCodexRollouts(from.CODEX_HOME, thread)).length).toBe(2);
        await copyTranscriptBetweenLogins('codex', { directory, codexThreadId: thread }, from, to);

        expect(readFileSync(join(to.CODEX_HOME, own), 'utf8')).toBe('own');
        expect(readFileSync(join(to.CODEX_HOME, reverted), 'utf8')).toBe('reverted');
        expect(existsSync(join(to.CODEX_HOME, other))).toBe(false);
    });

    it('refuses a Codex thread that is not under the current login', async () => {
        await expect(copyTranscriptBetweenLogins('codex', { directory, codexThreadId: 'nope' }, { CODEX_HOME: join(root, 'a') }, { CODEX_HOME: join(root, 'b') }))
            .rejects.toThrow(/not found under the current login/);
    });
});
