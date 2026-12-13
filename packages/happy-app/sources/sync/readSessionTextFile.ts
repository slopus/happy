import { readWorkspaceBytes } from '@/components/fileWorkspace/fileIO';
import { tryFetchDirectFileResult } from '@/sync/tailscaleDirect';
import { t } from '@/text';

export const SESSION_TEXT_FILE_MAX_BYTES = 2 * 1024 * 1024;

export type ReadSessionTextFileResult =
    | { success: true; bytes: Uint8Array; transport: 'tailscale-direct' | 'relay' }
    | { success: false; error: string };

export interface ReadSessionTextFileOptions {
    sessionId: string;
    path: string;
    machineId?: string;
    sessionRoot?: string | null;
    withinSessionRoot?: boolean;
    maxBytes?: number;
    signal?: AbortSignal;
}

/**
 * Read a session text/code file on mobile (Android/iOS) or standalone screens:
 * 1. Prefer Tailscale Direct HTTPS when the machine gateway is ready and reachable;
 * 2. Automatically fall back to zero-Base64 256 KB binary chunked relay RPCs
 *    (with resident daemon fallback for offline sessions) whenever Tailscale is unavailable.
 */
export async function readSessionTextFile(
    options: ReadSessionTextFileOptions,
): Promise<ReadSessionTextFileResult> {
    const maxBytes = options.maxBytes ?? SESSION_TEXT_FILE_MAX_BYTES;
    const root = options.sessionRoot || undefined;
    const externalReadOnly = options.withinSessionRoot === false;

    if (options.machineId && (externalReadOnly || root)) {
        const directResult = await tryFetchDirectFileResult({
            machineId: options.machineId,
            sessionId: options.sessionId,
            path: options.path,
            workingDirectory: root,
            scopeRoot: externalReadOnly ? undefined : root,
            maxBytes,
            signal: options.signal,
        });
        if (directResult.kind === 'bytes') {
            return { success: true, bytes: directResult.bytes, transport: 'tailscale-direct' };
        }
        if (directResult.kind === 'too-large') {
            return { success: false, error: t('fileWorkspace.tooLarge') };
        }
        if (directResult.kind === 'not-file') {
            return { success: false, error: 'Not a regular file' };
        }
    }

    try {
        const bytes = await readWorkspaceBytes(
            options.sessionId,
            options.path,
            maxBytes,
            externalReadOnly,
            { root, signal: options.signal },
        );
        return { success: true, bytes, transport: 'relay' };
    } catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : t('fileWorkspace.readError'),
        };
    }
}
