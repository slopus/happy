export type GalleryUrlValidationResult =
    | {
        ok: true;
        url: string;
        origin: string;
        healthBaseUrl: string;
        displayHost: string;
        safeDisplayUrl: string;
        hasAccessKeyPath: boolean;
        isTailscaleHost: boolean;
    }
    | {
        ok: false;
        reason: 'empty' | 'invalid' | 'insecure';
    };

export type GalleryHealthProbeResult =
    | {
        ok: true;
        assetCount?: number;
        styleCount?: number;
        packCount?: number;
        title?: string;
        rttMs?: number;
    }
    | {
        ok: false;
        reason: 'unreachable' | 'http-error' | 'auth-required';
        statusCode?: number;
    };

export interface GalleryTailscalePeerInfo {
    hostName: string;
    os: string;
    online: boolean;
    active: boolean;
    connection: 'direct' | 'relay' | 'idle' | 'offline';
    relay: string | null;
}

export interface GalleryNetworkStatus {
    via: 'cloudflare' | 'tailscale' | 'local' | 'public';
    cfColo: string | null;
    cloudflare: {
        active: boolean;
        colo: string | null;
        clientLoginRequired: boolean;
        authMode: 'token-cookie' | 'none';
    };
    tailscale: {
        available: boolean;
        backendState: string;
        selfOnline: boolean;
        selfRelay: string | null;
        accountLabel: string | null;
        peers: GalleryTailscalePeerInfo[];
    };
    cache: {
        assetCount: number;
        thumbFiles: number;
        thumbBytes: number;
        webpCount: number;
        webpBytes: number;
        webpAvailable: boolean;
    };
    rttMs: number;
}

const ACCESS_KEY_PATH_RE = /^\/k\/[^/]+(?:\/.*)?$/i;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
export const DEFAULT_HEALTH_TIMEOUT_MS = 12_000;
const IPV4_RE = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
const BRACKETED_IPV6_RE = /^\[[0-9a-fA-F:]+\]$/;
const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

function isLoopbackHost(hostname: string): boolean {
    return LOOPBACK_HOSTS.has(hostname.trim().toLowerCase());
}

export function isTailscaleHostname(hostname: string): boolean {
    const lower = hostname.trim().toLowerCase().replace(/\.$/, '');
    if (!lower.endsWith('.ts.net') || lower.length <= '.ts.net'.length) {
        return false;
    }
    const prefix = lower.slice(0, -'.ts.net'.length);
    const labels = prefix.split('.');
    return labels.length > 0 && labels.every((label) => DOMAIN_LABEL_RE.test(label));
}

function isValidGalleryHostname(hostname: string): boolean {
    const lower = hostname.trim().toLowerCase();
    if (!lower) return false;
    if (isLoopbackHost(lower)) return true;
    if (IPV4_RE.test(lower)) return true;
    if (BRACKETED_IPV6_RE.test(lower)) return true;
    if (!lower.includes('.')) return false;
    const labels = lower.split('.');
    if (labels.some((label) => !DOMAIN_LABEL_RE.test(label))) return false;
    // Reject purely numeric final labels (prevents octal/integer IP shorthand tricks).
    const tld = labels[labels.length - 1];
    if (/^\d+$/.test(tld)) return false;
    return true;
}

function extractRawAuthorityHost(input: string): string {
    const afterScheme = input.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, '');
    const authority = afterScheme.split(/[/?#]/, 1)[0] ?? '';
    const withoutUser = authority.includes('@') ? authority.slice(authority.lastIndexOf('@') + 1) : authority;
    if (withoutUser.startsWith('[')) {
        const end = withoutUser.indexOf(']');
        return end === -1 ? withoutUser : withoutUser.slice(0, end + 1);
    }
    return withoutUser.split(':', 1)[0] ?? '';
}

function withImplicitScheme(raw: string): string {
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw)) {
        return raw;
    }
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) {
        // Distinguish explicit non-HTTP schemes (e.g. javascript:, data:) from host:port.
        if (!/^(?:localhost|127\.0\.0\.1|\[::1\]|[a-z0-9-]+(?:\.[a-z0-9-]+)+):\d{1,5}(?:[/?#].*)?$/i.test(raw)) {
            return raw;
        }
    }
    if (/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?(?:[/?#].*)?$/i.test(raw)) {
        return `http://${raw}`;
    }
    return `https://${raw}`;
}

export function validateGalleryUrl(raw: string | null | undefined): GalleryUrlValidationResult {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed) {
        return { ok: false, reason: 'empty' };
    }
    if (/\s/.test(trimmed) || trimmed.startsWith('//')) {
        return { ok: false, reason: 'invalid' };
    }

    const withScheme = withImplicitScheme(trimmed);
    const rawHost = extractRawAuthorityHost(withScheme);
    if (!rawHost || /^(?:\d+|0x[0-9a-f]+)$/i.test(rawHost)) {
        return { ok: false, reason: 'invalid' };
    }

    let parsed: URL;
    try {
        parsed = new URL(withScheme);
    } catch {
        return { ok: false, reason: 'invalid' };
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return { ok: false, reason: 'invalid' };
    }
    if (!parsed.hostname || parsed.username || parsed.password) {
        return { ok: false, reason: 'invalid' };
    }
    if (!isValidGalleryHostname(parsed.hostname)) {
        return { ok: false, reason: 'invalid' };
    }
    if (parsed.protocol === 'http:' && !isLoopbackHost(parsed.hostname)) {
        return { ok: false, reason: 'insecure' };
    }

    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    const healthBaseUrl = `${parsed.origin}${cleanPath}`;
    const normalizedUrl = `${healthBaseUrl}${parsed.search}`;
    const hasAccessKeyPath = ACCESS_KEY_PATH_RE.test(cleanPath);
    const safeDisplayUrl = hasAccessKeyPath
        ? parsed.host
        : (cleanPath ? `${parsed.host}${cleanPath}` : parsed.host);

    return {
        ok: true,
        url: normalizedUrl,
        origin: parsed.origin,
        healthBaseUrl,
        displayHost: parsed.host,
        safeDisplayUrl,
        hasAccessKeyPath,
        isTailscaleHost: isTailscaleHostname(parsed.hostname),
    };
}

export async function probeGalleryHealth(
    healthBaseUrl: string,
    options: {
        signal?: AbortSignal;
        timeoutMs?: number;
        fetchImpl?: typeof fetch;
        isWeb?: boolean;
    } = {},
): Promise<GalleryHealthProbeResult> {
    const fetchFn = options.fetchImpl ?? globalThis.fetch;
    if (typeof fetchFn !== 'function') {
        return { ok: false, reason: 'unreachable' };
    }

    const timeoutMs = options.timeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const callerSignal = options.signal;

    const onCallerAbort = () => controller?.abort();
    if (callerSignal) {
        if (callerSignal.aborted) {
            return { ok: false, reason: 'unreachable' };
        }
        callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }

    const timer = controller
        ? setTimeout(() => controller.abort(), timeoutMs)
        : null;
    const startedAt = Date.now();

    try {
        const init: RequestInit = {
            method: 'GET',
            credentials: 'omit',
            ...(controller ? { signal: controller.signal } : {}),
        };
        if (options.isWeb) {
            init.mode = 'cors';
            init.cache = 'no-store';
        }
        const base = healthBaseUrl.replace(/\/+$/, '');
        const response = await fetchFn(`${base}/health`, init);
        if (response.status === 401 || response.status === 403) {
            return { ok: false, reason: 'auth-required', statusCode: response.status };
        }
        if (!response.ok) {
            return { ok: false, reason: 'http-error', statusCode: response.status };
        }
        const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
        if (!payload || payload.status !== 'ok') {
            return { ok: false, reason: 'http-error', statusCode: response.status };
        }
        const rttMs = Math.max(1, Date.now() - startedAt);
        return {
            ok: true,
            assetCount: typeof payload.assetCount === 'number' && Number.isFinite(payload.assetCount)
                ? payload.assetCount
                : undefined,
            styleCount: typeof payload.styleCount === 'number' && Number.isFinite(payload.styleCount)
                ? payload.styleCount
                : undefined,
            packCount: typeof payload.packCount === 'number' && Number.isFinite(payload.packCount)
                ? payload.packCount
                : undefined,
            title: typeof payload.title === 'string' && payload.title.trim()
                ? payload.title.trim()
                : undefined,
            rttMs,
        };
    } catch {
        return { ok: false, reason: 'unreachable' };
    } finally {
        if (timer !== null) clearTimeout(timer);
        if (callerSignal) callerSignal.removeEventListener('abort', onCallerAbort);
    }
}

export async function probeGalleryNetworkStatus(
    target: { origin: string; healthBaseUrl: string; hasAccessKeyPath: boolean },
    options: {
        signal?: AbortSignal;
        timeoutMs?: number;
        fetchImpl?: typeof fetch;
        isWeb?: boolean;
    } = {},
): Promise<GalleryNetworkStatus | null> {
    const fetchFn = options.fetchImpl ?? globalThis.fetch;
    if (typeof fetchFn !== 'function') return null;

    const timeoutMs = options.timeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const callerSignal = options.signal;
    const onCallerAbort = () => controller?.abort();
    if (callerSignal) {
        if (callerSignal.aborted) return null;
        callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    const startedAt = Date.now();

    try {
        const init: RequestInit = {
            method: 'GET',
            credentials: 'omit',
            ...(controller ? { signal: controller.signal } : {}),
        };
        if (options.isWeb) {
            init.mode = 'cors';
            init.cache = 'no-store';
        }
        const endpoint = target.hasAccessKeyPath
            ? `${target.healthBaseUrl.replace(/\/+$/, '')}/network-status`
            : `${target.healthBaseUrl.replace(/\/+$/, '')}/api/network-status`;
        const response = await fetchFn(endpoint, init);
        if (!response.ok) return null;
        const raw = await response.json().catch(() => null) as Record<string, any> | null;
        if (!raw || raw.ok !== true) return null;

        const rttMs = Math.max(1, Date.now() - startedAt);
        const via = raw.via === 'cloudflare' || raw.via === 'tailscale' || raw.via === 'local'
            ? raw.via
            : 'public';
        const rawPeers = Array.isArray(raw.tailscale?.peers) ? raw.tailscale.peers : [];
        const peers: GalleryTailscalePeerInfo[] = rawPeers
            .filter((p: any) => p && typeof p.hostName === 'string')
            .slice(0, 12)
            .map((p: any) => ({
                hostName: p.hostName,
                os: typeof p.os === 'string' ? p.os : '',
                online: Boolean(p.online),
                active: Boolean(p.active),
                connection: p.connection === 'direct' || p.connection === 'relay' || p.connection === 'idle'
                    ? p.connection
                    : 'offline',
                relay: typeof p.relay === 'string' && p.relay ? p.relay : null,
            }));

        return {
            via,
            cfColo: typeof raw.cfColo === 'string' && raw.cfColo ? raw.cfColo : null,
            cloudflare: {
                active: Boolean(raw.cloudflare?.active),
                colo: typeof raw.cloudflare?.colo === 'string' && raw.cloudflare.colo ? raw.cloudflare.colo : null,
                clientLoginRequired: Boolean(raw.cloudflare?.clientLoginRequired),
                authMode: raw.cloudflare?.authMode === 'token-cookie' ? 'token-cookie' : 'none',
            },
            tailscale: {
                available: Boolean(raw.tailscale?.available),
                backendState: typeof raw.tailscale?.backendState === 'string' ? raw.tailscale.backendState : 'Unknown',
                selfOnline: Boolean(raw.tailscale?.selfOnline),
                selfRelay: typeof raw.tailscale?.selfRelay === 'string' && raw.tailscale.selfRelay
                    ? raw.tailscale.selfRelay
                    : null,
                accountLabel: typeof raw.tailscale?.accountLabel === 'string' && raw.tailscale.accountLabel
                    ? raw.tailscale.accountLabel
                    : null,
                peers,
            },
            cache: {
                assetCount: typeof raw.cache?.assetCount === 'number' ? raw.cache.assetCount : 0,
                thumbFiles: typeof raw.cache?.thumbFiles === 'number' ? raw.cache.thumbFiles : 0,
                thumbBytes: typeof raw.cache?.thumbBytes === 'number' ? raw.cache.thumbBytes : 0,
                webpCount: typeof raw.cache?.webpCount === 'number' ? raw.cache.webpCount : 0,
                webpBytes: typeof raw.cache?.webpBytes === 'number' ? raw.cache.webpBytes : 0,
                webpAvailable: Boolean(raw.cache?.webpAvailable),
            },
            rttMs,
        };
    } catch {
        return null;
    } finally {
        if (timer !== null) clearTimeout(timer);
        if (callerSignal) callerSignal.removeEventListener('abort', onCallerAbort);
    }
}
