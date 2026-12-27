import { closeTemporaryConversationPanel } from '@/navigation/conversationPanelNavigation';
import * as React from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import { useDesktopWorkspacePathname } from './useDesktopWorkspacePathname';
import { storage, useLocalSettingMutable } from '@/sync/storage';
import {
    isDesktopSessionRightPanelCollapsed,
    updateDesktopSessionRightPanelExpanded,
} from '@/sync/localSettings';
import { resolveConversationRootSessionId } from '@/sync/conversationSession';
import { useGlobalKeyboard } from '@/hooks/useGlobalKeyboard';
import {
    DESKTOP_MAIN_MIN_WIDTH,
    DESKTOP_PRIMARY_NAVIGATION_WIDTH,
    DESKTOP_RIGHT_PANEL_WIDE_DEFAULT_WIDTH,
    DESKTOP_WIDE_MAIN_MIN_WIDTH,
    DESKTOP_WORKSPACE_OUTER_GAP,
    type DesktopPanelSide,
    getDesktopPanelResizeWidth,
    getDesktopRightPanelSessionIdFromPathname,
    getDesktopWorkspacePanelWidths,
    getWideDesktopRightPanelMaxWidth,
    isDesktopRightPanelAvailable,
    isDesktopRightPanelRoute,
} from '@/utils/desktopNavigationLayout';
import { useDesktopSidebarReveal } from './useDesktopSidebarReveal';
import { isRunningOnMac } from '@/utils/platform';

const WIDE_RIGHT_WIDTH_STORAGE_KEY = 'paws.desktopWideRightPanelWidth';

function readStoredWideRightWidth(): number | null {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
    try {
        const raw = window.localStorage?.getItem(WIDE_RIGHT_WIDTH_STORAGE_KEY);
        if (!raw) return null;
        const parsed = Number(raw);
        return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : null;
    } catch {
        return null;
    }
}

function writeStoredWideRightWidth(width: number): void {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    try {
        window.localStorage?.setItem(WIDE_RIGHT_WIDTH_STORAGE_KEY, String(Math.round(width)));
    } catch {
        // Ignore private browsing / quota failures.
    }
}

type ResizeSession = {
    clampedOppositeWidth?: number;
    initialLiveLeftWidth: number;
    initialLiveRightWidth: number;
    mainMinWidth: number;
    moved: boolean;
    oppositePanelVisible: boolean;
    oppositePanelWidth: number;
    rightMaxWidth?: number;
    side: DesktopPanelSide;
    startPointerX: number;
    startWidth: number;
    wideRightPanel: boolean;
    windowWidth: number;
};

export type DesktopRightPanelSessionScope = {
    routeSessionId: string;
    sessionId: string;
    sessionRootId: string;
    focused?: boolean;
};

type RegisteredRightPanelSessionScope = DesktopRightPanelSessionScope & {
    token: symbol;
};

const EMPTY_EXPANDED_SESSION_IDS: readonly string[] = [];

function resolveFallbackSessionRootId(routeSessionId: string): string {
    const sessions = storage?.getState?.()?.sessions;
    if (!sessions) return routeSessionId;
    const direct = sessions[routeSessionId];
    const hint = direct?.metadata?.conversationRootSessionId;
    if (hint) return hint;
    if (direct?.metadata?.conversationActiveSessionId !== undefined) return routeSessionId;
    return resolveConversationRootSessionId(sessions, routeSessionId) ?? routeSessionId;
}

type DesktopWorkspaceLayoutValue = {
    enabled: boolean;
    leftExpandedWidth: number;
    leftVisible: boolean;
    leftPinned: boolean;
    leftMaximumWidth: number;
    /** Width reserved in the layout; hover overlays reserve zero. */
    leftWidth: number;
    rightPanelAvailable: boolean;
    rightExpandedWidth: number;
    rightVisible: boolean;
    rightMaximumWidth: number;
    rightWidth: number;
    wideRightPanel: boolean;
    resizingSide: DesktopPanelSide | null;
    beginPanelResize: (side: DesktopPanelSide, pointerX: number) => void;
    continuePanelResize: (pointerX: number) => void;
    endPanelResize: () => void;
    resizePanelBy: (side: DesktopPanelSide, delta: number) => void;
    resetWideRightPanelWidth: () => void;
    registerRightPanelSessionScope: (scope: DesktopRightPanelSessionScope) => () => void;
    setLeftSidebarHovered: (hovered: boolean) => void;
    setLeftSidebarFocused: (focused: boolean) => void;
    setWideRightPanel: (wide: boolean) => void;
    toggleLeftSidebar: () => void;
    toggleRightSidebar: () => void;
};

const EMPTY_LAYOUT: DesktopWorkspaceLayoutValue = {
    enabled: false,
    leftExpandedWidth: 0,
    leftVisible: false,
    leftPinned: false,
    leftMaximumWidth: 0,
    leftWidth: 0,
    rightPanelAvailable: false,
    rightExpandedWidth: 0,
    rightVisible: false,
    rightMaximumWidth: 0,
    rightWidth: 0,
    wideRightPanel: false,
    resizingSide: null,
    beginPanelResize: () => undefined,
    continuePanelResize: () => undefined,
    endPanelResize: () => undefined,
    resizePanelBy: () => undefined,
    resetWideRightPanelWidth: () => undefined,
    registerRightPanelSessionScope: () => () => undefined,
    setLeftSidebarHovered: () => undefined,
    setLeftSidebarFocused: () => undefined,
    setWideRightPanel: () => undefined,
    toggleLeftSidebar: () => undefined,
    toggleRightSidebar: () => undefined,
};

const DesktopWorkspaceLayoutContext = React.createContext<DesktopWorkspaceLayoutValue>(EMPTY_LAYOUT);

/** Dialog pages have their own content width and must not mount global side panels. */
export function DesktopWorkspaceLayoutIsolation({ children }: { children: React.ReactNode }) {
    return <DesktopWorkspaceLayoutContext.Provider value={EMPTY_LAYOUT}>{children}</DesktopWorkspaceLayoutContext.Provider>;
}

/**
 * Owns the two desktop panel widths so either divider can resize against the
 * same middle-content budget, while only committing the final width to local
 * persistence when the drag ends.
 */
export const DesktopWorkspaceLayoutProvider = React.memo(function DesktopWorkspaceLayoutProvider({
    children,
    enabled,
}: {
    children: React.ReactNode;
    enabled: boolean;
}) {
    const pathname = useDesktopWorkspacePathname();
    const projectWorkspace = pathname === '/projects';
    const [projectSidebarOpen, setProjectSidebarOpen] = React.useState(false);
    React.useEffect(() => { setProjectSidebarOpen(false); }, [projectWorkspace]);
    const { width: windowWidth } = useWindowDimensions();
    // The saved collapsed preference is the inverse of the desktop pin state.
    // Hover/focus reveal stays transient and never changes this preference.
    const [leftCollapsed, setLeftCollapsed] = useLocalSettingMutable('desktopLeftSidebarCollapsed');
    const [globalRightCollapsed, setGlobalRightCollapsed] = useLocalSettingMutable('desktopRightPanelCollapsed');
    const [rawExpandedSessionIds, setExpandedSessionIds] = useLocalSettingMutable('desktopSessionRightPanelExpanded');
    const expandedSessionIds = React.useMemo(
        () => (Array.isArray(rawExpandedSessionIds) ? rawExpandedSessionIds : EMPTY_EXPANDED_SESSION_IDS),
        [rawExpandedSessionIds],
    );
    const expandedSessionIdsRef = React.useRef(expandedSessionIds);
    React.useLayoutEffect(() => {
        expandedSessionIdsRef.current = expandedSessionIds;
    }, [expandedSessionIds]);
    const [registeredSessionScopes, setRegisteredSessionScopes] = React.useState<readonly RegisteredRightPanelSessionScope[]>([]);
    const registerRightPanelSessionScope = React.useCallback((scope: DesktopRightPanelSessionScope) => {
        const token = Symbol('desktop-right-panel-session-scope');
        setRegisteredSessionScopes((current) => [...current, { ...scope, token }]);
        return () => {
            setRegisteredSessionScopes((current) => {
                const next = current.filter((entry) => entry.token !== token);
                return next.length === current.length ? current : next;
            });
        };
    }, []);
    const routeSessionId = getDesktopRightPanelSessionIdFromPathname(pathname);
    const activeSessionRightPanelKey = React.useMemo(() => {
        if (!routeSessionId) return null;
        let fallbackScopeMatch: RegisteredRightPanelSessionScope | null = null;
        for (let i = registeredSessionScopes.length - 1; i >= 0; i -= 1) {
            const scope = registeredSessionScopes[i];
            if (scope.routeSessionId !== routeSessionId && scope.sessionId !== routeSessionId) continue;
            if (scope.focused) return scope.sessionRootId;
            if (!fallbackScopeMatch) fallbackScopeMatch = scope;
        }
        if (fallbackScopeMatch) return fallbackScopeMatch.sessionRootId;
        return resolveFallbackSessionRootId(routeSessionId);
    }, [registeredSessionScopes, routeSessionId]);
    const rightCollapsed = activeSessionRightPanelKey
        ? isDesktopSessionRightPanelCollapsed(expandedSessionIds, activeSessionRightPanelKey)
        : globalRightCollapsed;
    const [storedLeftWidth, setStoredLeftWidth] = useLocalSettingMutable('desktopLeftSidebarWidth');
    const [storedRightWidth, setStoredRightWidth] = useLocalSettingMutable('desktopRightPanelWidth');
    const [liveLeftWidth, setLiveLeftWidth] = React.useState(storedLeftWidth);
    const [liveRightWidth, setLiveRightWidth] = React.useState(storedRightWidth);
    const [wideRightPanel, setWideRightPanel] = React.useState(false);
    const [liveWideRightWidth, setLiveWideRightWidth] = React.useState(() => {
        const persisted = readStoredWideRightWidth();
        if (persisted !== null) return persisted;
        return Math.max(storedRightWidth, DESKTOP_RIGHT_PANEL_WIDE_DEFAULT_WIDTH);
    });
    const [resizingSide, setResizingSide] = React.useState<DesktopPanelSide | null>(null);
    const reveal = useDesktopSidebarReveal(enabled && !projectWorkspace && Platform.OS === 'web', resizingSide === 'left', !leftCollapsed);
    const resizeSessionRef = React.useRef<ResizeSession | null>(null);
    const liveLeftWidthRef = React.useRef(liveLeftWidth);
    const liveRightWidthRef = React.useRef(liveRightWidth);
    const liveWideRightWidthRef = React.useRef(liveWideRightWidth);

    React.useEffect(() => {
        liveLeftWidthRef.current = liveLeftWidth;
    }, [liveLeftWidth]);
    React.useEffect(() => {
        liveRightWidthRef.current = liveRightWidth;
    }, [liveRightWidth]);
    React.useEffect(() => {
        liveWideRightWidthRef.current = liveWideRightWidth;
    }, [liveWideRightWidth]);
    React.useEffect(() => {
        if (!resizeSessionRef.current) setLiveLeftWidth(storedLeftWidth);
    }, [storedLeftWidth]);
    React.useEffect(() => {
        if (!resizeSessionRef.current) setLiveRightWidth(storedRightWidth);
    }, [storedRightWidth]);

    const rightPanelAvailable = enabled
        && isDesktopRightPanelRoute(pathname)
        && isDesktopRightPanelAvailable({
            isTablet: true,
            supportsPersistentPanel: Platform.OS === 'web' || isRunningOnMac(),
            windowWidth,
        });
    const reservedWidth = enabled && Platform.OS === 'web' ? DESKTOP_PRIMARY_NAVIGATION_WIDTH + 2 * DESKTOP_WORKSPACE_OUTER_GAP : 0;
    const layoutWindowWidth = Math.max(0, windowWidth - reservedWidth);
    const effectiveMainMinWidth = wideRightPanel ? DESKTOP_WIDE_MAIN_MIN_WIDTH : DESKTOP_MAIN_MIN_WIDTH;
    const rightMaxWidth = wideRightPanel ? getWideDesktopRightPanelMaxWidth(layoutWindowWidth, effectiveMainMinWidth) : undefined;
    const effectiveRightRequestedWidth = wideRightPanel ? liveWideRightWidth : liveRightWidth;
    const leftVisible = enabled && (projectWorkspace ? projectSidebarOpen : Platform.OS === 'web' ? reveal.visible : !leftCollapsed);
    const leftPinned = enabled && !projectWorkspace && !leftCollapsed;
    const leftOccupiesSpace = Platform.OS === 'web' ? leftPinned : leftVisible;
    const rightVisible = rightPanelAvailable && !rightCollapsed;
    const leftReservesRightSpace = rightVisible && (Platform.OS !== 'web' || leftPinned);
    const panelWidths = React.useMemo(() => getDesktopWorkspacePanelWidths({
        leftVisible: leftOccupiesSpace,
        mainMinWidth: effectiveMainMinWidth,
        requestedLeftWidth: liveLeftWidth,
        requestedRightWidth: effectiveRightRequestedWidth,
        reservedWidth,
        rightMaxWidth,
        rightVisible,
        windowWidth,
    }), [effectiveMainMinWidth, leftOccupiesSpace, liveLeftWidth, effectiveRightRequestedWidth, reservedWidth, rightMaxWidth, rightVisible, windowWidth]);
    const leftExpandedWidth = React.useMemo(() => enabled
        ? getDesktopWorkspacePanelWidths({
            leftVisible: true,
            mainMinWidth: effectiveMainMinWidth,
            requestedLeftWidth: liveLeftWidth,
            requestedRightWidth: effectiveRightRequestedWidth,
            reservedWidth,
            rightMaxWidth,
            rightVisible: leftReservesRightSpace,
            windowWidth,
        }).left
        : 0, [effectiveMainMinWidth, enabled, liveLeftWidth, effectiveRightRequestedWidth, reservedWidth, rightMaxWidth, leftReservesRightSpace, windowWidth]);
    const rightExpandedWidth = React.useMemo(() => rightPanelAvailable
        ? getDesktopWorkspacePanelWidths({
            leftVisible: leftOccupiesSpace,
            mainMinWidth: effectiveMainMinWidth,
            requestedLeftWidth: liveLeftWidth,
            requestedRightWidth: effectiveRightRequestedWidth,
            reservedWidth,
            rightMaxWidth,
            rightVisible: true,
            windowWidth,
        }).right
        : 0, [effectiveMainMinWidth, leftOccupiesSpace, liveLeftWidth, effectiveRightRequestedWidth, reservedWidth, rightMaxWidth, rightPanelAvailable, windowWidth]);
    const leftMaximumWidth = getDesktopPanelResizeWidth({
        desiredWidth: Number.MAX_SAFE_INTEGER,
        mainMinWidth: effectiveMainMinWidth,
        oppositePanelVisible: leftReservesRightSpace,
        oppositePanelWidth: panelWidths.right,
        side: 'left',
        windowWidth: layoutWindowWidth,
    });
    const rightMaximumWidth = getDesktopPanelResizeWidth({
        desiredWidth: Number.MAX_SAFE_INTEGER,
        mainMinWidth: effectiveMainMinWidth,
        oppositePanelVisible: leftOccupiesSpace,
        oppositePanelWidth: panelWidths.left,
        rightMaxWidth,
        side: 'right',
        windowWidth: layoutWindowWidth,
    });

    const endPanelResize = React.useCallback(() => {
        const session = resizeSessionRef.current;
        if (!session) return;
        resizeSessionRef.current = null;
        setResizingSide(null);
        // Zero-motion click/release must restore the pre-press requested widths and
        // never persist a compressed opposite width without an actual drag (V2R2-P2-1).
        if (!session.moved) {
            if (liveLeftWidthRef.current !== session.initialLiveLeftWidth) {
                liveLeftWidthRef.current = session.initialLiveLeftWidth;
                setLiveLeftWidth(session.initialLiveLeftWidth);
            }
            if (session.wideRightPanel) {
                if (liveWideRightWidthRef.current !== session.initialLiveRightWidth) {
                    liveWideRightWidthRef.current = session.initialLiveRightWidth;
                    setLiveWideRightWidth(session.initialLiveRightWidth);
                }
            } else if (liveRightWidthRef.current !== session.initialLiveRightWidth) {
                liveRightWidthRef.current = session.initialLiveRightWidth;
                setLiveRightWidth(session.initialLiveRightWidth);
            }
            return;
        }
        if (session.side === 'left') {
            setStoredLeftWidth(liveLeftWidthRef.current);
            if (session.clampedOppositeWidth !== undefined) {
                if (session.wideRightPanel) writeStoredWideRightWidth(session.clampedOppositeWidth);
                else setStoredRightWidth(session.clampedOppositeWidth);
            }
        } else if (session.wideRightPanel) {
            writeStoredWideRightWidth(liveWideRightWidthRef.current);
            if (session.clampedOppositeWidth !== undefined) {
                setStoredLeftWidth(session.clampedOppositeWidth);
            }
        } else {
            setStoredRightWidth(liveRightWidthRef.current);
            if (session.clampedOppositeWidth !== undefined) {
                setStoredLeftWidth(session.clampedOppositeWidth);
            }
        }
    }, [setStoredLeftWidth, setStoredRightWidth]);

    const toggleLeftSidebar = React.useCallback(() => {
        if (!enabled) return;
        if (projectWorkspace) {
            setProjectSidebarOpen(value => !value);
            return;
        }
        if (Platform.OS === 'web' && !leftCollapsed) {
            if (resizingSide === 'left') endPanelResize();
            reveal.dismiss();
        }
        setLeftCollapsed(!leftCollapsed);
    }, [enabled, endPanelResize, leftCollapsed, resizingSide, setLeftCollapsed, reveal.dismiss, projectWorkspace]);
    const toggleRightSidebar = React.useCallback(() => {
        if (!rightPanelAvailable) return;
        if (closeTemporaryConversationPanel()) return;
        if (activeSessionRightPanelKey) {
            const liveExpanded = storage?.getState?.()?.localSettings?.desktopSessionRightPanelExpanded;
            const base = Array.isArray(liveExpanded) ? liveExpanded : expandedSessionIdsRef.current;
            const currentCollapsed = isDesktopSessionRightPanelCollapsed(base, activeSessionRightPanelKey);
            const nextExpanded = updateDesktopSessionRightPanelExpanded(
                base,
                activeSessionRightPanelKey,
                !currentCollapsed,
            );
            if (nextExpanded !== base) {
                expandedSessionIdsRef.current = nextExpanded;
                setExpandedSessionIds(nextExpanded);
            }
            return;
        }
        setGlobalRightCollapsed(!globalRightCollapsed);
    }, [
        activeSessionRightPanelKey,
        globalRightCollapsed,
        rightPanelAvailable,
        setExpandedSessionIds,
        setGlobalRightCollapsed,
    ]);

    useGlobalKeyboard(undefined, {
        onToggleLeftSidebar: enabled ? toggleLeftSidebar : undefined,
        onToggleRightSidebar: rightPanelAvailable ? toggleRightSidebar : undefined,
    });

    const beginPanelResize = React.useCallback((side: DesktopPanelSide, pointerX: number) => {
        const sideVisible = side === 'left' ? leftVisible : rightVisible;
        if (!enabled || !sideVisible || resizeSessionRef.current) return;
        const oppositePanelVisible = side === 'left' ? leftReservesRightSpace : leftOccupiesSpace;
        const oppositePanelWidth = side === 'left' ? panelWidths.right : panelWidths.left;
        const startWidth = side === 'left' ? leftExpandedWidth : panelWidths.right;
        const initialLiveLeftWidth = liveLeftWidthRef.current;
        const initialLiveRightWidth = wideRightPanel ? liveWideRightWidthRef.current : liveRightWidthRef.current;
        // Freeze BOTH the active panel and any compressed opposite panel to their actual
        // displayed widths together on pointerdown so pressing the divider never shifts
        // the layout before pointer motion, while a zero-motion release restores originals (V2R1-P2-4, V2R2-P2-1).
        let clampedOppositeWidth: number | undefined;
        if (side === 'right') {
            if (oppositePanelVisible && oppositePanelWidth < initialLiveLeftWidth) {
                clampedOppositeWidth = oppositePanelWidth;
                liveLeftWidthRef.current = oppositePanelWidth;
                setLiveLeftWidth(oppositePanelWidth);
            }
            if (startWidth < initialLiveRightWidth) {
                if (wideRightPanel) {
                    liveWideRightWidthRef.current = startWidth;
                    setLiveWideRightWidth(startWidth);
                } else {
                    liveRightWidthRef.current = startWidth;
                    setLiveRightWidth(startWidth);
                }
            }
        } else {
            if (oppositePanelVisible && oppositePanelWidth < initialLiveRightWidth) {
                clampedOppositeWidth = oppositePanelWidth;
                if (wideRightPanel) {
                    liveWideRightWidthRef.current = oppositePanelWidth;
                    setLiveWideRightWidth(oppositePanelWidth);
                } else {
                    liveRightWidthRef.current = oppositePanelWidth;
                    setLiveRightWidth(oppositePanelWidth);
                }
            }
            if (startWidth < initialLiveLeftWidth) {
                liveLeftWidthRef.current = startWidth;
                setLiveLeftWidth(startWidth);
            }
        }
        resizeSessionRef.current = {
            clampedOppositeWidth,
            initialLiveLeftWidth,
            initialLiveRightWidth,
            mainMinWidth: effectiveMainMinWidth,
            moved: false,
            oppositePanelVisible,
            oppositePanelWidth,
            rightMaxWidth: side === 'right' ? rightMaxWidth : undefined,
            side,
            startPointerX: pointerX,
            startWidth,
            wideRightPanel,
            windowWidth: layoutWindowWidth,
        };
        setResizingSide(side);
    }, [effectiveMainMinWidth, enabled, layoutWindowWidth, leftVisible, leftOccupiesSpace, leftReservesRightSpace, leftExpandedWidth, panelWidths.left, panelWidths.right, rightMaxWidth, rightVisible, wideRightPanel]);

    const continuePanelResize = React.useCallback((pointerX: number) => {
        const session = resizeSessionRef.current;
        if (!session) return;
        const pointerDelta = pointerX - session.startPointerX;
        if (pointerDelta === 0 && !session.moved) return;
        session.moved = true;
        const desiredWidth = session.startWidth + (session.side === 'left' ? pointerDelta : -pointerDelta);
        const nextWidth = getDesktopPanelResizeWidth({
            desiredWidth,
            mainMinWidth: session.mainMinWidth,
            oppositePanelVisible: session.oppositePanelVisible,
            oppositePanelWidth: session.oppositePanelWidth,
            rightMaxWidth: session.rightMaxWidth,
            side: session.side,
            windowWidth: session.windowWidth,
        });
        if (session.side === 'left') {
            liveLeftWidthRef.current = nextWidth;
            setLiveLeftWidth(nextWidth);
        } else if (session.wideRightPanel) {
            liveWideRightWidthRef.current = nextWidth;
            setLiveWideRightWidth(nextWidth);
        } else {
            liveRightWidthRef.current = nextWidth;
            setLiveRightWidth(nextWidth);
        }
    }, []);

    const resizePanelBy = React.useCallback((side: DesktopPanelSide, delta: number) => {
        const sideVisible = side === 'left' ? leftVisible : rightVisible;
        if (!enabled || !sideVisible) return;
        const currentWidth = side === 'left' ? leftExpandedWidth : panelWidths.right;
        const oppositePanelVisible = side === 'left' ? leftReservesRightSpace : leftOccupiesSpace;
        const oppositePanelWidth = side === 'left' ? panelWidths.right : panelWidths.left;
        const nextWidth = getDesktopPanelResizeWidth({
            desiredWidth: currentWidth + delta,
            mainMinWidth: effectiveMainMinWidth,
            oppositePanelVisible,
            oppositePanelWidth,
            rightMaxWidth: side === 'right' ? rightMaxWidth : undefined,
            side,
            windowWidth: layoutWindowWidth,
        });
        if (side === 'left') {
            if (oppositePanelVisible && oppositePanelWidth < (wideRightPanel ? liveWideRightWidthRef.current : liveRightWidthRef.current)) {
                if (wideRightPanel) {
                    liveWideRightWidthRef.current = oppositePanelWidth;
                    setLiveWideRightWidth(oppositePanelWidth);
                    writeStoredWideRightWidth(oppositePanelWidth);
                } else {
                    liveRightWidthRef.current = oppositePanelWidth;
                    setLiveRightWidth(oppositePanelWidth);
                    setStoredRightWidth(oppositePanelWidth);
                }
            }
            liveLeftWidthRef.current = nextWidth;
            setLiveLeftWidth(nextWidth);
            setStoredLeftWidth(nextWidth);
        } else if (wideRightPanel) {
            if (oppositePanelVisible && oppositePanelWidth < liveLeftWidthRef.current) {
                liveLeftWidthRef.current = oppositePanelWidth;
                setLiveLeftWidth(oppositePanelWidth);
                setStoredLeftWidth(oppositePanelWidth);
            }
            liveWideRightWidthRef.current = nextWidth;
            setLiveWideRightWidth(nextWidth);
            writeStoredWideRightWidth(nextWidth);
        } else {
            if (oppositePanelVisible && oppositePanelWidth < liveLeftWidthRef.current) {
                liveLeftWidthRef.current = oppositePanelWidth;
                setLiveLeftWidth(oppositePanelWidth);
                setStoredLeftWidth(oppositePanelWidth);
            }
            liveRightWidthRef.current = nextWidth;
            setLiveRightWidth(nextWidth);
            setStoredRightWidth(nextWidth);
        }
    }, [
        effectiveMainMinWidth,
        enabled,
        layoutWindowWidth,
        leftVisible,
        leftOccupiesSpace,
        leftReservesRightSpace,
        leftExpandedWidth,
        panelWidths.left,
        panelWidths.right,
        rightMaxWidth,
        rightVisible,
        setStoredLeftWidth,
        setStoredRightWidth,
        wideRightPanel,
    ]);

    const resetWideRightPanelWidth = React.useCallback(() => {
        if (!enabled || !rightVisible || !wideRightPanel) return;
        // Hold the actual displayed left width and account for the Web outer gap inside
        // desktopPanelWeb (paddingLeft = DESKTOP_WORKSPACE_OUTER_GAP) so Main and Right
        // card widths match 50/50 even on compressed viewports (V2R1-P2-4).
        const actualLeft = leftOccupiesSpace ? panelWidths.left : 0;
        const stageWidth = Math.max(0, layoutWindowWidth - actualLeft);
        const visualGap = Platform.OS === 'web' ? DESKTOP_WORKSPACE_OUTER_GAP : 0;
        const halfWidth = getDesktopPanelResizeWidth({
            desiredWidth: Math.round((stageWidth + visualGap) / 2),
            mainMinWidth: DESKTOP_WIDE_MAIN_MIN_WIDTH,
            oppositePanelVisible: leftOccupiesSpace,
            oppositePanelWidth: actualLeft,
            rightMaxWidth,
            side: 'right',
            windowWidth: layoutWindowWidth,
        });
        if (leftOccupiesSpace && actualLeft < liveLeftWidthRef.current) {
            liveLeftWidthRef.current = actualLeft;
            setLiveLeftWidth(actualLeft);
            setStoredLeftWidth(actualLeft);
        }
        liveWideRightWidthRef.current = halfWidth;
        setLiveWideRightWidth(halfWidth);
        writeStoredWideRightWidth(halfWidth);
    }, [enabled, layoutWindowWidth, leftOccupiesSpace, panelWidths.left, rightMaxWidth, rightVisible, setStoredLeftWidth, wideRightPanel]);

    React.useEffect(() => {
        if (Platform.OS !== 'web' || !resizingSide || typeof document === 'undefined') return;
        const previousCursor = document.body.style.cursor;
        const previousUserSelect = document.body.style.userSelect;
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
        return () => {
            document.body.style.cursor = previousCursor;
            document.body.style.userSelect = previousUserSelect;
        };
    }, [resizingSide]);

    const value = React.useMemo<DesktopWorkspaceLayoutValue>(() => ({
        enabled,
        leftExpandedWidth,
        leftVisible,
        leftPinned,
        leftMaximumWidth,
        leftWidth: panelWidths.left,
        rightPanelAvailable,
        rightExpandedWidth,
        rightVisible,
        rightMaximumWidth,
        rightWidth: panelWidths.right,
        wideRightPanel,
        resizingSide,
        beginPanelResize,
        continuePanelResize,
        endPanelResize,
        resizePanelBy,
        resetWideRightPanelWidth,
        registerRightPanelSessionScope,
        setLeftSidebarHovered: reveal.setHovered,
        setLeftSidebarFocused: reveal.setFocused,
        setWideRightPanel,
        toggleLeftSidebar,
        toggleRightSidebar,
    }), [
        beginPanelResize,
        continuePanelResize,
        enabled,
        endPanelResize,
        leftVisible,
        leftPinned,
        leftMaximumWidth,
        leftExpandedWidth,
        panelWidths.left,
        panelWidths.right,
        resizingSide,
        rightPanelAvailable,
        rightExpandedWidth,
        resizePanelBy,
        resetWideRightPanelWidth,
        registerRightPanelSessionScope,
        rightVisible,
        rightMaximumWidth,
        wideRightPanel,
        toggleLeftSidebar,
        toggleRightSidebar,
    ]);

    return (
        <DesktopWorkspaceLayoutContext.Provider value={value}>
            {children}
        </DesktopWorkspaceLayoutContext.Provider>
    );
});

export function useDesktopWorkspaceLayout(): DesktopWorkspaceLayoutValue {
    return React.useContext(DesktopWorkspaceLayoutContext);
}
