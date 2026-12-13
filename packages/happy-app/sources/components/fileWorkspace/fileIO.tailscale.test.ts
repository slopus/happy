import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockTryResolveDirectFileGrant = vi.fn();
const mockTryFetchDirectFileResult = vi.fn();
const mockSessionWorkspaceReadFile = vi.fn();
const mockSessionReadFile = vi.fn();
const mockSessionWorkspaceListDirectory = vi.fn();
const mockSessionListDirectory = vi.fn();
const mockSessionRPC = vi.fn();

vi.mock('@/sync/ops', () => ({
    sessionReadFile: (...args: unknown[]) => mockSessionReadFile(...args),
    sessionWorkspaceReadFile: (...args: unknown[]) => mockSessionWorkspaceReadFile(...args),
    sessionListDirectory: (...args: unknown[]) => mockSessionListDirectory(...args),
    sessionWorkspaceListDirectory: (...args: unknown[]) => mockSessionWorkspaceListDirectory(...args),
    sessionWorkspaceWriteFile: vi.fn(),
}));

vi.mock('@/sync/tailscaleDirect', () => ({
    tryResolveDirectFileGrant: (...args: unknown[]) => mockTryResolveDirectFileGrant(...args),
    tryFetchDirectFileResult: (...args: unknown[]) => mockTryFetchDirectFileResult(...args),
}));

vi.mock('@/sync/apiSocket', () => ({
    apiSocket: {
        sessionRPC: (...args: unknown[]) => mockSessionRPC(...args),
    },
}));

vi.mock('@/text', () => ({
    t: (key: string) => key,
}));

import { readWorkspaceText } from './fileIO';

describe('fileIO Tailscale direct streaming with automatic cloud relay fallback', () => {
    beforeEach(() => {
        mockTryResolveDirectFileGrant.mockReset();
        mockTryFetchDirectFileResult.mockReset().mockResolvedValue({ kind: 'fallback' });
        mockSessionWorkspaceReadFile.mockReset();
        mockSessionReadFile.mockReset();
        mockSessionWorkspaceListDirectory.mockReset();
        mockSessionListDirectory.mockReset();
        mockSessionRPC.mockReset();
    });

    it('streams large video directly over Tailscale without calling cloud relay RPCs', async () => {
        mockTryResolveDirectFileGrant.mockResolvedValue({
            success: true,
            url: 'https://jackymac-mini-1.tailfa00b4.ts.net:18443/v1/files/vid1?token=abc',
            downloadUrl: 'https://jackymac-mini-1.tailfa00b4.ts.net:18443/v1/files/vid1?token=abc&download=1',
            size: 120 * 1024 * 1024,
            mime: 'video/mp4',
            revision: 'rev-1',
            filename: 'demo.mp4',
            expiresAt: Date.now() + 60_000,
        });

        const result = await readWorkspaceText('s1', '/project/demo.mp4', false, {
            machineId: 'mac-mini',
            root: '/project',
        });

        expect(result.media).toMatchObject({
            streamUrl: 'https://jackymac-mini-1.tailfa00b4.ts.net:18443/v1/files/vid1?token=abc',
            downloadUrl: 'https://jackymac-mini-1.tailfa00b4.ts.net:18443/v1/files/vid1?token=abc&download=1',
            mime: 'video/mp4',
            size: 120 * 1024 * 1024,
            transport: 'tailscale-direct',
        });
        expect(mockSessionRPC).not.toHaveBeenCalled();
        expect(mockSessionWorkspaceReadFile).not.toHaveBeenCalled();
    });

    it('falls back seamlessly to chunked cloud relay when Tailscale is unavailable on web', async () => {
        mockTryResolveDirectFileGrant.mockResolvedValue(null);
        const rawBytes = Buffer.from('small-video-payload');
        mockSessionRPC.mockResolvedValue({
            success: true,
            content: rawBytes.toString('base64'),
            offset: 0,
            totalSize: rawBytes.length,
            revision: 'rev-2',
        });

        const result = await readWorkspaceText('s1', '/project/clip.mp4', false, {
            machineId: 'mac-mini',
            root: '/project',
        });

        expect(mockSessionRPC).toHaveBeenCalledTimes(1);
        expect(result.media?.transport).toBe('relay');
        expect(result.media?.mime).toBe('video/mp4');
        expect(Buffer.from(result.media?.bytes ?? [])).toEqual(rawBytes);
    });

    it('keeps image cloud relay fallback working when Tailscale is off', async () => {
        mockTryResolveDirectFileGrant.mockResolvedValue(null);
        const png = Uint8Array.from([137, 80, 78, 71]);
        mockSessionRPC.mockResolvedValue({
            success: true,
            bytes: png,
            offset: 0,
            totalSize: png.byteLength,
            revision: 'rev-img',
        });

        const result = await readWorkspaceText('s1', '/project/pic.png', false, {
            machineId: 'mac-mini',
            root: '/project',
        });

        expect(mockSessionRPC).toHaveBeenCalledTimes(1);
        expect(result.media?.transport).toBe('relay');
        expect(result.media?.mime).toBe('image/png');
        expect(Buffer.from(result.media?.bytes ?? [])).toEqual(Buffer.from(png));
    });

    it('reads text/code files directly over Tailscale without calling cloud relay RPCs', async () => {
        const textBytes = new TextEncoder().encode('# 你好 Tailscale\n');
        mockTryFetchDirectFileResult.mockResolvedValueOnce({
            kind: 'bytes',
            bytes: textBytes,
            revision: 'rev-md',
            size: textBytes.byteLength,
            mime: 'text/markdown',
        });

        const result = await readWorkspaceText('s1', '/project/README.md', false, {
            machineId: 'mac-mini',
            root: '/project',
        });

        expect(mockTryFetchDirectFileResult).toHaveBeenCalledWith(expect.objectContaining({
            machineId: 'mac-mini',
            sessionId: 's1',
            path: '/project/README.md',
            workingDirectory: '/project',
            scopeRoot: '/project',
            maxBytes: 2 * 1024 * 1024,
        }));
        expect(result.content).toBe('# 你好 Tailscale\n');
        expect(result.hash).toBe(Buffer.from(await crypto.subtle.digest('SHA-256', textBytes)).toString('hex'));
        expect(mockSessionWorkspaceReadFile).not.toHaveBeenCalled();
        expect(mockSessionReadFile).not.toHaveBeenCalled();
    });

    it('rejects oversized or binary files from Tailscale direct without falling back to relay', async () => {
        mockTryFetchDirectFileResult.mockResolvedValueOnce({ kind: 'too-large', size: 3 * 1024 * 1024 });
        await expect(readWorkspaceText('s1', '/project/huge.log', false, {
            machineId: 'mac-mini',
            root: '/project',
        })).rejects.toThrow('fileWorkspace.tooLarge');
        expect(mockSessionWorkspaceReadFile).not.toHaveBeenCalled();

        mockTryFetchDirectFileResult.mockResolvedValueOnce({
            kind: 'bytes',
            bytes: Uint8Array.from([65, 0, 66]),
            revision: 'rev-bin',
            size: 3,
            mime: 'application/octet-stream',
        });
        await expect(readWorkspaceText('s1', '/project/data.bin', false, {
            machineId: 'mac-mini',
            root: '/project',
        })).rejects.toThrow('fileWorkspace.binary');
        expect(mockSessionWorkspaceReadFile).not.toHaveBeenCalled();
    });

    it('routes not-file Tailscale responses straight to the scoped directory listing RPC', async () => {
        const entries = [{ name: 'index.ts', type: 'file' }];
        mockTryFetchDirectFileResult.mockResolvedValueOnce({ kind: 'not-file' });
        mockSessionWorkspaceListDirectory.mockResolvedValueOnce({ success: true, entries });

        expect(await readWorkspaceText('s1', '/project/src', false, {
            machineId: 'mac-mini',
            root: '/project',
        })).toEqual({ content: '', hash: '', directory: entries });
        expect(mockSessionWorkspaceListDirectory).toHaveBeenCalledWith('s1', '/project/src');
        expect(mockSessionWorkspaceReadFile).not.toHaveBeenCalled();
    });

    it('falls back seamlessly to binary chunked cloud relay for text files when Tailscale direct is unavailable', async () => {
        mockTryFetchDirectFileResult.mockResolvedValueOnce({ kind: 'fallback' });
        const relayBytes = new TextEncoder().encode('relay fallback');
        mockSessionRPC.mockResolvedValueOnce({
            success: true,
            bytes: relayBytes,
            offset: 0,
            totalSize: relayBytes.byteLength,
            revision: 'rev-txt',
        });

        const result = await readWorkspaceText('s1', '/project/notes.md', false, {
            machineId: 'mac-mini',
            root: '/project',
        });
        expect(result.content).toBe('relay fallback');
        expect(mockSessionRPC).toHaveBeenCalledTimes(1);
    });
});
