import { describe, expect, it } from 'vitest';
import {
    getAgentAttachmentCapability,
    getComposeHomeExperience,
    getRunningSessionInfoExperience,
    getSessionConfigExperience,
    isImageOnlyAttachmentAgent,
    supportsAgentAttachments,
} from './newSessionExperience';

describe('new session experience', () => {

    it('keeps coding agents on the full setup surface', () => {
        expect(getSessionConfigExperience('opencode')).toEqual({
            showPath: true,
            showModeDetails: true,
            showPermission: true,
            showWorktree: true,
        });
    });


    it('allows OpenCode and Antigravity image input in the shared home and new-session composer', () => {
        expect(getComposeHomeExperience({
            agentType: 'opencode', activeImageAgent: false, imagePluginInstalled: false,
        }).canAttach).toBe(true);
        expect(getComposeHomeExperience({
            agentType: 'antigravity', activeImageAgent: false, imagePluginInstalled: false,
        }).canAttach).toBe(true);
        expect(getComposeHomeExperience({
            agentType: 'gemini', activeImageAgent: false, imagePluginInstalled: false,
        }).canAttach).toBe(false);
    });

    it('classifies attachment capability consistently for full, image-only, and unsupported agents', () => {
        expect(getAgentAttachmentCapability('claude')).toBe('all');
        expect(getAgentAttachmentCapability('codex')).toBe('all');
        expect(getAgentAttachmentCapability(undefined)).toBe('all');
        expect(getAgentAttachmentCapability('opencode')).toBe('image-only');
        expect(getAgentAttachmentCapability('antigravity')).toBe('image-only');
        expect(getAgentAttachmentCapability('gemini')).toBe('none');
        expect(getAgentAttachmentCapability('openclaw')).toBe('none');

        expect(isImageOnlyAttachmentAgent('opencode')).toBe(true);
        expect(isImageOnlyAttachmentAgent('antigravity')).toBe(true);
        expect(isImageOnlyAttachmentAgent('claude')).toBe(false);

        expect(supportsAgentAttachments('antigravity', [{ kind: 'image' }, {}])).toBe(true);
        expect(supportsAgentAttachments('antigravity', [{ kind: 'file' }])).toBe(false);
        expect(supportsAgentAttachments('antigravity', [{ kind: 'audio' }])).toBe(false);
        expect(supportsAgentAttachments('claude', [{ kind: 'file' }, { kind: 'audio' }])).toBe(true);
        expect(supportsAgentAttachments('gemini', [{ kind: 'image' }])).toBe(false);
    });

    it('preserves image-agent routing as a Codex image task', () => {
        expect(getComposeHomeExperience({ agentType: 'codex', activeImageAgent: true, imagePluginInstalled: true })).toEqual({
            displayAgentType: 'codex',
            canAttach: true,
            showCreationRail: false,
        });
    });

    it('shows image creation tools only when the generated-images plugin is installed', () => {
        expect(getComposeHomeExperience({
            agentType: 'codex',
            activeImageAgent: false,
            imagePluginInstalled: false,
        }).showCreationRail).toBe(false);
        expect(getComposeHomeExperience({
            agentType: 'codex',
            activeImageAgent: false,
            imagePluginInstalled: true,
        }).showCreationRail).toBe(true);
    });




});
