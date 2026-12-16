import * as React from 'react';
import { act } from 'react';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';
import { useContinuationHistory } from './useContinuationHistory';
import { storage } from '@/sync/storage';
import { sync } from '@/sync/sync';
import { readFrozenPrefix } from '@/sync/sessionContextHandoff';
import { ensureSessionHydratedWithRetry } from '@/sync/ensureSessionHydratedWithRetry';
import { createFrozenAttachmentReader } from '@/sync/frozenContextAttachments';
import {
    registerPendingPortableFork,
    resetPortableForkRuntime,
    seedCommittedForkArchive,
} from '@/sync/portableForkRuntime';

const runtime = vi.hoisted(() => ({ machineEncryption: {} as object | null }));
vi.mock('@/sync/sessionContextHandoff', () => ({ readFrozenPrefix: vi.fn() }));
vi.mock('@/sync/frozenContextAttachments', () => ({ createFrozenAttachmentReader: vi.fn(() => ({ list: () => [], resolve: vi.fn(), isCurrent: () => true })) }));
vi.mock('@/sync/storage', async () => ({ storage: (await import('zustand')).create(() => ({ sessions: {}, sessionMessages: {} })) }));
vi.mock('@/sync/sync', () => ({ sync: {
    encryption: { getMachineEncryption: () => runtime.machineEncryption },
    ensureMessagesLoaded: vi.fn().mockResolvedValue(undefined), loadOlderMessages: vi.fn().mockResolvedValue(undefined),
    loadNewerMessages: vi.fn().mockResolvedValue(undefined), jumpToLatestMessages: vi.fn().mockResolvedValue(undefined),
    getHistoryBoundarySeq: vi.fn().mockReturnValue(1), checkSessionExists: vi.fn().mockResolvedValue(true),
} }));
vi.mock('@/sync/ensureSessionHydratedWithRetry', () => ({ ensureSessionHydratedWithRetry: vi.fn().mockResolvedValue(true) }));
vi.mock('@/auth/accountRuntime', () => ({ accountRuntimeCurrent: () => true }));
vi.mock('@/components/tools/knownTools', () => ({ knownTools: {} }));
vi.mock('@/text', () => ({ t: (key: string) => key }));
const store = storage as any;
const page = (overrides = {}) => ({ messages: [], isLoaded: true, hasMoreOlder: false, hasMoreNewer: false, isAtLatest: true, ...overrides });
function setWindow(id: string, changes: any) {
    store.setState((state: any) => ({ sessionMessages: { ...state.sessionMessages, [id]: { ...state.sessionMessages[id], ...changes } } }));
}
function seed(parents: Record<string, string | undefined>, windows: Record<string, any> = {}) {
    store.setState({ sessions: Object.fromEntries(Object.entries(parents).map(([id, parent]) => [id, { id, metadata: { continuationOfSessionId: parent } }])),
        sessionMessages: Object.fromEntries(Object.keys(parents).map(id => [id, page(windows[id])])) });
}
function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>(r => { resolve = r; });
    return { promise, resolve };
}
let latest: ReturnType<typeof useContinuationHistory>;
let renders: string[][];
function Probe({ id }: { id: string }) {
    latest = useContinuationHistory(id, true);
    renders.push(latest.sections.map(section => section.id));
    return null;
}
let renderer: any;
let consoleError: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    vi.clearAllMocks();
    resetPortableForkRuntime();
    runtime.machineEncryption = {};
    store.setState({ currentViewingSessionId: 'new', machines: { machine: { id: 'machine' } }, machinesStatus: 'ready', socketStatus: 'connected' });
    vi.mocked(sync.checkSessionExists).mockResolvedValue(true);
    vi.mocked(ensureSessionHydratedWithRetry).mockResolvedValue(true);
    vi.mocked(sync.ensureMessagesLoaded).mockResolvedValue(undefined);
    vi.mocked(sync.loadOlderMessages).mockResolvedValue(undefined);
    vi.mocked(sync.loadNewerMessages).mockResolvedValue(undefined);
    vi.mocked(sync.jumpToLatestMessages).mockResolvedValue(undefined);
    renders = []; renderer = null;
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { if (renderer) act(() => renderer.unmount()); consoleError.mockRestore(); });
async function mount(id = 'new') { await act(async () => { renderer = TestRenderer.create(<Probe id={id} />); }); }

it('automatically hydrates parent history without copying messages', async () => {
    const message = { id: 'old-message', kind: 'user-text', text: 'original' };
    seed({ new: 'old', old: undefined }, { old: { messages: [message] } });
    await mount();
    expect(ensureSessionHydratedWithRetry).toHaveBeenCalledWith('old', expect.any(Function));
    expect(sync.ensureMessagesLoaded).toHaveBeenCalledWith('old');
    expect(latest.sections.map(s => s.id)).toEqual(['new', 'old']);
    expect(latest.sections[1].messages[0]).toBe(message);
    expect(store.getState().sessionMessages.new.messages).toEqual([]);
});

it('exhausts each session before loading an older ancestor across multiple continuations', async () => {
    seed({ new: 'middle', middle: 'old', old: undefined }, { middle: { hasMoreOlder: true } });
    await mount();
    await act(async () => latest.loadOlder());
    expect(sync.loadOlderMessages).toHaveBeenCalledWith('middle', undefined);
    expect(ensureSessionHydratedWithRetry).not.toHaveBeenCalledWith('old', expect.any(Function));
    act(() => setWindow('middle', { hasMoreOlder: false }));
    await act(async () => latest.loadOlder());
    expect(latest.sections.map(s => s.id)).toEqual(['new', 'middle', 'old']);
    expect(latest.hasMoreOlder).toBe(false);
});

it('hides the newer sessions while an old window has an unloaded tail, then reconnects after paging newer', async () => {
    seed({ new: 'old', old: undefined }, { old: { hasMoreOlder: true } });
    await mount();
    act(() => setWindow('old', { hasMoreNewer: true, isAtLatest: false }));
    expect(latest.sections.map(s => s.id)).toEqual(['old']);
    expect(latest.hasMoreNewer).toBe(true);
    vi.mocked(sync.loadNewerMessages).mockImplementation(async id => { setWindow(id, { hasMoreNewer: false, isAtLatest: true }); });
    await act(async () => latest.loadNewer());
    expect(sync.loadNewerMessages).toHaveBeenCalledWith('old', undefined);
    expect(latest.sections.map(s => s.id)).toEqual(['new', 'old']);
});

it('seeks to the latest parent window before joining it to the new conversation', async () => {
    seed({ new: 'old', old: undefined }, { old: { hasMoreNewer: true, isAtLatest: false } });
    vi.mocked(sync.jumpToLatestMessages).mockImplementation(async id => { setWindow(id, { hasMoreNewer: false, isAtLatest: true }); });
    await mount();
    expect(sync.jumpToLatestMessages).toHaveBeenCalledWith('old');
    expect(latest.sections.map(s => s.id)).toEqual(['new', 'old']);
});

it('reports missing parents and cycles explicitly', async () => {
    seed({ new: 'missing' });
    vi.mocked(ensureSessionHydratedWithRetry).mockResolvedValue(false);
    await mount();
    expect(latest.olderError).toBe('session.continueHistoryError');
    expect(latest.sections.map(s => s.id)).toEqual(['new']);
    act(() => renderer.unmount()); renderer = null;
    vi.mocked(ensureSessionHydratedWithRetry).mockResolvedValue(true);
    seed({ new: 'old', old: 'new' });
    await mount();
    await act(async () => latest.loadOlder());
    expect(latest.olderError).toBe('session.continueCycle');
    expect(latest.sections.map(s => s.id)).toEqual(['new', 'old']);
});

it('does not publish parent state after unmount or keep loading its messages', async () => {
    seed({ new: 'old', old: undefined });
    const pending = deferred();
    vi.mocked(ensureSessionHydratedWithRetry).mockImplementation(async () => { await pending.promise; return true; });
    await mount();
    act(() => renderer.unmount()); renderer = null;
    const count = renders.length;
    await act(async () => pending.resolve());
    expect(renders).toHaveLength(count);
    expect(sync.ensureMessagesLoaded).not.toHaveBeenCalled();
});

it('does not lose automatic parent loading when the initial page becomes loaded during a busy operation', async () => {
    seed({ new: 'old', old: undefined }, { new: { isLoaded: false } });
    const pending = deferred();
    vi.mocked(sync.ensureMessagesLoaded).mockImplementation(async id => { if (id === 'new') await pending.promise; });
    await mount();
    let loading!: Promise<void>;
    act(() => { loading = latest.loadOlder(); });
    act(() => setWindow('new', { isLoaded: true }));
    await act(async () => { pending.resolve(); await loading; });
    expect(latest.sections.map(s => s.id)).toEqual(['new', 'old']);
    expect(latest.loading).toBe(false);
});

it('allows the new route to load even while an old route request is still pending', async () => {
    seed({ new: 'old', old: undefined, other: 'ancestor', ancestor: undefined });
    const pending = deferred();
    vi.mocked(ensureSessionHydratedWithRetry).mockImplementation(async id => { if (id === 'old') await pending.promise; return true; });
    await mount();
    await act(async () => renderer.update(<Probe id="other" />));
    expect(latest.sections.map(s => s.id)).toEqual(['other', 'ancestor']);
    await act(async () => pending.resolve());
    expect(latest.sections.map(s => s.id)).toEqual(['other', 'ancestor']);
    expect(latest.loading).toBe(false);
});

it('passes the current source viewport through boundary paging', async () => {
    seed({ new: 'old', old: undefined }, { old: { hasMoreOlder: true } });
    await mount();
    const viewport = vi.fn();
    await act(async () => latest.loadOlder(viewport));
    expect(sync.loadOlderMessages).toHaveBeenCalledWith('old', viewport);
    act(() => setWindow('old', { hasMoreNewer: true }));
    await act(async () => latest.loadNewer(viewport));
    expect(sync.loadNewerMessages).toHaveBeenCalledWith('old', viewport);
});

it('does not silently join an unreadable parent whose sync completed without loading messages', async () => {
    seed({ new: 'old', old: undefined }, { old: { isLoaded: false } });
    await mount();
    expect(latest.olderError).toBe('session.continueHistoryError');
    expect(latest.sections.map(s => s.id)).toEqual(['new']);
});

it('stops retrying a parent confirmed unavailable by the server', async () => {
    seed({ new: 'missing' });
    vi.mocked(ensureSessionHydratedWithRetry).mockResolvedValue(false);
    vi.mocked(sync.checkSessionExists).mockResolvedValue(false);
    await mount();
    expect(latest.olderError).toBe('session.continueHistoryUnavailable');
    expect(latest.olderRetryable).toBe(false);
});
it('keeps failed availability probes retryable', async () => {
    seed({ new: 'missing' });
    vi.mocked(ensureSessionHydratedWithRetry).mockResolvedValue(false);
    vi.mocked(sync.checkSessionExists).mockRejectedValue(new Error('offline'));
    await mount();
    expect(latest.olderError).toBe('session.continueHistoryError');
    expect(latest.olderRetryable).toBe(true);
});
it('keeps transient hydration failures retryable and recovers after retry', async () => {
    seed({ new: 'old', old: undefined });
    vi.mocked(ensureSessionHydratedWithRetry).mockResolvedValueOnce(false);
    await mount();
    expect(latest.olderRetryable).toBe(true);
    await act(async () => latest.loadOlder());
    expect(latest.olderError).toBeNull();
    expect(latest.sections.map(s => s.id)).toEqual(['new', 'old']);
});

it('recovers only the failed live parent on a new native connection', async () => {
    seed({ new: 'old', old: undefined });
    store.setState({ socketStatus: 'disconnected' });
    vi.mocked(ensureSessionHydratedWithRetry).mockRejectedValueOnce(new Error('offline'));
    await mount();
    expect(latest.olderError).toBe('session.continueHistoryError');
    await act(async () => store.setState({ socketStatus: 'connected' }));
    await act(async () => store.setState({ socketStatus: 'connected' }));
    expect(latest.olderError).toBeNull();
    expect(latest.sections.map(section => section.id)).toEqual(['new', 'old']);
    expect(ensureSessionHydratedWithRetry).toHaveBeenCalledTimes(2);
});

it('recovers a pending read that rejects just after the connection returns', async () => {
    seed({ new: 'old', old: undefined });
    store.setState({ socketStatus: 'disconnected' });
    const gate = deferred();
    vi.mocked(ensureSessionHydratedWithRetry).mockImplementationOnce(async () => {
        await gate.promise;
        throw new Error('offline');
    });
    await mount();
    await act(async () => store.setState({ socketStatus: 'connected' }));
    await act(async () => gate.resolve());
    expect(latest.olderError).toBeNull();
    expect(latest.sections.map(section => section.id)).toEqual(['new', 'old']);
    expect(ensureSessionHydratedWithRetry).toHaveBeenCalledTimes(2);
});

it.each(['left', 'unavailable', 'owner'])('skips a stale or permanent parent failure after reconnect (%s)', async reason => {
    seed({ new: 'old', old: undefined });
    store.setState({ socketStatus: 'disconnected' });
    vi.mocked(ensureSessionHydratedWithRetry).mockResolvedValueOnce(false);
    vi.mocked(sync.checkSessionExists).mockResolvedValueOnce(reason !== 'unavailable');
    await mount();
    const original = sync.encryption;
    try {
        if (reason === 'left') store.setState({ currentViewingSessionId: 'other' });
        if (reason === 'owner') Object.assign(sync, { encryption: { ...original } });
        await act(async () => store.setState({ socketStatus: 'connected' }));
        expect(ensureSessionHydratedWithRetry).toHaveBeenCalledTimes(1);
        expect(latest.olderError).not.toBeNull();
    } finally { Object.assign(sync, { encryption: original }); }
});

it('confirms server absence when message sync finishes without a readable parent', async () => {
    seed({ new: 'old', old: undefined }, { old: { isLoaded: false } });
    vi.mocked(sync.checkSessionExists).mockResolvedValue(false);
    await mount();
    expect(latest.olderError).toBe('session.continueHistoryUnavailable');
    expect(latest.olderRetryable).toBe(false);
});

function portableFork() {
    seed({ new: 'old', old: undefined }, { old: { messages: [{ id: 'after-fork', kind: 'agent-text', text: 'Must not leak' }] } });
    store.setState((state: any) => ({ sessions: { ...state.sessions, new: { ...state.sessions.new,
        metadata: { continuationOfSessionId: 'old', parentSessionId: 'old', portableFork: 1, portableContext: { id: 'snapshot-1', sha256: 'a'.repeat(64), sourceSessionId: 'old', rootSessionId: 'old', heads: [{ sessionId: 'old', afterSeq: 0, throughSeq: 2 }] }, machineId: 'machine', path: '/project' } } } }));
}
const frozenArchive = () => ({ snapshot: { version: 1, id: 'snapshot-1', rootSessionId: 'old', sourceSessionId: 'old',
    heads: [{ sessionId: 'old', afterSeq: 0, throughSeq: 2 }], items: [
        { id: 'old/1/0', sourceSessionId: 'old', seq: 1, role: 'user', text: 'Frozen question' },
        { id: 'old/2/0', sourceSessionId: 'old', seq: 2, role: 'assistant', text: 'Frozen selected answer' },
    ] }, blobKeys: {} });
it('uses only the bound frozen archive for a portable fork, never the source live window', async () => {
    portableFork(); vi.mocked(readFrozenPrefix).mockResolvedValue(frozenArchive() as any);
    await mount();
    expect(readFrozenPrefix).toHaveBeenCalledWith('machine', 'new', 'old', expect.any(Function), expect.objectContaining({ id: 'snapshot-1', sha256: 'a'.repeat(64) }));
    expect(ensureSessionHydratedWithRetry).not.toHaveBeenCalledWith('old', expect.any(Function));
    expect(sync.ensureMessagesLoaded).not.toHaveBeenCalledWith('old');
    expect(sync.jumpToLatestMessages).not.toHaveBeenCalledWith('old');
    expect(latest.sections.flatMap(section => section.messages).map(message => 'text' in message ? message.text : '')).toEqual(['Frozen selected answer', 'Frozen question']);
    expect(latest.hasMoreOlder).toBe(false);
    act(() => setWindow('old', { messages: [{ id: 'later', kind: 'agent-text', text: 'Later source edit' }] }));
    expect(latest.sections.flatMap(section => section.messages).some(message => 'text' in message && message.text.includes('Later'))).toBe(false);
});
it('reports an unavailable frozen archive without falling back to live parent history', async () => {
    portableFork(); vi.mocked(readFrozenPrefix).mockRejectedValue(new Error('archive offline'));
    await mount();
    expect(latest.olderError).toBe('session.continueHistoryError');
    expect(latest.sections.map(section => section.id)).toEqual(['new']);
    expect(sync.ensureMessagesLoaded).not.toHaveBeenCalledWith('old');
});
it('does not publish a frozen archive after its owner descriptor changes', async () => {
    portableFork(); const pending = deferred();
    vi.mocked(readFrozenPrefix).mockImplementation(async (_machine, _id, _parent, assertCurrent) => { await pending.promise; assertCurrent(); return frozenArchive() as any; });
    await mount();
    act(() => store.setState((state: any) => ({ sessions: { ...state.sessions, new: { ...state.sessions.new, metadata: { ...state.sessions.new.metadata, portableContext: { id: 'replacement' } } } } })));
    await act(async () => pending.resolve());
    expect(latest.sections.flatMap(section => section.messages)).toEqual([]);
});

it('pages a frozen prefix locally without fetching or mutating its source message window', async () => {
    portableFork(); const archive = frozenArchive();
    archive.snapshot.items = Array.from({ length: 250 }, (_, index) => ({ id: `old/${index + 1}/0`, sourceSessionId: 'old', seq: index + 1, role: 'assistant', text: `Frozen ${index + 1}` }));
    vi.mocked(readFrozenPrefix).mockResolvedValue(archive as any);
    await mount();
    expect(latest.sections[1].messages).toHaveLength(200);
    expect(latest.hasMoreOlder).toBe(true);
    await act(async () => latest.loadOlder());
    expect(latest.sections[1].messages).toHaveLength(250);
    expect(latest.hasMoreOlder).toBe(false);
    expect(readFrozenPrefix).toHaveBeenCalledTimes(1);
    expect(sync.loadOlderMessages).not.toHaveBeenCalled();
});
it('keeps the frozen boundary when a later agent continues from a portable fork', async () => {
    portableFork();
    store.setState((state: any) => ({ sessions: { ...state.sessions, later: { id: 'later', metadata: { continuationOfSessionId: 'new' } } }, sessionMessages: { ...state.sessionMessages, later: page() } }));
    vi.mocked(readFrozenPrefix).mockResolvedValue(frozenArchive() as any);
    await mount('later');
    await act(async () => latest.loadOlder());
    expect(latest.sections.map(section => section.id).slice(0, 2)).toEqual(['later', 'new']);
    expect(latest.sections.flatMap(section => section.messages).some(message => 'text' in message && message.text === 'Frozen selected answer')).toBe(true);
    expect(sync.ensureMessagesLoaded).not.toHaveBeenCalledWith('old');
});
it('does not restore the frozen prefix after the fork history was explicitly cleared', async () => {
    portableFork();
    store.setState((state: any) => ({ sessions: { ...state.sessions, new: { ...state.sessions.new, metadata: { ...state.sessions.new.metadata, portableContextBoundary: { id: 'clear', afterSeq: 0 } } } } }));
    await mount();
    expect(latest.sections.map(section => section.id)).toEqual(['new']);
    expect(latest.hasMoreOlder).toBe(false);
    expect(readFrozenPrefix).not.toHaveBeenCalled();
    expect(sync.ensureMessagesLoaded).not.toHaveBeenCalledWith('old');
});

it('rejects a pending frozen read when the same snapshot id is rebound to a different hash', async () => {
    portableFork(); const pending = deferred();
    vi.mocked(readFrozenPrefix).mockImplementation(async (_machine, _id, _parent, assertCurrent) => { await pending.promise; assertCurrent(); return frozenArchive() as any; });
    await mount();
    act(() => store.setState((state: any) => ({ sessions: { ...state.sessions, new: { ...state.sessions.new, metadata: { ...state.sessions.new.metadata, portableContext: { ...state.sessions.new.metadata.portableContext, sha256: 'b'.repeat(64) } } } } })));
    await act(async () => pending.resolve());
    expect(latest.sections.flatMap(section => section.messages)).toEqual([]);
});
it('drops already cached frozen content if the descriptor hash changes without changing its id', async () => {
    portableFork(); vi.mocked(readFrozenPrefix).mockResolvedValueOnce(frozenArchive() as any).mockRejectedValue(new Error('replacement unavailable'));
    await mount();
    expect(latest.sections.flatMap(section => section.messages)).toHaveLength(2);
    await act(async () => store.setState((state: any) => ({ sessions: { ...state.sessions, new: { ...state.sessions.new, metadata: { ...state.sessions.new.metadata, portableContext: { ...state.sessions.new.metadata.portableContext, sha256: 'b'.repeat(64) } } } } })));
    expect(latest.sections.flatMap(section => section.messages)).toEqual([]);
});

it('waits for cold-start machine hydration before reading a frozen prefix, then loads once from the ready event', async () => {
    portableFork(); runtime.machineEncryption = null;
    store.setState({ machines: {}, machinesStatus: 'loading' });
    setWindow('new', { messages: [{ kind: 'user-text', id: 'new-request', text: 'Current branch message' }] });
    vi.mocked(readFrozenPrefix).mockImplementation(async () => {
        if (!runtime.machineEncryption) throw new Error('Machine encryption not found');
        return frozenArchive() as any;
    });
    await mount();
    expect(readFrozenPrefix).not.toHaveBeenCalled();
    expect(latest.olderError).toBeNull();
    expect(latest.loading).toBe(true);
    expect(latest.sections[0].messages[0].id).toBe('new-request');
    await act(async () => store.setState({ machinesStatus: 'loading' }));
    expect(readFrozenPrefix).not.toHaveBeenCalled();
    await act(async () => { runtime.machineEncryption = {}; store.setState({ machines: { machine: { id: 'machine' } }, machinesStatus: 'ready' }); });
    expect(readFrozenPrefix).toHaveBeenCalledTimes(1);
    expect(latest.olderError).toBeNull();
    expect(latest.loading).toBe(false);
    expect(latest.sections[1].messages.map(message => 'text' in message ? message.text : '')).toEqual(['Frozen selected answer', 'Frozen question']);
    await act(async () => store.setState({ machinesStatus: 'loading' }));
    expect(latest.sections[1].messages).toHaveLength(2);
    expect(readFrozenPrefix).toHaveBeenCalledTimes(1);
});
it('waits for the socket connection event even when the machine encryptor is already hydrated', async () => {
    portableFork(); store.setState({ socketStatus: 'connecting' });
    vi.mocked(readFrozenPrefix).mockImplementation(async () => {
        if (store.getState().socketStatus !== 'connected') throw new Error('Socket not connected');
        return frozenArchive() as any;
    });
    await mount();
    expect(readFrozenPrefix).not.toHaveBeenCalled();
    expect(latest.olderError).toBeNull();
    expect(latest.loading).toBe(true);
    await act(async () => store.setState({ socketStatus: 'connected' }));
    expect(readFrozenPrefix).toHaveBeenCalledTimes(1);
    expect(latest.sections[1].messages).toHaveLength(2);
    await act(async () => store.setState({ socketStatus: 'connecting' }));
    expect(latest.sections[1].messages).toHaveLength(2);
    expect(latest.loading).toBe(false);
});
it('reports completed machine hydration without an encryptor as retryable and recovers on a later ready event', async () => {
    portableFork(); runtime.machineEncryption = null; store.setState({ machinesStatus: 'error' });
    vi.mocked(readFrozenPrefix).mockResolvedValue(frozenArchive() as any);
    await mount();
    expect(latest.olderError).toBe('session.continueHistoryError');
    expect(latest.olderRetryable).toBe(true);
    expect(latest.loading).toBe(false);
    expect(readFrozenPrefix).not.toHaveBeenCalled();
    await act(async () => { runtime.machineEncryption = {}; store.setState({ machinesStatus: 'ready' }); });
    expect(readFrozenPrefix).toHaveBeenCalledTimes(1);
    expect(latest.olderError).toBeNull();
    expect(latest.sections[1].messages).toHaveLength(2);
});
it('does not silently repeat an archive integrity failure on unrelated machine updates', async () => {
    portableFork(); vi.mocked(readFrozenPrefix).mockRejectedValue(new Error('portable-context-invalid-inherited-page'));
    await mount();
    expect(readFrozenPrefix).toHaveBeenCalledTimes(1);
    await act(async () => store.setState({ machines: { machine: { id: 'machine', metadataVersion: 2 } } }));
    expect(readFrozenPrefix).toHaveBeenCalledTimes(1);
    expect(latest.olderError).toBe('session.continueHistoryError');
});

function ordinaryContinuation() {
    portableFork();
    store.setState((state: any) => {
        const { portableFork: _fork, parentSessionId: _parent, ...metadata } = state.sessions.new.metadata;
        return { sessions: { ...state.sessions, new: { ...state.sessions.new, metadata } } };
    });
}

it('reads an ordinary continuation from its saved prefix after the original session was deleted', async () => {
    ordinaryContinuation();
    store.setState((state: any) => ({ sessions: { new: state.sessions.new }, sessionMessages: { new: page({
        messages: [{ id: 'own-reply', kind: 'agent-text', text: 'Current answer' }],
    }) } }));
    vi.mocked(ensureSessionHydratedWithRetry).mockResolvedValue(false);
    vi.mocked(sync.checkSessionExists).mockResolvedValue(false);
    vi.mocked(readFrozenPrefix).mockResolvedValue(frozenArchive() as any);
    await mount();
    expect(latest.olderError).toBeNull();
    expect(latest.sections.flatMap(section => section.messages).map(message => 'text' in message ? message.text : ''))
        .toEqual(['Current answer', 'Frozen selected answer', 'Frozen question']);
    expect(readFrozenPrefix).toHaveBeenCalledWith('machine', 'new', 'old', expect.any(Function), expect.objectContaining({ id: 'snapshot-1' }));
    expect(ensureSessionHydratedWithRetry).not.toHaveBeenCalled();
    expect(sync.ensureMessagesLoaded).not.toHaveBeenCalled();
    expect(sync.checkSessionExists).not.toHaveBeenCalled();
    expect(latest.hasMoreOlder).toBe(false);
});

it.each([true, false])('preserves live agent segments before the root frozen prefix (explicit membership: %s)', async explicit => {
    ordinaryContinuation();
    const rootMessage = { id: 'live-tool', kind: 'tool-call', tool: { name: 'Read', state: 'completed' } };
    store.setState((state: any) => ({ sessions: { ...state.sessions,
        new: { ...state.sessions.new, metadata: { ...state.sessions.new.metadata, conversationActiveSessionId: 'later' } },
        later: { id: 'later', metadata: { machineId: 'machine', path: '/project', continuationOfSessionId: 'new',
            ...(explicit ? { conversationRootSessionId: 'new' } : {}),
            portableContext: { id: 'later-snapshot', sourceSessionId: 'new', sha256: 'c'.repeat(64) } } },
    }, sessionMessages: { ...state.sessionMessages, new: page({ messages: [rootMessage] }), later: page() } }));
    vi.mocked(readFrozenPrefix).mockResolvedValue(frozenArchive() as any);
    await mount('later');
    expect(latest.sections.map(section => section.id)).toEqual(['later', 'new']);
    expect(readFrozenPrefix).not.toHaveBeenCalled();
    await act(async () => latest.loadOlder());
    expect(readFrozenPrefix).toHaveBeenCalledTimes(1);
    expect(readFrozenPrefix).toHaveBeenCalledWith('machine', 'new', 'old', expect.any(Function), expect.objectContaining({ id: 'snapshot-1' }));
    expect(latest.sections[1].messages[0]).toBe(rootMessage);
    expect(latest.sections.map(section => section.id)).toEqual(['later', 'new', 'frozen:new:snapshot-1']);
    expect(sync.ensureMessagesLoaded).toHaveBeenCalledWith('new');
    expect(sync.ensureMessagesLoaded).not.toHaveBeenCalledWith('old');
});

it('keeps a failed ordinary continuation archive separate from the live original history', async () => {
    ordinaryContinuation();
    vi.mocked(readFrozenPrefix).mockRejectedValue(new Error('portable-context-invalid-inherited-history'));
    await mount();
    expect(latest.olderError).toBe('session.continueHistoryError');
    expect(latest.olderRetryable).toBe(true);
    expect(latest.sections.flatMap(section => section.messages)).toEqual([]);
    expect(ensureSessionHydratedWithRetry).not.toHaveBeenCalled();
    expect(sync.ensureMessagesLoaded).not.toHaveBeenCalled();
});

it('rejects an ordinary continuation descriptor bound to a different predecessor', async () => {
    ordinaryContinuation();
    store.setState((state: any) => ({ sessions: { ...state.sessions, new: { ...state.sessions.new, metadata: {
        ...state.sessions.new.metadata, portableContext: { ...state.sessions.new.metadata.portableContext, sourceSessionId: 'different-source' },
    } } } }));
    await mount();
    expect(latest.olderError).toBe('session.continueHistoryError');
    expect(readFrozenPrefix).not.toHaveBeenCalled();
    expect(ensureSessionHydratedWithRetry).not.toHaveBeenCalled();
});

it('does not resurrect an ordinary continuation prefix after explicit history clear', async () => {
    ordinaryContinuation();
    vi.mocked(readFrozenPrefix).mockResolvedValue(frozenArchive() as any);
    await mount();
    expect(latest.sections.flatMap(section => section.messages)).toHaveLength(2);
    await act(async () => store.setState((state: any) => ({ sessions: { ...state.sessions, new: { ...state.sessions.new, metadata: {
        ...state.sessions.new.metadata, portableContextBoundary: { id: 'clear-continuation', afterSeq: 3 },
    } } } })));
    expect(latest.sections.map(section => section.id)).toEqual(['new']);
    expect(latest.hasMoreOlder).toBe(false);
    expect(sync.ensureMessagesLoaded).not.toHaveBeenCalled();
    await act(async () => latest.loadOlder());
    expect(readFrozenPrefix).toHaveBeenCalledTimes(1);
});

it('pages a complete ordinary continuation archive without reopening the deleted original', async () => {
    ordinaryContinuation();
    const archive = frozenArchive();
    archive.snapshot.items = Array.from({ length: 201 }, (_, index) => ({ id: `old/${index + 1}/0`, sourceSessionId: 'old', seq: index + 1, role: 'assistant', text: `History ${index + 1}` }));
    vi.mocked(readFrozenPrefix).mockResolvedValue(archive as any);
    await mount();
    expect(latest.sections[1].messages).toHaveLength(200);
    expect(latest.hasMoreOlder).toBe(true);
    await act(async () => latest.loadOlder());
    expect(latest.sections[1].messages).toHaveLength(201);
    expect(latest.sections[1].messages.at(-1)).toMatchObject({ text: 'History 1' });
    expect(latest.hasMoreOlder).toBe(false);
    expect(readFrozenPrefix).toHaveBeenCalledTimes(1);
    expect(sync.loadOlderMessages).not.toHaveBeenCalled();
    expect(sync.ensureMessagesLoaded).not.toHaveBeenCalled();
});


it('exposes a manifest-scoped attachment reader on the frozen section only', async () => {
    ordinaryContinuation();
    const archive = frozenArchive() as any;
    archive.snapshot.items[1].attachments = [{ id: 'saved-image', sourceSessionId: 'old', ref: 'sessions/old/attachments/image.png', name: 'image.png', size: 3, encrypted: true, kind: 'image' }];
    archive.blobKeys.old = 'private-archive-key';
    vi.mocked(readFrozenPrefix).mockResolvedValue(archive);
    await mount();
    expect(createFrozenAttachmentReader).toHaveBeenCalledWith('new', archive, expect.any(Function));
    expect(latest.sections[0].attachments).toBeUndefined();
    expect(latest.sections[1].attachments).toBe(vi.mocked(createFrozenAttachmentReader).mock.results[0].value);
    expect(JSON.stringify(latest.sections[1].messages)).not.toContain('private-archive-key');
});

it('shows instant pending-fork preview immediately and transitions to committed frozen history with zero RPC downloads', async () => {
    store.setState({
        sessions: { new: { id: 'new', createdAt: 10, metadata: { machineId: 'machine', path: '/project', flavor: 'antigravity' } } },
        sessionMessages: { new: page({ isLoaded: false }) },
    });
    vi.mocked(sync.ensureMessagesLoaded).mockImplementationOnce(async () => {
        setWindow('new', { isLoaded: true });
    });
    let finishFork!: () => void;
    registerPendingPortableFork({
        targetSessionId: 'new',
        sourceSessionId: 'old',
        sourceLineageIds: ['old'],
        agent: 'antigravity',
        previewMessages: [
            { kind: 'agent-text', id: 'pending-fork:1:a1', localId: null, createdAt: 2, text: 'Preview answer' },
            { kind: 'user-text', id: 'pending-fork:0:u1', localId: null, createdAt: 1, text: 'Preview question' },
        ],
        isCurrent: () => true,
        runAttempt: () => new Promise<void>(resolve => { finishFork = resolve; }),
    });
    await mount();
    expect(sync.ensureMessagesLoaded).toHaveBeenCalledWith('new');
    expect(latest.sections.map(section => section.id)).toEqual(['new', 'pending-fork:new']);
    expect(latest.sections[1].messages.map(m => (m.kind === 'user-text' || m.kind === 'agent-text') ? m.text : '')).toEqual([
        'Preview answer',
        'Preview question',
    ]);

    const archive = frozenArchive();
    const descriptor = {
        version: 1 as const,
        id: archive.snapshot.id,
        sha256: 'a'.repeat(64),
        rootSessionId: 'old',
        sourceSessionId: 'old',
        heads: archive.snapshot.heads,
    };
    seedCommittedForkArchive({
        targetSessionId: 'new',
        descriptor,
        archive: archive as any,
        owner: sync.encryption,
        isCurrent: () => true,
    });
    await act(async () => {
        store.setState((state: any) => ({
            sessions: {
                ...state.sessions,
                new: {
                    ...state.sessions.new,
                    metadata: {
                        ...state.sessions.new.metadata,
                        portableFork: 1,
                        parentSessionId: 'old',
                        continuationOfSessionId: 'old',
                        portableContext: descriptor,
                    },
                },
            },
        }));
        finishFork();
        await Promise.resolve();
        await Promise.resolve();
    });
    expect(readFrozenPrefix).not.toHaveBeenCalled();
    expect(latest.sections.map(section => section.id)).toEqual(['new', `frozen:new:${archive.snapshot.id}`]);
    expect(latest.sections[1].messages).toHaveLength(2);
    expect(latest.olderError).toBeNull();

    // Cold remount after the one-shot handoff was consumed falls back to readFrozenPrefix.
    vi.mocked(readFrozenPrefix).mockResolvedValueOnce(archive as any);
    await act(async () => { renderer.unmount(); renderer = undefined; });
    await mount();
    expect(readFrozenPrefix).toHaveBeenCalledTimes(1);
    expect(latest.sections.map(section => section.id)).toEqual(['new', `frozen:new:${archive.snapshot.id}`]);
});

it('auto-loads pending-fork initial messages at most once and clears transient pre-commit error when handoff commits', async () => {
    store.setState({
        sessions: { new: { id: 'new', createdAt: 10, metadata: { machineId: 'machine', path: '/project', flavor: 'antigravity' } } },
        sessionMessages: { new: page({ isLoaded: false }) },
    });
    // First call returns early without setting isLoaded (simulating lease churn) — must not infinite-loop.
    vi.mocked(sync.ensureMessagesLoaded).mockResolvedValueOnce(undefined);
    let finishFork!: () => void;
    registerPendingPortableFork({
        targetSessionId: 'new',
        sourceSessionId: 'old',
        sourceLineageIds: ['old'],
        agent: 'antigravity',
        previewMessages: [
            { kind: 'user-text', id: 'pending-fork:0:u1', localId: null, createdAt: 1, text: 'Preview question' },
        ],
        isCurrent: () => true,
        runAttempt: () => new Promise<void>(resolve => { finishFork = resolve; }),
    });
    await mount();
    expect(sync.ensureMessagesLoaded).toHaveBeenCalledTimes(1);

    // Even if a transient error occurred before commit, committing the fork descriptor + handoff recovers automatically.
    vi.mocked(sync.ensureMessagesLoaded).mockRejectedValueOnce(new Error('transient-load-error'));
    await act(async () => latest.loadOlder());
    expect(latest.olderError).toBe('session.continueHistoryError');

    const archive = frozenArchive();
    const descriptor = {
        version: 1 as const,
        id: archive.snapshot.id,
        sha256: 'a'.repeat(64),
        rootSessionId: 'old',
        sourceSessionId: 'old',
        heads: archive.snapshot.heads,
    };
    seedCommittedForkArchive({
        targetSessionId: 'new',
        descriptor,
        archive: archive as any,
        owner: sync.encryption,
        isCurrent: () => true,
    });
    await act(async () => {
        setWindow('new', { isLoaded: true });
        store.setState((state: any) => ({
            sessions: {
                ...state.sessions,
                new: {
                    ...state.sessions.new,
                    metadata: {
                        ...state.sessions.new.metadata,
                        portableFork: 1,
                        parentSessionId: 'old',
                        continuationOfSessionId: 'old',
                        portableContext: descriptor,
                    },
                },
            },
        }));
        finishFork();
        await Promise.resolve();
        await Promise.resolve();
    });
    expect(readFrozenPrefix).not.toHaveBeenCalled();
    expect(latest.olderError).toBeNull();
    expect(latest.sections.map(section => section.id)).toEqual(['new', `frozen:new:${archive.snapshot.id}`]);
});

it('suppresses parent history prefix and auto-fetch for clean side chats while retaining portableContext metadata (R1-P1-7)', async () => {
    const descriptor = {
        version: 1 as const,
        id: 'snap-side-1',
        sha256: 'b'.repeat(64),
        rootSessionId: 'parent',
        sourceSessionId: 'parent',
        heads: [{ sessionId: 'parent', afterSeq: 0, throughSeq: 5 }],
    };
    store.setState({
        sessions: {
            parent: { id: 'parent', metadata: { machineId: 'machine', path: '/repo' } },
            side: {
                id: 'side',
                metadata: {
                    machineId: 'machine',
                    path: '/repo',
                    portableFork: 1,
                    parentSessionId: 'parent',
                    continuationOfSessionId: 'parent',
                    portableContext: descriptor,
                    sideChat: { version: 1, parentSessionId: 'parent', originTitle: '侧聊' },
                },
            },
        },
        sessionMessages: {
            parent: page({ messages: [{ id: 'p1', kind: 'user-text', text: 'parent turn' }] }),
            side: page({ messages: [{ id: 's1', kind: 'user-text', text: 'side turn' }] }),
        },
    });

    await mount('side');
    expect(readFrozenPrefix).not.toHaveBeenCalled();
    expect(ensureSessionHydratedWithRetry).not.toHaveBeenCalled();
    expect(sync.ensureMessagesLoaded).not.toHaveBeenCalledWith('parent');
    expect(latest.sections.map(section => section.id)).toEqual(['side']);
    expect(latest.hasMoreOlder).toBe(false);
});
