import * as React from 'react';
import type {
    StewardBotAttachedSession,
    StewardBotGoalProjectRef,
    StewardBotThreadContext,
} from '@slopus/happy-wire';
import {
    machineReadStewardBotThreadContext,
    machineWriteStewardBotThreadContext,
} from '@/sync/ops';
import { useAllMachines } from '@/sync/storage';
import type { Session } from '@/sync/storageTypes';
import { isMachineOnline } from '@/utils/machineUtils';

const MAX_THREAD_CONTEXT_CACHE = 100;
const threadContextCache = new Map<string, StewardBotThreadContext>();
const listeners = new Set<() => void>();

function setCachedThreadContext(key: string, value: StewardBotThreadContext): void {
    if (threadContextCache.has(key)) {
        threadContextCache.delete(key);
    }
    threadContextCache.set(key, value);
    while (threadContextCache.size > MAX_THREAD_CONTEXT_CACHE) {
        const oldest = threadContextCache.keys().next().value;
        if (!oldest) break;
        threadContextCache.delete(oldest);
    }
}

function notifyListeners(): void {
    for (const listener of listeners) {
        listener();
    }
}

export function resetStewardBotThreadContextCacheForTest(): void {
    threadContextCache.clear();
}

function buildFallbackContext(session: Session | null | undefined): StewardBotThreadContext | null {
    if (!session) return null;
    const binding = session.metadata?.stewardBot;
    return {
        sessionId: session.id,
        goalProject: binding?.goalProject ?? null,
        attachedSessions: binding?.attachedSessions ?? [],
        ...(binding?.threadTitle ? { threadTitle: binding.threadTitle } : {}),
        updatedAt: 0,
    };
}

export interface StewardBotThreadContextPatchInput {
    goalProject?: StewardBotGoalProjectRef | null;
    attachedSessions?: StewardBotAttachedSession[];
    threadTitle?: string | null;
}

export function useStewardBotThreadContext(session: Session | null | undefined) {
    const machines = useAllMachines();
    const machineId = session?.metadata?.machineId ?? null;
    const botId = session?.metadata?.stewardBot?.scope === 'global' ? session.metadata.stewardBot.botId : undefined;
    const scopePath = !botId ? session?.metadata?.goalBoard?.featurePath : undefined;
    const sessionId = session?.id ?? null;

    const machine = React.useMemo(
        () => machines.find(m => m.id === machineId) ?? null,
        [machines, machineId],
    );
    const offline = !machine || !isMachineOnline(machine);
    const supportsContextRpc = Boolean(machine?.metadata?.stewardBots === 1 && (botId || scopePath) && sessionId);

    const cacheKey = sessionId ? `${machineId ?? ''}::${botId ?? scopePath ?? ''}::${sessionId}` : null;
    const [, bump] = React.useReducer((n: number) => n + 1, 0);
    const [loading, setLoading] = React.useState(false);
    const [saving, setSaving] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);
    const aliveRef = React.useRef(true);
    const seqRef = React.useRef(0);
    const keyRef = React.useRef(cacheKey);
    keyRef.current = cacheKey;

    React.useEffect(() => {
        aliveRef.current = true;
        listeners.add(bump);
        return () => {
            aliveRef.current = false;
            listeners.delete(bump);
        };
    }, []);

    const refresh = React.useCallback(async () => {
        if (!cacheKey || !sessionId || !machineId || offline || !supportsContextRpc) return;
        if (typeof machineReadStewardBotThreadContext !== 'function') return;
        const reqKey = cacheKey;
        const seq = ++seqRef.current;
        setLoading(true);
        setError(null);
        try {
            const res = await machineReadStewardBotThreadContext(machineId, {
                sessionId,
                ...(botId ? { botId } : { scopePath }),
            });
            if (!aliveRef.current || keyRef.current !== reqKey || seqRef.current !== seq) return;
            if (res.success) {
                setCachedThreadContext(reqKey, res.context);
                notifyListeners();
            } else {
                setError(res.error);
            }
        } finally {
            if (aliveRef.current && keyRef.current === reqKey && seqRef.current === seq) {
                setLoading(false);
            }
        }
    }, [botId, cacheKey, machineId, offline, scopePath, sessionId, supportsContextRpc]);

    React.useEffect(() => {
        setError(null);
        void refresh();
    }, [refresh]);

    const updateContext = React.useCallback(async (patch: StewardBotThreadContextPatchInput): Promise<boolean> => {
        if (!cacheKey || !sessionId || !machineId || offline || !supportsContextRpc) return false;
        if (typeof machineWriteStewardBotThreadContext !== 'function') return false;
        const reqKey = cacheKey;
        const seq = ++seqRef.current;
        setSaving(true);
        setError(null);
        try {
            const res = await machineWriteStewardBotThreadContext(machineId, {
                sessionId,
                ...(botId ? { botId } : { scopePath }),
                ...(patch.goalProject !== undefined ? { goalProject: patch.goalProject } : {}),
                ...(patch.attachedSessions !== undefined ? { attachedSessions: patch.attachedSessions } : {}),
                ...(patch.threadTitle !== undefined ? { threadTitle: patch.threadTitle } : {}),
            });
            if (!aliveRef.current || keyRef.current !== reqKey || seqRef.current !== seq) return false;
            if (res.success) {
                setCachedThreadContext(reqKey, res.context);
                notifyListeners();
                return true;
            }
            setError(res.error);
            return false;
        } finally {
            if (aliveRef.current && keyRef.current === reqKey) {
                setSaving(false);
            }
        }
    }, [botId, cacheKey, machineId, offline, scopePath, sessionId, supportsContextRpc]);

    const context = (cacheKey ? threadContextCache.get(cacheKey) : undefined) ?? buildFallbackContext(session);

    return {
        context,
        machineId,
        offline,
        isGlobalBot: Boolean(botId),
        supportsContextRpc,
        loading,
        saving,
        error,
        refresh,
        updateContext,
    };
}
