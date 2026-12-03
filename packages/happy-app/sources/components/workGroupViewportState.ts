import * as React from 'react';
import { TranscriptReadingContext } from './transcriptReading';

// Number-only geometry, bounded across all recycled work rows. Neither message
// objects nor DOM nodes are retained after an outer transcript cell unmounts.
const geometry = new Map<string, number>();
export function readWorkGroupNumber(key: string): number | undefined {
    const value = geometry.get(key);
    if (value !== undefined) { geometry.delete(key); geometry.set(key, value); }
    return value;
}
export function rememberWorkGroupNumber(key: string, value: number) {
    if (!Number.isFinite(value) || value < 0) return;
    geometry.delete(key);
    geometry.set(key, value);
    while (geometry.size > 1000) geometry.delete(geometry.keys().next().value!);
}
export function readWorkGroupOffset(keys?: string[]): number {
    for (const key of keys ?? []) {
        const value = readWorkGroupNumber(JSON.stringify(['offset', key]));
        if (value !== undefined) return value;
    }
    return 0;
}
export function rememberWorkGroupOffset(keys: string[] | undefined, top: number) {
    for (const key of (keys ?? []).slice(0, 100)) rememberWorkGroupNumber(JSON.stringify(['offset', key]), top);
}

export function useWorkGroupViewportIdentity(sessionId?: string) {
    const reading = React.useContext(TranscriptReadingContext)?.viewportOwner;
    const ownerKey = reading?.key ?? sessionId;
    const keyFor = (id: string) => {
        const wire = reading?.wireId(id);
        return wire ? JSON.stringify([wire, reading?.blockKey?.(id) ?? null]) : id;
    };
    return { ownerKey, keyFor,
        stateKeys: (kind: string, messages: Array<{ id: string }>) => ownerKey
            ? messages.slice(0, 100).map(message => JSON.stringify([ownerKey, kind, keyFor(message.id)])) : undefined,
    };
}
