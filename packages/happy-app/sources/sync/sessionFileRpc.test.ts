import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    sessionRPC: vi.fn(),
    machineRPC: vi.fn(),
    hasSessionEncryption: vi.fn((_sessionId: string) => true),
    hasMachineEncryption: vi.fn((_machineId: string) => true),
    state: {
        sessions: {} as Record<string, any>,
        machines: {} as Record<string, any>,
    },
}));

vi.mock('./apiSocket', () => ({
    apiSocket: {
        sessionRPC: (...args: unknown[]) => mocks.sessionRPC(...args),
        machineRPC: (...args: unknown[]) => mocks.machineRPC(...args),
        hasSessionEncryption: (sessionId: string) => mocks.hasSessionEncryption(sessionId),
        hasMachineEncryption: (machineId: string) => mocks.hasMachineEncryption(machineId),
    },
}));

vi.mock('./storage', () => ({
    storage: {
        getState: () => mocks.state,
    },
}));

vi.mock('./sync', () => ({
    sync: {},
}));

import { resolveSessionRelativePath, sessionReadFileChunk } from './sessionFileRpc';
import {
    sessionGetDirectoryTree,
    sessionListDirectory,
    sessionReadFile,
    sessionRipgrep,
    sessionWorkspaceListDirectory,
    sessionWorkspaceReadFile,
    sessionWorkspaceWriteFile,
    sessionWriteFile,
} from './ops';

const VALID_HASH = 'a'.repeat(64);

beforeEach(() => {
    mocks.sessionRPC.mockReset();
    mocks.machineRPC.mockReset();
    mocks.hasSessionEncryption.mockReset().mockReturnValue(true);
    mocks.hasMachineEncryption.mockReset().mockReturnValue(true);
    mocks.state.sessions = {};
    mocks.state.machines = {};
});

describe('resolveSessionRelativePath', () => {
    it('resolves POSIX, home-relative, and Windows paths against sessionRoot', () => {
        expect(resolveSessionRelativePath('/abs/file.ts', '/project')).toBe('/abs/file.ts');
        expect(resolveSessionRelativePath('src/index.ts', '/project')).toBe('/project/src/index.ts');
        expect(resolveSessionRelativePath('./src/index.ts', '/project/')).toBe('/project/src/index.ts');
        expect(resolveSessionRelativePath('.', '/project')).toBe('/project');
        expect(resolveSessionRelativePath('', '/project')).toBe('/project');
        expect(resolveSessionRelativePath('~/docs/a.md', '/project', '/Users/jacky')).toBe('/Users/jacky/docs/a.md');
        expect(resolveSessionRelativePath('~', '/project', '/Users/jacky')).toBe('/Users/jacky');
        expect(resolveSessionRelativePath('src/app.ts', 'C:\\Users\\jacky\\repo')).toBe('C:\\Users\\jacky\\repo\\src\\app.ts');
        expect(resolveSessionRelativePath('C:\\work\\a.ts', 'C:\\repo')).toBe('C:\\work\\a.ts');
        expect(resolveSessionRelativePath('relative.ts', null)).toBeNull();
    });
});

describe('session file RPC daemon fallback & fast-fail routing', () => {
    it('routes offline session reads/listings/trees/chunks directly to machineRPC without touching sessionRPC', async () => {
        mocks.state.sessions['s-off'] = {
            id: 's-off',
            active: false,
            presence: 1700000000000,
            metadata: { machineId: 'm1', path: '/Volumes/SSD/repo', homeDir: '/Users/jacky' },
        };
        mocks.state.machines['m1'] = {
            id: 'm1',
            active: true,
            metadata: { homeDir: '/Users/jacky' },
        };
        mocks.machineRPC
            .mockResolvedValueOnce({ success: true, content: 'aGk=' })
            .mockResolvedValueOnce({ success: true, entries: [{ name: 'src', type: 'directory' }] })
            .mockResolvedValueOnce({ success: true, tree: { name: 'repo', path: '/Volumes/SSD/repo', type: 'directory' } })
            .mockResolvedValueOnce({ success: true, content: 'AAAA', offset: 0, totalSize: 3, revision: 'r1' });

        expect(await sessionReadFile('s-off', 'src/hello.ts')).toEqual({ success: true, content: 'aGk=' });
        expect(await sessionListDirectory('s-off', '.')).toEqual({ success: true, entries: [{ name: 'src', type: 'directory' }] });
        expect(await sessionGetDirectoryTree('s-off', '.', 2)).toMatchObject({ success: true });
        expect(await sessionReadFileChunk('s-off', { path: 'demo.mp4', scopeRoot: '.', offset: 0, length: 1024 })).toMatchObject({ success: true });

        expect(mocks.sessionRPC).not.toHaveBeenCalled();
        expect(mocks.machineRPC).toHaveBeenNthCalledWith(1, 'm1', 'readFile', { path: '/Volumes/SSD/repo/src/hello.ts' });
        expect(mocks.machineRPC).toHaveBeenNthCalledWith(2, 'm1', 'listDirectory', { path: '/Volumes/SSD/repo' });
        expect(mocks.machineRPC).toHaveBeenNthCalledWith(3, 'm1', 'getDirectoryTree', { path: '/Volumes/SSD/repo', maxDepth: 2 });
        expect(mocks.machineRPC).toHaveBeenNthCalledWith(4, 'm1', 'readFileChunk', {
            path: '/Volumes/SSD/repo/demo.mp4',
            scopeRoot: '/Volumes/SSD/repo',
            offset: 0,
            length: 1024,
            binary: true,
        });
    });

    it('routes straight to machineRPC when local session encryption is missing', async () => {
        mocks.hasSessionEncryption.mockReturnValue(false);
        mocks.state.sessions['s-nokey'] = {
            id: 's-nokey',
            active: true,
            presence: 'online',
            metadata: { machineId: 'm1', path: '/project' },
        };
        mocks.state.machines['m1'] = { id: 'm1', active: true, metadata: {} };
        mocks.machineRPC.mockResolvedValue({ success: true, content: 'b2s=' });

        expect(await sessionReadFile('s-nokey', 'README.md')).toEqual({ success: true, content: 'b2s=' });
        expect(mocks.sessionRPC).not.toHaveBeenCalled();
        expect(mocks.machineRPC).toHaveBeenCalledWith('m1', 'readFile', { path: '/project/README.md' });
    });

    it('uses reconnectGraceMs: 0 on online sessions with daemon fallback and fails over on unavailable or timeout', async () => {
        mocks.state.sessions['s-stale'] = {
            id: 's-stale',
            active: true,
            presence: 'online',
            metadata: { machineId: 'm1', path: '/project' },
        };
        mocks.state.machines['m1'] = {
            id: 'm1',
            active: true,
            metadata: { machineWorkspaceFiles: 1 },
        };

        mocks.sessionRPC.mockRejectedValueOnce(new Error('RPC method not available'));
        mocks.machineRPC.mockResolvedValueOnce({ success: true, content: 'ZnJvbS1kYWVtb24=' });

        expect(await sessionWorkspaceReadFile('s-stale', 'doc.md')).toEqual({
            success: true,
            content: 'ZnJvbS1kYWVtb24=',
        });
        expect(mocks.sessionRPC).toHaveBeenCalledWith(
            's-stale',
            'workspaceReadFile',
            { path: 'doc.md' },
            { timeoutMs: 10_000, overallTimeoutMs: 10_000, reconnectGraceMs: 0 },
        );
        expect(mocks.machineRPC).toHaveBeenCalledWith(
            'm1',
            'machineWorkspaceReadFile',
            { workspaceRoot: '/project', path: 'doc.md' },
            { timeoutMs: 10_000, overallTimeoutMs: 10_000 },
        );

        // Read-only timeout also falls back to daemon (e.g. older server or hung session process)
        mocks.sessionRPC.mockRejectedValueOnce(Object.assign(new Error('RPC call timed out'), { name: 'TimeoutError' }));
        mocks.machineRPC.mockResolvedValueOnce({ success: true, entries: [{ name: 'doc.md', type: 'file' }] });
        expect(await sessionWorkspaceListDirectory('s-stale', '.')).toEqual({
            success: true,
            entries: [{ name: 'doc.md', type: 'file' }],
        });
        expect(mocks.machineRPC).toHaveBeenLastCalledWith(
            'm1',
            'machineWorkspaceListDirectory',
            { workspaceRoot: '/project', path: '.' },
        );
    });

    it('does not fall back when a live session returns an application-level error', async () => {
        mocks.state.sessions['s-live'] = {
            id: 's-live',
            active: true,
            presence: 'online',
            metadata: { machineId: 'm1', path: '/project' },
        };
        mocks.state.machines['m1'] = {
            id: 'm1',
            active: true,
            metadata: { machineWorkspaceFiles: 1 },
        };
        mocks.sessionRPC.mockResolvedValue({ success: false, error: 'Access denied: symlink outside workspace' });

        expect(await sessionWorkspaceReadFile('s-live', 'escape')).toEqual({
            success: false,
            error: 'Access denied: symlink outside workspace',
        });
        expect(mocks.machineRPC).not.toHaveBeenCalled();
    });

    it('routes workspace writes and ripgrep to daemon when offline with machineWorkspaceFiles: 1, but never retries writes on timeout', async () => {
        mocks.state.sessions['s-off'] = {
            id: 's-off',
            active: false,
            presence: 1700000000000,
            metadata: { machineId: 'm1', path: '/Volumes/SSD/repo' },
        };
        mocks.state.sessions['s-stale'] = {
            id: 's-stale',
            active: true,
            presence: 'online',
            metadata: { machineId: 'm1', path: '/Volumes/SSD/repo' },
        };
        mocks.state.machines['m1'] = {
            id: 'm1',
            active: true,
            metadata: { machineWorkspaceFiles: 1 },
        };
        mocks.machineRPC
            .mockResolvedValueOnce({ success: true, hash: VALID_HASH })
            .mockResolvedValueOnce({ success: true, exitCode: 0, stdout: 'README.md\n', stderr: '' });

        expect(await sessionWorkspaceWriteFile('s-off', 'README.md', 'aGk=', VALID_HASH)).toEqual({
            success: true,
            hash: VALID_HASH,
        });
        expect(await sessionRipgrep('s-off', ['--files'])).toEqual({
            success: true,
            exitCode: 0,
            stdout: 'README.md\n',
            stderr: '',
        });
        expect(mocks.machineRPC).toHaveBeenNthCalledWith(1, 'm1', 'machineWorkspaceWriteFile', {
            workspaceRoot: '/Volumes/SSD/repo',
            path: 'README.md',
            content: 'aGk=',
            expectedHash: VALID_HASH,
        });
        expect(mocks.machineRPC).toHaveBeenNthCalledWith(2, 'm1', 'machineRipgrep', {
            workspaceRoot: '/Volumes/SSD/repo',
            args: ['--files'],
        });

        // Write timeout on a seemingly online session must NOT replay on daemon
        mocks.sessionRPC.mockRejectedValueOnce(Object.assign(new Error('RPC call timed out'), { name: 'TimeoutError' }));
        await expect(sessionWorkspaceWriteFile('s-stale', 'README.md', 'aGk=', VALID_HASH)).rejects.toThrow('RPC call timed out');
        expect(mocks.machineRPC).toHaveBeenCalledTimes(2);

        // Legacy sessionWriteFile with expectedHash=null (new file) does not fall back to machineWorkspaceWriteFile
        mocks.sessionRPC.mockResolvedValueOnce({ success: false, error: 'RPC method not available' });
        await sessionWriteFile('s-off', 'new.md', 'aGk=', null);
        expect(mocks.sessionRPC).toHaveBeenLastCalledWith('s-off', 'writeFile', { path: 'new.md', content: 'aGk=', expectedHash: null }, { reconnectGraceMs: 0 });
        expect(mocks.machineRPC).toHaveBeenCalledTimes(2);
    });

    it('fails fast with reconnectGraceMs: 0 when session is offline and daemon lacks machineWorkspaceFiles or is offline', async () => {
        mocks.state.sessions['s-old-daemon'] = {
            id: 's-old-daemon',
            active: false,
            presence: 1700000000000,
            metadata: { machineId: 'm-old', path: '/project' },
        };
        mocks.state.machines['m-old'] = {
            id: 'm-old',
            active: true,
            metadata: {},
        };
        mocks.sessionRPC.mockRejectedValueOnce(new Error('RPC method not available'));

        await expect(sessionWorkspaceReadFile('s-old-daemon', 'doc.md')).rejects.toThrow('RPC method not available');
        expect(mocks.machineRPC).not.toHaveBeenCalled();
        expect(mocks.sessionRPC).toHaveBeenCalledWith(
            's-old-daemon',
            'workspaceReadFile',
            { path: 'doc.md' },
            { timeoutMs: 10_000, overallTimeoutMs: 10_000, reconnectGraceMs: 0 },
        );
    });

    it('falls back to daemon on RPC target disconnected for idempotent reads but never replays writes', async () => {
        mocks.state.sessions['s-drop'] = {
            id: 's-drop',
            active: true,
            presence: 'online',
            metadata: { machineId: 'm1', path: '/project' },
        };
        mocks.state.machines['m1'] = {
            id: 'm1',
            active: true,
            metadata: { machineWorkspaceFiles: 1 },
        };

        const rawBytes = Uint8Array.from([1, 2, 3]);
        mocks.sessionRPC.mockRejectedValueOnce(new Error('RPC target disconnected'));
        mocks.machineRPC.mockResolvedValueOnce({
            success: true,
            bytes: rawBytes,
            offset: 0,
            totalSize: 3,
            revision: 'rev-1',
        });

        const chunk = await sessionReadFileChunk('s-drop', { path: 'pnpm-lock.yaml', scopeRoot: '.', offset: 0, length: 256 * 1024 });
        expect(chunk).toMatchObject({ success: true, bytes: rawBytes, totalSize: 3 });
        expect(mocks.machineRPC).toHaveBeenCalledWith('m1', 'readFileChunk', {
            path: '/project/pnpm-lock.yaml',
            scopeRoot: '/project',
            offset: 0,
            length: 256 * 1024,
            binary: true,
        });

        mocks.sessionRPC.mockRejectedValueOnce(new Error('RPC target disconnected'));
        await expect(sessionWorkspaceWriteFile('s-drop', 'README.md', 'aGk=', VALID_HASH)).rejects.toThrow('RPC target disconnected');
        expect(mocks.machineRPC).toHaveBeenCalledTimes(1);
    });
});
