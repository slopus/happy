import type { ApiEphemeralActivityUpdate } from '../apiTypes';

export class ActivityUpdateAccumulator {
    private pendingUpdates = new Map<string, ApiEphemeralActivityUpdate>();
    private lastEmittedStates = new Map<string, { active: boolean; thinking: boolean; activeAt: number }>();
    private timeoutId: ReturnType<typeof setTimeout> | null = null;

    private firstOnlineTimer: ReturnType<typeof setTimeout> | null = null;

    constructor(
        private flushHandler: (updates: Map<string, ApiEphemeralActivityUpdate>) => void,
        private debounceDelay: number = 500
    ) {}

    addUpdate(update: ApiEphemeralActivityUpdate, batchFirstOnline = false): void {
        const sessionId = update.id;
        const lastState = this.lastEmittedStates.get(sessionId);
        // Do not let an older disconnect overwrite a newer, still batched heartbeat.
        const pending = this.pendingUpdates.get(sessionId);
        if (pending && update.activeAt < pending.activeAt) return;

        // Reconnect can announce hundreds of workers in one burst. Coalesce
        // only first online samples, never extend the window on later arrivals.
        // A disconnect or change of thinking still flushes the whole batch.
        if (batchFirstOnline && update.active && !lastState
            && (!pending || pending.thinking === update.thinking)) {
            this.pendingUpdates.set(sessionId, update);
            if (this.firstOnlineTimer === null) {
                this.firstOnlineTimer = setTimeout(() => this.flush(), 16);
            }
            return;
        }

        // Check if this is a critical timestamp update (more than half of disconnect timeout old)
        const timeSinceLastUpdate = lastState ? update.activeAt - lastState.activeAt : 0;
        const isCriticalTimestamp = timeSinceLastUpdate > 60000; // Half of 120 second timeout

        // Check if this is a significant state change that needs immediate emission
        const isSignificantChange = !lastState || 
            lastState.active !== update.active || 
            lastState.thinking !== update.thinking ||
            isCriticalTimestamp;

        if (isSignificantChange) {
            this.pendingUpdates.set(sessionId, update);
            this.flush();
        } else {
            // Accumulate for debounced emission (only timestamp updates)
            this.pendingUpdates.set(sessionId, update);

            // Only start a new timer if one isn't already running
            if (!this.timeoutId) {
                this.timeoutId = setTimeout(() => this.flush(), this.debounceDelay);
            }
            // Don't reset the timer for subsequent updates - let it fire!
        }
    }

    private flushPendingUpdates(): void {
        if (this.pendingUpdates.size > 0) {
            // Create a copy of the pending updates
            const updatesToFlush = new Map(this.pendingUpdates);
            
            // Emit all updates in a single batch
            this.flushHandler(updatesToFlush);
            
            // Update last emitted states for all flushed updates
            for (const [sessionId, update] of updatesToFlush) {
                this.lastEmittedStates.set(sessionId, {
                    active: update.active,
                    thinking: update.thinking,
                    activeAt: update.activeAt
                });
            }
            
            // Clear pending updates
            this.pendingUpdates.clear();
        }
    }

    private clearTimers(): void {
        if (this.firstOnlineTimer !== null) {
            clearTimeout(this.firstOnlineTimer);
            this.firstOnlineTimer = null;
        }
        if (this.timeoutId !== null) {
            clearTimeout(this.timeoutId);
            this.timeoutId = null;
        }
    }

    cancel(): void {
        this.clearTimers();
        this.pendingUpdates.clear();
    }

    reset(): void {
        this.cancel();
        this.lastEmittedStates.clear();
    }

    flush(): void {
        this.clearTimers();
        this.flushPendingUpdates();
    }
}