import * as React from 'react';
import {
    ActivityIndicator,
    Pressable,
    ScrollView,
    Text,
    TextInput,
    View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { useRouter } from 'expo-router';
import { v4 as uuid } from 'uuid';
import {
    PROJECT_STEWARD_TEMPLATES,
    STEWARD_BOT_MAX_MEMORY_BYTES,
    STEWARD_BOT_MAX_SOUL_BYTES,
    STEWARD_PRESET_CHECKIN_MARKER,
    STEWARD_PRESET_MEMORY_MARKER,
    buildDefaultStewardSoul,
    buildStewardMemoryConsolidationPrompt,
    buildStewardProactiveCheckInPrompt,
    type DelegatedTaskSummary,
    type GoalAuthorAgent,
    type GoalProjectStewardConfigData,
    type ProjectStewardTemplateId,
    type ScheduledTaskAgent,
} from '@slopus/happy-wire';
import { Typography } from '@/constants/Typography';
import { Modal } from '@/modal';
import { SessionAutomationsSection } from '@/components/scheduledTasks/SessionAutomationsSection';
import { isCompatibleScheduledSessionFlavor, mapSessionFlavorToScheduledAgent } from '@/components/scheduledTasks/draft';
import { machineReadGoalStewardConfig, machineWriteGoalStewardConfig } from '@/sync/ops';
import { getRuntimeAccountSelection, accountRuntimeCurrent } from '@/auth/accountRuntime';
import { canScheduleAntigravitySession } from '@/utils/sessionResumeAvailability';
import { storage } from '@/sync/storage';
import type { Session } from '@/sync/storageTypes';
import { sync } from '@/sync/sync';
import { getCurrentLanguage, t } from '@/text';
import { GoalBoardButton as Button } from './GoalBoardButton';
import { ProjectSurfaces } from './ProjectSurfaces';

type BotPanelSubTab = 'home' | 'soul' | 'memory';

export interface ProjectStewardBotPanelProps {
    machineId: string;
    scopePath: string;
    projectTitle: string;
    featureTitle?: string;
    engineeringPath?: string;
    activeSession?: Session;
    offline: boolean;
    readOnly: boolean;
    revision?: string;
    standalone?: boolean;
    onOpenStewardTemplates?: () => void;
    onDraftPrompt?: (text: string, targetSessionId: string) => void;
    onDirtyChange?: (dirty: boolean) => void;
    onNavigateAway?: () => void;
}

const EXECUTORS: ReadonlyArray<{ id: GoalAuthorAgent; label: string }> = [
    { id: 'codex', label: 'Codex' },
    { id: 'antigravity', label: 'Antigravity' },
    { id: 'claude', label: 'Claude' },
];

// Module-scoped sticky create UUIDs survive panel unmount/remount so lost-response retries hit server PUT idempotency.
const pendingPresetIds = new Map<string, string>();
export function __resetStewardPendingPresetIdsForTest() {
    pendingPresetIds.clear();
}

interface ManagedSessionItem {
    id: string;
    title: string;
    status: DelegatedTaskSummary['status'];
    agent?: string;
    roleName?: string;
    childSessionId?: string;
    updatedAt: number;
}

function normalizeScope(value?: string | null): string {
    return (value ?? '').trim().replace(/[\\/]+$/, '');
}

function isStewardSessionForScope(session: Session | undefined, machineId: string, scopePath: string): session is Session {
    if (!session?.metadata) return false;
    if (!session.metadata.machineId || session.metadata.machineId !== machineId) return false;
    if (session.metadata.lifecycleState === 'archived' || session.metadata.lifecycleState === 'archiveRequested') return false;
    if (session.metadata.application || session.metadata.delegatedTask || session.metadata.parentSessionId) return false;
    const binding = session.metadata.goalBoard;
    if (!binding?.stewardBot) return false;
    return normalizeScope(binding.featurePath) === normalizeScope(scopePath);
}

function classifyStewardPresetKind(prompt: unknown): 'memory' | 'checkin' | null {
    if (typeof prompt !== 'string') return null;
    const hasMemory = prompt.includes(STEWARD_PRESET_MEMORY_MARKER);
    const hasCheckin = prompt.includes(STEWARD_PRESET_CHECKIN_MARKER);
    if (hasMemory && hasCheckin) return null;
    if (hasMemory) return 'memory';
    if (hasCheckin) return 'checkin';
    return null;
}

function utf8Bytes(value: string): number {
    try {
        return new TextEncoder().encode(value).length;
    } catch {
        return value.length;
    }
}

function accountKey(): string {
    const a = getRuntimeAccountSelection();
    return JSON.stringify([a?.key, a?.generation, a?.serverUrl]);
}

function formatKb(bytes: number): string {
    return `${(bytes / 1024).toFixed(1)} KB`;
}

function resolveTimezone(): string {
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai';
    } catch {
        return 'Asia/Shanghai';
    }
}

function sortManagedItems(items: ManagedSessionItem[]): ManagedSessionItem[] {
    const rank = (status: DelegatedTaskSummary['status']) => {
        if (status === 'waiting-for-input') return 0;
        if (status === 'running' || status === 'starting') return 1;
        if (status === 'failed' || status === 'interrupted') return 2;
        return 3;
    };
    return [...items].sort((a, b) => {
        const diff = rank(a.status) - rank(b.status);
        if (diff !== 0) return diff;
        return b.updatedAt - a.updatedAt;
    });
}

function inferIndependentChildStatus(session: Session): DelegatedTaskSummary['status'] {
    const pendingRequests = Object.keys(session.agentState?.requests ?? {}).length;
    if (pendingRequests > 0) return 'waiting-for-input';
    const turnStatus = session.agentState?.turnStatus?.status;
    if (turnStatus === 'running' || session.thinking) return 'running';
    if (turnStatus === 'failed') return 'failed';
    if (turnStatus === 'cancelled') return 'cancelled';
    if (session.metadata?.lifecycleState === 'archived') return 'completed';
    return 'completed';
}

export function ProjectStewardBotPanel(props: ProjectStewardBotPanelProps) {
    const {
        machineId,
        scopePath,
        projectTitle,
        featureTitle,
        engineeringPath,
        activeSession: propSession,
        offline,
        readOnly,
        revision,
        standalone = false,
        onOpenStewardTemplates,
        onDraftPrompt,
        onDirtyChange,
        onNavigateAway,
    } = props;
    const { theme } = useUnistyles();
    const surfaces = React.useContext(ProjectSurfaces);
    const router = useRouter();

    const allSessions = storage(state => state.sessions);
    const propExecutionId = (propSession as (Session & { executionSessionId?: string }) | undefined)?.executionSessionId;
    const resolvedPropSession = (propExecutionId ? allSessions[propExecutionId] : undefined)
        ?? (propSession?.id ? allSessions[propSession.id] : undefined)
        ?? propSession;

    // Only bind Bot telemetry & scheduled automations to an actual Steward Bot session belonging to this scope.
    const stewardSession = React.useMemo<Session | undefined>(() => {
        if (isStewardSessionForScope(resolvedPropSession, machineId, scopePath)) {
            return resolvedPropSession;
        }
        const candidates = Object.values(allSessions)
            .filter(candidate => isStewardSessionForScope(candidate, machineId, scopePath))
            .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
        return candidates[0];
    }, [resolvedPropSession, allSessions, machineId, scopePath]);

    const viewingOrdinarySession = Boolean(resolvedPropSession && !isStewardSessionForScope(resolvedPropSession, machineId, scopePath));

    const [subTab, setSubTab] = React.useState<BotPanelSubTab>('home');
    const [loading, setLoading] = React.useState(false);
    const [saving, setSaving] = React.useState(false);
    const [presetBusy, setPresetBusy] = React.useState<'memory' | 'checkin' | null>(null);
    const [error, setError] = React.useState<string | null>(null);
    const [savedNotice, setSavedNotice] = React.useState(false);
    const [conflictConfig, setConflictConfig] = React.useState<GoalProjectStewardConfigData | null>(null);

    const [loadedConfig, setLoadedConfig] = React.useState<GoalProjectStewardConfigData | null>(null);
    const [botName, setBotName] = React.useState('');
    const [defaultAgent, setDefaultAgent] = React.useState<GoalAuthorAgent>('codex');
    const [templateId, setTemplateId] = React.useState<ProjectStewardTemplateId>('multi-model-dev');
    const [editEngineeringPath, setEditEngineeringPath] = React.useState(engineeringPath ?? '');
    const [soulDraft, setSoulDraft] = React.useState('');
    const [memoryDraft, setMemoryDraft] = React.useState('');

    const aliveRef = React.useRef(true);
    const loadSeqRef = React.useRef(0);
    const dirtyRef = React.useRef(false);

    React.useEffect(() => {
        aliveRef.current = true;
        return () => {
            aliveRef.current = false;
            onDirtyChange?.(false);
        };
    }, [onDirtyChange]);

    const isDirty = React.useMemo(() => {
        if (!loadedConfig) return false;
        return (
            botName.trim() !== loadedConfig.profile.name
            || defaultAgent !== loadedConfig.profile.defaultAgent
            || templateId !== loadedConfig.profile.templateId
            || editEngineeringPath.trim() !== (loadedConfig.profile.engineeringPath ?? '')
            || soulDraft !== loadedConfig.soul
            || memoryDraft !== loadedConfig.memory
        );
    }, [loadedConfig, botName, defaultAgent, templateId, editEngineeringPath, soulDraft, memoryDraft]);

    dirtyRef.current = isDirty;

    React.useEffect(() => {
        onDirtyChange?.(isDirty);
    }, [isDirty, onDirtyChange]);

    const applyLoadedConfig = React.useCallback((data: GoalProjectStewardConfigData) => {
        setLoadedConfig(data);
        setBotName(data.profile.name);
        setDefaultAgent(data.profile.defaultAgent);
        setTemplateId(data.profile.templateId);
        setEditEngineeringPath(data.profile.engineeringPath ?? '');
        setSoulDraft(data.soul);
        setMemoryDraft(data.memory);
        setConflictConfig(null);
    }, []);

    const fetchConfig = React.useCallback(async (forceOverwrite = false) => {
        if (!machineId || !scopePath || offline) return;
        const seq = ++loadSeqRef.current;
        const owner = accountKey();
        setLoading(true);
        setError(null);
        const result = await machineReadGoalStewardConfig(machineId, {
            scopePath,
            language: getCurrentLanguage(),
        });
        if (!aliveRef.current || seq !== loadSeqRef.current || !accountRuntimeCurrent() || accountKey() !== owner) return;
        setLoading(false);
        if (!result.success) {
            setError(result.error);
            return;
        }
        const data: GoalProjectStewardConfigData = {
            initialized: result.initialized,
            scopePath: result.scopePath,
            soulPath: result.soulPath,
            memoryPath: result.memoryPath,
            profilePath: result.profilePath,
            profile: result.profile,
            soul: result.soul,
            memory: result.memory,
            revision: result.revision,
        };
        if (forceOverwrite || !dirtyRef.current) {
            applyLoadedConfig(data);
        }
    }, [machineId, scopePath, offline, applyLoadedConfig]);

    const prevTargetKeyRef = React.useRef('');
    React.useEffect(() => {
        const targetKey = JSON.stringify([machineId, scopePath]);
        const targetChanged = targetKey !== prevTargetKeyRef.current;
        prevTargetKeyRef.current = targetKey;
        if (targetChanged) {
            setSavedNotice(false);
            setConflictConfig(null);
            void fetchConfig(true);
            return;
        }
        // On reconnect within the same scope, refresh without discarding unsaved local edits.
        if (!offline) {
            void fetchConfig(false);
        }
    }, [machineId, scopePath, offline, fetchConfig]);

    React.useEffect(() => {
        if (!revision) return;
        void fetchConfig(false);
    }, [revision, fetchConfig]);

    // Subscribe to scheduled tasks so preset buttons know exact state of Memory Consolidation / Proactive Check-in.
    const scheduledSnapshot = React.useSyncExternalStore(
        sync.scheduledTasks.subscribe,
        sync.scheduledTasks.getSnapshot,
    );
    React.useEffect(() => {
        if (!stewardSession) return;
        if (typeof sync.scheduledTasks.retainVisible === 'function') {
            return sync.scheduledTasks.retainVisible();
        }
        sync.scheduledTasks.setVisible(true);
        return () => sync.scheduledTasks.setVisible(false);
    }, [stewardSession?.id]);

    const boundTasks = React.useMemo(
        () => stewardSession ? scheduledSnapshot.tasks.filter(task => task.conversationSessionId === stewardSession.id) : [],
        [scheduledSnapshot.tasks, stewardSession],
    );
    const hasUndecryptedBoundTask = React.useMemo(
        () => boundTasks.some(task => task.config === null),
        [boundTasks],
    );
    const scheduledReady = scheduledSnapshot.revision > 0 && !scheduledSnapshot.loading && !scheduledSnapshot.error;
    const memoryTask = React.useMemo(
        () => boundTasks.find(task => classifyStewardPresetKind(task.config?.prompt) === 'memory'),
        [boundTasks],
    );
    const checkInTask = React.useMemo(
        () => boundTasks.find(task => classifyStewardPresetKind(task.config?.prompt) === 'checkin'),
        [boundTasks],
    );

    // Clear sticky create UUID once the task appears in server state.
    React.useEffect(() => {
        if (!stewardSession) return;
        const owner = accountKey();
        if (memoryTask) pendingPresetIds.delete(JSON.stringify([owner, stewardSession.id, 'memory']));
        if (checkInTask) pendingPresetIds.delete(JSON.stringify([owner, stewardSession.id, 'checkin']));
    }, [stewardSession, memoryTask, checkInTask]);

    // Combine BOTH delegationV2 tasks AND independent start_session child sessions owned by this Steward Bot.
    const managedItems = React.useMemo<ManagedSessionItem[]>(() => {
        if (!stewardSession) return [];
        const ownerId = (stewardSession as Session & { executionSessionId?: string }).executionSessionId ?? stewardSession.id;
        const rawTasks = stewardSession.metadata?.delegationV2?.tasks ?? stewardSession.metadata?.delegatedTasks ?? [];
        const delegatedItems: ManagedSessionItem[] = rawTasks
            .filter(item => item.parentSessionId === ownerId)
            .map(item => ({
                id: item.id,
                title: item.title,
                status: item.status,
                agent: item.agent,
                roleName: item.roleName,
                childSessionId: item.childSessionId,
                updatedAt: item.updatedAt ?? item.startedAt ?? 0,
            }));

        const seenChildIds = new Set(
            delegatedItems.map(item => item.childSessionId).filter((id): id is string => Boolean(id)),
        );
        const independentItems: ManagedSessionItem[] = [];
        for (const candidate of Object.values(allSessions)) {
            if (!candidate || candidate.id === ownerId || seenChildIds.has(candidate.id)) continue;
            // Require linkedChildSession === true so ordinary user forks (which also have parentSessionId) are never miscounted.
            if (candidate.metadata?.parentSessionId !== ownerId || candidate.metadata?.linkedChildSession !== true) continue;
            independentItems.push({
                id: `independent:${candidate.id}`,
                title: candidate.metadata?.summary?.text || candidate.metadata?.name || candidate.id,
                status: inferIndependentChildStatus(candidate),
                agent: candidate.metadata?.flavor ?? undefined,
                childSessionId: candidate.id,
                updatedAt: candidate.updatedAt ?? 0,
            });
        }
        return sortManagedItems([...delegatedItems, ...independentItems]);
    }, [stewardSession, allSessions]);

    const managedCounts = React.useMemo(() => {
        let running = 0;
        let waiting = 0;
        let completed = 0;
        for (const item of managedItems) {
            if (item.status === 'waiting-for-input') waiting++;
            else if (item.status === 'running' || item.status === 'starting') running++;
            else if (item.status === 'completed') completed++;
        }
        return { total: managedItems.length, running, waiting, completed };
    }, [managedItems]);

    const activeFlavor = stewardSession?.metadata?.flavor;
    const isAntigravitySteward = activeFlavor?.trim().toLowerCase() === 'antigravity';
    const machineRecord = storage(state => state.machines?.[machineId]);
    const machineSupportsAntigravitySchedule = machineRecord?.metadata?.scheduledTasksAntigravity === 1;
    const canScheduleOnSession = Boolean(
        stewardSession
        && !readOnly
        && !offline
        && isCompatibleScheduledSessionFlavor(activeFlavor)
        && (!isAntigravitySteward || (canScheduleAntigravitySession(stewardSession, machineRecord) && machineSupportsAntigravitySchedule)),
    );
    const scheduledAgent: ScheduledTaskAgent = mapSessionFlavorToScheduledAgent(activeFlavor);

    const soulBytes = React.useMemo(() => utf8Bytes(soulDraft), [soulDraft]);
    const memoryBytes = React.useMemo(() => utf8Bytes(memoryDraft), [memoryDraft]);
    const sizeExceeded = soulBytes > STEWARD_BOT_MAX_SOUL_BYTES || memoryBytes > STEWARD_BOT_MAX_MEMORY_BYTES;

    const handleSave = React.useCallback(async () => {
        if (!loadedConfig || saving || readOnly || offline || sizeExceeded) return;
        const trimmedName = botName.trim() || loadedConfig.profile.name;
        const owner = accountKey();
        setSaving(true);
        setError(null);
        setSavedNotice(false);
        // Always send expectedRevision (including 'uninitialized' sentinel on first write) so concurrent edits never silently overwrite.
        const result = await machineWriteGoalStewardConfig(machineId, {
            scopePath,
            expectedRevision: loadedConfig.revision,
            profile: {
                name: trimmedName,
                templateId,
                defaultAgent,
                ...(editEngineeringPath.trim() ? { engineeringPath: editEngineeringPath.trim() } : {}),
                proactivePush: loadedConfig.profile.proactivePush,
            },
            soul: soulDraft,
            memory: memoryDraft,
            language: getCurrentLanguage(),
        });
        if (!aliveRef.current || !accountRuntimeCurrent() || accountKey() !== owner) return;
        setSaving(false);
        if (!result.success) {
            if (result.code === 'CONFLICT' && result.current) {
                setConflictConfig(result.current);
            }
            setError(result.error);
            return;
        }
        applyLoadedConfig({
            initialized: result.initialized,
            scopePath: result.scopePath,
            soulPath: result.soulPath,
            memoryPath: result.memoryPath,
            profilePath: result.profilePath,
            profile: result.profile,
            soul: result.soul,
            memory: result.memory,
            revision: result.revision,
        });
        setSavedNotice(true);
    }, [
        loadedConfig, saving, readOnly, offline, sizeExceeded, botName, machineId,
        scopePath, templateId, defaultAgent, editEngineeringPath, soulDraft, memoryDraft, applyLoadedConfig,
    ]);

    const handleResetTemplateSoul = React.useCallback((nextTemplate: ProjectStewardTemplateId) => {
        setTemplateId(nextTemplate);
        setSoulDraft(buildDefaultStewardSoul({
            templateId: nextTemplate,
            botName: botName.trim() || undefined,
            projectTitle,
            featureTitle,
            scopePath,
            engineeringPath: editEngineeringPath.trim() || engineeringPath,
            language: getCurrentLanguage(),
        }));
        setSavedNotice(false);
    }, [botName, projectTitle, featureTitle, scopePath, editEngineeringPath, engineeringPath]);

    const handleEnableOrRunPreset = React.useCallback(async (kind: 'memory' | 'checkin') => {
        if (!stewardSession || !canScheduleOnSession || !scheduledReady || presetBusy) return;
        const existing = kind === 'memory' ? memoryTask : checkInTask;
        if (!existing && hasUndecryptedBoundTask) return;
        const owner = accountKey();
        setPresetBusy(kind);
        setError(null);
        try {
            if (existing) {
                if (!existing.enabled) {
                    await sync.scheduledTasks.toggle(existing, true);
                } else {
                    const runRequestId = typeof sync.scheduledTasks.getOrCreateRunRequestId === 'function'
                        ? sync.scheduledTasks.getOrCreateRunRequestId(existing.id, uuid)
                        : uuid();
                    await sync.scheduledTasks.runNow(existing.id, runRequestId, stewardSession.id);
                    if (typeof sync.scheduledTasks.clearRunRequestId === 'function') {
                        sync.scheduledTasks.clearRunRequestId(existing.id, runRequestId);
                    }
                }
            } else {
                const key = JSON.stringify([owner, stewardSession.id, kind]);
                let id = pendingPresetIds.get(key);
                if (!id) {
                    id = uuid();
                    pendingPresetIds.set(key, id);
                }
                const lang = getCurrentLanguage();
                const isZh = lang.startsWith('zh');
                const title = kind === 'memory'
                    ? (isZh ? `整理记忆 · ${projectTitle}` : `Consolidate Memory · ${projectTitle}`)
                    : (isZh ? `主动巡检 · ${projectTitle}` : `Proactive Check-in · ${projectTitle}`);
                const prompt = kind === 'memory'
                    ? buildStewardMemoryConsolidationPrompt({ scopePath, projectTitle, language: lang })
                    : buildStewardProactiveCheckInPrompt({ scopePath, projectTitle, language: lang });
                const directory = stewardSession.metadata?.path || editEngineeringPath.trim() || scopePath;
                const saved = await sync.scheduledTasks.save(
                    {
                        id,
                        machineId,
                        rule: {
                            type: 'daily',
                            time: kind === 'memory' ? '22:30' : '09:30',
                            timezone: resolveTimezone(),
                        },
                        enabled: true,
                        newChatEachRun: false,
                        notificationPolicy: 'all',
                        conversationSessionId: stewardSession.id,
                    },
                    {
                        title,
                        prompt,
                        directory,
                        agent: scheduledAgent,
                        permissionMode: kind === 'memory'
                            ? (scheduledAgent === 'antigravity' ? 'default' : 'acceptEdits')
                            : 'read-only',
                    },
                    -1,
                );
                if (saved) {
                    pendingPresetIds.delete(key);
                }
            }
        } catch (err) {
            if (!aliveRef.current || !accountRuntimeCurrent() || accountKey() !== owner) return;
            const message = err instanceof Error ? err.message : t('scheduledTasks.operationError');
            setError(message);
            Modal.alert(t('common.error'), message);
        } finally {
            if (aliveRef.current) setPresetBusy(null);
        }
    }, [
        stewardSession, canScheduleOnSession, scheduledReady, hasUndecryptedBoundTask, presetBusy, memoryTask, checkInTask,
        projectTitle, scopePath, editEngineeringPath, machineId, scheduledAgent,
    ]);

    const canDraftIntoCurrentChat = Boolean(
        onDraftPrompt
        && stewardSession
        && resolvedPropSession
        && (resolvedPropSession.id === stewardSession.id || propExecutionId === stewardSession.id),
    );
    const canRunEnabledMemoryNow = Boolean(canScheduleOnSession && scheduledReady && memoryTask?.enabled);
    // One-shot memory consolidation MUST NEVER silently create or re-enable a recurring daily schedule.
    const canConsolidateNow = Boolean(
        !readOnly
        && !offline
        && (canRunEnabledMemoryNow || canDraftIntoCurrentChat),
    );

    const handleConsolidateMemoryNow = React.useCallback(() => {
        if (!canConsolidateNow) return;
        if (canRunEnabledMemoryNow) {
            void handleEnableOrRunPreset('memory');
            return;
        }
        if (canDraftIntoCurrentChat && onDraftPrompt && stewardSession) {
            onDraftPrompt(buildStewardMemoryConsolidationPrompt({
                scopePath,
                projectTitle,
                language: getCurrentLanguage(),
            }), stewardSession.id);
        }
    }, [canConsolidateNow, canRunEnabledMemoryNow, canDraftIntoCurrentChat, handleEnableOrRunPreset, onDraftPrompt, stewardSession, scopePath, projectTitle]);

    const confirmLeaveIfDirty = React.useCallback(async (): Promise<boolean> => {
        if (!dirtyRef.current) return true;
        const confirmed = await Modal.confirm(t('projectGoals.stewardUnsavedLeaveTitle'), '');
        if (!confirmed) return false;
        onDirtyChange?.(false);
        return true;
    }, [onDirtyChange]);

    const openChildSession = React.useCallback((childSessionId: string) => {
        void confirmLeaveIfDirty().then(allowed => {
            if (!allowed) return;
            onNavigateAway?.();
            router.push(`/session/${encodeURIComponent(childSessionId)}` as any);
        });
    }, [confirmLeaveIfDirty, onNavigateAway, router]);

    const cardSurfaceStyle = {
        backgroundColor: standalone ? theme.colors.surfaceHigh : (surfaces?.surface ?? theme.colors.surface),
        borderColor: theme.colors.divider,
    };

    const botLiveStatus = !stewardSession
        ? { label: t('projectGoals.stewardBotNotStarted'), tone: 'muted' as const }
        : managedCounts.waiting > 0
            ? { label: t('projectGoals.stewardNeedsYou'), tone: 'warning' as const }
            : stewardSession.agentState?.turnStatus?.status === 'running' || managedCounts.running > 0
                ? { label: t('projectGoals.stewardBotActive'), tone: 'active' as const }
                : { label: t('projectGoals.stewardBotIdle'), tone: 'ok' as const };

    const statusColor = botLiveStatus.tone === 'warning'
        ? (theme.colors.warning ?? theme.colors.textLink)
        : botLiveStatus.tone === 'active'
            ? theme.colors.textLink
            : botLiveStatus.tone === 'ok'
                ? (theme.colors.success ?? theme.colors.status?.connected ?? theme.colors.textLink)
                : theme.colors.textSecondary;

    const renderPresetCard = (kind: 'memory' | 'checkin') => {
        const existing = kind === 'memory' ? memoryTask : checkInTask;
        const isMemory = kind === 'memory';
        const iconName = isMemory ? 'sparkles-outline' : 'notifications-outline';
        const title = t(isMemory ? 'projectGoals.stewardPresetConsolidateMemory' : 'projectGoals.stewardPresetProactiveCheckin');
        const desc = t(isMemory ? 'projectGoals.stewardPresetConsolidateMemoryDesc' : 'projectGoals.stewardPresetProactiveCheckinDesc');
        const statusTag = existing
            ? (existing.enabled ? t('projectGoals.stewardPresetEnabled') : t('projectGoals.stewardPresetPaused'))
            : null;
        const actionLabel = existing
            ? (existing.enabled ? t('projectGoals.stewardPresetRunNow') : t('projectGoals.stewardPresetResume'))
            : t('projectGoals.stewardPresetEnable');
        return (
            <View style={[styles.presetCard, cardSurfaceStyle]} testID={`steward-preset-${kind}`}>
                <View style={styles.presetTextCol}>
                    <View style={styles.presetTitleRow}>
                        <Ionicons name={iconName} size={14} color={theme.colors.textLink} />
                        <Text style={styles.presetTitle}>{title}</Text>
                        {statusTag && (
                            <Text style={[styles.enabledTag, { color: existing?.enabled ? theme.colors.textLink : theme.colors.textSecondary }]}>
                                {statusTag}
                            </Text>
                        )}
                    </View>
                    <Text style={styles.meta}>{desc}</Text>
                </View>
                <Button
                    variant={existing?.enabled ? 'toolbar' : 'primary'}
                    disabled={presetBusy !== null || !scheduledReady || (!existing && hasUndecryptedBoundTask)}
                    label={actionLabel}
                    onPress={() => { void handleEnableOrRunPreset(kind); }}
                    testID={`steward-preset-${kind}-btn`}
                >
                    {presetBusy === kind
                        ? <ActivityIndicator size="small" color={theme.colors.textLink} />
                        : <Text style={styles.link}>{actionLabel}</Text>}
                </Button>
            </View>
        );
    };

    return (
        <View style={[styles.root, standalone && { backgroundColor: theme.colors.surface }]} testID="project-steward-bot-panel">
            <View style={styles.subTabBar}>
                {([
                    ['home', t('projectGoals.stewardSubtabHome'), 'pulse-outline'],
                    ['soul', t('projectGoals.stewardSubtabSoul'), 'sparkles-outline'],
                    ['memory', t('projectGoals.stewardSubtabMemory'), 'library-outline'],
                ] as const).map(([key, label, icon]) => {
                    const selected = subTab === key;
                    return (
                        <Pressable
                            key={key}
                            accessibilityRole="tab"
                            accessibilityState={{ selected }}
                            onPress={() => setSubTab(key)}
                            testID={`steward-subtab-${key}`}
                            style={({ pressed }) => [
                                styles.subTab,
                                selected && { backgroundColor: theme.colors.surfaceSelected, borderColor: theme.colors.textLink },
                                !selected && pressed && { backgroundColor: theme.colors.surfacePressed },
                            ]}
                        >
                            <Ionicons name={icon} size={13} color={selected ? theme.colors.textLink : theme.colors.textSecondary} />
                            <Text numberOfLines={1} style={[styles.subTabText, selected && { color: theme.colors.textLink }]}>
                                {label}
                            </Text>
                        </Pressable>
                    );
                })}
            </View>

            {error && (
                <View style={styles.errorBanner} accessibilityRole="alert" testID="steward-bot-error">
                    <Text style={styles.errorText}>{error}</Text>
                </View>
            )}

            {conflictConfig && (
                <View style={[styles.conflictBanner, cardSurfaceStyle]} testID="steward-bot-conflict">
                    <Text style={styles.meta}>{t('projectGoals.stewardConflictTitle')}</Text>
                    <Button
                        variant="toolbar"
                        label={t('projectGoals.stewardConflictReload')}
                        onPress={() => applyLoadedConfig(conflictConfig)}
                        testID="steward-bot-reload-conflict"
                    >
                        <Ionicons name="refresh-outline" size={14} color={theme.colors.textLink} />
                        <Text style={styles.link}>{t('projectGoals.stewardConflictReload')}</Text>
                    </Button>
                </View>
            )}

            <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
                {loading && !loadedConfig ? (
                    <View style={styles.loadingRow}>
                        <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                        <Text style={styles.meta}>{t('common.loading')}</Text>
                    </View>
                ) : subTab === 'home' ? (
                    <>
                        {/* Bot identity & live status card */}
                        <View style={[styles.card, cardSurfaceStyle]} testID="steward-bot-status-card">
                            <View style={styles.botHeaderRow}>
                                <View style={[styles.botAvatar, { backgroundColor: theme.colors.surfaceSelected }]}>
                                    <Ionicons name="sparkles" size={18} color={theme.colors.textLink} />
                                </View>
                                <View style={styles.botTitleBlock}>
                                    <Text numberOfLines={1} style={styles.botName}>
                                        {botName || loadedConfig?.profile.name || `${projectTitle} ${t('projectGoals.stewardPanelTitle')}`}
                                    </Text>
                                    <View style={styles.statusRow}>
                                        <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
                                        <Text numberOfLines={1} style={styles.meta}>
                                            {botLiveStatus.label}
                                            {activeFlavor ? ` · ${activeFlavor}` : ''}
                                        </Text>
                                    </View>
                                </View>
                                {!readOnly && !offline && onOpenStewardTemplates && (
                                    <Button
                                        variant="toolbar"
                                        label={t('projectGoals.stewardStartBotNow')}
                                        onPress={onOpenStewardTemplates}
                                        testID="steward-panel-launch-bot"
                                    >
                                        <Ionicons name="add-circle-outline" size={15} color={theme.colors.textLink} />
                                        <Text style={styles.link}>{stewardSession ? t('projectGoals.stewardTemplates') : t('projectGoals.stewardStartBotNow')}</Text>
                                    </Button>
                                )}
                            </View>
                            {!stewardSession && (
                                <Text style={styles.meta}>
                                    {t(viewingOrdinarySession ? 'projectGoals.stewardNonBotSessionHint' : 'projectGoals.stewardNoActiveSessionHint')}
                                </Text>
                            )}
                        </View>

                        {/* Managed child sessions live awareness */}
                        <View style={styles.section} testID="steward-managed-sessions">
                            <View style={styles.sectionHead}>
                                <Text style={styles.sectionTitle}>{t('projectGoals.stewardManagedSessions')}</Text>
                                <Text style={styles.meta}>
                                    {t('projectGoals.stewardManagedCount', {
                                        total: managedCounts.total,
                                        running: managedCounts.running,
                                        waiting: managedCounts.waiting,
                                    })}
                                </Text>
                            </View>
                            {managedItems.length === 0 ? (
                                <View style={[styles.card, cardSurfaceStyle]}>
                                    <Text style={styles.meta}>{t('projectGoals.stewardManagedEmpty')}</Text>
                                </View>
                            ) : (
                                <View style={styles.listGap}>
                                    {managedItems.map(item => {
                                        const waiting = item.status === 'waiting-for-input';
                                        const running = item.status === 'running' || item.status === 'starting';
                                        const done = item.status === 'completed';
                                        const badgeLabel = waiting
                                            ? t('projectGoals.stewardNeedsYou')
                                            : running
                                                ? t('projectGoals.stewardStatusRunning')
                                                : done
                                                    ? t('projectGoals.stewardStatusDone')
                                                    : t('projectGoals.stewardStatusFailed');
                                        const badgeColor = waiting
                                            ? (theme.colors.warning ?? theme.colors.textLink)
                                            : running
                                                ? theme.colors.textLink
                                                : done
                                                    ? (theme.colors.success ?? theme.colors.status?.connected ?? theme.colors.textSecondary)
                                                    : theme.colors.textDestructive;
                                        return (
                                            <Pressable
                                                key={item.id}
                                                disabled={!item.childSessionId}
                                                onPress={() => item.childSessionId && openChildSession(item.childSessionId)}
                                                testID={`steward-managed-task-${item.id}`}
                                                style={({ pressed }) => [
                                                    styles.managedRow,
                                                    cardSurfaceStyle,
                                                    waiting && { borderColor: badgeColor },
                                                    pressed && item.childSessionId && { backgroundColor: theme.colors.surfacePressed },
                                                ]}
                                            >
                                                <View style={styles.managedRowMain}>
                                                    <View style={styles.managedBadgeRow}>
                                                        <View style={[styles.statusDot, { backgroundColor: badgeColor }]} />
                                                        <Text style={[styles.badgeLabel, { color: badgeColor }]}>{badgeLabel}</Text>
                                                        <Text numberOfLines={1} style={styles.meta}>
                                                            {[item.roleName, item.agent].filter(Boolean).join(' · ')}
                                                        </Text>
                                                    </View>
                                                    <Text numberOfLines={2} style={styles.managedTitle}>{item.title}</Text>
                                                </View>
                                                {item.childSessionId && (
                                                    <Ionicons name="open-outline" size={14} color={theme.colors.textSecondary} />
                                                )}
                                            </Pressable>
                                        );
                                    })}
                                </View>
                            )}
                        </View>

                        {/* Proactive Push & Scheduled Automations */}
                        <View style={styles.section} testID="steward-automations-section">
                            <Text style={styles.sectionTitle}>{t('projectGoals.stewardAutomationsTitle')}</Text>
                            {stewardSession && !canScheduleOnSession && isAntigravitySteward && !readOnly && !offline && (
                                <View style={[styles.card, cardSurfaceStyle]}>
                                    <Text style={styles.meta}>{t('projectGoals.stewardAntigravityScheduleNote')}</Text>
                                </View>
                            )}
                            {canScheduleOnSession && (
                                <View style={styles.listGap}>
                                    {renderPresetCard('memory')}
                                    {renderPresetCard('checkin')}
                                </View>
                            )}
                            {canScheduleOnSession && stewardSession && (
                                <View style={[styles.card, cardSurfaceStyle]}>
                                    <SessionAutomationsSection
                                        session={stewardSession}
                                        onBeforeNavigateAway={confirmLeaveIfDirty}
                                        onNavigateAway={onNavigateAway}
                                    />
                                </View>
                            )}
                        </View>
                    </>
                ) : subTab === 'soul' ? (
                    <View style={styles.section} testID="steward-soul-editor">
                        <Text style={styles.sectionTitle}>{t('projectGoals.stewardSoulLabel')}</Text>
                        <Text style={styles.meta}>{t('projectGoals.stewardSoulHint')}</Text>
                        <View style={styles.templateChipsRow}>
                            <Text style={styles.meta}>{t('projectGoals.stewardResetTemplate')}:</Text>
                            {PROJECT_STEWARD_TEMPLATES.map(item => (
                                <Pressable
                                    key={item.id}
                                    disabled={readOnly || saving}
                                    onPress={() => handleResetTemplateSoul(item.id)}
                                    testID={`steward-soul-template-${item.id}`}
                                    style={({ pressed }) => [
                                        styles.miniChip,
                                        templateId === item.id && { backgroundColor: theme.colors.surfaceSelected, borderColor: theme.colors.textLink },
                                        pressed && { backgroundColor: theme.colors.surfacePressed },
                                    ]}
                                >
                                    <Text style={[styles.miniChipText, templateId === item.id && { color: theme.colors.textLink }]}>
                                        {item.id === 'multi-model-dev'
                                            ? t('projectGoals.stewardTemplateMultiModelTitle')
                                            : item.id === 'staged-creation'
                                                ? t('projectGoals.stewardTemplateStagedTitle')
                                                : t('projectGoals.stewardTemplateBlankTitle')}
                                    </Text>
                                </Pressable>
                            ))}
                        </View>
                        <TextInput
                            multiline
                            editable={!readOnly && !offline && !saving}
                            value={soulDraft}
                            onChangeText={val => { setSoulDraft(val); setSavedNotice(false); }}
                            style={[styles.markdownInput, { color: theme.colors.input.text, backgroundColor: theme.colors.input.background, borderColor: theme.colors.divider }]}
                            textAlignVertical="top"
                            accessibilityLabel="SOUL.md"
                            testID="steward-soul-textarea"
                        />
                        <View style={styles.editorMetaRow}>
                            <Text style={[styles.meta, soulBytes > STEWARD_BOT_MAX_SOUL_BYTES && styles.errorText]}>
                                {formatKb(soulBytes)} / {formatKb(STEWARD_BOT_MAX_SOUL_BYTES)}
                            </Text>
                            {isDirty && <Text style={styles.dirtyBadge}>{t('projectGoals.stewardDirtyHint')}</Text>}
                            {savedNotice && !isDirty && <Text style={styles.savedBadge}>{t('projectGoals.stewardSavedNextTurn')}</Text>}
                        </View>
                        {!readOnly && (
                            <Button
                                variant="primary"
                                disabled={saving || offline || sizeExceeded || !loadedConfig}
                                label={saving ? t('projectGoals.stewardSaving') : t('projectGoals.stewardSaveNextTurn')}
                                onPress={() => { void handleSave(); }}
                                testID="steward-soul-save-btn"
                            >
                                <Ionicons name="save-outline" size={15} color={theme.colors.textLink} />
                                <Text style={styles.link}>{saving ? t('projectGoals.stewardSaving') : t('projectGoals.stewardSaveNextTurn')}</Text>
                            </Button>
                        )}
                    </View>
                ) : (
                    <View style={styles.section} testID="steward-memory-editor">
                        <View style={styles.sectionHead}>
                            <Text style={styles.sectionTitle}>{t('projectGoals.stewardMemoryLabel')}</Text>
                            {!readOnly && !offline && (
                                <Button
                                    variant="toolbar"
                                    disabled={!canConsolidateNow || presetBusy !== null}
                                    label={t('projectGoals.stewardConsolidateNowAction')}
                                    onPress={handleConsolidateMemoryNow}
                                    testID="steward-consolidate-now-btn"
                                >
                                    <Ionicons name="sparkles-outline" size={14} color={theme.colors.textLink} />
                                    <Text style={styles.link}>{t('projectGoals.stewardConsolidateNowAction')}</Text>
                                </Button>
                            )}
                        </View>
                        <Text style={styles.meta}>{t('projectGoals.stewardMemoryHint')}</Text>
                        <TextInput
                            multiline
                            editable={!readOnly && !offline && !saving}
                            value={memoryDraft}
                            onChangeText={val => { setMemoryDraft(val); setSavedNotice(false); }}
                            style={[styles.markdownInput, { color: theme.colors.input.text, backgroundColor: theme.colors.input.background, borderColor: theme.colors.divider }]}
                            textAlignVertical="top"
                            accessibilityLabel="MEMORY.md"
                            testID="steward-memory-textarea"
                        />
                        <View style={styles.editorMetaRow}>
                            <Text style={[styles.meta, memoryBytes > STEWARD_BOT_MAX_MEMORY_BYTES && styles.errorText]}>
                                {formatKb(memoryBytes)} / {formatKb(STEWARD_BOT_MAX_MEMORY_BYTES)}
                            </Text>
                            {isDirty && <Text style={styles.dirtyBadge}>{t('projectGoals.stewardDirtyHint')}</Text>}
                            {savedNotice && !isDirty && <Text style={styles.savedBadge}>{t('projectGoals.stewardSavedNextTurn')}</Text>}
                        </View>

                        {/* Basic Bot settings */}
                        <View style={[styles.card, cardSurfaceStyle, styles.basicSettingsCard]}>
                            <Text style={styles.sectionTitle}>{t('projectGoals.stewardBasicSettings')}</Text>
                            <View style={styles.fieldGroup}>
                                <Text style={styles.fieldLabel}>{t('projectGoals.stewardBotName')}</Text>
                                <TextInput
                                    editable={!readOnly && !offline && !saving}
                                    value={botName}
                                    onChangeText={val => { setBotName(val); setSavedNotice(false); }}
                                    placeholder={t('projectGoals.stewardBotNamePlaceholder')}
                                    placeholderTextColor={theme.colors.input.placeholder}
                                    style={[styles.singleLineInput, { color: theme.colors.input.text, backgroundColor: theme.colors.input.background, borderColor: theme.colors.divider }]}
                                    testID="steward-bot-name-input"
                                />
                            </View>
                            <View style={styles.fieldGroup}>
                                <Text style={styles.fieldLabel}>{t('projectGoals.stewardExecutor')}</Text>
                                <View style={styles.templateChipsRow}>
                                    {EXECUTORS.map(exec => (
                                        <Pressable
                                            key={exec.id}
                                            disabled={readOnly || saving}
                                            onPress={() => { setDefaultAgent(exec.id); setSavedNotice(false); }}
                                            testID={`steward-config-agent-${exec.id}`}
                                            style={({ pressed }) => [
                                                styles.miniChip,
                                                defaultAgent === exec.id && { backgroundColor: theme.colors.surfaceSelected, borderColor: theme.colors.textLink },
                                                pressed && { backgroundColor: theme.colors.surfacePressed },
                                            ]}
                                        >
                                            <Text style={[styles.miniChipText, defaultAgent === exec.id && { color: theme.colors.textLink }]}>
                                                {exec.label}
                                            </Text>
                                        </Pressable>
                                    ))}
                                </View>
                            </View>
                            <View style={styles.fieldGroup}>
                                <Text style={styles.fieldLabel}>{t('projectGoals.stewardEngineeringRoot')}</Text>
                                <TextInput
                                    editable={!readOnly && !offline && !saving}
                                    value={editEngineeringPath}
                                    onChangeText={val => { setEditEngineeringPath(val); setSavedNotice(false); }}
                                    placeholder={t('projectGoals.stewardEngineeringRootPlaceholder')}
                                    placeholderTextColor={theme.colors.input.placeholder}
                                    style={[styles.singleLineInput, styles.monoInput, { color: theme.colors.input.text, backgroundColor: theme.colors.input.background, borderColor: theme.colors.divider }]}
                                    testID="steward-config-engineering-input"
                                />
                            </View>
                        </View>

                        {!readOnly && (
                            <Button
                                variant="primary"
                                disabled={saving || offline || sizeExceeded || !loadedConfig}
                                label={saving ? t('projectGoals.stewardSaving') : t('projectGoals.stewardSaveNextTurn')}
                                onPress={() => { void handleSave(); }}
                                testID="steward-memory-save-btn"
                            >
                                <Ionicons name="save-outline" size={15} color={theme.colors.textLink} />
                                <Text style={styles.link}>{saving ? t('projectGoals.stewardSaving') : t('projectGoals.stewardSaveNextTurn')}</Text>
                            </Button>
                        )}
                    </View>
                )}
            </ScrollView>
        </View>
    );
}

const styles = StyleSheet.create(theme => ({
    root: {
        flex: 1,
        minHeight: 0,
    },
    subTabBar: {
        flexDirection: 'row',
        gap: 6,
        paddingHorizontal: 12,
        paddingTop: 10,
        paddingBottom: 8,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.colors.divider,
    },
    subTab: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 5,
        paddingVertical: 6,
        paddingHorizontal: 8,
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: 'transparent',
    },
    subTabText: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    scroll: {
        flex: 1,
    },
    scrollContent: {
        padding: 12,
        gap: 14,
        paddingBottom: 24,
    },
    loadingRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingVertical: 20,
        justifyContent: 'center',
    },
    card: {
        borderRadius: 12,
        borderWidth: StyleSheet.hairlineWidth,
        padding: 12,
        gap: 8,
    },
    botHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
    },
    botAvatar: {
        width: 34,
        height: 34,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    botTitleBlock: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
    botName: {
        fontSize: 14,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    statusRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    statusDot: {
        width: 7,
        height: 7,
        borderRadius: 4,
    },
    section: {
        gap: 8,
    },
    sectionHead: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        flexWrap: 'wrap',
    },
    sectionTitle: {
        fontSize: 12,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    meta: {
        fontSize: 12,
        lineHeight: 17,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    link: {
        fontSize: 12,
        color: theme.colors.textLink,
        ...Typography.default('semiBold'),
    },
    listGap: {
        gap: 8,
    },
    managedRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        paddingHorizontal: 10,
        paddingVertical: 9,
    },
    managedRowMain: {
        flex: 1,
        minWidth: 0,
        gap: 3,
    },
    managedBadgeRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    badgeLabel: {
        fontSize: 11,
        ...Typography.default('semiBold'),
    },
    managedTitle: {
        fontSize: 13,
        lineHeight: 18,
        color: theme.colors.text,
        ...Typography.default(),
    },
    presetCard: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        padding: 10,
    },
    presetTextCol: {
        flex: 1,
        minWidth: 0,
        gap: 3,
    },
    presetTitleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        flexWrap: 'wrap',
    },
    presetTitle: {
        fontSize: 13,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    enabledTag: {
        fontSize: 11,
        ...Typography.default('semiBold'),
    },
    templateChipsRow: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 6,
    },
    miniChip: {
        paddingHorizontal: 9,
        paddingVertical: 5,
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
    },
    miniChipText: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    markdownInput: {
        minHeight: 240,
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        padding: 10,
        fontSize: 12,
        lineHeight: 19,
        ...Typography.mono(),
    },
    singleLineInput: {
        borderRadius: 9,
        borderWidth: StyleSheet.hairlineWidth,
        paddingHorizontal: 10,
        paddingVertical: 8,
        fontSize: 13,
        ...Typography.default(),
    },
    monoInput: {
        ...Typography.mono(),
        fontSize: 12,
    },
    editorMetaRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    dirtyBadge: {
        fontSize: 11,
        color: theme.colors.warning ?? theme.colors.textLink,
        ...Typography.default('semiBold'),
    },
    savedBadge: {
        fontSize: 11,
        color: theme.colors.success ?? theme.colors.status?.connected ?? theme.colors.textLink,
        ...Typography.default('semiBold'),
    },
    basicSettingsCard: {
        marginTop: 4,
        gap: 10,
    },
    fieldGroup: {
        gap: 5,
    },
    fieldLabel: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    errorBanner: {
        marginHorizontal: 12,
        marginTop: 8,
        paddingHorizontal: 10,
        paddingVertical: 8,
        borderRadius: 8,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.textDestructive,
    },
    errorText: {
        fontSize: 12,
        lineHeight: 17,
        color: theme.colors.textDestructive,
        ...Typography.default(),
    },
    conflictBanner: {
        marginHorizontal: 12,
        marginTop: 8,
        padding: 10,
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
        gap: 8,
    },
}));
