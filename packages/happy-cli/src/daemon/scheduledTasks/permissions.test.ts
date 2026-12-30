import { expect, it } from 'vitest';
import {
    SCHEDULED_INITIAL_TITLE_ENV,
    assertScheduledRuntimeSupported,
    consumeScheduledInitialTitle,
    sanitizeScheduledInitialTitle,
    scheduledLaunchPermission,
} from './permissions';
import { resolveCodexExecutionPolicy, isRemoteCodexPermissionMode } from '@/codex/executionPolicy';
import { mapToClaudeMode } from '@/claude/utils/permissionMode';

it('enforces a read-only Codex policy for scheduled plan mode instead of falling back to yolo', () => {
    const mode = scheduledLaunchPermission('codex', { HAPPY_SCHEDULED_PERMISSION_MODE: 'plan' });
    expect(isRemoteCodexPermissionMode(mode)).toBe(true);
    expect(resolveCodexExecutionPolicy(mode!, false)).toEqual({ approvalPolicy: 'never', sandbox: 'read-only' });
});
it('uses Claude plan mode for read-only work and refuses a sandbox that silently escalates non-yolo modes', () => {
    expect(mapToClaudeMode(scheduledLaunchPermission('claude', { HAPPY_SCHEDULED_PERMISSION_MODE: 'read-only' })!)).toBe('plan');
    expect(() => assertScheduledRuntimeSupported(true, 'read-only')).toThrow('scheduled-sandbox-unsupported');
    expect(() => assertScheduledRuntimeSupported(true)).toThrow('scheduled-sandbox-unsupported');
    expect(() => assertScheduledRuntimeSupported(true, 'yolo')).not.toThrow();
    expect(() => scheduledLaunchPermission('codex', { HAPPY_SCHEDULED_PERMISSION_MODE: 'invalid-mode' })).toThrow();
});
it('maps explicit owner-selected yolo mode cleanly across verified agents', () => {
    expect(scheduledLaunchPermission('codex', { HAPPY_SCHEDULED_PERMISSION_MODE: 'yolo' })).toBe('yolo');
    expect(resolveCodexExecutionPolicy('yolo', false)).toEqual({ approvalPolicy: 'never', sandbox: 'danger-full-access' });
    expect(mapToClaudeMode(scheduledLaunchPermission('claude', { HAPPY_SCHEDULED_PERMISSION_MODE: 'yolo' })!)).toBe('bypassPermissions');
    expect(scheduledLaunchPermission('antigravity', { HAPPY_SCHEDULED_PERMISSION_MODE: 'yolo' })).toBe('bypassPermissions');
});
it('maps Antigravity scheduled permission modes conservatively without escalating acceptEdits', () => {
    expect(scheduledLaunchPermission('antigravity', { HAPPY_SCHEDULED_PERMISSION_MODE: 'read-only' })).toBe('read-only');
    expect(scheduledLaunchPermission('antigravity', { HAPPY_SCHEDULED_PERMISSION_MODE: 'plan' })).toBe('read-only');
    expect(scheduledLaunchPermission('antigravity', { HAPPY_SCHEDULED_PERMISSION_MODE: 'default' })).toBe('default');
    expect(scheduledLaunchPermission('antigravity', { HAPPY_SCHEDULED_PERMISSION_MODE: 'acceptEdits' })).toBe('default');
});
it('sanitizes and consumes scheduled initial titles once without leaking env vars', () => {
    expect(sanitizeScheduledInitialTitle('  每日 07:30\n\tAI 速报\u0000直发  ')).toBe('每日 07:30 AI 速报 直发');
    expect(sanitizeScheduledInitialTitle('   \n\t  ')).toBeUndefined();
    expect(sanitizeScheduledInitialTitle('a'.repeat(250))).toHaveLength(200);
    // Truncation counts Unicode code points so surrogate-pair emojis are never split into lone surrogates.
    const emojiTitle = sanitizeScheduledInitialTitle('🚀'.repeat(210))!;
    expect(Array.from(emojiTitle)).toHaveLength(200);
    expect(emojiTitle).toBe('🚀'.repeat(200));
    // Literal ${VAR} expressions remain untouched as opaque text.
    expect(sanitizeScheduledInitialTitle('Check ${ANTHROPIC_AUTH_TOKEN} and ${UNSET_VAR}')).toBe(
        'Check ${ANTHROPIC_AUTH_TOKEN} and ${UNSET_VAR}',
    );

    const env: NodeJS.ProcessEnv = { [SCHEDULED_INITIAL_TITLE_ENV]: '  每日 AI 速报  ' };
    expect(consumeScheduledInitialTitle(env)).toBe('每日 AI 速报');
    expect(env[SCHEDULED_INITIAL_TITLE_ENV]).toBeUndefined();
    expect(consumeScheduledInitialTitle(env)).toBeUndefined();
});
