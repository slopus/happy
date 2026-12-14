/**
 * Carrying a session's on-disk history from one harness login to another.
 *
 * A login (`happy account`) is a separate config directory, and each harness
 * keeps its conversations inside it: Claude under
 * `$CLAUDE_CONFIG_DIR/projects/<cwd>/<id>.jsonl`, Codex under
 * `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-*-<thread>.jsonl`. Switching a
 * session's login therefore copies that history into the new login's
 * directory, under the same id and relative path, before the harness is
 * resumed there. The source is left as it is, so switching back finds it
 * (and the copy made now overwrites any older one).
 */

import { constants } from 'node:fs';
import { access, copyFile, cp, mkdir, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { getProjectPath } from '@/claude/utils/path';
import type { AccountAgent } from './agentAccounts';

/** What identifies the conversation to carry over. */
export type TranscriptSource = {
    /** The session's working directory (`metadata.path`). */
    directory: string;
    claudeSessionId?: string;
    codexThreadId?: string;
};

/** The harness can't carry its history between logins (or it is missing). */
export class TranscriptMoveError extends Error {}

async function exists(path: string): Promise<boolean> {
    try {
        await access(path, constants.F_OK);
        return true;
    } catch {
        return false;
    }
}

async function copyClaude(source: TranscriptSource, from: NodeJS.ProcessEnv, to: NodeJS.ProcessEnv): Promise<void> {
    const id = source.claudeSessionId;
    if (!id) {
        throw new TranscriptMoveError('This session has no Claude conversation yet: send it a message first.');
    }
    const fromDir = getProjectPath(source.directory, from);
    const toDir = getProjectPath(source.directory, to);
    if (fromDir === toDir) return;
    const file = join(fromDir, `${id}.jsonl`);
    if (!(await exists(file))) {
        throw new TranscriptMoveError('The Claude conversation file was not found under the current login.');
    }
    await mkdir(toDir, { recursive: true });
    await copyFile(file, join(toDir, `${id}.jsonl`));
    // Subagent transcripts and large tool results sit beside it.
    const sidecar = join(fromDir, id);
    if (await exists(sidecar)) {
        await cp(sidecar, join(toDir, id), { recursive: true, force: true });
    }
}

/** `$CODEX_HOME`, or Codex's own default. */
export function codexHome(env: NodeJS.ProcessEnv): string {
    return env.CODEX_HOME || join(env.HOME || homedir(), '.codex');
}

/**
 * Every rollout file of `threadId` under `sessions/`: the thread's own and,
 * after a revert or for a paginated thread, the `_<rollout>` pieces and
 * compressed ones. Codex finds a thread by scanning these names, so they
 * are copied as they are.
 */
export async function findCodexRollouts(home: string, threadId: string): Promise<string[]> {
    const escaped = threadId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const name = new RegExp(`^rollout-.*-${escaped}(_[^/]*)?\\.jsonl(\\.[a-z0-9]+)?$`);
    const found: string[] = [];
    const walk = async (dir: string): Promise<void> => {
        let entries;
        try {
            entries = await readdir(dir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const entry of entries) {
            const path = join(dir, entry.name);
            if (entry.isDirectory()) {
                await walk(path);
            } else if (entry.isFile() && name.test(entry.name)) {
                found.push(path);
            }
        }
    };
    await walk(join(home, 'sessions'));
    return found;
}

async function copyCodex(source: TranscriptSource, from: NodeJS.ProcessEnv, to: NodeJS.ProcessEnv): Promise<void> {
    const id = source.codexThreadId;
    if (!id) {
        throw new TranscriptMoveError('This session has no Codex thread yet: send it a message first.');
    }
    const fromHome = codexHome(from);
    const toHome = codexHome(to);
    if (fromHome === toHome) return;
    const files = await findCodexRollouts(fromHome, id);
    if (files.length === 0) {
        throw new TranscriptMoveError('The Codex thread file was not found under the current login.');
    }
    for (const file of files) {
        const target = join(toHome, relative(fromHome, file));
        await mkdir(dirname(target), { recursive: true });
        await copyFile(file, target);
    }
}

/**
 * Copies the conversation from the login whose environment is `from` to the
 * one whose environment is `to` (each the full environment the harness would
 * run with).
 */
export async function copyTranscriptBetweenLogins(
    agent: AccountAgent,
    source: TranscriptSource,
    from: NodeJS.ProcessEnv,
    to: NodeJS.ProcessEnv,
): Promise<void> {
    switch (agent) {
        case 'claude':
            return copyClaude(source, from, to);
        case 'codex':
            return copyCodex(source, from, to);
    }
}
