import { existsSync } from 'node:fs';
import { canResumeAntigravity } from '@slopus/happy-wire';

import type { Metadata } from '@/api/types';
import { spawnHappyCLI } from '@/utils/spawnHappyCLI';
import { readPersistedSessions } from '@/persistence';
import { PERSONAL_AGENT_RETIRED_MESSAGE, retiredAgentMessage } from '@/utils/retiredAgent';
import { isRecordedStewardBotIdentity } from '@/daemon/stewardBotRegistry';

import { resolveReconnectableSession, type ResumableHappySession } from './resolveHappySession';
import { assertAntigravityBinding } from './antigravityResume';
import { scheduledWorkerPresence } from '@/daemon/scheduledTasks/workerPresence';

export type ResumeLaunch = {
    cwd: string;
    args: string[];
};

export type ResumeLaunchOptions = {
    claudeStartingMode?: 'local' | 'remote';
    startedBy?: 'daemon' | 'terminal';
    /** Daemon verified a complete ready-only transcript on an inactive session. */
    restartUnusedCodexThread?: boolean;
};

export function parseResumeCommandArgs(args: string[]): { showHelp: boolean; sessionId: string } {
    if (args.includes('-h') || args.includes('--help')) {
        return {
            showHelp: true,
            sessionId: '',
        };
    }

    if (args.length === 0) {
        throw new Error('Happy session ID is required: happy resume <session-id>');
    }
    if (args.length > 1) {
        throw new Error(`Unexpected arguments for happy resume: ${args.slice(1).join(' ')}`);
    }

    return {
        showHelp: false,
        sessionId: args[0],
    };
}

function resolveFlavor(metadata: Metadata): 'codex' | 'claude' | 'antigravity' | null {
    if (metadata.flavor === 'antigravity') return 'antigravity';
    if (metadata.flavor === 'codex' || metadata.codexThreadId) {
        return 'codex';
    }
    if (metadata.flavor === 'claude' || metadata.claudeSessionId) {
        return 'claude';
    }
    return null;
}

export function buildResumeLaunch(session: ResumableHappySession, options: ResumeLaunchOptions = {}): ResumeLaunch {
    const { metadata } = session;
    const retired = retiredAgentMessage(metadata.flavor);
    if (retired) throw new Error(retired);
    const flavor = resolveFlavor(metadata);

    if (flavor === 'antigravity') {
        if (!canResumeAntigravity(metadata)) throw new Error('Missing or invalid Antigravity session binding.');
        const args = ['acp', 'antigravity', '--resume', metadata.antigravitySessionId];
        if (options.startedBy) args.push('--started-by', options.startedBy);
        return { cwd: metadata.path, args };
    }

    if (flavor === 'codex') {
        if (!metadata.codexThreadId && !options.restartUnusedCodexThread) {
            throw new Error(`Happy session ${session.id} is missing its Codex thread ID.`);
        }
        const args = options.restartUnusedCodexThread ? ['codex'] : ['codex', '--resume', metadata.codexThreadId!];
        if (options.startedBy) {
            args.push('--started-by', options.startedBy);
        }
        return {
            cwd: metadata.path,
            args,
        };
    }

    if (flavor === 'claude') {
        if (!metadata.claudeSessionId) {
            throw new Error(`Happy session ${session.id} is missing its Claude session ID.`);
        }
        const args = ['claude'];
        if (options.claudeStartingMode) {
            args.push('--happy-starting-mode', options.claudeStartingMode);
        }
        if (options.startedBy) {
            args.push('--started-by', options.startedBy);
        }
        args.push('--resume', metadata.claudeSessionId);
        return {
            cwd: metadata.path,
            args,
        };
    }

    throw new Error(`Happy session ${session.id} uses unsupported flavor "${metadata.flavor ?? 'unknown'}".`);
}

export function formatResumeHelp(): string {
    return [
        'happy resume - Resume a previous Happy session',
        '',
        'Usage:',
        '  happy resume <happy-session-id>',
        '',
        'Examples:',
        '  happy resume cmmij8olq00dp5jcxr3wtbpau',
        '  happy resume cmmij8',
        '',
        'This reuses the saved worktree/path and resumes the underlying agent session',
        'when the backend supports it.',
    ].join('\n');
}

function spawnResumeChild(launch: ResumeLaunch): Promise<number | null> {
    return new Promise((resolve, reject) => {
        const child = spawnHappyCLI(launch.args, {
            cwd: launch.cwd,
            env: process.env,
            stdio: 'inherit',
        });

        child.once('error', reject);
        child.once('exit', (code, signal) => {
            if (signal) {
                reject(new Error(`Resumed session exited via signal ${signal}`));
                return;
            }
            resolve(code);
        });
    });
}

export async function handleResumeCommand(args: string[]): Promise<void> {
    const parsed = parseResumeCommandArgs(args);
    if (parsed.showHelp) {
        console.log(formatResumeHelp());
        return;
    }

    const matchesRetiredSession = Object.entries(readPersistedSessions()).some(([id, saved]) =>
        id.startsWith(parsed.sessionId) && retiredAgentMessage(saved.metadata.flavor));
    if (matchesRetiredSession) throw new Error(PERSONAL_AGENT_RETIRED_MESSAGE);

    const session = await resolveReconnectableSession(parsed.sessionId);
    if (
        session.metadata.stewardBot || session.metadata.goalBoard?.stewardBot === true
        || await isRecordedStewardBotIdentity({
            sessionId: session.id,
            codexThreadId: session.metadata.codexThreadId,
            claudeSessionId: session.metadata.claudeSessionId,
        })
    ) {
        throw new Error('Steward Bot sessions must be resumed from Paws /projects so their authorized archive scope is verified.');
    }
    const launch = buildResumeLaunch(session);

    if (!existsSync(launch.cwd)) {
        throw new Error(`Saved session path does not exist: ${launch.cwd}`);
    }

    if (session.metadata.flavor === 'antigravity') {
        const saved = readPersistedSessions()[session.id]?.metadata;
        if (!saved?.machineId || session.active || scheduledWorkerPresence(session.metadata.hostPid) !== 'stopped') {
            throw new Error('Cannot verify that this Antigravity worker has stopped on this machine.');
        }
        assertAntigravityBinding(saved, session.metadata, saved.machineId);
        // The daemon owns the same per-session lock for terminal and App requests.
        // Never spawn a second wrapper with reconnect secrets in its parent env.
        const { ensureDaemonRunning } = await import('@/daemon/ensureDaemonRunning');
        const { resumeAntigravityViaDaemon } = await import('@/daemon/controlClient');
        await ensureDaemonRunning();
        await resumeAntigravityViaDaemon(session.id, session.metadata.hostPid!);
        return;
    }
    const exitCode = await spawnResumeChild(launch);
    if (typeof exitCode === 'number' && exitCode !== 0) {
        process.exit(exitCode);
    }
}
