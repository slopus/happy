/** Scheduled work must select an explicit native policy before any agent starts. */
import { z } from 'zod';
import { ScheduledTaskPermissionModeSchema, type ScheduledTaskAgent, type ScheduledTaskPermissionMode } from '@slopus/happy-wire';
import type { PermissionMode } from '@/api/types';

export const SCHEDULED_PERMISSION_ENV = 'HAPPY_SCHEDULED_PERMISSION_MODE';
export const SCHEDULED_EPHEMERAL_RUN_ENV = 'HAPPY_SCHEDULED_EPHEMERAL_RUN';
export const SCHEDULED_INITIAL_TITLE_ENV = 'HAPPY_SCHEDULED_INITIAL_TITLE';

const MAX_SCHEDULED_INITIAL_TITLE_LENGTH = 200;

export function sanitizeScheduledInitialTitle(raw: string | undefined): string | undefined {
    if (typeof raw !== 'string') return undefined;
    const normalized = raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!normalized) return undefined;
    return Array.from(normalized).slice(0, MAX_SCHEDULED_INITIAL_TITLE_LENGTH).join('').trim() || undefined;
}

export function consumeScheduledInitialTitle(env: NodeJS.ProcessEnv = process.env): string | undefined {
    const raw = env[SCHEDULED_INITIAL_TITLE_ENV];
    delete env[SCHEDULED_INITIAL_TITLE_ENV];
    return sanitizeScheduledInitialTitle(raw);
}

export function scheduledLaunchPermission(agent: ScheduledTaskAgent, env: NodeJS.ProcessEnv = process.env): PermissionMode | undefined {
    const raw = env[SCHEDULED_PERMISSION_ENV];
    if (raw === undefined) return undefined;
    const mode: ScheduledTaskPermissionMode = ScheduledTaskPermissionModeSchema.parse(raw);
    if (agent === 'codex') {
        if (mode === 'yolo') return 'yolo';
        return mode === 'plan' ? 'read-only' : mode === 'default' ? 'acceptEdits' : mode;
    }
    if (agent === 'antigravity') {
        if (mode === 'yolo') return 'bypassPermissions';
        if (mode === 'read-only' || mode === 'plan') return 'read-only';
        // Antigravity has no separate acceptEdits approval tier; fail conservatively to ask-on-tool.
        return 'default';
    }
    if (mode === 'yolo') return 'bypassPermissions';
    return mode === 'read-only' ? 'plan' : mode;
}

export function assertScheduledRuntimeSupported(sandboxEnabled: boolean, permissionMode?: ScheduledTaskPermissionMode | string): void {
    // Happy-managed sandbox escalates native Codex/Claude sessions to bypass/full-access, so
    // only allow it when the task owner explicitly opted into full-access (yolo) execution.
    if (sandboxEnabled && permissionMode !== 'yolo') throw new Error('scheduled-sandbox-unsupported');
}
