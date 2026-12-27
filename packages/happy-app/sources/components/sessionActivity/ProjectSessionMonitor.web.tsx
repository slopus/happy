import * as React from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { createPortal } from 'react-dom';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { storage } from '@/sync/storage';
import { isProjectSessionDeleted, subscribeProjectSessionDeletions, getProjectSessionDeletionRevision } from '@/sync/projectSessionLinks';
import { formatLastSeen, getSessionName } from '@/utils/sessionUtils';
import { isScratchSessionPath } from '@/utils/scratchWorkspace';
import { wakeLabel } from '@/utils/sessionSnoozeTime';
import { t } from '@/text';
import { Typography } from '@/constants/Typography';
import { GoalBoardButton as Button } from '../goalBoard/GoalBoardButton';
import {
    activityCategories,
    countSessionActivity,
    evaluateSessionActivity,
    matchesActivityScope,
    type ActivityCategory,
    type ActivityScope,
    type SessionActivity,
    type SessionSnoozedEntry,
} from './sessionActivity';
import { useSessionActivityNavigationIntentStore } from './sessionActivityNavigationIntent';
import {
    QUICK_SNOOZE_DURATION_MS,
    activityCategoryColor,
    activityRowColor,
    canDismissActivityRow,
    canQuickSnoozeActivityRow,
    describeSessionActivity,
    formatGlobalSessionsRailLabel,
    getRootSnoozeForRow,
    getSessionActivityCopy,
} from './sessionActivityPresentation';
import type { ProjectSessionMonitorProps, ProjectTaskSessionsProps } from './ProjectSessionMonitor.types';

const MAX_TIMEOUT_MS = 2_147_483_647;

type ProjectOptions = { scope?: ActivityScope; knownScopes: ActivityScope[] };
type Monitor = {
    setProject: React.Dispatch<React.SetStateAction<ProjectOptions>>;
    rows: SessionActivity[];
    snoozed: SessionSnoozedEntry[];
    scope?: ActivityScope;
    open: (scope?: ActivityScope, category?: ActivityCategory, options?: { skipFocusRestore?: boolean }) => void;
    close: () => void;
    isOpen: boolean;
};

const Context = React.createContext<Monitor | null>(null);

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

function pickDefaultCategory(counts: Record<ActivityCategory, number>): ActivityCategory {
    if (counts.attention > 0) return 'attention';
    if (counts.unread > 0) return 'unread';
    if (counts.running > 0) return 'running';
    if (counts.unknown > 0) return 'unknown';
    return 'attention';
}

export function ProjectSessionMonitor(props: ProjectSessionMonitorProps) {
    const parent = React.useContext(Context);
    if (parent) return <ProjectScopeRegistration {...props} monitor={parent} />;
    return <SessionMonitorRoot {...props} />;
}

function ProjectScopeRegistration({ scope, knownScopes = [], children, monitor }: ProjectSessionMonitorProps & { monitor: Monitor }) {
    const key = JSON.stringify({ scope, knownScopes });
    const setProject = monitor.setProject;
    React.useEffect(() => {
        setProject(JSON.parse(key));
        return () => setProject(previous => ({ ...previous, scope: undefined }));
    }, [key, setProject]);
    return <Context.Provider value={{ ...monitor, scope }}>{children}</Context.Provider>;
}

function SessionMonitorRoot({ scope: initialScope, knownScopes: initialScopes = [], accountKey, children }: ProjectSessionMonitorProps) {
    const [project, setProject] = React.useState<ProjectOptions>({ scope: initialScope, knownScopes: initialScopes });
    const scope = project.scope, knownScopes = project.knownScopes;
    const { width, height } = useWindowDimensions();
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

    // Single zero-polling timer + foreground/visibility refresh for earliest upcoming snooze wake-up.
    React.useEffect(() => {
        if (nextWakeAtMs === null) return;
        const delayMs = Math.min(MAX_TIMEOUT_MS, Math.max(50, nextWakeAtMs - Date.now() + 50));
        const timer = setTimeout(bumpWakeRevision, delayMs);
        const onVisible = () => {
            if (typeof document === 'undefined' || document.visibilityState === 'visible') {
                bumpWakeRevision();
            }
        };
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
            document.addEventListener('visibilitychange', onVisible);
        }
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
            window.addEventListener('focus', onVisible);
        }
        return () => {
            clearTimeout(timer);
            if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
                document.removeEventListener('visibilitychange', onVisible);
            }
            if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
                window.removeEventListener('focus', onVisible);
            }
        };
    }, [nextWakeAtMs, wakeRevision]);

    const [isOpen, setOpen] = React.useState(false);
    const [filterScope, setScope] = React.useState<ActivityScope>();
    const [category, setCategory] = React.useState<ActivityCategory>('attention');
    const [snoozedExpanded, setSnoozedExpanded] = React.useState(false);
    const activeSplitHostRootId = useSessionActivityNavigationIntentStore(state => state.activeSplitHostRootId);
    const router = useRouter();
    const trigger = React.useRef<HTMLElement | null>(null);
    const panel = React.useRef<any>(null);

    const prevAccountKeyRef = React.useRef<string | null | undefined>(accountKey);
    React.useEffect(() => {
        if (accountKey === undefined) return;
        if (prevAccountKeyRef.current !== accountKey) {
            prevAccountKeyRef.current = accountKey;
            setOpen(false);
            setScope(undefined);
            setCategory('attention');
            setSnoozedExpanded(false);
            useSessionActivityNavigationIntentStore.getState().resetAll();
        }
    }, [accountKey]);

    React.useEffect(() => { if (isOpen) panel.current?.focus(); }, [isOpen]);
    const close = React.useCallback(() => {
        setOpen(false);
        queueMicrotask(() => { if (trigger.current?.isConnected) trigger.current.focus(); });
    }, []);
    const open = React.useCallback((nextScope?: ActivityScope, nextCategory?: ActivityCategory, options?: { skipFocusRestore?: boolean }) => {
        trigger.current = options?.skipFocusRestore
            ? null
            : (typeof document !== 'undefined' ? document.activeElement as HTMLElement : null);
        setScope(nextScope);
        const counts = countSessionActivity(nextScope ? rows.filter(row => matchesActivityScope(row, nextScope)) : rows);
        setCategory(nextCategory ?? activityCategories.find(key => counts[key] > 0) ?? 'attention');
        setOpen(true);
    }, [rows]);

    React.useEffect(() => {
        if (!isOpen) return;
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && panel.current?.contains(event.target)) {
                event.preventDefault();
                event.stopImmediatePropagation();
                close();
            }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [isOpen, close]);

    // Project navigation updates the available scope without closing the global window.
    const scoped = !isOpen ? [] : filterScope ? rows.filter(row => matchesActivityScope(row, filterScope)) : rows;
    const scopedSnoozed = !isOpen ? [] : filterScope ? snoozed.filter(entry => matchesActivityScope(entry, filterScope)) : snoozed;
    const counts = countSessionActivity(scoped);
    const words = getSessionActivityCopy();

    const origin = (row: Pick<SessionActivity, 'session'>) => {
        const titles = [...knownScopes, ...(scope ? [scope] : [])]
            .filter(owner => matchesActivityScope(row, owner))
            .sort((a, b) => a.path.length - b.path.length)
            .map(owner => owner.title);
        if (titles.length) {
            return [...new Set(titles)].join(' / ');
        }
        const featurePath = row.session.metadata?.goalBoard?.featurePath;
        if (!featurePath) {
            const sessionMachine = row.session.metadata?.machineId
                ? storage.getState?.()?.machines?.[row.session.metadata.machineId]
                : undefined;
            if (isScratchSessionPath(row.session.metadata?.path, {
                happyHomeDir: row.session.metadata?.happyHomeDir ?? sessionMachine?.metadata?.happyHomeDir,
                homeDir: row.session.metadata?.homeDir ?? sessionMachine?.metadata?.homeDir,
            })) {
                return t('directoryPicker.noProject');
            }
        }
        return (featurePath ?? row.session.metadata?.path)
            ?.replace(/\\/g, '/')
            .split('/')
            .filter(Boolean)
            .pop() || words.scopeUnknown;
    };

    const visible = scoped.filter(row => row.category === category);
    const panelTitle = filterScope ? `${filterScope.title} · ${words.sessions}` : words.title;
    const { theme } = useUnistyles();
    const context = React.useMemo<Monitor>(
        () => ({ rows, snoozed, scope, open, close, isOpen, setProject }),
        [rows, snoozed, scope, open, close, isOpen],
    );

    const [position, setPosition] = React.useState({ x: 84, y: 72 });
    const [measuredPanelHeight, setMeasuredPanelHeight] = React.useState<number>();
    const panelWidth = Math.max(0, Math.min(360, width - 24));
    const panelHeight = Math.max(0, Math.min(560, height - 24));
    // maxHeight is only a cap; short categories must reach the bottom of the viewport too.
    const actualPanelHeight = Math.min(measuredPanelHeight ?? panelHeight, panelHeight);
    const clamp = (point: { x: number; y: number }) => ({
        x: Math.max(12, Math.min(point.x, width - panelWidth - 12)),
        y: Math.max(12, Math.min(point.y, height - actualPanelHeight - 12)),
    });
    const drag = React.useRef<{ id: number; x: number; y: number; left: number; top: number } | null>(null);
    const startDrag = (event: React.PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0 || (event.target as HTMLElement).closest('button, [role="button"]')) return;
        const point = clamp(position);
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, left: point.x, top: point.y };
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
    };
    const stopDrag = () => { drag.current = null; };

    React.useEffect(() => { setPosition(point => clamp(point)); stopDrag(); }, [width, height, actualPanelHeight]);
    React.useEffect(() => { if (!isOpen) stopDrag(); }, [isOpen]);
    React.useEffect(() => {
        window.addEventListener('blur', stopDrag);
        return () => window.removeEventListener('blur', stopDrag);
    }, []);

    const refocusPanel = React.useCallback(() => {
        queueMicrotask(() => { panel.current?.focus(); });
    }, []);

    const reportMutationError = React.useCallback((error: unknown) => {
        const message = error instanceof Error ? error.message : t('errors.unknownError');
        void import('@/modal')
            .then(({ Modal }) => Modal.alert(t('common.error'), message))
            .catch(() => {});
    }, []);

    const handleOpenSession = React.useCallback((sessionId: string, opensPrWatchPanel: boolean) => {
        if (width < 768) {
            setOpen(false);
        }
        if (opensPrWatchPanel) {
            useSessionActivityNavigationIntentStore.getState().requestOpenPrWatchPanel(sessionId);
        }
        router.push(`/session/${encodeURIComponent(sessionId)}`);
    }, [router, width]);

    const handleOpenSplit = React.useCallback((sessionId: string) => {
        useSessionActivityNavigationIntentStore.getState().requestOpenInSplitPane(sessionId);
    }, []);

    const handleMarkRead = React.useCallback((sessionId: string) => {
        storage.getState?.().markSessionRead?.(sessionId);
        refocusPanel();
    }, [refocusPanel]);

    const handleQuickSnooze = React.useCallback((sessionId: string) => {
        const expected = getRootSnoozeForRow(sessionId, sessions);
        refocusPanel();
        void import('@/sync/sync')
            .then(({ sync }) => sync.setSessionSnooze(sessionId, expected, Date.now() + QUICK_SNOOZE_DURATION_MS))
            .catch(reportMutationError);
    }, [refocusPanel, reportMutationError, sessions]);

    const handleClearSnooze = React.useCallback((sessionId: string, isDue: boolean) => {
        refocusPanel();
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
    }, [refocusPanel, reportMutationError, sessions]);

    const handleDismiss = React.useCallback((row: SessionActivity) => {
        refocusPanel();
        void import('@/sync/sync')
            .then(({ sync }) => sync.dismissSessionActivity(row.session.id, row.activityTimestamp))
            .then(() => {
                if (row.hasUnread) {
                    storage.getState?.().markSessionRead?.(row.session.id);
                }
            })
            .catch(reportMutationError);
    }, [refocusPanel, reportMutationError]);

    const point = clamp(position);

    return (
        <Context.Provider value={context}>
            {children}
            {isOpen && typeof document !== 'undefined' && createPortal(
                <View
                    ref={panel}
                    onLayout={event => setMeasuredPanelHeight(event.nativeEvent.layout.height)}
                    role="dialog"
                    tabIndex={-1}
                    aria-modal={false}
                    aria-label={panelTitle}
                    style={[
                        styles.panel,
                        { position: 'fixed', zIndex: 3000, top: point.y, left: point.x, width: panelWidth, maxHeight: panelHeight } as any,
                    ]}
                    testID="session-activity-panel"
                >
                    <View
                        style={[styles.panelHeader, { cursor: 'move', touchAction: 'none', userSelect: 'none' } as any]}
                        testID="session-activity-drag-handle"
                        {...({
                            onPointerDown: startDrag,
                            onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => {
                                const current = drag.current;
                                if (current?.id !== event.pointerId) return;
                                setPosition(clamp({ x: current.left + event.clientX - current.x, y: current.top + event.clientY - current.y }));
                            },
                            onPointerUp: stopDrag,
                            onPointerCancel: stopDrag,
                            onLostPointerCapture: stopDrag,
                        } as any)}
                    >
                        <View style={[styles.line, { flex: 1, minWidth: 0 }]}>
                            <Ionicons name="chatbubbles-outline" size={17} color={theme.colors.textLink} />
                            <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>{panelTitle}</Text>
                        </View>
                        <View style={styles.line}>
                            {filterScope && (
                                <Button
                                    variant="chip"
                                    label={words.scopeGlobal}
                                    onPress={() => {
                                        setScope(undefined);
                                        refocusPanel();
                                    }}
                                    testID="session-activity-scope-global"
                                >
                                    <Text style={styles.link}>{words.scopeGlobal}</Text>
                                </Button>
                            )}
                            <Button
                                variant="icon"
                                label={t('sidebarLists.close')}
                                onPress={close}
                                testID="session-activity-close"
                            >
                                <Ionicons name="close" size={18} color={theme.colors.textSecondary} />
                            </Button>
                        </View>
                    </View>

                    <View style={styles.tabs}>
                        {activityCategories
                            .filter(key => key !== 'unknown' || counts.unknown > 0 || category === 'unknown')
                            .map(key => (
                                <Button
                                    key={key}
                                    variant="toolbar"
                                    label={`${words.labels[key]} ${counts[key]}`}
                                    selected={category === key}
                                    onPress={() => setCategory(key)}
                                    testID={`session-activity-tab-${key}`}
                                >
                                    <Text style={[styles.small, category === key && { color: theme.colors.textLink }]}>
                                        {words.labels[key]} {counts[key]}
                                    </Text>
                                </Button>
                            ))}
                    </View>

                    {!connected && <Text accessibilityLiveRegion="polite" style={styles.connection}>{words.unavailable}</Text>}

                    <ScrollView style={styles.scroll} contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled">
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
                            const canSplit = Boolean(
                                activeSplitHostRootId
                                && activeSplitHostRootId !== session.id
                                && !(session.conversationSessionIds?.includes(activeSplitHostRootId)),
                            );
                            const canSnooze = canQuickSnoozeActivityRow(row, sessions, nowMs);
                            const canDismiss = canDismissActivityRow(row, sessions, connected);

                            return (
                                <View key={session.id} style={styles.card} testID={`session-activity-row-${session.id}`}>
                                    <View style={styles.between}>
                                        <View style={[styles.line, { flex: 1, minWidth: 0 }]}>
                                            <View style={[styles.dot, { backgroundColor: toneColor }]} />
                                            <Text numberOfLines={1} style={[styles.small, { color: toneColor, flexShrink: 1 }]}>
                                                {presentation.statusLabel}
                                            </Text>
                                        </View>
                                        <Text style={styles.meta}>
                                            {formatLastSeen(row.activityTimestamp || session.updatedAt)}
                                        </Text>
                                    </View>
                                    <Text numberOfLines={2} style={styles.rowTitle}>{title}</Text>
                                    <Text numberOfLines={1} style={styles.small}>{origin(row)}</Text>
                                    <View style={styles.between}>
                                        <View style={[styles.line, { flex: 1, minWidth: 0 }]}>
                                            <Ionicons name="desktop-outline" size={13} color={theme.colors.textSecondary} />
                                            <Text numberOfLines={1} style={[styles.meta, { flexShrink: 1 }]}>
                                                {machine?.metadata?.displayName || machine?.metadata?.host || t('projectGoals.machine')}
                                                {!row.connected ? ` · ${words.disconnected}` : ''}
                                            </Text>
                                        </View>
                                        <View style={styles.actions}>
                                            {row.category === 'unread' && (
                                                <Button
                                                    variant="icon"
                                                    label={words.markRead}
                                                    tooltip={words.markRead}
                                                    onPress={() => handleMarkRead(session.id)}
                                                    testID={`session-activity-mark-read-${session.id}`}
                                                >
                                                    <Ionicons name="checkmark-done-outline" size={14} color={theme.colors.textSecondary} />
                                                </Button>
                                            )}
                                            {row.attentionReason === 'snooze_due' && (
                                                <Button
                                                    variant="icon"
                                                    label={words.clearReminder}
                                                    tooltip={words.clearReminder}
                                                    onPress={() => handleClearSnooze(session.id, true)}
                                                    testID={`session-activity-clear-snooze-${session.id}`}
                                                >
                                                    <Ionicons name="notifications-off-outline" size={14} color={theme.colors.textSecondary} />
                                                </Button>
                                            )}
                                            {canDismiss && (
                                                <Button
                                                    variant="icon"
                                                    label={words.dismiss}
                                                    tooltip={words.dismiss}
                                                    onPress={() => handleDismiss(row)}
                                                    testID={`session-activity-dismiss-${session.id}`}
                                                >
                                                    <Ionicons name="eye-off-outline" size={14} color={theme.colors.textSecondary} />
                                                </Button>
                                            )}
                                            {canSnooze && (
                                                <Button
                                                    variant="icon"
                                                    label={words.snooze1h}
                                                    tooltip={words.snooze1h}
                                                    onPress={() => handleQuickSnooze(session.id)}
                                                    testID={`session-activity-snooze-${session.id}`}
                                                >
                                                    <Ionicons name="time-outline" size={14} color={theme.colors.textSecondary} />
                                                </Button>
                                            )}
                                            {canSplit && !presentation.opensPrWatchPanel && (
                                                <Button
                                                    variant="icon"
                                                    label={words.openInSplit}
                                                    tooltip={words.openInSplit}
                                                    onPress={() => handleOpenSplit(session.id)}
                                                    testID={`session-activity-split-${session.id}`}
                                                >
                                                    <Ionicons name="browsers-outline" size={14} color={theme.colors.textSecondary} />
                                                </Button>
                                            )}
                                            <Button
                                                variant="chip"
                                                label={presentation.primaryActionLabel}
                                                onPress={() => handleOpenSession(session.id, presentation.opensPrWatchPanel)}
                                                testID={`session-activity-open-${session.id}`}
                                            >
                                                <Text style={[styles.link, row.attentionReason === 'pr_ready_to_merge' && { color: toneColor }]}>
                                                    {presentation.primaryActionLabel}
                                                </Text>
                                                <Ionicons
                                                    name="arrow-forward"
                                                    size={13}
                                                    color={row.attentionReason === 'pr_ready_to_merge' ? toneColor : theme.colors.textLink}
                                                />
                                            </Button>
                                        </View>
                                    </View>
                                </View>
                            );
                        })}

                        {scopedSnoozed.length > 0 && (
                            <View style={styles.snoozedContainer} testID="session-activity-snoozed-section">
                                <Button
                                    variant="toolbar"
                                    label={`${words.snoozedGroup} · ${scopedSnoozed.length}`}
                                    expanded={snoozedExpanded}
                                    onPress={() => setSnoozedExpanded(prev => !prev)}
                                    testID="session-activity-snoozed-toggle"
                                >
                                    <Ionicons name="time-outline" size={13} color={theme.colors.textSecondary} />
                                    <Text style={styles.small}>{words.snoozedGroup} · {scopedSnoozed.length}</Text>
                                    <Ionicons
                                        name={snoozedExpanded ? 'chevron-down' : 'chevron-forward'}
                                        size={13}
                                        color={theme.colors.textSecondary}
                                    />
                                </Button>
                                {snoozedExpanded && scopedSnoozed.map(entry => {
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
                                            <View style={styles.between}>
                                                <Text numberOfLines={1} style={[styles.meta, { flex: 1 }]}>{origin(entry)}</Text>
                                                <View style={styles.actions}>
                                                    <Button
                                                        variant="chip"
                                                        label={words.unsnooze}
                                                        onPress={() => handleClearSnooze(entry.session.id, false)}
                                                        testID={`session-activity-unsnooze-${entry.session.id}`}
                                                    >
                                                        <Text style={styles.small}>{words.unsnooze}</Text>
                                                    </Button>
                                                    <Button
                                                        variant="chip"
                                                        label={words.open}
                                                        onPress={() => handleOpenSession(entry.session.id, false)}
                                                        testID={`session-activity-snoozed-open-${entry.session.id}`}
                                                    >
                                                        <Text style={styles.link}>{words.open}</Text>
                                                    </Button>
                                                </View>
                                            </View>
                                        </View>
                                    );
                                })}
                            </View>
                        )}
                    </ScrollView>
                </View>,
                document.body,
            )}
        </Context.Provider>
    );
}

export function GlobalSessionRailEntry({ render, onBeforeOpen }: {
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
    const monitor = React.useContext(Context);
    if (!monitor) return null;
    const counts = countSessionActivity(monitor.rows);
    const words = getSessionActivityCopy();
    // Noise-free red badge: only true hard-blocking Needs You items trigger the red count;
    // passive unread items remain visible in tooltip + Unviewed tab without false alarms.
    const notificationCount = counts.attention;
    return <>{render({
        label: formatGlobalSessionsRailLabel(counts, monitor.isOpen, words),
        shortLabel: words.labels.attention,
        selected: monitor.isOpen,
        onPress: () => {
            if (monitor.isOpen) {
                monitor.close();
                return;
            }
            onBeforeOpen?.();
            monitor.open(undefined, pickDefaultCategory(counts), { skipFocusRestore: Boolean(onBeforeOpen) });
        },
        notificationCount,
        runningCount: counts.running,
    })}</>;
}

/** Narrow mobile-web header trigger; desktop Web uses the permanent left rail instead. */
export function GlobalSessionMobileHeaderEntry() {
    const monitor = React.useContext(Context);
    const { theme } = useUnistyles();
    const { width } = useWindowDimensions();
    if (!monitor || width >= 768) return null;
    const counts = countSessionActivity(monitor.rows);
    const words = getSessionActivityCopy();
    const label = `${words.mobileTitle} · ${words.labels.attention} ${counts.attention} · ${words.labels.running} ${counts.running}`;
    const hasAttention = counts.attention > 0;
    const hasUnread = counts.unread > 0;
    const badgeBg = hasAttention
        ? (theme.colors.activityBadge?.notificationBackground ?? theme.colors.status.error)
        : (theme.colors.activityBadge?.runningBackground ?? theme.colors.textLink);
    const badgeText = hasAttention
        ? (theme.colors.activityBadge?.notificationText ?? theme.colors.surface)
        : (theme.colors.activityBadge?.runningText ?? theme.colors.surface);
    const badgeCount = hasAttention ? counts.attention : counts.running;

    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            hitSlop={10}
            onPress={() => monitor.isOpen
                ? monitor.close()
                : monitor.open(undefined, pickDefaultCategory(counts))}
            style={({ pressed }) => [styles.mobileHeaderTrigger, pressed && styles.mobileHeaderTriggerPressed]}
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
                <View style={[styles.mobileHeaderDot, { backgroundColor: theme.colors.success }]} testID="compose-home-global-sessions-unread-dot" />
            ) : null}
        </Pressable>
    );
}

export function GlobalSessionEntry({ compact = false }: { compact?: boolean } = {}) {
    const monitor = React.useContext(Context);
    const { theme } = useUnistyles();
    const { width } = useWindowDimensions();
    if (!monitor || width < 1100) return null;
    const counts = countSessionActivity(monitor.rows);
    const words = getSessionActivityCopy();
    const label = `${words.title} · ${words.labels.running} ${counts.running} · ${words.labels.attention} ${counts.attention}`;
    const activityColor = counts.attention > 0 ? theme.colors.status.error : counts.running > 0 ? theme.colors.textLink : theme.colors.textSecondary;
    return (
        <Button
            variant={compact ? 'toolbar' : 'chip'}
            label={label}
            tooltip={compact ? label : undefined}
            expanded={monitor.isOpen}
            selected={monitor.isOpen}
            onPress={() => monitor.isOpen ? monitor.close() : monitor.open()}
            testID="global-session-entry"
        >
            <Ionicons name="chatbubbles-outline" size={16} color={compact ? activityColor : theme.colors.textLink} />
            {compact ? (
                (counts.attention || counts.running) > 0 && (
                    <Text style={[styles.small, { color: activityColor }]}>{counts.attention || counts.running}</Text>
                )
            ) : (
                <>
                    <Text style={styles.small}>{words.title}</Text>
                    <Text style={[styles.small, { color: theme.colors.textLink }]}>{words.labels.running} {counts.running}</Text>
                    <Text style={[styles.small, counts.attention > 0 && { color: theme.colors.status.error }]}>
                        {counts.attention ? `${words.labels.attention} ${counts.attention}` : words.noAttention}
                    </Text>
                    {counts.unknown > 0 && <Text style={styles.meta}>{words.labels.unknown} {counts.unknown}</Text>}
                </>
            )}
        </Button>
    );
}

export function ProjectSessionSummary() {
    const monitor = React.useContext(Context);
    const { width } = useWindowDimensions();
    const { theme } = useUnistyles();
    if (!monitor?.scope || width < 1100) return null;
    const scope = monitor.scope;
    const counts = countSessionActivity(monitor.rows.filter(row => matchesActivityScope(row, scope)));
    const words = getSessionActivityCopy();
    return (
        <View style={styles.summary}>
            <Text style={styles.meta}>{words.project}</Text>
            {activityCategories.filter(key => key !== 'unknown' || counts[key] > 0).map(key => (
                <Button
                    key={key}
                    variant="toolbar"
                    label={`${words.labels[key]} ${counts[key]}`}
                    onPress={() => monitor.open(scope, key)}
                    testID={`project-session-${key}`}
                >
                    <Text style={[styles.small, { color: activityCategoryColor(key, theme.colors) }]}>
                        {words.labels[key]} {counts[key]}
                    </Text>
                </Button>
            ))}
        </View>
    );
}

export function ProjectTaskSessions({ task, machineId, featurePath, onFallback, disabled, offline }: ProjectTaskSessionsProps) {
    const monitor = React.useContext(Context);
    const { theme } = useUnistyles();
    const scope: ActivityScope = {
        machineId,
        path: featurePath,
        title: task.title,
        taskId: task.id,
        directory: task.indexPath.replace(/[\\/][^\\/]+$/, ''),
    };
    const rows = monitor?.rows.filter(row => matchesActivityScope(row, scope)) ?? [];
    const counts = countSessionActivity(rows);
    const words = getSessionActivityCopy();
    const category = activityCategories.find(key => counts[key] > 0);
    return (
        <Button
            variant="toolbar"
            label={rows.length ? `${words.project} · ${task.title} · ${rows.length}` : t('projectGoals.openChat')}
            disabled={disabled || (!!offline && !rows.length)}
            onPress={() => rows.length ? monitor?.open(scope) : onFallback()}
            testID={`project-task-chat-${task.id}`}
        >
            <Ionicons
                name="chatbubble-outline"
                size={17}
                color={category ? activityCategoryColor(category, theme.colors) : theme.colors.textSecondary}
            />
            {category && (
                <Text style={[styles.meta, { color: activityCategoryColor(category, theme.colors) }]}>
                    {counts[category]} {words.labels[category]}
                </Text>
            )}
        </Button>
    );
}

const styles = StyleSheet.create(theme => ({
    panel: {
        position: 'absolute',
        borderRadius: 14,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
        overflow: 'hidden',
        boxShadow: `0 12px 40px ${theme.colors.shadow.color}`,
    },
    panelHeader: {
        paddingHorizontal: 12,
        paddingTop: 8,
        paddingBottom: 6,
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 6,
    },
    title: { ...Typography.default('semiBold'), color: theme.colors.text, fontSize: 15, flexShrink: 1 },
    tabs: {
        borderTopWidth: 1,
        borderBottomWidth: 1,
        borderColor: theme.colors.divider,
        flexDirection: 'row',
        paddingHorizontal: 10,
        gap: 2,
        flexWrap: 'wrap',
    },
    scroll: { flexShrink: 1 },
    list: { padding: 10, gap: 8 },
    card: {
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surfaceHigh,
        borderRadius: 10,
        padding: 10,
        gap: 6,
    },
    between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
    line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    actions: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 0 },
    dot: { width: 6, height: 6, borderRadius: 3, flexShrink: 0 },
    rowTitle: { ...Typography.default('semiBold'), fontSize: 13, lineHeight: 18, color: theme.colors.text },
    small: { ...Typography.default(), fontSize: 12, lineHeight: 17, color: theme.colors.textSecondary },
    meta: { ...Typography.default(), fontSize: 10, lineHeight: 15, color: theme.colors.textSecondary },
    link: { ...Typography.default(), fontSize: 11, color: theme.colors.textLink },
    empty: { padding: 35, textAlign: 'center', color: theme.colors.textSecondary, fontSize: 12 },
    connection: { paddingHorizontal: 16, paddingTop: 10, fontSize: 11, color: theme.colors.status.error },
    summary: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 2, marginLeft: 6 },
    snoozedContainer: {
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.divider,
        paddingTop: 8,
        gap: 6,
    },
    snoozedCard: {
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
        borderRadius: 8,
        padding: 8,
        gap: 4,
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
    mobileHeaderTriggerPressed: {
        backgroundColor: theme.colors.surfacePressed,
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
