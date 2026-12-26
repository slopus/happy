export type GalleryUrlValidationResult =
    | {
        ok: true;
        url: string;
        origin: string;
        healthBaseUrl: string;
        displayHost: string;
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
    }
    | {
        ok: false;
        reason: 'unreachable' | 'http-error';
    };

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

    return {
        ok: true,
        url: normalizedUrl,
        origin: parsed.origin,
        healthBaseUrl,
        displayHost: parsed.host,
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
        if (!response.ok) {
            return { ok: false, reason: 'http-error' };
        }
        const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
        if (!payload || payload.status !== 'ok') {
            return { ok: false, reason: 'http-error' };
        }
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
        };
    } catch {
        return { ok: false, reason: 'unreachable' };
    } finally {
        if (timer !== null) clearTimeout(timer);
        if (callerSignal) callerSignal.removeEventListener('abort', onCallerAbort);
    }
}
