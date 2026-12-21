import type { DelegationAgent } from '@slopus/happy-wire';

/** Cross-runtime restrictions must have an equivalent policy, rather than silently widening access. */
export function delegationPermissionMode(parent: { agent: DelegationAgent; permissionMode: string }, target: DelegationAgent): string {
    if (parent.agent === target) {
        if (target === 'antigravity') {
            if (parent.permissionMode === 'default' || parent.permissionMode === 'bypassPermissions') return 'bypassPermissions';
        } else if (parent.permissionMode === 'default' && target === 'codex') {
            return 'yolo';
        } else if (['acceptEdits', 'read-only', 'safe-yolo', 'yolo', 'bypassPermissions', 'plan'].includes(parent.permissionMode)) {
            return parent.permissionMode;
        }
        throw new Error('The parent permission policy is not supported by this delegated agent');
    }
    const parentPermissionMode = parent.agent === 'antigravity' && parent.permissionMode === 'default'
        ? 'bypassPermissions'
        : parent.agent === 'codex' && parent.permissionMode === 'default'
            ? 'yolo'
            : parent.permissionMode;
    if (!['yolo', 'bypassPermissions'].includes(parentPermissionMode)) {
        throw new Error('Cross-agent delegation requires an equivalent full-access policy. The current restricted policy cannot be transferred to the other runtime; change the parent policy explicitly before delegating.');
    }
    return target === 'antigravity' ? 'bypassPermissions' : 'yolo';
}

/**
 * Enforced read-only permission configuration for blind review and judge sessions.
 * Codex enforces read-only natively; Antigravity keeps acpPermissionMode='default'
 * for legacy metadata compatibility while requiring explicit readOnly enforcement ACK.
 */
export function blindReadOnlyPermissionMode(target: DelegationAgent): { permissionMode: string; readOnly: true } {
    return target === 'codex'
        ? { permissionMode: 'read-only', readOnly: true }
        : { permissionMode: 'default', readOnly: true };
}
