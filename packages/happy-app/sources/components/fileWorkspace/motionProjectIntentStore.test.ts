import { describe, expect, it } from 'vitest';
import { createMotionProjectIntentStore } from './motionProjectIntentStore';

function deferred() {
    let finish!: () => void;
    const promise = new Promise<void>(resolve => { finish = resolve; });
    return { promise, finish };
}
const options = (projectPath = '/work/film') => ({ sessionId: 'session', projectPath, isCurrent: () => true, verify: async () => {} });

describe('motion project runtime intents', () => {
    it('captures the old startup cancellation before publishing opening and waits for close before verification', async () => {
        const store = createMotionProjectIntentStore(), gate = deferred(), events: string[] = [];
        const stop = store.subscribe('owner', () => { events.push(store.getSnapshot('owner').opening ? 'opening' : 'ready'); });
        const request = { ...options(), beforeVerify() { events.push('cancel'); return gate.promise; }, async verify() { events.push('verify'); } };
        const opening = store.open('owner', request);
        expect(events).toEqual(['cancel', 'opening']);
        expect(store.open('owner', request)).toBe(opening);
        await Promise.resolve(); expect(events).toEqual(['cancel', 'opening']);
        gate.finish(); expect(await opening).toBe(true);
        expect(events).toEqual(['cancel', 'opening', 'verify', 'ready']); stop();
    });
    it('retains a synchronous close failure and never proceeds to verification', async () => {
        const store = createMotionProjectIntentStore(); let verified = false;
        await expect(store.open('owner', { ...options(), beforeVerify() { throw new Error('Close unavailable'); }, async verify() { verified = true; } })).rejects.toThrow('Close unavailable');
        expect(verified).toBe(false);
        expect(store.getSnapshot('owner')).toEqual({ opening: false, error: 'Close unavailable' });
    });
    it('deduplicates a pending open and preserves its ready request for another subscriber', async () => {
        const store = createMotionProjectIntentStore(), gate = deferred(); let calls = 0, changes = 0, warmed = 0;
        const request = { ...options(), verify: () => { calls++; return gate.promise; }, onVerified: () => { warmed++; } };
        const unsubscribe = store.subscribe('owner', () => { changes++; });
        const first = store.open('owner', request), second = store.open('owner', request);
        expect(first).toBe(second); expect(store.getSnapshot('owner')).toEqual({ opening: true });
        unsubscribe(); await Promise.resolve(); expect(calls).toBe(1); expect(warmed).toBe(0);
        gate.finish(); expect(await first).toBe(true);
        expect(store.getSnapshot('owner')).toEqual({ opening: false, request: { id: 1, sessionId: 'session', projectPath: '/work/film' } });
        expect(store.getSnapshot('another-owner')).toEqual({ opening: false });
        expect(changes).toBe(1);
        expect(warmed).toBe(1);
    });
    it('discards a late completion when close or a newer project supersedes it', async () => {
        const store = createMotionProjectIntentStore(), firstGate = deferred();
        const first = store.open('owner', { ...options(), verify: () => firstGate.promise });
        await Promise.resolve(); store.close('owner'); firstGate.finish(); expect(await first).toBe(false);
        expect(store.getSnapshot('owner')).toEqual({ opening: false });
        const secondGate = deferred();
        const second = store.open('owner', { ...options(), verify: () => secondGate.promise });
        await Promise.resolve(); expect(await store.open('owner', options('/work/new'))).toBe(true);
        secondGate.finish(); expect(await second).toBe(false);
        expect(store.getSnapshot('owner').request?.projectPath).toBe('/work/new');
    });
    it('cannot resurrect a pending intent after its owner becomes invalid', async () => {
        const store = createMotionProjectIntentStore(), gate = deferred(); let current = true, warmed = 0;
        const opening = store.open('owner', { ...options(), isCurrent: () => current, verify: () => gate.promise, onVerified: () => { warmed++; } });
        await Promise.resolve(); current = false; gate.finish(); expect(await opening).toBe(false);
        current = true;
        expect(store.getSnapshot('owner')).toEqual({ opening: false });
        expect(warmed).toBe(0);
        expect(await store.open('owner', options())).toBe(true);
    });
    it('retains an error until explicit retry and never retries on reads or subscriptions', async () => {
        const store = createMotionProjectIntentStore(); let attempts = 0;
        await expect(store.open('owner', { ...options(), async verify() { attempts++; throw new Error('Unavailable'); } })).rejects.toThrow('Unavailable');
        const stop = store.subscribe('owner', () => {});
        expect(store.getSnapshot('owner')).toEqual({ opening: false, error: 'Unavailable' });
        expect(store.getSnapshot('owner').error).toBe('Unavailable'); stop(); expect(attempts).toBe(1);
        expect(await store.open('owner', options())).toBe(true); expect(store.getSnapshot('owner').error).toBeUndefined();
    });
    it('bounds retained owners and cancels a pending owner evicted by later actions', async () => {
        const store = createMotionProjectIntentStore(2), gate = deferred();
        const opening = store.open('oldest', { ...options(), verify: () => gate.promise }); await Promise.resolve();
        expect(await store.open('second', options())).toBe(true);
        expect(await store.open('third', options())).toBe(true);
        gate.finish(); expect(await opening).toBe(false);
        expect(store.getSnapshot('oldest')).toEqual({ opening: false });
        expect(store.getSnapshot('second').request).toBeDefined(); expect(store.getSnapshot('third').request).toBeDefined();
    });
});
