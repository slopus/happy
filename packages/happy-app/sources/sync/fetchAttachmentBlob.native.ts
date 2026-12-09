import { fetch } from 'expo/fetch';

/** Expo's native fetch exposes ReadableStream; RN's global fetch buffers bodies. */
export function fetchAttachmentBlob(uri: string, options: { headers: Record<string, string>; signal?: AbortSignal }) {
    return fetch(uri, options);
}
