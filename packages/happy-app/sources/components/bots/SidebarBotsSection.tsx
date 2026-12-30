import * as React from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { usePathname, useRouter } from 'expo-router';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { v4 as uuid } from 'uuid';
import { GLOBAL_STEWARD_BOT_ID, type StewardBotSummary } from '@slopus/happy-wire';
import { Text } from '@/components/StyledText';
import { Typography } from '@/constants/Typography';
import { storage, useAllMachines, useLocalSetting, useLocalSettingUpdater, useUnreadSessionIds } from '@/sync/storage';
import { isSidebarGroupExpanded, setSidebarGroupExpanded } from '@/utils/sidebarGroupExpansion';
import { machineLaunchStewardBot } from '@/sync/ops';
import { useNavigateToSession } from '@/hooks/useNavigateToSession';
import { isMachineOnline } from '@/utils/machineUtils';
import { getCurrentLanguage, t } from '@/text';
import {
    collectActiveDelegatedTasksForBot,
    collectBotMatters,
    collectProjectBotsFromSessions,
    collectSessionsForBot,
    getBotThreadTitle,
} from './stewardBotUtils';
import { useStewardBotsList } from './useStewardBotsList';
import { StewardBotAvatar } from './StewardBotAvatar';
import { BotTemplateGalleryModal } from './BotTemplateGalleryModal';
import { StewardBotDeleteConfirmation } from './StewardBotDeleteConfirmation';
import { deleteStewardBot } from './stewardBotDeletion';

export interface SidebarBotsSectionProps {
    transparentSidebar?: boolean;
}

const MAX_VISIBLE_THREADS_PER_BOT = 6;
const PREVIEW_BUTTON_SIZE = Platform.OS === 'web' ? 26 : 36;
type ButtonState = { pressed: boolean; hovered?: boolean; focused?: boolean };

/**
 * Orca-inspired top-level Bots section pinned above Projects & Ordinary Sessions
 * in both PC Web sidebar and mobile drawer.
 * - Combines Global Steward Bots + existing project-scoped Steward Bots.
 * - Replaces the legacy static "Main chat" row with real clickable requirement threads
 *   and a direct "+ New thread" launcher per Bot.
 */
export const SidebarBotsSection = React.memo(function SidebarBotsSection({
    transparentSidebar = false,
}: SidebarBotsSectionProps) {
    const { theme } = useUnistyles();
    const styles = stylesheet;
    const router = useRouter();
    const navigateToSession = useNavigateToSession();
    const pathname = usePathname();
    const machines = useAllMachines();
    const sessions = storage(state => state.sessions);

    const expansion = useLocalSetting('sidebarGroupExpansion');
    const updateExpansion = useLocalSettingUpdater('sidebarGroupExpansion');
    const sectionExpanded = isSidebarGroupExpanded(expansion, 'sections', 'bots', true);
    const unread = useUnreadSessionIds();

    const toggleSection = () => {
        updateExpansion(current => {
            const expanded = isSidebarGroupExpanded(current, 'sections', 'bots', true);
            return setSidebarGroupExpanded(current, 'sections', 'bots', !expanded, true);
        });
    };

    const botMachine = React.useMemo(() => {
        const online = machines.filter(m => isMachineOnline(m));
        return online.find(m => m.metadata?.stewardBots === 1) ?? online[0] ?? null;
    }, [machines]);

    const [expandedBotIds, setExpandedBotIds] = React.useState<Record<string, boolean>>({});
    const [launchingBotId, setLaunchingBotId] = React.useState<string | null>(null);
    const [launchError, setLaunchError] = React.useState<string | null>(null);
    const [templateModalOpen, setTemplateModalOpen] = React.useState(false);
    const [deleteBot, setDeleteBot] = React.useState<StewardBotSummary | null>(null);
    const [deleteBusy, setDeleteBusy] = React.useState(false);
    const [deleteError, setDeleteError] = React.useState<string | null>(null);
    const launchLockRef = React.useRef<string | null>(null);
    const aliveRef = React.useRef(true);
    const machineIdRef = React.useRef<string | null>(null);

    const machineId = botMachine?.id ?? null;
    const supportsStewardBots = botMachine?.metadata?.stewardBots === 1;
    machineIdRef.current = machineId;

    const { bots, setBots, removeBot } = useStewardBotsList({
        machineId,
        supportsStewardBots,
    });

    React.useEffect(() => {
        aliveRef.current = true;
        return () => {
            aliveRef.current = false;
        };
    }, []);

    React.useEffect(() => {
        setLaunchError(null);
    }, [machineId, supportsStewardBots]);

    const displayBots = React.useMemo<StewardBotSummary[]>(() => {
        const globalBots: StewardBotSummary[] = bots.length > 0
            ? bots
            : [{
                botId: GLOBAL_STEWARD_BOT_ID,
                scope: 'global',
                name: t('stewardBot.globalDefaultName'),
                avatar: 'steward',
                templateId: 'multi-model-dev',
                defaultAgent: 'antigravity',
                scopePath: '',
                proactivePush: true,
                initialized: false,
                updatedAt: 0,
            }];
        const projectBots = collectProjectBotsFromSessions(sessions, machineId);
        return [...globalBots, ...projectBots];
    }, [bots, machineId, sessions]);

    const activeSessionIdFromPath = React.useMemo(() => {
        const match = pathname?.match(/^\/session\/([^/?#]+)/);
        return match ? decodeURIComponent(match[1]) : null;
    }, [pathname]);

    const launchNewThread = React.useCallback(async (bot: StewardBotSummary) => {
        if (bot.scope !== 'global') return;
        if (!machineId || !supportsStewardBots) {
            router.push('/bots' as any);
            return;
        }
        if (launchLockRef.current) return;
        const targetMachineId = machineId;
        const lockKey = `${targetMachineId}:${bot.botId}`;
        launchLockRef.current = lockKey;
        setLaunchingBotId(bot.botId);
        setLaunchError(null);
        try {
            const res = await machineLaunchStewardBot(targetMachineId, {
                botId: bot.botId,
                requestId: uuid(),
                language: getCurrentLanguage(),
            });
            if (!aliveRef.current || machineIdRef.current !== targetMachineId) return;
            if (res.success) {
                setExpandedBotIds(prev => ({ ...prev, [bot.botId]: true }));
                navigateToSession(res.sessionId);
            } else {
                setLaunchError(res.error);
            }
        } finally {
            if (launchLockRef.current === lockKey) {
                launchLockRef.current = null;
                if (aliveRef.current) {
                    setLaunchingBotId(null);
                }
            }
        }
    }, [machineId, navigateToSession, router, supportsStewardBots]);

    const handleBotRowPress = React.useCallback(async (bot: StewardBotSummary, source: 'row' | 'preview' = 'row') => {
        const threads = collectSessionsForBot(sessions, machineId, bot);
        const threadIds = new Set(threads.map(item => item.id));
        const delegatedTasks = collectActiveDelegatedTasksForBot(sessions, machineId, bot, t('stewardBot.threadFallbackTitle'))
            .filter(task => !task.parentSessionId || !threadIds.has(task.parentSessionId));
        if (threads.length > 0 || delegatedTasks.length > 0) {
            setLaunchError(null);
            const activeThread = threads.find(item => item.id === activeSessionIdFromPath);
            const activeDelegated = delegatedTasks.find(item => item.childSessionId === activeSessionIdFromPath);
            const hasDirectPending = threads.some(thread => collectBotMatters(thread, sessions).pendingCount > 0);
            const hasDirectRunning = threads.some(thread => thread.thinking || collectBotMatters(thread, sessions).runningCount > 0);
            const preferDelegated = delegatedTasks.length > 0 && (
                threads.length === 0
                || (delegatedTasks[0].needsAttention && !hasDirectPending)
                || (!hasDirectPending && !hasDirectRunning)
            );
            const fallbackTargetId = preferDelegated
                ? delegatedTasks[0]?.childSessionId
                : (threads[0]?.id ?? delegatedTasks[0]?.childSessionId);
            if (source === 'preview') {
                // A compact shortcut must never toggle a hidden thread list.
                const previewTargetId = activeThread?.id ?? activeDelegated?.childSessionId ?? fallbackTargetId;
                if (previewTargetId) navigateToSession(previewTargetId);
                return;
            }
            if (activeThread || activeDelegated) {
                setExpandedBotIds(prev => ({
                    ...prev,
                    [bot.botId]: !(prev[bot.botId] ?? true),
                }));
                return;
            }
            setExpandedBotIds(prev => ({ ...prev, [bot.botId]: true }));
            if (fallbackTargetId) navigateToSession(fallbackTargetId);
            return;
        }
        await launchNewThread(bot);
    }, [activeSessionIdFromPath, launchNewThread, machineId, navigateToSession, sessions]);

    const openDeleteBot = React.useCallback((bot: StewardBotSummary, event?: { stopPropagation?: () => void }) => {
        event?.stopPropagation?.();
        if (bot.scope !== 'global' || bot.botId === GLOBAL_STEWARD_BOT_ID) return;
        setDeleteError(null);
        setDeleteBot(bot);
    }, []);

    const confirmDeleteBot = React.useCallback(async () => {
        if (!deleteBot || !botMachine || deleteBusy) return;
        const targetMachineId = botMachine.id;
        const targetBotId = deleteBot.botId;
        setDeleteBusy(true);
        setDeleteError(null);
        try {
            const result = await deleteStewardBot({ machine: botMachine, bot: deleteBot, sessions });
            removeBot(targetMachineId, targetBotId);
            if (!aliveRef.current) return;
            const activeSession = activeSessionIdFromPath ? sessions[activeSessionIdFromPath] : undefined;
            const activeDeletedBotThread = activeSession?.metadata?.stewardBot?.scope === 'global'
                && activeSession.metadata.stewardBot.botId === targetBotId;
            if (activeSessionIdFromPath && (activeDeletedBotThread || result.archivedSessionIds.includes(activeSessionIdFromPath))) {
                router.replace('/bots' as any);
            }
            setDeleteBot(null);
        } catch (error) {
            if (aliveRef.current) {
                setDeleteError(error instanceof Error ? error.message : t('stewardBot.deleteBotFailed'));
            }
        } finally {
            if (aliveRef.current) setDeleteBusy(false);
        }
    }, [activeSessionIdFromPath, botMachine, deleteBot, deleteBusy, removeBot, router, sessions]);

    const deleteThreads = React.useMemo(
        () => deleteBot ? collectSessionsForBot(sessions, machineId, deleteBot, { includeArchiveRequested: true }) : [],
        [deleteBot, machineId, sessions],
    );
    const deleteRunningCount = React.useMemo(
        () => deleteThreads.filter(thread => thread.active || thread.thinking || collectBotMatters(thread, sessions).runningCount > 0).length,
        [deleteThreads, sessions],
    );

    const rows = displayBots.map(bot => {
        const threads = collectSessionsForBot(sessions, machineId, bot);
        const threadIds = new Set(threads.map(item => item.id));
        const delegatedTasks = collectActiveDelegatedTasksForBot(sessions, machineId, bot, t('stewardBot.threadFallbackTitle'))
            .filter(task => !task.parentSessionId || !threadIds.has(task.parentSessionId));
        const hasActiveThread = Boolean(
            activeSessionIdFromPath
            && (threads.some(item => item.id === activeSessionIdFromPath)
                || delegatedTasks.some(item => item.childSessionId === activeSessionIdFromPath)),
        );

        let pendingCount = 0;
        let runningCount = 0;
        let anyThinking = false;
        for (const thread of threads) {
            const stats = collectBotMatters(thread, sessions);
            pendingCount += stats.pendingCount;
            runningCount += stats.runningCount;
            if (thread.thinking) anyThinking = true;
        }
        for (const task of delegatedTasks) {
            if (task.needsAttention) pendingCount += 1;
            else runningCount += 1;
        }
        const isBusy = anyThinking || runningCount > 0 || launchingBotId === bot.botId;

        let statusText = t('stewardBot.statusIdle');
        if (launchingBotId === bot.botId) {
            statusText = t('stewardBot.launching');
        } else if (pendingCount > 0 && runningCount > 0) {
            statusText = t('stewardBot.statusRunningAndNeedsYou', { running: runningCount, pending: pendingCount });
        } else if (pendingCount > 0) {
            statusText = t('stewardBot.statusNeedsYou', { count: pendingCount });
        } else if (runningCount > 0) {
            statusText = t('stewardBot.statusRunning', { count: runningCount });
        } else if (anyThinking) {
            statusText = t('sessionSearch.status.running');
        }
        return { bot, threads, delegatedTasks, hasActiveThread, pendingCount, isBusy, statusText };
    });

    // Keep the full list in its normal order. Only the compact strip prioritizes activity.
    const previews = sectionExpanded ? [] : rows.map(row => {
        const hasUnread = row.threads.some(thread => unread.has(thread.id))
            || row.delegatedTasks.some(task => unread.has(task.childSessionId));
        const priority = row.pendingCount ? 0 : hasUnread ? 1 : row.isBusy ? 2 : 3;
        return { ...row, hasUnread, priority };
    }).sort((a, b) => a.priority - b.priority);

    return (
        <View
            style={[
                styles.section,
                transparentSidebar
                    ? { borderBottomColor: 'transparent' }
                    : { borderBottomColor: theme.colors.divider },
            ]}
            testID="sidebar-bots-section"
        >
            <View style={styles.header}>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('stewardBot.sectionTitle')}
                    accessibilityState={{ expanded: sectionExpanded }}
                    aria-expanded={sectionExpanded}
                    onPress={toggleSection}
                    testID="sidebar-bots-toggle"
                    style={({ pressed, hovered, focused }: ButtonState) => [
                        styles.headerToggle,
                        sectionExpanded && styles.fill,
                        (pressed || hovered || focused) && styles.pressed,
                    ]}
                >
                    <Text style={styles.headerTitle}>{t('stewardBot.sectionTitle')}</Text>
                    <Ionicons
                        name={sectionExpanded ? 'chevron-down' : 'chevron-forward'}
                        size={12}
                        color={theme.colors.groupped.sectionTitle}
                    />
                </Pressable>
                {sectionExpanded ? (
                    <View style={styles.headerActions}>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('stewardBot.createBotAction')}
                            onPress={() => setTemplateModalOpen(true)}
                            testID="sidebar-bots-create"
                            style={({ pressed }) => [
                                styles.headerIcon,
                                styles.headerAddIcon,
                                { backgroundColor: pressed ? theme.colors.surfaceSelected : theme.colors.surfaceHigh },
                            ]}
                        >
                            <Ionicons name="add" size={15} color={theme.colors.accent} />
                        </Pressable>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('bots.title')}
                            onPress={() => router.push('/bots' as any)}
                            testID="sidebar-bots-open-hub"
                            style={({ pressed }) => [styles.headerIcon, pressed && styles.pressed]}
                        >
                            <Ionicons name="apps-outline" size={14} color={theme.colors.textSecondary} />
                        </Pressable>
                    </View>
                ) : (
                    <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        style={styles.fill}
                        contentContainerStyle={styles.previewStrip}
                        testID="sidebar-bots-preview"
                    >
                        {previews.map(({ bot, hasActiveThread, pendingCount, isBusy, statusText, hasUnread }) => {
                            const label = [bot.name, statusText, hasUnread && t('sessionSearch.status.unread')].filter(Boolean).join(' · ');
                            return (
                                <Pressable
                                    key={`${bot.scope}:${bot.botId}`}
                                    testID={`sidebar-bot-preview-${bot.botId}`}
                                    accessibilityRole="button"
                                    accessibilityLabel={label}
                                    accessibilityState={{ selected: hasActiveThread, busy: isBusy }}
                                    aria-current={hasActiveThread}
                                    aria-busy={isBusy}
                                    ref={Platform.OS === 'web' ? node => {
                                        // React Native Web filters the title prop on Pressable.
                                        (node as unknown as HTMLElement | null)?.setAttribute('title', label);
                                    } : undefined}
                                    onPress={() => { void handleBotRowPress(bot, 'preview'); }}
                                    style={({ pressed, hovered, focused }: ButtonState) => [
                                        styles.previewButton,
                                        (pressed || hovered || focused) && styles.pressed,
                                    ]}
                                >
                                    <View style={[styles.previewRing, hasActiveThread && styles.previewSelected]}>
                                        <StewardBotAvatar avatar={bot.mascot ?? bot.avatar} size={20} />
                                    </View>
                                    {pendingCount || hasUnread || isBusy ? (
                                        <View style={[styles.previewDot, {
                                            backgroundColor: pendingCount || hasUnread
                                                ? theme.colors.activityBadge.notificationBackground
                                                : theme.colors.accent,
                                        }]} />
                                    ) : null}
                                </Pressable>
                            );
                        })}
                    </ScrollView>
                )}
            </View>

            {sectionExpanded && <View style={styles.list}>
                {rows.map(({ bot, threads, delegatedTasks, hasActiveThread, pendingCount, isBusy, statusText }) => {
                    const hasChildren = threads.length > 0 || delegatedTasks.length > 0;
                    const expanded = hasChildren && (expandedBotIds[bot.botId] ?? (hasActiveThread || delegatedTasks.length > 0));
                    const visibleThreads = threads.slice(0, MAX_VISIBLE_THREADS_PER_BOT);
                    if (
                        activeSessionIdFromPath
                        && !visibleThreads.some(item => item.id === activeSessionIdFromPath)
                    ) {
                        const activeExtra = threads.find(item => item.id === activeSessionIdFromPath);
                        if (activeExtra) visibleThreads.push(activeExtra);
                    }

                    return (
                        <View key={`${bot.scope}:${bot.botId}`}>
                            <Pressable
                                accessibilityRole="button"
                                accessibilityState={{ selected: hasActiveThread, expanded }}
                                onPress={() => { void handleBotRowPress(bot); }}
                                testID={`sidebar-bot-row-${bot.botId}`}
                                style={({ pressed }) => [
                                    styles.row,
                                    hasActiveThread && { backgroundColor: theme.colors.surfaceSelected },
                                    !hasActiveThread && pressed && { backgroundColor: theme.colors.surfacePressed },
                                ]}
                            >
                                <StewardBotAvatar avatar={bot.mascot ?? bot.avatar} size={32} />
                                <View style={styles.meta}>
                                    <View style={styles.nameRow}>
                                        <Text numberOfLines={1} style={styles.name}>{bot.name}</Text>
                                        {bot.scope === 'project' ? (
                                            <View style={[styles.scopeBadge, { backgroundColor: theme.colors.surfaceHigh, borderColor: theme.colors.divider }]}>
                                                <Text style={styles.scopeBadgeText}>{t('stewardBot.projectScopeBadge')}</Text>
                                            </View>
                                        ) : null}
                                    </View>
                                    <Text numberOfLines={1} style={styles.status}>{statusText}</Text>
                                </View>
                                <View style={styles.indicators}>
                                    {pendingCount > 0 ? (
                                        <View style={[styles.badge, { backgroundColor: theme.colors.activityBadge.notificationBackground }]}>
                                            <Text style={[styles.badgeText, { color: theme.colors.activityBadge.notificationText }]}>{pendingCount}</Text>
                                        </View>
                                    ) : null}
                                    {isBusy ? (
                                        <ActivityIndicator size="small" color={theme.colors.accent} />
                                    ) : (threads.length > 0 || delegatedTasks.length > 0) ? (
                                        <Ionicons
                                            name={expanded ? 'chevron-down' : 'chevron-forward'}
                                            size={13}
                                            color={theme.colors.textSecondary}
                                        />
                                    ) : null}
                                    {bot.scope === 'global' && bot.botId !== GLOBAL_STEWARD_BOT_ID ? (
                                        <Pressable
                                            accessibilityRole="button"
                                            accessibilityLabel={t('stewardBot.deleteBotAction')}
                                            onPress={(event) => openDeleteBot(bot, event as any)}
                                            testID={`sidebar-bot-delete-${bot.botId}`}
                                            style={({ pressed }) => [
                                                styles.deleteButton,
                                                pressed && { backgroundColor: theme.colors.surfacePressed },
                                            ]}
                                        >
                                            <Ionicons name="trash-outline" size={15} color={theme.colors.textSecondary} />
                                        </Pressable>
                                    ) : null}
                                </View>
                            </Pressable>

                            {expanded ? (
                                <View style={styles.threadsWrap} testID={`sidebar-bot-threads-${bot.botId}`}>
                                    {delegatedTasks.map(task => {
                                        const taskSelected = task.childSessionId === activeSessionIdFromPath;
                                        const dotColor = task.needsAttention
                                            ? theme.colors.activityBadge.notificationBackground
                                            : theme.colors.accent;
                                        return (
                                            <Pressable
                                                key={`delegated:${task.childSessionId}`}
                                                accessibilityRole="button"
                                                accessibilityState={{ selected: taskSelected }}
                                                onPress={() => navigateToSession(task.childSessionId)}
                                                testID={`sidebar-bot-delegated-${task.childSessionId}`}
                                                style={({ pressed }) => [
                                                    styles.threadRow,
                                                    taskSelected && { backgroundColor: theme.colors.surfaceSelected },
                                                    !taskSelected && pressed && { backgroundColor: theme.colors.surfacePressed },
                                                ]}
                                            >
                                                <View style={[styles.threadDot, { backgroundColor: dotColor }]} />
                                                <Text
                                                    numberOfLines={1}
                                                    style={[
                                                        styles.threadTitle,
                                                        taskSelected && { color: theme.colors.text },
                                                    ]}
                                                >
                                                    {task.title}
                                                </Text>
                                                <Text numberOfLines={1} style={styles.threadTag}>
                                                    {t('stewardBot.delegatedBadge')}
                                                </Text>
                                            </Pressable>
                                        );
                                    })}
                                    {visibleThreads.map(thread => {
                                        const threadSelected = thread.id === activeSessionIdFromPath;
                                        const threadStats = collectBotMatters(thread, sessions);
                                        const dotColor = threadStats.pendingCount > 0
                                            ? theme.colors.activityBadge.notificationBackground
                                            : (thread.thinking || threadStats.runningCount > 0)
                                                ? theme.colors.accent
                                                : theme.colors.textSecondary;
                                        const title = getBotThreadTitle(thread, t('stewardBot.threadFallbackTitle'));
                                        const boundProjectTitle = thread.metadata?.stewardBot?.goalProject?.title;

                                        return (
                                            <Pressable
                                                key={thread.id}
                                                accessibilityRole="button"
                                                accessibilityState={{ selected: threadSelected }}
                                                onPress={() => navigateToSession(thread.id)}
                                                testID={`sidebar-bot-thread-${thread.id}`}
                                                style={({ pressed }) => [
                                                    styles.threadRow,
                                                    threadSelected && { backgroundColor: theme.colors.surfaceSelected },
                                                    !threadSelected && pressed && { backgroundColor: theme.colors.surfacePressed },
                                                ]}
                                            >
                                                <View style={[styles.threadDot, { backgroundColor: dotColor }]} />
                                                <Text
                                                    numberOfLines={1}
                                                    style={[
                                                        styles.threadTitle,
                                                        threadSelected && { color: theme.colors.text },
                                                    ]}
                                                >
                                                    {title}
                                                </Text>
                                                {boundProjectTitle ? (
                                                    <Text numberOfLines={1} style={styles.threadTag}>
                                                        {boundProjectTitle}
                                                    </Text>
                                                ) : null}
                                            </Pressable>
                                        );
                                    })}

                                    {bot.scope === 'global' && machineId && supportsStewardBots ? (
                                        <Pressable
                                            accessibilityRole="button"
                                            disabled={launchingBotId === bot.botId}
                                            onPress={() => { void launchNewThread(bot); }}
                                            testID={`sidebar-bot-new-thread-${bot.botId}`}
                                            style={({ pressed }) => [
                                                styles.newThreadBtn,
                                                pressed && { backgroundColor: theme.colors.surfacePressed },
                                                launchingBotId === bot.botId && { opacity: 0.5 },
                                            ]}
                                        >
                                            <Ionicons name="add" size={13} color={theme.colors.textLink} />
                                            <Text numberOfLines={1} style={styles.newThreadText}>
                                                {t('stewardBot.newThread')}
                                            </Text>
                                        </Pressable>
                                    ) : null}
                                </View>
                            ) : null}
                        </View>
                    );
                })}
            </View>}
            {launchError ? (
                <Text numberOfLines={2} style={styles.errorText} testID="sidebar-bots-error">
                    {launchError}
                </Text>
            ) : null}

            <BotTemplateGalleryModal
                visible={templateModalOpen}
                machineId={machineId}
                supportsStewardBots={supportsStewardBots}
                existingBots={bots}
                onBotCreated={createdBot => {
                    setBots(prev => (prev.some(item => item.botId === createdBot.botId) ? prev : [...prev, createdBot]));
                    setExpandedBotIds(prev => ({ ...prev, [createdBot.botId]: true }));
                    void launchNewThread(createdBot);
                }}
                onOpenExistingBot={existingBot => {
                    void handleBotRowPress(existingBot);
                }}
                onClose={() => setTemplateModalOpen(false)}
            />
            <StewardBotDeleteConfirmation
                visible={Boolean(deleteBot)}
                bot={deleteBot}
                threadCount={deleteThreads.length}
                runningCount={deleteRunningCount}
                busy={deleteBusy}
                error={deleteError}
                onCancel={() => {
                    if (deleteBusy) return;
                    setDeleteError(null);
                    setDeleteBot(null);
                }}
                onConfirm={() => { void confirmDeleteBot(); }}
            />
        </View>
    );
});

const stylesheet = StyleSheet.create((theme) => ({
    section: {
        paddingHorizontal: 8,
        paddingTop: 4,
        paddingBottom: 8,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.colors.divider,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 8,
        paddingVertical: 4,
    },
    fill: {
        flex: 1,
        minWidth: 0,
    },
    headerToggle: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        minHeight: PREVIEW_BUTTON_SIZE,
        paddingHorizontal: 6,
        marginLeft: -6,
        marginRight: 4,
        borderRadius: 6,
    },
    previewStrip: {
        flexGrow: 1,
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
    },
    previewButton: {
        width: PREVIEW_BUTTON_SIZE,
        height: PREVIEW_BUTTON_SIZE,
        borderRadius: PREVIEW_BUTTON_SIZE / 2,
        alignItems: 'center',
        justifyContent: 'center',
    },
    previewRing: {
        borderRadius: 12,
        borderWidth: 2,
        borderColor: 'transparent',
        overflow: 'hidden',
    },
    previewSelected: {
        borderColor: theme.colors.text,
    },
    previewDot: {
        position: 'absolute',
        top: (PREVIEW_BUTTON_SIZE - 24) / 2,
        right: (PREVIEW_BUTTON_SIZE - 24) / 2,
        width: 7,
        height: 7,
        borderRadius: 4,
    },
    headerTitle: {
        fontSize: 12,
        color: theme.colors.groupped.sectionTitle,
        ...Typography.default('semiBold'),
    },
    headerActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 3,
    },
    headerIcon: {
        width: 26,
        height: 26,
        borderRadius: 6,
        alignItems: 'center',
        justifyContent: 'center',
    },
    headerAddIcon: {
        borderRadius: 7,
    },
    pressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    list: {
        gap: 2,
    },
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 9,
        paddingHorizontal: 8,
        paddingVertical: 7,
        borderRadius: 10,
    },
    avatar: {
        width: 32,
        height: 32,
        borderRadius: 9,
        borderWidth: StyleSheet.hairlineWidth,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    meta: {
        flex: 1,
        minWidth: 0,
        gap: 1,
    },
    nameRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
    },
    name: {
        flexShrink: 1,
        fontSize: 13.5,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    scopeBadge: {
        paddingHorizontal: 5,
        paddingVertical: 1,
        borderRadius: 5,
        borderWidth: StyleSheet.hairlineWidth,
        flexShrink: 0,
    },
    scopeBadgeText: {
        fontSize: 10,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    status: {
        fontSize: 11.5,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    indicators: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        flexShrink: 0,
    },
    deleteButton: {
        width: 26,
        height: 26,
        borderRadius: 7,
        alignItems: 'center',
        justifyContent: 'center',
    },
    badge: {
        minWidth: 18,
        height: 18,
        borderRadius: 9,
        paddingHorizontal: 5,
        alignItems: 'center',
        justifyContent: 'center',
    },
    badgeText: {
        fontSize: 10.5,
        ...Typography.default('semiBold'),
    },
    threadsWrap: {
        marginLeft: 20,
        paddingLeft: 8,
        paddingTop: 2,
        paddingBottom: 4,
        borderLeftWidth: StyleSheet.hairlineWidth,
        borderLeftColor: theme.colors.divider,
        gap: 2,
    },
    threadRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        paddingHorizontal: 8,
        paddingVertical: 5,
        borderRadius: 7,
    },
    threadDot: {
        width: 6,
        height: 6,
        borderRadius: 3,
        flexShrink: 0,
    },
    threadTitle: {
        flex: 1,
        minWidth: 0,
        fontSize: 12,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    threadTag: {
        maxWidth: 74,
        fontSize: 10.5,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    newThreadBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 8,
        paddingVertical: 5,
        borderRadius: 7,
    },
    newThreadText: {
        fontSize: 12,
        color: theme.colors.textLink,
        ...Typography.default('semiBold'),
    },
    errorText: {
        marginTop: 4,
        paddingHorizontal: 8,
        fontSize: 11,
        color: theme.colors.textDestructive,
        ...Typography.default(),
    },
}));
