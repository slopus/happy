import { describe, expect, it, vi } from 'vitest';
import {
    DEFAULT_HEALTH_TIMEOUT_MS,
    isTailscaleHostname,
    probeGalleryHealth,
    probeGalleryNetworkStatus,
    validateGalleryUrl,
} from './galleryUrl';

describe('isTailscaleHostname', () => {
    it('matches valid *.ts.net hostnames case-insensitively and rejects spoofed or bare forms', () => {
        expect(isTailscaleHostname('sample-host.tail1234.ts.net')).toBe(true);
        expect(isTailscaleHostname('SAMPLE-HOST.TAIL1234.TS.NET.')).toBe(true);
        expect(isTailscaleHostname('node.ts.net')).toBe(true);

        expect(isTailscaleHostname('ts.net')).toBe(false);
        expect(isTailscaleHostname('.ts.net')).toBe(false);
        expect(isTailscaleHostname('evilts.net')).toBe(false);
        expect(isTailscaleHostname('sample..ts.net')).toBe(false);
        expect(isTailscaleHostname('sample.ts.net.evil.com')).toBe(false);
        expect(isTailscaleHostname('127.0.0.1')).toBe(false);
        expect(isTailscaleHostname('')).toBe(false);
    });
});

describe('validateGalleryUrl', () => {
    it('accepts Tailscale HTTPS URLs, subpath proxies, access-key URLs, and normalizes trailing slash', () => {
        expect(validateGalleryUrl('https://sample-host.tail1234.ts.net:8453/')).toEqual({
            ok: true,
            url: 'https://sample-host.tail1234.ts.net:8453',
            origin: 'https://sample-host.tail1234.ts.net:8453',
            healthBaseUrl: 'https://sample-host.tail1234.ts.net:8453',
            displayHost: 'sample-host.tail1234.ts.net:8453',
            safeDisplayUrl: 'sample-host.tail1234.ts.net:8453',
            hasAccessKeyPath: false,
            isTailscaleHost: true,
        });
        expect(validateGalleryUrl('https://sample-host.tail1234.ts.net/gallery/')).toEqual({
            ok: true,
            url: 'https://sample-host.tail1234.ts.net/gallery',
            origin: 'https://sample-host.tail1234.ts.net',
            healthBaseUrl: 'https://sample-host.tail1234.ts.net/gallery',
            displayHost: 'sample-host.tail1234.ts.net',
            safeDisplayUrl: 'sample-host.tail1234.ts.net/gallery',
            hasAccessKeyPath: false,
            isTailscaleHost: true,
        });
        expect(validateGalleryUrl('https://gallery.example.com/k/secret-token-12345/')).toEqual({
            ok: true,
            url: 'https://gallery.example.com/k/secret-token-12345',
            origin: 'https://gallery.example.com',
            healthBaseUrl: 'https://gallery.example.com/k/secret-token-12345',
            displayHost: 'gallery.example.com',
            safeDisplayUrl: 'gallery.example.com',
            hasAccessKeyPath: true,
            isTailscaleHost: false,
        });
        expect(validateGalleryUrl('https://gallery.example.com:8453/')).toEqual({
            ok: true,
            url: 'https://gallery.example.com:8453',
            origin: 'https://gallery.example.com:8453',
            healthBaseUrl: 'https://gallery.example.com:8453',
            displayHost: 'gallery.example.com:8453',
            safeDisplayUrl: 'gallery.example.com:8453',
            hasAccessKeyPath: false,
            isTailscaleHost: false,
        });
    });

    it('adds implicit https:// for remote host:port and http:// for loopback including query strings', () => {
        expect(validateGalleryUrl('sample-host.tail1234.ts.net:8453')).toEqual({
            ok: true,
            url: 'https://sample-host.tail1234.ts.net:8453',
            origin: 'https://sample-host.tail1234.ts.net:8453',
            healthBaseUrl: 'https://sample-host.tail1234.ts.net:8453',
            displayHost: 'sample-host.tail1234.ts.net:8453',
            safeDisplayUrl: 'sample-host.tail1234.ts.net:8453',
            hasAccessKeyPath: false,
            isTailscaleHost: true,
        });
        expect(validateGalleryUrl('127.0.0.1:43127?tab=1')).toEqual({
            ok: true,
            url: 'http://127.0.0.1:43127?tab=1',
            origin: 'http://127.0.0.1:43127',
            healthBaseUrl: 'http://127.0.0.1:43127',
            displayHost: '127.0.0.1:43127',
            safeDisplayUrl: '127.0.0.1:43127',
            hasAccessKeyPath: false,
            isTailscaleHost: false,
        });
        expect(validateGalleryUrl('localhost:43127?view=packs')).toEqual({
            ok: true,
            url: 'http://localhost:43127?view=packs',
            origin: 'http://localhost:43127',
            healthBaseUrl: 'http://localhost:43127',
            displayHost: 'localhost:43127',
            safeDisplayUrl: 'localhost:43127',
            hasAccessKeyPath: false,
            isTailscaleHost: false,
        });
    });

    it('rejects empty, bare words, integer shorthands, protocol-relative, credentials, non-HTTP, and insecure remote HTTP URLs', () => {
        expect(validateGalleryUrl('')).toEqual({ ok: false, reason: 'empty' });
        expect(validateGalleryUrl('   ')).toEqual({ ok: false, reason: 'empty' });
        expect(validateGalleryUrl(null)).toEqual({ ok: false, reason: 'empty' });
        expect(validateGalleryUrl('8453')).toEqual({ ok: false, reason: 'invalid' });
        expect(validateGalleryUrl('https://8453')).toEqual({ ok: false, reason: 'invalid' });
        expect(validateGalleryUrl('hello')).toEqual({ ok: false, reason: 'invalid' });
        expect(validateGalleryUrl('.')).toEqual({ ok: false, reason: 'invalid' });
        expect(validateGalleryUrl('//evil.example/gallery')).toEqual({ ok: false, reason: 'invalid' });
        expect(validateGalleryUrl('http://sample-host.tail1234.ts.net:8453')).toEqual({ ok: false, reason: 'insecure' });
        expect(validateGalleryUrl('javascript:alert(1)')).toEqual({ ok: false, reason: 'invalid' });
        expect(validateGalleryUrl('data:text/html,hi')).toEqual({ ok: false, reason: 'invalid' });
        expect(validateGalleryUrl('https://user:pass@sample-host.tail1234.ts.net:8453')).toEqual({ ok: false, reason: 'invalid' });
        expect(validateGalleryUrl('https://bad host.example')).toEqual({ ok: false, reason: 'invalid' });
    });
});

describe('probeGalleryHealth', () => {
    it('probes health under configured subpath and parses gallery metadata on HTTP 200', async () => {
        const fetchMock = vi.fn(async () => ({
            ok: true,
            json: async () => ({
                status: 'ok',
                assetCount: 353,
                styleCount: 11,
                packCount: 3,
                title: 'Paws Gallery',
            }),
        })) as unknown as typeof fetch;

        const res = await probeGalleryHealth('https://sample-host.tail1234.ts.net/gallery', {
            fetchImpl: fetchMock,
            isWeb: true,
        });

        expect(fetchMock).toHaveBeenCalledWith(
            'https://sample-host.tail1234.ts.net/gallery/health',
            expect.objectContaining({
                method: 'GET',
                credentials: 'omit',
                mode: 'cors',
                cache: 'no-store',
            }),
        );
        expect(res).toEqual(expect.objectContaining({
            ok: true,
            assetCount: 353,
            styleCount: 11,
            packCount: 3,
            title: 'Paws Gallery',
        }));
        expect(res.ok && typeof res.rttMs === 'number' && res.rttMs >= 1).toBe(true);
    });

    it('returns auth-required on 401/403, http-error on non-200 or malformed body, and unreachable on network failure', async () => {
        const authFetch = vi.fn(async () => ({
            ok: false,
            status: 401,
            json: async () => ({ error: 'Unauthorized' }),
        })) as unknown as typeof fetch;
        expect(await probeGalleryHealth('https://gallery.example.com/k/bad', { fetchImpl: authFetch }))
            .toEqual({ ok: false, reason: 'auth-required', statusCode: 401 });

        const errFetch = vi.fn(async () => ({
            ok: false,
            status: 503,
            json: async () => ({ status: 'error' }),
        })) as unknown as typeof fetch;
        expect(await probeGalleryHealth('https://sample-host.tail1234.ts.net:8453', { fetchImpl: errFetch }))
            .toEqual({ ok: false, reason: 'http-error', statusCode: 503 });

        const badJsonFetch = vi.fn(async () => ({
            ok: true,
            status: 200,
            json: async () => ({ status: 'degraded' }),
        })) as unknown as typeof fetch;
        expect(await probeGalleryHealth('https://sample-host.tail1234.ts.net:8453', { fetchImpl: badJsonFetch }))
            .toEqual({ ok: false, reason: 'http-error', statusCode: 200 });

        const netErrFetch = vi.fn(async () => {
            throw new TypeError('Failed to fetch');
        }) as unknown as typeof fetch;
        expect(await probeGalleryHealth('https://sample-host.tail1234.ts.net:8453', { fetchImpl: netErrFetch }))
            .toEqual({ ok: false, reason: 'unreachable' });
    });

    it('short-circuits cleanly when caller signal is already aborted', async () => {
        const controller = new AbortController();
        controller.abort();
        const fetchMock = vi.fn() as unknown as typeof fetch;
        const res = await probeGalleryHealth('https://sample-host.tail1234.ts.net:8453', {
            signal: controller.signal,
            fetchImpl: fetchMock,
        });
        expect(res).toEqual({ ok: false, reason: 'unreachable' });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('probes /k/<token>/network-status for access-key URLs and parses Cloudflare & Tailscale diagnostics', async () => {
        const fetchMock = vi.fn(async () => ({
            ok: true,
            status: 200,
            json: async () => ({
                ok: true,
                via: 'cloudflare',
                cfColo: 'LAX',
                cloudflare: { active: true, colo: 'LAX', clientLoginRequired: false, authMode: 'token-cookie' },
                tailscale: {
                    available: true,
                    backendState: 'Running',
                    selfOnline: true,
                    selfRelay: 'hkg',
                    accountLabel: 'owner',
                    peers: [{ hostName: 'Laptop', os: 'macOS', online: true, active: true, connection: 'relay', relay: 'sfo' }],
                },
                cache: { assetCount: 353, thumbFiles: 353, thumbBytes: 10_000_000, webpCount: 353, webpBytes: 9_800_000, webpAvailable: true },
            }),
        })) as unknown as typeof fetch;

        const target = validateGalleryUrl('https://gallery.example.com/k/secret-token');
        expect(target.ok).toBe(true);
        if (!target.ok) return;

        const snap = await probeGalleryNetworkStatus(target, { fetchImpl: fetchMock, isWeb: true });
        expect(fetchMock).toHaveBeenCalledWith(
            'https://gallery.example.com/k/secret-token/network-status',
            expect.objectContaining({ method: 'GET', mode: 'cors', credentials: 'omit' }),
        );
        expect(snap?.via).toBe('cloudflare');
        expect(snap?.cfColo).toBe('LAX');
        expect(snap?.tailscale.accountLabel).toBe('owner');
        expect(snap?.tailscale.peers[0]).toEqual({
            hostName: 'Laptop',
            os: 'macOS',
            online: true,
            active: true,
            connection: 'relay',
            relay: 'sfo',
        });
        expect(snap?.cache.webpCount).toBe(353);

        // Non-/k/ subpath proxy preserves configured base path for /api/network-status
        const subpathTarget = validateGalleryUrl('https://sample-host.tail1234.ts.net/gallery');
        expect(subpathTarget.ok).toBe(true);
        if (!subpathTarget.ok) return;
        const subpathFetch = vi.fn(async () => ({
            ok: true,
            json: async () => ({ ok: true, via: 'tailscale', cloudflare: {}, tailscale: { available: false, peers: [] }, cache: {} }),
        })) as unknown as typeof fetch;
        await probeGalleryNetworkStatus(subpathTarget, { fetchImpl: subpathFetch, isWeb: true });
        expect(subpathFetch).toHaveBeenCalledWith(
            'https://sample-host.tail1234.ts.net/gallery/api/network-status',
            expect.objectContaining({ method: 'GET', mode: 'cors', credentials: 'omit' }),
        );
    });

    it('uses a 12s default timeout to accommodate Tailscale DERP relay handshakes and aborts once exceeded', async () => {
        expect(DEFAULT_HEALTH_TIMEOUT_MS).toBe(12_000);
        vi.useFakeTimers();
        try {
            let capturedSignal: AbortSignal | undefined;
            const stalledFetch = vi.fn((_url: string, init?: RequestInit) => {
                capturedSignal = init?.signal ?? undefined;
                return new Promise<Response>((_resolve, reject) => {
                    capturedSignal?.addEventListener('abort', () => reject(new Error('aborted')));
                });
            }) as unknown as typeof fetch;

            const probePromise = probeGalleryHealth('https://sample-host.tail1234.ts.net:8453', {
                fetchImpl: stalledFetch,
            });

            await vi.advanceTimersByTimeAsync(11_500);
            expect(capturedSignal?.aborted).toBe(false);

            await vi.advanceTimersByTimeAsync(600);
            expect(capturedSignal?.aborted).toBe(true);
            expect(await probePromise).toEqual({ ok: false, reason: 'unreachable' });
        } finally {
            vi.useRealTimers();
        }
    });
});
