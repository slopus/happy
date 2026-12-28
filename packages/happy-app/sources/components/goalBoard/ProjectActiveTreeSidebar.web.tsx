import * as React from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { GoalAssociationTarget, GoalProject, GoalTask, GoalTaskSession } from '@slopus/happy-wire';
import type { ProjectBoardData } from '@/sync/projectGoals';
import { projectTaskExecutionAttempted, taskCanExecute } from '@/sync/projectGoals';
import type { Session } from '@/sync/storageTypes';
import { Typography } from '@/constants/Typography';
import { multiplyColorOpacity } from '@/utils/colorOpacity';
import { formatLastSeen } from '@/utils/sessionUtils';
import { ComposerTooltip } from '@/components/DesktopShortcutTooltip';
import { GoalBoardButton as Button } from './GoalBoardButton';
import { ProjectSurfaces } from './ProjectSurfaces';
import { taskHistoryKey } from './useActiveWorkspaceBoards';
import type { ActionMenuRect } from './ProjectTreeManageDialogs.web';
import {
    buildExternalWorkspaceSearchHits,
    buildGlobalTreeSessions,
    buildProjectFlatSessions,
    buildTaskTreeSessions,
    childMatchesQuery,
    computeProjectFlatCounts,
    filterNestedProjectFlatSessions,
    normalizeArchivePath,
    sessionMatchesStatusFilter,
    sessionRowMatchesFilter,
    sessionRowMatchesQuery,
    stripLeadingTaskCode,
    taskDirectoryPath,
    taskMatchesFilter,
    treeWorkspaceCopy,
    type ActiveChildSessionRow,
    type ActiveWorkspaceFeature,
    type ProjectFlatSessionItem,
    type SessionGoalScopeRef,
    type TreeSessionRow,
    type TreeSessionStatus,
    type WorkspaceExternalGoalHit,
    type WorkspaceExternalSearchHit,
    type WorkspaceProjectGroup,
    type WorkspaceStatusFilter,
} from './projectTreeWorkspaceModel';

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
    loadingGlobal?: Record<string, boolean>;
    errorsByFeature: Record<string, string>;
    globalSessionsByFeature: Record<string, GoalTaskSession[]>;
    taskHistories: Record<string, GoalTaskSession[]>;
    globalFailed: Record<string, boolean>;
    onRetryGlobal: (path: string) => void;
    onRetryBoard?: (featurePath: string) => void;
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
    draftMode?: boolean;
    expandedProjects: Record<string, boolean>;
    expandedFeatures: Record<string, boolean>;
    onToggleProject: (projectPath: string) => void;
    onToggleFeature: (featurePath: string) => void;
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
    childrenByParent?: Record<string, ActiveChildSessionRow[]>;
    onSelectActiveSession?: (target: { sessionId: string; directGoalScope?: SessionGoalScopeRef }) => void;
    allProjects?: GoalProject[];
    availableScopePaths?: ReadonlySet<string>;
    availableProjectPaths?: ReadonlySet<string>;
    externalCatalogTargets?: GoalAssociationTarget[];
    searchingExternalCatalog?: boolean;
    onSelectExternalGoal?: (hit: WorkspaceExternalGoalHit) => void;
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
    const [expandedTreeParents, setExpandedTreeParents] = React.useState<Record<string, boolean>>({});
    const [collapsedGoalSections, setCollapsedGoalSections] = React.useState<Record<string, boolean>>({});
    const prevShowGoalTreeRef = React.useRef<Record<string, boolean>>({});
    const prevMachineIdRef = React.useRef(props.machineId);
    const sidebarRef = React.useRef<View>(null);
    const scrollRef = React.useRef<ScrollView>(null);
    const lastRevealedNonceRef = React.useRef<number>(0);
    const revealAttemptStartRef = React.useRef<{ nonce: number; startedAt: number } | null>(null);
    const q = props.query.trim().toLowerCase();
    const filterActive = props.filter !== 'all';

    // Reset local sidebar UI expand/collapse state cleanly on machine switch so Machine A never leaks to Machine B.
    React.useEffect(() => {
        if (prevMachineIdRef.current === props.machineId) return;
        prevMachineIdRef.current = props.machineId;
        setExpandedTreeParents({});
        setCollapsedGoalSections({});
        prevShowGoalTreeRef.current = {};
    }, [props.machineId]);

    // When a project transitions showGoalTree false -> true, always re-open its Goal section instead of staying stuck collapsed.
    React.useEffect(() => {
        const prev = prevShowGoalTreeRef.current;
        const reopened: string[] = [];
        const nextMap: Record<string, boolean> = {};
        for (const group of props.projectGroups) {
            nextMap[group.projectPath] = group.showGoalTree;
            if (group.showGoalTree && prev[group.projectPath] === false) {
                reopened.push(group.projectPath);
            }
        }
        prevShowGoalTreeRef.current = nextMap;
        if (reopened.length > 0) {
            setCollapsedGoalSections(cur => {
                let changed = false;
                const next = { ...cur };
                for (const path of reopened) {
                    if (next[path]) {
                        delete next[path];
                        changed = true;
                    }
                }
                return changed ? next : cur;
            });
        }
    }, [props.projectGroups]);

    const extractRevealSessionId = React.useCallback((testID: string): string | null => {
        if (testID.startsWith('tree-session-child-session:')) {
            return testID.slice('tree-session-child-session:'.length) || null;
        }
        if (
            testID.startsWith('tree-session-')
            && !testID.startsWith('tree-session-child-')
            && !testID.startsWith('tree-session-status-')
            && !testID.startsWith('tree-session-menu-')
            && !testID.startsWith('tree-session-time-')
            && !testID.startsWith('tree-session-context-')
            && !testID.startsWith('tree-session-children-toggle-')
        ) {
            return testID.slice('tree-session-'.length) || null;
        }
        return null;
    }, []);

    const expandParentsForChildSession = React.useCallback((childSessionId: string) => {
        const map = props.childrenByParent;
        if (!map || !childSessionId) return;
        const parentIds: string[] = [];
        for (const [parentId, children] of Object.entries(map)) {
            if (children.some(c => c.sessionId === childSessionId)) {
                parentIds.push(parentId);
            }
        }
        if (parentIds.length === 0) return;
        setExpandedTreeParents(prev => {
            let changed = false;
            const next = { ...prev };
            for (const pid of parentIds) {
                if (next[pid] !== true) {
                    next[pid] = true;
                    changed = true;
                }
            }
            return changed ? next : prev;
        });
    }, [props.childrenByParent]);

    const prevSelectedConversationRef = React.useRef<string | undefined>(props.selectedConversationId);
    React.useEffect(() => {
        const prev = prevSelectedConversationRef.current;
        const next = props.selectedConversationId;
        prevSelectedConversationRef.current = next;
        if (next && next !== prev) {
            expandParentsForChildSession(next);
        }
    }, [props.selectedConversationId, expandParentsForChildSession]);

    React.useEffect(() => {
        const target = props.revealTarget;
        if (!target) return;
        if (target.testID.startsWith('tree-task-') || target.testID.startsWith('tree-feature-')) {
            setCollapsedGoalSections(prev => (Object.keys(prev).length === 0 ? prev : {}));
            return;
        }
        const revealSessionId = extractRevealSessionId(target.testID);
        if (revealSessionId) {
            expandParentsForChildSession(revealSessionId);
        }
    }, [props.revealTarget, extractRevealSessionId, expandParentsForChildSession]);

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
            const revealSessionId = extractRevealSessionId(target.testID);
            const fallbackChildTestID = revealSessionId && !target.testID.startsWith('tree-session-child-session:')
                ? `tree-session-child-session:${revealSessionId}`
                : null;
            let fallbackEl: HTMLElement | null = null;
            for (const node of candidates) {
                const tid = node.getAttribute('data-testid');
                if (tid === target.testID) {
                    return node;
                }
                if (fallbackChildTestID && tid === fallbackChildTestID) {
                    fallbackEl = node;
                }
            }
            return fallbackEl;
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
    }, [
        props.revealTarget,
        props.onRevealHandled,
        props.projectGroups,
        props.boards,
        props.expandedProjects,
        props.expandedFeatures,
        props.childrenByParent,
        props.selectedConversationId,
        expandedTreeParents,
        collapsedGoalSections,
        extractRevealSessionId,
        q,
        filterActive,
    ]);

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

    const renderChildSessionRow = (
        child: ActiveChildSessionRow,
        testIDPrefix: string,
        onSelectOverride?: () => void,
    ) => {
        const isChildSelected = !!child.sessionId && props.selectedConversationId === child.sessionId;
        const clickable = !!child.sessionId && (!!onSelectOverride || !!props.onSelectActiveSession);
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
                    if (onSelectOverride) {
                        onSelectOverride();
                    } else if (child.sessionId && props.onSelectActiveSession) {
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
        contextLabel?: string,
        parentMatchedDirectly = true,
        childHelpers?: {
            matchesQuery?: (child: ActiveChildSessionRow) => boolean;
            getFallbackSelect?: (child: ActiveChildSessionRow) => (() => void) | undefined;
        },
    ) => {
        const nestedChildren = props.childrenByParent?.[sess.sessionId] ?? [];
        const hasNestedChildren = nestedChildren.length > 0;
        const defaultExpanded = nestedChildren.some(
            c => c.status === 'running' || c.status === 'attention' || c.status === 'failed' || (!!c.sessionId && c.sessionId === props.selectedConversationId),
        );
        const childMatchesCurrentQuery = (c: ActiveChildSessionRow) =>
            childMatchesQuery(c, q) || Boolean(childHelpers?.matchesQuery?.(c));
        const matchedChildrenByQuery = q.length > 0
            ? nestedChildren.filter(c => childMatchesCurrentQuery(c) && (!filterActive || sessionMatchesStatusFilter(c.status, props.filter)))
            : [];
        const matchedChildrenByFilter = filterActive && !sessionMatchesStatusFilter(sess.status, props.filter)
            ? nestedChildren.filter(c => sessionMatchesStatusFilter(c.status, props.filter))
            : [];
        const forceExpandForMatch = matchedChildrenByQuery.length > 0 || matchedChildrenByFilter.length > 0;
        const nestedOpen = hasNestedChildren && (forceExpandForMatch || (expandedTreeParents[sess.sessionId] ?? defaultExpanded));
        const visibleChildren = (() => {
            if (!nestedOpen) return [];
            if (q.length > 0 && !parentMatchedDirectly && matchedChildrenByQuery.length > 0) {
                return matchedChildrenByQuery;
            }
            if (filterActive && !sessionMatchesStatusFilter(sess.status, props.filter) && matchedChildrenByFilter.length > 0) {
                return matchedChildrenByFilter;
            }
            return nestedChildren;
        })();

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
                                <Text
                                    numberOfLines={1}
                                    testID={`tree-session-status-${sess.sessionId}`}
                                    style={[styles.sessionStatusText, { color: statusTextColor(sess.status) }]}
                                >
                                    {sessionStatusText(sess.status, copy)}
                                </Text>
                                {!!contextLabel && (
                                    <Text
                                        numberOfLines={1}
                                        testID={`tree-session-context-${sess.sessionId}`}
                                        style={styles.sessionContextTag}
                                    >
                                        · {contextLabel}
                                    </Text>
                                )}
                                {hasNestedChildren && (
                                    <Text numberOfLines={1} style={styles.childCountLink}>
                                        ↳ {copy.childSessionsCount(nestedChildren.length)}
                                    </Text>
                                )}
                            </View>
                            <Text
                                numberOfLines={1}
                                testID={`tree-session-time-${sess.sessionId}`}
                                style={styles.sessionTime}
                            >
                                {formatLastSeen(sess.updatedAt, sess.status === 'running')}
                            </Text>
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
                        {visibleChildren.map(child =>
                            renderChildSessionRow(
                                child,
                                'tree-session-child',
                                childHelpers?.getFallbackSelect?.(child),
                            ),
                        )}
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
        const scopeMatchedQuery = parentMatchedQuery || !q || `${scope.projectTitle} ${scope.title}`.toLowerCase().includes(q);
        const filteredGlobalRows = globalRows.filter(
            s => (scopeMatchedQuery || sessionRowMatchesQuery(s, q, props.childrenByParent))
                && sessionRowMatchesFilter(s, props.filter, props.childrenByParent),
        );
        const filteredTasks = tasks.filter(
            task => taskMatchesFilter(task, taskSessionsMap[task.id] ?? [], props.query, props.filter, scopeMatchedQuery, props.childrenByParent),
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
            filteredGlobalRows,
            filteredTasks,
            hasLoadedBoard,
            visible: !hiddenByQuery && !hiddenByFilter,
        };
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
                    const allTaskSessions = taskSessionsMap[task.id] ?? [];
                    const isTaskSelected = isCurrentFeature && props.selectedTaskId === task.id;
                    const compactCode = (task.code || String(idx + 1).padStart(2, '0')).replace(/^TASK\s*/i, '');
                    const cleanTitle = stripLeadingTaskCode(task.title, compactCode);
                    const canRun = !props.readOnly && !props.offline && taskCanExecute(task)
                        && !projectTaskExecutionAttempted(props.machineId, task)
                        && !allTaskSessions.some(s => s.executed);

                    return (
                        <View key={task.id} style={styles.taskBlock} testID={`tree-task-${task.id}`}>
                            <View style={[styles.taskRow, isTaskSelected && { backgroundColor: selectedBg }]}>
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
                        </View>
                    );
                })}
            </>
        );
    };

    const visibleProjectPaths = new Set<string>();
    const visibleFeaturePaths = new Set<string>();
    const loadedVisibleFeaturePaths = new Set<string>();
    const visibleSessionIds = new Set<string>();

    const projectNodes = props.projectGroups.map(group => {
        visibleProjectPaths.add(normalizeArchivePath(group.projectPath));
        if (!group.projectScope.projectChatOnly) {
            const normDirect = normalizeArchivePath(group.projectScope.featurePath);
            visibleFeaturePaths.add(normDirect);
            if (props.boards[group.projectScope.featurePath]) {
                loadedVisibleFeaturePaths.add(normDirect);
            }
        }
        for (const f of group.features) {
            const normFeat = normalizeArchivePath(f.featurePath);
            visibleFeaturePaths.add(normFeat);
            if (props.boards[f.featurePath]) {
                loadedVisibleFeaturePaths.add(normFeat);
            }
        }

        const projectMatchedQuery = !q || group.title.toLowerCase().includes(q);
        const projectScopeEval = evaluateScope(group.projectScope, projectMatchedQuery);
        const featureEvals = group.features.map(feature => evaluateScope(feature, projectMatchedQuery));

        const rawFlatSessions = buildProjectFlatSessions(projectScopeEval, featureEvals);
        const allFlatSessions = filterNestedProjectFlatSessions(rawFlatSessions, props.childrenByParent);
        const topLevelFlatIds = new Set(allFlatSessions.map(item => item.session.sessionId));
        const foldedChildFlatById = new Map<string, ProjectFlatSessionItem>();
        for (const item of rawFlatSessions) {
            if (!topLevelFlatIds.has(item.session.sessionId)) {
                foldedChildFlatById.set(item.session.sessionId, item);
            }
        }
        for (const item of allFlatSessions) {
            visibleSessionIds.add(item.session.sessionId);
            for (const child of props.childrenByParent?.[item.session.sessionId] ?? []) {
                if (child.sessionId) visibleSessionIds.add(child.sessionId);
            }
        }
        const projectCounts = computeProjectFlatCounts(allFlatSessions, props.childrenByParent);
        const flatItemOwnMatchesQuery = (item: ProjectFlatSessionItem) =>
            q.length > 0 && (
                item.session.displayTitle.toLowerCase().includes(q)
                || (item.contextLabel ?? '').toLowerCase().includes(q)
                || (
                    (!item.scope.isDirect || item.scope.title.toLowerCase() !== group.title.toLowerCase())
                    && item.scope.title.toLowerCase().includes(q)
                )
                || (item.task?.id ?? '').toLowerCase().includes(q)
                || (item.task?.legacyIds ?? []).some(id => id.toLowerCase().includes(q))
            );
        const flatItemMatchesDirectly = (item: ProjectFlatSessionItem) =>
            projectMatchedQuery || !q || flatItemOwnMatchesQuery(item);
        const foldedChildMatchesQuery = (child: ActiveChildSessionRow) => {
            if (!child.sessionId) return false;
            const folded = foldedChildFlatById.get(child.sessionId);
            return Boolean(folded && flatItemOwnMatchesQuery(folded));
        };
        const filteredFlatSessions = allFlatSessions.filter(item => {
            if (flatItemMatchesDirectly(item)) {
                return sessionRowMatchesFilter(item.session, props.filter, props.childrenByParent);
            }
            const children = props.childrenByParent?.[item.session.sessionId] ?? [];
            return children.some(
                c => (childMatchesQuery(c, q) || foldedChildMatchesQuery(c))
                    && (!filterActive || sessionMatchesStatusFilter(c.status, props.filter)),
            );
        });

        const directTasks = !group.projectScope.projectChatOnly ? projectScopeEval.filteredTasks : [];
        const visibleFeatureEvals = featureEvals.filter(item => {
            if (!filterActive && !q) return true;
            if (filterActive) return item.filteredTasks.length > 0;
            return projectMatchedQuery || item.scope.title.toLowerCase().includes(q) || item.filteredTasks.length > 0;
        });
        const totalGoalTasks = (!group.projectScope.projectChatOnly ? projectScopeEval.tasks.length : 0)
            + featureEvals.reduce((sum, item) => sum + item.tasks.length, 0);
        const hasVisibleGoals = directTasks.length > 0 || visibleFeatureEvals.length > 0;
        const hasMatchingGoalByQuery = q.length > 0
            && !projectMatchedQuery
            && (
                directTasks.length > 0
                || visibleFeatureEvals.some(item => item.scope.title.toLowerCase().includes(q) || item.filteredTasks.length > 0)
            );
        const hasMatchingGoalByFilter = filterActive
            && group.showGoalTree
            && (directTasks.length > 0 || visibleFeatureEvals.some(item => item.filteredTasks.length > 0));
        const showGoalSection = q.length > 0
            ? (hasMatchingGoalByQuery || (group.showGoalTree && hasVisibleGoals))
            : filterActive
                ? hasMatchingGoalByFilter
                : group.showGoalTree;

        const groupVisible = filterActive
            ? (filteredFlatSessions.length > 0 || hasMatchingGoalByFilter || hasMatchingGoalByQuery)
            : (projectMatchedQuery || filteredFlatSessions.length > 0 || hasMatchingGoalByQuery);
        if (!groupVisible) return null;

        visibleProjectCount++;
        const totalRunning = projectCounts.running;
        const totalAttention = projectCounts.attention;

        const normProj = normalizeArchivePath(group.projectPath);
        const isCurrentProject = !!props.selectedProjectPath && normalizeArchivePath(props.selectedProjectPath) === normProj;
        const isProjectOpen = !!props.expandedProjects[group.projectPath] || q.length > 0 || filterActive;
        const directOnly = group.features.length === 0 && !group.projectScope.projectChatOnly;
        const goalSectionOpen = q.length > 0 || filterActive || !collapsedGoalSections[group.projectPath];
        const allScopes = [group.projectScope, ...group.features];
        const failedGlobalScope = allScopes.find(
            scope => props.globalFailed[scope.featurePath] && !props.offline,
        );
        const failedBoardScope = allScopes.find(
            scope => !scope.projectChatOnly && !!props.errorsByFeature[scope.featurePath] && !props.boards[scope.featurePath] && !props.offline,
        );
        const isLoadingProject = allScopes.some(
            scope =>
                (!scope.projectChatOnly && !!props.loadingFeatures[scope.featurePath] && !props.boards[scope.featurePath])
                || (!!props.loadingGlobal?.[scope.featurePath] && !(props.globalSessionsByFeature[scope.featurePath]?.length)),
        );
        const noGoalItems = totalGoalTasks === 0
            && visibleFeatureEvals.length === 0
            && (group.projectScope.projectChatOnly || (projectScopeEval.hasLoadedBoard && !props.errorsByFeature[group.projectScope.featurePath]));

        const goalTintBg = multiplyColorOpacity(theme.colors.textLink, 0.06);
        const goalTintBorder = multiplyColorOpacity(theme.colors.textLink, 0.28);
        const goalBadgeBg = multiplyColorOpacity(theme.colors.textLink, 0.14);

        const handleSelectFlatSession = (item: ProjectFlatSessionItem) => {
            if (item.task) {
                props.onSelectSession(item.scope, item.task, item.session.sessionId);
            } else {
                props.onSelectGlobal(item.scope, item.session.sessionId);
            }
        };

        return (
            <View
                key={group.projectPath}
                style={styles.projectBlock}
                testID={directOnly ? `tree-feature-${group.projectPath}` : `tree-project-${group.projectPath}`}
            >
                <View
                    style={[
                        styles.projectRow,
                        isCurrentProject && !props.selectedTaskId && !props.selectedConversationId && {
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
                        <View
                            style={[
                                styles.projectGlyph,
                                { backgroundColor: group.showGoalTree ? goalBadgeBg : theme.colors.surfaceHigh },
                            ]}
                        >
                            <Ionicons
                                name={group.showGoalTree ? 'git-branch-outline' : (isProjectOpen ? 'folder-open-outline' : 'folder-outline')}
                                size={14}
                                color={group.showGoalTree ? theme.colors.textLink : theme.colors.textSecondary}
                            />
                        </View>
                        <Text numberOfLines={1} style={styles.projectTitle}>{group.title}</Text>
                        {group.showGoalTree && (
                            <View
                                testID={`tree-project-goal-badge-${group.projectPath}`}
                                style={[styles.goalBadge, { backgroundColor: goalBadgeBg }]}
                            >
                                <Text style={[styles.goalBadgeText, { color: theme.colors.textLink }]}>
                                    {copy.goalBadge}
                                </Text>
                            </View>
                        )}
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
                        {totalRunning === 0 && totalAttention === 0 && projectCounts.totalSessions > 0 && (
                            <Text style={styles.mutedCount}>{projectCounts.totalSessions}</Text>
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
                        {!props.readOnly && (() => {
                            const draftActive = Boolean(
                                props.draftMode
                                && !props.selectedTaskId
                                && props.selectedProjectPath
                                && normalizeArchivePath(props.selectedProjectPath) === normalizeArchivePath(group.projectPath)
                                && (
                                    !props.selectedFeaturePath
                                    || normalizeArchivePath(props.selectedFeaturePath) === normalizeArchivePath(group.projectScope.featurePath)
                                ),
                            );
                            return (
                                <InteractivePressable
                                    accessibilityRole="button"
                                    accessibilityLabel={`${copy.newSessionInProject} · ${group.title}`}
                                    accessibilityState={{ selected: draftActive }}
                                    disabled={props.busy || props.offline}
                                    hoverBg={hoverBg}
                                    pressedBg={pressedBg}
                                    focusColor={theme.colors.textLink}
                                    onPress={() => props.onNewGlobalSession(group.projectScope)}
                                    testID={`tree-project-new-session-${group.projectPath}`}
                                    style={[
                                        styles.newSessionRow,
                                        draftActive && {
                                            backgroundColor: selectedBg,
                                            borderColor: theme.colors.textLink,
                                        },
                                    ]}
                                >
                                    <Ionicons name="add" size={15} color={draftActive ? theme.colors.textLink : theme.colors.textSecondary} />
                                    <Text
                                        numberOfLines={1}
                                        style={[
                                            styles.newSessionText,
                                            draftActive && { color: theme.colors.textLink },
                                        ]}
                                    >
                                        {copy.newSessionInProject}
                                    </Text>
                                </InteractivePressable>
                            );
                        })()}

                        {showGoalSection && (
                            <View
                                testID={`tree-project-goals-${group.projectPath}`}
                                style={[
                                    styles.goalSectionBox,
                                    { backgroundColor: goalTintBg, borderColor: goalTintBorder },
                                ]}
                            >
                                <View style={styles.goalSectionHeader}>
                                    <InteractivePressable
                                        accessibilityRole="button"
                                        accessibilityLabel={`${goalSectionOpen ? copy.collapseLabel : copy.expandLabel} ${copy.goalSectionLabel} · ${group.title}`}
                                        accessibilityState={{ expanded: goalSectionOpen }}
                                        hoverBg={hoverBg}
                                        pressedBg={pressedBg}
                                        focusColor={theme.colors.textLink}
                                        onPress={() => setCollapsedGoalSections(prev => ({
                                            ...prev,
                                            [group.projectPath]: !prev[group.projectPath],
                                        }))}
                                        testID={`tree-project-goals-toggle-${group.projectPath}`}
                                        style={styles.goalSectionToggle}
                                    >
                                        <Ionicons
                                            name={goalSectionOpen ? 'chevron-down' : 'chevron-forward'}
                                            size={12}
                                            color={theme.colors.textLink}
                                        />
                                        <Text numberOfLines={1} style={[styles.goalSectionTitle, { color: theme.colors.textLink }]}>
                                            {copy.goalSectionLabel}
                                        </Text>
                                        {totalGoalTasks > 0 && (
                                            <Text style={styles.mutedCount}>{totalGoalTasks}</Text>
                                        )}
                                    </InteractivePressable>
                                    {props.onOpenStewardTemplates && !props.readOnly && (
                                        <CompactActionIcon
                                            icon="sparkles-outline"
                                            label={`${copy.stewardTemplates} · ${group.title}`}
                                            color={theme.colors.textLink}
                                            disabled={props.busy || props.offline}
                                            onPress={() => props.onOpenStewardTemplates?.(group.projectScope)}
                                            testID={`tree-global-steward-${group.projectScope.featurePath}`}
                                        />
                                    )}
                                </View>

                                {goalSectionOpen && (
                                    <View style={styles.goalSectionBody}>
                                        {!group.projectScope.projectChatOnly && renderTasksSection(projectScopeEval)}
                                        {noGoalItems && !q && !filterActive && (
                                            <Text style={styles.emptyFlatHint}>{copy.emptyGoalTasks}</Text>
                                        )}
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
                                                                size={12}
                                                                color={theme.colors.textSecondary}
                                                            />
                                                            <Ionicons
                                                                name={isFeatureOpen ? 'folder-open-outline' : 'folder-outline'}
                                                                size={13}
                                                                color={theme.colors.textLink}
                                                            />
                                                            <Text numberOfLines={1} style={styles.featureTitle}>{feature.title}</Text>
                                                        </InteractivePressable>
                                                        <View style={styles.badgeRow}>
                                                            {evalFeature.hasLoadedBoard && evalFeature.tasks.length > 0 && (
                                                                <Text style={styles.mutedCount}>{evalFeature.tasks.length}</Text>
                                                            )}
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
                                                        <View style={styles.goalFeatureIndent}>
                                                            {renderTasksSection(evalFeature)}
                                                        </View>
                                                    )}
                                                </View>
                                            );
                                        })}
                                    </View>
                                )}
                            </View>
                        )}

                        {filteredFlatSessions.length > 0 && (
                            <View style={styles.flatSessionsList}>
                                {filteredFlatSessions.map(item => {
                                    const selected = props.selectedConversationId === item.session.sessionId;
                                    return renderSessionRow(
                                        item.session,
                                        selected,
                                        () => handleSelectFlatSession(item),
                                        item.contextLabel,
                                        flatItemMatchesDirectly(item),
                                        {
                                            matchesQuery: foldedChildMatchesQuery,
                                            getFallbackSelect: child => {
                                                if (!child.sessionId) return undefined;
                                                const folded = foldedChildFlatById.get(child.sessionId);
                                                if (!folded) return undefined;
                                                const direct = child.directGoalScope;
                                                const directStrictlyMoreSpecific = Boolean(
                                                    direct && (
                                                        (direct.taskId && !folded.task)
                                                        || (
                                                            direct.featurePath
                                                            && !folded.task
                                                            && folded.scope.isDirect
                                                            && normalizeArchivePath(direct.featurePath) !== normalizeArchivePath(folded.scope.featurePath)
                                                        )
                                                    ),
                                                );
                                                return directStrictlyMoreSpecific ? undefined : () => handleSelectFlatSession(folded);
                                            },
                                        },
                                    );
                                })}
                            </View>
                        )}

                        {failedGlobalScope && (
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={copy.historyUnavailable}
                                onPress={() => props.onRetryGlobal(failedGlobalScope.featurePath)}
                                style={styles.emptySessionHint}
                                testID={`tree-project-global-retry-${group.projectPath}`}
                            >
                                <Text style={styles.inlineLink}>{copy.historyUnavailable}</Text>
                            </Pressable>
                        )}
                        {failedBoardScope && (!showGoalSection || !goalSectionOpen) && (
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={copy.boardUnavailableRetry}
                                onPress={() => props.onRetryBoard?.(failedBoardScope.featurePath)}
                                style={styles.emptySessionHint}
                                testID={`tree-project-board-retry-${group.projectPath}`}
                            >
                                <Text style={styles.inlineLink}>{copy.boardUnavailableRetry}</Text>
                            </Pressable>
                        )}
                        {!failedGlobalScope && !failedBoardScope && !isLoadingProject && filteredFlatSessions.length === 0 && !q && !filterActive && (
                            <Text style={styles.emptyFlatHint}>{copy.flatEmptySessions}</Text>
                        )}
                    </View>
                )}
            </View>
        );
    });

    const externalSearchHits: WorkspaceExternalSearchHit[] = q.length > 0 && props.allProjects && props.allProjects.length > 0
        ? buildExternalWorkspaceSearchHits({
            query: props.query,
            filter: props.filter,
            projects: props.allProjects,
            catalogTargets: props.externalCatalogTargets ?? [],
            visibleProjectPaths,
            visibleFeaturePaths,
            loadedVisibleFeaturePaths,
            visibleSessionIds,
            availableScopePaths: props.availableScopePaths ?? new Set<string>(),
            availableProjectPaths: props.availableProjectPaths,
            liveSessions: props.liveSessions,
            childrenByParent: props.childrenByParent ?? {},
            unread: props.unreadSessions,
            connected: props.connected,
            machineId: props.machineId,
            boards: props.boards,
        })
        : [];
    const showExternalSection = q.length > 0 && (externalSearchHits.length > 0 || !!props.searchingExternalCatalog);

    const externalKindBadgeStyle = (hit: WorkspaceExternalSearchHit) => {
        if (hit.kind === 'task' || hit.kind === 'project') {
            return {
                bg: multiplyColorOpacity(theme.colors.textLink, 0.14),
                fg: theme.colors.textLink,
                label: hit.kind === 'task' ? copy.kindTask : copy.kindProject,
            };
        }
        if (hit.kind === 'feature') {
            return {
                bg: multiplyColorOpacity(theme.colors.success, 0.14),
                fg: theme.colors.success,
                label: copy.kindFeature,
            };
        }
        if (hit.kind === 'child') {
            return {
                bg: multiplyColorOpacity(theme.colors.textLink, 0.14),
                fg: theme.colors.textLink,
                label: hit.agent ? `${copy.childSessionBadge} · ${hit.agent}` : copy.childSessionBadge,
            };
        }
        return {
            bg: multiplyColorOpacity(warningColor, 0.16),
            fg: warningColor,
            label: copy.kindSession,
        };
    };

    const isExternalSessionHit = (hit: WorkspaceExternalSearchHit): hit is Extract<WorkspaceExternalSearchHit, { kind: 'session' | 'child' }> =>
        hit.kind === 'session' || hit.kind === 'child';

    const renderExternalSearchSection = () => {
        if (!showExternalSection) return null;
        return (
            <View
                testID="tree-external-search-section"
                style={[
                    styles.externalSearchSection,
                    visibleProjectCount > 0 && styles.externalSearchDivider,
                ]}
            >
                <View style={styles.externalSearchHeader}>
                    <Text numberOfLines={1} style={[styles.externalSearchTitle, { color: theme.colors.textLink }]}>
                        {copy.otherProjectsMatches}
                    </Text>
                    {externalSearchHits.length > 0 && (
                        <Text style={styles.mutedCount}>{externalSearchHits.length}</Text>
                    )}
                    {props.searchingExternalCatalog && (
                        <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                    )}
                </View>
                {externalSearchHits.length === 0 && props.searchingExternalCatalog ? (
                    <Text style={styles.mutedHint}>{copy.searchingAllProjects}</Text>
                ) : externalSearchHits.map(hit => {
                    const badge = externalKindBadgeStyle(hit);
                    const isSelected = isExternalSessionHit(hit)
                        ? props.selectedConversationId === hit.sessionId
                        : hit.kind === 'project'
                            ? Boolean(
                                props.selectedProjectPath
                                && normalizeArchivePath(props.selectedProjectPath) === normalizeArchivePath(hit.projectPath)
                                && !props.selectedTaskId
                                && !props.selectedConversationId,
                            )
                            : Boolean(
                                props.selectedFeaturePath
                                && normalizeArchivePath(props.selectedFeaturePath) === normalizeArchivePath(hit.featurePath)
                                && (hit.kind === 'task' ? props.selectedTaskId === hit.taskId : !props.selectedTaskId),
                            );
                    return (
                        <InteractivePressable
                            key={hit.id}
                            accessibilityRole="button"
                            accessibilityLabel={`${badge.label} · ${hit.title}`}
                            accessibilityState={{ selected: isSelected }}
                            selected={isSelected}
                            hoverBg={hoverBg}
                            pressedBg={pressedBg}
                            selectedBg={selectedBg}
                            focusColor={theme.colors.textLink}
                            onPress={() => {
                                if (isExternalSessionHit(hit)) {
                                    props.onSelectActiveSession?.({
                                        sessionId: hit.sessionId,
                                        directGoalScope: hit.directGoalScope,
                                    });
                                } else {
                                    props.onSelectExternalGoal?.(hit);
                                }
                            }}
                            testID={`tree-external-hit-${hit.id}`}
                            style={[
                                styles.externalHitCard,
                                { borderColor: isSelected ? theme.colors.textLink : theme.colors.divider },
                            ]}
                        >
                            <View style={styles.externalHitTop}>
                                {(hit.kind === 'session' || hit.kind === 'child') && (
                                    <StatusDot status={hit.status} size={6} />
                                )}
                                <View style={[styles.externalKindBadge, { backgroundColor: badge.bg }]}>
                                    <Text numberOfLines={1} style={[styles.externalKindText, { color: badge.fg }]}>
                                        {badge.label}
                                    </Text>
                                </View>
                                <Text numberOfLines={1} style={[styles.externalHitTitle, isSelected && styles.sessionTitleSelected]}>
                                    {hit.title}
                                </Text>
                            </View>
                            {!!hit.subtitle && (
                                <Text numberOfLines={1} style={styles.externalHitSubtitle}>
                                    {hit.subtitle}
                                </Text>
                            )}
                        </InteractivePressable>
                    );
                })}
            </View>
        );
    };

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
                            <Text numberOfLines={1} style={[styles.filterText, props.filter === key && styles.filterTextSelected]}>
                                {label}
                            </Text>
                        </InteractivePressable>
                    ))}
                </View>
            </View>

            <ScrollView ref={scrollRef} style={styles.scroll} contentContainerStyle={styles.scrollContent}>
                {props.projectGroups.length === 0 && !showExternalSection ? (
                    <View style={styles.emptyBox}>
                        <Text style={styles.mutedHint}>{copy.emptyActive}</Text>
                    </View>
                ) : visibleProjectCount === 0 && !showExternalSection ? (
                    <View style={styles.emptyBox}>
                        <Text style={styles.mutedHint}>{copy.emptyFilter}</Text>
                    </View>
                ) : (
                    <>
                        {visibleProjectCount > 0 ? projectNodes : null}
                        {renderExternalSearchSection()}
                    </>
                )}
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
    projectGlyph: {
        width: 24,
        height: 24,
        borderRadius: 6,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    goalBadge: {
        paddingHorizontal: 5,
        paddingVertical: 1,
        borderRadius: 4,
        flexShrink: 0,
    },
    goalBadgeText: {
        fontSize: 9.5,
        lineHeight: 13,
        ...Typography.default('semiBold'),
    },
    newSessionRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        paddingHorizontal: 8,
        paddingVertical: 7,
        borderRadius: 7,
    },
    newSessionText: {
        flex: 1,
        minWidth: 0,
        fontSize: 12,
        lineHeight: 16,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    goalSectionBox: {
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
        paddingHorizontal: 6,
        paddingVertical: 5,
        marginVertical: 2,
        gap: 4,
    },
    goalSectionHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    goalSectionToggle: {
        flex: 1,
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 4,
        paddingVertical: 3,
        borderRadius: 6,
    },
    goalSectionTitle: {
        flexShrink: 1,
        minWidth: 0,
        fontSize: 11.5,
        lineHeight: 16,
        ...Typography.default('semiBold'),
    },
    goalSectionBody: {
        gap: 2,
        paddingTop: 2,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
    },
    goalFeatureIndent: {
        marginLeft: 10,
        paddingLeft: 6,
        borderLeftWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        gap: 2,
    },
    flatSessionsList: {
        gap: 2,
    },
    emptyFlatHint: {
        fontSize: 11.5,
        lineHeight: 17,
        color: theme.colors.textSecondary,
        paddingHorizontal: 8,
        paddingVertical: 5,
        ...Typography.default(),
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
        flexShrink: 0,
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...({ whiteSpace: 'nowrap' } as any),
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
        flexShrink: 0,
        fontSize: 10,
        color: theme.colors.textSecondary,
        ...({ whiteSpace: 'nowrap' } as any),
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
        flex: 1,
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
    },
    sessionContextTag: {
        flexShrink: 1,
        minWidth: 0,
        fontSize: 10.5,
        lineHeight: 14,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    sessionStatusText: {
        flexShrink: 0,
        fontSize: 10.5,
        lineHeight: 14,
        ...({ whiteSpace: 'nowrap' } as any),
        ...Typography.default(),
    },
    sessionTime: {
        flexShrink: 0,
        fontSize: 10.5,
        lineHeight: 14,
        color: theme.colors.textSecondary,
        ...({ whiteSpace: 'nowrap' } as any),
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
    statusNotice: {
        fontSize: 11,
        lineHeight: 15,
        color: theme.colors.textSecondary,
        paddingHorizontal: 2,
        ...Typography.default(),
    },
    sessionGroup: {
        gap: 2,
    },
    childCountLink: {
        flexShrink: 0,
        fontSize: 10.5,
        lineHeight: 14,
        color: theme.colors.textLink,
        ...({ whiteSpace: 'nowrap' } as any),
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
    externalSearchSection: {
        gap: 5,
        paddingTop: 4,
    },
    externalSearchDivider: {
        marginTop: 6,
        paddingTop: 10,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
    },
    externalSearchHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 5,
    },
    externalSearchTitle: {
        flex: 1,
        minWidth: 0,
        fontSize: 11,
        lineHeight: 16,
        ...Typography.default('semiBold'),
    },
    externalHitCard: {
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
        paddingHorizontal: 8,
        paddingVertical: 6,
        gap: 3,
    },
    externalHitTop: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        minWidth: 0,
    },
    externalKindBadge: {
        maxWidth: 110,
        paddingHorizontal: 5,
        paddingVertical: 1,
        borderRadius: 4,
        flexShrink: 0,
    },
    externalKindText: {
        fontSize: 9.5,
        lineHeight: 13,
        ...Typography.default('semiBold'),
    },
    externalHitTitle: {
        flex: 1,
        minWidth: 0,
        fontSize: 12,
        lineHeight: 17,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    externalHitSubtitle: {
        fontSize: 10.5,
        lineHeight: 15,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
}));
