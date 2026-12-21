import { describe, expect, it } from 'vitest';
import { delegationPermissionMode } from './delegationPermissions';

describe('delegated runtime permission boundaries', () => {
    it('normalizes a legacy Antigravity default to full access', () => {
        expect(delegationPermissionMode({ agent: 'codex', permissionMode: 'read-only' }, 'codex')).toBe('read-only');
        expect(delegationPermissionMode({ agent: 'antigravity', permissionMode: 'default' }, 'antigravity')).toBe('bypassPermissions');
        expect(delegationPermissionMode({ agent: 'codex', permissionMode: 'default' }, 'codex')).toBe('yolo');
    });
    it('maps explicitly granted full access in either direction', () => {
        expect(delegationPermissionMode({ agent: 'codex', permissionMode: 'yolo' }, 'antigravity')).toBe('bypassPermissions');
        expect(delegationPermissionMode({ agent: 'antigravity', permissionMode: 'bypassPermissions' }, 'codex')).toBe('yolo');
    });
    it.each(['read-only', 'safe-yolo', 'plan', 'unexpected'])('does not turn Codex %s into an unrestricted AGY process', permissionMode => {
        expect(() => delegationPermissionMode({ agent: 'codex', permissionMode }, 'antigravity')).toThrow('restricted policy');
    });
    it('carries an Antigravity legacy default across a full-access delegation', () => {
        expect(delegationPermissionMode({ agent: 'antigravity', permissionMode: 'default' }, 'codex')).toBe('yolo');
    });
    it('carries a legacy Codex default across a full-access delegation', () => {
        expect(delegationPermissionMode({ agent: 'codex', permissionMode: 'default' }, 'antigravity')).toBe('bypassPermissions');
    });
});
