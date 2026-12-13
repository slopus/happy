export class SessionMessageRetention {
    private readonly recency = new Map<string, true>();

    constructor(private readonly capacity: number) {}

    touch(sessionId: string, isPinned?: (sessionId: string) => boolean): string[] {
        this.recency.delete(sessionId);
        this.recency.set(sessionId, true);
        return this.prune(id => id === sessionId || Boolean(isPinned?.(id)));
    }

    /**
     * Evicts oldest unpinned entries until retained size is within capacity or only
     * pinned (currently visible primary/secondary) owners remain (R2-P1-5).
     */
    prune(isPinned?: (sessionId: string) => boolean): string[] {
        const evicted: string[] = [];
        if (this.recency.size <= this.capacity) return evicted;
        for (const candidate of [...this.recency.keys()]) {
            if (this.recency.size <= this.capacity) break;
            if (isPinned?.(candidate)) continue;
            this.recency.delete(candidate);
            evicted.push(candidate);
        }
        return evicted;
    }

    retainedSessionIds(): string[] {
        return [...this.recency.keys()];
    }

    remove(sessionId: string): void {
        this.recency.delete(sessionId);
    }
}
