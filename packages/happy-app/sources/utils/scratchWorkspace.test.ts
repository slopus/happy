import { describe, expect, it } from 'vitest';
import {
    SCRATCH_WORKSPACE_SENTINEL,
    createScratchSessionDirectory,
    getScratchWorkspaceRoot,
    isAutoApprovableScratchDirectory,
    isScratchSessionPath,
    isScratchWorkspaceSelection,
} from './scratchWorkspace';

describe('scratchWorkspace', () => {
    it('identifies the scratch workspace sentinel selection', () => {
        expect(isScratchWorkspaceSelection(SCRATCH_WORKSPACE_SENTINEL)).toBe(true);
        expect(isScratchWorkspaceSelection('  __scratch__  ')).toBe(true);
        expect(isScratchWorkspaceSelection('~')).toBe(false);
        expect(isScratchWorkspaceSelection('/Users/jacky/happy')).toBe(false);
        expect(isScratchWorkspaceSelection(null)).toBe(false);
        expect(isScratchWorkspaceSelection(undefined)).toBe(false);
    });

    it('resolves scratch root from happyHomeDir with homeDir fallback', () => {
        expect(getScratchWorkspaceRoot({
            happyHomeDir: '/Users/jacky/.happy',
            homeDir: '/Users/jacky',
        })).toBe('/Users/jacky/.happy/scratch');

        expect(getScratchWorkspaceRoot({
            happyHomeDir: '/var/data/custom-paws/',
            homeDir: '/Users/jacky',
        })).toBe('/var/data/custom-paws/scratch');

        expect(getScratchWorkspaceRoot({
            homeDir: '/Users/jacky',
        })).toBe('/Users/jacky/.happy/scratch');

        expect(getScratchWorkspaceRoot({
            happyHomeDir: 'C:\\Users\\jacky\\.happy\\',
            homeDir: 'C:\\Users\\jacky',
        })).toBe('C:\\Users\\jacky\\.happy\\scratch');

        // Rejects non-absolute or traversal-containing roots (fail closed when happyHomeDir is invalid)
        expect(getScratchWorkspaceRoot({ happyHomeDir: 'relative/.happy' })).toBeNull();
        expect(getScratchWorkspaceRoot({ happyHomeDir: '~/.happy' })).toBeNull();
        expect(getScratchWorkspaceRoot({ happyHomeDir: '/Users/jacky/../etc', homeDir: '/Users/jacky' })).toBeNull();
        expect(getScratchWorkspaceRoot({ homeDir: 'relative/home' })).toBeNull();

        expect(getScratchWorkspaceRoot({})).toBeNull();
    });

    it('creates isolated dated per-session scratch directories', () => {
        const dir = createScratchSessionDirectory({
            happyHomeDir: '/Users/jacky/.happy',
            now: new Date('2026-12-27T08:15:00.000Z'),
            id: 'A8F3-K29B',
        });
        expect(dir).toBe('/Users/jacky/.happy/scratch/2026-12-27-a8f3k29b');

        const winDir = createScratchSessionDirectory({
            happyHomeDir: 'C:\\Users\\jacky\\.happy',
            now: new Date('2026-12-27T08:15:00.000Z'),
            id: 'deadbeef',
        });
        expect(winDir).toBe('C:\\Users\\jacky\\.happy\\scratch\\2026-12-27-deadbeef');

        expect(createScratchSessionDirectory({})).toBeNull();
    });

    it('detects scratch session paths across POSIX, Windows, tilde, dev, and custom roots', () => {
        const ctx = {
            happyHomeDir: '/Users/jacky/.happy',
            homeDir: '/Users/jacky',
        };

        expect(isScratchSessionPath(SCRATCH_WORKSPACE_SENTINEL, ctx)).toBe(true);
        expect(isScratchSessionPath('/Users/jacky/.happy/scratch', ctx)).toBe(true);
        expect(isScratchSessionPath('/Users/jacky/.happy/scratch/2026-12-27-a8f3k29b', ctx)).toBe(true);
        expect(isScratchSessionPath('/Users/jacky/.happy/scratch/2026-12-27-a8f3k29b/', ctx)).toBe(true);
        expect(isScratchSessionPath('/Users/jacky/.happy-dev/scratch/2026-12-27-a8f3k29b', { homeDir: '/Users/jacky' })).toBe(true);
        expect(isScratchSessionPath('~/.happy/scratch/2026-12-27-a8f3k29b')).toBe(true);
        expect(isScratchSessionPath('~/.happy-dev/scratch/2026-12-27-a8f3k29b')).toBe(true);
        expect(isScratchSessionPath('/custom/happy-home/scratch/2026-12-27-abcd1234', {
            happyHomeDir: '/custom/happy-home',
        })).toBe(true);
        expect(isScratchSessionPath('c:\\Users\\jacky\\.happy\\scratch\\2026-12-27-abcd1234', {
            happyHomeDir: 'C:\\Users\\jacky\\.happy',
            homeDir: 'C:\\Users\\jacky',
        })).toBe(true);
    });

    it('rejects non-scratch paths, sibling prefixes, repo paths, and path traversal', () => {
        const ctx = {
            happyHomeDir: '/Users/jacky/.happy',
            homeDir: '/Users/jacky',
        };

        expect(isScratchSessionPath('/Users/jacky', ctx)).toBe(false);
        expect(isScratchSessionPath('/Users/jacky/Development/happy', ctx)).toBe(false);
        expect(isScratchSessionPath('/Users/jacky/.happy/scratchpad/foo', ctx)).toBe(false);
        expect(isScratchSessionPath('/Users/jacky/.happy/logs', ctx)).toBe(false);
        expect(isScratchSessionPath('/Users/jacky/projects/app/.happy/scratch/foo', ctx)).toBe(false);
        expect(isScratchSessionPath('/Users/jacky/.happy/scratch/../logs', ctx)).toBe(false);
        expect(isScratchSessionPath('/Users/jacky/.happy/scratch/./foo', ctx)).toBe(false);
        expect(isScratchSessionPath('/Users/jacky/.happy/scratch/foo\0bar', ctx)).toBe(false);
        expect(isScratchSessionPath('', ctx)).toBe(false);
        expect(isScratchSessionPath(null, ctx)).toBe(false);
    });

    it('strictly gates auto-approvable scratch directories to direct dated subfolders of the machine scratch root', () => {
        const ctx = {
            happyHomeDir: '/Users/jacky/.happy',
            homeDir: '/Users/jacky',
        };

        expect(isAutoApprovableScratchDirectory('/Users/jacky/.happy/scratch/2026-12-27-a8f3k29b', ctx)).toBe(true);
        expect(isAutoApprovableScratchDirectory('/Users/jacky/.happy/scratch/2026-12-27-a8f3k29b/', ctx)).toBe(true);
        expect(isAutoApprovableScratchDirectory('C:\\Users\\jacky\\.happy\\scratch\\2026-12-27-deadbeef', {
            happyHomeDir: 'C:\\Users\\jacky\\.happy',
            homeDir: 'C:\\Users\\jacky',
        })).toBe(true);

        // Rejects sentinel, tilde, root itself, nested subdirectories, arbitrary folder names, and traversal
        expect(isAutoApprovableScratchDirectory(SCRATCH_WORKSPACE_SENTINEL, ctx)).toBe(false);
        expect(isAutoApprovableScratchDirectory('~/.happy/scratch/2026-12-27-a8f3k29b', ctx)).toBe(false);
        expect(isAutoApprovableScratchDirectory('/Users/jacky/.happy/scratch', ctx)).toBe(false);
        expect(isAutoApprovableScratchDirectory('/Users/jacky/.happy/scratch/2026-12-27-a8f3k29b/nested', ctx)).toBe(false);
        expect(isAutoApprovableScratchDirectory('/Users/jacky/.happy/scratch/arbitrary-folder', ctx)).toBe(false);
        expect(isAutoApprovableScratchDirectory('/Users/jacky/.happy/scratch/../2026-12-27-a8f3k29b', ctx)).toBe(false);
        expect(isAutoApprovableScratchDirectory('/Users/jacky/.happy-dev/scratch/2026-12-27-a8f3k29b', ctx)).toBe(false);
        expect(isAutoApprovableScratchDirectory('/Users/jacky/.happy/scratch/2026-12-27-a8f3k29b', {})).toBe(false);
    });
});
