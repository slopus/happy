import { fileWorkspaceScope } from './workspaceScope';
import * as React from 'react';
import { Platform } from 'react-native';
import { useDesktopWorkspaceLayout } from '@/hooks/useDesktopWorkspaceLayout';
import { verifyMotionProjectAccess } from '@/components/motionWorkbench/verifyMotionProjectAccess';
import { warmMotionProject } from '@/components/motionWorkbench/studioProjectStartup';
import { storage, useSession, useSocketStatus, useMachine } from '@/sync/storage';
import { accountRuntimeCurrent, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { getServerUrl } from '@/sync/serverConfig';
import { loadFileWorkspaceUI, saveFileWorkspaceUI, loadFileWorkspaceDrafts, saveFileWorkspaceDrafts, loadFileWorkspaceReference, saveFileWorkspaceReference } from '@/sync/persistence';
import { resolveSessionFilePath } from '@/utils/sessionFileLinks';
import { Modal } from '@/modal';
import { t } from '@/text';
import { artifactRequest, artifactInvalidations } from '@/sync/artifactWorkspace';
import { loadWorkspaceVersionOperations, saveWorkspaceVersionOperations } from '@/sync/persistence';
import { VersionController, type RestoreSelection } from './versionController';
import { FileWorkspaceController, type FileWorkspaceIO } from './controller';
import { EventRefreshQueue } from './eventRefreshQueue';
import { readWorkspaceText, writeWorkspaceText } from './fileIO';
import { FileWorkspaceContext, type FileReference, type FileWorkspaceContextValue, type MotionSelectionIntent } from './context';
import { refreshMotionReference } from './motionReferenceContext';
import { motionProjectIntentStore } from './motionProjectIntentStore';

export type FileWorkspaceBinding = {
    root: string; scope: string; machineId: string;
    readOnly?: boolean;
    readBytes: (path: string, signal?: AbortSignal) => Promise<Uint8Array>;
    readText: FileWorkspaceIO['read'];
    writeText: (path: string, content: string, hash: string) => Promise<{ hash: string; fileRevision?: string }>;
};
export function SessionFileWorkspaceProvider({ sessionId, binding, children }: { sessionId: string; binding?: FileWorkspaceBinding; children: React.ReactNode }) {
    const session = useSession(sessionId);
    const root = binding?.root ?? session?.metadata?.path ?? '';
    const { rightPanelAvailable } = useDesktopWorkspaceLayout();
    const enabled = !!binding || (Platform.OS === 'web' && rightPanelAvailable);
    const scope = fileWorkspaceScope(sessionId, root, binding?.machineId ?? session?.metadata?.machineId, binding?.scope);
    return <FileWorkspaceOwner key={scope} {...{ sessionId, root, enabled, scope, binding }}>{children}</FileWorkspaceOwner>;
}
function FileWorkspaceOwner({ sessionId, root, enabled, scope, binding, children }: { sessionId: string; root: string; enabled: boolean; scope: string; binding?: FileWorkspaceBinding; children: React.ReactNode }) {
    const { status: socketStatus } = useSocketStatus();
    const session = useSession(sessionId);
    const machineId = binding?.machineId ?? session?.metadata?.machineId ?? '';
    const transportSession = React.useRef(sessionId);
    transportSession.current = sessionId;
    const machine = useMachine(machineId);
    const versions = React.useMemo(() => new VersionController(root, (method, input) => artifactRequest(machineId, method, input), accountRuntimeCurrent, loadWorkspaceVersionOperations(scope), value => saveWorkspaceVersionOperations(scope, value)), [root, machineId, scope]);
    const versionSnapshot = React.useSyncExternalStore(versions.subscribe, versions.getSnapshot, versions.getSnapshot);
    const initial = React.useMemo(() => loadFileWorkspaceUI(scope), [scope]);
    const drafts = React.useRef(loadFileWorkspaceDrafts(scope));
    const controller = React.useMemo(() => new FileWorkspaceController({ root, allowExternalReadOnly: !binding,
        read: async (path, signal) => {
            const external = !resolveSessionFilePath(path, root)?.withinSessionRoot;
            const mediaPath = /\.(png|jpe?g|gif|webp|avif|mp4|m4v|webm|mov|mp3|wav|m4a|ogg|flac|aac|weba|pdf)$/i.test(path);
            const content = await (binding
                ? binding.readText(path, signal)
                : mediaPath && machineId
                    ? readWorkspaceText(transportSession.current, path, external, { machineId, root: root || undefined, signal })
                    : readWorkspaceText(transportSession.current, path, external));
            if (!content.directory && !external && !binding?.readOnly && machineId && /\.(md|markdown|html?)$/i.test(path)) {
                void versions.current(path).catch(() => {});
            }
            return content;
        },
        write: (path, content, hash) => {
            if (binding?.readOnly || !resolveSessionFilePath(path, root)?.withinSessionRoot) throw new Error(t('projectGoals.readOnlyArchive'));
            if (versions.state(path).pending) throw new Error(t('fileWorkspace.historyPending'));
            return versions.state(path).artifact ? versions.save(path, content, hash) : binding ? binding.writeText(path, content, hash) : writeWorkspaceText(transportSession.current, path, content, hash);
        }, isCurrent: accountRuntimeCurrent,
    }), [binding, root, versions, machineId]);
    const snapshot = React.useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
    const eventRefresh = React.useMemo(() => new EventRefreshQueue(async path => {
        await controller.refresh(path);
        if (versions.state(path).artifact) await versions.load(path, false, false);
    }), [controller, versions, binding?.readOnly]);
    const [draftCacheError, setDraftCacheError] = React.useState(false);
    const [referenceCacheError, setReferenceCacheError] = React.useState(false);
    const [reference, updateReference] = React.useState<FileReference | null>(() => {
        const saved = loadFileWorkspaceReference(scope);
        const resolved = saved && resolveSessionFilePath(saved.path, root);
        return saved && resolved && (resolved.withinSessionRoot || !binding) ? { ...saved, path: resolved.absolutePath } : null;
    });
    const referenceValue = React.useRef(reference);
    const commitReference = React.useCallback((next: React.SetStateAction<FileReference | null>) => {
        const value = typeof next === 'function' ? next(referenceValue.current) : next;
        if (value === referenceValue.current) return false;
        referenceValue.current = value; updateReference(value); return true;
    }, []);
    const [chatWidth, updateChatWidth] = React.useState(initial.width);
    const [chatWidthCustomized, setChatWidthCustomized] = React.useState(initial.widthCustomized ?? false);
    const setChatWidth = React.useCallback((width: number) => { updateChatWidth(width); setChatWidthCustomized(true); }, []);
    const [maximized, setMaximized] = React.useState(false);
    const [openRequestId, setOpenRequestId] = React.useState(0);
    const [locationRequest, setLocationRequest] = React.useState<FileWorkspaceContextValue['locationRequest']>();
    const [motionRequest, setMotionRequest] = React.useState<FileWorkspaceContextValue['motionRequest']>();
    const account = getRuntimeAccountSelection();
    const intentAccount = JSON.stringify([getServerUrl(), account?.key, account?.scope, account?.generation]);
    const intentSessionPath = session?.metadata?.path;
    const intentSessionMachine = session?.metadata?.machineId;
    const motionIntentKey = JSON.stringify([scope, intentAccount, sessionId, machineId, root, intentSessionPath, intentSessionMachine]);
    const intentCurrent = React.useCallback(() => {
        const activeAccount = getRuntimeAccountSelection();
        const activeSession = storage.getState().sessions[sessionId];
        return accountRuntimeCurrent()
            && JSON.stringify([getServerUrl(), activeAccount?.key, activeAccount?.scope, activeAccount?.generation]) === intentAccount
            && !!activeSession && activeSession.metadata?.path === intentSessionPath && activeSession.metadata?.machineId === intentSessionMachine
            && !activeSession.metadata?.conversationDeletePlan && !['archived', 'archiveRequested'].includes(activeSession.metadata?.lifecycleState ?? '');
    }, [intentAccount, sessionId, intentSessionPath, intentSessionMachine]);
    const setReference = React.useCallback<React.Dispatch<React.SetStateAction<FileReference | null>>>(next => {
        if (commitReference(next)) motionProjectIntentStore.invalidateSelection(motionIntentKey);
    }, [motionIntentKey, commitReference]);
    const beginMotionSelection = React.useCallback((): MotionSelectionIntent => {
        const ownsSelection = motionProjectIntentStore.beginSelection(motionIntentKey);
        const isCurrent = () => ownsSelection() && intentCurrent();
        return { isCurrent, setReference(next) { if (isCurrent()) commitReference(next); } };
    }, [motionIntentKey, intentCurrent, commitReference]);
    const subscribeMotionIntent = React.useCallback((listener: () => void) => motionProjectIntentStore.subscribe(motionIntentKey, listener), [motionIntentKey]);
    const readMotionIntent = React.useCallback(() => motionProjectIntentStore.getSnapshot(motionIntentKey), [motionIntentKey]);
    const motionIntent = React.useSyncExternalStore(subscribeMotionIntent, readMotionIntent, readMotionIntent);
    const motionProjectRequest = motionIntent.request;
    const [motionAssociationRequest, setMotionAssociationRequest] = React.useState<FileWorkspaceContextValue['motionAssociationRequest']>();
    const pendingMotionAssociation = React.useRef<FileWorkspaceContextValue['motionAssociationRequest']>(undefined);
    const motionAssociationSequence = React.useRef(0);
    const motionRequestSession = React.useRef(sessionId);
    React.useEffect(() => {
        if (motionRequestSession.current === sessionId) return;
        motionRequestSession.current = sessionId;
        setMotionRequest(undefined);
        pendingMotionAssociation.current = undefined;
        setMotionAssociationRequest(undefined);
    }, [sessionId]);
    const leaveGuard = React.useRef<{ prepare(): Promise<boolean>; cancelStartup?: () => Promise<void> | void } | null>(null);
    const registerMotionLeaveGuard = React.useCallback((prepare: () => Promise<boolean>, cancelStartup?: () => Promise<void> | void) => {
        const guard = { prepare, cancelStartup }; leaveGuard.current = guard;
        return () => { if (leaveGuard.current === guard) leaveGuard.current = null; };
    }, []);
    const prepareLeave = React.useCallback(() => leaveGuard.current?.prepare() ?? Promise.resolve(true), []);
    const restored = React.useRef(false);
    const restoration = React.useMemo(() => {
        let finish!: () => void;
        const ready = new Promise<void>(resolve => { finish = resolve; });
        return { ready, finish };
    }, [controller]);
    const [restoring, setRestoring] = React.useState(true);
    React.useEffect(() => {
        // A cached Task can render before machine keys finish hydrating.
        // Machine metadata is published only after its encryption is initialized.
        if (!enabled || !root || socketStatus !== 'connected' || (binding && !binding.readOnly && !machine) || restored.current) return;
        restored.current = true;
        // Restore only previously opened tabs, bounded to twenty by persistence.
        const reads = initial.tabs.map(path => { const draft = drafts.current[path]; return controller.open(path).then(() => { if (draft) controller.restoreDraft(path, draft); }); });
        void Promise.allSettled(reads).then(() => { setRestoring(false); restoration.finish(); });
        if (initial.active) void controller.open(initial.active);
        if (!initial.open) controller.setOpen(false);
    }, [controller, enabled, initial, root, socketStatus, restoration, binding, !!machine]);
    const lifetime = React.useRef<object | null>(null);
    React.useEffect(() => {
        const token = {}; lifetime.current = token;
        return () => { queueMicrotask(() => { if (lifetime.current === token) {lifetime.current = null; eventRefresh.dispose(); controller.dispose(); versions.dispose(); restoration.finish();} }); };
    }, [controller, versions, eventRefresh, restoration]);
    React.useEffect(() => {
        if (restored.current && !restoring && accountRuntimeCurrent()) saveFileWorkspaceUI(scope, { tabs: snapshot.tabs, active: snapshot.active, open: snapshot.open, width: chatWidth, widthCustomized: chatWidthCustomized });
    }, [scope, restoring, snapshot.tabs, snapshot.active, snapshot.open, chatWidth, chatWidthCustomized]);
    React.useEffect(() => {
        if (restoring || !restored.current || !accountRuntimeCurrent()) return;
        try { setDraftCacheError(!saveFileWorkspaceDrafts(scope, controller.exportDrafts())); } catch { setDraftCacheError(true); }
    }, [scope, restoring, snapshot, controller]);
    React.useEffect(() => {
        if (!enabled || !accountRuntimeCurrent()) return;
        try { saveFileWorkspaceReference(scope, reference); setReferenceCacheError(false); } catch { setReferenceCacheError(true); }
    }, [enabled, scope, reference]);
    const previousSocket = React.useRef(socketStatus);
    React.useEffect(() => {
        const reconnected = socketStatus === 'connected' && previousSocket.current !== 'connected';
        previousSocket.current = socketStatus;
        if (reconnected && restored.current && !restoring) eventRefresh.enqueue(controller.getSnapshot().tabs);
    }, [controller, socketStatus, eventRefresh]);
    const turn = session?.agentState?.turnStatus;
    const terminal = ['completed', 'cancelled', 'failed'].includes(turn?.status ?? '') ? `${turn?.turnId}:${turn?.updatedAt}` : null;
    const previousTurn = React.useRef({ sessionId, terminal, initialized: !!session?.metadata });
    React.useEffect(() => {
        const previous = previousTurn.current;
        // Entering another conversation establishes its historical baseline.
        // Its metadata may arrive after the route switched; that first snapshot
        // is still history, not a new completion of the current conversation.
        if (previous.sessionId !== sessionId || !previous.initialized) {
            previousTurn.current = { sessionId, terminal, initialized: !!session?.metadata };
            return;
        }
        previousTurn.current = { sessionId, terminal, initialized: true };
        if (!terminal || previous.terminal === terminal) return;
        eventRefresh.enqueue(controller.getSnapshot().tabs);
    }, [controller, sessionId, terminal, !!session?.metadata, eventRefresh]);
    const changes = artifactInvalidations(machine?.daemonState);
    const changeSignature = JSON.stringify(changes);
    const seenChanges = React.useRef<Record<string, string>>({});
    React.useEffect(() => {
        for (const change of changes) {
            const key = change.workspaceId + ':' + change.artifactId;
            const revision = change.currentVersionId + ':' + change.workingRevision + ':' + change.sequence;
            if (seenChanges.current[key] === revision) continue;
            seenChanges.current[key] = revision;
            for (const path of controller.getSnapshot().tabs) {
                const a = versions.state(path).artifact;
                if (a?.workspaceId === change.workspaceId && a.id === change.artifactId && !versions.state(path).busy) eventRefresh.enqueue([path]);
            }
        }
    }, [changeSignature, controller, versions, eventRefresh]);
    const restoreVersion = React.useCallback(async (path: string, action?: 'inspect' | 'resume' | 'rollback' | 'retry', selection?: RestoreSelection) => {
        const doc = controller.getSnapshot().documents[path];
        if (binding?.readOnly || doc?.readOnly || !doc || doc.saving || (!action && doc.draft !== doc.content)) return false;
        setReference(value => value?.path === path ? null : value);
        const success = action === 'inspect' ? await versions.inspect(path) : action === 'retry' ? await versions.retryOperation(path) : action ? await versions.resolve(path, action) : await versions.restore(path, selection);
        if (success) {
            await controller.refresh(path);
            await versions.waitForCurrent(path).catch(() => null);
            const document = controller.getSnapshot().documents[path];
            const current = versions.currentForHash(path, document?.error ? null : document?.hash ?? null);
            const entry = current?.manifest.files.find(f => f.path === current.manifest.entryPath);
            if (current && entry && controller.getSnapshot().active === path) setReference({path,hash:entry.sha256,artifact:{workspaceId:current.artifact.workspaceId,artifactId:current.artifact.id,expectedRevision:current.workingRevision,...(current.readRef.kind === 'version' ? {versionId:current.readRef.versionId} : {})}});
        }
        return success;
    }, [controller, versions, binding?.readOnly]);
    const openReference = React.useCallback(async (raw: string) => {
        if (!enabled || !root || !accountRuntimeCurrent()) return;
        let path = raw;
        if (!raw.includes('/') && !raw.includes('\\')) {
            const matches = controller.getSnapshot().tabs.filter(file => file.split('/').pop() === raw);
            if (matches.length > 1) { Modal.alert(t('fileWorkspace.title'), t('fileWorkspace.ambiguous')); return; }
            if (matches.length === 1) path = matches[0];
        }
        const resolved = resolveSessionFilePath(path, root);
        if (!resolved || (binding && !resolved.withinSessionRoot)) { Modal.alert(t('fileWorkspace.title'), t('fileWorkspace.rootUnavailable')); return; }
        // Child navigation effects run before this owner's restoration effect.
        // Finish restoring every cached draft before a new tab can use a slot.
        await restoration.ready;
        if (!lifetime.current || !accountRuntimeCurrent()) return;
        setMaximized(false);
        setLocationRequest(resolved.line ? { path: resolved.absolutePath, line: resolved.line, column: resolved.column } : undefined);
        setOpenRequestId(value => value + 1);
        try { await controller.open(resolved.absolutePath); } catch (error) { Modal.alert(t('fileWorkspace.title'), error instanceof Error && error.message === 'FILE_WORKSPACE_TAB_LIMIT' ? t('fileWorkspace.tooManyTabs') : String(error)); }
    }, [controller, enabled, root, sessionId, restoration, binding]);
    const openMotionProject = React.useCallback(async (projectPath: string, expectedProjectId?: string, selected?: MotionSelectionIntent) => {
        if (!sessionId || binding?.readOnly) return false;
        const selection = selected;
        if (selection && !selection.isCurrent()) return false;
        if (!selection) motionProjectIntentStore.invalidateSelection(motionIntentKey);
        const resolved = resolveSessionFilePath(projectPath.replace(/\/$/, '') + '/mh.json', root);
        if (!resolved) throw new Error(t('fileWorkspace.rootUnavailable'));
        const normalizedProjectPath = resolved.absolutePath.replace(/\/mh\.json$/, '');
        const token = lifetime.current;
        const isCurrent = () => !!token && lifetime.current === token && transportSession.current === sessionId && accountRuntimeCurrent() && (!selection || selection.isCurrent());
        if (!isCurrent() || !await prepareLeave() || !isCurrent()) return false;
        const previousProject = motionProjectIntentStore.getSnapshot(motionIntentKey).request?.projectPath;
        const cancelStartup = leaveGuard.current?.cancelStartup;
        const cancelPrevious = previousProject !== normalizedProjectPath ? cancelStartup : undefined;
        controller.setOpen(false);
        return motionProjectIntentStore.open(motionIntentKey, {
            sessionId, projectPath: normalizedProjectPath, expectedProjectId, isCurrent: selection ? () => intentCurrent() && selection.isCurrent() : intentCurrent,
            beforeVerify: cancelPrevious,
            async verify() {
                if (resolved.withinSessionRoot && expectedProjectId === undefined) return;
                if (Platform.OS !== 'web') throw new Error(t('fileWorkspace.rootUnavailable'));
                const verified = expectedProjectId === undefined
                    ? await verifyMotionProjectAccess(sessionId, normalizedProjectPath)
                    : await verifyMotionProjectAccess(sessionId, normalizedProjectPath, expectedProjectId);
                if (verified !== normalizedProjectPath) throw new Error(t('fileWorkspace.rootUnavailable'));
            },
            onVerified() { if (Platform.OS === 'web') void warmMotionProject(sessionId, normalizedProjectPath).catch(() => {}); },
        });
    }, [sessionId, binding?.readOnly, root, controller, prepareLeave, motionIntentKey, intentCurrent, beginMotionSelection]);
    const closeMotionProject = React.useCallback(() => {
        motionProjectIntentStore.invalidateSelection(motionIntentKey);
        motionProjectIntentStore.close(motionIntentKey);
        if (transportSession.current !== sessionId) return;
        const cancelStartup = leaveGuard.current?.cancelStartup;
        if (cancelStartup) void Promise.resolve().then(() => cancelStartup()).catch(() => {});
    }, [motionIntentKey, sessionId]);
    const requestMotionAssociation = React.useCallback(() => {
        if (Platform.OS !== 'web' || !sessionId || !root || binding?.readOnly || !lifetime.current
            || transportSession.current !== sessionId || !accountRuntimeCurrent()) return;
        const request = { id: ++motionAssociationSequence.current, sessionId };
        pendingMotionAssociation.current = request;
        setMotionAssociationRequest(request);
    }, [sessionId, root, binding?.readOnly]);
    const consumeMotionAssociationRequest = React.useCallback((id: number) => {
        if (pendingMotionAssociation.current?.id !== id || pendingMotionAssociation.current.sessionId !== sessionId
            || transportSession.current !== sessionId || !lifetime.current || !accountRuntimeCurrent()) return false;
        pendingMotionAssociation.current = undefined;
        setMotionAssociationRequest(undefined);
        return true;
    }, [sessionId]);
    const motionContextReaders = React.useRef(new Map<string, () => Promise<string | false>>());
    const registerMotionContextReader = React.useCallback((projectPath: string, reader: () => Promise<string | false>) => {
        motionContextReaders.current.set(projectPath, reader);
        return () => { if (motionContextReaders.current.get(projectPath) === reader) motionContextReaders.current.delete(projectPath); };
    }, []);
    const prepareMotionContext = React.useCallback((reference: FileReference) => {
        const token = lifetime.current;
        return refreshMotionReference(sessionId, reference, {
            isCurrent: () => !!token && lifetime.current === token && transportSession.current === sessionId && intentCurrent(),
            readView: reference.motion ? motionContextReaders.current.get(reference.motion.projectPath) : undefined,
        });
    }, [sessionId, intentCurrent]);
    return <FileWorkspaceContext.Provider value={{ sessionId, machineId: machineId || undefined, readOnly: binding?.readOnly, readBytes: binding?.readBytes, openRequestId, locationRequest, motionRequest, requestMotionAssociation, consumeMotionAssociationRequest, motionAssociationRequest, beginMotionSelection, openMotionProject, motionProjectRequest, motionProjectOpening: motionIntent.opening, motionProjectOpenError: motionIntent.error, closeMotionProject, registerMotionLeaveGuard, prepareLeave, prepareMotionContext, registerMotionContextReader, versions, versionSnapshot, restoreVersion, draftCacheError: draftCacheError || referenceCacheError, enabled, root, controller, snapshot, reference, setReference, openReference, chatWidth, chatWidthCustomized, setChatWidth, maximized, setMaximized }}>{children}</FileWorkspaceContext.Provider>;
}
