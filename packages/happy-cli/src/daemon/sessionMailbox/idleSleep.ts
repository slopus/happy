export const DEFAULT_IDLE_SLEEP_MS = 5 * 60_000;

export function parseIdleSleepTimeoutMs(raw?: string): number {
    if (raw === undefined || raw.trim() === '') return DEFAULT_IDLE_SLEEP_MS;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_IDLE_SLEEP_MS;
    return Math.floor(parsed);
}

interface IdleSleepEntry {
    onExpire: () => void | Promise<void>;
    timeoutMs: number;
    timer: ReturnType<typeof setTimeout> | null;
}

export interface IdleSleepManager {
    readonly defaultTimeoutMs: number;
    schedule(sessionId: string, onExpire: () => void | Promise<void>, timeoutMs?: number): void;
    touch(sessionId: string): boolean;
    cancel(sessionId: string): void;
    setKeepOpen(sessionId: string, keepOpen: boolean): void;
    isKeepOpen(sessionId: string): boolean;
    isScheduled(sessionId: string): boolean;
    listKeepOpen(): string[];
    dispose(): void;
}

export function createIdleSleepManager(options?: {
    defaultTimeoutMs?: number;
    initialKeepOpen?: Iterable<string>;
    onKeepOpenChange?: (sessionId: string, keepOpen: boolean) => void;
}): IdleSleepManager {
    const defaultTimeoutMs = options?.defaultTimeoutMs ?? DEFAULT_IDLE_SLEEP_MS;
    const keepOpen = new Set<string>(options?.initialKeepOpen ?? []);
    const entries = new Map<string, IdleSleepEntry>();
    let disposed = false;

    const clearTimer = (entry: IdleSleepEntry): void => {
        if (entry.timer !== null) {
            clearTimeout(entry.timer);
            entry.timer = null;
        }
    };

    const arm = (sessionId: string, entry: IdleSleepEntry): void => {
        clearTimer(entry);
        if (disposed || keepOpen.has(sessionId)) return;
        const timer = setTimeout(() => {
            if (disposed) return;
            const current = entries.get(sessionId);
            if (current !== entry) return;
            entry.timer = null;
            if (keepOpen.has(sessionId)) return;
            entries.delete(sessionId);
            void Promise.resolve(entry.onExpire()).catch(() => {});
        }, entry.timeoutMs);
        timer.unref?.();
        entry.timer = timer;
    };

    return {
        defaultTimeoutMs,
        schedule(sessionId, onExpire, timeoutMs = defaultTimeoutMs) {
            if (disposed) return;
            const existing = entries.get(sessionId);
            if (existing) clearTimer(existing);
            const normalizedTimeout = Math.max(0, Math.floor(timeoutMs));
            const entry: IdleSleepEntry = { onExpire, timeoutMs: normalizedTimeout, timer: null };
            entries.set(sessionId, entry);
            arm(sessionId, entry);
        },
        touch(sessionId) {
            if (disposed || keepOpen.has(sessionId)) return false;
            const entry = entries.get(sessionId);
            if (!entry || entry.timer === null) return false;
            arm(sessionId, entry);
            return true;
        },
        cancel(sessionId) {
            const entry = entries.get(sessionId);
            if (!entry) return;
            clearTimer(entry);
            entries.delete(sessionId);
        },
        setKeepOpen(sessionId, value) {
            if (disposed) return;
            const changed = value ? !keepOpen.has(sessionId) : keepOpen.has(sessionId);
            if (value) {
                keepOpen.add(sessionId);
                const entry = entries.get(sessionId);
                if (entry) clearTimer(entry);
            } else {
                keepOpen.delete(sessionId);
                const entry = entries.get(sessionId);
                if (entry) arm(sessionId, entry);
            }
            if (changed) options?.onKeepOpenChange?.(sessionId, value);
        },
        isKeepOpen(sessionId) {
            return keepOpen.has(sessionId);
        },
        isScheduled(sessionId) {
            const entry = entries.get(sessionId);
            return Boolean(entry && entry.timer !== null);
        },
        listKeepOpen() {
            return [...keepOpen];
        },
        dispose() {
            disposed = true;
            for (const entry of entries.values()) clearTimer(entry);
            entries.clear();
        },
    };
}
