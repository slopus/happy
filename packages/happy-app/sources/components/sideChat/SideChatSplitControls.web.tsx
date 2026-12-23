import * as React from 'react';
import { useUnistyles } from 'react-native-unistyles';
import { t } from '@/text';
import {
    SPLIT_DEFAULT_GAP,
    clampSplitRatio,
    resolveEffectiveDropZone,
    type SplitDividerRect,
    type SplitDropZone,
    type SplitLeafRect,
    type SplitPaneNode,
} from './splitPaneTree';
import {
    registerSplitPaneDropZone,
    type SplitTabDragPayload,
} from './splitTabDrag';

/** Crisp vector icon for horizontal (左右分屏) split action — uses currentColor, zero hardcoded hex. */
export function SplitHorizontalIcon({ size = 14 }: { size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <rect x="1.5" y="2.5" width="13" height="11" rx="2" stroke="currentColor" strokeWidth="1.35" />
            <line x1="8" y1="2.5" x2="8" y2="13.5" stroke="currentColor" strokeWidth="1.35" />
        </svg>
    );
}

/** Crisp vector icon for vertical (上下分屏) split action — uses currentColor, zero hardcoded hex. */
export function SplitVerticalIcon({ size = 14 }: { size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <rect x="1.5" y="2.5" width="13" height="11" rx="2" stroke="currentColor" strokeWidth="1.35" />
            <line x1="1.5" y1="8" x2="14.5" y2="8" stroke="currentColor" strokeWidth="1.35" />
        </svg>
    );
}

/** Crisp vector icon for pane maximize action — matches optical weight of split icons. */
export function MaximizePaneIcon({ size = 15 }: { size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M9.5 2.5H13.5V6.5" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M13.25 2.75L9.25 6.75" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
            <path d="M6.5 13.5H2.5V9.5" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M2.75 13.25L6.75 9.25" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
        </svg>
    );
}

/** Crisp vector icon for pane restore (unmaximize) action — matches optical weight of split icons. */
export function RestorePaneIcon({ size = 15 }: { size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M13.25 2.75L9.25 6.75" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
            <path d="M9.25 3.25V6.75H12.75" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M2.75 13.25L6.75 9.25" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
            <path d="M6.75 12.75V9.25H3.25" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}

/** Crisp vector icon for collapsing the split workspace back to single-pane Main Chat. */
export function CollapseSplitIcon({ size = 15 }: { size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M6.25 3.5L10.75 8L6.25 12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}

/** Crisp vector icon for temporarily widening/restoring a strip column. */
export function WidenPaneIcon({ size = 14 }: { size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <rect x="1.5" y="2.5" width="13" height="11" rx="2" stroke="currentColor" strokeWidth="1.35" />
            <path d="M5 8H11M5 8L6.75 6.25M5 8L6.75 9.75M11 8L9.25 6.25M11 8L9.25 9.75" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}

/** Crisp vector icon for pinning/unpinning Main Chat on the left of the strip. */
export function PinPaneIcon({ size = 14 }: { size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M5.5 2.5H10.5L9.5 7L12 9.5H4L6.5 7L5.5 2.5Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
            <path d="M8 9.5V14" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
        </svg>
    );
}

/** Crisp vector icon representing Horizontal Scrollable Strip layout. */
export function HorizontalStripIcon({ size = 14 }: { size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <rect x="1.5" y="2.5" width="4" height="9" rx="1.2" stroke="currentColor" strokeWidth="1.3" />
            <rect x="6.75" y="2.5" width="4" height="9" rx="1.2" stroke="currentColor" strokeWidth="1.3" />
            <path d="M12.25 3.7C12.25 3.04 12.79 2.5 13.45 2.5H14.5V11.5H13.45C12.79 11.5 12.25 10.96 12.25 10.3V3.7Z" stroke="currentColor" strokeWidth="1.3" />
            <line x1="2.5" y1="13.75" x2="10.5" y2="13.75" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
    );
}

/** Crisp vector icon representing Free Split Grid layout. */
export function GridSplitIcon({ size = 14 }: { size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <rect x="1.5" y="2.5" width="13" height="11" rx="2" stroke="currentColor" strokeWidth="1.35" />
            <line x1="8" y1="2.5" x2="8" y2="13.5" stroke="currentColor" strokeWidth="1.3" />
            <line x1="8" y1="8" x2="14.5" y2="8" stroke="currentColor" strokeWidth="1.3" />
        </svg>
    );
}

/** Crisp vector icon for strip settings popover trigger. */
export function SlidersIcon({ size = 14 }: { size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M2.5 4.5H13.5M2.5 8H13.5M2.5 11.5H13.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
            <circle cx="5.5" cy="4.5" r="1.5" fill="currentColor" />
            <circle cx="10.5" cy="8" r="1.5" fill="currentColor" />
            <circle cx="6.5" cy="11.5" r="1.5" fill="currentColor" />
        </svg>
    );
}

export function ChevronLeftIcon({ size = 14 }: { size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M9.75 3.5L5.25 8L9.75 12.5" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}

export function ChevronRightIcon({ size = 14 }: { size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M6.25 3.5L10.75 8L6.25 12.5" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}

export const SplitStageDivider = React.memo(function SplitStageDivider({
    divider,
    onResize,
    onReset,
}: {
    divider: SplitDividerRect;
    onResize: (splitId: string, ratio: number, persist: boolean) => void;
    onReset: (splitId: string) => void;
}) {
    const { theme } = useUnistyles();
    const c = theme.colors;
    const [hovered, setHovered] = React.useState(false);
    const [dragging, setDragging] = React.useState(false);
    const [focused, setFocused] = React.useState(false);

    const activePointerIdRef = React.useRef<number | null>(null);
    const startOriginRef = React.useRef<{
        pointerPos: number;
        startRatio: number;
        usableSpan: number;
        moved: boolean;
        latestRatio: number;
    } | null>(null);
    const fallbackCleanupRef = React.useRef<(() => void) | null>(null);

    const isHorizontalSplit = divider.direction === 'horizontal';

    const releaseFallback = React.useCallback(() => {
        fallbackCleanupRef.current?.();
        fallbackCleanupRef.current = null;
    }, []);

    React.useEffect(() => () => {
        releaseFallback();
        activePointerIdRef.current = null;
        startOriginRef.current = null;
    }, [releaseFallback]);

    const applyClientPosition = React.useCallback((clientPos: number) => {
        if (!divider.resizable) return;
        const session = startOriginRef.current;
        if (!session || session.usableSpan <= 0) return;
        const delta = clientPos - session.pointerPos;
        if (delta === 0 && !session.moved) return;
        session.moved = true;
        const rawNext = clampSplitRatio(session.startRatio + delta / session.usableSpan);
        const boundedNext = Math.max(divider.minRatio, Math.min(divider.maxRatio, rawNext));
        session.latestRatio = boundedNext;
        onResize(divider.splitId, boundedNext, false);
    }, [divider.maxRatio, divider.minRatio, divider.resizable, divider.splitId, onResize]);

    const finishDrag = React.useCallback((target?: HTMLDivElement | null, pointerId?: number) => {
        if (activePointerIdRef.current === null) return;
        if (pointerId !== undefined && activePointerIdRef.current !== pointerId) return;
        const capturedId = activePointerIdRef.current;
        const session = startOriginRef.current;
        activePointerIdRef.current = null;
        startOriginRef.current = null;
        releaseFallback();
        setDragging(false);
        try {
            if (target?.hasPointerCapture?.(capturedId)) {
                target.releasePointerCapture?.(capturedId);
            }
        } catch {
            // Ignore detach release errors.
        }
        if (session?.moved && divider.resizable) {
            onResize(divider.splitId, session.latestRatio, true);
        }
    }, [divider.resizable, divider.splitId, onResize, releaseFallback]);

    const handlePointerDown = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
        if (!divider.resizable) return;
        if (event.isPrimary === false) return;
        if (activePointerIdRef.current !== null) return;
        if (event.button !== 0 && event.pointerType === 'mouse') return;
        event.preventDefault();
        event.stopPropagation();

        const usableSpan = isHorizontalSplit
            ? Math.max(1, divider.branchWidth - SPLIT_DEFAULT_GAP)
            : Math.max(1, divider.branchHeight - SPLIT_DEFAULT_GAP);
        const startPos = isHorizontalSplit ? event.clientX : event.clientY;
        const pointerId = event.pointerId;
        activePointerIdRef.current = pointerId;
        startOriginRef.current = {
            pointerPos: startPos,
            startRatio: divider.ratio,
            usableSpan,
            moved: false,
            latestRatio: divider.ratio,
        };
        setDragging(true);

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
            const onWinMove = (nativeEvent: PointerEvent) => {
                if (activePointerIdRef.current !== nativeEvent.pointerId) return;
                applyClientPosition(isHorizontalSplit ? nativeEvent.clientX : nativeEvent.clientY);
            };
            const onWinEnd = (nativeEvent: Event) => {
                if (nativeEvent.type !== 'blur' && (nativeEvent as PointerEvent).pointerId !== pointerId) return;
                finishDrag(null, pointerId);
            };
            window.addEventListener('pointermove', onWinMove);
            window.addEventListener('pointerup', onWinEnd);
            window.addEventListener('pointercancel', onWinEnd);
            window.addEventListener('blur', onWinEnd);
            fallbackCleanupRef.current = () => {
                window.removeEventListener('pointermove', onWinMove);
                window.removeEventListener('pointerup', onWinEnd);
                window.removeEventListener('pointercancel', onWinEnd);
                window.removeEventListener('blur', onWinEnd);
            };
        }
    }, [applyClientPosition, divider.branchHeight, divider.branchWidth, divider.ratio, divider.resizable, finishDrag, isHorizontalSplit]);

    const handlePointerMove = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
        if (activePointerIdRef.current !== event.pointerId) return;
        applyClientPosition(isHorizontalSplit ? event.clientX : event.clientY);
    }, [applyClientPosition, isHorizontalSplit]);

    const handleKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
        if (!divider.resizable) return;
        const step = 0.04;
        let next: number | null = null;
        if (isHorizontalSplit) {
            if (event.key === 'ArrowLeft') next = divider.ratio - step;
            else if (event.key === 'ArrowRight') next = divider.ratio + step;
        } else {
            if (event.key === 'ArrowUp') next = divider.ratio - step;
            else if (event.key === 'ArrowDown') next = divider.ratio + step;
        }
        if (event.key === 'Home') next = divider.minRatio;
        if (event.key === 'End') next = divider.maxRatio;
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onReset(divider.splitId);
            return;
        }
        if (next === null) return;
        event.preventDefault();
        event.stopPropagation();
        const bounded = Math.max(divider.minRatio, Math.min(divider.maxRatio, clampSplitRatio(next)));
        onResize(divider.splitId, bounded, true);
    }, [divider.maxRatio, divider.minRatio, divider.ratio, divider.resizable, divider.splitId, isHorizontalSplit, onReset, onResize]);

    const isActive = divider.resizable && (dragging || hovered || focused);
    const gripColor = dragging || focused
        ? c.accent
        : hovered
            ? c.textLink
            : c.divider;

    return (
        <div
            role="separator"
            tabIndex={divider.resizable ? 0 : -1}
            aria-disabled={!divider.resizable || undefined}
            aria-orientation={isHorizontalSplit ? 'vertical' : 'horizontal'}
            aria-valuemin={Math.round(divider.minRatio * 100)}
            aria-valuemax={Math.round(divider.maxRatio * 100)}
            aria-valuenow={Math.round(divider.ratio * 100)}
            aria-label={t(isHorizontalSplit ? 'sideChat.resizeSplitHint' : 'sideChat.resizeVerticalHint')}
            title={t(isHorizontalSplit ? 'sideChat.resizeSplitHint' : 'sideChat.resizeVerticalHint')}
            data-testid={`split-divider-${divider.splitId}`}
            data-direction={divider.direction}
            data-resizable={String(divider.resizable)}
            onPointerEnter={() => setHovered(true)}
            onPointerLeave={() => setHovered(false)}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={event => finishDrag(event.currentTarget, event.pointerId)}
            onPointerCancel={event => finishDrag(event.currentTarget, event.pointerId)}
            onLostPointerCapture={event => finishDrag(event.currentTarget, event.pointerId)}
            onDoubleClick={event => {
                if (!divider.resizable) return;
                event.preventDefault();
                event.stopPropagation();
                onReset(divider.splitId);
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onKeyDown={handleKeyDown}
            style={{
                position: 'absolute',
                left: divider.x,
                top: divider.y,
                width: divider.width,
                height: divider.height,
                zIndex: 12,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: !divider.resizable ? 'default' : isHorizontalSplit ? 'col-resize' : 'row-resize',
                touchAction: 'none',
                userSelect: 'none',
                outline: 'none',
                pointerEvents: 'auto',
            }}
        >
            <div
                aria-hidden="true"
                style={{
                    width: isHorizontalSplit ? (isActive ? 4 : 3) : (isActive ? 60 : 40),
                    height: isHorizontalSplit ? (isActive ? 60 : 40) : (isActive ? 4 : 3),
                    borderRadius: 999,
                    background: gripColor,
                    opacity: isActive ? 1 : 0.72,
                    pointerEvents: 'none',
                    transition: 'background-color 120ms ease, width 120ms ease, height 120ms ease, opacity 120ms ease',
                }}
            />
        </div>
    );
});

export const StripColumnResizeHandle = React.memo(function StripColumnResizeHandle({
    paneId,
    left,
    top,
    width,
    height,
    paneWidth,
    minWidth,
    maxWidth,
    onResize,
    onReset,
    onDragStateChange,
}: {
    paneId: string;
    left: number;
    top: number;
    width: number;
    height: number;
    paneWidth: number;
    minWidth: number;
    maxWidth: number;
    onResize: (paneId: string, nextWidth: number, persist: boolean) => void;
    onReset: (paneId: string) => void;
    onDragStateChange?: (dragging: boolean) => void;
}) {
    const { theme } = useUnistyles();
    const c = theme.colors;
    const [hovered, setHovered] = React.useState(false);
    const [dragging, setDragging] = React.useState(false);
    const [focused, setFocused] = React.useState(false);

    const activePointerIdRef = React.useRef<number | null>(null);
    const startOriginRef = React.useRef<{
        pointerX: number;
        startWidth: number;
        moved: boolean;
        latestWidth: number;
    } | null>(null);
    const fallbackCleanupRef = React.useRef<(() => void) | null>(null);
    const onDragStateChangeRef = React.useRef(onDragStateChange);
    onDragStateChangeRef.current = onDragStateChange;

    const resizable = maxWidth > minWidth;

    const releaseFallback = React.useCallback(() => {
        fallbackCleanupRef.current?.();
        fallbackCleanupRef.current = null;
    }, []);

    React.useEffect(() => () => {
        const wasActive = activePointerIdRef.current !== null;
        releaseFallback();
        activePointerIdRef.current = null;
        startOriginRef.current = null;
        if (wasActive) {
            onDragStateChangeRef.current?.(false);
        }
    }, [releaseFallback]);

    const applyClientX = React.useCallback((clientX: number) => {
        if (!resizable) return;
        const session = startOriginRef.current;
        if (!session) return;
        const delta = clientX - session.pointerX;
        if (delta === 0 && !session.moved) return;
        session.moved = true;
        const bounded = Math.max(minWidth, Math.min(maxWidth, Math.round(session.startWidth + delta)));
        session.latestWidth = bounded;
        onResize(paneId, bounded, false);
    }, [maxWidth, minWidth, onResize, paneId, resizable]);

    const finishDrag = React.useCallback((target?: HTMLDivElement | null, pointerId?: number) => {
        if (activePointerIdRef.current === null) return;
        if (pointerId !== undefined && activePointerIdRef.current !== pointerId) return;
        const capturedId = activePointerIdRef.current;
        const session = startOriginRef.current;
        activePointerIdRef.current = null;
        startOriginRef.current = null;
        releaseFallback();
        setDragging(false);
        onDragStateChangeRef.current?.(false);
        try {
            if (target?.hasPointerCapture?.(capturedId)) {
                target.releasePointerCapture?.(capturedId);
            }
        } catch {
            // Ignore detach release errors.
        }
        if (session?.moved && resizable) {
            onResize(paneId, session.latestWidth, true);
        }
    }, [onResize, paneId, releaseFallback, resizable]);

    const handlePointerDown = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
        if (!resizable) return;
        if (event.isPrimary === false) return;
        if (activePointerIdRef.current !== null) return;
        if (event.button !== 0 && event.pointerType === 'mouse') return;
        event.preventDefault();
        event.stopPropagation();

        const pointerId = event.pointerId;
        activePointerIdRef.current = pointerId;
        startOriginRef.current = {
            pointerX: event.clientX,
            startWidth: paneWidth,
            moved: false,
            latestWidth: paneWidth,
        };
        setDragging(true);
        onDragStateChangeRef.current?.(true);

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
            const onWinMove = (nativeEvent: PointerEvent) => {
                if (activePointerIdRef.current !== nativeEvent.pointerId) return;
                applyClientX(nativeEvent.clientX);
            };
            const onWinEnd = (nativeEvent: Event) => {
                if (nativeEvent.type !== 'blur' && (nativeEvent as PointerEvent).pointerId !== pointerId) return;
                finishDrag(null, pointerId);
            };
            window.addEventListener('pointermove', onWinMove);
            window.addEventListener('pointerup', onWinEnd);
            window.addEventListener('pointercancel', onWinEnd);
            window.addEventListener('blur', onWinEnd);
            fallbackCleanupRef.current = () => {
                window.removeEventListener('pointermove', onWinMove);
                window.removeEventListener('pointerup', onWinEnd);
                window.removeEventListener('pointercancel', onWinEnd);
                window.removeEventListener('blur', onWinEnd);
            };
        }
    }, [applyClientX, finishDrag, paneWidth, resizable]);

    const handlePointerMove = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
        if (activePointerIdRef.current !== event.pointerId) return;
        applyClientX(event.clientX);
    }, [applyClientX]);

    const handleKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
        if (!resizable) return;
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const step = 20;
        let next: number | null = null;
        if (event.key === 'ArrowLeft') next = paneWidth - step;
        else if (event.key === 'ArrowRight') next = paneWidth + step;
        else if (event.key === 'Home') next = minWidth;
        else if (event.key === 'End') next = maxWidth;
        else if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            event.stopPropagation();
            onReset(paneId);
            return;
        }
        if (next === null) return;
        event.preventDefault();
        event.stopPropagation();
        const bounded = Math.max(minWidth, Math.min(maxWidth, Math.round(next)));
        onResize(paneId, bounded, true);
    }, [maxWidth, minWidth, onReset, onResize, paneId, paneWidth, resizable]);

    const isActive = resizable && (dragging || hovered || focused);
    const gripColor = dragging || focused
        ? c.accent
        : hovered
            ? c.textLink
            : c.divider;

    return (
        <div
            role="separator"
            tabIndex={resizable ? 0 : -1}
            aria-disabled={!resizable || undefined}
            aria-orientation="vertical"
            aria-valuemin={minWidth}
            aria-valuemax={maxWidth}
            aria-valuenow={Math.round(paneWidth)}
            aria-label={t('sideChat.stripResizeColumnHint')}
            title={t('sideChat.stripResizeColumnHint')}
            data-testid={`strip-column-resize-${paneId}`}
            data-resizable={String(resizable)}
            onPointerEnter={() => setHovered(true)}
            onPointerLeave={() => setHovered(false)}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={event => finishDrag(event.currentTarget, event.pointerId)}
            onPointerCancel={event => finishDrag(event.currentTarget, event.pointerId)}
            onLostPointerCapture={event => finishDrag(event.currentTarget, event.pointerId)}
            onDoubleClick={event => {
                if (!resizable) return;
                event.preventDefault();
                event.stopPropagation();
                onReset(paneId);
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onKeyDown={handleKeyDown}
            style={{
                position: 'absolute',
                left,
                top,
                width,
                height,
                zIndex: 12,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: resizable ? 'col-resize' : 'default',
                touchAction: 'none',
                userSelect: 'none',
                outline: 'none',
                pointerEvents: 'auto',
            }}
        >
            <div
                aria-hidden="true"
                style={{
                    width: isActive ? 4 : 3,
                    height: isActive ? 60 : 40,
                    borderRadius: 999,
                    background: gripColor,
                    opacity: isActive ? 1 : 0.48,
                    pointerEvents: 'none',
                    transition: 'background-color 120ms ease, width 120ms ease, height 120ms ease, opacity 120ms ease',
                }}
            />
        </div>
    );
});

function dropZoneLabel(zone: SplitDropZone): string {
    switch (zone) {
        case 'top': return t('sideChat.dropSplitTop');
        case 'bottom': return t('sideChat.dropSplitBottom');
        case 'left': return t('sideChat.dropSplitLeft');
        case 'right': return t('sideChat.dropSplitRight');
        case 'center': return t('sideChat.dropMergePane');
    }
}

function dropZonePreviewStyle(zone: SplitDropZone): React.CSSProperties {
    switch (zone) {
        case 'top': return { top: 6, left: 6, right: 6, height: 'calc(50% - 9px)' };
        case 'bottom': return { bottom: 6, left: 6, right: 6, height: 'calc(50% - 9px)' };
        case 'left': return { top: 6, bottom: 6, left: 6, width: 'calc(50% - 9px)' };
        case 'right': return { top: 6, bottom: 6, right: 6, width: 'calc(50% - 9px)' };
        case 'center': return { top: 6, right: 6, bottom: 6, left: 6 };
    }
}

export const SplitPaneDropOverlay = React.memo(function SplitPaneDropOverlay({
    parentRootId,
    layoutRoot,
    leaf,
    activeDrag,
    onDropTab,
    maxLeaves,
    horizontalOnly = false,
}: {
    parentRootId: string;
    layoutRoot: SplitPaneNode;
    leaf: SplitLeafRect;
    activeDrag: SplitTabDragPayload | null;
    onDropTab: (payload: SplitTabDragPayload, targetPaneId: string, zone: SplitDropZone) => void;
    maxLeaves?: number;
    horizontalOnly?: boolean;
}) {
    const { theme } = useUnistyles();
    const c = theme.colors;
    const ref = React.useRef<HTMLDivElement | null>(null);
    const [hoveredZone, setHoveredZone] = React.useState<SplitDropZone | null>(null);
    const onDropRef = React.useRef(onDropTab);
    onDropRef.current = onDropTab;

    const isRelevantDrag = activeDrag !== null && activeDrag.parentRootId === parentRootId;
    const canSplitSelf = leaf.pane.tabIds.length > 1;
    const normalizeZone = React.useCallback(
        (zone: SplitDropZone): SplitDropZone => (horizontalOnly && (zone === 'top' || zone === 'bottom') ? 'center' : zone),
        [horizontalOnly],
    );

    React.useEffect(() => {
        if (!isRelevantDrag) {
            setHoveredZone(null);
            return;
        }
        return registerSplitPaneDropZone(ref.current, {
            parentRootId,
            paneId: leaf.pane.id,
            canSplitSelf,
            onZoneChange: zone => setHoveredZone(zone ? normalizeZone(zone) : null),
            onDropTab: (payload, zone) => {
                setHoveredZone(null);
                onDropRef.current(payload, leaf.pane.id, normalizeZone(zone));
            },
        });
    }, [canSplitSelf, isRelevantDrag, leaf.pane.id, normalizeZone, parentRootId]);

    // Share the exact effective-operation rule with `moveTabInSplitTree` so preview and
    // commit always match (e.g. degrading multi-tab splits to merge at SPLIT_MAX_LEAVES
    // while retaining valid sole-tab edge relocations) (V3R1-P2-11).
    const effectiveZone: SplitDropZone | null = React.useMemo(() => {
        if (!isRelevantDrag || !activeDrag || !hoveredZone) return null;
        return resolveEffectiveDropZone(layoutRoot, activeDrag.tabId, leaf.pane.id, hoveredZone, maxLeaves);
    }, [activeDrag, hoveredZone, isRelevantDrag, layoutRoot, leaf.pane.id, maxLeaves]);

    return (
        <div
            ref={ref}
            data-testid={`split-pane-drop-overlay-${leaf.pane.id}`}
            data-hovered-zone={effectiveZone ?? undefined}
            style={{
                position: 'absolute',
                left: leaf.x,
                top: leaf.y,
                width: leaf.width,
                height: leaf.height,
                zIndex: 25,
                borderRadius: 20,
                pointerEvents: isRelevantDrag ? 'auto' : 'none',
                boxSizing: 'border-box',
                overflow: 'hidden',
            }}
        >
            {isRelevantDrag && effectiveZone && (
                <div
                    data-testid={`split-pane-drop-preview-${leaf.pane.id}-${effectiveZone}`}
                    style={{
                        position: 'absolute',
                        ...dropZonePreviewStyle(effectiveZone),
                        borderRadius: 14,
                        border: `2px dashed ${c.accent}`,
                        background: c.surfaceSelected,
                        opacity: 0.9,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        pointerEvents: 'none',
                        transition: 'all 90ms ease',
                        boxSizing: 'border-box',
                    }}
                >
                    <span
                        style={{
                            padding: '5px 12px',
                            borderRadius: 999,
                            background: c.surface,
                            color: c.accent,
                            border: `1px solid ${c.accent}`,
                            fontSize: 12,
                            fontWeight: 600,
                            whiteSpace: 'nowrap',
                        }}
                    >
                        {dropZoneLabel(effectiveZone)}
                    </span>
                </div>
            )}
        </div>
    );
});
