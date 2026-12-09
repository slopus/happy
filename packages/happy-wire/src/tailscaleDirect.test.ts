import { describe, expect, it } from 'vitest';
import {
    parseTailscaleDirectDaemonSnapshot,
    TailscaleConfigureRequestSchema,
    TailscaleDirectDaemonSnapshotSchema,
    TailscaleIssueFileGrantResponseSchema,
    TailscaleLocalPreviewOpenRequestSchema,
} from './tailscaleDirect';

describe('tailscaleDirect wire schemas', () => {
    it('parses a ready daemon snapshot with local previews and peer hints', () => {
        const parsed = TailscaleDirectDaemonSnapshotSchema.parse({
            version: 1,
            enabled: true,
            status: 'ready',
            dnsName: 'jackymac-mini-1.tailfa00b4.ts.net',
            gatewayOrigin: 'https://jackymac-mini-1.tailfa00b4.ts.net:18443',
            gatewayPort: 18443,
            localPort: 49210,
            certReady: true,
            serveManagedByPaws: true,
            peerLinkHint: { directPeers: 2, relayPeers: 1, selfRelay: 'hkg' },
            localPreviews: [
                {
                    id: 'preview-3000',
                    targetPort: 3000,
                    servePort: 18450,
                    url: 'https://jackymac-mini-1.tailfa00b4.ts.net:18450',
                    label: 'Next.js Dev',
                    createdAt: 1700000000000,
                },
            ],
            updatedAt: 1700000000500,
        });

        expect(parsed.status).toBe('ready');
        expect(parsed.localPreviews).toHaveLength(1);
        expect(parseTailscaleDirectDaemonSnapshot(parsed)).toEqual(parsed);
    });

    it('rejects malformed snapshots safely via helper', () => {
        expect(parseTailscaleDirectDaemonSnapshot({ version: 2, enabled: true })).toBeNull();
        expect(parseTailscaleDirectDaemonSnapshot(null)).toBeNull();
    });

    it('validates configure, grant, and local preview payloads', () => {
        expect(TailscaleConfigureRequestSchema.parse({ enabled: true, preferredPort: 18443 }).preferredPort).toBe(18443);
        expect(() => TailscaleConfigureRequestSchema.parse({ enabled: true, preferredPort: 80 })).toThrow();

        const okGrant = TailscaleIssueFileGrantResponseSchema.parse({
            success: true,
            url: 'https://jackymac-mini-1.tailfa00b4.ts.net:18443/v1/files/abc?token=xyz',
            downloadUrl: 'https://jackymac-mini-1.tailfa00b4.ts.net:18443/v1/files/abc?token=xyz&download=1',
            size: 1024,
            mime: 'video/mp4',
            revision: '1:2:1024:1:1',
            filename: 'demo.mp4',
            expiresAt: 1700000300000,
        });
        expect(okGrant.success).toBe(true);

        const openReq = TailscaleLocalPreviewOpenRequestSchema.parse({
            targetPort: 5173,
            label: '  Vite App  ',
        });
        expect(openReq.label).toBe('Vite App');
    });
});
