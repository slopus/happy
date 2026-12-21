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
import { ComposerTooltip } from '@/components/DesktopShortcutTooltip';
import { GoalBoardButton as Button } from './GoalBoardButton';
import { ProjectSurfaces } from './ProjectSurfaces';
import { taskHistoryKey } from './useActiveWorkspaceBoards.web';
import type { ActionMenuRect } from './ProjectTreeManageDialogs.web';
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
    type ActiveChildSessionRow,
    type ActiveParentSessionRow,
    type ActiveSessionForestResult,
    type ActiveWorkspaceFeature,
    type SessionGoalScopeRef,
    type TreeSessionRow,
    type TreeSessionStatus,
    type WorkspaceProjectGroup,
    type WorkspaceStatusFilter,
} from './projectTreeWorkspaceModel.web';

export { ProjectWorkspaceLibraryModal } from './ProjectTreeManageDialogs.web';

type TriggerMeasure = (anchor: ActionMenuRect, triggerEl: HTMLElement | null) => void;

type TreeSidebarProps = {
    machineId: string;
    projectGroups: WorkspaceProjectGroup[];
    activeCount: number;
    totalProjectCount: number;
    trashCount: number;
    boards: Record<string, ProjectBoardData>;
    loadingFeatures: Record<string, boolean>;
    errorsByFeature: Record<string, string>;
    globalSessionsByFeature: Record<string, GoalTaskSession[]>;
    taskHistories: Record<string, GoalTaskSession[]>;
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
    selectedProjectPath?: string;
    selectedFeaturePath?: string;
    selectedTaskId?: string;
    selectedConversationId?: string;
    expandedProjects: Record<string, boolean>;
    expandedFeatures: Record<string, boolean>;
    expandedTasks: Record<string, boolean>;
    expandedGlobals: Record<string, boolean>;
    onToggleProject: (projectPath: string) => void;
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
    onCreateProject: () => void;
    onOpenProjectMenu: (group: WorkspaceProjectGroup, anchor: ActionMenuRect, triggerEl: HTMLElement | null) => void;
    onOpenFeatureMenu: (feature: ActiveWorkspaceFeature, anchor: ActionMenuRect, triggerEl: HTMLElement | null) => void;
    onOpenTaskMenu: (feature: ActiveWorkspaceFeature, task: GoalTask, anchor: ActionMenuRect, triggerEl: HTMLElement | null) => void;
    onOpenSessionMenu: (session: TreeSessionRow, anchor: ActionMenuRect, triggerEl: HTMLElement | null) => void;
    onOpenLibrary: () => void;
    onOpenTrash: () => void;
    onCollapse: () => void;
    activeForest?: ActiveSessionForestResult;
    includeIndependent?: boolean;
    onToggleIncludeIndependent?: () => void;
    onSelectActiveSession?: (target: { sessionId: string; directGoalScope?: SessionGoalScopeRef }) => void;
    onOpenWorkspaceSettings?: (anchor: ActionMenuRect, triggerEl: HTMLElement | null) => void;
    workspaceSettingsOpen?: boolean;
    dataStatusLabel?: string;
    revealTarget?: { testID: string; nonce: number } | null;
    onRevealHandled?: (nonce: number) => void;
    busy: boolean;
    offline: boolean;
    readOnly: boolean;
    surface: string;
    width?: number;
};

function resolveWarningColor(theme: ReturnType<typeof useUnistyles>['theme']) {
    return theme.colors.markdown?.alerts?.warning?.title ?? theme.colors.permission?.fullAccess ?? theme.colors.box.warning.text;
}

function measureTriggerEvent(event: any, invoke: TriggerMeasure) {
    const raw = (event?.currentTarget ?? event?.target) as HTMLElement | null;
    const el = (raw?.closest?.('[role="button"]') as HTMLElement | null) ?? raw;
    const rect = el?.getBoundingClientRect?.();
    if (rect) {
        invoke({ x: rect.left, y: rect.top, width: rect.width, height: rect.height }, el);
    } else {
        invoke({ x: 260, y: 180, width: 22, height: 22 }, el);
    }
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
    onPress: (event: any) => void;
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
                onPress(event);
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
    const [trashHovered, setTrashHovered] = React.useState(false);
    const [trashFocused, setTrashFocused] = React.useState(false);
    const [expandedActiveParents, setExpandedActiveParents] = React.useState<Record<string, boolean>>({});
    const [expandedTreeParents, setExpandedTreeParents] = React.useState<Record<string, boolean>>({});
    const sidebarRef = React.useRef<View>(null);
    const scrollRef = React.useRef<ScrollView>(null);
    const lastRevealedNonceRef = React.useRef<number>(0);
    const revealAttemptStartRef = React.useRef<{ nonce: number; startedAt: number } | null>(null);
    const q = props.query.trim().toLowerCase();
    const filterActive = props.filter !== 'all';

    React.useEffect(() => {
        const target = props.revealTarget;
        if (!target || target.nonce === lastRevealedNonceRef.current) return;
        const rootEl = sidebarRef.current as unknown as HTMLElement | null;
        if (!rootEl || typeof rootEl.querySelectorAll !== 'function') {
            lastRevealedNonceRef.current = target.nonce;
            props.onRevealHandled?.(target.nonce);
            return;
        }

        const consumeReveal = () => {
            lastRevealedNonceRef.current = target.nonce;
            revealAttemptStartRef.current = null;
            props.onRevealHandled?.(target.nonce);
        };

        const findTargetEl = (): HTMLElement | null => {
            const candidates = rootEl.querySelectorAll<HTMLElement>('[data-testid]');
            for (const node of candidates) {
                if (node.getAttribute('data-testid') === target.testID) {
                    return node;
                }
            }
            return null;
        };

        const resolveScrollContainer = (el: HTMLElement): { node: HTMLElement; overflows: boolean } | null => {
            const rawScroll = (scrollRef.current as unknown as { getScrollableNode?: () => unknown } | null)?.getScrollableNode?.()
                ?? (scrollRef.current as unknown);
            if (
                rawScroll
                && typeof rawScroll === 'object'
                && 'scrollHeight' in rawScroll
                && 'clientHeight' in rawScroll
            ) {
                const node = rawScroll as HTMLElement;
                return { node, overflows: node.scrollHeight > node.clientHeight + 2 };
            }
            let cur: HTMLElement | null = el.parentElement;
            while (cur && cur !== rootEl) {
                if (cur.scrollHeight > cur.clientHeight + 2) {
                    const overflowY = typeof getComputedStyle === 'function' ? getComputedStyle(cur).overflowY : '';
                    if (!overflowY || overflowY === 'auto' || overflowY === 'scroll') {
                        return { node: cur, overflows: true };
                    }
                }
                cur = cur.parentElement;
            }
            return null;
        };

        const scrollElementIntoSidebar = (el: HTMLElement, behavior: ScrollBehavior) => {
            const resolved = resolveScrollContainer(el);
            if (resolved) {
                if (!resolved.overflows) return;
                const container = resolved.node;
                if (typeof el.getBoundingClientRect === 'function' && typeof container.getBoundingClientRect === 'function') {
                    const elRect = el.getBoundingClientRect();
                    const containerRect = container.getBoundingClientRect();
                    const margin = 12;
                    const fullyVisible = elRect.top >= containerRect.top + margin && elRect.bottom <= containerRect.bottom - margin;
                    if (!fullyVisible && containerRect.height > 0) {
                        const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
                        const centeredTop = container.scrollTop + (elRect.top - containerRect.top) - Math.max(0, (containerRect.height - elRect.height) / 2);
                        const nextTop = Math.max(0, Math.min(maxTop, Math.round(centeredTop)));
                        // react-native-web patches `node.scrollTo` with RN's `{ x, y, animated }` signature
                        // (so `{ top }` coerces `y` to `0`). Use `scrollTop` directly for instant scrolling
                        // and native `Element.prototype.scroll` (unpatched by RN-Web) for smooth scrolling.
                        if (behavior === 'smooth' && typeof container.scroll === 'function') {
                            container.scroll({ top: nextTop, behavior: 'smooth' });
                        } else {
                            container.scrollTop = nextTop;
                        }
                    }
                    return;
                }
            }
            el.scrollIntoView?.({ block: 'center', behavior });
        };

        const elNow = findTargetEl();
        if (elNow) {
            scrollElementIntoSidebar(elNow, 'auto');
            if (typeof requestAnimationFrame !== 'function') {
                consumeReveal();
                return;
            }
            // Re-verify after two frames so modal close focus-restoration (e.g. back to the top `+`
            // button) or post-navigation layout shifts cannot cancel scrolling the new row into view.
            let raf2 = 0;
            const raf1 = requestAnimationFrame(() => {
                raf2 = requestAnimationFrame(() => {
                    const elSettled = findTargetEl();
                    if (elSettled) {
                        scrollElementIntoSidebar(elSettled, 'auto');
                    }
                    consumeReveal();
                });
            });
            return () => {
                if (typeof cancelAnimationFrame === 'function') {
                    cancelAnimationFrame(raf1);
                    if (raf2) cancelAnimationFrame(raf2);
                }
            };
        }

        // If the user has an active search/filter that hides the created item, consume immediately so
        // clearing filters later never unexpectedly hijacks scroll.
        if (q.length > 0 || filterActive) {
            consumeReveal();
            return;
        }

        const now = Date.now();
        if (!revealAttemptStartRef.current || revealAttemptStartRef.current.nonce !== target.nonce) {
            revealAttemptStartRef.current = { nonce: target.nonce, startedAt: now };
        }
        const elapsed = now - revealAttemptStartRef.current.startedAt;
        const MAX_WAIT_MS = 3500;
        if (elapsed >= MAX_WAIT_MS) {
            consumeReveal();
            return;
        }

        // Wait for the optimistic/refreshed row to commit into `projectGroups` instead of dropping
        // the reveal request after a single 16ms frame.
        const timeout = setTimeout(() => {
            const elLater = findTargetEl();
            if (elLater) {
                scrollElementIntoSidebar(elLater, 'smooth');
            }
            consumeReveal();
        }, Math.max(0, MAX_WAIT_MS - elapsed));
        return () => clearTimeout(timeout);
    }, [props.revealTarget, props.onRevealHandled, props.projectGroups, props.boards, props.expandedProjects, props.expandedFeatures, q, filterActive]);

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

    let visibleProjectCount = 0;

    const renderChildSessionRow = (child: ActiveChildSessionRow, testIDPrefix: string) => {
        const isChildSelected = !!child.sessionId && props.selectedConversationId === child.sessionId;
        const clickable = !!child.sessionId && !!props.onSelectActiveSession;
        return (
            <InteractivePressable
                key={child.id}
                accessibilityRole="button"
                accessibilityLabel={child.title}
                accessibilityState={{ selected: isChildSelected, disabled: !clickable }}
                selected={isChildSelected}
                disabled={!clickable}
                hoverBg={hoverBg}
                pressedBg={pressedBg}
                selectedBg={selectedBg}
                focusColor={theme.colors.textLink}
                onPress={() => {
                    if (child.sessionId && props.onSelectActiveSession) {
                        props.onSelectActiveSession({
                            sessionId: child.sessionId,
                            directGoalScope: child.directGoalScope,
                        });
                    }
                }}
                testID={`${testIDPrefix}-${child.id}`}
                style={styles.childSessionRow}
            >
                <StatusDot status={child.status} size={6} />
                <Text numberOfLines={1} style={[styles.childSessionTitle, isChildSelected && styles.sessionTitleSelected]}>
                    {child.title}
                </Text>
                {!!child.agent && (
                    <View style={[styles.agentMiniPill, { backgroundColor: hoverBg }]}>
                        <Text style={styles.agentMiniText}>{child.agent}</Text>
                    </View>
                )}
            </InteractivePressable>
        );
    };

    const renderSessionRow = (
        sess: TreeSessionRow,
        selected: boolean,
        onPress: () => void,
    ) => {
        const nestedChildren = props.activeForest?.childrenByParent[sess.sessionId] ?? [];
        const hasNestedChildren = nestedChildren.length > 0;
        const defaultExpanded = nestedChildren.some(
            c => c.status === 'running' || c.status === 'attention' || c.status === 'failed' || (!!c.sessionId && c.sessionId === props.selectedConversationId),
        );
        const nestedOpen = hasNestedChildren && (expandedTreeParents[sess.sessionId] ?? defaultExpanded);

        return (
            <View key={sess.sessionId} style={styles.sessionGroup}>
                <View style={styles.sessionRowWrap}>
                    {hasNestedChildren && (
                        <CompactActionIcon
                            icon={nestedOpen ? 'chevron-down' : 'chevron-forward'}
                            label={`${nestedOpen ? copy.collapseLabel : copy.expandLabel} ${copy.childSessionsCount(nestedChildren.length)}`}
                            expanded={nestedOpen}
                            color={theme.colors.textSecondary}
                            onPress={() => setExpandedTreeParents(prev => ({ ...prev, [sess.sessionId]: !nestedOpen }))}
                            testID={`tree-session-children-toggle-${sess.sessionId}`}
                        />
                    )}
                    <InteractivePressable
                        accessibilityRole="button"
                        accessibilityLabel={sess.displayTitle}
                        accessibilityState={{ selected }}
                        selected={selected}
                        hoverBg={hoverBg}
                        pressedBg={pressedBg}
                        selectedBg={selectedBg}
                        focusColor={theme.colors.textLink}
                        onPress={onPress}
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
                                {hasNestedChildren && (
                                    <Text numberOfLines={1} style={styles.childCountLink}>
                                        ↳ {copy.childSessionsCount(nestedChildren.length)}
                                    </Text>
                                )}
                            </View>
                            <Text style={styles.sessionTime}>{formatLastSeen(sess.updatedAt, sess.status === 'running')}</Text>
                        </View>
                    </InteractivePressable>
                    {!props.readOnly && (
                        <CompactActionIcon
                            icon="ellipsis-horizontal"
                            label={`${copy.moreActions} · ${sess.displayTitle}`}
                            color={theme.colors.textSecondary}
                            disabled={props.busy || props.offline}
                            onPress={event => measureTriggerEvent(event, (anchor, el) => props.onOpenSessionMenu(sess, anchor, el))}
                            testID={`tree-session-menu-${sess.sessionId}`}
                        />
                    )}
                </View>
                {nestedOpen && (
                    <View style={styles.childBranch}>
                        {nestedChildren.map(child => renderChildSessionRow(child, 'tree-session-child'))}
                    </View>
                )}
            </View>
        );
    };

    const renderActiveParentRow = (row: ActiveParentSessionRow) => {
        const hasKids = row.children.length > 0;
        const defaultExpanded = row.runningChildCount > 0
            || row.attentionChildCount > 0
            || q.length > 0
            || row.children.some(c => !!c.sessionId && c.sessionId === props.selectedConversationId);
        const isExpanded = hasKids && (expandedActiveParents[row.sessionId] ?? defaultExpanded);
        const isSelected = props.selectedConversationId === row.sessionId;
        const scopeTag = row.projectTitle
            ? (row.taskCode ? `${row.projectTitle} · ${row.taskCode}` : row.projectTitle)
            : copy.independentSession;
        const childSummary = hasKids
            ? `↳ ${copy.childSessionsCount(row.children.length)}`
                + (row.attentionChildCount > 0
                    ? ` · ${row.attentionChildCount} ${copy.attention}`
                    : row.runningChildCount > 0
                        ? ` · ${row.runningChildCount} ${copy.running}`
                        : '')
            : null;

        return (
            <View key={row.sessionId} style={styles.sessionGroup} testID={`tree-active-group-${row.sessionId}`}>
                <View style={styles.activeParentWrap}>
                    {hasKids ? (
                        <CompactActionIcon
                            icon={isExpanded ? 'chevron-down' : 'chevron-forward'}
                            label={`${isExpanded ? copy.collapseLabel : copy.expandLabel} ${row.displayTitle}`}
                            expanded={isExpanded}
                            color={theme.colors.textSecondary}
                            onPress={() => setExpandedActiveParents(prev => ({ ...prev, [row.sessionId]: !isExpanded }))}
                            testID={`tree-active-parent-toggle-${row.sessionId}`}
                        />
                    ) : (
                        <View style={styles.chevronSpacer} />
                    )}
                    <InteractivePressable
                        accessibilityRole="button"
                        accessibilityLabel={row.displayTitle}
                        accessibilityState={{ selected: isSelected }}
                        selected={isSelected}
                        hoverBg={hoverBg}
                        pressedBg={pressedBg}
                        selectedBg={selectedBg}
                        focusColor={theme.colors.textLink}
                        onPress={() => props.onSelectActiveSession?.({
                            sessionId: row.sessionId,
                            directGoalScope: row.directGoalScope,
                        })}
                        testID={`tree-active-session-${row.sessionId}`}
                        style={styles.activeParentRow}
                    >
                        <View style={styles.activeTitleLine}>
                            <StatusDot status={row.status} size={6.5} />
                            <Text numberOfLines={1} style={[styles.sessionTitle, isSelected && styles.sessionTitleSelected, styles.flexOne]}>
                                {row.displayTitle}
                            </Text>
                        </View>
                        <View style={styles.activeMetaLine}>
                            <View style={[styles.projectTagPill, { backgroundColor: hoverBg }]}>
                                <Text numberOfLines={1} style={styles.projectTagText}>{scopeTag}</Text>
                            </View>
                            <Text style={[styles.sessionStatusText, { color: statusTextColor(row.status) }]}>
                                {sessionStatusText(row.status, copy)}
                            </Text>
                            {childSummary ? (
                                <Text numberOfLines={1} style={styles.childCountLink}>{childSummary}</Text>
                            ) : (
                                <Text style={styles.sessionTime}>{formatLastSeen(row.latestActivityAt, row.status === 'running')}</Text>
                            )}
                        </View>
                    </InteractivePressable>
                </View>
                {isExpanded && (
                    <View style={styles.childBranch}>
                        {row.children.map(child => renderChildSessionRow(child, 'tree-active-child'))}
                    </View>
                )}
            </View>
        );
    };

    const evaluateScope = (scope: ActiveWorkspaceFeature, parentMatchedQuery: boolean) => {
        const board = scope.projectChatOnly ? undefined : props.boards[scope.featurePath];
        const tasks = board?.snapshot.tasks ?? [];
        const globalRows = buildGlobalTreeSessions(
            props.globalSessionsByFeature[scope.featurePath] ?? [],
            props.liveSessions,
            props.unreadSessions,
            props.connected,
            props.machineId,
            scope.featurePath,
        );
        const taskSessionsMap: Record<string, TreeSessionRow[]> = {};
        for (const task of tasks) {
            const historyKey = taskHistoryKey(scope.featurePath, task.id);
            taskSessionsMap[task.id] = buildTaskTreeSessions(
                board?.sessions[task.id] ?? [],
                props.taskHistories[historyKey] ?? [],
                props.liveSessions,
                props.unreadSessions,
                props.connected,
                {
                    machineId: props.machineId,
                    featurePath: scope.featurePath,
                    taskId: task.id,
                    directory: taskDirectoryPath(task),
                },
            );
        }
        const counts = computeFeatureLiveCounts(globalRows, taskSessionsMap);
        const scopeMatchedQuery = parentMatchedQuery || !q || `${scope.projectTitle} ${scope.title}`.toLowerCase().includes(q);
        const filteredGlobalRows = globalRows.filter(
            s => (scopeMatchedQuery || s.displayTitle.toLowerCase().includes(q)) && sessionMatchesStatusFilter(s.status, props.filter),
        );
        const filteredTasks = tasks.filter(
            task => taskMatchesFilter(task, taskSessionsMap[task.id] ?? [], props.query, props.filter, scopeMatchedQuery),
        );
        const hasLoadedBoard = !!board || !!scope.projectChatOnly;
        const hiddenByQuery = !!q && hasLoadedBoard && !scopeMatchedQuery && filteredGlobalRows.length === 0 && filteredTasks.length === 0;
        const hiddenByFilter = filterActive && hasLoadedBoard && filteredGlobalRows.length === 0 && filteredTasks.length === 0;
        return {
            scope,
            board,
            tasks,
            globalRows,
            taskSessionsMap,
            counts,
            filteredGlobalRows,
            filteredTasks,
            hasLoadedBoard,
            visible: !hiddenByQuery && !hiddenByFilter,
        };
    };

    const renderGlobalSection = (
        evalScope: ReturnType<typeof evaluateScope>,
        isProjectRoot: boolean,
    ) => {
        const { scope, globalRows, filteredGlobalRows } = evalScope;
        if (filterActive && filteredGlobalRows.length === 0) return null;
        const globalLabel = isProjectRoot ? copy.projectChat : copy.featureChat;
        const normScope = normalizeArchivePath(scope.featurePath);
        const isCurrentScope = isProjectRoot
            ? (!props.selectedFeaturePath && !!props.selectedProjectPath && normalizeArchivePath(props.selectedProjectPath) === normScope)
                || (!!props.selectedFeaturePath && normalizeArchivePath(props.selectedFeaturePath) === normScope)
            : !!props.selectedFeaturePath && normalizeArchivePath(props.selectedFeaturePath) === normScope;
        const globalSelected = isCurrentScope && !props.selectedTaskId;
        const globalOpen = !!props.expandedGlobals[scope.featurePath] || ((!!q || filterActive) && filteredGlobalRows.length > 0);
        const preferredId = globalSelected && props.selectedConversationId
            ? props.selectedConversationId
            : props.lastGlobalByPath[scope.featurePath];
        const currentGlobal = filteredGlobalRows.find(row => row.sessionId === preferredId);

        // Surface in-memory & cached global sessions at 0ms without flashing a loading spinner row;
        // background history reconciliation silently appends any older remote sessions when ready.
        const globalHasContent = filteredGlobalRows.length > 0 || (props.globalFailed[scope.featurePath] && !props.offline);
        const globalCanExpand = globalHasContent;

        return (
            <View style={styles.taskBlock}>
                <View style={[styles.taskRow, globalSelected && { backgroundColor: selectedBg }]}>
                    {globalCanExpand ? (
                        <CompactActionIcon
                            icon={globalOpen ? 'chevron-down' : 'chevron-forward'}
                            label={`${globalOpen ? copy.collapseLabel : copy.expandLabel} ${globalLabel}`}
                            expanded={globalOpen}
                            color={theme.colors.textSecondary}
                            onPress={() => props.onToggleGlobal(scope.featurePath)}
                        />
                    ) : (
                        <View style={styles.chevronSpacer} />
                    )}
                    <InteractivePressable
                        accessibilityRole="button"
                        accessibilityLabel={`${isProjectRoot ? scope.projectTitle : scope.title} · ${globalLabel}`}
                        accessibilityState={{ selected: globalSelected }}
                        onPress={() => props.onSelectGlobal(scope, currentGlobal?.sessionId ?? filteredGlobalRows[0]?.sessionId)}
                        hoverBg={hoverBg}
                        pressedBg={pressedBg}
                        focusColor={theme.colors.textLink}
                        style={styles.taskMainBtn}
                        testID={`tree-global-${scope.featurePath}`}
                    >
                        <Ionicons name="planet-outline" size={13} color={theme.colors.textSecondary} />
                        <Text numberOfLines={1} style={styles.globalLabelText}>{globalLabel}</Text>
                        {globalRows.length > 0 && (
                            <Text style={styles.mutedCount}>{globalRows.length}</Text>
                        )}
                    </InteractivePressable>
                    <View style={styles.taskActions}>
                        {props.onOpenStewardTemplates && !props.readOnly && (
                            <CompactActionIcon
                                icon="sparkles-outline"
                                label={`${copy.stewardTemplates} · ${scope.title}`}
                                color={theme.colors.textLink}
                                disabled={props.busy || props.offline}
                                onPress={() => props.onOpenStewardTemplates?.(scope)}
                                testID={`tree-global-steward-${scope.featurePath}`}
                            />
                        )}
                        <CompactActionIcon
                            icon="add"
                            label={`${copy.newSession} · ${globalLabel}`}
                            color={theme.colors.textSecondary}
                            disabled={props.busy || props.offline || props.readOnly}
                            onPress={() => props.onNewGlobalSession(scope)}
                            testID={`tree-global-new-${scope.featurePath}`}
                        />
                    </View>
                </View>

                {globalOpen && globalHasContent && (
                    <View style={styles.sessionsIndent}>
                        {filteredGlobalRows.length > 0 ? filteredGlobalRows.map(sess => {
                            const selected = globalSelected && props.selectedConversationId === sess.sessionId;
                            return renderSessionRow(sess, selected, () => props.onSelectGlobal(scope, sess.sessionId));
                        }) : (
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={copy.historyUnavailable}
                                onPress={() => props.onRetryGlobal(scope.featurePath)}
                                style={styles.emptySessionHint}
                            >
                                <Text style={styles.inlineLink}>{copy.historyUnavailable}</Text>
                            </Pressable>
                        )}
                    </View>
                )}
            </View>
        );
    };

    const renderTasksSection = (evalScope: ReturnType<typeof evaluateScope>) => {
        const { scope, filteredTasks, taskSessionsMap, hasLoadedBoard } = evalScope;
        const isCurrentFeature = !!props.selectedFeaturePath
            && normalizeArchivePath(props.selectedFeaturePath) === normalizeArchivePath(scope.featurePath);
        const isLoading = !!props.loadingFeatures[scope.featurePath];
        const featureError = props.errorsByFeature[scope.featurePath];

        return (
            <>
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
                    const taskKey = taskHistoryKey(scope.featurePath, task.id);
                    const allTaskSessions = taskSessionsMap[task.id] ?? [];
                    const taskSessions = allTaskSessions.filter(s => sessionMatchesStatusFilter(s.status, props.filter));
                    const isTaskSelected = isCurrentFeature && props.selectedTaskId === task.id;
                    const taskOpen = !!props.expandedTasks[taskKey] || q.length > 0 || filterActive;
                    const compactCode = (task.code || String(idx + 1).padStart(2, '0')).replace(/^TASK\s*/i, '');
                    const cleanTitle = stripLeadingTaskCode(task.title, compactCode);
                    const canRun = !props.readOnly && !props.offline && taskCanExecute(task)
                        && !projectTaskExecutionAttempted(props.machineId, task)
                        && !allTaskSessions.some(s => s.executed);

                    // Render in-memory & cached task sessions immediately at 0ms; never pop a phantom chevron
                    // or spinning "loading history" row while background RPC reconciliation runs.
                    const hasTaskSessions = taskSessions.length > 0;

                    return (
                        <View key={task.id} style={styles.taskBlock} testID={`tree-task-${task.id}`}>
                            <View style={[styles.taskRow, isTaskSelected && { backgroundColor: selectedBg }]}>
                                {hasTaskSessions ? (
                                    <CompactActionIcon
                                        icon={taskOpen ? 'chevron-down' : 'chevron-forward'}
                                        label={`${taskOpen ? copy.collapseLabel : copy.expandLabel} ${cleanTitle}`}
                                        expanded={taskOpen}
                                        color={theme.colors.textSecondary}
                                        onPress={() => props.onToggleTask(taskKey)}
                                        testID={`tree-task-toggle-${task.id}`}
                                    />
                                ) : (
                                    <View style={styles.chevronSpacer} />
                                )}
                                <InteractivePressable
                                    accessibilityRole="button"
                                    accessibilityLabel={`${task.code || compactCode} · ${cleanTitle}`}
                                    accessibilityState={{ selected: isTaskSelected }}
                                    hoverBg={hoverBg}
                                    pressedBg={pressedBg}
                                    focusColor={theme.colors.textLink}
                                    onPress={() => props.onSelectTask(scope, task)}
                                    style={styles.taskMainBtn}
                                    testID={`tree-task-select-${task.id}`}
                                >
                                    <StatusDot status={task.status} size={7} />
                                    <Text style={styles.taskCode}>{compactCode}</Text>
                                    <Text numberOfLines={1} style={[styles.taskTitle, isTaskSelected && styles.taskTitleSelected]}>
                                        {cleanTitle}
                                    </Text>
                                    {allTaskSessions.length > 0 && (
                                        <Text style={styles.mutedCount}>{allTaskSessions.length}</Text>
                                    )}
                                </InteractivePressable>
                                <View style={styles.taskActions}>
                                    {canRun && (
                                        <CompactActionIcon
                                            icon="play"
                                            label={`${copy.execute} · ${cleanTitle}`}
                                            color={theme.colors.textLink}
                                            disabled={props.busy}
                                            onPress={() => props.onExecuteTask(scope, task)}
                                            testID={`tree-task-run-${task.id}`}
                                        />
                                    )}
                                    <CompactActionIcon
                                        icon="add"
                                        label={`${copy.newSession} · ${cleanTitle}`}
                                        color={theme.colors.textSecondary}
                                        disabled={props.busy || props.offline || props.readOnly}
                                        onPress={() => props.onNewTaskSession(scope, task)}
                                        testID={`tree-task-new-${task.id}`}
                                    />
                                    {!props.readOnly && (
                                        <CompactActionIcon
                                            icon="ellipsis-horizontal"
                                            label={`${copy.moreActions} · ${cleanTitle}`}
                                            color={theme.colors.textSecondary}
                                            disabled={props.busy || props.offline}
                                            onPress={event => measureTriggerEvent(event, (anchor, el) => props.onOpenTaskMenu(scope, task, anchor, el))}
                                            testID={`tree-task-menu-${task.id}`}
                                        />
                                    )}
                                </View>
                            </View>

                            {taskOpen && hasTaskSessions && (
                                <View style={styles.sessionsIndent}>
                                    {taskSessions.map(sess => {
                                        const isSessSelected = isTaskSelected && props.selectedConversationId === sess.sessionId;
                                        return renderSessionRow(sess, isSessSelected, () => props.onSelectSession(scope, task, sess.sessionId));
                                    })}
                                </View>
                            )}
                        </View>
                    );
                })}
            </>
        );
    };

    const projectNodes = props.projectGroups.map(group => {
        const projectMatchedQuery = !q || group.title.toLowerCase().includes(q);
        const projectScopeEval = evaluateScope(group.projectScope, projectMatchedQuery);
        const featureEvals = group.features.map(feature => evaluateScope(feature, projectMatchedQuery));
        const visibleFeatureEvals = featureEvals.filter(item => item.visible);

        const groupVisible = projectScopeEval.visible || visibleFeatureEvals.length > 0 || (projectMatchedQuery && !filterActive);
        if (!groupVisible) return null;

        visibleProjectCount++;
        const totalRunning = projectScopeEval.counts.running + featureEvals.reduce((sum, item) => sum + item.counts.running, 0);
        const totalAttention = projectScopeEval.counts.attention + featureEvals.reduce((sum, item) => sum + item.counts.attention, 0);

        const normProj = normalizeArchivePath(group.projectPath);
        const isCurrentProject = !!props.selectedProjectPath && normalizeArchivePath(props.selectedProjectPath) === normProj;
        const isProjectOpen = !!props.expandedProjects[group.projectPath] || q.length > 0 || filterActive;
        const directOnly = group.features.length === 0 && !group.projectScope.projectChatOnly;

        return (
            <View
                key={group.projectPath}
                style={styles.projectBlock}
                testID={directOnly ? `tree-feature-${group.projectPath}` : `tree-project-${group.projectPath}`}
            >
                <View
                    style={[
                        styles.projectRow,
                        isCurrentProject && !props.selectedTaskId && (!props.selectedFeaturePath || normalizeArchivePath(props.selectedFeaturePath) === normProj) && {
                            backgroundColor: hoverBg,
                        },
                    ]}
                    testID={`tree-project-row-${group.projectPath}`}
                >
                    <InteractivePressable
                        accessibilityRole="button"
                        accessibilityLabel={`${isProjectOpen ? copy.collapseLabel : copy.expandLabel} ${group.title}`}
                        accessibilityState={{ expanded: isProjectOpen }}
                        onPress={() => props.onToggleProject(group.projectPath)}
                        hoverBg={hoverBg}
                        pressedBg={pressedBg}
                        focusColor={theme.colors.textLink}
                        style={styles.featureMainBtn}
                        testID={`tree-project-toggle-${group.projectPath}`}
                    >
                        <Ionicons
                            name={isProjectOpen ? 'chevron-down' : 'chevron-forward'}
                            size={13}
                            color={theme.colors.textSecondary}
                        />
                        <Ionicons name="briefcase-outline" size={15} color={theme.colors.textLink} />
                        <Text numberOfLines={1} style={styles.projectTitle}>{group.title}</Text>
                    </InteractivePressable>
                    <View style={styles.badgeRow}>
                        {totalRunning > 0 && (
                            <View style={[styles.countPill, { backgroundColor: theme.colors.activityBadge.runningBackground }]}>
                                <Text style={[styles.countPillText, { color: theme.colors.activityBadge.runningText }]}>{totalRunning}</Text>
                            </View>
                        )}
                        {totalAttention > 0 && (
                            <View style={[styles.countPill, { backgroundColor: theme.colors.activityBadge.notificationBackground }]}>
                                <Text style={[styles.countPillText, { color: theme.colors.activityBadge.notificationText }]}>{totalAttention}</Text>
                            </View>
                        )}
                        {!props.readOnly && (
                            <CompactActionIcon
                                icon="ellipsis-horizontal"
                                label={`${copy.moreActions} · ${group.title}`}
                                color={theme.colors.textSecondary}
                                disabled={props.busy || props.offline}
                                onPress={event => measureTriggerEvent(event, (anchor, el) => props.onOpenProjectMenu(group, anchor, el))}
                                testID={`tree-project-menu-${group.projectPath}`}
                            />
                        )}
                    </View>
                </View>

                {isProjectOpen && (
                    <View style={styles.childrenIndent}>
                        {renderGlobalSection(projectScopeEval, true)}
                        {!group.projectScope.projectChatOnly && renderTasksSection(projectScopeEval)}

                        {visibleFeatureEvals.map(evalFeature => {
                            const feature = evalFeature.scope;
                            const isCurrentFeature = !!props.selectedFeaturePath
                                && normalizeArchivePath(props.selectedFeaturePath) === normalizeArchivePath(feature.featurePath);
                            const isFeatureOpen = !!props.expandedFeatures[feature.featurePath] || q.length > 0 || filterActive;

                            return (
                                <View key={feature.featurePath} style={styles.featureBlock} testID={`tree-feature-${feature.featurePath}`}>
                                    <View style={[styles.featureRow, isCurrentFeature && !props.selectedTaskId && { backgroundColor: hoverBg }]}>
                                        <InteractivePressable
                                            accessibilityRole="button"
                                            accessibilityLabel={`${isFeatureOpen ? copy.collapseLabel : copy.expandLabel} ${feature.title}`}
                                            accessibilityState={{ expanded: isFeatureOpen }}
                                            onPress={() => props.onToggleFeature(feature.featurePath)}
                                            hoverBg={hoverBg}
                                            pressedBg={pressedBg}
                                            focusColor={theme.colors.textLink}
                                            style={styles.featureMainBtn}
                                            testID={`tree-feature-toggle-${feature.featurePath}`}
                                        >
                                            <Ionicons
                                                name={isFeatureOpen ? 'chevron-down' : 'chevron-forward'}
                                                size={13}
                                                color={theme.colors.textSecondary}
                                            />
                                            <Ionicons
                                                name={isFeatureOpen ? 'folder-open-outline' : 'folder-outline'}
                                                size={14}
                                                color={theme.colors.textLink}
                                            />
                                            <Text numberOfLines={1} style={styles.featureTitle}>{feature.title}</Text>
                                        </InteractivePressable>
                                        <View style={styles.badgeRow}>
                                            {evalFeature.counts.running > 0 && (
                                                <View style={[styles.countPill, { backgroundColor: theme.colors.activityBadge.runningBackground }]}>
                                                    <Text style={[styles.countPillText, { color: theme.colors.activityBadge.runningText }]}>{evalFeature.counts.running}</Text>
                                                </View>
                                            )}
                                            {evalFeature.counts.attention > 0 && (
                                                <View style={[styles.countPill, { backgroundColor: theme.colors.activityBadge.notificationBackground }]}>
                                                    <Text style={[styles.countPillText, { color: theme.colors.activityBadge.notificationText }]}>{evalFeature.counts.attention}</Text>
                                                </View>
                                            )}
                                            {evalFeature.counts.running === 0 && evalFeature.counts.attention === 0 && evalFeature.hasLoadedBoard && evalFeature.tasks.length > 0 && (
                                                <Text style={styles.mutedCount}>{evalFeature.tasks.length}</Text>
                                            )}
                                            {!props.readOnly && (
                                                <CompactActionIcon
                                                    icon="ellipsis-horizontal"
                                                    label={`${copy.moreActions} · ${feature.title}`}
                                                    color={theme.colors.textSecondary}
                                                    disabled={props.busy || props.offline}
                                                    onPress={event => measureTriggerEvent(event, (anchor, el) => props.onOpenFeatureMenu(feature, anchor, el))}
                                                    testID={`tree-feature-menu-${feature.featurePath}`}
                                                />
                                            )}
                                        </View>
                                    </View>

                                    {isFeatureOpen && (
                                        <View style={styles.childrenIndent}>
                                            {renderGlobalSection(evalFeature, false)}
                                            {renderTasksSection(evalFeature)}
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

    const activeForest = props.activeForest;
    const activeItems = activeForest?.items ?? [];
    const showActiveSection = !!activeForest && (
        activeItems.length > 0
        || activeForest.counts.independentHidden > 0
        || filterActive
    );
    const activeCounts = activeForest?.counts;
    const brandBadgeLabel = String(
        activeCounts && activeCounts.total > 0 ? activeCounts.total : props.activeCount,
    );

    return (
        <View
            ref={sidebarRef}
            testID="project-active-tree-sidebar"
            style={[
                styles.sidebar,
                { width: props.width ?? 282, backgroundColor: props.surface },
            ]}
        >
            <View style={styles.topArea}>
                <View style={styles.headerRow}>
                    <View style={styles.brandRow}>
                        <Text numberOfLines={1} style={styles.brandTitle}>{copy.workspaceBrand}</Text>
                        <View style={[styles.brandBadge, { backgroundColor: selectedBg }]}>
                            <Text style={styles.brandBadgeText}>{brandBadgeLabel}</Text>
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
                        {!props.readOnly && (
                            <CompactActionIcon
                                icon="add"
                                label={copy.newProject}
                                color={theme.colors.textLink}
                                disabled={props.busy || props.offline}
                                onPress={() => props.onCreateProject()}
                                testID="tree-create-project"
                            />
                        )}
                        {props.onOpenWorkspaceSettings && (
                            <CompactActionIcon
                                icon="settings-outline"
                                label={copy.workspaceSettings}
                                expanded={props.workspaceSettingsOpen}
                                color={props.workspaceSettingsOpen ? theme.colors.textLink : theme.colors.textSecondary}
                                onPress={event => measureTriggerEvent(event, (anchor, el) => props.onOpenWorkspaceSettings?.(anchor, el))}
                                testID="tree-workspace-settings"
                            />
                        )}
                        <CompactActionIcon
                            icon="chevron-back-outline"
                            label={copy.collapseLeftTree}
                            color={theme.colors.textSecondary}
                            onPress={() => props.onCollapse()}
                            testID="tree-collapse-sidebar"
                        />
                    </View>
                </View>

                {!!props.dataStatusLabel && (
                    <Text
                        numberOfLines={1}
                        accessibilityLiveRegion="polite"
                        testID="project-data-status"
                        style={styles.statusNotice}
                    >
                        {props.dataStatusLabel}
                    </Text>
                )}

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
                        ['all', copy.all, null, activeCounts?.total ?? 0],
                        ['running', copy.running, 'running', activeCounts?.running ?? 0],
                        ['attention', copy.attention, 'attention', activeCounts?.attention ?? 0],
                    ] as const).map(([key, label, dot, count]) => {
                        const displayLabel = count > 0 ? `${label} ${count}` : label;
                        return (
                            <InteractivePressable
                                key={key}
                                accessibilityRole="button"
                                accessibilityLabel={displayLabel}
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
                                <Text numberOfLines={1} style={[styles.filterText, props.filter === key && styles.filterTextSelected]}>
                                    {displayLabel}
                                </Text>
                            </InteractivePressable>
                        );
                    })}
                </View>
            </View>

            <ScrollView ref={scrollRef} style={styles.scroll} contentContainerStyle={styles.scrollContent}>
                {showActiveSection && (
                    <View style={styles.sectionBlock} testID="tree-active-sessions-section">
                        <View style={styles.sectionHeaderRow}>
                            <Text numberOfLines={1} style={styles.sectionHeaderTitle}>
                                {copy.activeSessionsTitle} ({activeItems.length})
                            </Text>
                            {props.onToggleIncludeIndependent && (
                                <InteractivePressable
                                    accessibilityRole="button"
                                    accessibilityLabel={props.includeIndependent ? copy.includeIndependent : copy.goalOnly}
                                    accessibilityState={{ checked: !!props.includeIndependent }}
                                    hoverBg={hoverBg}
                                    pressedBg={pressedBg}
                                    focusColor={theme.colors.textLink}
                                    onPress={props.onToggleIncludeIndependent}
                                    testID="tree-active-include-indie"
                                    style={styles.sectionToggleBtn}
                                >
                                    <Text style={styles.sectionToggleText}>
                                        {props.includeIndependent ? `${copy.includeIndependent} ✓` : copy.goalOnly}
                                    </Text>
                                </InteractivePressable>
                            )}
                        </View>
                        {activeItems.length > 0 ? (
                            <View style={styles.activeList}>
                                {activeItems.map(renderActiveParentRow)}
                            </View>
                        ) : (
                            <Text style={styles.sectionEmptyHint}>{copy.emptyActiveSessions}</Text>
                        )}
                    </View>
                )}

                {showActiveSection && props.projectGroups.length > 0 && (
                    <View style={styles.sectionHeaderRow}>
                        <Text numberOfLines={1} style={styles.sectionHeaderTitle}>
                            {copy.activeProjectsTitle} ({props.activeCount})
                        </Text>
                    </View>
                )}

                {props.projectGroups.length === 0 ? (
                    <View style={styles.emptyBox}>
                        <Text style={styles.mutedHint}>{copy.emptyActive}</Text>
                    </View>
                ) : visibleProjectCount === 0 && activeItems.length === 0 ? (
                    <View style={styles.emptyBox}>
                        <Text style={styles.mutedHint}>{copy.emptyFilter}</Text>
                    </View>
                ) : projectNodes}
            </ScrollView>

            <View style={styles.footer}>
                <View style={styles.footerLibraryWrap}>
                    <Button
                        variant="row"
                        label={copy.allLibrary}
                        onPress={props.onOpenLibrary}
                        testID="tree-open-library-footer"
                    >
                        <View style={styles.footerInner}>
                            <View style={styles.footerLibraryLeft}>
                                <Ionicons name="library-outline" size={15} color={theme.colors.textLink} />
                                <Text numberOfLines={1} style={styles.footerText}>{copy.allLibrary}</Text>
                            </View>
                            <View style={[styles.brandBadge, { backgroundColor: selectedBg }]}>
                                <Text style={styles.brandBadgeText}>{props.totalProjectCount}</Text>
                            </View>
                        </View>
                    </Button>
                </View>
                {!props.readOnly && (
                    <View style={styles.footerTrashWrap}>
                        <InteractivePressable
                            accessibilityRole="button"
                            accessibilityLabel={copy.trash}
                            hoverBg={hoverBg}
                            pressedBg={pressedBg}
                            focusColor={theme.colors.textLink}
                            onHoverIn={() => setTrashHovered(true)}
                            onHoverOut={() => setTrashHovered(false)}
                            onFocus={() => setTrashFocused(true)}
                            onBlur={() => setTrashFocused(false)}
                            onPress={props.onOpenTrash}
                            testID="tree-open-trash-footer"
                            style={styles.trashFooterBtn}
                        >
                            <View style={styles.trashFooterInner}>
                                <Ionicons name="trash-outline" size={15} color={theme.colors.textSecondary} />
                                {props.trashCount > 0 && (
                                    <View style={[styles.brandBadge, { backgroundColor: selectedBg }]}>
                                        <Text style={styles.brandBadgeText}>{props.trashCount}</Text>
                                    </View>
                                )}
                            </View>
                            <ComposerTooltip
                                label={copy.trash}
                                testID="tree-open-trash-footer-tooltip"
                                visible={trashHovered || trashFocused}
                            />
                        </InteractivePressable>
                    </View>
                )}
            </View>
        </View>
    );
});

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
        flex: 1,
        flexShrink: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        minWidth: 0,
    },
    brandTitle: {
        flexShrink: 1,
        minWidth: 0,
        fontSize: 14,
        lineHeight: 20,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    brandBadge: {
        paddingHorizontal: 7,
        paddingVertical: 1,
        borderRadius: 999,
        flexShrink: 0,
    },
    brandBadgeText: {
        fontSize: 11,
        color: theme.colors.textLink,
        ...Typography.default('semiBold'),
    },
    headerControls: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
        flexShrink: 0,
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
        minWidth: 0,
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
        flexShrink: 1,
        minWidth: 0,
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
        gap: 6,
        paddingBottom: 14,
    },
    projectBlock: {
        gap: 2,
    },
    projectRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 5,
        paddingVertical: 5,
        borderRadius: 8,
    },
    projectTitle: {
        flex: 1,
        minWidth: 0,
        fontSize: 13,
        lineHeight: 19,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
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
        borderRadius: 7,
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
    featureTitle: {
        flex: 1,
        minWidth: 0,
        fontSize: 12.5,
        lineHeight: 18,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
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
    globalLabelText: {
        flex: 1,
        minWidth: 0,
        fontSize: 12,
        lineHeight: 17,
        color: theme.colors.textSecondary,
        ...Typography.default(),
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
    sessionRowWrap: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
    },
    sessionRow: {
        flex: 1,
        minWidth: 0,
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
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    footerLibraryWrap: {
        flex: 1,
        minWidth: 0,
    },
    footerLibraryLeft: {
        flex: 1,
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    footerTrashWrap: {
        flexShrink: 0,
    },
    trashFooterBtn: {
        minWidth: 34,
        minHeight: 36,
        paddingHorizontal: 8,
        paddingVertical: 6,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: 'transparent',
        alignItems: 'center',
        justifyContent: 'center',
    },
    footerInner: {
        flex: 1,
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 6,
        width: '100%',
    },
    trashFooterInner: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    footerText: {
        flexShrink: 1,
        minWidth: 0,
        fontSize: 12.5,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    flexOne: {
        flex: 1,
        minWidth: 0,
    },
    chevronSpacer: {
        width: 22,
        height: 22,
        flexShrink: 0,
    },
    statusNotice: {
        fontSize: 11,
        lineHeight: 15,
        color: theme.colors.textSecondary,
        paddingHorizontal: 2,
        ...Typography.default(),
    },
    sectionBlock: {
        gap: 4,
        paddingBottom: 6,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
    },
    sectionHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 6,
        paddingHorizontal: 6,
        paddingTop: 2,
    },
    sectionHeaderTitle: {
        flex: 1,
        minWidth: 0,
        fontSize: 11,
        lineHeight: 16,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    sectionToggleBtn: {
        paddingHorizontal: 5,
        paddingVertical: 2,
        borderRadius: 5,
        flexShrink: 0,
    },
    sectionToggleText: {
        fontSize: 10.5,
        lineHeight: 14,
        color: theme.colors.textLink,
        ...Typography.default('semiBold'),
    },
    sectionEmptyHint: {
        fontSize: 11.5,
        lineHeight: 16,
        color: theme.colors.textSecondary,
        paddingHorizontal: 8,
        paddingVertical: 4,
        ...Typography.default(),
    },
    activeList: {
        gap: 2,
    },
    sessionGroup: {
        gap: 2,
    },
    activeParentWrap: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 2,
    },
    activeParentRow: {
        flex: 1,
        minWidth: 0,
        paddingHorizontal: 7,
        paddingVertical: 5,
        borderRadius: 7,
        gap: 3,
    },
    activeTitleLine: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        minWidth: 0,
    },
    activeMetaLine: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 5,
        paddingLeft: 12,
    },
    projectTagPill: {
        paddingHorizontal: 5,
        paddingVertical: 1,
        borderRadius: 4,
        maxWidth: 118,
    },
    projectTagText: {
        fontSize: 10,
        lineHeight: 14,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    childToggleChip: {
        paddingHorizontal: 3,
        paddingVertical: 1,
        borderRadius: 4,
    },
    childCountLink: {
        fontSize: 10.5,
        lineHeight: 14,
        color: theme.colors.textLink,
        flexShrink: 1,
        ...Typography.default('semiBold'),
    },
    childBranch: {
        marginLeft: 16,
        paddingLeft: 8,
        borderLeftWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        gap: 2,
        marginBottom: 2,
    },
    childSessionRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 6,
        paddingVertical: 4,
        borderRadius: 6,
    },
    childSessionTitle: {
        flex: 1,
        minWidth: 0,
        fontSize: 11.5,
        lineHeight: 16,
        color: theme.colors.text,
        ...Typography.default(),
    },
    agentMiniPill: {
        paddingHorizontal: 4,
        paddingVertical: 1,
        borderRadius: 4,
        flexShrink: 0,
    },
    agentMiniText: {
        fontSize: 9.5,
        lineHeight: 13,
        color: theme.colors.textSecondary,
        ...Typography.mono(),
    },
}));
