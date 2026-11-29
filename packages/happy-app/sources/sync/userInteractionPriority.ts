/** Event-driven foreground lane. Background slices wait for UI/route work;
 * there is no status timer or business polling. */
export class UserInteractionPriority {
    private owners = new Set<object>();
    private waiters = new Set<() => void>();
    hold(): () => void {
        const owner = {}; this.owners.add(owner);
        return () => {
            if (!this.owners.delete(owner) || this.owners.size) return;
            const waiters = [...this.waiters]; this.waiters.clear();
            for (const resolve of waiters) resolve();
        };
    }
    async wait(): Promise<void> {
        while (this.owners.size) await new Promise<void>(resolve => this.waiters.add(resolve));
    }
    afterPaint(): void {
        const release = this.hold();
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(release));
        else setTimeout(release, 0);
    }
}
export const userInteractionPriority = new UserInteractionPriority();
