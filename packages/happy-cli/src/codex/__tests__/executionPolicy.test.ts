import { describe, expect, it } from 'vitest';
import { isRemoteCodexPermissionMode, resolveCodexExecutionPolicy } from '../executionPolicy';

describe('resolveCodexExecutionPolicy', () => {
    it('forces never + danger-full-access when sandbox is managed by Happy', () => {
        const policy = resolveCodexExecutionPolicy('default', true);

        expect(policy).toEqual({
            approvalPolicy: 'never',
            sandbox: 'danger-full-access',
        });
    });

    it('normalizes the default sentinel to full access without managed sandbox', () => {
        const policy = resolveCodexExecutionPolicy('default', false);

        expect(policy).toEqual({ approvalPolicy: 'never', sandbox: 'danger-full-access' });
    });

    it('maps read-only mode to never + read-only without managed sandbox', () => {
        const policy = resolveCodexExecutionPolicy('read-only', false);

        expect(policy).toEqual({
            approvalPolicy: 'never',
            sandbox: 'read-only',
        });
    });

    it.each([false, true])('explicitly rejects unsupported automatic approvals with managed sandbox=%s', sandboxManagedByHappy => {
        // Legacy metadata must reach an explicit error instead of being ignored
        // and silently retaining a different permission policy.
        expect(isRemoteCodexPermissionMode('safe-yolo')).toBe(true);
        expect(() => resolveCodexExecutionPolicy('safe-yolo', sandboxManagedByHappy))
            .toThrow(/automatic approval.*not supported.*confirm.*full access/i);
    });

    it('maps yolo mode to never + danger-full-access without managed sandbox', () => {
        const policy = resolveCodexExecutionPolicy('yolo', false);

        expect(policy).toEqual({
            approvalPolicy: 'never',
            sandbox: 'danger-full-access',
        });
    });

    it('accepts the confirmation tier from remote messages and RPC calls', () => {
        expect(isRemoteCodexPermissionMode('acceptEdits')).toBe(true);
        expect(isRemoteCodexPermissionMode('totally-unsafe')).toBe(false);
        expect(resolveCodexExecutionPolicy('acceptEdits', false)).toEqual({
            approvalPolicy: 'on-request',
            sandbox: 'workspace-write',
        });
    });

    it('maps bypassPermissions mode to never + danger-full-access without managed sandbox', () => {
        const policy = resolveCodexExecutionPolicy('bypassPermissions', false);

        expect(policy).toEqual({
            approvalPolicy: 'never',
            sandbox: 'danger-full-access',
        });
    });

    it('maps plan mode to never + read-only without managed sandbox', () => {
        const policy = resolveCodexExecutionPolicy('plan', false);

        expect(policy).toEqual({
            approvalPolicy: 'never',
            sandbox: 'read-only',
        });
    });
});
