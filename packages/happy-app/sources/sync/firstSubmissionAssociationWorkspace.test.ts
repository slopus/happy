import { describe, expect, it, vi } from 'vitest';
import { resolveFirstSubmissionAssociationWorkspace } from './firstSubmissionAssociationWorkspace';

function fixture(actual = '/work/repo') {
    let metadata = { machineId: 'mac', path: actual };
    let current = true;
    const canonicalDirectory = vi.fn(async () => ({ success: true, path: actual }));
    const deps = { metadata: () => metadata, canonicalDirectory, current: () => current };
    return { deps, canonicalDirectory, move: (path: string, machineId = 'mac') => { metadata = { machineId, path }; }, invalidate: () => { current = false; } };
}
describe('first-submission association workspace', () => {
    it('uses the hydrated spelling of the same normalized directory without another RPC', async () => {
        const f = fixture('/work/repo/');
        expect(await resolveFirstSubmissionAssociationWorkspace({ machineId: 'mac', path: '/work/./repo' }, f.deps)).toBe('/work/repo/');
        expect(f.canonicalDirectory).not.toHaveBeenCalled();
    });
    it('accepts only a machine-verified symlink alias and keeps the hydrated canonical directory', async () => {
        const f = fixture('/Volumes/Projects/repo');
        expect(await resolveFirstSubmissionAssociationWorkspace({ machineId: 'mac', path: '/Users/me/repo' }, f.deps)).toBe('/Volumes/Projects/repo');
        expect(f.canonicalDirectory).toHaveBeenCalledExactlyOnceWith('/Users/me/repo');
    });
    it('blocks a different spawned directory or a failed alias lookup', async () => {
        const f = fixture('/work/unrelated');
        f.canonicalDirectory.mockResolvedValueOnce({ success: true, path: '/work/intended' });
        await expect(resolveFirstSubmissionAssociationWorkspace({ machineId: 'mac', path: '/work/intended' }, f.deps)).rejects.toThrow('does not match');
        f.canonicalDirectory.mockResolvedValueOnce({ success: false, path: '' });
        await expect(resolveFirstSubmissionAssociationWorkspace({ machineId: 'mac', path: '/work/intended' }, f.deps)).rejects.toThrow('does not match');
    });
    it('rejects another machine, missing metadata and relative paths before canonical lookup', async () => {
        const f = fixture();
        await expect(resolveFirstSubmissionAssociationWorkspace({ machineId: 'other', path: '/work/repo' }, f.deps)).rejects.toThrow('changed');
        await expect(resolveFirstSubmissionAssociationWorkspace({ machineId: 'mac', path: '~' }, f.deps)).rejects.toThrow('changed');
        await expect(resolveFirstSubmissionAssociationWorkspace({ machineId: 'mac', path: '/work/repo' }, { ...f.deps, metadata: () => undefined })).rejects.toThrow('changed');
        expect(f.canonicalDirectory).not.toHaveBeenCalled();
    });
    it.each(['account', 'directory', 'machine'])('rejects %s ownership changes while resolving a symlink', async change => {
        const f = fixture('/real/repo');
        f.canonicalDirectory.mockImplementationOnce(async () => {
            if (change === 'account') f.invalidate();
            else f.move(change === 'directory' ? '/different' : '/real/repo', change === 'machine' ? 'other' : 'mac');
            return { success: true, path: '/real/repo' };
        });
        await expect(resolveFirstSubmissionAssociationWorkspace({ machineId: 'mac', path: '/alias/repo' }, f.deps)).rejects.toThrow();
    });
});
