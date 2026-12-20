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
    collectBotManagedWorkers,
    collectBotMatters,
    findActiveSessionForBot,
    getBotAvatarIonicon,
} from './stewardBotUtils';

export interface SidebarBotsSectionProps {
    transparentSidebar?: boolean;
}

/**
 * Orca-inspired top-level Bots section pinned above Projects & Ordinary Sessions
 * in both PC Web sidebar and mobile drawer.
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
    const [launchingBotId, setLaunchingBotId] = React.useState<string | null>(null);
    const [launchError, setLaunchError] = React.useState<string | null>(null);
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

    React.useEffect(() => {
        let cancelled = false;
        setLaunchError(null);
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
    }, [machineId, supportsStewardBots]);

    const displayBots = React.useMemo<StewardBotSummary[]>(() => {
        if (bots.length > 0) return bots;
        // Fallback when daemon is offline or older CLI has not upgraded yet: still surface
        // the built-in Global Steward entry cleanly so the sidebar layout stays predictable.
        const fallbackGlobal: StewardBotSummary = {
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
        };
        return [fallbackGlobal];
    }, [bots]);

    const activeSessionIdFromPath = React.useMemo(() => {
        const match = pathname?.match(/^\/session\/([^/?#]+)/);
        return match ? decodeURIComponent(match[1]) : null;
    }, [pathname]);

    const handleOpenBot = React.useCallback(async (bot: StewardBotSummary) => {
        const existing = findActiveSessionForBot(sessions, machineId, bot);
        if (existing) {
            setLaunchError(null);
            navigateToSession(existing.id);
            return;
        }
        if (!machineId || !supportsStewardBots) {
            router.push('/bots' as any);
            return;
        }
        if (launchLockRef.current === bot.botId) return;
        const targetMachineId = machineId;
        launchLockRef.current = bot.botId;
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
                navigateToSession(res.sessionId);
            } else {
                setLaunchError(res.error);
            }
        } finally {
            launchLockRef.current = null;
            if (aliveRef.current) {
                setLaunchingBotId(null);
            }
        }
    }, [machineId, navigateToSession, router, sessions, supportsStewardBots]);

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

            <View style={styles.list}>
                {displayBots.map(bot => {
                    const liveSession = findActiveSessionForBot(sessions, machineId, bot);
                    const selected = Boolean(liveSession && liveSession.id === activeSessionIdFromPath);
                    const { pendingCount, runningCount } = collectBotMatters(liveSession, sessions);
                    const workers = collectBotManagedWorkers(liveSession, sessions);
                    const isBusy = Boolean(liveSession?.thinking) || runningCount > 0 || launchingBotId === bot.botId;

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

                    return (
                        <View key={bot.botId}>
                            <Pressable
                                accessibilityRole="button"
                                accessibilityState={{ selected }}
                                onPress={() => { void handleOpenBot(bot); }}
                                testID={`sidebar-bot-row-${bot.botId}`}
                                style={({ pressed }) => [
                                    styles.row,
                                    selected && { backgroundColor: theme.colors.surfaceSelected },
                                    !selected && pressed && { backgroundColor: theme.colors.surfacePressed },
                                ]}
                            >
                                <View style={[styles.avatar, { backgroundColor: theme.colors.surfaceHigh, borderColor: theme.colors.divider }]}>
                                    <Ionicons name={getBotAvatarIonicon(bot.avatar)} size={17} color={theme.colors.accent} />
                                </View>
                                <View style={styles.meta}>
                                    <Text numberOfLines={1} style={styles.name}>{bot.name}</Text>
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
                                    ) : null}
                                </View>
                            </Pressable>
                            {selected ? (
                                <View style={styles.subRow} testID={`sidebar-bot-subrow-${bot.botId}`}>
                                    <Ionicons name="home-outline" size={12} color={theme.colors.textSecondary} />
                                    <Text style={styles.subRowText}>{t('stewardBot.mainChat')}</Text>
                                    {workers.length > 0 ? (
                                        <Text style={styles.subRowCount}>{t('stewardBot.workersCount', { count: workers.length })}</Text>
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
    headerIcon: {
        width: 26,
        height: 26,
        borderRadius: 6,
        alignItems: 'center',
        justifyContent: 'center',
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
    name: {
        fontSize: 13.5,
        color: theme.colors.text,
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
    subRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        marginLeft: 22,
        paddingHorizontal: 8,
        paddingVertical: 4,
    },
    subRowText: {
        fontSize: 12,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    subRowCount: {
        marginLeft: 'auto',
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    errorText: {
        marginTop: 4,
        paddingHorizontal: 8,
        fontSize: 11,
        color: theme.colors.textDestructive,
        ...Typography.default(),
    },
}));
