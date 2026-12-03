import * as React from 'react';
import { Platform, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useUnistyles } from 'react-native-unistyles';
import { accountRuntimeCurrent, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { loadGoalProjects, loadProjectGoalBoard, resolveProjectSessionWorkspace } from '@/sync/projectGoals';
import { isProjectSessionDeleted } from '@/sync/projectSessionLinks';
import { findSessionWorkspace, goalAssociationWorkspaceRoute, sessionWorkspaceRoute, type WorkspaceSessionMetadata } from '@/utils/sessionWorkspaceRoute';
import { storage } from '@/sync/storage';
import { Modal } from '@/modal';
import { t } from '@/text';
import { GoalBoardButton } from './GoalBoardButton';

/** One focus/user-triggered read, fenced against session, account and focus changes. */
export function SessionWorkspaceLink({ id, metadata, embedded = false, focused, compact = true, floating = false, beforeNavigate }: {
    id: string; metadata?: WorkspaceSessionMetadata | null; embedded?: boolean; focused: boolean; compact?: boolean; floating?: boolean;
    beforeNavigate: () => void;
}) {
    const router = useRouter();
    const { theme } = useUnistyles();
    const machine = storage(state => metadata?.machineId ? state.machines[metadata.machineId] : undefined);
    const owner = getRuntimeAccountSelection();
    const key = JSON.stringify([owner, id, metadata?.machineId, metadata?.path, metadata?.goalBoard?.featurePath, metadata?.goalBoard?.taskId,
        metadata?.goalAssociationRevision, metadata?.goalAssociationSuppressed, machine?.metadata?.goalAssociations, machine?.active, embedded, focused]);
    const context = React.useRef(key); context.current = key;
    const flushDraft = React.useRef(beforeNavigate); flushDraft.current = beforeNavigate;
    const epoch = React.useRef(0);
    const [state, setState] = React.useState({ key, candidate: false, busy: false, title: '' });
    const read = React.useCallback(async (navigate: boolean) => {
        if (context.current !== key || !focused || embedded || !metadata?.machineId || !accountRuntimeCurrent()) return;
        const request = ++epoch.current;
        const current = () => context.current === key && epoch.current === request && accountRuntimeCurrent() && getRuntimeAccountSelection() === owner;
        setState(previous => ({ key, candidate: previous.key === key && previous.candidate, busy: true, title: previous.key === key ? previous.title : '' }));
        try {
            if (isProjectSessionDeleted(id)) throw new Error(t('projectGoals.sessionUnavailable'));
            if (Platform.OS === 'web' && machine?.metadata?.goalAssociations === 1) {
                const { readSessionGoalAssociation } = await import('@/sync/sessionAssociations');
                const association = await readSessionGoalAssociation(id, metadata.machineId, metadata.path);
                if (!current()) return;
                const target = association.target;
                setState({ key, candidate: !!target && association.available !== false, busy: true, title: target?.title ?? '' });
                if (navigate) {
                    if (!target) throw new Error(t('projectGoals.sessionUnavailable'));
                    if (association.available === false) throw new Error(association.unavailableReason ?? t('projectGoals.sessionUnavailable'));
                    flushDraft.current();
                    router.navigate(goalAssociationWorkspaceRoute(id, metadata.machineId, target));
                }
                return;
            }
            if (metadata.goalAssociationSuppressed) { setState({ key, candidate: false, busy: false, title: '' }); return; }
            const projects = await loadGoalProjects(metadata.machineId);
            if (!current()) return;
            const candidate = !!findSessionWorkspace(metadata, projects);
            const scope = findSessionWorkspace(metadata, projects);
            const title = projects.find(project => project.projectPath === scope?.project)?.title ?? '';
            setState({ key, candidate, busy: true, title });
            const resolved = await resolveProjectSessionWorkspace(metadata.machineId, id, metadata);
            if (!current()) return;
            // A null machine result is authoritative for tasks; exact global scopes still use the catalog.
            const legacyScope = findSessionWorkspace(metadata, projects);
            const route = resolved ? { pathname: '/projects' as const, params: {
                machine: metadata.machineId, project: resolved.projectPath, feature: resolved.featurePath,
                task: resolved.taskId, conversation: id, view: 'chat',
            } } : resolved === undefined || (legacyScope && !legacyScope.directoryTask && !legacyScope.taskId)
                ? await sessionWorkspaceRoute(id, metadata, projects, loadProjectGoalBoard) : null;
            if (!current()) return;
            setState({ key, candidate: !!route, busy: true, title });
            if (navigate) {
                if (!route) throw new Error(t('projectGoals.sessionUnavailable'));
                flushDraft.current();
                router.navigate(route);
            }
        } catch (error) {
            if (navigate && current()) Modal.alert(t('projectGoals.sessionUnavailable'), error instanceof Error ? error.message : String(error));
        } finally {
            if (current()) setState(previous => ({ ...previous, busy: false }));
        }
    }, [key]);
    React.useEffect(() => {
        void read(false);
        return () => { epoch.current++; };
    }, [read]);
    if (!embedded && (!metadata?.machineId || metadata.goalAssociationSuppressed || (!metadata.goalBoard && !(state.key === key && state.candidate)))) return null;
    const label = !embedded && state.key === key && state.title ? state.title : t(embedded ? 'projectGoals.openOrdinaryChat' : 'projectGoals.openWorkspace');
    return <GoalBoardButton testID={embedded ? 'project-open-ordinary-chat' : 'session-open-project-workspace'} label={label} tooltip={label}
        variant={floating ? 'chip' : 'toolbar'} disabled={!focused || (!embedded && state.key === key && state.busy)} onPress={() => {
            if (context.current !== key || !focused || !accountRuntimeCurrent() || getRuntimeAccountSelection() !== owner) return;
            // Bypass the sidebar's phone routing policy: this action explicitly opens the ordinary page.
            if (embedded) { flushDraft.current(); router.navigate(`/session/${encodeURIComponent(id)}`); }
            else void read(true);
        }}>
        <Ionicons name={embedded ? 'open-outline' : 'compass-outline'} size={17} color={theme.colors.textLink} />
        {!compact && <Text numberOfLines={1} style={{ color: theme.colors.textLink, fontSize: 12, maxWidth: 160 }}>{label}</Text>}
    </GoalBoardButton>;
}
