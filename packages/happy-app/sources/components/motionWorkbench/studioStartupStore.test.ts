import { describe, expect, it, vi } from 'vitest';
import { createStudioStartupStore } from './studioStartupStore.web';

function fixture(maxEntries?: number) {
    const store = createStudioStartupStore<{ close(): Promise<boolean> }, string>(maxEntries);
    let finish!: (value: string) => void, fail!: (failure: Error) => void, closed!: () => void;
    let current = true, creates = 0, closes = 0, cleaned = 0;
    let clientCurrent = () => false;
    const pending = new Promise<string>((resolve, reject) => { finish = resolve; fail = reject; });
    const cleanup = new Promise<void>(resolve => { closed = resolve; });
    const options = {
        isCurrent: () => current,
        create(active: () => boolean) { creates++; clientCurrent = active; return { async close() { closes++; return true; } }; },
        async open() { return pending; },
        onClosed() { cleaned++; closed(); },
    };
    return { store, options, finish, fail, cleanup, invalidate: () => { current = false; },
        stats: () => ({ creates, closes, cleaned, active: clientCurrent() }) };
}

describe('project startup lifetime', () => {
    it('waits for the same native close to finish before explicit cancellation resolves', async () => {
        const store = createStudioStartupStore<{ close(): Promise<boolean> }, string>();
        let releaseClose!: (closed: boolean) => void, finish!: (value: string) => void;
        const closing = new Promise<boolean>(resolve => { releaseClose = resolve; });
        const opening = new Promise<string>(resolve => { finish = resolve; });
        const lease = store.attach('owner', { isCurrent: () => true, create: () => ({ close: () => closing }), open: () => opening });
        await Promise.resolve();
        const cancellation = lease.cancel();
        expect(cancellation).toBeInstanceOf(Promise);
        expect(lease.cancel()).toBe(cancellation);
        let stopped = false;
        void cancellation.then(() => { stopped = true; });
        await Promise.resolve(); expect(stopped).toBe(false);
        releaseClose(true); await cancellation; expect(stopped).toBe(true);
        finish('obsolete'); await expect(lease.result).rejects.toThrow('owner changed');
    });
    it('bounds active transfers without evicting viewers and frees a detached completed slot', async () => {
        const f = fixture(2), first = f.store.attach('first', f.options), other = f.store.attach('other', f.options);
        expect(() => f.store.attach('third', f.options)).toThrow('Too many');
        first.detach();
        expect(() => f.store.attach('third', f.options)).toThrow('Too many');
        expect(f.stats().closes).toBe(0);
        f.finish('loaded'); await Promise.all([first.result, other.result]);
        const third = f.store.attach('third', f.options);
        expect(await third.result).toBe('loaded');
        expect(f.stats().creates).toBe(3); other.detach(); third.detach();
    });
    it('reattaches to the existing transfer and closes a completed editor after its final viewer leaves', async () => {
        const f = fixture(), first = f.store.attach('private-owner', f.options);
        first.detach();
        expect(f.stats()).toEqual({ creates: 1, closes: 0, cleaned: 0, active: true });
        const returned = f.store.attach('private-owner', f.options);
        expect(returned.client).toBe(first.client);
        f.finish('current project');
        expect(await returned.result).toBe('current project');
        expect(f.stats().closes).toBe(0);
        returned.detach(); await f.cleanup;
        expect(f.stats()).toEqual({ creates: 1, closes: 1, cleaned: 1, active: false });
    });
    it('releases a binding when its background transfer finishes and starts a fresh authoritative open on return', async () => {
        const f = fixture(), lease = f.store.attach('private-owner', f.options);
        lease.detach(); f.finish('background result');
        await lease.result; await f.cleanup;
        expect(f.stats()).toEqual({ creates: 1, closes: 1, cleaned: 1, active: false });
        const returned = f.store.attach('private-owner', f.options);
        expect(returned.client).not.toBe(lease.client);
        expect(f.stats().creates).toBe(2);
        await returned.result; returned.detach();
    });
    it('cancels explicitly without letting a late startup become usable', async () => {
        const f = fixture(), lease = f.store.attach('private-owner', f.options);
        await Promise.resolve();
        lease.cancel(); lease.detach(); f.finish('cancelled project');
        await expect(lease.result).rejects.toThrow('owner changed');
        expect(f.stats().closes).toBe(1); expect(f.stats().active).toBe(false);
        const returned = f.store.attach('private-owner', f.options);
        expect(returned.client).not.toBe(lease.client);
        await returned.result; returned.detach();
    });
    it('revokes a detached owner before exposing its delayed result', async () => {
        const f = fixture(), lease = f.store.attach('private-owner', f.options);
        await Promise.resolve(); lease.detach(); f.invalidate();
        expect(f.stats().active).toBe(false);
        f.finish('obsolete project');
        await expect(lease.result).rejects.toThrow('owner changed');
        expect(f.stats().closes).toBe(1);
    });
    it('keeps different private owner keys isolated', async () => {
        const f = fixture(), first = f.store.attach('first-owner', f.options), other = f.store.attach('other-owner', f.options);
        expect(first.client).not.toBe(other.client); expect(f.stats().creates).toBe(2);
        f.finish('loaded'); await Promise.all([first.result, other.result]); first.detach(); other.detach();
    });
    it('releases failed detached startups so an explicit return can try a new binding', async () => {
        const f = fixture(), first = f.store.attach('private-owner', f.options);
        await Promise.resolve(); first.detach(); f.fail(new Error('Execution service unavailable'));
        await expect(first.result).rejects.toThrow('Execution service unavailable');
        expect(f.stats().closes).toBe(1);
        const returned = f.store.attach('private-owner', { ...f.options, async open() { return 'reconnected'; } });
        expect(await returned.result).toBe('reconnected'); expect(returned.client).not.toBe(first.client); returned.detach();
    });
});

it('cancels only its own viewer while an accepted queued film still holds the startup', async () => {
 const store = createStudioStartupStore<any, string>();
 const client = { close: vi.fn(async () => true) };
 const options = { isCurrent: () => true, create: () => client, open: async () => 'ready' };
 const visible = store.attach('film', options), queued = store.attach('film', options);
 await visible.result; await visible.cancel();
 expect(client.close).not.toHaveBeenCalled(); expect(store.has('film')).toBe(true);
 queued.detach(); await Promise.resolve(); await Promise.resolve();
 expect(client.close).toHaveBeenCalledOnce();
});
