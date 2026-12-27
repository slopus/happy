import * as React from 'react';
import { AppState, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Typography } from '@/constants/Typography';
import { isProjectSessionDeleted, subscribeProjectSessionDeletions, getProjectSessionDeletionRevision } from '@/sync/projectSessionLinks';
import { storage } from '@/sync/storage';
import { t } from '@/text';
import { wakeLabel } from '@/utils/sessionSnoozeTime';
import { isScratchSessionPath } from '@/utils/scratchWorkspace';
import { formatLastSeen, getSessionName } from '@/utils/sessionUtils';
import {
    activityCategories,
    countSessionActivity,
    evaluateSessionActivity,
    type ActivityCategory,
    type SessionActivity,
    type SessionSnoozedEntry,
} from './sessionActivity';
import { useSessionActivityNavigationIntentStore } from './sessionActivityNavigationIntent';
import {
    QUICK_SNOOZE_DURATION_MS,
    activityRowColor,
    canDismissActivityRow,
    canQuickSnoozeActivityRow,
    describeSessionActivity,
    getRootSnoozeForRow,
    getSessionActivityCopy,
} from './sessionActivityPresentation';

const MAX_TIMEOUT_MS = 2_147_483_647;

type NativeMonitor = {
    rows: SessionActivity[];
    snoozed: SessionSnoozedEntry[];
    isOpen: boolean;
    open: (category?: ActivityCategory) => void;
    close: () => void;
};

const NativeMonitorContext = React.createContext<NativeMonitor | null>(null);

function isRowDeleted(session: Pick<SessionActivity['session'], 'id' | 'conversationSessionIds'>): boolean {
    const ids = session.conversationSessionIds;
    if (ids && ids.length > 0) return ids.some(isProjectSessionDeleted);
    return isProjectSessionDeleted(session.id);
}

function computeNextWakeAfterFilter(
    rows: readonly SessionActivity[],
    snoozed: readonly SessionSnoozedEntry[],
    nowMs: number,
): number | null {
    let earliest: number | null = null;
    const note = (wakeAt: number | null | undefined) => {
        if (typeof wakeAt !== 'number' || !Number.isFinite(wakeAt) || wakeAt <= nowMs) return;
        if (earliest === null || wakeAt < earliest) earliest = wakeAt;
    };
    for (const row of rows) note(row.snoozeWakeAt);
    for (const entry of snoozed) note(entry.wakeAt);
    return earliest;
}

function pickDefaultNativeCategory(counts: Record<ActivityCategory, number>): ActivityCategory {
    if (counts.attention > 0) return 'attention';
    if (counts.running > 0) return 'running';
    if (counts.unread > 0) return 'unread';
    if (counts.unknown > 0) return 'unknown';
    return 'attention';
}

export function GlobalSessionMonitor({
    children,
    accountKey,
}: {
    children: React.ReactNode;
    accountKey?: string | null;
}) {
    const sessions = storage(s => s.sessions);
    const unread = storage(s => s.unreadSessionIds);
    const connected = storage(s => s.socketStatus === 'connected');
    const machines = storage(s => s.machines);
    const deletionRevision = React.useSyncExternalStore(
        subscribeProjectSessionDeletions,
        getProjectSessionDeletionRevision,
        getProjectSessionDeletionRevision,
    );
    const [wakeRevision, bumpWakeRevision] = React.useReducer((v: number) => v + 1, 0);

    const snapshot = React.useMemo(() => {
        void wakeRevision;
        const nowMs = Date.now();
        const evaluated = evaluateSessionActivity(sessions, unread, connected, {
            machines,
            nowMs,
        });
        const filteredRows = evaluated.rows.filter(row => !isRowDeleted(row.session));
        const filteredSnoozed = evaluated.snoozed.filter(entry => !isRowDeleted(entry.session));
        return {
            rows: filteredRows,
            snoozed: filteredSnoozed,
            nextWakeAtMs: computeNextWakeAfterFilter(filteredRows, filteredSnoozed, nowMs),
            nowMs,
        };
    }, [sessions, unread, connected, machines, deletionRevision, wakeRevision]);

    const { rows, snoozed, nextWakeAtMs, nowMs } = snapshot;

    // Single zero-polling wake timer for the earliest upcoming snooze deadline.
    React.useEffect(() => {
        if (nextWakeAtMs === null) return;
        const delayMs = Math.min(MAX_TIMEOUT_MS, Math.max(50, nextWakeAtMs - Date.now() + 50));
        const timer = setTimeout(bumpWakeRevision, delayMs);
        const subscription = AppState.addEventListener?.('change', state => {
            if (state === 'active') bumpWakeRevision();
        });
        return () => {
            clearTimeout(timer);
            subscription?.remove?.();
        };
    }, [nextWakeAtMs, wakeRevision]);

    const [isOpen, setOpen] = React.useState(false);
    const [category, setCategory] = React.useState<ActivityCategory>('attention');
    const [snoozedExpanded, setSnoozedExpanded] = React.useState(false);
    const router = useRouter();
    const safeArea = useSafeAreaInsets();
    const { theme } = useUnistyles();

    const prevAccountKeyRef = React.useRef<string | null | undefined>(accountKey);
    React.useEffect(() => {
        if (accountKey === undefined) return;
        if (prevAccountKeyRef.current !== accountKey) {
            prevAccountKeyRef.current = accountKey;
            setOpen(false);
            setCategory('attention');
            setSnoozedExpanded(false);
            useSessionActivityNavigationIntentStore.getState().resetAll();
        }
    }, [accountKey]);

    const close = React.useCallback(() => setOpen(false), []);
    const open = React.useCallback((nextCategory?: ActivityCategory) => {
        const counts = countSessionActivity(rows);
        setCategory(nextCategory ?? pickDefaultNativeCategory(counts));
        setOpen(true);
    }, [rows]);

    const context = React.useMemo<NativeMonitor>(
        () => ({ rows, snoozed, isOpen, open, close }),
        [rows, snoozed, isOpen, open, close],
    );

    const counts = countSessionActivity(rows);
    const words = getSessionActivityCopy();
    const visible = rows.filter(row => row.category === category);

    const reportMutationError = React.useCallback((error: unknown) => {
        const message = error instanceof Error ? error.message : t('errors.unknownError');
        void import('@/modal')
            .then(({ Modal: AppModal }) => AppModal.alert(t('common.error'), message))
            .catch(() => {});
    }, []);

    const handleOpenSession = React.useCallback((sessionId: string, opensPrWatchPanel: boolean) => {
        setOpen(false);
        if (opensPrWatchPanel) {
            useSessionActivityNavigationIntentStore.getState().requestOpenPrWatchPanel(sessionId);
        }
        void import('@/hooks/useNavigateToSession')
            .then(({ navigateToSession }) => {
                navigateToSession(router, sessionId, opensPrWatchPanel ? { directSessionRoute: true } : undefined);
            })
            .catch(() => {
                router.navigate(`/session/${encodeURIComponent(sessionId)}` as any);
            });
    }, [router]);

    const handleMarkRead = React.useCallback((sessionId: string) => {
        storage.getState?.().markSessionRead?.(sessionId);
    }, []);

    const handleQuickSnooze = React.useCallback((sessionId: string) => {
        const expected = getRootSnoozeForRow(sessionId, sessions);
        void import('@/sync/sync')
            .then(({ sync }) => sync.setSessionSnooze(sessionId, expected, Date.now() + QUICK_SNOOZE_DURATION_MS))
            .catch(reportMutationError);
    }, [reportMutationError, sessions]);

    const handleClearSnooze = React.useCallback((sessionId: string, isDue: boolean) => {
        if (isDue) {
            void import('@/sync/sync')
                .then(({ sync }) => sync.acknowledgeSessionSnooze(sessionId))
                .catch(reportMutationError);
            return;
        }
        const expected = getRootSnoozeForRow(sessionId, sessions);
        void import('@/sync/sync')
            .then(({ sync }) => sync.setSessionSnooze(sessionId, expected, undefined))
            .catch(reportMutationError);
    }, [reportMutationError, sessions]);

    const handleDismiss = React.useCallback((row: SessionActivity) => {
        void import('@/sync/sync')
            .then(({ sync }) => sync.dismissSessionActivity(row.session.id, row.activityTimestamp))
            .then(() => {
                if (row.hasUnread) {
                    storage.getState?.().markSessionRead?.(row.session.id);
                }
            })
            .catch(reportMutationError);
    }, [reportMutationError]);

    const originOf = (session: SessionActivity['session']) => {
        const featurePath = session.metadata?.goalBoard?.featurePath;
        if (!featurePath) {
            const sessionMachine = session.metadata?.machineId
                ? storage.getState?.()?.machines?.[session.metadata.machineId]
                : undefined;
            if (isScratchSessionPath(session.metadata?.path, {
                happyHomeDir: session.metadata?.happyHomeDir ?? sessionMachine?.metadata?.happyHomeDir,
                homeDir: session.metadata?.homeDir ?? sessionMachine?.metadata?.homeDir,
            })) {
                return t('directoryPicker.noProject');
            }
        }
        return (featurePath ?? session.metadata?.path)
            ?.replace(/\\/g, '/')
            .split('/')
            .filter(Boolean)
            .pop() || words.scopeUnknown;
    };

    // iOS pageSheet already renders below the status bar; Android full modal respects top safe area.
    const modalTopPadding = Platform.OS === 'ios' ? 12 : Math.max(safeArea.top, 12);

    return (
        <NativeMonitorContext.Provider value={context}>
            {children}
            {isOpen && (
                <Modal
                    visible={isOpen}
                    animationType="slide"
                    presentationStyle="pageSheet"
                    onRequestClose={close}
                    testID="mobile-session-activity-modal"
                >
                    <View
                        style={[
                            styles.modalRoot,
                            { paddingTop: modalTopPadding, paddingBottom: Math.max(safeArea.bottom, 12) },
                        ]}
                        testID="session-activity-panel"
                    >
                        <View style={styles.header}>
                            <View style={styles.headerTitleGroup}>
                                <Ionicons name="notifications-outline" size={20} color={theme.colors.textLink ?? theme.colors.accent} />
                                <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>
                                    {words.mobileTitle}
                                </Text>
                            </View>
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={t('sidebarLists.close')}
                                hitSlop={10}
                                onPress={close}
                                style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
                                testID="session-activity-close"
                            >
                                <Ionicons name="close" size={22} color={theme.colors.textSecondary} />
                            </Pressable>
                        </View>

                        <View style={styles.tabs} accessibilityRole="tablist">
                            {activityCategories
                                .filter(key => key !== 'unknown' || counts.unknown > 0 || category === 'unknown')
                                .map(key => {
                                    const selected = category === key;
                                    return (
                                        <Pressable
                                            key={key}
                                            accessibilityRole="tab"
                                            accessibilityState={{ selected }}
                                            onPress={() => setCategory(key)}
                                            style={({ pressed }) => [
                                                styles.tabButton,
                                                selected && styles.tabButtonSelected,
                                                pressed && styles.pressed,
                                            ]}
                                            testID={`session-activity-tab-${key}`}
                                        >
                                            <Text
                                                numberOfLines={1}
                                                style={[styles.tabLabel, selected && styles.tabLabelSelected]}
                                            >
                                                {words.labels[key]} {counts[key]}
                                            </Text>
                                        </Pressable>
                                    );
                                })}
                        </View>

                        {!connected && (
                            <Text accessibilityLiveRegion="polite" style={styles.connection}>
                                {words.unavailable}
                            </Text>
                        )}

                        <ScrollView
                            style={styles.scroll}
                            contentContainerStyle={styles.list}
                            keyboardShouldPersistTaps="handled"
                        >
                            {!visible.length && (
                                <Text style={styles.empty}>
                                    {category === 'attention' ? words.emptyAttention : words.empty}
                                </Text>
                            )}

                            {visible.map(row => {
                                const session = row.session;
                                const machineId = session.metadata?.machineId;
                                const machine = machineId && machines && Object.prototype.hasOwnProperty.call(machines, machineId)
                                    ? machines[machineId]
                                    : undefined;
                                const title = session.metadata?.name || getSessionName(session);
                                const presentation = describeSessionActivity(row, words);
                                const toneColor = activityRowColor(row, theme.colors);
                                const canSnooze = canQuickSnoozeActivityRow(row, sessions, nowMs);
                                const canDismiss = canDismissActivityRow(row, sessions, connected);

                                return (
                                    <View
                                        key={session.id}
                                        style={styles.card}
                                        testID={`session-activity-row-${session.id}`}
                                    >
                                        <Pressable
                                            accessibilityRole="button"
                                            accessibilityLabel={`${presentation.statusLabel} · ${title}`}
                                            onPress={() => handleOpenSession(session.id, presentation.opensPrWatchPanel)}
                                            style={({ pressed }) => [styles.cardBody, pressed && styles.cardBodyPressed]}
                                            testID={`session-activity-body-${session.id}`}
                                        >
                                            <View style={styles.between}>
                                                <View style={[styles.line, { flex: 1, minWidth: 0 }]}>
                                                    <View style={[styles.dot, { backgroundColor: toneColor }]} />
                                                    <Text numberOfLines={1} style={[styles.statusText, { color: toneColor, flexShrink: 1 }]}>
                                                        {presentation.statusLabel}
                                                    </Text>
                                                </View>
                                                <Text style={styles.meta}>
                                                    {formatLastSeen(row.activityTimestamp || session.updatedAt)}
                                                </Text>
                                            </View>

                                            <Text numberOfLines={2} style={styles.rowTitle}>{title}</Text>

                                            <View style={styles.between}>
                                                <Text numberOfLines={1} style={[styles.small, { flex: 1 }]}>
                                                    {originOf(session)}
                                                    {' · '}
                                                    {machine?.metadata?.displayName || machine?.metadata?.host || t('projectGoals.machine')}
                                                    {!row.connected ? ` · ${words.disconnected}` : ''}
                                                </Text>
                                            </View>
                                        </Pressable>

                                        <View style={styles.cardFooter}>
                                            <View style={styles.secondaryActions}>
                                                {row.category === 'unread' && (
                                                    <Pressable
                                                        accessibilityRole="button"
                                                        accessibilityLabel={words.markRead}
                                                        hitSlop={6}
                                                        onPress={() => handleMarkRead(session.id)}
                                                        style={({ pressed }) => [styles.actionChip, pressed && styles.pressed]}
                                                        testID={`session-activity-mark-read-${session.id}`}
                                                    >
                                                        <Ionicons name="checkmark-done-outline" size={14} color={theme.colors.textSecondary} />
                                                        <Text style={styles.actionChipText}>{words.markRead}</Text>
                                                    </Pressable>
                                                )}
                                                {row.attentionReason === 'snooze_due' && (
                                                    <Pressable
                                                        accessibilityRole="button"
                                                        accessibilityLabel={words.clearReminder}
                                                        hitSlop={6}
                                                        onPress={() => handleClearSnooze(session.id, true)}
                                                        style={({ pressed }) => [styles.actionChip, pressed && styles.pressed]}
                                                        testID={`session-activity-clear-snooze-${session.id}`}
                                                    >
                                                        <Ionicons name="notifications-off-outline" size={14} color={theme.colors.textSecondary} />
                                                        <Text style={styles.actionChipText}>{words.clearReminder}</Text>
                                                    </Pressable>
                                                )}
                                                {canDismiss && (
                                                    <Pressable
                                                        accessibilityRole="button"
                                                        accessibilityLabel={words.dismiss}
                                                        hitSlop={6}
                                                        onPress={() => handleDismiss(row)}
                                                        style={({ pressed }) => [styles.actionChip, pressed && styles.pressed]}
                                                        testID={`session-activity-dismiss-${session.id}`}
                                                    >
                                                        <Ionicons name="eye-off-outline" size={14} color={theme.colors.textSecondary} />
                                                        <Text style={styles.actionChipText}>{words.dismiss}</Text>
                                                    </Pressable>
                                                )}
                                                {canSnooze && (
                                                    <Pressable
                                                        accessibilityRole="button"
                                                        accessibilityLabel={words.snooze1h}
                                                        hitSlop={6}
                                                        onPress={() => handleQuickSnooze(session.id)}
                                                        style={({ pressed }) => [styles.actionChip, pressed && styles.pressed]}
                                                        testID={`session-activity-snooze-${session.id}`}
                                                    >
                                                        <Ionicons name="time-outline" size={14} color={theme.colors.textSecondary} />
                                                        <Text style={styles.actionChipText}>{words.snooze1h}</Text>
                                                    </Pressable>
                                                )}
                                            </View>

                                            <Pressable
                                                accessibilityRole="button"
                                                accessibilityLabel={presentation.primaryActionLabel}
                                                hitSlop={6}
                                                onPress={() => handleOpenSession(session.id, presentation.opensPrWatchPanel)}
                                                style={({ pressed }) => [styles.primaryChip, pressed && styles.pressed]}
                                                testID={`session-activity-open-${session.id}`}
                                            >
                                                <Text
                                                    style={[
                                                        styles.primaryChipText,
                                                        row.attentionReason === 'pr_ready_to_merge' && { color: toneColor },
                                                    ]}
                                                >
                                                    {presentation.primaryActionLabel}
                                                </Text>
                                                <Ionicons
                                                    name="arrow-forward"
                                                    size={14}
                                                    color={row.attentionReason === 'pr_ready_to_merge' ? toneColor : (theme.colors.textLink ?? theme.colors.accent)}
                                                />
                                            </Pressable>
                                        </View>
                                    </View>
                                );
                            })}

                            {snoozed.length > 0 && (
                                <View style={styles.snoozedContainer} testID="session-activity-snoozed-section">
                                    <Pressable
                                        accessibilityRole="button"
                                        accessibilityState={{ expanded: snoozedExpanded }}
                                        onPress={() => setSnoozedExpanded(prev => !prev)}
                                        style={({ pressed }) => [styles.snoozedHeader, pressed && styles.pressed]}
                                        testID="session-activity-snoozed-toggle"
                                    >
                                        <Ionicons name="time-outline" size={15} color={theme.colors.textSecondary} />
                                        <Text style={styles.snoozedHeaderText}>{words.snoozedGroup} · {snoozed.length}</Text>
                                        <Ionicons
                                            name={snoozedExpanded ? 'chevron-down' : 'chevron-forward'}
                                            size={15}
                                            color={theme.colors.textSecondary}
                                        />
                                    </Pressable>
                                    {snoozedExpanded && snoozed.map(entry => {
                                        const title = entry.session.metadata?.name || getSessionName(entry.session);
                                        return (
                                            <View
                                                key={entry.session.id}
                                                style={styles.snoozedCard}
                                                testID={`session-activity-snoozed-row-${entry.session.id}`}
                                            >
                                                <View style={styles.between}>
                                                    <Text numberOfLines={1} style={[styles.rowTitle, { flex: 1 }]}>{title}</Text>
                                                    <Text style={styles.meta}>{entry.wakeAt === null ? words.snoozedIndefinite : wakeLabel(entry.wakeAt)}</Text>
                                                </View>
                                                <View style={styles.cardFooter}>
                                                    <Text numberOfLines={1} style={[styles.meta, { flex: 1 }]}>
                                                        {originOf(entry.session)}
                                                    </Text>
                                                    <View style={styles.secondaryActions}>
                                                        <Pressable
                                                            accessibilityRole="button"
                                                            accessibilityLabel={words.unsnooze}
                                                            hitSlop={6}
                                                            onPress={() => handleClearSnooze(entry.session.id, false)}
                                                            style={({ pressed }) => [styles.actionChip, pressed && styles.pressed]}
                                                            testID={`session-activity-unsnooze-${entry.session.id}`}
                                                        >
                                                            <Text style={styles.actionChipText}>{words.unsnooze}</Text>
                                                        </Pressable>
                                                        <Pressable
                                                            accessibilityRole="button"
                                                            accessibilityLabel={words.open}
                                                            hitSlop={6}
                                                            onPress={() => handleOpenSession(entry.session.id, false)}
                                                            style={({ pressed }) => [styles.primaryChip, pressed && styles.pressed]}
                                                            testID={`session-activity-snoozed-open-${entry.session.id}`}
                                                        >
                                                            <Text style={styles.primaryChipText}>{words.open}</Text>
                                                        </Pressable>
                                                    </View>
                                                </View>
                                            </View>
                                        );
                                    })}
                                </View>
                            )}
                        </ScrollView>
                    </View>
                </Modal>
            )}
        </NativeMonitorContext.Provider>
    );
}

export function GlobalSessionRailEntry({
    render,
    onBeforeOpen,
}: {
    render: (props: {
        label: string;
        shortLabel?: string;
        selected: boolean;
        onPress: () => void;
        badge?: string;
        notificationCount?: number;
        runningCount?: number;
    }) => React.ReactNode;
    onBeforeOpen?: () => void;
}) {
    const monitor = React.useContext(NativeMonitorContext);
    if (!monitor) return null;
    const counts = countSessionActivity(monitor.rows);
    const words = getSessionActivityCopy();
    const detailCount = counts.attention + counts.unread;
    const detailLabel = detailCount > 0
        ? ` · ${words.labels.attention} ${counts.attention} · ${words.labels.unread} ${counts.unread}`
        : '';
    return <>{render({
        label: `${words.mobileTitle} · ${words.labels.running} ${counts.running}${detailLabel}`,
        shortLabel: words.labels.attention,
        selected: monitor.isOpen,
        onPress: () => {
            if (monitor.isOpen) {
                monitor.close();
                return;
            }
            onBeforeOpen?.();
            monitor.open(pickDefaultNativeCategory(counts));
        },
        notificationCount: counts.attention,
        runningCount: counts.running,
    })}</>;
}

export function GlobalSessionMobileHeaderEntry() {
    const monitor = React.useContext(NativeMonitorContext);
    const { theme } = useUnistyles();
    if (!monitor) return null;
    const counts = countSessionActivity(monitor.rows);
    const words = getSessionActivityCopy();
    const hasAttention = counts.attention > 0;
    const hasUnread = counts.unread > 0;
    const badgeBg = hasAttention
        ? (theme.colors.activityBadge?.notificationBackground ?? theme.colors.status.error)
        : (theme.colors.activityBadge?.runningBackground ?? theme.colors.textLink ?? theme.colors.accent);
    const badgeText = hasAttention
        ? (theme.colors.activityBadge?.notificationText ?? theme.colors.surface)
        : (theme.colors.activityBadge?.runningText ?? theme.colors.surface);
    const badgeCount = hasAttention ? counts.attention : counts.running;
    const label = `${words.mobileTitle} · ${words.labels.attention} ${counts.attention} · ${words.labels.running} ${counts.running}`;

    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            hitSlop={10}
            onPress={() => monitor.open(pickDefaultNativeCategory(counts))}
            style={({ pressed }) => [styles.mobileHeaderTrigger, pressed && styles.pressed]}
            testID="compose-home-global-sessions-button"
        >
            <Ionicons
                name={hasAttention ? 'notifications' : 'notifications-outline'}
                size={21}
                color={hasAttention ? badgeBg : theme.colors.header.tint}
            />
            {badgeCount > 0 ? (
                <View style={[styles.mobileHeaderBadge, { backgroundColor: badgeBg }]} testID="compose-home-global-sessions-badge">
                    <Text style={[styles.mobileHeaderBadgeText, { color: badgeText }]}>
                        {badgeCount > 99 ? '99+' : badgeCount}
                    </Text>
                </View>
            ) : hasUnread ? (
                <View
                    style={[styles.mobileHeaderDot, { backgroundColor: theme.colors.success ?? theme.colors.status.connected }]}
                    testID="compose-home-global-sessions-unread-dot"
                />
            ) : null}
        </Pressable>
    );
}

const styles = StyleSheet.create(theme => ({
    modalRoot: {
        flex: 1,
        backgroundColor: theme.colors.surface,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 16,
        paddingVertical: 10,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.colors.divider,
    },
    headerTitleGroup: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        flex: 1,
        minWidth: 0,
    },
    title: {
        ...Typography.default('semiBold'),
        fontSize: 17,
        color: theme.colors.text,
        flexShrink: 1,
    },
    closeButton: {
        width: 36,
        height: 36,
        borderRadius: 18,
        alignItems: 'center',
        justifyContent: 'center',
    },
    pressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    tabs: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 6,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.colors.divider,
    },
    tabButton: {
        minHeight: 34,
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 999,
        backgroundColor: theme.colors.surfaceHigh ?? theme.colors.surface,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        alignItems: 'center',
        justifyContent: 'center',
    },
    tabButtonSelected: {
        backgroundColor: theme.colors.surfacePressed,
        borderColor: theme.colors.textLink ?? theme.colors.accent,
    },
    tabLabel: {
        ...Typography.default('semiBold'),
        fontSize: 12.5,
        color: theme.colors.textSecondary,
    },
    tabLabelSelected: {
        color: theme.colors.textLink ?? theme.colors.accent,
    },
    connection: {
        paddingHorizontal: 16,
        paddingTop: 10,
        fontSize: 12,
        color: theme.colors.status.error,
        ...Typography.default(),
    },
    scroll: {
        flex: 1,
    },
    list: {
        padding: 14,
        gap: 10,
    },
    empty: {
        paddingVertical: 48,
        paddingHorizontal: 16,
        textAlign: 'center',
        color: theme.colors.textSecondary,
        fontSize: 14,
        ...Typography.default(),
    },
    card: {
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surfaceHigh ?? theme.colors.surface,
        borderRadius: 12,
        padding: 12,
        gap: 8,
    },
    cardBody: {
        gap: 6,
        borderRadius: 8,
    },
    cardBodyPressed: {
        opacity: 0.72,
    },
    between: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    line: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    dot: {
        width: 7,
        height: 7,
        borderRadius: 3.5,
        flexShrink: 0,
    },
    statusText: {
        ...Typography.default('semiBold'),
        fontSize: 12.5,
        lineHeight: 17,
    },
    rowTitle: {
        ...Typography.default('semiBold'),
        fontSize: 14.5,
        lineHeight: 20,
        color: theme.colors.text,
    },
    small: {
        ...Typography.default(),
        fontSize: 12,
        lineHeight: 17,
        color: theme.colors.textSecondary,
    },
    meta: {
        ...Typography.default(),
        fontSize: 11,
        lineHeight: 15,
        color: theme.colors.textSecondary,
    },
    cardFooter: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        marginTop: 2,
    },
    secondaryActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        flexWrap: 'wrap',
    },
    actionChip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        minHeight: 32,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 999,
        backgroundColor: theme.colors.surface,
        borderWidth: 1,
        borderColor: theme.colors.divider,
    },
    actionChipText: {
        ...Typography.default(),
        fontSize: 12,
        color: theme.colors.textSecondary,
    },
    primaryChip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        minHeight: 32,
        paddingHorizontal: 12,
        paddingVertical: 5,
        borderRadius: 999,
        backgroundColor: theme.colors.surface,
        borderWidth: 1,
        borderColor: theme.colors.divider,
    },
    primaryChipText: {
        ...Typography.default('semiBold'),
        fontSize: 12.5,
        color: theme.colors.textLink ?? theme.colors.accent,
    },
    snoozedContainer: {
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.divider,
        paddingTop: 10,
        gap: 8,
    },
    snoozedHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        minHeight: 36,
        paddingHorizontal: 8,
        borderRadius: 8,
    },
    snoozedHeaderText: {
        ...Typography.default('semiBold'),
        fontSize: 13,
        color: theme.colors.textSecondary,
        flex: 1,
    },
    snoozedCard: {
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
        borderRadius: 10,
        padding: 10,
        gap: 6,
    },
    mobileHeaderTrigger: {
        minWidth: 36,
        height: 36,
        paddingHorizontal: 6,
        borderRadius: 18,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 4,
    },
    mobileHeaderBadge: {
        minWidth: 18,
        height: 18,
        borderRadius: 9,
        paddingHorizontal: 5,
        alignItems: 'center',
        justifyContent: 'center',
    },
    mobileHeaderBadgeText: {
        ...Typography.default('semiBold'),
        fontSize: 11,
        lineHeight: 14,
    },
    mobileHeaderDot: {
        position: 'absolute',
        top: 6,
        right: 6,
        width: 7,
        height: 7,
        borderRadius: 3.5,
    },
}));
