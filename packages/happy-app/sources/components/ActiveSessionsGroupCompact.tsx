import React from 'react';
import { View, Pressable, Platform, useWindowDimensions } from 'react-native';
import { Text } from '@/components/StyledText';
import { Feather } from '@expo/vector-icons';
import { isSessionInProgress } from '@/utils/sessionDelegation';
import { type SessionState, getSessionStateLabel } from '@/utils/sessionUtils';
import { Typography } from '@/constants/Typography';
import { StatusDot } from './StatusDot';
import { type SessionRowData, useAllMachines, useLocalSettingMutable, useLocalSettingUpdater, useSetting } from '@/sync/storage';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { t } from '@/text';
import { useNavigateToSession } from '@/hooks/useNavigateToSession';
import { SessionActionsAnchor } from './SessionActionsPopover';
import {
    SessionRowActions,
    SessionRowDetails,
    useSessionRowDisclosure,
    useSessionRowPresentation,
} from './SessionRowChrome';
import { hapticsLight } from './haptics';
import { useRouter } from 'expo-router';
import { useSessionManagementPreferences } from '@/hooks/useSessionManagementPreferences';
import { sync } from '@/sync/sync';
import { SessionSnoozeReminder, SessionSnoozeSection, useSessionSnoozeGroups } from './SessionSnoozeSection';
import { wakeLabel } from '@/utils/sessionSnoozeTime';
import { useLocalDayRollover } from '@/hooks/useLocalDayRollover';
import { buildSessionNavigationGroups, buildSessionNavigationTimeGroups } from '@/utils/sessionNavigationGroups';
import { ProjectSectionHeader } from './ProjectSectionHeader';
import { partitionSessionsByPinnedOrder, sortSessionsForList } from '@/utils/sessionPinning';
import { isSidebarGroupExpanded, setSidebarGroupExpanded } from '@/utils/sidebarGroupExpansion';

const STATUS_CONFIG = {
    idle: { color: '#6B7280', dotColor: '#9CA3AF', isPulsing: false },
    running: { color: '#007AFF', dotColor: '#007AFF', isPulsing: true },
    permission_required: { color: '#FF9500', dotColor: '#FF9500', isPulsing: true },
    failed: { color: '#FF3B30', dotColor: '#FF3B30', isPulsing: false },
    completed: { color: '#34C759', dotColor: '#34C759', isPulsing: false },
};

function statusConfig(state: SessionState, colors: ReturnType<typeof useUnistyles>['theme']['colors']) {
    if (state === 'waiting_review' || state === 'waiting_delegation') {
        return { color: colors.accent, dotColor: colors.accent, isPulsing: true };
    }
    if (state === 'delegation_input') {
        return { color: colors.permission.bypass, dotColor: colors.permission.bypass, isPulsing: true };
    }
    return STATUS_CONFIG[state];
}

function isPrioritySession(session: SessionRowData) {
    return isSessionInProgress(session.state) || session.state === 'permission_required';
}

interface ActiveSessionsGroupProps {
    layoutMode?: 'projects' | 'time';
    desktopSections?: boolean;
    sessions: SessionRowData[];
    selectedSessionId?: string;
    selectionMode?: boolean;
    selectedIds?: Set<string>;
    onStartSelection?: (sessionId: string) => void;
    onToggleSelection?: (sessionId: string) => void;
}

// Full-width separator between machine groups: ——— 🖥 name ———
const MachineSeparator = React.memo(({ machineName, machineId }: { machineName: string; machineId: string }) => {
    const styles = stylesheet;
    const { theme } = useUnistyles();
    const router = useRouter();

    const handlePress = React.useCallback(() => {
        router.navigate(`/machine/${machineId}` as any);
    }, [router, machineId]);

    return (
        <Pressable onPress={handlePress} style={styles.machineSeparator} hitSlop={{ top: 8, bottom: 8 }}>
            <View style={styles.machineSeparatorLine} />
            <Feather name="monitor" size={12} color={theme.colors.textSecondary} style={{ marginHorizontal: 6 }} />
            <Text style={styles.machineSeparatorText} numberOfLines={1}>
                {machineName}
            </Text>
            <View style={styles.machineSeparatorLine} />
        </Pressable>
    );
});

export function useActiveSessionListItems({
    layoutMode = 'projects',
    desktopSections = false,
    sessions: allSessions,
    selectionMode,
    selectedSessionId,
}: ActiveSessionsGroupProps): CompactSessionListItem[] {
    const { sessions, later, due, expanded, toggle } = useSessionSnoozeGroups(allSessions);
    const styles = stylesheet;
    const { theme } = useUnistyles();
    const router = useRouter();
    const machines = useAllMachines();
    const sessionIds = React.useMemo(() => sessions.map(session => session.id), [sessions]);
    const sessionManagement = useSessionManagementPreferences(sessionIds, { prune: false });
    const localDayIndex = useLocalDayRollover();
    const partitionedSessions = React.useMemo(() => partitionSessionsByPinnedOrder(
        sessions,
        sessionManagement.preferences.pinnedOrder,
    ), [sessionManagement.preferences.pinnedOrder, sessions]);

    // Machines are an explicit grouping dimension; projects are the compact,
    // collapsible units users scan to find recent sessions.
    const machineGroups = React.useMemo(() => buildSessionNavigationGroups({
        machines,
        pinnedOrder: desktopSections ? sessionManagement.preferences.pinnedOrder : [],
        sessions: desktopSections ? sessions : partitionedSessions.regular,
        unknownLabel: t('status.unknown'),
    }), [desktopSections, machines, partitionedSessions.regular, sessions, sessionManagement.preferences.pinnedOrder]);
    const hasMultipleMachines = machineGroups.length > 1;
    const prioritySessions = React.useMemo(
        () => desktopSections && layoutMode === 'time'
            ? sessions.filter(isPrioritySession)
            : [],
        [desktopSections, layoutMode, sessions],
    );
    const timelineSessions = React.useMemo(
        () => desktopSections && layoutMode === 'time'
            ? sessions.filter(session => !isPrioritySession(session))
            : partitionedSessions.regular,
        [desktopSections, layoutMode, sessions, partitionedSessions.regular],
    );
    const timeGroups = React.useMemo(
        () => buildSessionNavigationTimeGroups(timelineSessions),
        [localDayIndex, timelineSessions],
    );
    const [sidebarGroupExpansion] = useLocalSettingMutable('sidebarGroupExpansion');
    const updateSidebarGroupExpansion = useLocalSettingUpdater('sidebarGroupExpansion');

    const selectedProjectKey = React.useMemo(() => {
        if (!selectedSessionId) return null;
        for (const machineGroup of machineGroups) {
            for (const project of machineGroup.projects) {
                if (project.sessions.some((session) => session.id === selectedSessionId)) {
                    return project.key;
                }
            }
        }
        return null;
    }, [machineGroups, selectedSessionId]);

    // A navigation to another session always reveals its project. Users may
    // still collapse the currently selected project afterwards; the header's
    // accent marker preserves the active context while collapsed.
    React.useEffect(() => {
        if (!selectedProjectKey) return;
        updateSidebarGroupExpansion((current) => setSidebarGroupExpanded(
            current,
            'projects',
            selectedProjectKey,
            true,
            true,
        ));
    }, [selectedProjectKey, updateSidebarGroupExpansion]);

    const toggleProject = React.useCallback((projectKey: string) => {
        updateSidebarGroupExpansion((current) => {
            const expanded = isSidebarGroupExpanded(current, 'projects', projectKey, true);
            return setSidebarGroupExpanded(current, 'projects', projectKey, !expanded, true);
        });
    }, [updateSidebarGroupExpansion]);

    const getTimeGroupLabel = React.useCallback((dayOffset: number) => {
        if (dayOffset === 0) return t('sessionHistory.today');
        if (dayOffset === 1) return t('sessionHistory.yesterday');
        return t('sessionHistory.daysAgo', { count: dayOffset });
    }, []);

    const items: CompactSessionListItem[] = [];
    if (allSessions.length === 0 && !desktopSections) return items;
    items.push({ type: 'compact-header', key: 'active-start', element: <View style={{ height: 12 }} /> });
    const appendSessions = (rows: SessionRowData[], showLocation: boolean, bottom: number, prefix = 'session') => {
        rows.forEach((session, index) => items.push({
            type: 'compact-session',
            key: `${prefix}-${session.id}`,
            session,
            showLocation,
            showBorder: !showLocation && index < rows.length - 1,
            marginBottom: index === rows.length - 1 ? bottom : 0,
        }));
    };
    const sectionExpanded = (id: string) => isSidebarGroupExpanded(sidebarGroupExpansion, 'projects', `section:${id}`, id !== 'projects');
    const addSection = (id: string, label: string) => {
        const expanded = sectionExpanded(id);
        items.push({ type: 'compact-header', key: `section-${id}`, element: (
            <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
                onPress={() => updateSidebarGroupExpansion(current => {
                    const defaultExpanded = id !== 'projects';
                    return setSidebarGroupExpanded(current, 'projects', `section:${id}`, !isSidebarGroupExpanded(current, 'projects', `section:${id}`, defaultExpanded), defaultExpanded);
                })}
                style={styles.navigationSection} testID={`sidebar-section-${id}`}>
                <Text style={styles.navigationSectionLabel}>{label}</Text>
                <Feather name={expanded ? 'chevron-down' : 'chevron-right'} size={16} color={theme.colors.textSecondary} />
            </Pressable>
        ) });
        return expanded;
    };
    if (!selectionMode) due.forEach(session => items.push({
        type: 'compact-header', key: `due-${session.id}`,
        element: <SessionSnoozeReminder session={session} selected={selectedSessionId === session.id} />,
    }));
    if (later.length) {
        items.push({ type: 'compact-header', key: 'later-header',
            element: <SessionSnoozeSection count={later.length} expanded={expanded} toggle={toggle} /> });
        if (expanded) appendSessions(later, true, 10, 'later');
    }
    if (!desktopSections && partitionedSessions.pinned.length > 0) {
        items.push({
            type: 'compact-header', key: 'pinned-header',
            element: <Text style={styles.timeGroupLabel} testID="session-pinned-group">{t('sessionSearch.sections.pinned')}</Text>,
        });
        appendSessions(partitionedSessions.pinned, true, 10);
    }
    if (layoutMode === 'projects') {
        const showProjects = !desktopSections || addSection('projects', t('sidebar.projectsTab'));
        if (showProjects) machineGroups.forEach((machineGroup) => {
            if (hasMultipleMachines) {
                items.push({
                    type: 'compact-header', key: `machine-${machineGroup.machineId}`,
                    element: <MachineSeparator machineName={machineGroup.machineName} machineId={machineGroup.machineId} />,
                });
            }
            machineGroup.projects.forEach((projectGroup) => {
                const firstSession = projectGroup.sessions[0];
                if (!firstSession) return;
                const expanded = isSidebarGroupExpanded(sidebarGroupExpansion, 'projects', projectGroup.key, true);
                const selectedSession = selectedSessionId
                    ? projectGroup.sessions.find((candidate) => candidate.id === selectedSessionId)
                    : null;
                const activitySession = selectedSession ?? projectGroup.sessions.find((candidate) => (
                    isPrioritySession(candidate) || candidate.hasUnread
                ));
                const config = activitySession && statusConfig(activitySession.state, theme.colors);
                const activity = activitySession && config ? {
                    color: activitySession.hasUnread && activitySession.state === 'idle'
                        ? theme.colors.accent : config.dotColor,
                    isPulsing: config.isPulsing,
                    label: `${getSessionStateLabel(activitySession.state)}${activitySession.isConnected ? '' : ` · ${t('status.disconnected')}`}`,
                    textColor: config.color,
                } : null;
                items.push({
                    type: 'compact-header', key: `project-${projectGroup.key}`,
                    element: <ProjectSectionHeader
                        activity={activity}
                        current={projectGroup.key === selectedProjectKey}
                        session={firstSession}
                        displayPath={projectGroup.displayPath}
                        expanded={expanded}
                        machineId={machineGroup.machineId}
                        path={projectGroup.path}
                        onCreateSession={() => router.navigate('/new')}
                        onToggle={() => toggleProject(projectGroup.key)}
                        testID={`sidebar-project-toggle-${projectGroup.key}`}
                    />,
                });
                if (expanded) appendSessions(projectGroup.sessions, false, 4, desktopSections ? 'project-session' : 'session');
            });
        });
        if (desktopSections && addSection('recent', t('sessionSearch.sections.recent'))) {
            appendSessions(sortSessionsForList(sessions, sessionManagement.preferences.pinnedOrder), true, 10, 'recent');
        }
    } else {
        if (desktopSections && prioritySessions.length > 0) {
            items.push({ type: 'compact-header', key: 'priority-header', element: <Text style={styles.timeGroupLabel} testID="session-priority-group">{t('sidebar.priorityItems')}</Text> });
            appendSessions(prioritySessions, true, 10);
        }
        timeGroups.forEach((group) => {
            items.push({
                type: 'compact-header', key: `time-${group.key}`,
                element: <Text style={styles.timeGroupLabel} testID={`session-time-group-${group.dayOffset}`}>{getTimeGroupLabel(group.dayOffset)}</Text>,
            });
            appendSessions(group.sessions, true, 10);
        });
    }
    items.push({ type: 'compact-header', key: 'active-end', element: <View style={{ height: 12 }} /> });
    return items;
}

// Headers and individual sessions are data items at the outer FlatList level,
// so expanding a large project never mounts its entire session tree at once.
export type CompactSessionListItem =
    | { type: 'compact-header'; key: string; element: React.ReactElement }
    | { type: 'compact-session'; key: string; session: SessionRowData; showLocation: boolean; showBorder: boolean; marginBottom: number };

export function CompactSessionListRow({ item, ...props }: Omit<ActiveSessionsGroupProps, 'sessions' | 'layoutMode'> & { item: CompactSessionListItem }) {
    if (item.type === 'compact-header') return item.element;
    return (
        <View style={{ marginBottom: item.marginBottom }}>
            <CompactSessionRow
                session={item.session}
                testID={item.key.startsWith('recent-') || item.key.startsWith('project-session-') ? `session-row-${item.key}` : undefined}
                selected={props.selectedSessionId === item.session.id}
                bulkSelected={props.selectedIds?.has(item.session.id) ?? false}
                selectionMode={props.selectionMode}
                showLocation={item.showLocation}
                showBorder={item.showBorder}
                onStartSelection={props.onStartSelection}
                onToggleSelection={props.onToggleSelection}
            />
        </View>
    );
}

export function ActiveSessionsGroupCompact(props: ActiveSessionsGroupProps) {
    const items = useActiveSessionListItems(props);
    return <View style={{ backgroundColor: stylesheet.container.backgroundColor }}>
        {items.map(item => <CompactSessionListRow key={item.key} item={item} {...props} />)}
    </View>;
}

// Compact Codex-style session row. Runtime status stays visible while actions
// and richer metadata remain available through hover disclosure.
export const CompactSessionRow = React.memo(({ nested = false, onOrganize, session, selected, bulkSelected, selectionMode, showBorder, showLocation = false, onStartSelection, onToggleSelection, testID }: {
    nested?: boolean;
    onOrganize?: () => void;
    session: SessionRowData;
    selected?: boolean;
    bulkSelected?: boolean;
    selectionMode?: boolean;
    showBorder?: boolean;
    showLocation?: boolean;
    onStartSelection?: (sessionId: string) => void;
    onToggleSelection?: (sessionId: string) => void;
    testID?: string;
}) => {
    const styles = stylesheet;
    const { theme } = useUnistyles();
    const navigateToSession = useNavigateToSession();
    const organization = useSetting('sidebarOrganization');
    const compactTitle = useWindowDimensions().width < 600;
    const [deleteConfirmationVisible, setDeleteConfirmationVisible] = React.useState(false);
    const [actionsAnchor, setActionsAnchor] = React.useState<SessionActionsAnchor | null>(null);
    const disclosure = useSessionRowDisclosure(session.name);
    const presentation = useSessionRowPresentation(session);
    const baseStatus = statusConfig(session.state, theme.colors);
    const status = session.hasUnread
        ? { ...baseStatus, dotColor: theme.colors.accent, isPulsing: false }
        : baseStatus;
    const sessionTags = (organization.sessions[session.id]?.tagIds ?? [])
        .map((tagId) => organization.tags.find((tag) => tag.id === tagId))
        .filter((tag) => !!tag);

    const handlePress = React.useCallback(() => {
        if (selectionMode) {
            onToggleSelection?.(session.id);
            return;
        }
        if (selected && session.snoozeUntil != null) void sync.acknowledgeSessionSnooze(session.id);
        navigateToSession(session.id);
    }, [navigateToSession, onToggleSelection, selectionMode, selected, session.id, session.snoozeUntil]);

    const handleContextMenu = React.useCallback((event: any) => {
        event.preventDefault?.();
        event.stopPropagation?.();
        setActionsAnchor({
            type: 'point',
            x: event.nativeEvent.clientX ?? event.nativeEvent.pageX ?? 0,
            y: event.nativeEvent.clientY ?? event.nativeEvent.pageY ?? 0,
        });
    }, []);

    // Native long-press: anchor the context menu at the touch point instead of
    // showing a centered alert. pageX/pageY come from the gesture responder event.
    const handleLongPress = React.useCallback((event: any) => {
        hapticsLight();
        setActionsAnchor({
            type: 'point',
            x: event.nativeEvent.pageX ?? 0,
            y: event.nativeEvent.pageY ?? 0,
        });
    }, []);

    const menuProps = Platform.OS === 'web' ? {
        onContextMenu: handleContextMenu,
    } as any : selectionMode ? {} : {
        onLongPress: handleLongPress,
    };

    const renderLeadingIndicator = () => {
        let indicator: React.ReactNode = null;

        if (selectionMode) {
            indicator = (
                <View style={[styles.selectionCheckbox, bulkSelected && styles.selectionCheckboxSelected]}>
                    {bulkSelected ? (
                        <Feather
                            name="check"
                            size={14}
                            color="#FFFFFF"
                        />
                    ) : null}
                </View>
            );
        }

        return (
            <View style={styles.leadingIndicatorSlot}>
                {indicator}
            </View>
        );
    };

    const wake = session.snoozeUntil;
    const reminder = wake === null ? t('snooze.indefinite')
        : wake !== undefined && wake > Date.now() ? wakeLabel(wake) : null;
    const itemContent = (
        <View
            style={[
                styles.sessionRow,
                nested && styles.sessionRowNested,
                showLocation && styles.sessionRowByTime,
                showBorder && styles.sessionRowWithBorder,
                disclosure.visible && styles.sessionRowHovered,
                (selected || bulkSelected || !!actionsAnchor) && styles.sessionRowSelected
            ]}
        >
            <Pressable
                accessibilityLabel={`${session.name}, ${reminder ? reminder + ', ' : ''}${getSessionStateLabel(session.state)}${session.isConnected ? '' : `, ${t('status.disconnected')}`}`}
                accessibilityRole="button"
                accessibilityState={{ selected: !!selected }}
                aria-current={selected ? 'page' : undefined}
                focusable
                onPress={handlePress}
                style={styles.sessionPressTarget}
                testID={testID ?? `session-row-${session.id}`}
                {...menuProps}
            >
                <View style={[styles.sessionContent, showLocation && styles.sessionContentByTime]}>
                    <View style={styles.sessionTitleRow}>
                        {selectionMode ? renderLeadingIndicator() : null}
                        <View
                            style={styles.sessionTitleViewport}
                            testID="session-row-title"
                            {...(Platform.OS === 'web' ? {
                                dataSet: {
                                    marqueeActive: disclosure.visible && disclosure.titleOverflowing ? 'true' : 'false',
                                },
                            } as any : {})}
                        >
                            <Text
                                style={[
                                    styles.sessionTitle,
                                    session.isConnected ? styles.sessionTitleConnected : styles.sessionTitleDisconnected
                                ]}
                                numberOfLines={compactTitle ? 2 : 1}
                                testID="session-row-title-text"
                            >
                                {session.name}
                            </Text>
                        </View>
                    </View>
                    {reminder ? (
                        <View style={styles.timeLocationRow}>
                            <Feather name="clock" color={theme.colors.textSecondary} size={13} />
                            <Text numberOfLines={1} style={styles.timeLocationText}>{reminder}</Text>
                        </View>
                    ) : showLocation ? (
                        <View
                            accessibilityLabel={`${presentation.project} · ${presentation.machine}`}
                            style={styles.timeLocationRow}
                        >
                            <Feather color={stylesheet.timeLocationText.color} name="folder" size={13} />
                            <Text numberOfLines={1} style={styles.timeLocationText}>
                                {presentation.project} · {presentation.machine}
                            </Text>
                        </View>
                    ) : null}
                    {sessionTags.length > 0 ? (
                        <View style={styles.sessionTags} testID={`session-row-tags-${session.id}`}>
                            {sessionTags.slice(0, 2).map((tag) => (
                                <View key={tag.id} style={styles.sessionTag} testID={`session-row-tag-${tag.id}`}>
                                    <Text numberOfLines={1} style={styles.sessionTagText}>#{tag.name}</Text>
                                </View>
                            ))}
                            {sessionTags.length > 2 ? <Text style={styles.sessionTagMore}>+{sessionTags.length - 2}</Text> : null}
                        </View>
                    ) : null}
                    <View style={styles.statusRow} testID="session-row-status">
                        <View style={styles.statusDotContainer}>
                            <StatusDot color={status.dotColor} isPulsing={status.isPulsing} />
                        </View>
                        <Text style={[styles.statusText, { color: baseStatus.color }]} numberOfLines={1}>
                            {presentation.status}
                        </Text>
                        {(session.sideChatCount ?? 0) > 0 ? (
                            <View style={styles.sideChatBadge} testID={`session-row-sidechat-count-${session.id}`}>
                                <Feather color={stylesheet.sideChatBadgeText.color} name="message-square" size={10} />
                                <Text style={styles.sideChatBadgeText}>+{session.sideChatCount}</Text>
                            </View>
                        ) : null}
                    </View>
                </View>
            </Pressable>
            {!selectionMode ? (
                <SessionRowActions
                    contextAnchor={actionsAnchor}
                    onDeleteConfirmationChange={setDeleteConfirmationVisible}
                    onContextAnchorChange={setActionsAnchor}
                    onOrganize={onOrganize}
                    onStartSelection={onStartSelection ? () => onStartSelection(session.id) : undefined}
                    sessionId={session.id}
                    statusLabel={presentation.status}
                    visible={disclosure.visible}
                />
            ) : null}
        </View>
    );

    return (
        <View
            ref={disclosure.wrapperRef}
            style={[styles.sessionRowWrapper, (disclosure.visible || !!actionsAnchor) && styles.sessionRowWrapperRaised]}
            {...disclosure.interactionProps as any}
        >
            {itemContent}
            <SessionRowDetails
                anchor={disclosure.detailsAnchor}
                presentation={presentation}
                visible={!selectionMode && disclosure.visible && !deleteConfirmationVisible}
            />
        </View>
    );
});

const stylesheet = StyleSheet.create((theme) => ({
    container: {
        backgroundColor: theme.colors.groupped.background,
        paddingBottom: 12,
        paddingTop: 12,
    },
    timeGroup: {
        marginBottom: 10,
        position: 'relative',
    },
    navigationSection: { flexDirection: 'row', alignItems: 'center', gap: 3, minHeight: 36, paddingHorizontal: 16 },
    navigationSectionLabel: { color: theme.colors.groupped.sectionTitle, fontSize: 13, ...Typography.default('semiBold') },
    timeGroupLabel: {
        color: theme.colors.groupped.sectionTitle,
        fontSize: 13,
        lineHeight: 18,
        marginBottom: 4,
        paddingHorizontal: 16,
        ...Typography.default('semiBold'),
    },
    // Machine separator styles
    machineSeparator: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: Platform.select({ ios: 32, default: 24 }),
        paddingTop: 8,
        paddingBottom: 0,
    },
    machineSeparatorLine: {
        flex: 1,
        height: StyleSheet.hairlineWidth,
        backgroundColor: theme.colors.divider,
    },
    machineSeparatorText: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.default('regular'),
        marginRight: 4,
    },
    projectGroupWrapper: {
        position: 'relative',
    },
    projectSessions: {
        marginBottom: 4,
        overflow: 'visible',
    },
    sessionRow: {
        borderRadius: 12,
        flexDirection: 'row',
        alignItems: 'center',
        marginHorizontal: 8,
        minHeight: 52,
        paddingLeft: 38,
        paddingRight: 8,
    },
    sessionRowNested: {
        borderLeftColor: theme.colors.divider,
        borderLeftWidth: StyleSheet.hairlineWidth,
        marginLeft: 30,
        paddingLeft: 10,
    },
    sessionRowByTime: {
        minHeight: 68,
        paddingLeft: 10,
    },
    sessionRowWithBorder: {
        borderBottomWidth: 0,
    },
    sessionRowSelected: {
        backgroundColor: theme.colors.surfaceSelected,
        shadowColor: theme.colors.shadow.color,
        shadowOffset: { width: 0, height: 3 },
        shadowOpacity: Platform.OS === 'web' ? 0.18 : theme.colors.shadow.opacity,
        shadowRadius: 8,
    },
    sessionRowHovered: {
        backgroundColor: theme.colors.surfaceSelected,
        shadowColor: theme.colors.shadow.color,
        shadowOffset: { width: 0, height: 3 },
        shadowOpacity: Platform.OS === 'web' ? 0.18 : theme.colors.shadow.opacity,
        shadowRadius: 8,
    },
    sessionContent: {
        flex: 1,
        justifyContent: 'center',
        minWidth: 0,
        paddingVertical: 5,
    },
    sessionContentByTime: {
        paddingVertical: 7,
    },
    timeLocationRow: {
        alignItems: 'center',
        flexDirection: 'row',
        gap: 4,
        minWidth: 0,
    },
    timeLocationText: {
        color: theme.colors.textSecondary,
        flexShrink: 1,
        fontSize: 12,
        lineHeight: 16,
        ...Typography.default('regular'),
    },
    sessionTags: {
        alignItems: 'center',
        flexDirection: 'row',
        gap: 4,
        minHeight: 18,
        overflow: 'hidden',
    },
    sessionTag: {
        backgroundColor: theme.colors.surfaceHigh,
        borderRadius: 8,
        maxWidth: 96,
        paddingHorizontal: 6,
        paddingVertical: 1,
    },
    sessionTagText: { color: theme.colors.textSecondary, fontSize: 10, lineHeight: 14, ...Typography.default('semiBold') },
    sessionTagMore: { color: theme.colors.textSecondary, fontSize: 10, ...Typography.default('semiBold') },
    statusRow: {
        alignItems: 'center',
        flexDirection: 'row',
        minWidth: 0,
    },
    statusDotContainer: {
        alignItems: 'center',
        height: 16,
        justifyContent: 'center',
        marginRight: 4,
    },
    statusText: {
        flexShrink: 1,
        fontSize: 12,
        lineHeight: 16,
        ...Typography.default('semiBold'),
    },
    sideChatBadge: {
        marginLeft: 6,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 3,
        paddingHorizontal: 6,
        paddingVertical: 1,
        borderRadius: 999,
        backgroundColor: theme.colors.surfaceSelected,
    },
    sideChatBadgeText: {
        fontSize: 11,
        lineHeight: 14,
        color: theme.colors.textLink,
        ...Typography.default('semiBold'),
    },
    sessionPressTarget: {
        alignItems: 'center',
        flex: 1,
        flexDirection: 'row',
        minWidth: 0,
    },
    sessionRowWrapper: {
        position: 'relative',
        zIndex: 0,
    },
    sessionRowWrapperRaised: {
        zIndex: 40,
    },
    sessionTitleRow: {
        minHeight: 20,
        flexDirection: 'row',
        alignItems: 'center',
    },
    sessionTitleViewport: {
        flex: 1,
        minWidth: 0,
        overflow: 'hidden',
    },
    sessionTitle: {
        fontSize: 14,
        lineHeight: 20,
        ...Typography.default('regular'),
    },
    sessionTitleConnected: {
        color: theme.colors.text,
    },
    sessionTitleDisconnected: {
        color: theme.colors.textSecondary,
    },
    leadingIndicatorSlot: {
        alignItems: 'center',
        justifyContent: 'center',
        width: 20,
        height: 20,
        marginRight: 8,
    },
    selectionCheckbox: {
        width: 20,
        height: 20,
        borderRadius: 6,
        borderWidth: 2,
        borderColor: theme.colors.textSecondary,
        alignItems: 'center',
        justifyContent: 'center',
    },
    selectionCheckboxSelected: {
        borderColor: theme.colors.radio.active,
        backgroundColor: theme.colors.radio.active,
    },
}));
