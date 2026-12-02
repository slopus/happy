import * as React from 'react';
import { act } from 'react';
// @ts-expect-error react-test-renderer has no declarations.
import TestRenderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
    verifyMotion: vi.fn(), rightPanelAvailable: true,
    machineReady: true, socket: 'connecting', uiOpen: true, uiTabs: ['/work/方案.md'], session: { metadata: { path: '/work', machineId: 'machine' }, agentState: { turnStatus: { status: 'completed', turnId: 'initial', updatedAt: 1 } } },
    reads: vi.fn(), writes: vi.fn(), artifacts: vi.fn(), persisted: {} as Record<string, unknown>, references: {} as Record<string, { path: string; hash: string; quote?: string } | null>, current: true, sessionLoaded: true,
}));
vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('@/hooks/useDesktopWorkspaceLayout', () => ({ useDesktopWorkspaceLayout: () => ({ rightPanelAvailable: mocks.rightPanelAvailable }) }));
vi.mock('@/components/motionWorkbench/verifyMotionProjectAccess', () => ({ verifyMotionProjectAccess: mocks.verifyMotion }));
vi.mock('@/sync/storage', () => ({ useMachine: () => mocks.machineReady ? { metadata: {} } : null, useSession: () => mocks.sessionLoaded ? mocks.session : null, useSocketStatus: () => ({ status: mocks.socket }) }));
vi.mock('@/auth/accountRuntime', () => ({ accountRuntimeCurrent: () => mocks.current, getRuntimeAccountSelection: () => ({ key: 'account' }) }));
vi.mock('@/sync/serverConfig', () => ({ getServerUrl: () => 'https://fixture.test' }));
vi.mock('@/sync/persistence', () => ({
    loadWorkspaceVersionOperations: () => ({}), saveWorkspaceVersionOperations: vi.fn(),
    loadFileWorkspaceUI: () => ({ tabs: mocks.uiTabs, active: mocks.uiTabs[0], open: mocks.uiOpen, width: 430 }), saveFileWorkspaceUI: vi.fn(),
    loadFileWorkspaceReference: (scope: string) => mocks.references[scope] ?? null,
    saveFileWorkspaceReference: (scope: string, value: any) => { mocks.references[scope] = structuredClone(value); },
    loadFileWorkspaceDrafts: () => mocks.persisted,
    saveFileWorkspaceDrafts: (_scope: string, value: any) => { mocks.persisted = structuredClone(value); return true; },
}));
vi.mock('@/sync/artifactWorkspace', () => ({ artifactRequest: (...args: any[]) => mocks.artifacts(...args), artifactInvalidations: () => [] }));
vi.mock('@/modal', () => ({ Modal: { alert: vi.fn() } }));
vi.mock('@/text', () => ({ t: (key: string) => key }));
vi.mock('./fileIO', () => ({ readWorkspaceText: (...args: any[]) => mocks.reads(...args), writeWorkspaceText: (...args: any[]) => mocks.writes(...args) }));
import { SessionFileWorkspaceProvider } from './SessionFileWorkspaceProvider';
import { useFileWorkspace, type FileWorkspaceContextValue } from './context';
let value: FileWorkspaceContextValue;
function Probe() { value = useFileWorkspace()!; return null; }
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
function node() { return <SessionFileWorkspaceProvider sessionId="session"><Probe /></SessionFileWorkspaceProvider>; }
beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.machineReady = true; mocks.socket = 'connecting'; mocks.uiOpen = true; mocks.uiTabs = ['/work/方案.md']; mocks.current = true; mocks.sessionLoaded = true; mocks.session.metadata.path = '/work'; mocks.session.agentState.turnStatus = { status: 'completed', turnId: 'initial', updatedAt: 1 };
    mocks.persisted = {}; mocks.references = {}; mocks.reads.mockReset().mockResolvedValue({ content: '# Base', hash: 'base' }); mocks.writes.mockReset().mockResolvedValue({ hash: 'saved' });
    mocks.artifacts.mockReset().mockResolvedValue([]);
    mocks.rightPanelAvailable = true;
    mocks.verifyMotion.mockReset().mockRejectedValue(new Error('fileWorkspace.rootUnavailable'));
});
describe('workspace owner in real session lifecycle', () => {
    it('waits for machine hydration before restoring cached Task files', async () => {
        mocks.socket = 'connected'; mocks.machineReady = false; mocks.uiTabs = ['/archive/task/result.md'];
        const binding = { root: '/archive/task', scope: 'task', machineId: 'machine', readBytes: vi.fn(), readText: vi.fn(async () => ({ content: '# Ready', hash: 'ready' })), writeText: vi.fn() };
        const render = () => <SessionFileWorkspaceProvider sessionId="" binding={binding}><Probe /></SessionFileWorkspaceProvider>;
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(render()); await tick(); });
        try {
            expect(binding.readText).not.toHaveBeenCalled();
            mocks.machineReady = true;
            await act(async () => { renderer.update(render()); await tick(); });
            expect(binding.readText).toHaveBeenCalledTimes(1);
            expect(value.snapshot.documents['/archive/task/result.md'].content).toBe('# Ready');
        } finally { await act(async () => { renderer.unmount(); await tick(); }); }
    });

    it.each([true, false])('does not refresh Task files when entering a different completed history (already hydrated: %s)', async hydrated => {
        mocks.socket = 'connected'; mocks.uiTabs = ['/archive/task/demo.html'];
        const binding = { root: '/archive/task', scope: 'task', machineId: 'machine', readBytes: vi.fn(), readText: vi.fn(async () => ({ content: '<button>1</button>', hash: 'same' })), writeText: vi.fn() };
        const render = (id: string) => <SessionFileWorkspaceProvider sessionId={id} binding={binding}><Probe /></SessionFileWorkspaceProvider>;
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(render('history-one')); await tick(); });
        try {
            const revision = value.snapshot.documents['/archive/task/demo.html'].revision;
            mocks.sessionLoaded = hydrated;
            mocks.session.agentState.turnStatus = { status: 'completed', turnId: 'other-historical-turn', updatedAt: 100 };
            await act(async () => { renderer.update(render('history-two')); await tick(); });
            if (!hydrated) { mocks.sessionLoaded = true; await act(async () => { renderer.update(render('history-two')); await tick(); }); }
            expect(binding.readText).toHaveBeenCalledTimes(1);
            expect(value.snapshot.documents['/archive/task/demo.html'].revision).toBe(revision);
            mocks.session.agentState.turnStatus = { status: 'completed', turnId: 'actually-new-turn', updatedAt: 200 };
            await act(async () => { renderer.update(render('history-two')); await tick(); });
            expect(binding.readText).toHaveBeenCalledTimes(2);
        } finally { await act(async () => { renderer.unmount(); await tick(); }); }
    });
    it('preserves the Task file, draft and reading width while switching or creating conversations', async () => {
        mocks.socket = 'connected'; mocks.uiTabs = ['/archive/task/result.md'];
        const binding = { root: '/archive/task', scope: 'goal-task-1', machineId: 'machine',
            readBytes: vi.fn(), readText: vi.fn(async () => ({ content: '# Delivery', hash: 'first', fileRevision: 'version-one' })), writeText: vi.fn() };
        const taskNode = (sessionId: string) => <SessionFileWorkspaceProvider sessionId={sessionId} binding={binding}><Probe /></SessionFileWorkspaceProvider>;
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(taskNode('discussion-one')); await tick(); });
        try {
            const controller = value.controller;
            expect(value.chatWidthCustomized).toBe(false);
            await act(async () => { controller.edit('/archive/task/result.md', '# My unsaved review'); value.setChatWidth(390); value.setReference({ path: '/archive/task/result.md', hash: 'first' }); await tick(); });
            await act(async () => { renderer.update(taskNode('discussion-two')); await tick(); });
            expect(value.controller).toBe(controller);
            expect(value.sessionId).toBe('discussion-two');
            expect(value.snapshot).toMatchObject({ active: '/archive/task/result.md', open: true, documents: { '/archive/task/result.md': { draft: '# My unsaved review', fileRevision: 'version-one' } } });
            expect(value.chatWidth).toBe(390);
            expect(value.chatWidthCustomized).toBe(true);
            expect(value.reference?.path).toBe('/archive/task/result.md');
            expect(binding.readText).toHaveBeenCalledTimes(1);
            expect(mocks.reads).not.toHaveBeenCalled();
        } finally { await act(async () => { renderer.unmount(); await tick(); }); }
    });
    it('reads a real archive binding without version discovery and blocks save and restore', async () => {
        mocks.socket = 'connected'; mocks.uiTabs = ['/archive/task/result.md'];
        const binding = { root: '/archive/task', scope: 'readonly-task', machineId: 'machine', readOnly: true,
            readBytes: vi.fn(), readText: vi.fn(async () => ({ content: '# Original', hash: 'original' })), writeText: vi.fn() };
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionFileWorkspaceProvider sessionId="" binding={binding}><Probe /></SessionFileWorkspaceProvider>); await tick(); });
        try {
            expect(value.readOnly).toBe(true);
            expect(value.snapshot.documents['/archive/task/result.md'].content).toBe('# Original');
            expect(mocks.artifacts).not.toHaveBeenCalled();
            await act(async () => { value.controller.edit('/archive/task/result.md', '# Attempted'); await value.controller.save('/archive/task/result.md'); await tick(); });
            expect(binding.writeText).not.toHaveBeenCalled();
            expect(await value.restoreVersion('/archive/task/result.md')).toBe(false);
            expect(mocks.artifacts).not.toHaveBeenCalled();
        } finally { await act(async () => { renderer.unmount(); await tick(); }); }
    });
    it('renders file content while version discovery is still waiting', async () => {
        mocks.socket = 'connected';
        mocks.artifacts.mockReturnValue(new Promise(() => {}));
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(node()); await tick(); });
        try {
            expect(value.snapshot.documents['/work/方案.md']).toMatchObject({ phase: 'ready', content: '# Base' });
            expect(mocks.reads).toHaveBeenCalledTimes(1);
            expect(mocks.artifacts).toHaveBeenCalled();
        } finally {
            await act(async () => { renderer.unmount(); await tick(); });
        }
    });
    it('reports a missing file immediately without querying version history', async () => {
        mocks.socket = 'connected';
        mocks.artifacts.mockReturnValue(new Promise(() => {}));
        mocks.reads.mockRejectedValue(new Error('ENOENT: missing'));
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(node()); await tick(); });
        try {
            expect(value.snapshot.documents['/work/方案.md']).toMatchObject({ phase: 'error', error: 'ENOENT: missing' });
            expect(mocks.artifacts).not.toHaveBeenCalled();
        } finally {
            await act(async () => { renderer.unmount(); await tick(); });
        }
    });
    it('keeps a draft editable when background version discovery fails', async () => {
        mocks.socket = 'connected';
        mocks.artifacts.mockRejectedValue(new Error('version service offline'));
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(node()); await tick(); });
        try {
            await act(async () => { value.controller.edit('/work/方案.md', '# Mine'); await tick(); });
            expect(value.snapshot.documents['/work/方案.md']).toMatchObject({ phase: 'ready', draft: '# Mine', error: null });
        } finally {
            await act(async () => { renderer.unmount(); await tick(); });
        }
    });
    it('does not start background version requests when a file read finishes after unmount', async () => {
        mocks.socket = 'connected';
        let finishRead!: (result: { content: string; hash: string }) => void;
        mocks.reads.mockReturnValue(new Promise(resolve => { finishRead = resolve; }));
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(node()); await tick(); });
        await act(async () => { renderer.unmount(); await tick(); });
        await act(async () => { finishRead({ content: '# Late', hash: 'late' }); await tick(); });
        expect(mocks.artifacts).not.toHaveBeenCalled();
    });
    it('waits for connection before restoring tabs and keeps dirty content across a full remount', async () => {
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(node()); await tick(); });
        expect(mocks.reads).not.toHaveBeenCalled();
        mocks.socket = 'connected'; await act(async () => { renderer.update(node()); await tick(); });
        expect(mocks.reads).toHaveBeenCalledTimes(1);
        await act(async () => { value.controller.edit('/work/方案.md', '# Unsaved'); await tick(); });
        expect(mocks.persisted).toEqual({ '/work/方案.md': { draft: '# Unsaved', hash: 'base' } });
        await act(async () => { renderer.unmount(); await tick(); });
        await act(async () => { renderer = TestRenderer.create(node()); await tick(); });
        expect(value.snapshot.documents['/work/方案.md']).toMatchObject({ draft: '# Unsaved', conflict: false });
        await act(async () => { renderer.unmount(); await tick(); });
    });
    it('preserves cached drafts when the machine is unavailable and restores against a changed baseline on reconnect', async () => {
        mocks.socket = 'connected'; mocks.persisted = { '/work/方案.md': { draft: '# My draft', hash: 'base' } };
        mocks.reads.mockRejectedValueOnce(new Error('Machine offline'));
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(node()); await tick(); });
        expect(mocks.persisted['/work/方案.md']).toMatchObject({ draft: '# My draft' });
        mocks.reads.mockResolvedValue({ content: '# External', hash: 'new' });
        mocks.socket = 'disconnected'; await act(async () => { renderer.update(node()); await tick(); });
        mocks.socket = 'connected'; await act(async () => { renderer.update(node()); await tick(); });
        expect(value.snapshot.documents['/work/方案.md']).toMatchObject({ draft: '# My draft', content: '# External', conflict: true });
        await act(async () => { renderer.unmount(); await tick(); });
    });
    it('refreshes once on completion, preserves a dirty draft, and ignores a subsequent account switch', async () => {
        mocks.socket = 'connected'; let renderer: any;
        await act(async () => { renderer = TestRenderer.create(node()); await tick(); });
        await act(async () => { value.controller.edit('/work/方案.md', '# Mine'); await tick(); });
        mocks.reads.mockResolvedValue({ content: '# Agent', hash: 'agent' });
        mocks.session.agentState.turnStatus = { status: 'completed', turnId: 'agent-turn', updatedAt: 2 };
        await act(async () => { renderer.update(node()); await tick(); });
        expect(mocks.reads).toHaveBeenCalledTimes(2);
        expect(value.snapshot.documents['/work/方案.md']).toMatchObject({ draft: '# Mine', conflict: true });
        mocks.current = false;
        await act(async () => { await value.controller.open('/work/another.md'); });
        expect(value.snapshot.tabs).toEqual(['/work/方案.md']);
        await act(async () => { renderer.unmount(); await tick(); });
    });
});

it('restores pending file context after reload, keeps the original baseline, and clears it on removal', async () => {
    mocks.socket = 'connected'; let renderer: any;
    await act(async () => { renderer = TestRenderer.create(node()); await tick(); });
    const reference = { path: '/work/方案.md', hash: 'base', quote: 'Original selection' };
    await act(async () => { value.setReference(reference); await tick(); });
    await act(async () => { renderer.unmount(); await tick(); });
    mocks.reads.mockResolvedValue({ content: '# New on disk', hash: 'new' });
    await act(async () => { renderer = TestRenderer.create(node()); await tick(); });
    expect(value.reference).toEqual(reference);
    expect(value.snapshot.documents['/work/方案.md'].hash).toBe('new');
    await act(async () => { value.setReference(null); await tick(); });
    await act(async () => { renderer.unmount(); await tick(); });
    await act(async () => { renderer = TestRenderer.create(node()); await tick(); });
    expect(value.reference).toBeNull();
    await act(async () => { renderer.unmount(); await tick(); });
});
it('does not restore a pending reference from a different cwd', async () => {
    mocks.socket = 'connected'; let renderer: any;
    await act(async () => { renderer = TestRenderer.create(node()); await tick(); });
    await act(async () => { value.setReference({ path: '/work/方案.md', hash: 'base' }); await tick(); });
    await act(async () => { renderer.unmount(); await tick(); });
    mocks.session.metadata.path = '/another';
    await act(async () => { renderer = TestRenderer.create(node()); await tick(); });
    expect(value.reference).toBeNull();
    await act(async () => { renderer.unmount(); await tick(); });
});

it('rebinds a restored file only after matching background version metadata arrives', async () => {
    mocks.socket = 'connected';
    const artifact = { id: 'artifact', workspaceId: 'workspace', entryPath: '方案.md' };
    const restored = {
        artifact, entryContent: '# Restored', workingRevision: 'revision',
        readRef: { kind: 'version', versionId: 'restored-version' },
        manifest: { entryPath: '方案.md', files: [{ path: '方案.md', sha256: 'restored-hash' }] },
    };
    let finishRead!: (value: typeof restored) => void;
    const delayed = new Promise<typeof restored>(resolve => { finishRead = resolve; });
    let restoring = false;
    mocks.artifacts.mockImplementation(async (_machine, method) => {
        if (method === 'artifactCapabilities') return { protocol: 2 };
        if (method === 'artifactCatalog') return [{ artifacts: [artifact] }];
        if (method === 'artifactRead') return restoring ? delayed : restored;
        return {};
    });
    let renderer: any;
    await act(async () => { renderer = TestRenderer.create(node()); await tick(); });
    vi.spyOn(value.versions, 'restore').mockResolvedValue(true);
    mocks.reads.mockResolvedValue({ content: '# Restored', hash: 'restored-hash' });
    restoring = true;
    let operation!: Promise<boolean>;
    await act(async () => { operation = value.restoreVersion('/work/方案.md'); await tick(); });
    expect(value.reference).toBeNull();
    await act(async () => { finishRead(restored); await operation; await tick(); });
    expect(value.reference).toMatchObject({
        path: '/work/方案.md', hash: 'restored-hash',
        artifact: { artifactId: 'artifact', expectedRevision: 'revision', versionId: 'restored-version' },
    });
    await act(async () => { renderer.unmount(); await tick(); });
});


it('announces each explicit file open with its owning session, including the active tab', async () => {
    mocks.socket = 'connected'; let renderer: any;
    await act(async () => { renderer = TestRenderer.create(node()); await tick(); });
    expect(value.sessionId).toBe('session'); expect(value.openRequestId).toBe(0);
    await act(async () => { await value.openReference('/work/方案.md'); });
    expect(value.openRequestId).toBe(1);
    await act(async () => { await value.openReference('/work/方案.md'); });
    expect(value.openRequestId).toBe(2);
    await act(async () => { await value.openReference('/outside/private.md'); });
    expect(value.openRequestId).toBe(3);
    expect(value.snapshot.documents['/outside/private.md'].readOnly).toBe(true);
    expect(mocks.reads).toHaveBeenCalledWith('session', '/outside/private.md', true);
    await act(async () => { renderer.unmount(); });
});


it.each([false, true])('keeps a child route handoff selected when cached tabs restore with open=%s', async uiOpen => {
    mocks.socket = 'connected'; mocks.uiOpen = uiOpen;
    function Handoff() {
        const workspace = useFileWorkspace()!;
        React.useEffect(() => { void workspace.openReference('/work/PRIVACY.md'); }, []);
        return null;
    }
    let renderer: any;
    await act(async () => {
        renderer = TestRenderer.create(<SessionFileWorkspaceProvider sessionId="session"><Handoff /><Probe /></SessionFileWorkspaceProvider>);
        await tick();
    });
    expect(value.snapshot).toMatchObject({ active: '/work/PRIVACY.md', open: true });
    expect(value.snapshot.tabs).toContain('/work/方案.md');
    expect(value.snapshot.tabs).toContain('/work/PRIVACY.md');
    await act(async () => { renderer.unmount(); });
});


it('restores all twenty cached tabs and their drafts before attempting a new handoff tab', async () => {
    mocks.socket = 'connected'; mocks.uiTabs = Array.from({ length: 20 }, (_, index) => `/work/old-${index}.md`);
    const last = mocks.uiTabs[19]; mocks.persisted = { [last]: { draft: '# Unsaved last tab', hash: 'base' } };
    function Handoff() {
        const workspace = useFileWorkspace()!;
        React.useEffect(() => { void workspace.openReference('/work/new.md'); }, []);
        return null;
    }
    let renderer: any;
    await act(async () => {
        renderer = TestRenderer.create(<SessionFileWorkspaceProvider sessionId="session"><Handoff /><Probe /></SessionFileWorkspaceProvider>);
        await tick();
    });
    expect(value.snapshot.tabs).toEqual(mocks.uiTabs);
    expect(value.snapshot.documents[last].draft).toBe('# Unsaved last tab');
    expect(mocks.persisted[last]).toEqual({ draft: '# Unsaved last tab', hash: 'base' });
    expect(value.snapshot.tabs).not.toContain('/work/new.md');
    await act(async () => { renderer.unmount(); });
});

it('restores an external read-only file reference in the same session scope after remount', async () => {
    mocks.socket = 'connected'; let renderer: any;
    await act(async () => { renderer = TestRenderer.create(node()); await tick(); });
    const reference = { path: '/skills/SKILL.md', hash: 'skill-baseline', quote: 'Selected text' };
    await act(async () => { await value.openReference(reference.path); value.setReference(reference); await tick(); });
    await act(async () => { renderer.unmount(); await tick(); });
    await act(async () => { renderer = TestRenderer.create(node()); await tick(); });
    expect(value.reference).toEqual(reference);
    await act(async () => { renderer.unmount(); await tick(); });
});

it('preserves positions on repeated file opens without creating colon-suffixed tabs', async () => {
    mocks.socket = 'connected'; let renderer: any;
    await act(async () => { renderer = TestRenderer.create(node()); await tick(); });
    await act(async () => { await value.openReference('/work/方案.md:2:3'); });
    expect(value.snapshot.active).toBe('/work/方案.md');
    expect(value.locationRequest).toEqual({ path: '/work/方案.md', line: 2, column: 3 });
    const first = value.locationRequest;
    await act(async () => { await value.openReference('/work/方案.md:2:3'); });
    expect(value.locationRequest).not.toBe(first);
    await act(async () => { await value.openReference('/work/方案.md'); });
    expect(value.locationRequest).toBeUndefined();
    await act(async () => { renderer.unmount(); });
});

it('opens named movie projects directly and rejects ungranted external directories', async () => {
    mocks.socket = 'connected'; let renderer: any;
    await act(async () => { renderer = TestRenderer.create(node()); await tick(); });
    try {
        await expect(value.openMotionProject!('/elsewhere/private')).rejects.toThrow('fileWorkspace.rootUnavailable');
        expect(value.motionProjectRequest).toBeUndefined();
        expect(mocks.reads).not.toHaveBeenCalledWith('session', '/elsewhere/private/mh.json', expect.anything());
        await act(async () => { await value.openMotionProject!('/work/影片/'); });
        expect(value.snapshot.open).toBe(false);
        expect(value.snapshot.active).toBe('/work/方案.md');
        expect(value.motionRequest).toBeUndefined();
        expect(value.motionProjectRequest).toEqual({ id: 1, sessionId: 'session', projectPath: '/work/影片' });
        await act(async () => { await value.openMotionProject!('/work/影片'); });
        expect(value.motionProjectRequest?.id).toBe(2);
    } finally { await act(async () => { renderer.unmount(); }); }
});

it.each([true, false])('opens a granted external film without widening file write access (persistent panel: %s)', async persistentPanel => {
    mocks.socket = 'connected'; mocks.rightPanelAvailable = persistentPanel; mocks.uiTabs = [];
    mocks.verifyMotion.mockResolvedValue('/elsewhere/film');
    let renderer: any;
    await act(async () => { renderer = TestRenderer.create(node()); await tick(); });
    try {
        expect(value.enabled).toBe(persistentPanel);
        await act(async () => { await value.openMotionProject!('/elsewhere/film'); });
        expect(mocks.verifyMotion).toHaveBeenCalledExactlyOnceWith('session', '/elsewhere/film');
        expect(value.motionProjectRequest?.projectPath).toBe('/elsewhere/film');
        expect(mocks.session.metadata.path).toBe('/work');
        await act(async () => { await value.openReference('/elsewhere/private.md'); });
        if (persistentPanel) expect(value.snapshot.documents['/elsewhere/private.md'].readOnly).toBe(true);
        else expect(mocks.reads).not.toHaveBeenCalled();
        expect(mocks.writes).not.toHaveBeenCalled();
    } finally { await act(async () => { renderer.unmount(); }); }
});

it('does not open an external film after its workspace owner changes during validation', async () => {
    mocks.socket = 'connected'; mocks.uiTabs = [];
    let finish!: (path: string) => void;
    mocks.verifyMotion.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    let renderer: any, opening: Promise<boolean>;
    await act(async () => { renderer = TestRenderer.create(node()); await tick(); });
    try {
        await act(async () => { opening = value.openMotionProject!('/elsewhere/film'); });
        mocks.session.metadata.path = '/different-workspace';
        await act(async () => { renderer.update(node()); await tick(); });
        await act(async () => { finish('/elsewhere/film'); await opening; });
        expect(value.motionProjectRequest).toBeUndefined();
    } finally { await act(async () => { renderer.unmount(); }); }
});

it('does not switch film workspaces when the current editor blocks leaving', async () => {
    mocks.socket = 'connected'; let renderer: any;
    await act(async () => { renderer = TestRenderer.create(node()); await tick(); });
    try {
        value.registerMotionLeaveGuard?.(() => Promise.resolve(false));
        await act(async () => { await value.openMotionProject!('/work/影片'); });
        expect(value.motionProjectRequest).toBeUndefined();
        expect(value.snapshot.open).toBe(true);
    } finally { await act(async () => { renderer.unmount(); }); }
});

it('does not hand a direct movie workspace request to a different conversation in the same bound project', async () => {
    mocks.socket = 'connected'; mocks.uiTabs = [];
    const binding = { root: '/work', scope: 'shared-project', machineId: 'machine', readBytes: vi.fn(),
        readText: vi.fn(async () => ({ content: '{}', hash: 'movie' })), writeText: vi.fn() };
    const render = (id: string) => <SessionFileWorkspaceProvider sessionId={id} binding={binding}><Probe /></SessionFileWorkspaceProvider>;
    let renderer: any;
    await act(async () => { renderer = TestRenderer.create(render('one')); await tick(); });
    try {
        await act(async () => { await value.openMotionProject!('/work/movie'); await tick(); });
        await act(async () => { renderer.update(render('two')); await tick(); });
        expect(value.sessionId).toBe('two');
        expect(value.motionProjectRequest).toBeUndefined();
    } finally { await act(async () => { renderer.unmount(); }); }
});

it.each([true, false])('requests film association without opening files or changing context (persistent panel: %s)', async persistentPanel => {
    mocks.socket = 'connected'; mocks.rightPanelAvailable = persistentPanel; mocks.uiTabs = [];
    let renderer: any;
    await act(async () => { renderer = TestRenderer.create(node()); await tick(); });
    try {
        const snapshot = value.snapshot;
        expect(value.motionAssociationRequest).toBeUndefined();
        await act(async () => value.requestMotionAssociation!());
        expect(value.motionAssociationRequest).toEqual({ id: 1, sessionId: 'session' });
        expect(value.snapshot).toBe(snapshot); expect(value.motionProjectRequest).toBeUndefined();
        expect(mocks.reads).not.toHaveBeenCalled(); expect(mocks.writes).not.toHaveBeenCalled(); expect(mocks.verifyMotion).not.toHaveBeenCalled();
        await act(async () => value.requestMotionAssociation!());
        expect(value.motionAssociationRequest).toEqual({ id: 2, sessionId: 'session' });
        expect(mocks.session.metadata.path).toBe('/work');
    } finally { await act(async () => renderer.unmount()); }
});

it('clears association intent on session switch and ignores its former session callback', async () => {
    mocks.socket = 'connected'; mocks.uiTabs = [];
    const binding = { root: '/work', scope: 'shared-project', machineId: 'machine', readBytes: vi.fn(), readText: vi.fn(), writeText: vi.fn() };
    const render = (id: string) => <SessionFileWorkspaceProvider sessionId={id} binding={binding}><Probe /></SessionFileWorkspaceProvider>;
    let renderer: any;
    await act(async () => { renderer = TestRenderer.create(render('one')); await tick(); });
    try {
        const staleRequest = value.requestMotionAssociation!;
        await act(async () => staleRequest());
        expect(value.motionAssociationRequest?.sessionId).toBe('one');
        await act(async () => { renderer.update(render('two')); await tick(); });
        expect(value.motionAssociationRequest).toBeUndefined();
        await act(async () => staleRequest());
        expect(value.motionAssociationRequest).toBeUndefined();
        await act(async () => value.requestMotionAssociation!());
        expect(value.motionAssociationRequest?.sessionId).toBe('two');
    } finally { await act(async () => renderer.unmount()); }
});

it('consumes an association intent exactly once in the provider so remounts cannot replay it', async () => {
 mocks.socket = 'connected'; mocks.uiTabs = []; let renderer: any;
 await act(async () => { renderer = TestRenderer.create(node()); await tick(); });
 try {
  await act(async () => value.requestMotionAssociation!());
  const first = value.motionAssociationRequest!;
  await act(async () => { expect(value.consumeMotionAssociationRequest!(first.id)).toBe(true); });
  expect(value.motionAssociationRequest).toBeUndefined();
  expect(value.consumeMotionAssociationRequest!(first.id)).toBe(false);
  await act(async () => renderer.update(node()));
  expect(value.motionAssociationRequest).toBeUndefined();
  await act(async () => value.requestMotionAssociation!());
  expect(value.motionAssociationRequest!.id).toBeGreaterThan(first.id);
 } finally { await act(async () => renderer.unmount()); }
});
