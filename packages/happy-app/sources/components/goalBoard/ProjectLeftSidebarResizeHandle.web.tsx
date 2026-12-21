import * as React from 'react';
import { useWindowDimensions } from 'react-native';
import { useUnistyles } from 'react-native-unistyles';
import { t } from '@/text';
import { projectPanelGap } from './projectWorkspaceLayout';

export const GOAL_LEFT_SIDEBAR_DEFAULT_WIDTH = 282;
export const GOAL_LEFT_SIDEBAR_MIN_WIDTH = 240;
export const GOAL_LEFT_SIDEBAR_MAX_WIDTH = 440;
const STORAGE_KEY = 'paws-goal-left-sidebar-width-v1';

export function resolveGoalLeftSidebarMaxWidth(viewportWidth?: number): number {
    if (!viewportWidth || !Number.isFinite(viewportWidth) || viewportWidth <= 0) {
        return GOAL_LEFT_SIDEBAR_MAX_WIDTH;
    }
    return Math.round(Math.min(GOAL_LEFT_SIDEBAR_MAX_WIDTH, Math.max(GOAL_LEFT_SIDEBAR_MIN_WIDTH, viewportWidth * 0.34)));
}

export function clampGoalLeftSidebarWidth(value: number, maxWidth = GOAL_LEFT_SIDEBAR_MAX_WIDTH): number {
    if (!Number.isFinite(value)) return GOAL_LEFT_SIDEBAR_DEFAULT_WIDTH;
    const effectiveMax = Math.max(GOAL_LEFT_SIDEBAR_MIN_WIDTH, Math.min(GOAL_LEFT_SIDEBAR_MAX_WIDTH, maxWidth));
    return Math.round(Math.min(effectiveMax, Math.max(GOAL_LEFT_SIDEBAR_MIN_WIDTH, value)));
}

export function loadGoalLeftSidebarWidth(): number {
    if (typeof window === 'undefined') return GOAL_LEFT_SIDEBAR_DEFAULT_WIDTH;
    try {
        const raw = window.localStorage?.getItem(STORAGE_KEY);
        if (!raw) return GOAL_LEFT_SIDEBAR_DEFAULT_WIDTH;
        const parsed = Number(raw);
        return Number.isFinite(parsed) ? clampGoalLeftSidebarWidth(parsed) : GOAL_LEFT_SIDEBAR_DEFAULT_WIDTH;
    } catch {
        return GOAL_LEFT_SIDEBAR_DEFAULT_WIDTH;
    }
}

export function saveGoalLeftSidebarWidth(width: number): void {
    if (typeof window === 'undefined') return;
    try {
        window.localStorage?.setItem(STORAGE_KEY, String(clampGoalLeftSidebarWidth(width)));
    } catch {
        // Ignore storage quota or private-mode errors.
    }
}

export function ProjectLeftSidebarResizeHandle({
    width,
    onWidthChange,
}: {
    width: number;
    onWidthChange: (width: number) => void;
}) {
    const { theme } = useUnistyles();
    const { width: viewportWidth } = useWindowDimensions();
    const maxWidth = resolveGoalLeftSidebarMaxWidth(viewportWidth);
    const startRef = React.useRef<{ x: number; width: number; pointerId: number } | null>(null);
    const latestWidthRef = React.useRef<number>(width);
    latestWidthRef.current = width;
    const usingWindowFallbackRef = React.useRef(false);
    const windowCleanupRef = React.useRef<(() => void) | null>(null);
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    const [dragging, setDragging] = React.useState(false);

    const label = t('desktopWorkspace.resizePanel', { panel: t('projectGoals.allProjects') });

    const releaseFallbackListeners = React.useCallback(() => {
        windowCleanupRef.current?.();
        windowCleanupRef.current = null;
        usingWindowFallbackRef.current = false;
    }, []);

    const applyWidth = React.useCallback(
        (next: number, persist = false) => {
            const clamped = clampGoalLeftSidebarWidth(next, maxWidth);
            latestWidthRef.current = clamped;
            onWidthChange(clamped);
            if (persist) saveGoalLeftSidebarWidth(clamped);
        },
        [maxWidth, onWidthChange],
    );

    const endDrag = React.useCallback(() => {
        if (startRef.current !== null) {
            saveGoalLeftSidebarWidth(latestWidthRef.current);
        }
        startRef.current = null;
        releaseFallbackListeners();
        setDragging(false);
    }, [releaseFallbackListeners]);

    React.useEffect(() => () => {
        releaseFallbackListeners();
    }, [releaseFallbackListeners]);

    React.useEffect(() => {
        if (!dragging || typeof document === 'undefined' || typeof window === 'undefined') return;
        const { cursor, userSelect } = document.body.style;
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
        window.addEventListener('blur', endDrag);
        return () => {
            document.body.style.cursor = cursor;
            document.body.style.userSelect = userSelect;
            window.removeEventListener('blur', endDrag);
        };
    }, [dragging, endDrag]);

    return React.createElement(
        'div',
        {
            role: 'separator',
            tabIndex: 0,
            'aria-label': label,
            title: label,
            'aria-orientation': 'vertical',
            'aria-valuemin': GOAL_LEFT_SIDEBAR_MIN_WIDTH,
            'aria-valuemax': maxWidth,
            'aria-valuenow': width,
            'data-testid': 'project-left-sidebar-resize-handle',
            onPointerEnter: () => setHovered(true),
            onPointerLeave: () => setHovered(false),
            onFocus: () => setFocused(true),
            onBlur: () => setFocused(false),
            onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
                if (event.button !== 0 || event.isPrimary === false) return;
                event.preventDefault();
                event.stopPropagation();
                releaseFallbackListeners();
                event.currentTarget.focus();
                const rectWidth = event.currentTarget.previousElementSibling?.getBoundingClientRect().width;
                const renderedWidth = rectWidth && rectWidth > 0 ? rectWidth : width;
                const pointerId = event.pointerId;
                startRef.current = { x: event.clientX, width: renderedWidth, pointerId };
                let captured = false;
                try {
                    if (typeof event.currentTarget.setPointerCapture === 'function') {
                        event.currentTarget.setPointerCapture(pointerId);
                        captured = typeof event.currentTarget.hasPointerCapture === 'function'
                            ? event.currentTarget.hasPointerCapture(pointerId)
                            : true;
                    }
                } catch {
                    captured = false;
                }
                if (!captured && typeof window !== 'undefined') {
                    usingWindowFallbackRef.current = true;
                    const onWindowMove = (nativeEvent: PointerEvent) => {
                        const active = startRef.current;
                        if (active?.pointerId === nativeEvent.pointerId) {
                            applyWidth(active.width + nativeEvent.clientX - active.x, false);
                        }
                    };
                    const onWindowEnd = (nativeEvent: Event) => {
                        if (nativeEvent.type !== 'blur' && (nativeEvent as PointerEvent).pointerId !== pointerId) return;
                        endDrag();
                    };
                    window.addEventListener('pointermove', onWindowMove);
                    window.addEventListener('pointerup', onWindowEnd);
                    window.addEventListener('pointercancel', onWindowEnd);
                    window.addEventListener('blur', onWindowEnd);
                    windowCleanupRef.current = () => {
                        window.removeEventListener('pointermove', onWindowMove);
                        window.removeEventListener('pointerup', onWindowEnd);
                        window.removeEventListener('pointercancel', onWindowEnd);
                        window.removeEventListener('blur', onWindowEnd);
                    };
                }
                setDragging(true);
            },
            onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => {
                if (usingWindowFallbackRef.current) return;
                const active = startRef.current;
                if (active?.pointerId === event.pointerId) {
                    applyWidth(active.width + event.clientX - active.x, false);
                }
            },
            onPointerUp: (event: React.PointerEvent<HTMLDivElement>) => {
                const active = startRef.current;
                if (active?.pointerId !== event.pointerId) return;
                applyWidth(active.width + event.clientX - active.x, true);
                endDrag();
                try {
                    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
                        event.currentTarget.releasePointerCapture?.(event.pointerId);
                    }
                } catch {
                    // Ignore capture release errors on detach.
                }
            },
            onPointerCancel: (event: React.PointerEvent<HTMLDivElement>) => {
                if (startRef.current?.pointerId === event.pointerId) endDrag();
            },
            onLostPointerCapture: (event: React.PointerEvent<HTMLDivElement>) => {
                if (startRef.current?.pointerId === event.pointerId) endDrag();
            },
            onDoubleClick: () => applyWidth(GOAL_LEFT_SIDEBAR_DEFAULT_WIDTH, true),
            onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
                if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                event.preventDefault();
                event.stopPropagation();
                applyWidth(
                    event.key === 'Home'
                        ? GOAL_LEFT_SIDEBAR_MIN_WIDTH
                        : event.key === 'End'
                            ? maxWidth
                            : width + (event.key === 'ArrowLeft' ? -16 : 16),
                    true,
                );
            },
            style: {
                width: projectPanelGap,
                flexShrink: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'col-resize',
                touchAction: 'none',
                outline: 'none',
                userSelect: 'none',
            } as React.CSSProperties,
        },
        React.createElement('div', {
            'aria-hidden': true,
            style: {
                width: 2,
                alignSelf: 'stretch',
                borderRadius: 1,
                backgroundColor: hovered || focused || dragging ? theme.colors.textLink : 'transparent',
                pointerEvents: 'none',
                transition: 'background-color 120ms ease',
            } as React.CSSProperties,
        }),
    );
}
