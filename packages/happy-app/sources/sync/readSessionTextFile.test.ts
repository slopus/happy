import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    tryFetchDirectFileResult: vi.fn(),
    readWorkspaceBytes: vi.fn(),
}));

vi.mock('@/sync/tailscaleDirect', () => ({
    tryFetchDirectFileResult: (...args: unknown[]) => mocks.tryFetchDirectFileResult(...args),
}));

vi.mock('@/components/fileWorkspace/fileIO', () => ({
    readWorkspaceBytes: (...args: unknown[]) => mocks.readWorkspaceBytes(...args),
}));

vi.mock('@/text', () => ({
    t: (key: string) => key,
}));

import { readSessionTextFile, SESSION_TEXT_FILE_MAX_BYTES } from './readSessionTextFile';

describe('readSessionTextFile (mobile Tailscale Direct + zero-Base64 binary chunked fallback)', () => {
    beforeEach(() => {
        mocks.tryFetchDirectFileResult.mockReset();
        mocks.readWorkspaceBytes.mockReset();
    });

    it('reads text bytes directly via Tailscale Direct without touching cloud relay when reachable', async () => {
        const directBytes = new TextEncoder().encode('lockfileVersion: 9.0\n');
        mocks.tryFetchDirectFileResult.mockResolvedValueOnce({
            kind: 'bytes',
            bytes: directBytes,
            revision: 'rev-1',
            size: directBytes.byteLength,
            mime: 'text/yaml',
        });

        const result = await readSessionTextFile({
            sessionId: 'sess-1',
            path: '/repo/pnpm-lock.yaml',
            machineId: 'mac-mini',
            sessionRoot: '/repo',
            withinSessionRoot: true,
        });

        expect(result).toEqual({
            success: true,
            bytes: directBytes,
            transport: 'tailscale-direct',
        });
        expect(mocks.tryFetchDirectFileResult).toHaveBeenCalledWith(expect.objectContaining({
            machineId: 'mac-mini',
            sessionId: 'sess-1',
            path: '/repo/pnpm-lock.yaml',
            workingDirectory: '/repo',
            scopeRoot: '/repo',
            maxBytes: SESSION_TEXT_FILE_MAX_BYTES,
        }));
        expect(mocks.readWorkspaceBytes).not.toHaveBeenCalled();
    });

    it('falls back seamlessly to zero-Base64 binary chunked relay when Tailscale is absent or unreachable', async () => {
        const relayBytes = new TextEncoder().encode('# Hello from binary relay\n');
        mocks.tryFetchDirectFileResult.mockResolvedValueOnce({ kind: 'fallback' });
        mocks.readWorkspaceBytes.mockResolvedValueOnce(relayBytes);

        const controller = new AbortController();
        const result = await readSessionTextFile({
            sessionId: 'sess-1',
            path: '/repo/README.md',
            machineId: 'mac-mini',
            sessionRoot: '/repo',
            withinSessionRoot: true,
            signal: controller.signal,
        });

        expect(result).toEqual({
            success: true,
            bytes: relayBytes,
            transport: 'relay',
        });
        expect(mocks.readWorkspaceBytes).toHaveBeenCalledWith(
            'sess-1',
            '/repo/README.md',
            SESSION_TEXT_FILE_MAX_BYTES,
            false,
            { root: '/repo', signal: controller.signal },
        );
    });

    it('preserves external read-only scope (no scopeRoot) and rejects oversized files before relay transfer', async () => {
        mocks.tryFetchDirectFileResult.mockResolvedValueOnce({ kind: 'too-large', size: 10 * 1024 * 1024 });
        expect(await readSessionTextFile({
            sessionId: 'sess-1',
            path: '/external/huge.log',
            machineId: 'mac-mini',
            sessionRoot: '/repo',
            withinSessionRoot: false,
        })).toEqual({ success: false, error: 'fileWorkspace.tooLarge' });
        expect(mocks.tryFetchDirectFileResult).toHaveBeenCalledWith(expect.objectContaining({
            scopeRoot: undefined,
        }));
        expect(mocks.readWorkspaceBytes).not.toHaveBeenCalled();
    });

    it('goes straight to binary chunked relay when machineId is missing and surfaces relay errors cleanly', async () => {
        mocks.readWorkspaceBytes.mockRejectedValueOnce(new Error('fileWorkspace.readTimeout'));
        expect(await readSessionTextFile({
            sessionId: 'sess-1',
            path: '/repo/a.ts',
            sessionRoot: '/repo',
        })).toEqual({ success: false, error: 'fileWorkspace.readTimeout' });
        expect(mocks.tryFetchDirectFileResult).not.toHaveBeenCalled();
    });
});
