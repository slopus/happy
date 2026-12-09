import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { AddressInfo } from 'node:net';

export const DEFAULT_ALLOWED_ORIGINS: readonly string[] = [
    'https://47.115.228.20:8443',
    'https://121.43.32.242:8443',
    'https://app.paws.rodeo',
    'https://paws.rodeo',
];

export const DEFAULT_FILE_GRANT_TTL_MS = 10 * 60 * 1000;
export const MAX_ACTIVE_FILE_GRANTS = 512;

export interface FileGrantInput {
    resolvedPath: string;
    size: number;
    mime: string;
    revision: string;
    filename: string;
    ttlMs?: number;
}

export interface FileGrantRecord {
    id: string;
    token: string;
    resolvedPath: string;
    size: number;
    mime: string;
    revision: string;
    filename: string;
    expiresAt: number;
}

export interface TailscaleGatewayOptions {
    machineId: string;
    allowedOrigins?: readonly string[];
    getGatewayOrigin?: () => string | undefined;
    now?: () => number;
}

export function isOriginAllowed(
    origin: string | undefined,
    allowedOrigins: ReadonlySet<string>,
    gatewayOrigin?: string,
): boolean {
    if (!origin) return false;
    if (allowedOrigins.has(origin)) return true;
    if (gatewayOrigin && origin === gatewayOrigin) return true;
    try {
        const parsed = new URL(origin);
        if (parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
            return true;
        }
    } catch {
        return false;
    }
    return false;
}

export function parseSingleByteRange(
    header: string | undefined,
    size: number,
): { kind: 'none' } | { kind: 'range'; start: number; end: number } | { kind: 'invalid' } {
    if (!header) return { kind: 'none' };
    const trimmed = header.trim();
    if (!trimmed.startsWith('bytes=')) return { kind: 'invalid' };
    const spec = trimmed.slice('bytes='.length).trim();
    if (!spec || spec.includes(',')) return { kind: 'invalid' };
    const match = /^(\d*)-(\d*)$/.exec(spec);
    if (!match) return { kind: 'invalid' };
    const [, startRaw, endRaw] = match;
    if (!startRaw && !endRaw) return { kind: 'invalid' };
    if (size === 0) return { kind: 'invalid' };

    if (!startRaw) {
        const suffix = Number.parseInt(endRaw!, 10);
        if (!Number.isSafeInteger(suffix) || suffix <= 0) return { kind: 'invalid' };
        const start = Math.max(0, size - suffix);
        return { kind: 'range', start, end: size - 1 };
    }

    const start = Number.parseInt(startRaw, 10);
    if (!Number.isSafeInteger(start) || start < 0 || start >= size) return { kind: 'invalid' };
    if (!endRaw) {
        return { kind: 'range', start, end: size - 1 };
    }
    const parsedEnd = Number.parseInt(endRaw, 10);
    if (!Number.isSafeInteger(parsedEnd) || parsedEnd < start) return { kind: 'invalid' };
    return { kind: 'range', start, end: Math.min(parsedEnd, size - 1) };
}

function buildContentDisposition(filename: string): string {
    const safeAscii = filename.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120) || 'download';
    const encoded = encodeURIComponent(filename);
    return `attachment; filename="${safeAscii}"; filename*=UTF-8''${encoded}`;
}

function safeTokenEquals(a: string, b: string): boolean {
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    if (bufA.length !== bufB.length) return false;
    return timingSafeEqual(bufA, bufB);
}

export class TailscaleDirectGateway {
    private server: Server | null = null;
    private port: number | null = null;
    private readonly grants = new Map<string, FileGrantRecord>();
    private readonly allowedOrigins: Set<string>;
    private readonly machineId: string;
    private readonly getGatewayOrigin: () => string | undefined;
    private readonly now: () => number;

    constructor(options: TailscaleGatewayOptions) {
        this.machineId = options.machineId;
        this.getGatewayOrigin = options.getGatewayOrigin ?? (() => undefined);
        this.now = options.now ?? (() => Date.now());
        const envExtra = (process.env.PAWS_TAILSCALE_ALLOWED_ORIGINS ?? '')
            .split(',')
            .map((entry) => entry.trim())
            .filter(Boolean);
        this.allowedOrigins = new Set([
            ...DEFAULT_ALLOWED_ORIGINS,
            ...(options.allowedOrigins ?? []),
            ...envExtra,
        ]);
    }

    get localPort(): number | null {
        return this.port;
    }

    async start(): Promise<number> {
        if (this.server && this.port !== null) {
            return this.port;
        }
        const server = createServer((req, res) => {
            void this.handleRequest(req, res).catch(() => {
                if (!res.headersSent) {
                    res.statusCode = 500;
                    res.setHeader('Content-Type', 'application/json; charset=utf-8');
                    res.end(JSON.stringify({ ok: false, error: 'Internal gateway error' }));
                } else {
                    res.destroy();
                }
            });
        });

        await new Promise<void>((resolve, reject) => {
            server.once('error', reject);
            server.listen(0, '127.0.0.1', () => {
                server.off('error', reject);
                resolve();
            });
        });

        const address = server.address() as AddressInfo | null;
        if (!address || typeof address.port !== 'number') {
            server.close();
            throw new Error('Failed to bind local Tailscale gateway port');
        }
        this.server = server;
        this.port = address.port;
        return this.port;
    }

    async stop(): Promise<void> {
        this.grants.clear();
        const server = this.server;
        this.server = null;
        this.port = null;
        if (!server) return;
        await new Promise<void>((resolve) => {
            server.close(() => resolve());
        });
    }

    issueFileGrant(input: FileGrantInput): FileGrantRecord {
        this.pruneExpiredGrants();
        while (this.grants.size >= MAX_ACTIVE_FILE_GRANTS) {
            const oldestKey = this.grants.keys().next().value;
            if (!oldestKey) break;
            this.grants.delete(oldestKey);
        }
        const id = randomBytes(12).toString('base64url');
        const token = randomBytes(24).toString('base64url');
        const record: FileGrantRecord = {
            id,
            token,
            resolvedPath: input.resolvedPath,
            size: input.size,
            mime: input.mime,
            revision: input.revision,
            filename: input.filename,
            expiresAt: this.now() + (input.ttlMs ?? DEFAULT_FILE_GRANT_TTL_MS),
        };
        this.grants.set(id, record);
        return record;
    }

    private pruneExpiredGrants(): void {
        const current = this.now();
        for (const [id, grant] of this.grants.entries()) {
            if (grant.expiresAt <= current) {
                this.grants.delete(id);
            }
        }
    }

    private applySecurityAndCorsHeaders(req: IncomingMessage, res: ServerResponse): boolean {
        const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
        const allowed = isOriginAllowed(origin, this.allowedOrigins, this.getGatewayOrigin());

        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('Vary', 'Origin, Access-Control-Request-Private-Network');

        if (origin && allowed) {
            res.setHeader('Access-Control-Allow-Origin', origin);
            res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
            res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
            res.setHeader(
                'Access-Control-Expose-Headers',
                'Content-Length, Content-Range, Accept-Ranges, Content-Type, X-Paws-File-Revision',
            );
            if (req.headers['access-control-request-private-network'] === 'true') {
                res.setHeader('Access-Control-Allow-Private-Network', 'true');
            }
        }
        return !origin || allowed;
    }

    private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const originAllowed = this.applySecurityAndCorsHeaders(req, res);
        const method = (req.method ?? 'GET').toUpperCase();

        if (method === 'OPTIONS') {
            res.statusCode = originAllowed ? 204 : 403;
            res.end();
            return;
        }

        if (!originAllowed) {
            res.statusCode = 403;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: false, error: 'Origin not allowed' }));
            return;
        }

        if (method !== 'GET' && method !== 'HEAD') {
            res.statusCode = 405;
            res.setHeader('Allow', 'GET, HEAD, OPTIONS');
            res.end();
            return;
        }

        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        if (url.pathname === '/v1/health') {
            const payload = JSON.stringify({
                ok: true,
                version: 1,
                machineId: this.machineId,
                serverTime: this.now(),
            });
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Content-Length', String(Buffer.byteLength(payload)));
            res.end(method === 'HEAD' ? undefined : payload);
            return;
        }

        const fileMatch = /^\/v1\/files\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
        if (!fileMatch) {
            res.statusCode = 404;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: false, error: 'Not found' }));
            return;
        }

        const grantId = fileMatch[1]!;
        const token = url.searchParams.get('token') ?? '';
        const grant = this.grants.get(grantId);
        if (!grant || grant.expiresAt <= this.now() || !token || !safeTokenEquals(grant.token, token)) {
            if (grant && grant.expiresAt <= this.now()) {
                this.grants.delete(grantId);
            }
            res.statusCode = 403;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: false, error: 'Invalid or expired file grant' }));
            return;
        }

        let fileStat;
        try {
            fileStat = await stat(grant.resolvedPath);
        } catch {
            res.statusCode = 404;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: false, error: 'File no longer available' }));
            return;
        }

        if (!fileStat.isFile()) {
            res.statusCode = 404;
            res.end();
            return;
        }

        const currentRevision = `${fileStat.dev}:${fileStat.ino}:${fileStat.size}:${fileStat.mtimeMs}:${fileStat.ctimeMs}`;
        if (currentRevision !== grant.revision) {
            res.statusCode = 409;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: false, error: 'File changed since grant was issued' }));
            return;
        }

        const size = fileStat.size;
        const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
        const parsedRange = parseSingleByteRange(rangeHeader, size);
        if (parsedRange.kind === 'invalid') {
            res.statusCode = 416;
            res.setHeader('Content-Range', `bytes */${size}`);
            res.end();
            return;
        }

        res.setHeader('Content-Type', grant.mime);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('X-Paws-File-Revision', currentRevision);
        if (url.searchParams.get('download') === '1') {
            res.setHeader('Content-Disposition', buildContentDisposition(grant.filename));
        }

        if (parsedRange.kind === 'range') {
            const { start, end } = parsedRange;
            res.statusCode = 206;
            res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
            res.setHeader('Content-Length', String(end - start + 1));
            if (method === 'HEAD') {
                res.end();
                return;
            }
            const stream = createReadStream(grant.resolvedPath, { start, end });
            stream.on('error', () => {
                if (!res.headersSent) {
                    res.statusCode = 500;
                    res.end();
                } else {
                    res.destroy();
                }
            });
            stream.pipe(res);
            return;
        }

        res.statusCode = 200;
        res.setHeader('Content-Length', String(size));
        if (method === 'HEAD') {
            res.end();
            return;
        }
        const stream = createReadStream(grant.resolvedPath);
        stream.on('error', () => {
            if (!res.headersSent) {
                res.statusCode = 500;
                res.end();
            } else {
                res.destroy();
            }
        });
        stream.pipe(res);
    }
}
