import { describe, expect, it } from 'vitest';
import {
    getAgentPermissionModeForTaskLevel,
    getTaskPermissionLevelForAgentMode,
    isTaskPermissionModeSelectable,
    normalizeTaskPermissionMode,
    resolveTaskPermissionAgent,
} from './taskPermissionModes';

describe('task permission mode adapter', () => {
    it('does not offer the retired Codex automatic policy but still recognizes its historical value', () => {
        expect(getAgentPermissionModeForTaskLevel('codex', 'automatic')).toBeNull();
        expect(getAgentPermissionModeForTaskLevel('openai', 'automatic')).toBeNull();
        expect(getTaskPermissionLevelForAgentMode('codex', 'safe-yolo')).toBe('automatic');
    });
    it.each([
        { flavor: 'claude', confirm: 'acceptEdits', full: 'bypassPermissions' },
        { flavor: 'codex', confirm: 'acceptEdits', full: 'yolo' },
        { flavor: 'gemini', confirm: 'default', full: 'yolo' },
        { flavor: 'antigravity', confirm: null, full: 'bypassPermissions' },
    ])('maps friendly levels to real $flavor modes', ({ flavor, confirm, full }) => {
        expect(getAgentPermissionModeForTaskLevel(flavor, 'confirm')).toBe(confirm);
        expect(getAgentPermissionModeForTaskLevel(flavor, 'full-access')).toBe(full);
        if (confirm) expect(getTaskPermissionLevelForAgentMode(flavor, confirm)).toBe('confirm');
        expect(getTaskPermissionLevelForAgentMode(flavor, full)).toBe('full-access');
    });

    it('supports legacy Claude and Codex flavor aliases', () => {
        expect(resolveTaskPermissionAgent(undefined)).toBe('claude');
        expect(resolveTaskPermissionAgent('openai')).toBe('codex');
        expect(resolveTaskPermissionAgent('gpt')).toBe('codex');
    });

    it.each(['ask', 'opencode', 'openclaw', 'claude-acp', 'custom-agent'])(
        'does not promise two reliable levels for %s',
        (flavor) => {
            expect(resolveTaskPermissionAgent(flavor)).toBeNull();
            expect(getAgentPermissionModeForTaskLevel(flavor, 'confirm')).toBeNull();
            expect(getTaskPermissionLevelForAgentMode(flavor, 'yolo')).toBeNull();
        },
    );

    it('never overstates non-bypass historical modes as full access', () => {
        expect(getTaskPermissionLevelForAgentMode('codex', 'read-only')).toBeNull();
        expect(getTaskPermissionLevelForAgentMode('codex', 'safe-yolo')).toBe('automatic');
        expect(getTaskPermissionLevelForAgentMode('claude', 'plan')).toBe('confirm');
        expect(getTaskPermissionLevelForAgentMode('claude', 'acceptEdits')).toBe('confirm');
    });

    it('only accepts full access for Antigravity after the confirmation mode is removed', () => {
        expect(isTaskPermissionModeSelectable('antigravity', 'default')).toBe(false);
        expect(isTaskPermissionModeSelectable('antigravity', 'bypassPermissions')).toBe(true);
        expect(isTaskPermissionModeSelectable('antigravity', 'confirm')).toBe(false);
    });

    it('normalizes legacy Antigravity defaults and full-access aliases', () => {
        expect(normalizeTaskPermissionMode('antigravity', 'default')).toBe('bypassPermissions');
        expect(normalizeTaskPermissionMode('antigravity', 'yolo')).toBe('bypassPermissions');
        expect(normalizeTaskPermissionMode('antigravity', 'confirm')).toBe('confirm');
    });

    it('normalizes legacy approval defaults for new Claude Code and Codex sessions', () => {
        expect(normalizeTaskPermissionMode('claude', 'default')).toBe('bypassPermissions');
        expect(normalizeTaskPermissionMode('codex', 'default')).toBe('yolo');
        expect(getTaskPermissionLevelForAgentMode('claude', 'default')).toBe('full-access');
        expect(getTaskPermissionLevelForAgentMode('codex', 'default')).toBe('full-access');
    });
});
