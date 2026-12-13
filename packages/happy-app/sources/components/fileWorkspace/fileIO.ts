import { sessionReadFile, sessionListDirectory, sessionWorkspaceListDirectory, sessionWorkspaceReadFile, sessionWorkspaceWriteFile } from '@/sync/ops';
import { tryFetchDirectFileResult, tryResolveDirectFileGrant } from '@/sync/tailscaleDirect';
import type { FileWorkspaceIO } from './controller';
import { readChunkedBytes } from './readChunkedBytes';
import { t } from '@/text';

const TEXT_MAX_BYTES = 2 * 1024 * 1024;

const imageMime = new Map([
    ['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'],
    ['gif', 'image/gif'], ['webp', 'image/webp'], ['avif', 'image/avif'],
]);

const streamableMediaMime = new Map([
    ['mp4', 'video/mp4'], ['m4v', 'video/mp4'], ['webm', 'video/webm'], ['mov', 'video/quicktime'],
    ['mp3', 'audio/mpeg'], ['wav', 'audio/wav'], ['m4a', 'audio/mp4'], ['ogg', 'audio/ogg'],
    ['flac', 'audio/flac'], ['aac', 'audio/aac'], ['weba', 'audio/webm'],
    ['pdf', 'application/pdf'],
]);

export function resolveWorkspaceMediaMime(path: string): { mime: string; kind: 'image' | 'streamable' } | null {
    const ext = path.split('.').pop()?.toLowerCase() ?? '';
    const img = imageMime.get(ext);
    if (img) return { mime: img, kind: 'image' };
    const media = streamableMediaMime.get(ext);
    if (media) return { mime: media, kind: 'streamable' };
    return null;
}

function isTimeoutError(error: unknown): boolean {
    return error instanceof Error && (
        error.name === 'TimeoutError'
        || error.message === 'operation has timed out'
        || error.message === 'RPC call timed out'
    );
}

function isChunkMethodUnavailableError(error: unknown): boolean {
    return error instanceof Error && (
        error.message === 'Method not found'
        || error.message === 'RPC method not available'
    );
}

async function readWorkspaceBytesSingleShot(
    sessionId: string,
    path: string,
    limit: number,
    externalReadOnly: boolean,
): Promise<Uint8Array> {
    let response;
    try {
        response = await (externalReadOnly ? sessionReadFile : sessionWorkspaceReadFile)(sessionId, path);
    } catch (error) {
        if (isTimeoutError(error)) {
            throw new Error(t('fileWorkspace.readTimeout'));
        }
        throw error;
    }
    if (!response.success || typeof response.content !== 'string') {
        if (/^(ENOENT|ENOTDIR):/.test(response.error ?? '')) {
            throw new Error(t('fileWorkspace.fileNotFound', { path }));
        }
        throw new Error(response.error || t('fileWorkspace.readError'));
    }
    if (response.content.length > Math.ceil(limit / 3) * 4 + 4) throw new Error(t('fileWorkspace.tooLarge'));
    const binary = atob(response.content);
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    if (bytes.byteLength > limit) throw new Error(t('fileWorkspace.tooLarge'));
    return bytes;
}

export async function readWorkspaceBytes(
    sessionId: string,
    path: string,
    limit = 10 * 1024 * 1024,
    externalReadOnly = false,
    options?: { root?: string; signal?: AbortSignal },
): Promise<Uint8Array> {
    try {
        const { sessionReadFileChunk } = await import('@/sync/sessionFileRpc');
        return await readChunkedBytes(
            (offset, length, revision) => sessionReadFileChunk(sessionId, {
                path,
                ...(!externalReadOnly ? { scopeRoot: options?.root || '.' } : {}),
                offset,
                length,
                maxBytes: limit,
                binary: true,
                ...(revision ? { revision } : {}),
            }),
            { signal: options?.signal, maxBytes: limit },
        );
    } catch (error) {
        if (isChunkMethodUnavailableError(error)) {
            return readWorkspaceBytesSingleShot(sessionId, path, limit, externalReadOnly);
        }
        if (isTimeoutError(error)) {
            throw new Error(t('fileWorkspace.readTimeout'));
        }
        if (error instanceof Error) {
            if (/^(ENOENT|ENOTDIR):/.test(error.message)) {
                throw new Error(t('fileWorkspace.fileNotFound', { path }));
            }
            if (/File exceeds size limit|Invalid media range|tooLarge/i.test(error.message)) {
                throw new Error(t('fileWorkspace.tooLarge'));
            }
        }
        throw error;
    }
}

export async function readWorkspaceText(
    sessionId: string,
    path: string,
    externalReadOnly = false,
    options?: { machineId?: string; root?: string; signal?: AbortSignal },
): ReturnType<FileWorkspaceIO['read']> {
    const mediaInfo = resolveWorkspaceMediaMime(path);

    if (mediaInfo && options?.machineId) {
        const directGrant = await tryResolveDirectFileGrant({
            machineId: options.machineId,
            sessionId,
            path,
            workingDirectory: options.root,
            scopeRoot: externalReadOnly ? undefined : options.root,
            signal: options.signal,
        });
        if (directGrant) {
            return {
                content: '',
                hash: directGrant.revision,
                fileRevision: directGrant.revision,
                media: {
                    streamUrl: directGrant.url,
                    downloadUrl: directGrant.downloadUrl,
                    mime: mediaInfo.mime,
                    size: directGrant.size,
                    transport: 'tailscale-direct',
                },
            };
        }
    }

    if (mediaInfo?.kind === 'streamable') {
        const { sessionReadFileChunk } = await import('@/sync/sessionFileRpc');
        try {
            const bytes = await readChunkedBytes(
                (offset, length, revision) => sessionReadFileChunk(sessionId, {
                    path,
                    ...(!externalReadOnly && options?.root ? { scopeRoot: options.root } : {}),
                    offset,
                    length,
                    ...(revision ? { revision } : {}),
                }),
                options?.signal,
            );
            const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource))).map(x => x.toString(16).padStart(2, '0')).join('');
            return {
                content: '',
                hash,
                media: {
                    bytes,
                    mime: mediaInfo.mime,
                    size: bytes.byteLength,
                    transport: 'relay',
                },
            };
        } catch (error) {
            if (error instanceof Error && /File exceeds size limit|Invalid media range|tooLarge/i.test(error.message)) {
                throw new Error(t('fileWorkspace.tooLarge'));
            }
            throw error;
        }
    }

    if (!mediaInfo && options?.machineId && (externalReadOnly || options.root)) {
        const directResult = await tryFetchDirectFileResult({
            machineId: options.machineId,
            sessionId,
            path,
            workingDirectory: options.root,
            scopeRoot: externalReadOnly ? undefined : options.root,
            signal: options.signal,
            maxBytes: TEXT_MAX_BYTES,
        });
        if (directResult.kind === 'too-large') {
            throw new Error(t('fileWorkspace.tooLarge'));
        }
        if (directResult.kind === 'not-file') {
            const listing = await (externalReadOnly ? sessionListDirectory : sessionWorkspaceListDirectory)(sessionId, path);
            if (!listing.success || !Array.isArray(listing.entries)) throw new Error(listing.error || t('fileWorkspace.readError'));
            return { content: '', hash: '', directory: listing.entries };
        }
        if (directResult.kind === 'bytes') {
            const bytes = directResult.bytes;
            if (bytes.includes(0)) throw new Error(t('fileWorkspace.binary'));
            const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
            const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource))).map(x => x.toString(16).padStart(2, '0')).join('');
            return { content, hash };
        }
    }

    const mime = mediaInfo?.kind === 'image' ? mediaInfo.mime : undefined;
    let bytes: Uint8Array;
    try {
        bytes = await readWorkspaceBytes(
            sessionId,
            path,
            mime ? 10 * 1024 * 1024 : TEXT_MAX_BYTES,
            externalReadOnly,
            { root: options?.root, signal: options?.signal },
        );
    } catch (error) {
        // Current and older CLI sessions report directories differently. Confirm
        // with the existing listing RPC, retaining the original read's scope.
        if (
            !(error instanceof Error)
            || !(/^(EISDIR):/.test(error.message) || error.message === 'Not a regular file' || error.message === 'Invalid file range')
        ) {
            throw error;
        }
        const listing = await (externalReadOnly ? sessionListDirectory : sessionWorkspaceListDirectory)(sessionId, path);
        if (!listing.success || !Array.isArray(listing.entries)) throw new Error(listing.error || t('fileWorkspace.readError'));
        return { content: '', hash: '', directory: listing.entries };
    }
    if (!mime && bytes.includes(0)) throw new Error(t('fileWorkspace.binary'));
    const content = mime ? '' : new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource))).map(x => x.toString(16).padStart(2, '0')).join('');
    return {
        content,
        hash,
        ...(mime ? { media: { bytes, mime, size: bytes.byteLength, transport: 'relay' as const } } : {}),
    };
}

export async function writeWorkspaceText(sessionId: string, path: string, content: string, expectedHash: string) {
    const bytes = new TextEncoder().encode(content);
    if (bytes.length > 2 * 1024 * 1024) throw new Error(t('fileWorkspace.tooLarge'));
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    const response = await sessionWorkspaceWriteFile(sessionId, path, btoa(binary), expectedHash);
    if (!response.success || typeof response.hash !== 'string') throw new Error(response.error || t('fileWorkspace.saveError'));
    return { hash: response.hash };
}
