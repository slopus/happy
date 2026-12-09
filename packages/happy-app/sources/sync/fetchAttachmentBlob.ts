/** Bounded consumers need a streaming response; Web fetch provides one. */
export function fetchAttachmentBlob(uri: string, options: { headers: Record<string, string>; signal?: AbortSignal }) {
    return fetch(uri, options);
}
