import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = {
    machines: {} as Record<string, any>,
};

const mockIssueGrant = vi.fn();

vi.mock('./storage', () => ({
    storage: {
        getState: () => mockState,
    },
}));

vi.mock('./ops', () => ({
    machineTailscaleIssueFileGrant: (...args: unknown[]) => mockIssueGrant(...args),
}));

import {
    getMachineTailscaleReachability,
    markMachineTailscaleFallback,
    probeMachineTailscaleDirect,
    resetTailscaleReachabilityCache,
    setTailscaleDevicePreference,
    tryResolveDirectFileGrant,
} from './tailscaleDirect';

describe('tailscaleDirect client engine', () => {
    beforeEach(() => {
        resetTailscaleReachabilityCache();
        setTailscaleDevicePreference(true);
        mockIssueGrant.mockReset();
        mockState.machines = {
            'mac-mini': {
                id: 'mac-mini',
                daemonState: {
                    tailscaleDirect: {
                        version: 1,
                        enabled: true,
                        status: 'ready',
                        dnsName: 'jackymac-mini-1.tailfa00b4.ts.net',
                        gatewayOrigin: 'https://jackymac-mini-1.tailfa00b4.ts.net:18443',
                        gatewayPort: 18443,
                        localPreviews: [],
                        updatedAt: 1700000000000,
                    },
                },
            },
        };
    });

    it('probes health, verifies machineId, caches success, and resolves direct file grant', async () => {
        const fetchMock = vi.fn(async () => new Response(
            JSON.stringify({ ok: true, version: 1, machineId: 'mac-mini' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
        ));
        mockIssueGrant.mockResolvedValue({
            success: true,
            url: 'https://jackymac-mini-1.tailfa00b4.ts.net:18443/v1/files/g1?token=t1',
            downloadUrl: 'https://jackymac-mini-1.tailfa00b4.ts.net:18443/v1/files/g1?token=t1&download=1',
            size: 50_000_000,
            mime: 'video/mp4',
            revision: '1:2:50000000:1:1',
            filename: 'demo.mp4',
            expiresAt: Date.now() + 60_000,
        });

        const first = await tryResolveDirectFileGrant({
            machineId: 'mac-mini',
            sessionId: 'sess-1',
            path: '/demo.mp4',
            isWeb: true,
            fetchImpl: fetchMock as unknown as typeof fetch,
        });
        expect(first?.url).toContain('/v1/files/g1');
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(getMachineTailscaleReachability('mac-mini').state).toBe('direct');

        // Second request uses cached direct status without re-probing health
        const second = await tryResolveDirectFileGrant({
            machineId: 'mac-mini',
            sessionId: 'sess-1',
            path: '/demo.mp4',
            isWeb: true,
            fetchImpl: fetchMock as unknown as typeof fetch,
        });
        expect(second?.url).toContain('/v1/files/g1');
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('falls back cleanly with cooldown when gateway is unreachable or machineId mismatches', async () => {
        const fetchMock = vi.fn(async () => new Response(
            JSON.stringify({ ok: true, version: 1, machineId: 'other-machine' }),
            { status: 200 },
        ));
        let nowMs = 1_700_000_000_000;
        const result = await probeMachineTailscaleDirect(
            'mac-mini',
            'https://jackymac-mini-1.tailfa00b4.ts.net:18443',
            { fetchImpl: fetchMock as unknown as typeof fetch, now: () => nowMs },
        );
        expect(result.state).toBe('fallback');
        expect(fetchMock).toHaveBeenCalledTimes(1);

        // Cooldown prevents repeated probe stalls during fallback window
        nowMs += 5_000;
        const cached = await probeMachineTailscaleDirect(
            'mac-mini',
            'https://jackymac-mini-1.tailfa00b4.ts.net:18443',
            { fetchImpl: fetchMock as unknown as typeof fetch, now: () => nowMs },
        );
        expect(cached.state).toBe('fallback');
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('keeps the current gateway in cooldown after a media element reports a stream failure', async () => {
        const gatewayOrigin = mockState.machines['mac-mini'].daemonState.tailscaleDirect.gatewayOrigin;
        const fetchMock = vi.fn(async () => new Response(
            JSON.stringify({ ok: true, version: 1, machineId: 'mac-mini' }),
            { status: 200 },
        ));
        await probeMachineTailscaleDirect('mac-mini', gatewayOrigin, { fetchImpl: fetchMock as unknown as typeof fetch });

        // Media onError handlers only know the machine; the resolver knows its endpoint.
        markMachineTailscaleFallback('mac-mini', undefined, 'Media stream interrupted');
        expect(getMachineTailscaleReachability('mac-mini')).toMatchObject({ state: 'fallback', gatewayOrigin });
        expect(await tryResolveDirectFileGrant({
            machineId: 'mac-mini', path: '/demo.mp4', isWeb: true,
            fetchImpl: fetchMock as unknown as typeof fetch,
        })).toBeNull();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(mockIssueGrant).not.toHaveBeenCalled();
    });

    it('allows a newly advertised gateway to connect while an old gateway is cooling down', async () => {
        const gatewayOrigin = mockState.machines['mac-mini'].daemonState.tailscaleDirect.gatewayOrigin;
        markMachineTailscaleFallback('mac-mini', gatewayOrigin, 'Old stream interrupted');
        const newOrigin = 'https://jackymac-mini-1.tailfa00b4.ts.net:18444';
        mockState.machines['mac-mini'].daemonState.tailscaleDirect.gatewayOrigin = newOrigin;
        const fetchMock = vi.fn(async () => new Response(
            JSON.stringify({ ok: true, version: 1, machineId: 'mac-mini' }),
            { status: 200 },
        ));
        mockIssueGrant.mockResolvedValue({ success: true, url: newOrigin + '/v1/files/new-grant' });
        expect(await tryResolveDirectFileGrant({
            machineId: 'mac-mini', path: '/demo.mp4', isWeb: true,
            fetchImpl: fetchMock as unknown as typeof fetch,
        })).toMatchObject({ url: newOrigin + '/v1/files/new-grant' });
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(mockIssueGrant).toHaveBeenCalledTimes(1);
    });

    it('returns null without probing when browser device preference is disabled or machine marked fallback', async () => {
        const fetchMock = vi.fn();
        setTailscaleDevicePreference(false);
        expect(await tryResolveDirectFileGrant({
            machineId: 'mac-mini',
            path: '/demo.mp4',
            isWeb: true,
            fetchImpl: fetchMock as unknown as typeof fetch,
        })).toBeNull();
        expect(fetchMock).not.toHaveBeenCalled();

        setTailscaleDevicePreference(true);
        markMachineTailscaleFallback('mac-mini', 'https://jackymac-mini-1.tailfa00b4.ts.net:18443', 'stream failed');
        expect(await tryResolveDirectFileGrant({
            machineId: 'mac-mini',
            path: '/demo.mp4',
            isWeb: true,
            fetchImpl: fetchMock as unknown as typeof fetch,
        })).toBeNull();
        expect(fetchMock).not.toHaveBeenCalled();
    });
});
