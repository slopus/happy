import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockTryResolveDirectFileGrant = vi.fn();
const mockSessionWorkspaceReadFile = vi.fn();
const mockSessionReadFile = vi.fn();
const mockSessionRPC = vi.fn();

vi.mock('@/sync/ops', () => ({
    sessionReadFile: (...args: unknown[]) => mockSessionReadFile(...args),
    sessionWorkspaceReadFile: (...args: unknown[]) => mockSessionWorkspaceReadFile(...args),
    sessionListDirectory: vi.fn(),
    sessionWorkspaceListDirectory: vi.fn(),
    sessionWorkspaceWriteFile: vi.fn(),
}));

vi.mock('@/sync/tailscaleDirect', () => ({
    tryResolveDirectFileGrant: (...args: unknown[]) => mockTryResolveDirectFileGrant(...args),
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
        mockSessionWorkspaceReadFile.mockReset();
        mockSessionReadFile.mockReset();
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
        const png = Buffer.from([137, 80, 78, 71]);
        mockSessionWorkspaceReadFile.mockResolvedValue({
            success: true,
            content: png.toString('base64'),
        });

        const result = await readWorkspaceText('s1', '/project/pic.png', false, {
            machineId: 'mac-mini',
            root: '/project',
        });

        expect(mockSessionWorkspaceReadFile).toHaveBeenCalledWith('s1', '/project/pic.png');
        expect(result.media?.transport).toBe('relay');
        expect(result.media?.mime).toBe('image/png');
        expect(Buffer.from(result.media?.bytes ?? [])).toEqual(png);
    });
});
