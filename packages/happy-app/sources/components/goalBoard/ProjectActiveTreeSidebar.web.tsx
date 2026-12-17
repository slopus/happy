import * as React from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { GoalTask, GoalTaskSession } from '@slopus/happy-wire';
import type { ProjectBoardData } from '@/sync/projectGoals';
import { projectTaskExecutionAttempted, taskCanExecute } from '@/sync/projectGoals';
import type { Session } from '@/sync/storageTypes';
import { Typography } from '@/constants/Typography';
import { formatLastSeen } from '@/utils/sessionUtils';
import { DesktopDialogFrame } from '@/components/DesktopDialogFrame';
import { GoalBoardButton as Button } from './GoalBoardButton';
import { ProjectSurfaces } from './ProjectSurfaces';
import { taskHistoryKey } from './useActiveWorkspaceBoards.web';
import {
    buildGlobalTreeSessions,
    buildTaskTreeSessions,
    computeFeatureLiveCounts,
    normalizeArchivePath,
    sessionMatchesStatusFilter,
    stripLeadingTaskCode,
    taskDirectoryPath,
    taskMatchesFilter,
    treeWorkspaceCopy,
    type ActiveWorkspaceFeature,
    type TreeSessionRow,
    type TreeSessionStatus,
    type WorkspaceStatusFilter,
} from './projectTreeWorkspaceModel.web';

type TreeSidebarProps = {
    machineId: string;
    treeScopes: ActiveWorkspaceFeature[];
    activeCount: number;
    allFeatures: ActiveWorkspaceFeature[];
    boards: Record<string, ProjectBoardData>;
    loadingFeatures: Record<string, boolean>;
    errorsByFeature: Record<string, string>;
    globalSessionsByFeature: Record<string, GoalTaskSession[]>;
    taskHistories: Record<string, GoalTaskSession[]>;
    loadingTasks: Record<string, boolean>;
    loadingGlobal: Record<string, boolean>;
    globalFailed: Record<string, boolean>;
    onRetryGlobal: (path: string) => void;
    lastGlobalByPath: Record<string, string>;
    liveSessions: Record<string, Session>;
    unreadSessions: ReadonlySet<string>;
    connected: boolean;
    deletionRevision: number;
    query: string;
    onQueryChange: (value: string) => void;
    filter: WorkspaceStatusFilter;
    onFilterChange: (value: WorkspaceStatusFilter) => void;
    selectedFeaturePath?: string;
    selectedTaskId?: string;
    selectedConversationId?: string;
    expandedFeatures: Record<string, boolean>;
    expandedTasks: Record<string, boolean>;
    expandedGlobals: Record<string, boolean>;
    onToggleFeature: (featurePath: string) => void;
    onToggleTask: (taskKey: string) => void;
    onToggleGlobal: (featurePath: string) => void;
    onSelectGlobal: (feature: ActiveWorkspaceFeature, sessionId?: string) => void;
    onSelectTask: (feature: ActiveWorkspaceFeature, task: GoalTask) => void;
    onSelectSession: (feature: ActiveWorkspaceFeature, task: GoalTask, sessionId: string) => void;
    onNewGlobalSession: (feature: ActiveWorkspaceFeature) => void;
    onOpenStewardTemplates?: (feature: ActiveWorkspaceFeature) => void;
    onNewTaskSession: (feature: ActiveWorkspaceFeature, task: GoalTask) => void;
    onExecuteTask: (feature: ActiveWorkspaceFeature, task: GoalTask) => void;
    onTogglePin: (feature: ActiveWorkspaceFeature) => void;
    onOpenLibrary: () => void;
    onCollapse: () => void;
    busy: boolean;
    offline: boolean;
    readOnly: boolean;
    surface: string;
    width?: number;
};

function resolveWarningColor(theme: ReturnType<typeof useUnistyles>['theme']) {
    return theme.colors.markdown?.alerts?.warning?.title ?? theme.colors.permission?.fullAccess ?? theme.colors.box.warning.text;
}

function StatusDot({ status, size = 7 }: { status: TreeSessionStatus | GoalTask['status']; size?: number }) {
    const { theme } = useUnistyles();
    const color =
        status === 'running'
            ? theme.colors.textLink
            : status === 'attention' || status === 'blocked'
              ? resolveWarningColor(theme)
              : status === 'failed'
                ? theme.colors.textDestructive
                : status === 'completed' || status === 'done'
                  ? theme.colors.success
                  : status === 'review' || status === 'unread'
                    ? theme.colors.textLink
                    : theme.colors.textSecondary;
    const hollow = status === 'pending' || status === 'unknown' || status === 'idle' || status === 'history';
    return (
        <View
            style={{
                width: size,
                height: size,
                borderRadius: size / 2,
                backgroundColor: hollow ? 'transparent' : color,
                borderWidth: hollow ? 1.5 : 0,
                borderColor: color,
                flexShrink: 0,
            }}
        />
    );
}

function sessionStatusText(status: TreeSessionStatus, copy: ReturnType<typeof treeWorkspaceCopy>) {
    if (status === 'running') return copy.statusRunning;
    if (status === 'attention') return copy.statusAttention;
    if (status === 'failed') return copy.statusFailed;
    if (status === 'unread') return copy.statusUnread;
    if (status === 'completed') return copy.statusCompleted;
    if (status === 'idle') return copy.statusIdle;
    return copy.statusHistory;
}

function InteractivePressable({
    style,
    selected,
    hoverBg,
    pressedBg,
    selectedBg,
    focusColor,
    disabled,
    children,
    ...rest
}: Omit<React.ComponentProps<typeof Pressable>, 'style' | 'children'> & {
    style?: any;
    selected?: boolean;
    hoverBg: string;
    pressedBg: string;
    selectedBg?: string;
    focusColor: string;
    children: React.ReactNode;
}) {
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    return (
        <Pressable
            {...rest}
            disabled={disabled}
            onHoverIn={() => setHovered(true)}
            onHoverOut={() => setHovered(false)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            style={({ pressed }) => [
                style,
                selected && selectedBg ? { backgroundColor: selectedBg } : undefined,
                !disabled && !selected && hovered ? { backgroundColor: hoverBg } : undefined,
                !disabled && pressed ? { backgroundColor: selected && selectedBg ? selectedBg : pressedBg, opacity: selected ? 0.88 : 1 } : undefined,
                focused ? { borderColor: focusColor, borderWidth: 1 } : undefined,
                disabled ? styles.disabled : undefined,
            ]}
        >
            {children}
        </Pressable>
    );
}

function CompactActionIcon({
    icon,
    label,
    expanded,
    onPress,
    disabled,
    color,
    testID,
}: {
    icon: React.ComponentProps<typeof Ionicons>['name'];
    label: string;
    expanded?: boolean;
    onPress: () => void;
    disabled?: boolean;
    color: string;
    testID?: string;
}) {
    const { theme } = useUnistyles();
    const surfaces = React.useContext(ProjectSurfaces);
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    return (
        <Pressable
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={expanded !== undefined ? { expanded } : undefined}
            disabled={disabled}
            onHoverIn={() => setHovered(true)}
            onHoverOut={() => setHovered(false)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onPress={(event: any) => {
                event?.stopPropagation?.();
                onPress();
            }}
            style={({ pressed }) => [
                styles.compactIconBtn,
                !disabled && (pressed || hovered) && {
                    backgroundColor: surfaces ? surfaces.pressed : theme.colors.surfacePressed,
                },
                focused && { borderWidth: 1, borderColor: theme.colors.textLink },
                disabled && styles.disabled,
            ]}
        >
            <Ionicons name={icon} size={14} color={color} />
        </Pressable>
    );
}

export const ProjectActiveTreeSidebar = React.memo(function ProjectActiveTreeSidebar(props: TreeSidebarProps) {
    const { theme } = useUnistyles();
    const surfaces = React.useContext(ProjectSurfaces);
    const copy = treeWorkspaceCopy();
    const [searchFocused, setSearchFocused] = React.useState(false);

    const hoverBg = surfaces ? surfaces.surface : theme.colors.surfaceHigh;
    const pressedBg = surfaces ? surfaces.pressed : theme.colors.surfacePressed;
    const selectedBg = surfaces ? surfaces.selected : theme.colors.surfaceSelected;
    const warningColor = resolveWarningColor(theme);

    const statusTextColor = (status: TreeSessionStatus) => {
        if (status === 'running') return theme.colors.textLink;
        if (status === 'attention') return warningColor;
        if (status === 'failed') return theme.colors.textDestructive;
        if (status === 'completed') return theme.colors.success;
        return theme.colors.textSecondary;
    };

    const q = props.query.trim().toLowerCase();
    let visibleFeatureCount = 0;

    const treeNodes = props.treeScopes.map(feature => {
        const globalLabel = feature.isDirect ? copy.projectChat : copy.featureChat;
        const board = feature.projectChatOnly ? undefined : props.boards[feature.featurePath];
        const tasks = board?.snapshot.tasks ?? [];
        const globalRows = buildGlobalTreeSessions(
            props.globalSessionsByFeature[feature.featurePath] ?? [],
            props.liveSessions,
            props.unreadSessions,
            props.connected,
            props.machineId,
            feature.featurePath,
        );
        const taskSessionsMap: Record<string, TreeSessionRow[]> = {};
        for (const task of tasks) {
            const historyKey = taskHistoryKey(feature.featurePath, task.id);
            taskSessionsMap[task.id] = buildTaskTreeSessions(
                board?.sessions[task.id] ?? [],
                props.taskHistories[historyKey] ?? [],
                props.liveSessions,
                props.unreadSessions,
                props.connected,
                {
                    machineId: props.machineId,
                    featurePath: feature.featurePath,
                    taskId: task.id,
                    directory: taskDirectoryPath(task),
                },
            );
        }

        const counts = computeFeatureLiveCounts(globalRows, taskSessionsMap);
        const featureMatchedQuery = !q || `${feature.projectTitle} ${feature.title}`.toLowerCase().includes(q);
        const filteredGlobalRows = globalRows.filter(s => (featureMatchedQuery || s.displayTitle.toLowerCase().includes(q)) && sessionMatchesStatusFilter(s.status, props.filter));
        const filteredTasks = tasks.filter(task => taskMatchesFilter(task, taskSessionsMap[task.id] ?? [], props.query, props.filter, featureMatchedQuery));

        const hasLoadedBoard = !!board || !!feature.projectChatOnly;
        const isLoading = !!props.loadingFeatures[feature.featurePath];
        if (q && hasLoadedBoard && !featureMatchedQuery && filteredGlobalRows.length === 0 && filteredTasks.length === 0) {
            return null;
        }
        if (props.filter !== 'all' && hasLoadedBoard && filteredGlobalRows.length === 0 && filteredTasks.length === 0) {
            return null;
        }

        visibleFeatureCount++;
        const isCurrentFeature = !!props.selectedFeaturePath && normalizeArchivePath(props.selectedFeaturePath) === normalizeArchivePath(feature.featurePath);
        const isOpen = feature.projectChatOnly || !!props.expandedFeatures[feature.featurePath] || q.length > 0 || props.filter !== 'all';
        const globalOpen = !!props.expandedGlobals[feature.featurePath] || ((!!q || props.filter !== 'all') && filteredGlobalRows.length > 0);
        const globalLoading = props.loadingGlobal[feature.featurePath];
        const preferredId = isCurrentFeature && !props.selectedTaskId && props.selectedConversationId
            ? props.selectedConversationId : props.lastGlobalByPath[feature.featurePath];
        const currentGlobal = filteredGlobalRows.find(row => row.sessionId === preferredId);
        const featureError = props.errorsByFeature[feature.featurePath];
        const showParentSubtitle = !feature.isDirect && feature.projectTitle !== feature.title;

        return (
            <View key={feature.featurePath} style={styles.featureBlock} testID={`tree-feature-${feature.featurePath}`}>
                {!feature.projectChatOnly && (
                    <View
                        style={[
                            styles.featureRow,
                            isCurrentFeature && { backgroundColor: hoverBg },
                        ]}
                    >
                        <InteractivePressable
                            accessibilityRole="button"
                            accessibilityLabel={`${isOpen ? copy.collapseLabel : copy.expandLabel} ${feature.title}`}
                            accessibilityState={{ expanded: isOpen }}
                            onPress={() => props.onToggleFeature(feature.featurePath)}
                            hoverBg={hoverBg}
                            pressedBg={pressedBg}
                            focusColor={theme.colors.textLink}
                            style={styles.featureMainBtn}
                        >
                            <Ionicons
                                name={isOpen ? 'chevron-down' : 'chevron-forward'}
                                size={13}
                                color={theme.colors.textSecondary}
                            />
                            <Ionicons name="folder-outline" size={14} color={theme.colors.textLink} />
                            <View style={styles.featureTitleWrap}>
                                <Text numberOfLines={1} style={styles.featureTitle}>{feature.title}</Text>
                                {showParentSubtitle && <Text numberOfLines={1} style={styles.featureSubtitle}>{feature.projectTitle}</Text>}
                            </View>
                        </InteractivePressable>
                        <View style={styles.badgeRow}>
                            {feature.ephemeral && (
                                <CompactActionIcon
                                    icon="star-outline"
                                    label={copy.pinToWorkspace}
                                    color={theme.colors.textSecondary}
                                    onPress={() => props.onTogglePin(feature)}
                                    testID={`tree-pin-${feature.featurePath}`}
                                />
                            )}
                            {counts.running > 0 && (
                                <View style={[styles.countPill, { backgroundColor: theme.colors.activityBadge.runningBackground }]}>
                                    <Text style={[styles.countPillText, { color: theme.colors.activityBadge.runningText }]}>{counts.running}</Text>
                                </View>
                            )}
                            {counts.attention > 0 && (
                                <View style={[styles.countPill, { backgroundColor: theme.colors.activityBadge.notificationBackground }]}>
                                    <Text style={[styles.countPillText, { color: theme.colors.activityBadge.notificationText }]}>{counts.attention}</Text>
                                </View>
                            )}
                            {counts.running === 0 && counts.attention === 0 && hasLoadedBoard && (
                                <Text style={styles.mutedCount}>{tasks.length}</Text>
                            )}
                        </View>
                    </View>
                )}

                {isOpen && (
                    <View style={!feature.projectChatOnly && styles.childrenIndent}>
                        {(props.filter === 'all' || filteredGlobalRows.length > 0) && (
                            <View style={styles.taskBlock}>
                                <View
                                    style={[
                                        styles.taskRow,
                                        isCurrentFeature && !props.selectedTaskId && {
                                            backgroundColor: selectedBg,
                                        },
                                    ]}
                                >
                                    <CompactActionIcon
                                        icon={globalOpen ? 'chevron-down' : 'chevron-forward'}
                                        label={`${globalOpen ? copy.collapseLabel : copy.expandLabel} ${globalLabel}`}
                                        expanded={globalOpen}
                                        color={theme.colors.textSecondary}
                                        onPress={() => props.onToggleGlobal(feature.featurePath)}
                                    />
                                    <InteractivePressable
                                        accessibilityRole="button"
                                        accessibilityLabel={`${feature.title} · ${globalLabel}`}
                                        accessibilityState={{ selected: isCurrentFeature && !props.selectedTaskId }}
                                        onPress={() => props.onSelectGlobal(feature, currentGlobal?.sessionId ?? filteredGlobalRows[0]?.sessionId)}
                                        hoverBg={hoverBg}
                                        pressedBg={pressedBg}
                                        focusColor={theme.colors.textLink}
                                        style={styles.taskMainBtn}
                                        testID={`tree-global-${feature.featurePath}`}
                                    >
                                        <Ionicons name="planet-outline" size={13} color={theme.colors.textSecondary} />
                                        {feature.projectChatOnly ? (
                                            <View style={styles.featureTitleWrap}>
                                                <Text numberOfLines={1} style={styles.featureTitle}>{feature.projectTitle}</Text>
                                                <Text numberOfLines={1} style={styles.featureSubtitle}>{globalLabel}</Text>
                                            </View>
                                        ) : <Text numberOfLines={1} style={styles.taskTitle}>{globalLabel}</Text>}
                                        {(globalRows.length > 0 || props.globalSessionsByFeature[feature.featurePath]) && (
                                            <Text style={styles.mutedCount}>{globalRows.length}</Text>
                                        )}
                                    </InteractivePressable>
                                    <View style={styles.taskActions}>
                                        {props.onOpenStewardTemplates && !props.readOnly && (
                                            <CompactActionIcon
                                                icon="sparkles-outline"
                                                label={`${copy.stewardTemplates} · ${feature.title}`}
                                                color={theme.colors.textLink}
                                                disabled={props.busy || props.offline}
                                                onPress={() => props.onOpenStewardTemplates?.(feature)}
                                                testID={`tree-global-steward-${feature.featurePath}`}
                                            />
                                        )}
                                        <CompactActionIcon
                                            icon="add"
                                            label={`${copy.newSession} · ${globalLabel}`}
                                            color={theme.colors.textSecondary}
                                            disabled={props.busy || props.offline || props.readOnly}
                                            onPress={() => props.onNewGlobalSession(feature)}
                                            testID={`tree-global-new-${feature.featurePath}`}
                                        />
                                    </View>
                                </View>
                                {globalOpen && (
                                    <View style={styles.sessionsIndent}>
                                        {filteredGlobalRows.length > 0 ? filteredGlobalRows.map(sess => {
                                            const selected = isCurrentFeature && !props.selectedTaskId && props.selectedConversationId === sess.sessionId;
                                            return (
                                                <InteractivePressable
                                                    key={sess.sessionId}
                                                    accessibilityRole="button"
                                                    accessibilityLabel={sess.displayTitle}
                                                    accessibilityState={{ selected }}
                                                    selected={selected}
                                                    hoverBg={hoverBg}
                                                    pressedBg={pressedBg}
                                                    selectedBg={selectedBg}
                                                    focusColor={theme.colors.textLink}
                                                    onPress={() => props.onSelectGlobal(feature, sess.sessionId)}
                                                    testID={`tree-session-${sess.sessionId}`}
                                                    style={styles.sessionRow}
                                                >
                                                    <Text numberOfLines={1} style={[styles.sessionTitle, selected && styles.sessionTitleSelected]}>
                                                        {sess.displayTitle}
                                                    </Text>
                                                    <View style={styles.sessionMetaRow}>
                                                        <View style={styles.statusInline}>
                                                            <StatusDot status={sess.status} size={6} />
                                                            <Text style={[styles.sessionStatusText, { color: statusTextColor(sess.status) }]}>
                                                                {sessionStatusText(sess.status, copy)}
                                                            </Text>
                                                        </View>
                                                        <Text style={styles.sessionTime}>{formatLastSeen(sess.updatedAt, true)}</Text>
                                                    </View>
                                                </InteractivePressable>
                                            );
                                        }) : globalLoading ? (
                                            <View style={styles.loadingRow}>
                                                <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                                                <Text style={styles.mutedHint}>{copy.loadingHistory}</Text>
                                            </View>
                                        ) : props.globalFailed[feature.featurePath] && !props.offline ? (
                                            <Pressable accessibilityRole="button" accessibilityLabel={copy.historyUnavailable}
                                                onPress={() => props.onRetryGlobal(feature.featurePath)} style={styles.emptySessionHint}>
                                                <Text style={styles.inlineLink}>{copy.historyUnavailable}</Text>
                                            </Pressable>
                                        ) : (
                                            <View style={styles.emptySessionHint}>
                                                <Text style={styles.mutedHint}>{copy.noSessions}</Text>
                                                {!props.offline && !props.readOnly && (
                                                    <Pressable
                                                        accessibilityRole="button"
                                                        accessibilityLabel={`${copy.newSession} · ${globalLabel}`}
                                                        disabled={props.busy}
                                                        onPress={() => props.onNewGlobalSession(feature)}
                                                    >
                                                        <Text style={[styles.inlineLink, props.busy && styles.disabled]}>+ {copy.newShort}</Text>
                                                    </Pressable>
                                                )}
                                            </View>
                                        )}
                                    </View>
                                )}
                            </View>
                        )}

                        {isLoading && !hasLoadedBoard && (
                            <View style={styles.loadingRow}>
                                <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                                <Text style={styles.mutedHint}>{copy.loadingTasks}</Text>
                            </View>
                        )}

                        {featureError && !hasLoadedBoard && (
                            <Text numberOfLines={2} style={styles.errorText}>{featureError}</Text>
                        )}

                        {filteredTasks.map((task, idx) => {
                            const taskKey = taskHistoryKey(feature.featurePath, task.id);
                            const allTaskSessions = taskSessionsMap[task.id] ?? [];
                            const taskSessions = allTaskSessions.filter(s => sessionMatchesStatusFilter(s.status, props.filter));
                            const isTaskSelected = isCurrentFeature && props.selectedTaskId === task.id;
                            const taskOpen = !!props.expandedTasks[taskKey] || q.length > 0 || props.filter !== 'all';
                            const isTaskLoading = !!props.loadingTasks[taskKey];
                            const compactCode = (task.code || String(idx + 1).padStart(2, '0')).replace(/^TASK\s*/i, '');
                            const cleanTitle = stripLeadingTaskCode(task.title, compactCode);
                            const canRun = !props.readOnly && !props.offline && taskCanExecute(task)
                                && !projectTaskExecutionAttempted(props.machineId, task)
                                && !allTaskSessions.some(s => s.executed);

                            return (
                                <View key={task.id} style={styles.taskBlock} testID={`tree-task-${task.id}`}>
                                    <View
                                        style={[
                                            styles.taskRow,
                                            isTaskSelected && { backgroundColor: selectedBg },
                                        ]}
                                    >
                                        <CompactActionIcon
                                            icon={taskOpen ? 'chevron-down' : 'chevron-forward'}
                                            label={`${taskOpen ? copy.collapseLabel : copy.expandLabel} ${cleanTitle}`}
                                            expanded={taskOpen}
                                            color={theme.colors.textSecondary}
                                            onPress={() => props.onToggleTask(taskKey)}
                                            testID={`tree-task-toggle-${task.id}`}
                                        />
                                        <InteractivePressable
                                            accessibilityRole="button"
                                            accessibilityLabel={`${task.code || compactCode} · ${cleanTitle}`}
                                            accessibilityState={{ selected: isTaskSelected }}
                                            hoverBg={hoverBg}
                                            pressedBg={pressedBg}
                                            focusColor={theme.colors.textLink}
                                            onPress={() => props.onSelectTask(feature, task)}
                                            style={styles.taskMainBtn}
                                            testID={`tree-task-select-${task.id}`}
                                        >
                                            <StatusDot status={task.status} size={7} />
                                            <Text style={styles.taskCode}>{compactCode}</Text>
                                            <Text numberOfLines={1} style={[styles.taskTitle, isTaskSelected && styles.taskTitleSelected]}>
                                                {cleanTitle}
                                            </Text>
                                        </InteractivePressable>
                                        <View style={styles.taskActions}>
                                            {canRun && (
                                                <CompactActionIcon
                                                    icon="play"
                                                    label={`${copy.execute} · ${cleanTitle}`}
                                                    color={theme.colors.textLink}
                                                    disabled={props.busy}
                                                    onPress={() => props.onExecuteTask(feature, task)}
                                                    testID={`tree-task-run-${task.id}`}
                                                />
                                            )}
                                            <CompactActionIcon
                                                icon="add"
                                                label={`${copy.newSession} · ${cleanTitle}`}
                                                color={theme.colors.textSecondary}
                                                disabled={props.busy || props.offline || props.readOnly}
                                                onPress={() => props.onNewTaskSession(feature, task)}
                                                testID={`tree-task-new-${task.id}`}
                                            />
                                        </View>
                                    </View>

                                    {taskOpen && (
                                        <View style={styles.sessionsIndent}>
                                            {taskSessions.length > 0 ? taskSessions.map(sess => {
                                                const isSessSelected = isTaskSelected && props.selectedConversationId === sess.sessionId;
                                                return (
                                                    <InteractivePressable
                                                        key={sess.sessionId}
                                                        accessibilityRole="button"
                                                        accessibilityLabel={sess.displayTitle}
                                                        accessibilityState={{ selected: isSessSelected }}
                                                        selected={isSessSelected}
                                                        hoverBg={hoverBg}
                                                        pressedBg={pressedBg}
                                                        selectedBg={selectedBg}
                                                        focusColor={theme.colors.textLink}
                                                        onPress={() => props.onSelectSession(feature, task, sess.sessionId)}
                                                        testID={`tree-session-${sess.sessionId}`}
                                                        style={styles.sessionRow}
                                                    >
                                                        <Text numberOfLines={1} style={[styles.sessionTitle, isSessSelected && styles.sessionTitleSelected]}>
                                                            {sess.displayTitle}
                                                        </Text>
                                                        <View style={styles.sessionMetaRow}>
                                                            <View style={styles.statusInline}>
                                                                <StatusDot status={sess.status} size={6} />
                                                                <Text style={[styles.sessionStatusText, { color: statusTextColor(sess.status) }]}>
                                                                    {sessionStatusText(sess.status, copy)}
                                                                </Text>
                                                            </View>
                                                            <Text style={styles.sessionTime}>{formatLastSeen(sess.updatedAt, true)}</Text>
                                                        </View>
                                                    </InteractivePressable>
                                                );
                                            }) : isTaskLoading ? (
                                                <View style={styles.loadingRow}>
                                                    <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                                                    <Text style={styles.mutedHint}>{copy.loadingHistory}</Text>
                                                </View>
                                            ) : (
                                                <View style={styles.emptySessionHint}>
                                                    <Text style={styles.mutedHint}>{copy.noSessions}</Text>
                                                    <View style={styles.inlineActions}>
                                                        {canRun && (
                                                            <Pressable
                                                                accessibilityRole="button"
                                                                accessibilityLabel={`${copy.execute} · ${cleanTitle}`}
                                                                onPress={() => props.onExecuteTask(feature, task)}
                                                                disabled={props.busy}
                                                            >
                                                                <Text style={[styles.inlineLink, props.busy && styles.disabled]}>{copy.runShort}</Text>
                                                            </Pressable>
                                                        )}
                                                        {!props.offline && !props.readOnly && (
                                                            <Pressable
                                                                accessibilityRole="button"
                                                                accessibilityLabel={`${copy.newSession} · ${cleanTitle}`}
                                                                onPress={() => props.onNewTaskSession(feature, task)}
                                                                disabled={props.busy}
                                                            >
                                                                <Text style={[styles.inlineLink, props.busy && styles.disabled]}>+ {copy.newShort}</Text>
                                                            </Pressable>
                                                        )}
                                                    </View>
                                                </View>
                                            )}
                                        </View>
                                    )}
                                </View>
                            );
                        })}
                    </View>
                )}
            </View>
        );
    });

    return (
        <View
            testID="project-active-tree-sidebar"
            style={[
                styles.sidebar,
                { width: props.width ?? 282, backgroundColor: props.surface },
            ]}
        >
            <View style={styles.topArea}>
                <View style={styles.headerRow}>
                    <View style={styles.brandRow}>
                        <Text style={styles.brandTitle}>{copy.activeWorkspace}</Text>
                        <View style={[styles.brandBadge, { backgroundColor: selectedBg }]}>
                            <Text style={styles.brandBadgeText}>{props.activeCount}</Text>
                        </View>
                    </View>
                    <View style={styles.headerControls}>
                        <Button
                            variant="toolbar"
                            label={copy.allLibrary}
                            onPress={props.onOpenLibrary}
                            testID="tree-open-library-top"
                        >
                            <Ionicons name="library-outline" size={14} color={theme.colors.textSecondary} />
                            <Text style={styles.headerBtnText}>{copy.manage}</Text>
                        </Button>
                        <CompactActionIcon
                            icon="chevron-back-outline"
                            label={copy.collapseLeftTree}
                            color={theme.colors.textSecondary}
                            onPress={props.onCollapse}
                            testID="tree-collapse-sidebar"
                        />
                    </View>
                </View>

                <View style={[styles.searchWrap, searchFocused && { borderColor: theme.colors.textLink }]}>
                    <Ionicons name="search-outline" size={14} color={theme.colors.textSecondary} />
                    <TextInput
                        value={props.query}
                        onChangeText={props.onQueryChange}
                        onFocus={() => setSearchFocused(true)}
                        onBlur={() => setSearchFocused(false)}
                        placeholder={copy.searchPlaceholder}
                        placeholderTextColor={theme.colors.input.placeholder}
                        accessibilityLabel={copy.searchPlaceholder}
                        style={styles.searchInput}
                        testID="tree-search-input"
                    />
                    {!!props.query && (
                        <CompactActionIcon
                            icon="close"
                            label={copy.clearSearch}
                            color={theme.colors.textSecondary}
                            onPress={() => props.onQueryChange('')}
                        />
                    )}
                </View>

                <View style={styles.filterRow}>
                    {([
                        ['all', copy.all, null],
                        ['running', copy.running, 'running'],
                        ['attention', copy.attention, 'attention'],
                    ] as const).map(([key, label, dot]) => (
                        <InteractivePressable
                            key={key}
                            accessibilityRole="button"
                            accessibilityLabel={label}
                            accessibilityState={{ selected: props.filter === key }}
                            selected={props.filter === key}
                            hoverBg={hoverBg}
                            pressedBg={pressedBg}
                            selectedBg={selectedBg}
                            focusColor={theme.colors.textLink}
                            onPress={() => props.onFilterChange(key)}
                            testID={`tree-filter-${key}`}
                            style={[
                                styles.filterChip,
                                props.filter === key && { borderColor: theme.colors.textLink },
                            ]}
                        >
                            {dot && <StatusDot status={dot} size={6} />}
                            <Text style={[styles.filterText, props.filter === key && styles.filterTextSelected]}>{label}</Text>
                        </InteractivePressable>
                    ))}
                </View>
            </View>

            <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
                {props.treeScopes.length === 0 ? (
                    <View style={styles.emptyBox}>
                        <Text style={styles.mutedHint}>{copy.emptyActive}</Text>
                    </View>
                ) : visibleFeatureCount === 0 ? (
                    <View style={styles.emptyBox}>
                        <Text style={styles.mutedHint}>{copy.emptyFilter}</Text>
                    </View>
                ) : treeNodes}
            </ScrollView>

            <View style={styles.footer}>
                <Button
                    variant="row"
                    label={copy.allLibrary}
                    onPress={props.onOpenLibrary}
                    testID="tree-open-library-footer"
                >
                    <View style={styles.footerInner}>
                        <View style={styles.brandRow}>
                            <Ionicons name="library-outline" size={15} color={theme.colors.textLink} />
                            <Text style={styles.footerText}>{copy.allLibrary}</Text>
                        </View>
                        <View style={[styles.brandBadge, { backgroundColor: selectedBg }]}>
                            <Text style={styles.brandBadgeText}>{props.allFeatures.length}</Text>
                        </View>
                    </View>
                </Button>
            </View>
        </View>
    );
});

export function ProjectWorkspaceLibraryModal({
    visible,
    onClose,
    features,
    onTogglePin,
    onSelectFeature,
    onCreateProject,
    createDisabled,
}: {
    visible: boolean;
    onClose: () => void;
    features: ActiveWorkspaceFeature[];
    onTogglePin: (feature: ActiveWorkspaceFeature) => void;
    onSelectFeature: (feature: ActiveWorkspaceFeature) => void;
    onCreateProject: () => void;
    createDisabled: boolean;
}) {
    const { theme } = useUnistyles();
    const copy = treeWorkspaceCopy();
    const [query, setQuery] = React.useState('');
    const [tab, setTab] = React.useState<'all' | 'pinned' | 'archived'>('all');
    const [searchFocused, setSearchFocused] = React.useState(false);

    React.useEffect(() => {
        if (!visible) {
            setQuery('');
            setTab('all');
            setSearchFocused(false);
        }
    }, [visible]);

    const q = query.trim().toLowerCase();
    const visibleItems = features.filter(item => {
        if (tab === 'pinned' && (!item.pinned || item.archived)) return false;
        if (tab === 'archived' && !item.archived) return false;
        if (tab === 'all' && item.archived) return false;
        return !q || `${item.projectTitle} ${item.title} ${item.summary ?? ''} ${item.featurePath}`.toLowerCase().includes(q);
    });

    return (
        <DesktopDialogFrame
            visible={visible}
            onClose={onClose}
            title={copy.libraryTitle}
            maxWidth={660}
            testID="project-workspace-library-modal"
            headerActions={
                <Button
                    variant="toolbar"
                    label={copy.createProject}
                    disabled={createDisabled}
                    onPress={() => {
                        onClose();
                        onCreateProject();
                    }}
                    testID="library-modal-create-project"
                >
                    <Ionicons name="sparkles-outline" size={15} color={theme.colors.textLink} />
                    <Text style={styles.inlineLink}>{copy.createProject}</Text>
                </Button>
            }
        >
            <View style={styles.modalContent}>
                <Text style={styles.mutedHint}>{copy.librarySubtitle}</Text>
                <View style={[styles.searchWrap, searchFocused && { borderColor: theme.colors.textLink }]}>
                    <Ionicons name="search-outline" size={14} color={theme.colors.textSecondary} />
                    <TextInput
                        value={query}
                        onChangeText={setQuery}
                        onFocus={() => setSearchFocused(true)}
                        onBlur={() => setSearchFocused(false)}
                        placeholder={copy.librarySearch}
                        placeholderTextColor={theme.colors.input.placeholder}
                        accessibilityLabel={copy.librarySearch}
                        style={styles.searchInput}
                        testID="library-modal-search"
                    />
                    {!!query && (
                        <CompactActionIcon
                            icon="close"
                            label={copy.clearSearch}
                            color={theme.colors.textSecondary}
                            onPress={() => setQuery('')}
                        />
                    )}
                </View>

                <View style={styles.filterRow}>
                    {([
                        ['all', copy.libraryAll],
                        ['pinned', copy.libraryPinned],
                        ['archived', copy.libraryArchived],
                    ] as const).map(([key, label]) => (
                        <InteractivePressable
                            key={key}
                            accessibilityRole="button"
                            accessibilityLabel={label}
                            accessibilityState={{ selected: tab === key }}
                            selected={tab === key}
                            hoverBg={theme.colors.surfaceHigh}
                            pressedBg={theme.colors.surfacePressed}
                            selectedBg={theme.colors.surfaceSelected}
                            focusColor={theme.colors.textLink}
                            onPress={() => setTab(key)}
                            style={[
                                styles.filterChip,
                                tab === key && { borderColor: theme.colors.textLink },
                            ]}
                        >
                            <Text style={[styles.filterText, tab === key && styles.filterTextSelected]}>{label}</Text>
                        </InteractivePressable>
                    ))}
                </View>

                <ScrollView style={styles.modalList} contentContainerStyle={styles.modalListContent}>
                    {visibleItems.length === 0 ? (
                        <View style={styles.emptyBox}>
                            <Text style={styles.mutedHint}>{copy.emptyFilter}</Text>
                        </View>
                    ) : visibleItems.map(item => (
                        <View key={item.featurePath} style={styles.libraryItemRow} testID={`library-modal-item-${item.featurePath}`}>
                            <InteractivePressable
                                accessibilityRole="button"
                                accessibilityLabel={item.title}
                                hoverBg={theme.colors.surfaceSelected}
                                pressedBg={theme.colors.surfacePressed}
                                focusColor={theme.colors.textLink}
                                onPress={() => {
                                    onSelectFeature(item);
                                    onClose();
                                }}
                                style={styles.libraryItemMain}
                            >
                                <Text numberOfLines={1} style={styles.libraryItemTitle}>{item.title}</Text>
                                <Text numberOfLines={1} style={styles.libraryItemSub}>
                                    {!item.isDirect && item.projectTitle !== item.title ? `${item.projectTitle} · ` : ''}
                                    {item.summary || item.featurePath}
                                </Text>
                            </InteractivePressable>
                            {!item.archived && (
                                <Button
                                    variant={item.pinned ? 'primary' : 'toolbar'}
                                    selected={item.pinned}
                                    label={item.pinned ? copy.unpinFromWorkspace : copy.pinToWorkspace}
                                    onPress={() => onTogglePin(item)}
                                    testID={`library-modal-pin-${item.featurePath}`}
                                >
                                    <Ionicons
                                        name={item.pinned ? 'checkmark' : 'add'}
                                        size={14}
                                        color={item.pinned ? theme.colors.textLink : theme.colors.textSecondary}
                                    />
                                    <Text style={[styles.headerBtnText, item.pinned && { color: theme.colors.textLink }]}>
                                        {item.pinned ? copy.pinnedInWorkspace : copy.pinToWorkspace}
                                    </Text>
                                </Button>
                            )}
                        </View>
                    ))}
                </ScrollView>
            </View>
        </DesktopDialogFrame>
    );
}

const styles = StyleSheet.create(theme => ({
    sidebar: {
        flex: 1,
        minHeight: 0,
        flexShrink: 0,
        borderRadius: 13,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        overflow: 'hidden',
    },
    topArea: {
        padding: 10,
        gap: 8,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
    },
    headerRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 6,
    },
    brandRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        minWidth: 0,
    },
    brandTitle: {
        fontSize: 14,
        lineHeight: 20,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    brandBadge: {
        paddingHorizontal: 7,
        paddingVertical: 1,
        borderRadius: 999,
    },
    brandBadgeText: {
        fontSize: 11,
        color: theme.colors.textLink,
        ...Typography.default('semiBold'),
    },
    headerControls: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    headerBtnText: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    searchWrap: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 8,
        paddingVertical: 5,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.input.background,
    },
    searchInput: {
        flex: 1,
        minWidth: 0,
        fontSize: 12,
        color: theme.colors.input.text,
        paddingVertical: 2,
        ...({ outlineStyle: 'none' } as any),
        ...Typography.default(),
    },
    filterRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
    },
    filterChip: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 5,
        paddingVertical: 5,
        paddingHorizontal: 6,
        borderRadius: 7,
        borderWidth: 1,
        borderColor: theme.colors.divider,
    },
    filterText: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    filterTextSelected: {
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    scroll: {
        flex: 1,
        minHeight: 0,
    },
    scrollContent: {
        padding: 6,
        gap: 4,
        paddingBottom: 14,
    },
    featureBlock: {
        gap: 2,
    },
    featureRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 5,
        paddingVertical: 4,
        borderRadius: 8,
    },
    featureMainBtn: {
        flex: 1,
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 2,
        paddingVertical: 2,
        borderRadius: 6,
    },
    featureTitleWrap: {
        flex: 1,
        minWidth: 0,
    },
    featureTitle: {
        fontSize: 12.5,
        lineHeight: 18,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    featureSubtitle: {
        fontSize: 10.5,
        lineHeight: 14,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    badgeRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        flexShrink: 0,
    },
    countPill: {
        minWidth: 18,
        height: 17,
        paddingHorizontal: 5,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
    },
    countPillText: {
        fontSize: 10,
        ...Typography.default('semiBold'),
    },
    mutedCount: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.mono(),
    },
    childrenIndent: {
        marginLeft: 12,
        paddingLeft: 8,
        borderLeftWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        gap: 2,
    },
    taskBlock: {
        gap: 2,
    },
    taskRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 3,
        paddingHorizontal: 4,
        paddingVertical: 4,
        borderRadius: 7,
    },
    taskMainBtn: {
        flex: 1,
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 3,
        paddingVertical: 2,
        borderRadius: 6,
    },
    taskCode: {
        fontSize: 10,
        color: theme.colors.textSecondary,
        ...Typography.mono(),
    },
    taskTitle: {
        flex: 1,
        minWidth: 0,
        fontSize: 12,
        lineHeight: 17,
        color: theme.colors.text,
        ...Typography.default(),
    },
    taskTitleSelected: {
        ...Typography.default('semiBold'),
    },
    taskActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
        flexShrink: 0,
    },
    compactIconBtn: {
        width: 22,
        height: 22,
        borderRadius: 5,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    disabled: {
        opacity: 0.4,
    },
    sessionsIndent: {
        marginLeft: 15,
        paddingLeft: 8,
        borderLeftWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        gap: 2,
        marginBottom: 4,
    },
    sessionRow: {
        paddingHorizontal: 8,
        paddingVertical: 6,
        borderRadius: 7,
        gap: 2,
    },
    sessionTitle: {
        fontSize: 12,
        lineHeight: 17,
        color: theme.colors.text,
        ...Typography.default(),
    },
    sessionTitleSelected: {
        ...Typography.default('semiBold'),
    },
    sessionMetaRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 6,
    },
    statusInline: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
    },
    sessionStatusText: {
        fontSize: 10.5,
        lineHeight: 14,
        ...Typography.default(),
    },
    sessionTime: {
        fontSize: 10.5,
        lineHeight: 14,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    emptySessionHint: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 6,
        paddingVertical: 4,
        gap: 6,
    },
    inlineActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    inlineLink: {
        fontSize: 11.5,
        color: theme.colors.textLink,
        ...Typography.default('semiBold'),
    },
    mutedHint: {
        fontSize: 11.5,
        lineHeight: 17,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    loadingRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        padding: 8,
    },
    errorText: {
        fontSize: 11.5,
        color: theme.colors.textDestructive,
        paddingHorizontal: 8,
        paddingVertical: 4,
    },
    emptyBox: {
        padding: 16,
    },
    footer: {
        padding: 6,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
    },
    footerInner: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        width: '100%',
    },
    footerText: {
        fontSize: 12.5,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    modalContent: {
        padding: 14,
        gap: 10,
    },
    modalList: {
        maxHeight: 420,
    },
    modalListContent: {
        gap: 8,
    },
    libraryItemRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        paddingHorizontal: 10,
        paddingVertical: 8,
        borderRadius: 9,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surfaceHigh,
    },
    libraryItemMain: {
        flex: 1,
        minWidth: 0,
        gap: 2,
        paddingHorizontal: 4,
        paddingVertical: 2,
        borderRadius: 6,
    },
    libraryItemTitle: {
        fontSize: 13.5,
        lineHeight: 19,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    libraryItemSub: {
        fontSize: 11.5,
        lineHeight: 16,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
}));
