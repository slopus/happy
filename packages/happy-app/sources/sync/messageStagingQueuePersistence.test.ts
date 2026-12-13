// This suite verifies queue namespace/metadata ownership, not native file IO.
vi.mock('./stagedAttachmentStorage', () => ({ deleteStagedAttachments: async () => {}, clearStagedAttachments: async () => {} }));
import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ stores: new Map<string, Map<string, string>>(), held: new Set<string>(), nextId: 0 }));
vi.mock('react-native-mmkv', () => ({ MMKV: class {
    data: Map<string, string>;
    constructor({ id }: { id: string }) {
        if (!state.stores.has(id)) state.stores.set(id, new Map());
        this.data = state.stores.get(id)!;
    }
    getString(key: string) { return this.data.get(key); }
    set(key: string, value: string) { this.data.set(key, value); }
    clearAll() { this.data.clear(); }
} }));
vi.mock('@/auth/accountRuntime', () => ({ getRuntimeAccountSelection: () => null, accountStorageId: (id: string) => `account-a-${id}` }));
vi.mock('uuid', () => ({ v4: () => `new-${++state.nextId}` }));

afterEach(() => { vi.unstubAllGlobals(); state.stores.clear(); state.held.clear(); });

function browser(tab = 'original') {
    let id = tab;
    vi.stubGlobal('document', {});
    vi.stubGlobal('window', { sessionStorage: { getItem: () => id, setItem: (_key: string, value: string) => { id = value; } } });
    vi.stubGlobal('navigator', { locks: { request: (name: string, _options: unknown, callback: (lock: unknown) => Promise<void>) => {
        if (state.held.has(name)) return callback(null);
        state.held.add(name);
        return callback({ name });
    } } });
    return () => id;
}

describe('staged message persistence ownership', () => {
    it('isolates a copied tab and restores the original queue after the owner document exits', async () => {
        const originalId = browser();
        vi.resetModules();
        const original = await import('./messageStagingQueuePersistence');
        await original.initializeMessageStagingPersistence();
        original.messageStagingPersistence.save({ messages: [{ id: 'message', sessionId: 'session', text: 'hello', modeMeta: {}, status: 'queued' }], barriers: {} });
        const copiedId = browser(originalId());
        vi.resetModules();
        const copy = await import('./messageStagingQueuePersistence');
        await copy.initializeMessageStagingPersistence();
        expect(copiedId()).not.toBe('original');
        expect(copy.messageStagingPersistence.load().messages).toEqual([]);
        state.held.delete('account-a-message-staging-original');
        browser('original');
        vi.resetModules();
        const reloaded = await import('./messageStagingQueuePersistence');
        await reloaded.initializeMessageStagingPersistence();
        expect(reloaded.messageStagingPersistence.load().messages[0].text).toBe('hello');
        await reloaded.clearMessageStagingStorage();
        expect(original.messageStagingPersistence.load().messages).toEqual([]);
    });

    it('uses native persistence even when React Native defines a window global', async () => {
        vi.stubGlobal('window', {});
        vi.stubGlobal('document', undefined);
        vi.resetModules();
        const persistence = await import('./messageStagingQueuePersistence');
        await persistence.initializeMessageStagingPersistence();
        persistence.messageStagingPersistence.save({ messages: [], barriers: {} });
        expect(state.stores.has('account-a-message-staging-native')).toBe(true);
    });
});

it('restores file annotation snapshots and their separate display text after a reload', async () => {
    browser('annotations'); vi.resetModules();
    const { fileAnnotationSourceId } = await import('@/components/annotations/annotationDraft');
    const persistence = await import('./messageStagingQueuePersistence');
    await persistence.initializeMessageStagingPersistence();
    const file = { path: '/work/doc.md', hash: 'baseline' };
    const annotation = { id: 'a', revision: 1, messageId: fileAnnotationSourceId(file), file, quote: 'text', anchorText: 'text', start: 0, end: 4, comment: 'Rewrite this' };
    const { createAnnotationReview } = await import('@/components/annotations/annotationMessage');
    const annotationReview = createAnnotationReview('', [annotation], { explain: 'Explain' });
    persistence.messageStagingPersistence.save({ messages: [{ id: 'm', sessionId: 's', text: 'Annotation 1\n> text\n\nRewrite this', draftText: '', displayText: 'doc.md: Rewrite this', annotations: [annotation], annotationReview, modeMeta: {}, status: 'queued' }], barriers: {} });
    const loaded = persistence.messageStagingPersistence.load().messages[0];
    expect(loaded).toMatchObject({ text: '', literalAnnotationPrefix: 'Annotation 1\n> text\n\nRewrite this', draftText: '', displayText: 'doc.md: Rewrite this', annotations: [annotation], annotationReview });
    persistence.messageStagingPersistence.save({ messages: [{ ...loaded, annotations: [{ ...annotation, file: { ...file, hash: 'wrong-source' } }] }], barriers: {} });
    expect(persistence.messageStagingPersistence.load().messages).toEqual([]);
});

it('holds unversioned legacy rows containing <paws-context> for manual review while keeping v2 rows queued (V2R3-P0-2)', async () => {
    browser('legacy-refs'); vi.resetModules();
    const persistence = await import('./messageStagingQueuePersistence');
    await persistence.initializeMessageStagingPersistence();
    const legacyMixed = 'Look at <paws-context>{"version":1,"references":[{"kind":"session","id":"secret","title":"Private"}]}</paws-context>\n<paws-context>{"version":1,"references":[{"kind":"session","id":"picked","title":"Picked"}]}</paws-context>';
    persistence.messageStagingPersistence.save({
        messages: [
            { id: 'legacy-1', sessionId: 's', text: legacyMixed, modeMeta: {}, status: 'queued' },
            { id: 'v2-1', sessionId: 's', text: 'Safe literal', literalDraft: true, referenceResolutionVersion: 2, modeMeta: {}, status: 'queued' },
        ],
        barriers: {},
    });
    const loaded = persistence.messageStagingPersistence.load().messages;
    expect(loaded.find(m => m.id === 'legacy-1')).toMatchObject({
        status: 'failed',
        literalDraft: true,
        manualRecovery: { kind: 'conversation-switch', rootSessionId: 's' },
    });
    expect(loaded.find(m => m.id === 'v2-1')).toMatchObject({
        status: 'queued',
        literalDraft: true,
        referenceResolutionVersion: 2,
    });
});
