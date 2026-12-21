import * as React from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { DrawerActions } from '@react-navigation/native';
import { useNavigation } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { v4 as uuid } from 'uuid';
import { GLOBAL_STEWARD_BOT_ID, type StewardBotSummary } from '@slopus/happy-wire';
import { Text } from '@/components/StyledText';
import { Typography } from '@/constants/Typography';
import { storage, useAllMachines } from '@/sync/storage';
import { machineLaunchStewardBot, machineListStewardBots } from '@/sync/ops';
import { useNavigateToSession } from '@/hooks/useNavigateToSession';
import { isMachineOnline } from '@/utils/machineUtils';
import { useIsTablet } from '@/utils/responsive';
import { getCurrentLanguage, t } from '@/text';
import {
    collectBotMatters,
    collectSessionsForBot,
    findActiveSessionForBot,
    getStewardBotDriverLabel,
    subscribeStewardBotsChanged,
} from './stewardBotUtils';
import { StewardBotAvatar } from './StewardBotAvatar';
import { BotTemplateGalleryModal } from './BotTemplateGalleryModal';
import { StewardBotDeleteConfirmation } from './StewardBotDeleteConfirmation';
import { deleteStewardBot } from './stewardBotDeletion';

/**
 * Native `/bots` hub screen replacing the legacy external iframe BotsScreen entry.
 * Surfaces the built-in Global Steward Bot and any saved global bots with 1-click jump/launch.
 */
export function StewardBotsHubScreen() {
    const { theme } = useUnistyles();
    const styles = stylesheet;
    const insets = useSafeAreaInsets();
    const navigateToSession = useNavigateToSession();
    const navigation = useNavigation();
    const tablet = useIsTablet();
    const machines = useAllMachines();
    const sessions = storage(state => state.sessions);

    const botMachine = React.useMemo(() => {
        const online = machines.filter(m => isMachineOnline(m));
        return online.find(m => m.metadata?.stewardBots === 1) ?? online[0] ?? null;
    }, [machines]);
    const machineId = botMachine?.id ?? null;
    const supportsStewardBots = botMachine?.metadata?.stewardBots === 1;

    const [bots, setBots] = React.useState<StewardBotSummary[]>([]);
    const [loading, setLoading] = React.useState(false);
    const [launchingBotId, setLaunchingBotId] = React.useState<string | null>(null);
    const [error, setError] = React.useState<string | null>(null);
    const [templateModalOpen, setTemplateModalOpen] = React.useState(false);
    const [deleteBot, setDeleteBot] = React.useState<StewardBotSummary | null>(null);
    const [deleteBusy, setDeleteBusy] = React.useState(false);
    const [deleteError, setDeleteError] = React.useState<string | null>(null);
    const aliveRef = React.useRef(true);
    const refreshSeqRef = React.useRef(0);
    const launchLockRef = React.useRef<string | null>(null);
    const machineIdRef = React.useRef<string | null>(null);
    machineIdRef.current = machineId;

    React.useEffect(() => {
        aliveRef.current = true;
        return () => {
            aliveRef.current = false;
        };
    }, []);

    const prevMachineIdRef = React.useRef<string | null>(machineId);
    const refresh = React.useCallback(async () => {
        const seq = ++refreshSeqRef.current;
        if (prevMachineIdRef.current !== machineId) {
            prevMachineIdRef.current = machineId;
            setBots([]);
        }
        if (!machineId || !supportsStewardBots) {
            setBots([]);
            setLoading(false);
            return;
        }
        setLoading(true);
        setError(null);
        try {
            const res = await machineListStewardBots(machineId, { language: getCurrentLanguage() });
            if (!aliveRef.current || refreshSeqRef.current !== seq) return;
            if (res.success) setBots(res.bots);
            else setError(res.error);
        } finally {
            if (aliveRef.current && refreshSeqRef.current === seq) {
                setLoading(false);
            }
        }
    }, [machineId, supportsStewardBots]);

    React.useEffect(() => {
        void refresh();
    }, [refresh]);

    React.useEffect(() => subscribeStewardBotsChanged(() => {
        void refresh();
    }), [refresh]);

    const visibleBots = React.useMemo<StewardBotSummary[]>(() => {
        if (bots.length > 0) return bots;
        return [{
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
    }, [bots]);

    const handleOpenOrLaunch = React.useCallback(async (bot: StewardBotSummary) => {
        const existing = findActiveSessionForBot(sessions, machineId, bot);
        if (existing) {
            navigateToSession(existing.id);
            return;
        }
        if (!machineId || !supportsStewardBots || launchLockRef.current) return;
        const targetMachineId = machineId;
        const lockKey = `${targetMachineId}:${bot.botId}`;
        launchLockRef.current = lockKey;
        setLaunchingBotId(bot.botId);
        setError(null);
        try {
            const res = await machineLaunchStewardBot(targetMachineId, {
                botId: bot.botId,
                agent: bot.defaultAgent,
                requestId: uuid(),
                language: getCurrentLanguage(),
            });
            if (!aliveRef.current || machineIdRef.current !== targetMachineId) return;
            if (res.success) {
                navigateToSession(res.sessionId);
            } else {
                setError(res.error);
            }
        } finally {
            if (launchLockRef.current === lockKey) {
                launchLockRef.current = null;
            }
            if (aliveRef.current) {
                setLaunchingBotId(null);
            }
        }
    }, [machineId, navigateToSession, sessions, supportsStewardBots]);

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
            await deleteStewardBot({ machine: botMachine, bot: deleteBot, sessions });
            if (!aliveRef.current) return;
            setBots(prev => prev.filter(item => item.botId !== deleteBot.botId));
            setDeleteBot(null);
        } catch (deleteFailure) {
            if (aliveRef.current) {
                setDeleteError(deleteFailure instanceof Error ? deleteFailure.message : t('stewardBot.deleteBotFailed'));
            }
        } finally {
            if (aliveRef.current) setDeleteBusy(false);
        }
    }, [botMachine, deleteBot, deleteBusy, sessions]);

    const deleteThreads = React.useMemo(
        () => deleteBot ? collectSessionsForBot(sessions, machineId, deleteBot, { includeArchiveRequested: true }) : [],
        [deleteBot, machineId, sessions],
    );
    const deleteRunningCount = React.useMemo(
        () => deleteThreads.filter(thread => thread.active || thread.thinking || collectBotMatters(thread, sessions).runningCount > 0).length,
        [deleteThreads, sessions],
    );

    return (
        <View style={styles.screen} testID="steward-bots-hub-screen">
            <View style={[styles.header, { paddingTop: insets.top, height: 56 + insets.top }]}>
                {!tablet ? (
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('bots.openMenu')}
                        onPress={() => navigation.dispatch(DrawerActions.openDrawer())}
                        style={styles.iconBtn}
                    >
                        <Ionicons name="menu-outline" size={22} color={theme.colors.text} />
                    </Pressable>
                ) : null}
                <Ionicons name="paw-outline" size={20} color={theme.colors.accent} />
                <Text style={styles.headerTitle}>{t('bots.title')}</Text>
                <View style={styles.spacer} />
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('stewardBot.createBotAction')}
                    onPress={() => setTemplateModalOpen(true)}
                    testID="steward-bots-hub-create"
                    style={({ pressed }) => [
                        styles.createHeaderBtn,
                        {
                            backgroundColor: pressed ? theme.colors.surfaceSelected : theme.colors.surfaceHigh,
                            borderColor: theme.colors.divider,
                        },
                    ]}
                >
                    <Ionicons name="add" size={16} color={theme.colors.accent} />
                    <Text style={styles.createHeaderText}>{t('stewardBot.createBotAction')}</Text>
                </Pressable>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('stewardBot.refreshBots')}
                    onPress={() => { void refresh(); }}
                    testID="steward-bots-hub-refresh"
                    style={({ pressed }) => [styles.iconBtn, pressed && { backgroundColor: theme.colors.surfacePressed }]}
                >
                    <Ionicons name="refresh-outline" size={18} color={theme.colors.textSecondary} />
                </Pressable>
            </View>

            <ScrollView style={styles.scroll} contentContainerStyle={[styles.body, { paddingBottom: 20 + insets.bottom }]}>
                <Text style={styles.subtitle}>{t('stewardBot.hubSubtitle')}</Text>

                {!supportsStewardBots ? (
                    <View style={[styles.noticeCard, { backgroundColor: theme.colors.surfaceHigh, borderColor: theme.colors.divider }]}>
                        <Ionicons name="information-circle-outline" size={18} color={theme.colors.textSecondary} />
                        <Text style={styles.noticeText}>{t('stewardBot.offlineHint')}</Text>
                    </View>
                ) : null}

                {error ? <Text style={styles.errorText}>{error}</Text> : null}

                {loading && bots.length === 0 ? (
                    <View style={styles.loadingWrap}>
                        <ActivityIndicator color={theme.colors.textSecondary} />
                    </View>
                ) : (
                    <View style={styles.cardGrid}>
                        {visibleBots.map(bot => {
                            const existing = findActiveSessionForBot(sessions, machineId, bot);
                            const { pendingCount, runningCount } = collectBotMatters(existing, sessions);
                            const isLaunching = launchingBotId === bot.botId;
                            let status = t('stewardBot.statusIdle');
                            if (pendingCount > 0 && runningCount > 0) {
                                status = t('stewardBot.statusRunningAndNeedsYou', { running: runningCount, pending: pendingCount });
                            } else if (pendingCount > 0) {
                                status = t('stewardBot.statusNeedsYou', { count: pendingCount });
                            } else if (runningCount > 0) {
                                status = t('stewardBot.statusRunning', { count: runningCount });
                            }

                            return (
                                <View
                                    key={bot.botId}
                                    style={[styles.botCard, { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider }]}
                                    testID={`steward-hub-card-${bot.botId}`}
                                >
                                    <View style={styles.cardTop}>
                                        <StewardBotAvatar avatar={bot.mascot ?? bot.avatar} size={44} />
                                        <View style={styles.cardMeta}>
                                            <Text style={styles.botTitle}>{bot.name}</Text>
                                            <Text style={styles.botSub}>{getStewardBotDriverLabel(bot.defaultAgent)} · {status}</Text>
                                        </View>
                                        {pendingCount > 0 ? (
                                            <View style={[styles.badge, { backgroundColor: theme.colors.activityBadge.notificationBackground }]}>
                                                <Text style={[styles.badgeText, { color: theme.colors.activityBadge.notificationText }]}>{pendingCount}</Text>
                                            </View>
                                        ) : null}
                                        {bot.scope === 'global' && bot.botId !== GLOBAL_STEWARD_BOT_ID ? (
                                            <Pressable
                                                accessibilityRole="button"
                                                accessibilityLabel={t('stewardBot.deleteBotAction')}
                                                onPress={(event) => openDeleteBot(bot, event as any)}
                                                testID={`steward-hub-delete-${bot.botId}`}
                                                style={({ pressed }) => [
                                                    styles.deleteButton,
                                                    pressed && { backgroundColor: theme.colors.surfacePressed },
                                                ]}
                                            >
                                                <Ionicons name="trash-outline" size={17} color={theme.colors.textSecondary} />
                                            </Pressable>
                                        ) : null}
                                    </View>
                                    <Pressable
                                        accessibilityRole="button"
                                        disabled={isLaunching || (!existing && !supportsStewardBots)}
                                        onPress={() => { void handleOpenOrLaunch(bot); }}
                                        testID={`steward-hub-launch-${bot.botId}`}
                                        style={({ pressed }) => [
                                            styles.primaryBtn,
                                            {
                                                backgroundColor: theme.colors.button.primary.background,
                                                opacity: (isLaunching || (!existing && !supportsStewardBots)) ? 0.5 : pressed ? 0.85 : 1,
                                            },
                                        ]}
                                    >
                                        <Text style={[styles.primaryBtnText, { color: theme.colors.button.primary.tint }]}>
                                            {isLaunching ? t('stewardBot.launching') : t('stewardBot.launchAction')}
                                        </Text>
                                    </Pressable>
                                </View>
                            );
                        })}
                    </View>
                )}
            </ScrollView>

            <BotTemplateGalleryModal
                visible={templateModalOpen}
                machineId={machineId}
                supportsStewardBots={supportsStewardBots}
                existingBots={bots}
                onBotCreated={createdBot => {
                    setBots(prev => (prev.some(item => item.botId === createdBot.botId) ? prev : [...prev, createdBot]));
                    void handleOpenOrLaunch(createdBot);
                }}
                onOpenExistingBot={existingBot => {
                    void handleOpenOrLaunch(existingBot);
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
}

const stylesheet = StyleSheet.create((theme) => ({
    screen: {
        flex: 1,
        minWidth: 0,
        backgroundColor: theme.colors.groupped.background,
    },
    header: {
        height: 56,
        paddingHorizontal: 16,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        backgroundColor: theme.colors.header.background,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.colors.divider,
    },
    headerTitle: {
        fontSize: 17,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    spacer: {
        flex: 1,
    },
    createHeaderBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 9,
        borderWidth: StyleSheet.hairlineWidth,
    },
    createHeaderText: {
        fontSize: 12.5,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    iconBtn: {
        width: 36,
        height: 36,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    scroll: {
        flex: 1,
    },
    body: {
        padding: 20,
        gap: 16,
        maxWidth: 720,
        width: '100%',
        alignSelf: 'center',
    },
    subtitle: {
        fontSize: 13.5,
        lineHeight: 20,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    noticeCard: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        padding: 12,
        borderRadius: 12,
        borderWidth: StyleSheet.hairlineWidth,
    },
    noticeText: {
        flex: 1,
        fontSize: 12.5,
        lineHeight: 18,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    errorText: {
        fontSize: 12.5,
        color: theme.colors.textDestructive,
        ...Typography.default(),
    },
    loadingWrap: {
        paddingVertical: 32,
        alignItems: 'center',
    },
    cardGrid: {
        gap: 12,
    },
    botCard: {
        borderRadius: 14,
        borderWidth: StyleSheet.hairlineWidth,
        padding: 16,
        gap: 14,
    },
    cardTop: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
    },
    avatarBox: {
        width: 44,
        height: 44,
        borderRadius: 12,
        borderWidth: StyleSheet.hairlineWidth,
        alignItems: 'center',
        justifyContent: 'center',
    },
    cardMeta: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
    botTitle: {
        fontSize: 15.5,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    botSub: {
        fontSize: 12.5,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    badge: {
        minWidth: 20,
        height: 20,
        borderRadius: 10,
        paddingHorizontal: 6,
        alignItems: 'center',
        justifyContent: 'center',
    },
    badgeText: {
        fontSize: 11,
        ...Typography.default('semiBold'),
    },
    deleteButton: {
        width: 32,
        height: 32,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
    primaryBtn: {
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 10,
        borderRadius: 10,
    },
    primaryBtnText: {
        fontSize: 13.5,
        ...Typography.default('semiBold'),
    },
}));
