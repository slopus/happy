import * as React from 'react';
import {
    ActivityIndicator,
    Pressable,
    ScrollView,
    TextInput,
    View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import {
    STEWARD_BOT_MAX_MEMORY_BYTES,
    STEWARD_BOT_MAX_SOUL_BYTES,
    normalizeStewardBotSkillScope,
    toLegacyStewardBotAvatar,
    type GoalAuthorAgent,
    type GoalProjectStewardConfigData,
    type ProjectStewardTemplateId,
    type StewardBotSkillScope,
} from '@slopus/happy-wire';
import { Typography } from '@/constants/Typography';
import { Text } from '@/components/StyledText';
import { Switch } from '@/components/Switch';
import { CodingAgentIcon } from '@/components/codingAgents/CodingAgentIcon';
import { SettingsSelect } from '@/components/settings/SettingsSelect';
import { SessionAutomationsSection } from '@/components/scheduledTasks/SessionAutomationsSection';
import { useNavigateToSession } from '@/hooks/useNavigateToSession';
import {
    machineReadGoalStewardConfig,
    machineReadStewardBotConfig,
    machineWriteGoalStewardConfig,
    machineWriteStewardBotConfig,
} from '@/sync/ops';
import { storage, useAllMachines } from '@/sync/storage';
import type { Session } from '@/sync/storageTypes';
import { isMachineOnline } from '@/utils/machineUtils';
import { getCurrentLanguage, t } from '@/text';
import { BotSkillScopeEditor } from './BotSkillScopeEditor';
import {
    collectBotManagedWorkers,
    collectBotMatters,
    getStewardBotAvatar,
    getStewardBotDisplayName,
    getStewardBotDriverLabel,
    notifyStewardBotsChanged,
    pathBasename,
} from './stewardBotUtils';
import { StewardBotAvatar } from './StewardBotAvatar';
import { useStewardBotModelOptions } from './useStewardBotModelOptions';
import { useStewardBotThreadContext } from './useStewardBotThreadContext';
import {
    AttachSessionsPickerModal,
    GoalProjectPickerModal,
} from './StewardBotContextPickers';

type WorkbenchTab = 'home' | 'links' | 'memory' | 'workers';
type DocKind = 'memory' | 'soul';

const EXECUTORS: ReadonlyArray<{ id: GoalAuthorAgent; label: string }> = [
    { id: 'antigravity', label: 'Antigravity' },
    { id: 'codex', label: 'Codex' },
    { id: 'claude', label: 'Claude' },
];

function utf8Bytes(value: string): number {
    try {
        return new TextEncoder().encode(value).length;
    } catch {
        return value.length;
    }
}

function formatKb(bytes: number): string {
    return `${(bytes / 1024).toFixed(1)} KB`;
}

export interface StewardBotWorkbenchProps {
    session: Session;
    onOpenChildSession?: (sessionId: string) => void;
}

/**
 * Orca-aligned dedicated right workbench for Steward Bot sessions:
 * - Home: Bot identity + current mounted context summary + ranked Matters + Automations
 * - Context (关联): Layer 2 dynamic bindings (goal-first-ops project & attached Paws sessions)
 * - Memory (记忆): Transparent 2-layer architecture — editable Layer 1 (SOUL/MEMORY, 1 copy)
 *   clearly separated from read-only Layer 2 mounted context
 * - Workers (子会话): All managed delegated & linked child sessions for one-click inspection
 */
export const StewardBotWorkbench = React.memo(function StewardBotWorkbench({
    session,
    onOpenChildSession,
}: StewardBotWorkbenchProps) {
    const { theme } = useUnistyles();
    const styles = stylesheet;
    const navigateToSession = useNavigateToSession();
    const sessions = storage(state => state.sessions);
    const machines = useAllMachines();

    const [activeTab, setActiveTab] = React.useState<WorkbenchTab>('home');
    const [docKind, setDocKind] = React.useState<DocKind>('memory');
    const [loadingConfig, setLoadingConfig] = React.useState(false);
    const [saving, setSaving] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);
    const [savedNotice, setSavedNotice] = React.useState(false);
    const [loadedConfig, setLoadedConfig] = React.useState<GoalProjectStewardConfigData | null>(null);
    const [conflictConfig, setConflictConfig] = React.useState<GoalProjectStewardConfigData | null>(null);

    const [botNameDraft, setBotNameDraft] = React.useState('');
    const [defaultAgentDraft, setDefaultAgentDraft] = React.useState<GoalAuthorAgent>('antigravity');
    const [modelDraft, setModelDraft] = React.useState('');
    const [effortDraft, setEffortDraft] = React.useState('');
    const [memoryEnabledDraft, setMemoryEnabledDraft] = React.useState(true);
    const [allowDelegationDraft, setAllowDelegationDraft] = React.useState(false);
    const [skillScopeDraft, setSkillScopeDraft] = React.useState<StewardBotSkillScope>({ mode: 'inherit', allow: [] });
    const [templateIdDraft, setTemplateIdDraft] = React.useState<ProjectStewardTemplateId>('multi-model-dev');
    const [engineeringPathDraft, setEngineeringPathDraft] = React.useState('');
    const [soulDraft, setSoulDraft] = React.useState('');
    const [memoryDraft, setMemoryDraft] = React.useState('');

    const [projectPickerOpen, setProjectPickerOpen] = React.useState(false);
    const [sessionsPickerOpen, setSessionsPickerOpen] = React.useState(false);

    const globalBotBinding = session.metadata?.stewardBot;
    const projectScopePath = session.metadata?.goalBoard?.featurePath;
    const machineId = session.metadata?.machineId ?? null;
    const targetKey = `${session.id}::${machineId ?? ''}::${globalBotBinding?.scope ?? ''}::${globalBotBinding?.botId ?? ''}::${projectScopePath ?? ''}`;
    const aliveRef = React.useRef(true);
    const loadSeqRef = React.useRef(0);
    const targetKeyRef = React.useRef(targetKey);
    targetKeyRef.current = targetKey;

    const threadCtx = useStewardBotThreadContext(session);
    const boundProject = threadCtx.context?.goalProject ?? null;
    const attachedSessions = threadCtx.context?.attachedSessions ?? [];
    const linkCount = (boundProject ? 1 : 0) + attachedSessions.length;

    React.useEffect(() => {
        aliveRef.current = true;
        return () => {
            aliveRef.current = false;
        };
    }, []);

    const machine = React.useMemo(
        () => machines.find(m => m.id === machineId) ?? null,
        [machines, machineId],
    );
    const offline = !machine || !isMachineOnline(machine);
    const supportsSkillIsolation = Boolean(machine?.metadata?.stewardBotSkillIsolation === 1);

    const [debouncedCatalogDir, setDebouncedCatalogDir] = React.useState<string | null>(null);
    React.useEffect(() => {
        const nextDir = engineeringPathDraft.trim() || null;
        if (nextDir === debouncedCatalogDir) return;
        const timer = setTimeout(() => {
            setDebouncedCatalogDir(nextDir);
        }, 400);
        return () => clearTimeout(timer);
    }, [debouncedCatalogDir, engineeringPathDraft]);

    const modelCatalog = useStewardBotModelOptions({
        agent: defaultAgentDraft,
        machineId,
        directory: debouncedCatalogDir,
        selectedModel: modelDraft,
        selectedEffort: effortDraft,
        enabled: activeTab === 'memory' && !offline && Boolean(loadedConfig),
    });

    const displayName = loadedConfig?.profile.name || getStewardBotDisplayName(session, t('stewardBot.globalDefaultName'));
    const avatar = getStewardBotAvatar(session);
    const driverLabel = getStewardBotDriverLabel(session.metadata?.flavor);
    const { matters, pendingCount, runningCount } = React.useMemo(
        () => collectBotMatters(session, sessions),
        [session, sessions],
    );
    const workers = React.useMemo(
        () => collectBotManagedWorkers(session, sessions),
        [session, sessions],
    );

    const applyLoadedConfig = React.useCallback((data: GoalProjectStewardConfigData) => {
        setLoadedConfig(data);
        setConflictConfig(null);
        setBotNameDraft(data.profile.name);
        setDefaultAgentDraft(data.profile.defaultAgent);
        setModelDraft(data.profile.model ?? '');
        setEffortDraft(data.profile.effort ?? '');
        setMemoryEnabledDraft(data.profile.memoryEnabled !== false);
        setAllowDelegationDraft(data.profile.allowDelegation === true);
        setSkillScopeDraft(normalizeStewardBotSkillScope(data.profile.skillScope));
        setTemplateIdDraft(data.profile.templateId);
        setEngineeringPathDraft(data.profile.engineeringPath ?? '');
        setSoulDraft(data.soul);
        setMemoryDraft(data.memory);
    }, []);

    React.useEffect(() => {
        // Clear previous bot's config/drafts immediately on session/bot switch so stale state never leaks across bots.
        loadSeqRef.current += 1;
        setLoadedConfig(null);
        setConflictConfig(null);
        setError(null);
        setSavedNotice(false);
        setSaving(false);
        setBotNameDraft('');
        setModelDraft('');
        setEffortDraft('');
        setMemoryEnabledDraft(true);
        setAllowDelegationDraft(false);
        setSkillScopeDraft({ mode: 'inherit', allow: [] });
        setEngineeringPathDraft('');
        setSoulDraft('');
        setMemoryDraft('');
    }, [targetKey]);

    const loadConfig = React.useCallback(async () => {
        const requestKey = targetKey;
        const seq = ++loadSeqRef.current;
        if (!machineId || offline) {
            setLoadingConfig(false);
            return;
        }
        setLoadingConfig(true);
        setError(null);
        try {
            if (globalBotBinding?.scope === 'global' && globalBotBinding.botId) {
                const res = await machineReadStewardBotConfig(machineId, {
                    botId: globalBotBinding.botId,
                    language: getCurrentLanguage(),
                });
                if (!aliveRef.current || targetKeyRef.current !== requestKey || loadSeqRef.current !== seq) return;
                if (res.success) applyLoadedConfig(res);
                else setError(res.error);
            } else if (projectScopePath) {
                const res = await machineReadGoalStewardConfig(machineId, {
                    scopePath: projectScopePath,
                    language: getCurrentLanguage(),
                });
                if (!aliveRef.current || targetKeyRef.current !== requestKey || loadSeqRef.current !== seq) return;
                if (res.success) applyLoadedConfig(res);
                else setError(res.error);
            }
        } finally {
            if (aliveRef.current && targetKeyRef.current === requestKey && loadSeqRef.current === seq) {
                setLoadingConfig(false);
            }
        }
    }, [applyLoadedConfig, globalBotBinding?.botId, globalBotBinding?.scope, machineId, offline, projectScopePath, targetKey]);

    React.useEffect(() => {
        void loadConfig();
    }, [loadConfig]);

    const isDirty = React.useMemo(() => {
        if (!loadedConfig) return false;
        const savedScope = normalizeStewardBotSkillScope(loadedConfig.profile.skillScope);
        const draftScope = normalizeStewardBotSkillScope(skillScopeDraft);
        const scopeChanged = savedScope.mode !== draftScope.mode
            || savedScope.allow.length !== draftScope.allow.length
            || savedScope.allow.some((item, idx) => item !== draftScope.allow[idx]);
        return botNameDraft !== loadedConfig.profile.name
            || defaultAgentDraft !== loadedConfig.profile.defaultAgent
            || modelDraft.trim() !== (loadedConfig.profile.model ?? '').trim()
            || effortDraft.trim() !== (loadedConfig.profile.effort ?? '').trim()
            || memoryEnabledDraft !== (loadedConfig.profile.memoryEnabled !== false)
            || allowDelegationDraft !== (loadedConfig.profile.allowDelegation === true)
            || scopeChanged
            || templateIdDraft !== loadedConfig.profile.templateId
            || engineeringPathDraft.trim() !== (loadedConfig.profile.engineeringPath ?? '').trim()
            || soulDraft !== loadedConfig.soul
            || memoryDraft !== loadedConfig.memory;
    }, [
        allowDelegationDraft,
        botNameDraft,
        defaultAgentDraft,
        effortDraft,
        engineeringPathDraft,
        loadedConfig,
        memoryDraft,
        memoryEnabledDraft,
        modelDraft,
        skillScopeDraft,
        soulDraft,
        templateIdDraft,
    ]);

    const soulBytes = React.useMemo(() => utf8Bytes(soulDraft), [soulDraft]);
    const memoryBytes = React.useMemo(() => utf8Bytes(memoryDraft), [memoryDraft]);
    const sizeExceeded = soulBytes > STEWARD_BOT_MAX_SOUL_BYTES || memoryBytes > STEWARD_BOT_MAX_MEMORY_BYTES;

    const handleSave = React.useCallback(async () => {
        if (!machineId || !loadedConfig || saving || offline || sizeExceeded) return;
        const requestKey = targetKey;
        const seq = ++loadSeqRef.current;
        setSaving(true);
        setError(null);
        setConflictConfig(null);
        try {
            const effectiveMascot = loadedConfig.profile.mascot ?? avatar;
            const trimmedModel = modelDraft.trim();
            const trimmedEffort = effortDraft.trim();
            const nextProfile = {
                name: botNameDraft.trim() || displayName,
                templateId: templateIdDraft,
                defaultAgent: defaultAgentDraft,
                model: trimmedModel ? trimmedModel : null,
                effort: trimmedEffort ? trimmedEffort : null,
                memoryEnabled: memoryEnabledDraft,
                allowDelegation: defaultAgentDraft === 'claude' ? false : allowDelegationDraft,
                skillScope: normalizeStewardBotSkillScope(skillScopeDraft),
                avatar: toLegacyStewardBotAvatar(effectiveMascot),
                mascot: effectiveMascot,
                ...(engineeringPathDraft.trim() ? { engineeringPath: engineeringPathDraft.trim() } : {}),
                proactivePush: loadedConfig.profile.proactivePush,
            };
            const isGlobalBotWrite = globalBotBinding?.scope === 'global' && Boolean(globalBotBinding.botId);
            const res = isGlobalBotWrite && globalBotBinding?.botId
                ? await machineWriteStewardBotConfig(machineId, {
                    botId: globalBotBinding.botId,
                    expectedRevision: loadedConfig.revision,
                    profile: nextProfile,
                    soul: soulDraft,
                    memory: memoryDraft,
                    language: getCurrentLanguage(),
                })
                : projectScopePath
                    ? await machineWriteGoalStewardConfig(machineId, {
                        scopePath: projectScopePath,
                        expectedRevision: loadedConfig.revision,
                        profile: nextProfile,
                        soul: soulDraft,
                        memory: memoryDraft,
                        language: getCurrentLanguage(),
                    })
                    : null;
            if (isGlobalBotWrite && res?.success) {
                notifyStewardBotsChanged();
            }
            if (!res || !aliveRef.current || targetKeyRef.current !== requestKey || loadSeqRef.current !== seq) return;
            if (res.success) {
                applyLoadedConfig(res);
                setSavedNotice(true);
            } else if (res.code === 'CONFLICT' && res.current) {
                // Keep user's unsaved draft intact; surface explicit reload option with server latest snapshot.
                setConflictConfig(res.current);
                setError(t('stewardBot.conflictReload'));
            } else {
                setError(res.error);
            }
        } finally {
            if (aliveRef.current && targetKeyRef.current === requestKey) {
                setSaving(false);
            }
        }
    }, [
        allowDelegationDraft,
        applyLoadedConfig,
        avatar,
        botNameDraft,
        defaultAgentDraft,
        displayName,
        effortDraft,
        engineeringPathDraft,
        globalBotBinding?.botId,
        globalBotBinding?.scope,
        loadedConfig,
        machineId,
        memoryDraft,
        memoryEnabledDraft,
        modelDraft,
        offline,
        projectScopePath,
        saving,
        sizeExceeded,
        skillScopeDraft,
        soulDraft,
        targetKey,
        templateIdDraft,
    ]);

    const openTargetSession = React.useCallback((targetId?: string) => {
        if (!targetId) return;
        if (onOpenChildSession) {
            onOpenChildSession(targetId);
            return;
        }
        navigateToSession(targetId);
    }, [navigateToSession, onOpenChildSession]);

    let statusLine = t('stewardBot.statusIdle');
    if (pendingCount > 0 && runningCount > 0) {
        statusLine = t('stewardBot.statusRunningAndNeedsYou', { running: runningCount, pending: pendingCount });
    } else if (pendingCount > 0) {
        statusLine = t('stewardBot.statusNeedsYou', { count: pendingCount });
    } else if (runningCount > 0) {
        statusLine = t('stewardBot.statusRunning', { count: runningCount });
    }

    const canEditLinks = !offline && threadCtx.supportsContextRpc && !threadCtx.saving;

    return (
        <View style={styles.root} testID="steward-bot-workbench">
            <View style={styles.tabBar}>
                {([
                    { key: 'home', label: t('stewardBot.tabHome') },
                    { key: 'links', label: linkCount > 0 ? `${t('stewardBot.tabLinks')} (${linkCount})` : t('stewardBot.tabLinks') },
                    { key: 'memory', label: t('stewardBot.tabMemory') },
                    { key: 'workers', label: workers.length > 0 ? `${t('stewardBot.tabWorkers')} (${workers.length})` : t('stewardBot.tabWorkers') },
                ] as const).map(tab => {
                    const selected = activeTab === tab.key;
                    return (
                        <Pressable
                            key={tab.key}
                            accessibilityRole="tab"
                            accessibilityState={{ selected }}
                            onPress={() => setActiveTab(tab.key)}
                            testID={`steward-bot-tab-${tab.key}`}
                            style={({ pressed }) => [
                                styles.tabBtn,
                                selected && { backgroundColor: theme.colors.surfaceSelected, borderColor: theme.colors.divider },
                                !selected && pressed && { backgroundColor: theme.colors.surfacePressed },
                            ]}
                        >
                            <Text numberOfLines={1} style={[styles.tabText, selected && { color: theme.colors.text }]}>
                                {tab.label}
                            </Text>
                        </Pressable>
                    );
                })}
            </View>

            <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
                {activeTab === 'home' ? (
                    <>
                        <View style={[styles.card, { backgroundColor: theme.colors.surfaceHigh, borderColor: theme.colors.divider }]}>
                            <View style={styles.profileHead}>
                                <StewardBotAvatar avatar={avatar} size={40} />
                                <View style={styles.profileMeta}>
                                    <Text numberOfLines={1} style={styles.botName}>{displayName}</Text>
                                    <Text numberOfLines={1} style={styles.metaText}>{statusLine}</Text>
                                    <View style={styles.driverRow}>
                                        <CodingAgentIcon agent={session.metadata?.flavor || 'antigravity'} size={12} />
                                        <Text numberOfLines={1} style={styles.driverText}>{driverLabel}</Text>
                                    </View>
                                </View>
                                <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel={t('stewardBot.tabMemory')}
                                    onPress={() => setActiveTab('memory')}
                                    testID="steward-bot-open-memory-shortcut"
                                    style={({ pressed }) => [styles.iconBtn, pressed && { backgroundColor: theme.colors.surfacePressed }]}
                                >
                                    <Ionicons name="settings-outline" size={17} color={theme.colors.textSecondary} />
                                </Pressable>
                            </View>
                        </View>

                        <View
                            style={[styles.card, { backgroundColor: theme.colors.surfaceHigh, borderColor: theme.colors.divider }]}
                            testID="steward-bot-home-context-summary"
                        >
                            <View style={styles.sectionHeader}>
                                <Text style={styles.sectionTitle}>{t('stewardBot.contextSummaryTitle')}</Text>
                                <Pressable
                                    accessibilityRole="button"
                                    onPress={() => setActiveTab('links')}
                                    testID="steward-bot-home-manage-links"
                                    style={({ pressed }) => [styles.smallLinkBtn, pressed && { opacity: 0.7 }]}
                                >
                                    <Text style={styles.linkText}>{t('stewardBot.contextManageAction')}</Text>
                                </Pressable>
                            </View>
                            <View style={styles.summaryRow}>
                                <Ionicons
                                    name={boundProject ? 'folder-open-outline' : 'folder-outline'}
                                    size={15}
                                    color={boundProject ? theme.colors.accent : theme.colors.textSecondary}
                                />
                                <Text numberOfLines={1} style={styles.summaryText}>
                                    {boundProject ? boundProject.title : t('stewardBot.contextUnboundProject')}
                                </Text>
                                {boundProject?.engineeringPath ? (
                                    <Text numberOfLines={1} style={styles.monoChip}>
                                        {pathBasename(boundProject.engineeringPath)}
                                    </Text>
                                ) : null}
                            </View>
                            <View style={styles.summaryRow}>
                                <Ionicons name="chatbubbles-outline" size={15} color={theme.colors.textSecondary} />
                                <Text numberOfLines={1} style={styles.metaText}>
                                    {attachedSessions.length > 0
                                        ? t('stewardBot.contextBoundSessionsCount', { count: attachedSessions.length })
                                        : t('stewardBot.contextNoSessions')}
                                </Text>
                            </View>
                        </View>

                        <View style={styles.section}>
                            <View style={styles.sectionHeader}>
                                <Text style={styles.sectionTitle}>{t('stewardBot.mattersTitle')}</Text>
                                {matters.length > 0 ? <Text style={styles.metaText}>{matters.length}</Text> : null}
                            </View>
                            {matters.length === 0 ? (
                                <View style={[styles.emptyBox, { backgroundColor: theme.colors.surfaceHigh, borderColor: theme.colors.divider }]}>
                                    <Text style={styles.emptyTitle}>{t('stewardBot.mattersEmptyTitle')}</Text>
                                    <Text style={styles.metaText}>{t('stewardBot.mattersEmptyDesc', { name: displayName })}</Text>
                                </View>
                            ) : (
                                <View style={styles.listGap}>
                                    {matters.map(matter => {
                                        const isGate = matter.kind === 'gate';
                                        const isRunning = matter.kind === 'running';
                                        const badgeBg = isGate
                                            ? theme.colors.activityBadge.notificationBackground
                                            : isRunning
                                                ? theme.colors.activityBadge.runningBackground
                                                : theme.colors.surfaceSelected;
                                        const badgeFg = isGate
                                            ? theme.colors.activityBadge.notificationText
                                            : isRunning
                                                ? theme.colors.activityBadge.runningText
                                                : theme.colors.textSecondary;
                                        const badgeLabel = isGate
                                            ? t('stewardBot.badgeGate')
                                            : isRunning
                                                ? t('stewardBot.badgeRunning')
                                                : t('stewardBot.badgeDone');

                                        return (
                                            <View
                                                key={matter.id}
                                                style={[
                                                    styles.matterCard,
                                                    {
                                                        backgroundColor: isGate ? theme.colors.box.warning.background : theme.colors.surfaceHigh,
                                                        borderColor: isGate ? theme.colors.box.warning.border : theme.colors.divider,
                                                    },
                                                ]}
                                                testID={`steward-bot-matter-${matter.kind}`}
                                            >
                                                <View style={styles.matterTop}>
                                                    <View style={[styles.pill, { backgroundColor: badgeBg }]}>
                                                        <Text style={[styles.pillText, { color: badgeFg }]}>{badgeLabel}</Text>
                                                    </View>
                                                    {matter.targetSessionId && matter.targetSessionId !== session.id ? (
                                                        <Pressable
                                                            accessibilityRole="button"
                                                            onPress={() => openTargetSession(matter.targetSessionId)}
                                                            style={({ pressed }) => [styles.smallLinkBtn, pressed && { opacity: 0.7 }]}
                                                        >
                                                            <Text style={styles.linkText}>{t('stewardBot.openWorker')}</Text>
                                                        </Pressable>
                                                    ) : null}
                                                </View>
                                                <Text numberOfLines={2} style={styles.matterTitle}>{matter.title}</Text>
                                                <Text numberOfLines={2} style={styles.metaText}>{matter.subtitle}</Text>
                                            </View>
                                        );
                                    })}
                                </View>
                            )}
                        </View>

                        <View style={styles.section}>
                            <Text style={styles.sectionTitle}>{t('stewardBot.automationsTitle')}</Text>
                            <SessionAutomationsSection session={session} />
                        </View>
                    </>
                ) : null}

                {activeTab === 'links' ? (
                    <View style={styles.section} testID="steward-bot-links-panel">
                        <View style={[styles.card, { backgroundColor: theme.colors.surfaceHigh, borderColor: theme.colors.divider }]}>
                            <View style={styles.sectionHeader}>
                                <Text style={styles.sectionTitle}>{t('stewardBot.contextProjectCardTitle')}</Text>
                                {threadCtx.isGlobalBot ? (
                                    <Pressable
                                        accessibilityRole="button"
                                        disabled={!canEditLinks}
                                        onPress={() => setProjectPickerOpen(true)}
                                        testID="steward-bot-links-pick-project"
                                        style={({ pressed }) => [
                                            styles.smallLinkBtn,
                                            pressed && { opacity: 0.7 },
                                            !canEditLinks && { opacity: 0.45 },
                                        ]}
                                    >
                                        <Text style={styles.linkText}>
                                            {boundProject ? t('stewardBot.contextSwitchProject') : t('stewardBot.contextBindProject')}
                                        </Text>
                                    </Pressable>
                                ) : null}
                            </View>
                            <Text style={styles.metaText}>{t('stewardBot.contextProjectCardHint')}</Text>

                            {boundProject ? (
                                <View style={[styles.boundBox, { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider }]}>
                                    <View style={styles.matterTop}>
                                        <Text numberOfLines={1} style={styles.matterTitle}>{boundProject.title}</Text>
                                        {threadCtx.isGlobalBot ? (
                                            <Pressable
                                                accessibilityRole="button"
                                                disabled={!canEditLinks}
                                                onPress={() => { void threadCtx.updateContext({ goalProject: null }); }}
                                                testID="steward-bot-links-unbind-project"
                                                style={({ pressed }) => [styles.smallLinkBtn, pressed && { opacity: 0.7 }]}
                                            >
                                                <Text style={[styles.linkText, { color: theme.colors.textDestructive }]}>
                                                    {t('stewardBot.contextUnbindProject')}
                                                </Text>
                                            </Pressable>
                                        ) : null}
                                    </View>
                                    {boundProject.engineeringPath ? (
                                        <Text numberOfLines={2} style={styles.monoDetail}>{boundProject.engineeringPath}</Text>
                                    ) : null}
                                    <Text numberOfLines={2} style={styles.monoDetail}>{boundProject.projectPath}</Text>
                                </View>
                            ) : (
                                <View style={[styles.boundBox, { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider }]}>
                                    <Text style={styles.metaText}>{t('stewardBot.contextUnboundProject')}</Text>
                                </View>
                            )}
                        </View>

                        <View style={[styles.card, { backgroundColor: theme.colors.surfaceHigh, borderColor: theme.colors.divider }]}>
                            <View style={styles.sectionHeader}>
                                <Text style={styles.sectionTitle}>{t('stewardBot.contextSessionsCardTitle')}</Text>
                                <Pressable
                                    accessibilityRole="button"
                                    disabled={!canEditLinks}
                                    onPress={() => setSessionsPickerOpen(true)}
                                    testID="steward-bot-links-attach-sessions"
                                    style={({ pressed }) => [
                                        styles.smallLinkBtn,
                                        pressed && { opacity: 0.7 },
                                        !canEditLinks && { opacity: 0.45 },
                                    ]}
                                >
                                    <Text style={styles.linkText}>{t('stewardBot.contextAttachSessions')}</Text>
                                </Pressable>
                            </View>
                            <Text style={styles.metaText}>{t('stewardBot.contextSessionsCardHint')}</Text>

                            {attachedSessions.length === 0 ? (
                                <View style={[styles.boundBox, { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider }]}>
                                    <Text style={styles.metaText}>{t('stewardBot.contextNoSessions')}</Text>
                                </View>
                            ) : (
                                <View style={styles.listGap}>
                                    {attachedSessions.map(item => (
                                        <View
                                            key={item.sessionId}
                                            style={[styles.attachedRow, { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider }]}
                                            testID={`steward-bot-attached-${item.sessionId}`}
                                        >
                                            <Pressable
                                                accessibilityRole="button"
                                                onPress={() => openTargetSession(item.sessionId)}
                                                style={styles.attachedMain}
                                            >
                                                <Ionicons name="chatbubble-ellipses-outline" size={15} color={theme.colors.accent} />
                                                <View style={styles.attachedMeta}>
                                                    <Text numberOfLines={1} style={styles.matterTitle}>
                                                        {item.title?.trim() || item.sessionId.slice(0, 8)}
                                                    </Text>
                                                    <Text numberOfLines={1} style={styles.monoDetail}>{item.sessionId}</Text>
                                                </View>
                                            </Pressable>
                                            <Pressable
                                                accessibilityRole="button"
                                                accessibilityLabel={t('stewardBot.contextDetachSession')}
                                                disabled={!canEditLinks}
                                                onPress={() => {
                                                    const next = attachedSessions.filter(entry => entry.sessionId !== item.sessionId);
                                                    void threadCtx.updateContext({ attachedSessions: next });
                                                }}
                                                testID={`steward-bot-detach-${item.sessionId}`}
                                                style={({ pressed }) => [styles.iconBtn, pressed && { backgroundColor: theme.colors.surfacePressed }]}
                                            >
                                                <Ionicons name="close" size={16} color={theme.colors.textSecondary} />
                                            </Pressable>
                                        </View>
                                    ))}
                                </View>
                            )}
                        </View>

                        {threadCtx.error ? <Text style={styles.errorText}>{threadCtx.error}</Text> : null}
                    </View>
                ) : null}

                {activeTab === 'memory' ? (
                    <View style={styles.section}>
                        <View
                            style={[styles.layerBanner, { backgroundColor: theme.colors.surfaceHigh, borderColor: theme.colors.divider }]}
                            testID="steward-bot-memory-layer1-banner"
                        >
                            <View style={styles.sectionHeader}>
                                <Text style={styles.sectionTitle}>{t('stewardBot.memoryLayer1Title')}</Text>
                                <View style={styles.memorySwitchWrap}>
                                    <Text style={styles.metaText}>
                                        {memoryEnabledDraft ? t('stewardBot.memoryToggleShortOn') : t('stewardBot.memoryToggleShortOff')}
                                    </Text>
                                    <Switch
                                        value={memoryEnabledDraft}
                                        onValueChange={(val) => { setMemoryEnabledDraft(val); setSavedNotice(false); }}
                                        disabled={offline || saving || !loadedConfig}
                                        testID="steward-bot-memory-enabled-switch"
                                    />
                                </View>
                            </View>
                            <Text style={styles.metaText}>
                                {memoryEnabledDraft ? t('stewardBot.memoryLayer1Desc') : t('stewardBot.memoryDisabledHint')}
                            </Text>
                        </View>

                        <View style={[styles.docSwitcher, { backgroundColor: theme.colors.surfaceHigh, borderColor: theme.colors.divider }]}>
                            {([
                                { key: 'memory', label: t('stewardBot.memoryTabMemory') },
                                { key: 'soul', label: t('stewardBot.memoryTabSoul') },
                            ] as const).map(item => {
                                const selected = docKind === item.key;
                                return (
                                    <Pressable
                                        key={item.key}
                                        accessibilityRole="button"
                                        accessibilityState={{ selected }}
                                        onPress={() => setDocKind(item.key)}
                                        testID={`steward-bot-doc-${item.key}`}
                                        style={[
                                            styles.docSwitchBtn,
                                            selected && { backgroundColor: theme.colors.surface },
                                        ]}
                                    >
                                        <Text numberOfLines={1} style={[styles.docSwitchText, selected && { color: theme.colors.text }]}>
                                            {item.label}
                                        </Text>
                                    </Pressable>
                                );
                            })}
                        </View>

                        <Text style={styles.metaText}>{t('stewardBot.memoryHint')}</Text>

                        {loadingConfig ? (
                            <View style={styles.loadingRow}>
                                <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                            </View>
                        ) : (
                            <>
                                <TextInput
                                    multiline
                                    editable={!offline && !saving}
                                    value={docKind === 'soul' ? soulDraft : memoryDraft}
                                    onChangeText={val => {
                                        if (docKind === 'soul') setSoulDraft(val);
                                        else setMemoryDraft(val);
                                        setSavedNotice(false);
                                    }}
                                    textAlignVertical="top"
                                    accessibilityLabel={docKind === 'soul' ? 'SOUL.md' : 'MEMORY.md'}
                                    testID="steward-bot-md-editor"
                                    style={[
                                        styles.mdEditor,
                                        {
                                            color: theme.colors.input.text,
                                            backgroundColor: theme.colors.input.background,
                                            borderColor: theme.colors.divider,
                                        },
                                    ]}
                                />
                                <View style={styles.editorMetaRow}>
                                    <Text style={[styles.metaText, sizeExceeded && { color: theme.colors.textDestructive }]}>
                                        {docKind === 'soul'
                                            ? `${formatKb(soulBytes)} / ${formatKb(STEWARD_BOT_MAX_SOUL_BYTES)}`
                                            : `${formatKb(memoryBytes)} / ${formatKb(STEWARD_BOT_MAX_MEMORY_BYTES)}`}
                                    </Text>
                                    {isDirty ? <Text style={styles.dirtyText}>{t('stewardBot.dirtyNotice')}</Text> : null}
                                    {savedNotice && !isDirty ? <Text style={styles.savedText}>{t('stewardBot.savedNotice')}</Text> : null}
                                </View>

                                <View
                                    style={[styles.layerBanner, { backgroundColor: theme.colors.surfaceHigh, borderColor: theme.colors.divider }]}
                                    testID="steward-bot-memory-layer2-card"
                                >
                                    <View style={styles.sectionHeader}>
                                        <Text style={styles.sectionTitle}>{t('stewardBot.memoryLayer2Title')}</Text>
                                        <Pressable
                                            accessibilityRole="button"
                                            onPress={() => setActiveTab('links')}
                                            testID="steward-bot-memory-goto-links"
                                            style={({ pressed }) => [styles.smallLinkBtn, pressed && { opacity: 0.7 }]}
                                        >
                                            <Text style={styles.linkText}>{t('stewardBot.memoryGoToLinks')}</Text>
                                        </Pressable>
                                    </View>
                                    <Text style={styles.metaText}>{t('stewardBot.memoryLayer2Desc')}</Text>
                                    <View style={styles.summaryRow}>
                                        <Ionicons name="folder-outline" size={14} color={theme.colors.textSecondary} />
                                        <Text numberOfLines={1} style={styles.summaryText}>
                                            {boundProject ? boundProject.title : t('stewardBot.contextUnboundProject')}
                                        </Text>
                                    </View>
                                    <View style={styles.summaryRow}>
                                        <Ionicons name="chatbubbles-outline" size={14} color={theme.colors.textSecondary} />
                                        <Text numberOfLines={1} style={styles.metaText}>
                                            {attachedSessions.length > 0
                                                ? t('stewardBot.contextBoundSessionsCount', { count: attachedSessions.length })
                                                : t('stewardBot.contextNoSessions')}
                                        </Text>
                                    </View>
                                </View>

                                <View style={[styles.card, { backgroundColor: theme.colors.surfaceHigh, borderColor: theme.colors.divider }]}>
                                    <Text style={styles.sectionTitle}>{t('stewardBot.settingsSection')}</Text>
                                    <View style={styles.fieldGroup}>
                                        <Text style={styles.fieldLabel}>{t('stewardBot.botNameLabel')}</Text>
                                        <TextInput
                                            editable={!offline && !saving}
                                            value={botNameDraft}
                                            onChangeText={val => { setBotNameDraft(val); setSavedNotice(false); }}
                                            testID="steward-bot-name-input"
                                            style={[
                                                styles.singleInput,
                                                {
                                                    color: theme.colors.input.text,
                                                    backgroundColor: theme.colors.input.background,
                                                    borderColor: theme.colors.divider,
                                                },
                                            ]}
                                        />
                                    </View>
                                    <View style={styles.fieldGroup}>
                                        <Text style={styles.fieldLabel}>{t('stewardBot.defaultEngineLabel')}</Text>
                                        <View style={styles.chipRow}>
                                            {EXECUTORS.map(exec => {
                                                const active = defaultAgentDraft === exec.id;
                                                return (
                                                    <Pressable
                                                        key={exec.id}
                                                        disabled={offline || saving}
                                                        onPress={() => {
                                                            if (defaultAgentDraft !== exec.id) {
                                                                setDefaultAgentDraft(exec.id);
                                                                setModelDraft('');
                                                                setEffortDraft('');
                                                                if (exec.id === 'claude') {
                                                                    setAllowDelegationDraft(false);
                                                                }
                                                                setSavedNotice(false);
                                                            }
                                                        }}
                                                        testID={`steward-bot-engine-${exec.id}`}
                                                        style={({ pressed }) => [
                                                            styles.engineChip,
                                                            {
                                                                backgroundColor: active
                                                                    ? theme.colors.surfaceSelected
                                                                    : pressed
                                                                        ? theme.colors.surfacePressed
                                                                        : theme.colors.surface,
                                                                borderColor: active ? theme.colors.textLink : theme.colors.divider,
                                                            },
                                                        ]}
                                                    >
                                                        <Text style={[styles.engineChipText, active && { color: theme.colors.textLink }]}>
                                                            {exec.label}
                                                        </Text>
                                                    </Pressable>
                                                );
                                            })}
                                        </View>
                                    </View>
                                    <View style={styles.fieldGroup}>
                                        <View style={styles.sectionHeader}>
                                            <Text style={styles.fieldLabel}>
                                                {t('stewardBot.modelLabel')} / {t('stewardBot.effortLabel')}
                                            </Text>
                                            <Pressable
                                                accessibilityRole="button"
                                                accessibilityLabel={t('stewardBot.refreshCatalog')}
                                                disabled={offline || saving || !modelCatalog.canRefresh || modelCatalog.loading}
                                                onPress={() => { void modelCatalog.refresh().catch(() => {}); }}
                                                testID="steward-bot-workbench-model-refresh"
                                                style={({ pressed }) => [
                                                    styles.inlineRefreshBtn,
                                                    {
                                                        backgroundColor: pressed ? theme.colors.surfacePressed : 'transparent',
                                                        opacity: (offline || saving || !modelCatalog.canRefresh || modelCatalog.loading) ? 0.45 : 1,
                                                    },
                                                ]}
                                            >
                                                {modelCatalog.loading ? (
                                                    <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                                                ) : (
                                                    <Ionicons name="refresh-outline" size={14} color={theme.colors.textSecondary} />
                                                )}
                                                <Text style={styles.inlineRefreshText}>{t('stewardBot.refreshCatalog')}</Text>
                                            </Pressable>
                                        </View>
                                        <View style={styles.selectPairRow}>
                                            <View style={styles.selectPairItem}>
                                                <Text style={styles.subFieldLabel}>{t('stewardBot.modelLabel')}</Text>
                                                <SettingsSelect
                                                    value={modelDraft}
                                                    options={modelCatalog.modelOptions}
                                                    displayLabel={modelCatalog.modelDisplayLabel}
                                                    onChange={(nextModel) => {
                                                        setModelDraft(nextModel);
                                                        setEffortDraft('');
                                                        setSavedNotice(false);
                                                    }}
                                                    accessibilityLabel={t('stewardBot.modelLabel')}
                                                    title={t('stewardBot.modelLabel')}
                                                    size="compact"
                                                    align="left"
                                                    maxTriggerWidth={240}
                                                    disabled={offline || saving}
                                                    testID="steward-bot-workbench-model-select"
                                                />
                                            </View>
                                            <View style={styles.selectPairItem}>
                                                <Text style={styles.subFieldLabel}>{t('stewardBot.effortLabel')}</Text>
                                                <SettingsSelect
                                                    value={effortDraft}
                                                    options={modelCatalog.effortOptions}
                                                    displayLabel={modelCatalog.effortDisplayLabel}
                                                    onChange={(nextEffort) => {
                                                        setEffortDraft(nextEffort);
                                                        setSavedNotice(false);
                                                    }}
                                                    accessibilityLabel={t('stewardBot.effortLabel')}
                                                    title={t('stewardBot.effortLabel')}
                                                    size="compact"
                                                    align="left"
                                                    maxTriggerWidth={180}
                                                    disabled={offline || saving}
                                                    testID="steward-bot-workbench-effort-select"
                                                />
                                            </View>
                                        </View>
                                        {modelCatalog.loading && modelCatalog.modelOptions.length <= 1 ? (
                                            <Text style={styles.metaText}>{t('stewardBot.modelCatalogLoading')}</Text>
                                        ) : modelCatalog.error ? (
                                            <Text style={styles.metaText}>{t('stewardBot.modelCatalogUnavailable')}</Text>
                                        ) : null}
                                    </View>
                                    <BotSkillScopeEditor
                                        machineId={machineId}
                                        supportsSkillIsolation={supportsSkillIsolation}
                                        value={skillScopeDraft}
                                        onChange={(next) => { setSkillScopeDraft(next); setSavedNotice(false); }}
                                        disabled={offline || saving}
                                        testIDPrefix="steward-bot-workbench-skill-scope"
                                    />
                                    {globalBotBinding?.scope === 'global' ? (
                                        <View style={[styles.delegationRow, { borderTopColor: theme.colors.divider }]}>
                                            <View style={styles.delegationMeta}>
                                                <Text style={styles.sectionTitle}>{t('stewardBot.allowDelegationLabel')}</Text>
                                                <Text style={styles.metaText}>
                                                    {defaultAgentDraft === 'claude'
                                                        ? t('stewardBot.allowDelegationClaudeHint')
                                                        : t('stewardBot.allowDelegationHint')}
                                                </Text>
                                            </View>
                                            <Switch
                                                value={defaultAgentDraft === 'claude' ? false : allowDelegationDraft}
                                                onValueChange={(val) => { setAllowDelegationDraft(val); setSavedNotice(false); }}
                                                disabled={offline || saving || defaultAgentDraft === 'claude'}
                                                testID="steward-bot-allow-delegation-switch"
                                            />
                                        </View>
                                    ) : null}
                                    <View style={styles.fieldGroup}>
                                        <Text style={styles.fieldLabel}>{t('stewardBot.engineeringDirLabel')}</Text>
                                        <TextInput
                                            editable={!offline && !saving}
                                            value={engineeringPathDraft}
                                            onChangeText={val => { setEngineeringPathDraft(val); setSavedNotice(false); }}
                                            placeholder={t('stewardBot.engineeringDirPlaceholder')}
                                            placeholderTextColor={theme.colors.input.placeholder}
                                            testID="steward-bot-engineering-input"
                                            style={[
                                                styles.singleInput,
                                                styles.monoInput,
                                                {
                                                    color: theme.colors.input.text,
                                                    backgroundColor: theme.colors.input.background,
                                                    borderColor: theme.colors.divider,
                                                },
                                            ]}
                                        />
                                    </View>
                                </View>

                                {error ? <Text style={styles.errorText}>{error}</Text> : null}
                                {conflictConfig ? (
                                    <Pressable
                                        accessibilityRole="button"
                                        onPress={() => {
                                            applyLoadedConfig(conflictConfig);
                                            setError(null);
                                        }}
                                        testID="steward-bot-conflict-reload-btn"
                                        style={({ pressed }) => [
                                            styles.smallLinkBtn,
                                            pressed && { opacity: 0.7 },
                                        ]}
                                    >
                                        <Text style={styles.linkText}>{t('stewardBot.refreshBots')}</Text>
                                    </Pressable>
                                ) : null}

                                <Pressable
                                    accessibilityRole="button"
                                    disabled={saving || offline || sizeExceeded || !loadedConfig}
                                    onPress={() => { void handleSave(); }}
                                    testID="steward-bot-save-btn"
                                    style={({ pressed }) => [
                                        styles.saveBtn,
                                        {
                                            backgroundColor: theme.colors.button.primary.background,
                                            opacity: (saving || offline || sizeExceeded || !loadedConfig) ? 0.5 : pressed ? 0.85 : 1,
                                        },
                                    ]}
                                >
                                    <Text style={[styles.saveBtnText, { color: theme.colors.button.primary.tint }]}>
                                        {saving ? t('stewardBot.saving') : t('stewardBot.saveChanges')}
                                    </Text>
                                </Pressable>
                            </>
                        )}
                    </View>
                ) : null}

                {activeTab === 'workers' ? (
                    <View style={styles.section}>
                        {workers.length === 0 ? (
                            <View style={[styles.emptyBox, { backgroundColor: theme.colors.surfaceHigh, borderColor: theme.colors.divider }]}>
                                <Text style={styles.metaText}>{t('stewardBot.workersEmpty')}</Text>
                            </View>
                        ) : (
                            <View style={styles.listGap}>
                                {workers.map(worker => (
                                    <Pressable
                                        key={worker.id}
                                        accessibilityRole="button"
                                        disabled={!worker.childSessionId}
                                        onPress={() => openTargetSession(worker.childSessionId)}
                                        testID={`steward-bot-worker-${worker.id}`}
                                        style={({ pressed }) => [
                                            styles.matterCard,
                                            {
                                                backgroundColor: pressed ? theme.colors.surfacePressed : theme.colors.surfaceHigh,
                                                borderColor: theme.colors.divider,
                                            },
                                        ]}
                                    >
                                        <View style={styles.matterTop}>
                                            <Text style={styles.metaText}>{worker.status}</Text>
                                            {worker.agent ? <Text style={styles.metaText}>{worker.agent}</Text> : null}
                                        </View>
                                        <Text numberOfLines={2} style={styles.matterTitle}>{worker.title}</Text>
                                        {worker.roleName ? <Text numberOfLines={1} style={styles.metaText}>{worker.roleName}</Text> : null}
                                    </Pressable>
                                ))}
                            </View>
                        )}
                    </View>
                ) : null}
            </ScrollView>

            <GoalProjectPickerModal
                visible={projectPickerOpen}
                machineId={machineId}
                currentProject={boundProject}
                onSelect={project => { void threadCtx.updateContext({ goalProject: project }); }}
                onClose={() => setProjectPickerOpen(false)}
            />
            <AttachSessionsPickerModal
                visible={sessionsPickerOpen}
                currentSessionId={session.id}
                machineId={machineId}
                selectedSessions={attachedSessions}
                onConfirm={next => { void threadCtx.updateContext({ attachedSessions: next }); }}
                onClose={() => setSessionsPickerOpen(false)}
            />
        </View>
    );
});

const stylesheet = StyleSheet.create((theme) => ({
    root: {
        flex: 1,
        minHeight: 0,
    },
    tabBar: {
        flexDirection: 'row',
        gap: 4,
        paddingHorizontal: 8,
        paddingVertical: 8,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.colors.divider,
    },
    tabBtn: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 6,
        paddingHorizontal: 4,
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: 'transparent',
    },
    tabText: {
        fontSize: 11.5,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    scroll: {
        flex: 1,
    },
    scrollContent: {
        padding: 12,
        gap: 12,
        paddingBottom: 28,
    },
    card: {
        borderRadius: 12,
        borderWidth: StyleSheet.hairlineWidth,
        padding: 12,
        gap: 8,
    },
    layerBanner: {
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        padding: 10,
        gap: 5,
    },
    boundBox: {
        borderRadius: 9,
        borderWidth: StyleSheet.hairlineWidth,
        padding: 10,
        gap: 4,
    },
    attachedRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        borderRadius: 9,
        borderWidth: StyleSheet.hairlineWidth,
        paddingLeft: 10,
        paddingRight: 4,
        paddingVertical: 8,
    },
    attachedMain: {
        flex: 1,
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    attachedMeta: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
    summaryRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
    },
    summaryText: {
        flex: 1,
        minWidth: 0,
        fontSize: 12.5,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    monoChip: {
        maxWidth: 110,
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.mono(),
    },
    monoDetail: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.mono(),
    },
    profileHead: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
    },
    avatar: {
        width: 38,
        height: 38,
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        alignItems: 'center',
        justifyContent: 'center',
    },
    profileMeta: {
        flex: 1,
        minWidth: 0,
        gap: 1,
    },
    botName: {
        fontSize: 14.5,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    driverRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        marginTop: 1,
    },
    driverText: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    iconBtn: {
        width: 32,
        height: 32,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
    section: {
        gap: 8,
    },
    sectionHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    sectionTitle: {
        fontSize: 12,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    metaText: {
        fontSize: 12,
        lineHeight: 17,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    emptyBox: {
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        padding: 12,
        gap: 4,
    },
    emptyTitle: {
        fontSize: 13,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    listGap: {
        gap: 8,
    },
    matterCard: {
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        padding: 10,
        gap: 5,
    },
    matterTop: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 6,
    },
    pill: {
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 999,
    },
    pillText: {
        fontSize: 10.5,
        ...Typography.default('semiBold'),
    },
    smallLinkBtn: {
        paddingHorizontal: 6,
        paddingVertical: 2,
    },
    linkText: {
        fontSize: 12,
        color: theme.colors.textLink,
        ...Typography.default('semiBold'),
    },
    matterTitle: {
        fontSize: 13,
        lineHeight: 18,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    docSwitcher: {
        flexDirection: 'row',
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
        padding: 3,
        gap: 3,
    },
    docSwitchBtn: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 6,
        borderRadius: 6,
    },
    docSwitchText: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    loadingRow: {
        paddingVertical: 20,
        alignItems: 'center',
    },
    mdEditor: {
        minHeight: 200,
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        padding: 10,
        fontSize: 12.5,
        lineHeight: 18,
        ...Typography.mono(),
    },
    editorMetaRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    dirtyText: {
        fontSize: 11.5,
        color: theme.colors.accent,
        ...Typography.default('semiBold'),
    },
    savedText: {
        fontSize: 11.5,
        color: theme.colors.success,
        ...Typography.default('semiBold'),
    },
    fieldGroup: {
        gap: 5,
    },
    fieldLabel: {
        fontSize: 11.5,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    singleInput: {
        borderRadius: 8,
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
    chipRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 6,
    },
    engineChip: {
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
    },
    engineChipText: {
        fontSize: 12,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    errorText: {
        fontSize: 12,
        color: theme.colors.textDestructive,
        ...Typography.default(),
    },
    saveBtn: {
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 10,
        borderRadius: 10,
    },
    saveBtnText: {
        fontSize: 13,
        ...Typography.default('semiBold'),
    },
    memorySwitchWrap: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    inlineRefreshBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 6,
    },
    inlineRefreshText: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    selectPairRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
    },
    selectPairItem: {
        flex: 1,
        minWidth: 130,
        gap: 4,
    },
    subFieldLabel: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    delegationRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        paddingTop: 10,
        borderTopWidth: StyleSheet.hairlineWidth,
    },
    delegationMeta: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
}));
