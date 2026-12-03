import * as React from 'react';
import type { ToolCall } from '@/sync/typesMessage';
import { sync } from '@/sync/sync';
import { attachmentCacheGeneration, subscribeAttachmentCache } from '@/sync/attachmentCacheContext';
import { loadToolPayload } from '@/sync/loadToolPayload';

/** Mount only in the detail surface. Closing it releases full plaintext. */
export function useToolPayload(sessionId: string | undefined, source: ToolCall) {
    const generation = React.useSyncExternalStore(subscribeAttachmentCache, attachmentCacheGeneration, attachmentCacheGeneration);
    const token = sync.getCredentials()?.token;
    const key = JSON.stringify([sessionId, token, generation, source.callId, source.inputBlob, source.outputBlob]);
    const [attempt, retry] = React.useReducer((value: number) => value + 1, 0);
    const [state, setState] = React.useState<{ key: string; input?: unknown; output?: unknown; error: boolean; loaded: boolean } | null>(null);
    const inputRef = source.inputBlob;
    const outputRef = source.outputBlob;
    React.useEffect(() => {
        if (!inputRef && !outputRef) { setState(null); return; }
        const controller = new AbortController();
        let active = true;
        setState({ key, error: false, loaded: false });
        if (!sessionId) { setState({ key, error: true, loaded: false }); return; }
        void Promise.all([
            inputRef ? loadToolPayload(sessionId, inputRef, controller.signal) : Promise.resolve(undefined),
            outputRef ? loadToolPayload(sessionId, outputRef, controller.signal) : Promise.resolve(undefined),
        ]).then(([input, output]) => {
            if (active) setState({ key, input, output, error: false, loaded: true });
        }, () => {
            if (active) setState({ key, error: true, loaded: false });
        });
        return () => { active = false; controller.abort(); };
    }, [key, attempt]);
    const current = state?.key === key ? state : null;
    const tool = React.useMemo(() => current?.loaded ? {
        ...source,
        ...(inputRef ? { input: current.input } : {}),
        ...(outputRef ? { result: current.output } : {}),
    } : source, [source, current, inputRef, outputRef]);
    const needed = Boolean(inputRef || outputRef);
    return { tool, loading: needed && !current?.loaded && !current?.error, error: needed && current?.error === true, retry };
}
