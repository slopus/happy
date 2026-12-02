import * as React from 'react';
import { ActivityIndicator, ScrollView, TextInput, View } from 'react-native';
import { useUnistyles } from 'react-native-unistyles';
import type { MotionProject } from '@slopus/happy-wire';
import { Text } from '@/components/StyledText';
import { DesktopDialogFrame } from '@/components/DesktopDialogFrame';
import { WorkspaceButton as Button } from '@/components/fileWorkspace/WorkspaceButton';
import { useFileWorkspace, type FileReference, type MotionSelectionIntent } from '@/components/fileWorkspace/context';
import { Typography } from '@/constants/Typography';
import { accountRuntimeCurrent, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { getServerUrl } from '@/sync/serverConfig';
import { storage, useAllSessions, useSession, useSocketStatus } from '@/sync/storage';
import { resolveSessionState } from '@/utils/sessionUtils';
import { resolveSessionFilePath } from '@/utils/sessionFileLinks';
import { motionWorkbenchRequest } from '@/sync/motionWorkbench.web';
import { getCurrentLanguage, t } from '@/text';
import { Modal } from '@/modal';
import { linkMotionProject, loadMotionLinks, unlinkMotionProject, type MotionArtifactLink } from './motionArtifactLinks.web';

export type MotionArtifactPanelProps = {
    sessionId: string;
    mode?: 'summary' | 'library' | 'request';
    onCreateProject?: () => void;
};
const copy = (zh: string, en: string) => getCurrentLanguage().startsWith('zh') ? zh : en;
const filePath = (path: string) => path.replace(/\/$/, '') + '/mh.json';
const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);

/** The project library discovers candidates; only an explicit association adds a session reference. */
export function MotionArtifactPanel({ sessionId, mode = 'summary', onCreateProject }: MotionArtifactPanelProps) {
    const workspace = useFileWorkspace();
    const workspaceRef = React.useRef(workspace); workspaceRef.current = workspace;
    const session = useSession(sessionId);
    const sessions = useAllSessions();
    const { status } = useSocketStatus();
    const connected = status === 'connected' && !!session && resolveSessionState(session).isConnected;
    const connectedRef = React.useRef(connected); connectedRef.current = connected;
    const { theme } = useUnistyles();
    const root = workspace?.root ?? session?.metadata?.path ?? '';
    const links = loadMotionLinks(session?.metadata, root);
    const account = getRuntimeAccountSelection();
    const scope = JSON.stringify([getServerUrl(), account?.key, account?.generation, sessionId, session?.metadata?.machineId, root]);
    const scopeRef = React.useRef(scope); scopeRef.current = scope;
    const selection = React.useRef<MotionSelectionIntent | undefined>(undefined);
    const mounted = React.useRef(false), sequence = React.useRef(0), working = React.useRef(false);
    const [open, setOpen] = React.useState(false), [busy, setBusy] = React.useState(false);
    const [openingFilm, setOpeningFilm] = React.useState(false);
    const [error, setError] = React.useState(''), [notice, setNotice] = React.useState('');
    const [query, setQuery] = React.useState('');
    const [projectPath, setProjectPath] = React.useState('');
    const [projects, setProjects] = React.useState<MotionProject[]>([]);
    const [truncated, setTruncated] = React.useState(false);
    const candidates = React.useMemo(() => {
        const found = new Map(projects.map(project => [project.projectId, project]));
        let limited = truncated;
        if (session?.metadata?.machineId) for (const row of sessions) {
            if (row.metadata?.machineId !== session.metadata.machineId || row.metadata.conversationDeletePlan) continue;
            for (const link of loadMotionLinks(row.metadata)) {
                if (found.has(link.projectId)) continue;
                if (found.size >= 100) { limited = true; continue; }
                found.set(link.projectId, { projectId: link.projectId, projectPath: link.projectPath, title: link.title, modifiedAt: 0 });
            }
        }
        return { projects: [...found.values()], truncated: limited };
    }, [projects, sessions, session?.metadata?.machineId, truncated]);
    const current = (id: number, owner: string) => mounted.current && sequence.current === id
        && scopeRef.current === owner && accountRuntimeCurrent() && (!selection.current || selection.current.isCurrent());
    React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; sequence.current++; }; }, []);
    React.useEffect(() => {
        sequence.current++; working.current = false; setOpen(false); setBusy(false); setOpeningFilm(false); setError(''); setNotice(''); setQuery(''); setProjectPath(''); setProjects([]); setTruncated(false);
    }, [scope]);
    const perform = async (operation: (id: number, owner: string) => Promise<void>, film = false) => {
        if (working.current || !connectedRef.current || !accountRuntimeCurrent()) return;
        selection.current = film ? workspaceRef.current?.beginMotionSelection?.() : undefined;
        working.current = true; setBusy(true); setOpeningFilm(film); setError(''); setNotice('');
        const id = ++sequence.current, owner = scope;
        try { await operation(id, owner); }
        catch (failure) { if (current(id, owner)) setError(errorMessage(failure)); }
        finally { if (current(id, owner)) { working.current = false; setBusy(false); setOpeningFilm(false); } }
    };
    const load = () => perform(async (id, owner) => {
        const result = await motionWorkbenchRequest(sessionId, 'motionWorkbenchList', {});
        if (!current(id, owner)) return;
        setProjects(result.projects); setTruncated(result.truncated);
    });
    const turn = session?.agentState?.turnStatus;
    const terminal = turn && ['completed', 'failed', 'cancelled'].includes(turn.status) ? `${turn.turnId}:${turn.updatedAt}` : null;
    const previousTurn = React.useRef({ scope, terminal });
    React.useEffect(() => {
        const previous = previousTurn.current; previousTurn.current = { scope, terminal };
        if (open && terminal && previous.scope === scope && previous.terminal !== terminal) void load();
    }, [scope, terminal, open, mode]);
    const handledAssociation = React.useRef(0);
    React.useEffect(() => {
        const request = workspace?.motionAssociationRequest;
        if (mode !== 'request' || !request || request.sessionId !== sessionId || request.id === handledAssociation.current || workspace?.readOnly) return;
        if (workspace?.consumeMotionAssociationRequest && !workspace.consumeMotionAssociationRequest(request.id)) return;
        handledAssociation.current = request.id;
        setOpen(true); void load();
    }, [workspace?.motionAssociationRequest, sessionId, scope, mode]);
    // The film drawer also works when the persistent desktop file panel is unavailable.
    if (!workspace || workspace.readOnly || !sessionId || !root || !workspace.openMotionProject) return null;
    const close = () => { sequence.current++; working.current = false; setOpen(false); setBusy(false); setOpeningFilm(false); setError(''); };
    const openLibrary = () => { setOpen(true); void load(); };
    const selectReference: React.Dispatch<React.SetStateAction<FileReference | null>> = next => {
        if (selection.current) selection.current.setReference(next); else workspaceRef.current?.setReference(next);
    };
    const openSelectedProject = (project: Pick<MotionProject, 'projectId' | 'projectPath'>) => selection.current
        ? workspaceRef.current?.openMotionProject?.(project.projectPath, project.projectId, selection.current)
        : workspaceRef.current?.openMotionProject?.(project.projectPath, project.projectId);
    const openProject = (project: Pick<MotionProject, 'projectId' | 'projectPath' | 'title'>) => perform(async (id, owner) => {
        // The workspace owns validation and startup so navigation cannot discard the request.
        const previous = workspaceRef.current?.reference ?? null;
        let selected: FileReference | undefined;
        if (links.some(link => link.projectId === project.projectId)) {
            if (await workspaceRef.current?.prepareLeave?.() === false || !current(id, owner)) return;
            selected = await establishReference(project, id, owner);
            if (!selected) return;
        }
        const opened = await openSelectedProject(project);
        if (!current(id, owner)) return;
        if (opened === false) {
            if (selected) selectReference(value => value === selected ? previous : value);
            setNotice(copy('当前影片工作台有未保存内容，已取消切换。', 'The current film workspace has unsaved changes, so the switch was cancelled.'));
            return;
        }
        setOpen(false);
    }, true);
    const establishReference = async (project: Pick<MotionProject, 'projectId' | 'projectPath' | 'title'>, id: number, owner: string) => {
        const snapshot = await motionWorkbenchRequest(sessionId, 'motionWorkbenchInspect', { projectPath: project.projectPath });
        if (!current(id, owner) || !connectedRef.current) return undefined;
        if (snapshot.projectId !== project.projectId || snapshot.projectPath !== project.projectPath) throw new Error(copy('工程身份已变化，请刷新列表。', 'The project identity changed. Refresh the list.'));
        const reference: FileReference = { path: filePath(snapshot.projectPath), hash: snapshot.snapshotHash,
            motion: { projectId: snapshot.projectId, projectPath: snapshot.projectPath, title: project.title,
                documentRevision: snapshot.documentRevision, buildId: snapshot.buildId, markerVersion: snapshot.markerVersion, snapshotHash: snapshot.snapshotHash } };
        selectReference(reference);
        return reference;
    };
    const associateAndOpen = async (project: MotionProject, id: number, owner: string) => {
        // Inspect before persisting anything; a changed native identity is never selected.
        const snapshot = await motionWorkbenchRequest(sessionId, 'motionWorkbenchInspect', { projectPath: project.projectPath });
        if (!current(id, owner) || !connectedRef.current) return;
        if (snapshot.projectId !== project.projectId || snapshot.projectPath !== project.projectPath) throw new Error(copy('工程身份已变化，请刷新列表。', 'The project identity changed. Refresh the list.'));
        await linkMotionProject(sessionId, project);
        if (!current(id, owner) || !connectedRef.current) return;
        const previous = workspaceRef.current?.reference ?? null;
        const selected: FileReference = { path: filePath(snapshot.projectPath), hash: snapshot.snapshotHash,
            motion: { projectId: snapshot.projectId, projectPath: snapshot.projectPath, title: project.title,
                documentRevision: snapshot.documentRevision, buildId: snapshot.buildId, markerVersion: snapshot.markerVersion, snapshotHash: snapshot.snapshotHash } };
        selectReference(selected);
        setProjects(values => [project, ...values.filter(value => value.projectId !== project.projectId)]);
        setProjectPath('');
        setNotice(copy('已关联到当前会话，正在打开影片。输入要求后再发送给 AI。', 'Associated with this conversation. Opening the film; send your instructions when ready.'));
        const opened = await openSelectedProject(project);
        if (!current(id, owner)) return;
        if (opened === false) {
            selectReference(value => value === selected ? previous : value);
            setNotice(copy('当前影片工作台有未保存内容，已取消切换。', 'The current film workspace has unsaved changes, so the switch was cancelled.'));
            return;
        }
        setOpen(false);
    };
    const canAssociate = async (id: number, owner: string) => {
        if (await workspaceRef.current?.prepareLeave?.() === false) {
            if (current(id, owner)) setNotice(copy('当前影片工作台有未保存内容，已取消切换。', 'The current film workspace has unsaved changes, so the switch was cancelled.'));
            return false;
        }
        return current(id, owner) && connectedRef.current;
    };
    const link = (project: MotionProject) => perform(async (id, owner) => {
        if (!await canAssociate(id, owner)) return;
        const external = !resolveSessionFilePath(filePath(project.projectPath), session?.metadata?.path ?? root)?.withinSessionRoot;
        const verified = await motionWorkbenchRequest(sessionId, 'motionWorkbenchRegister', { projectPath: project.projectPath, ...(external ? { allowExternal: true as const } : {}) });
        if (!current(id, owner) || !connectedRef.current) return;
        if (verified.projectId !== project.projectId || verified.projectPath !== project.projectPath) throw new Error(copy('工程身份已变化，请刷新列表。', 'The project identity changed. Refresh the list.'));
        await associateAndOpen(verified, id, owner);
    }, true);
    const associatePath = () => perform(async (id, owner) => {
        const path = projectPath.trim();
        if (!/^(\/|[A-Za-z]:[\\/])/.test(path) || path.replaceAll('\\', '/').split('/').some(part => part === '.' || part === '..')) {
            throw new Error(copy('请输入执行机上的工程绝对路径。', 'Enter an absolute project path on the execution machine.'));
        }
        if (!await canAssociate(id, owner)) return;
        const external = !resolveSessionFilePath(filePath(path), session?.metadata?.path ?? root)?.withinSessionRoot;
        const project = await motionWorkbenchRequest(sessionId, 'motionWorkbenchRegister', { projectPath: path, ...(external ? { allowExternal: true as const } : {}) });
        if (!current(id, owner) || !connectedRef.current) return;
        await associateAndOpen(project, id, owner);
    }, true);
    const setTarget = (project: MotionArtifactLink) => perform(async (id, owner) => {
        const snapshot = await motionWorkbenchRequest(sessionId, 'motionWorkbenchInspect', { projectPath: project.projectPath });
        if (!current(id, owner) || !connectedRef.current) return;
        if (snapshot.projectId !== project.projectId || snapshot.projectPath !== project.projectPath) throw new Error(copy('工程身份已变化，请刷新后重选。', 'The project identity changed. Refresh and select it again.'));
        if (!loadMotionLinks(storage.getState().sessions[sessionId]?.metadata, root).some(value => value.projectId === project.projectId)) {
            throw new Error(copy('此会话已移除工程关联，请重新关联。', 'This conversation no longer references the project. Associate it again.'));
        }
        selectReference({ path: filePath(snapshot.projectPath), hash: snapshot.snapshotHash,
            motion: { projectId: snapshot.projectId, projectPath: snapshot.projectPath, title: project.title,
                documentRevision: snapshot.documentRevision, buildId: snapshot.buildId, markerVersion: snapshot.markerVersion, snapshotHash: snapshot.snapshotHash } });
        setNotice(copy('已设为本次修改对象；输入要求后再发送。', 'Selected as the current edit target. Enter your instructions before sending.'));
    }, true);
    const unlink = (project: MotionArtifactLink) => perform(async (id, owner) => {
        const confirmed = await Modal.confirm(copy('移除会话关联', 'Remove conversation reference'),
            copy('只移除此会话的关联，不会删除工程，也不影响其他会话。', 'This removes only this conversation reference. It does not delete the project or affect other conversations.'));
        if (!confirmed || !current(id, owner) || !connectedRef.current) return;
        await unlinkMotionProject(sessionId, project.projectId);
        if (!current(id, owner)) return;
        selectReference(reference => reference?.motion?.projectId === project.projectId ? null : reference);
        setNotice(copy('已移除本会话关联，原工程仍保留。', 'Conversation reference removed. The original project remains.'));
    });
    const openFiles = () => perform(async (id, owner) => {
        await workspaceRef.current?.openReference(root);
        if (current(id, owner)) setOpen(false);
    });
    const createProject = () => {
        if (!onCreateProject) return;
        close();
        onCreateProject();
    };
    const statusContent = <>
        {(busy || workspace.motionProjectOpening) && <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <ActivityIndicator color={theme.colors.textSecondary} />
            <Text style={{ fontSize: 12, color: theme.colors.textSecondary }}>{t(openingFilm || workspace.motionProjectOpening ? 'motionWorkbench.loading' : 'common.loading')}</Text>
        </View>}
        {!connected && <Text accessibilityLiveRegion="polite" style={{ fontSize: 12, color: theme.colors.textSecondary }}>{t('motionWorkbench.offline')}</Text>}
        {!!error && <Text accessibilityRole="alert" selectable style={{ fontSize: 12, color: theme.colors.textDestructive }}>{error}</Text>}
        {!error && !!workspace.motionProjectOpenError && <Text accessibilityRole="alert" selectable style={{ fontSize: 12, color: theme.colors.textDestructive }}>{workspace.motionProjectOpenError}</Text>}
        {!!notice && <Text accessibilityLiveRegion="polite" style={{ fontSize: 12, color: theme.colors.textSecondary }}>{notice}</Text>}
    </>;
    const filtered = candidates.projects.filter(project => `${project.title}\n${project.projectPath}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
    const library = <View style={{ gap: 12, padding: 14, minWidth: 0, maxHeight: '100%' }}>
        <Text style={{ color: theme.colors.textSecondary, fontSize: 12 }}>{copy('选择同一执行机上已有的影片关联到本会话。关联只授权这个影片工程，不改变会话工作目录。尚未登记的工程也可按路径添加。', 'Choose an existing film on this execution machine. Associating grants access to that film project and keeps the conversation working directory. You can also add an unlisted project by path.')}</Text>
        <TextInput testID="motion-artifacts-project-path" accessibilityLabel={copy('影片工程绝对路径', 'Absolute film project path')} placeholder={copy('工程目录的绝对路径', 'Absolute project directory path')} value={projectPath} onChangeText={setProjectPath} editable={!busy}
            placeholderTextColor={theme.colors.input.placeholder} style={{ ...Typography.default(), padding: 10, borderRadius: 8, backgroundColor: theme.colors.input.background, color: theme.colors.input.text, borderWidth: 1, borderColor: theme.colors.divider }} />
        <Button label={copy('授权并关联此工程', 'Grant access and associate project')} icon="link-outline" disabled={busy || !connected || !projectPath.trim()} testID="motion-artifacts-associate-path" onPress={() => { void associatePath(); }} />
        <TextInput accessibilityLabel={t('motionWorkbench.searchProjects')} placeholder={t('motionWorkbench.searchProjects')} value={query} onChangeText={setQuery}
            placeholderTextColor={theme.colors.input.placeholder} style={{ ...Typography.default(), padding: 10, borderRadius: 8, backgroundColor: theme.colors.input.background, color: theme.colors.input.text, borderWidth: 1, borderColor: theme.colors.divider }} />
        <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: 8 }}>
            {filtered.map(project => {
                const associated = links.some(value => value.projectId === project.projectId);
                return <View key={project.projectId} testID={`motion-candidate:${project.projectId}`} style={{ padding: 12, borderWidth: 1, borderColor: theme.colors.divider, borderRadius: 10, gap: 7, backgroundColor: theme.colors.surface }}>
                    <Text numberOfLines={2} style={{ color: theme.colors.text, fontSize: 14, ...Typography.default('semiBold') }}>{project.title}</Text>
                    <Text style={{ color: theme.colors.textSecondary, fontSize: 11 }}>{copy('影片工程', 'Editable film project')}{project.modifiedAt > 0 ? ` · ${new Date(project.modifiedAt).toLocaleString()}` : ''}</Text>
                    <Text numberOfLines={2} style={{ color: theme.colors.textSecondary, fontSize: 11 }}>{project.projectPath}</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                        {(associated || projects.some(value => value.projectId === project.projectId)) && <Button label={copy('打开影片工程机', 'Open film workspace')} icon="film-outline" testID={`motion-candidate-open:${project.projectId}`} disabled={busy || !connected} onPress={() => { void openProject(project); }} />}
                        <Button label={associated ? copy('已关联本会话', 'Associated') : copy('关联到本会话', 'Associate with conversation')} icon="link-outline" selected={associated} testID={`motion-artifact-link:${project.projectId}`} disabled={busy || !connected || associated} onPress={() => { void link(project); }} />
                    </View>
                </View>;
            })}
            {!filtered.length && !busy && !error && connected && <Text style={{ color: theme.colors.textSecondary, fontSize: 12 }}>{candidates.projects.length ? t('motionWorkbench.noMatchingProjects') : t('motionWorkbench.emptyProjects')}</Text>}
        </ScrollView>
        {candidates.truncated && <Text style={{ fontSize: 12, color: theme.colors.textSecondary }}>{t('motionWorkbench.limitedProjects')}</Text>}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {onCreateProject && <Button label={t('motionWorkbench.createProject')} icon="add-outline" disabled={busy || !connected} testID="motion-artifacts-create" onPress={createProject} />}
            {workspace.enabled && <Button label={copy('查看项目文件', 'View project files')} icon="folder-open-outline" disabled={busy || !connected} testID="motion-artifacts-files" onPress={() => { void openFiles(); }} />}
            <Button label={t('fileWorkspace.refresh')} icon="refresh-outline" disabled={busy || !connected} testID="motion-artifacts-refresh" onPress={() => { void load(); }} />
        </View>
    </View>;
    const dialog = <DesktopDialogFrame visible={open} title={copy('项目产物 · 关联到会话', 'Project artifacts · Associate with conversation')} testID="motion-artifacts-dialog" onClose={close} maxWidth={640}>
        {library}
        <View style={{ paddingHorizontal: 14, paddingBottom: 12, gap: 6 }}>{statusContent}</View>
    </DesktopDialogFrame>;
    if (mode === 'request') return dialog;
    return <View testID={mode === 'summary' ? 'motion-artifact-summary' : 'motion-artifact-library'} style={{ minWidth: 0, gap: 8 }}>
        {mode === 'summary' && !!links.length && <Text style={{ color: theme.colors.text, fontSize: 13, ...Typography.default('semiBold') }}>{copy('本会话影片', 'Films referenced here')}</Text>}
        {mode === 'summary' && links.map(project => <View key={project.projectId} testID={`motion-artifact:${project.projectId}`} style={{ padding: 11, borderWidth: 1, borderColor: theme.colors.divider, borderRadius: 10, backgroundColor: theme.colors.surface, gap: 6 }}>
            <Text numberOfLines={2} style={{ color: theme.colors.text, fontSize: 13, ...Typography.default('semiBold') }}>{project.title}</Text>
            <Text style={{ color: theme.colors.textSecondary, fontSize: 11 }}>{copy('影片工程 · 保存在项目中', 'Editable film project · Saved in workspace')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 3 }}>
                <Button label={copy('打开影片工程机', 'Open film workspace')} icon="film-outline" testID={`motion-artifact-open:${project.projectId}`} disabled={busy || !connected} onPress={() => { void openProject(project); }} />
                <Button label={copy('设为本次修改对象', 'Use as current edit target')} selected={workspace.reference?.motion?.projectId === project.projectId} testID={`motion-artifact-target:${project.projectId}`} disabled={busy || !connected} onPress={() => { void setTarget(project); }} />
                <Button label={copy('移除会话关联', 'Remove conversation reference')} icon="unlink-outline" compact testID={`motion-artifact-unlink:${project.projectId}`} disabled={busy || !connected} onPress={() => { void unlink(project); }} />
            </View>
        </View>)}
        <Button label={copy('项目产物 / 关联产物', 'Project artifacts / Associate')} icon="folder-open-outline" popup="dialog" expanded={open} disabled={busy || !connected} testID="motion-artifacts-open" onPress={() => { if (open) close(); else openLibrary(); }} />
        {statusContent}
        {dialog}
    </View>;
}
