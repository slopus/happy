import * as React from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { usePathname, useRouter } from 'expo-router';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { v4 as uuid } from 'uuid';
import { GLOBAL_STEWARD_BOT_ID, type StewardBotSummary } from '@slopus/happy-wire';
import { Text } from '@/components/StyledText';
import { Typography } from '@/constants/Typography';
import { storage, useAllMachines } from '@/sync/storage';
import { machineLaunchStewardBot, machineListStewardBots } from '@/sync/ops';
import { useNavigateToSession } from '@/hooks/useNavigateToSession';
import { isMachineOnline } from '@/utils/machineUtils';
import { getCurrentLanguage, t } from '@/text';
import {
    collectBotMatters,
    collectProjectBotsFromSessions,
    collectSessionsForBot,
    getBotThreadTitle,
    subscribeStewardBotsChanged,
} from './stewardBotUtils';
import { StewardBotAvatar } from './StewardBotAvatar';
import { BotTemplateGalleryModal } from './BotTemplateGalleryModal';
import { StewardBotDeleteConfirmation } from './StewardBotDeleteConfirmation';
import { deleteStewardBot } from './stewardBotDeletion';

export interface SidebarBotsSectionProps {
    transparentSidebar?: boolean;
}

const MAX_VISIBLE_THREADS_PER_BOT = 6;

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

    const botMachine = React.useMemo(() => {
        const online = machines.filter(m => isMachineOnline(m));
        return online.find(m => m.metadata?.stewardBots === 1) ?? online[0] ?? null;
    }, [machines]);

    const [bots, setBots] = React.useState<StewardBotSummary[]>([]);
    const [expandedBotIds, setExpandedBotIds] = React.useState<Record<string, boolean>>({});
    const [launchingBotId, setLaunchingBotId] = React.useState<string | null>(null);
    const [launchError, setLaunchError] = React.useState<string | null>(null);
    const [templateModalOpen, setTemplateModalOpen] = React.useState(false);
    const [deleteBot, setDeleteBot] = React.useState<StewardBotSummary | null>(null);
    const [deleteBusy, setDeleteBusy] = React.useState(false);
    const [deleteError, setDeleteError] = React.useState<string | null>(null);
    const [botsRevision, setBotsRevision] = React.useState(0);
    const launchLockRef = React.useRef<string | null>(null);
    const aliveRef = React.useRef(true);
    const machineIdRef = React.useRef<string | null>(null);

    const machineId = botMachine?.id ?? null;
    const supportsStewardBots = botMachine?.metadata?.stewardBots === 1;
    machineIdRef.current = machineId;

    React.useEffect(() => {
        aliveRef.current = true;
        return () => {
            aliveRef.current = false;
        };
    }, []);

    React.useEffect(() => subscribeStewardBotsChanged(() => {
        setBotsRevision(value => value + 1);
    }), []);

    const prevMachineIdRef = React.useRef<string | null>(machineId);
    React.useEffect(() => {
        let cancelled = false;
        setLaunchError(null);
        if (prevMachineIdRef.current !== machineId) {
            prevMachineIdRef.current = machineId;
            setBots([]);
        }
        if (!machineId || !supportsStewardBots) {
            setBots([]);
            return;
        }
        void machineListStewardBots(machineId, { language: getCurrentLanguage() }).then(res => {
            if (!cancelled && res.success) {
                setBots(res.bots);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [machineId, supportsStewardBots, botsRevision]);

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
                agent: bot.defaultAgent,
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

    const handleBotRowPress = React.useCallback(async (bot: StewardBotSummary) => {
        const threads = collectSessionsForBot(sessions, machineId, bot);
        if (threads.length > 0) {
            setLaunchError(null);
            const activeInBot = Boolean(activeSessionIdFromPath && threads.some(item => item.id === activeSessionIdFromPath));
            if (activeInBot) {
                setExpandedBotIds(prev => ({
                    ...prev,
                    [bot.botId]: !(prev[bot.botId] ?? true),
                }));
                return;
            }
            setExpandedBotIds(prev => ({ ...prev, [bot.botId]: true }));
            navigateToSession(threads[0].id);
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
        setDeleteBusy(true);
        setDeleteError(null);
        try {
            const result = await deleteStewardBot({ machine: botMachine, bot: deleteBot, sessions });
            if (!aliveRef.current) return;
            const activeSession = activeSessionIdFromPath ? sessions[activeSessionIdFromPath] : undefined;
            const activeDeletedBotThread = activeSession?.metadata?.stewardBot?.scope === 'global'
                && activeSession.metadata.stewardBot.botId === deleteBot.botId;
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
    }, [activeSessionIdFromPath, botMachine, deleteBot, deleteBusy, router, sessions]);

    const deleteThreads = React.useMemo(
        () => deleteBot ? collectSessionsForBot(sessions, machineId, deleteBot, { includeArchiveRequested: true }) : [],
        [deleteBot, machineId, sessions],
    );
    const deleteRunningCount = React.useMemo(
        () => deleteThreads.filter(thread => thread.active || thread.thinking || collectBotMatters(thread, sessions).runningCount > 0).length,
        [deleteThreads, sessions],
    );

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
                <Text style={styles.headerTitle}>{t('stewardBot.sectionTitle')}</Text>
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
            </View>

            <View style={styles.list}>
                {displayBots.map(bot => {
                    const threads = collectSessionsForBot(sessions, machineId, bot);
                    const hasActiveThread = Boolean(activeSessionIdFromPath && threads.some(item => item.id === activeSessionIdFromPath));
                    const expanded = expandedBotIds[bot.botId] ?? hasActiveThread;

                    let pendingCount = 0;
                    let runningCount = 0;
                    let anyThinking = false;
                    for (const thread of threads) {
                        const stats = collectBotMatters(thread, sessions);
                        pendingCount += stats.pendingCount;
                        runningCount += stats.runningCount;
                        if (thread.thinking) anyThinking = true;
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
                    }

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
                                    ) : threads.length > 0 ? (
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
            </View>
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
