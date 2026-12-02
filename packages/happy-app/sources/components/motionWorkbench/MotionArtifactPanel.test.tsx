import * as React from 'react';
import { act } from 'react';
// @ts-expect-error react-test-renderer has no declarations.
import TestRenderer from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ current: true, online: true, workspaceEnabled: true, otherSessions: [] as any[], associationRequest: undefined as any, reference: null as any, sharedSelection: false, selectionGeneration: 0, prepareLeave: vi.fn(), consume: vi.fn(), sessionId: 'session', rpc: vi.fn(), open: vi.fn(), files: vi.fn(), setReference: vi.fn(), link: vi.fn(), unlink: vi.fn(), confirm: vi.fn(), session: { metadata: { machineId: 'machine', path: '/work', motionProjectLinks: [] as any[] } } }));
vi.mock('react-native', () => ({ View: 'View', ScrollView: 'ScrollView', ActivityIndicator: 'ActivityIndicator', TextInput: 'TextInput' }));
vi.mock('react-native-unistyles', () => ({ useUnistyles: () => ({ theme: { colors: { text: 'text', textSecondary: 'secondary', textDestructive: 'error', divider: 'divider', surface: 'surface', input: { background: 'input', text: 'text' } } } }) }));
vi.mock('@/components/StyledText', () => ({ Text: 'Text' }));
vi.mock('@/components/DesktopDialogFrame', () => ({ DesktopDialogFrame: ({ visible, ...props }: any) => visible ? React.createElement('Dialog', props) : null }));
vi.mock('@/components/fileWorkspace/WorkspaceButton', () => ({ WorkspaceButton: 'Button' }));
vi.mock('@/components/fileWorkspace/context', () => ({ useFileWorkspace: () => ({ sessionId: state.sessionId, motionAssociationRequest: state.associationRequest, consumeMotionAssociationRequest: state.consume, ...(state.sharedSelection ? { beginMotionSelection: () => { const id = ++state.selectionGeneration; return { isCurrent: () => id === state.selectionGeneration, setReference: (value: any) => { if (id !== state.selectionGeneration) return false; state.setReference(value); return true; } }; } } : {}), reference: state.reference, prepareLeave: state.prepareLeave, root: '/work', enabled: state.workspaceEnabled, openMotionProject: state.open, openReference: state.files, setReference: state.setReference }) }));
vi.mock('@/auth/accountRuntime', () => ({ accountRuntimeCurrent: () => state.current, getRuntimeAccountSelection: () => ({ key: 'account', generation: 'g1' }) }));
vi.mock('@/sync/serverConfig', () => ({ getServerUrl: () => 'https://paws.test' }));
vi.mock('@/sync/storage', () => ({ useSession: () => state.session, useAllSessions: () => state.otherSessions, useSocketStatus: () => ({ status: state.online ? 'connected' : 'disconnected' }), storage: { getState: () => ({ sessions: { [state.sessionId]: state.session } }) } }));
vi.mock('@/utils/sessionUtils', () => ({ resolveSessionState: () => ({ isConnected: true }) }));
vi.mock('@/sync/motionWorkbench.web', () => ({ motionWorkbenchRequest: state.rpc }));
vi.mock('./motionArtifactLinks.web', () => ({ loadMotionLinks: (metadata: any) => metadata?.motionProjectLinks ?? [], linkMotionProject: state.link, unlinkMotionProject: state.unlink }));
vi.mock('@/modal', () => ({ Modal: { confirm: state.confirm } }));
vi.mock('@/constants/Typography', () => ({ Typography: { default: () => ({}) } }));
vi.mock('@/text', () => ({ t: (key: string) => key, getCurrentLanguage: () => 'zh-Hans' }));
import { MotionArtifactPanel } from './MotionArtifactPanel.web';
const movie = { projectId: 'a'.repeat(64), projectPath: '/work/film', title: 'Named film', modifiedAt: 1 };
const linked = { ...movie, workspaceRoot: '/work', linkedAt: 1 };
let renderer: any;
beforeEach(() => {
 (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; state.current = true; state.online = true; state.workspaceEnabled = true; state.otherSessions = []; state.associationRequest = undefined; state.reference = null; state.sharedSelection = false; state.selectionGeneration = 0; state.prepareLeave.mockReset().mockResolvedValue(true); state.consume.mockReset().mockImplementation((id: number) => { if (state.associationRequest?.id !== id) return false; state.associationRequest = undefined; return true; }); state.sessionId = 'session'; state.session = { metadata: { machineId: 'machine', path: '/work', motionProjectLinks: [] } };
 state.rpc.mockReset().mockImplementation(async (_session, method) => method === 'motionWorkbenchList' ? { projects: [movie], truncated: false } : method === 'motionWorkbenchInspect' ? { ...movie, documentRevision: 7, buildId: 'build', markerVersion: 'markers', snapshotHash: 'b'.repeat(64) } : movie);
 state.open.mockReset().mockResolvedValue(undefined); state.files.mockReset().mockResolvedValue(undefined); state.setReference.mockReset().mockImplementation((value: any) => { state.reference = typeof value === 'function' ? value(state.reference) : value; }); state.link.mockReset().mockResolvedValue(linked); state.unlink.mockReset().mockResolvedValue(undefined); state.confirm.mockReset().mockResolvedValue(true);
});
afterEach(async () => { if (renderer) await act(async () => renderer.unmount()); renderer = null; });
async function mount(mode: 'summary' | 'library' | 'request' = 'summary') { await act(async () => { renderer = TestRenderer.create(<MotionArtifactPanel sessionId={state.sessionId} mode={mode} />); }); }
const button = (id: string) => renderer.root.findByProps({ testID: id });
async function library() { await mount('library'); await act(async () => button('motion-artifacts-open').props.onPress()); }
it.each(['summary', 'library'] as const)('does not scan or associate an ordinary conversation on %s mount', async mode => {
 await mount(mode); expect(state.rpc).not.toHaveBeenCalled(); expect(state.link).not.toHaveBeenCalled(); expect(renderer.root.findAllByProps({ testID: 'motion-artifact:' + movie.projectId })).toHaveLength(0);
 await act(async () => button('motion-artifacts-open').props.onPress()); expect(button('motion-candidate:' + movie.projectId)).toBeDefined(); expect(state.link).not.toHaveBeenCalled(); expect(state.open).not.toHaveBeenCalled();
});
it('opens a verified candidate without selecting or associating it', async () => {
 await library(); state.rpc.mockClear(); await act(async () => button('motion-candidate-open:' + movie.projectId).props.onPress()); expect(state.open).toHaveBeenCalledExactlyOnceWith(movie.projectPath, movie.projectId); expect(state.rpc).not.toHaveBeenCalled(); expect(state.link).not.toHaveBeenCalled(); expect(state.setReference).not.toHaveBeenCalled();
});
it('labels the open action as the direct film workspace entry', async () => {
 await library(); expect(button('motion-candidate-open:' + movie.projectId).props.label).toBe('打开影片工程机');
});
it('offers explicit film project creation without sending automatically', async () => {
 const create = vi.fn();
 await act(async () => { renderer = TestRenderer.create(<MotionArtifactPanel onCreateProject={create} sessionId={state.sessionId} />); });
 await act(async () => button('motion-artifacts-open').props.onPress());
 expect(button('motion-artifacts-create').props.label).toBe('motionWorkbench.createProject');
 await act(async () => button('motion-artifacts-create').props.onPress());
 expect(create).toHaveBeenCalledExactlyOnceWith();
 expect(button('motion-artifacts-open').props.expanded).toBe(false);
});
it('keeps the project picker open when the current film workspace blocks switching', async () => {
 await library(); state.open.mockResolvedValueOnce(false);
 await act(async () => button('motion-candidate-open:' + movie.projectId).props.onPress());
 expect(button('motion-artifacts-open').props.expanded).toBe(true);
 expect(JSON.stringify(renderer.toJSON())).toContain('当前影片工作台有未保存内容');
});
it('associates a selected film, establishes its fresh reference and opens the editor once', async () => {
 await library(); await act(async () => button('motion-artifact-link:' + movie.projectId).props.onPress());
 expect(state.link).toHaveBeenCalledExactlyOnceWith('session', movie);
 expect(state.setReference).toHaveBeenCalledExactlyOnceWith({ path: movie.projectPath + '/mh.json', hash: 'b'.repeat(64), motion: { projectId: movie.projectId, projectPath: movie.projectPath, title: movie.title, documentRevision: 7, buildId: 'build', markerVersion: 'markers', snapshotHash: 'b'.repeat(64) } });
 expect(state.open).toHaveBeenCalledExactlyOnceWith(movie.projectPath, movie.projectId);
 await act(async () => renderer.update(<MotionArtifactPanel sessionId="session" mode="library" />));
 expect(state.open).toHaveBeenCalledTimes(1);
});
it('freezes the freshly inspected native version into the current target', async () => {
 state.session.metadata.motionProjectLinks = [linked]; await mount(); await act(async () => button('motion-artifact-target:' + movie.projectId).props.onPress());
 expect(state.setReference).toHaveBeenCalledExactlyOnceWith({ path: movie.projectPath + '/mh.json', hash: 'b'.repeat(64), motion: { projectId: movie.projectId, projectPath: movie.projectPath, title: movie.title, documentRevision: 7, buildId: 'build', markerVersion: 'markers', snapshotHash: 'b'.repeat(64) } });
});
it('unlinks after confirmation and clears only the matching current target', async () => {
 state.session.metadata.motionProjectLinks = [linked]; await mount(); await act(async () => button('motion-artifact-unlink:' + movie.projectId).props.onPress()); expect(state.unlink).toHaveBeenCalledExactlyOnceWith('session', movie.projectId); expect(state.open).not.toHaveBeenCalled();
 const update = state.setReference.mock.calls[0][0]; expect(update({ motion: { projectId: movie.projectId } })).toBeNull(); const other = { motion: { projectId: 'c'.repeat(64) } }; expect(update(other)).toBe(other);
});
it('hands off startup immediately and ignores its old completion in another conversation', async () => {
 await library(); let finish!: (value: boolean) => void; state.open.mockReturnValueOnce(new Promise(done => { finish = done; })); act(() => { button('motion-candidate-open:' + movie.projectId).props.onPress(); });
 expect(state.open).toHaveBeenCalledExactlyOnceWith(movie.projectPath, movie.projectId);
 state.sessionId = 'other'; await act(async () => renderer.update(<MotionArtifactPanel sessionId="other" />)); await act(async () => { finish(true); }); expect(state.open).toHaveBeenCalledTimes(1);
 expect(button('motion-artifacts-open').props.expanded).toBe(false);
});
it('shows startup feedback immediately on a linked film before validation finishes', async () => {
 state.session.metadata.motionProjectLinks = [linked]; await mount();
 let finish!: (value: boolean) => void; state.open.mockReturnValueOnce(new Promise(done => { finish = done; }));
 await act(async () => { button('motion-artifact-open:' + movie.projectId).props.onPress(); });
 expect(renderer.root.findAllByType('ActivityIndicator')).toHaveLength(1);
 expect(JSON.stringify(renderer.toJSON())).toContain('motionWorkbench.loading');
 expect(button('motion-artifact-open:' + movie.projectId).props.disabled).toBe(true);
 await act(async () => finish(true));
 expect(renderer.root.findAllByType('ActivityIndicator')).toHaveLength(0);
});
it('disables the generic entry while the execution session is offline', async () => { state.online = false; await mount(); expect(button('motion-artifacts-open').props.disabled).toBe(true); expect(state.rpc).not.toHaveBeenCalled(); });

it('explicitly grants an external film and selects and opens that exact film', async () => {
 const outside = { ...movie, projectPath: '/other-project/film' };
 await library();
 await act(async () => button('motion-artifacts-project-path').props.onChangeText(outside.projectPath));
 expect(state.rpc).not.toHaveBeenCalledWith('session', 'motionWorkbenchRegister', expect.anything());
 state.rpc.mockResolvedValueOnce(outside).mockResolvedValueOnce({ ...outside, documentRevision: 7, buildId: 'build', markerVersion: 'markers', snapshotHash: 'b'.repeat(64) });
 await act(async () => button('motion-artifacts-associate-path').props.onPress());
 expect(state.rpc).toHaveBeenCalledWith('session', 'motionWorkbenchRegister', { projectPath: outside.projectPath, allowExternal: true });
 expect(state.link).toHaveBeenCalledExactlyOnceWith('session', outside);
 expect(state.open).toHaveBeenCalledExactlyOnceWith(outside.projectPath, outside.projectId);
 expect(state.setReference).toHaveBeenCalledWith(expect.objectContaining({ motion: expect.objectContaining({ projectPath: outside.projectPath }) }));
});
it('shows failed external authorization without associating a project', async () => {
 await library(); await act(async () => button('motion-artifacts-project-path').props.onChangeText('/other/film'));
 state.rpc.mockRejectedValueOnce(new Error('Project authorization failed'));
 await act(async () => button('motion-artifacts-associate-path').props.onPress());
 expect(state.link).not.toHaveBeenCalled(); expect(state.open).not.toHaveBeenCalled();
 expect(JSON.stringify(renderer.toJSON())).toContain('Project authorization failed');
 expect(button('motion-artifacts-project-path').props.value).toBe('/other/film');
});
it.each(['relative/film', '/other/../film'])('rejects an ambiguous project path %s before authorization', async path => {
 await library(); await act(async () => button('motion-artifacts-project-path').props.onChangeText(path));
 state.rpc.mockClear(); await act(async () => button('motion-artifacts-associate-path').props.onPress());
 expect(state.rpc).not.toHaveBeenCalled(); expect(state.link).not.toHaveBeenCalled();
});
it('ignores an external authorization result after switching conversations', async () => {
 await library(); await act(async () => button('motion-artifacts-project-path').props.onChangeText('/other/film'));
 let finish!: (value: unknown) => void; state.rpc.mockReturnValueOnce(new Promise(done => { finish = done; }));
 await act(async () => { void button('motion-artifacts-associate-path').props.onPress(); });
 state.sessionId = 'other'; await act(async () => renderer.update(<MotionArtifactPanel sessionId="other" />));
 await act(async () => { finish({ ...movie, projectPath: '/other/film' }); });
 expect(state.link).not.toHaveBeenCalled(); expect(state.open).not.toHaveBeenCalled();
});

it('keeps the film entry available in the narrow Web drawer without enabling the persistent file panel', async () => {
 state.workspaceEnabled = false; await library();
 expect(button('motion-artifacts-associate-path')).toBeDefined();
 expect(button('motion-candidate:' + movie.projectId)).toBeDefined();
 expect(renderer.root.findAllByProps({ testID: 'motion-artifacts-files' })).toHaveLength(0);
});

it('offers known same-machine films without scanning other workspaces or authorizing on browse', async () => {
 const other = { ...linked, projectId: 'c'.repeat(64), projectPath: '/other-workspace/film', workspaceRoot: '/other-workspace', title: 'Other film' };
 state.otherSessions = [{ metadata: { machineId: 'machine', motionProjectLinks: [other] } }, { metadata: { machineId: 'different-machine', motionProjectLinks: [{ ...other, projectId: 'd'.repeat(64) }] } }];
 await library();
 expect(button('motion-candidate:' + other.projectId)).toBeDefined();
 expect(renderer.root.findAllByProps({ testID: 'motion-candidate:' + 'd'.repeat(64) })).toHaveLength(0);
 expect(state.rpc).toHaveBeenCalledExactlyOnceWith('session', 'motionWorkbenchList', {});
 expect(state.link).not.toHaveBeenCalled();
 state.rpc.mockResolvedValueOnce(other).mockResolvedValueOnce({ ...other, documentRevision: 7, buildId: 'build', markerVersion: 'markers', snapshotHash: 'b'.repeat(64) });
 await act(async () => button('motion-artifact-link:' + other.projectId).props.onPress());
 expect(state.rpc).toHaveBeenCalledWith('session', 'motionWorkbenchRegister', { projectPath: other.projectPath, allowExternal: true });
 expect(state.link).toHaveBeenCalledExactlyOnceWith('session', other);
 expect(state.open).toHaveBeenCalledExactlyOnceWith(other.projectPath, other.projectId);
 expect(button('motion-artifacts-open').props.expanded).toBe(false);
});
it('opens the existing association dialog once for the current conversation add-menu request', async () => {
 await mount('request'); state.associationRequest = { id: 1, sessionId: 'session' };
 await act(async () => renderer.update(<MotionArtifactPanel sessionId="session" mode="request" />));
 expect(button('motion-artifacts-dialog')).toBeDefined();
 expect(state.rpc).toHaveBeenCalledExactlyOnceWith('session', 'motionWorkbenchList', {});
 await act(async () => button('motion-artifacts-dialog').props.onClose());
 await act(async () => renderer.update(<MotionArtifactPanel sessionId="session" mode="request" />));
 expect(renderer.toJSON()).toBeNull();
 expect(state.rpc).toHaveBeenCalledTimes(1);
});
it('ignores add-menu requests belonging to another conversation', async () => {
 state.associationRequest = { id: 1, sessionId: 'other' }; await mount('request');
 expect(renderer.toJSON()).toBeNull(); expect(state.rpc).not.toHaveBeenCalled();
});

it('does not replay a consumed association request after closing and remounting the host', async () => {
 state.associationRequest = { id: 1, sessionId: 'session' }; await mount('request');
 expect(state.consume).toHaveBeenCalledExactlyOnceWith(1);
 expect(button('motion-artifacts-dialog')).toBeDefined();
 await act(async () => button('motion-artifacts-dialog').props.onClose());
 await act(async () => renderer.unmount()); renderer = null;
 await mount('request');
 expect(renderer.toJSON()).toBeNull(); expect(state.rpc).toHaveBeenCalledTimes(1);
});
it('keeps root-contained registration compatible with existing workers', async () => {
 await library(); await act(async () => button('motion-artifact-link:' + movie.projectId).props.onPress());
 expect(state.rpc).toHaveBeenCalledWith('session', 'motionWorkbenchRegister', { projectPath: movie.projectPath });
});

it('does not establish a target or open when the selected snapshot identifies another project', async () => {
 await library(); state.rpc.mockImplementationOnce(async () => movie).mockImplementationOnce(async () => ({ ...movie, projectId: 'c'.repeat(64) }));
 await act(async () => button('motion-artifact-link:' + movie.projectId).props.onPress());
 expect(state.link).not.toHaveBeenCalled(); expect(state.setReference).not.toHaveBeenCalled(); expect(state.open).not.toHaveBeenCalled();
});
it('preserves the linked reference if initial editor opening fails, so the user can reopen it', async () => {
 await library(); state.open.mockRejectedValueOnce(new Error('Editor connection failed'));
 await act(async () => button('motion-artifact-link:' + movie.projectId).props.onPress());
 expect(state.setReference).toHaveBeenCalledWith(expect.objectContaining({ motion: expect.objectContaining({ projectId: movie.projectId }) }));
 expect(state.unlink).not.toHaveBeenCalled(); expect(JSON.stringify(renderer.toJSON())).toContain('Editor connection failed');
});

it.each(['association', 'linked-open'])('restores the previous target if the second save guard cancels %s', async action => {
 const previous = { path: '/work/old/mh.json', hash: 'old', motion: { projectId: 'c'.repeat(64), projectPath: '/work/old' } };
 state.reference = previous;
 if (action === 'linked-open') state.session.metadata.motionProjectLinks = [linked];
 await library(); state.open.mockResolvedValueOnce(false);
 await act(async () => button((action === 'association' ? 'motion-artifact-link:' : 'motion-candidate-open:') + movie.projectId).props.onPress());
 expect(state.reference).toBe(previous);
 expect(button('motion-artifacts-open').props.expanded).toBe(true);
});
it('does not roll back a newer user target when an older open is cancelled', async () => {
 await library(); let finish!: (value: boolean) => void;
 state.open.mockReturnValueOnce(new Promise(done => { finish = done; }));
 await act(async () => button('motion-artifact-link:' + movie.projectId).props.onPress());
 const newer = { path: '/work/new/mh.json', hash: 'new', motion: { projectId: 'd'.repeat(64), projectPath: '/work/new' } };
 state.reference = newer;
 await act(async () => finish(false)); expect(state.reference).toBe(newer);
});

it('ignores a deferred association after another panel selects a different film', async () => {
 state.sharedSelection = true;
 const other = { ...movie, projectId: 'c'.repeat(64), projectPath: '/work/other-film', title: 'Other film' };
 state.session.metadata.motionProjectLinks = [{ ...other, workspaceRoot: '/work', linkedAt: 1 }];
 let finish!: (value: any) => void;
 state.rpc.mockImplementation(async (_session, method, input) => {
  if (method === 'motionWorkbenchList') return { projects: [movie], truncated: false };
  if (method === 'motionWorkbenchRegister') return movie;
  if (input.projectPath === movie.projectPath) return new Promise(done => { finish = done; });
  return { ...other, documentRevision: 7, buildId: 'build', markerVersion: 'markers', snapshotHash: 'b'.repeat(64) };
 });
 await act(async () => { renderer = TestRenderer.create(<><MotionArtifactPanel sessionId="session" mode="library"/><MotionArtifactPanel sessionId="session"/></>); });
 const panels = renderer.root.findAllByType(MotionArtifactPanel);
 await act(async () => panels[0].findByProps({ testID: 'motion-artifacts-open' }).props.onPress());
 await act(async () => panels[0].findByProps({ testID: 'motion-artifact-link:' + movie.projectId }).props.onPress());
 await act(async () => panels[1].findByProps({ testID: 'motion-artifact-target:' + other.projectId }).props.onPress());
 await act(async () => finish({ ...movie, documentRevision: 7, buildId: 'build', markerVersion: 'markers', snapshotHash: 'b'.repeat(64) }));
 expect(state.reference.motion.projectPath).toBe(other.projectPath);
 expect(state.open).not.toHaveBeenCalled();
});
