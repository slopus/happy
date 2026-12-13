import * as React from 'react';
import { type GestureResponderEvent, Platform, View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import {
    DESKTOP_LEFT_PANEL_MIN_WIDTH,
    DESKTOP_RIGHT_PANEL_MIN_WIDTH,
    type DesktopPanelSide,
} from '@/utils/desktopNavigationLayout';
import { useDesktopWorkspaceLayout } from '@/hooks/useDesktopWorkspaceLayout';
import { t } from '@/text';

export const DesktopPanelResizeHandle = React.memo(function DesktopPanelResizeHandle({
    accessibilityLabel,
    side,
    offset = 0,
    placement = 'edge',
    testID,
}: {
    accessibilityLabel: string;
    offset?: number;
    placement?: 'edge' | 'gap';
    side: DesktopPanelSide;
    testID?: string;
}) {
    const { theme } = useUnistyles();
    const [focused, setFocused] = React.useState(false);
    const [hovered, setHovered] = React.useState(false);
    const activePointerIdRef = React.useRef<number | null>(null);
    const windowFallbackCleanupRef = React.useRef<(() => void) | null>(null);
    const {
        beginPanelResize,
        continuePanelResize,
        endPanelResize,
        leftMaximumWidth,
        leftExpandedWidth,
        resizePanelBy,
        resetWideRightPanelWidth,
        resizingSide,
        rightMaximumWidth,
        rightWidth,
        setLeftSidebarFocused,
        wideRightPanel,
    } = useDesktopWorkspaceLayout();
    const currentWidth = side === 'left' ? leftExpandedWidth : rightWidth;
    const minimumWidth = side === 'left' ? DESKTOP_LEFT_PANEL_MIN_WIDTH : DESKTOP_RIGHT_PANEL_MIN_WIDTH;
    const maximumWidth = side === 'left' ? leftMaximumWidth : rightMaximumWidth;
    const isDragging = resizingSide === side;
    const isActive = isDragging || focused || hovered;

    const readPointerX = React.useCallback((event: GestureResponderEvent) => {
        return event.nativeEvent.pageX;
    }, []);
    const handleKeyDown = React.useCallback((event: any) => {
        const key = event.nativeEvent?.key ?? event.key;
        let delta: number | undefined;
        if (key === 'ArrowLeft') delta = side === 'left' ? -16 : 16;
        if (key === 'ArrowRight') delta = side === 'left' ? 16 : -16;
        if (key === 'Home') delta = minimumWidth - currentWidth;
        if (key === 'End') delta = maximumWidth - currentWidth;
        if (delta === undefined) return;
        event.preventDefault?.();
        event.stopPropagation?.();
        resizePanelBy(side, delta);
    }, [currentWidth, maximumWidth, minimumWidth, resizePanelBy, side]);

    // End any active drag and release window fallback listeners if the handle unmounts mid-gesture.
    React.useEffect(() => () => {
        windowFallbackCleanupRef.current?.();
        windowFallbackCleanupRef.current = null;
        if (activePointerIdRef.current !== null) {
            activePointerIdRef.current = null;
            endPanelResize();
        }
    }, [endPanelResize]);

    const releaseFallbackListeners = React.useCallback(() => {
        windowFallbackCleanupRef.current?.();
        windowFallbackCleanupRef.current = null;
    }, []);

    const handleWebPointerDown = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
        // Accept only one primary pointer across the entire workspace layout (V2R1-P2-6).
        if (event.isPrimary === false) return;
        if (activePointerIdRef.current !== null || resizingSide !== null) return;
        if (event.button !== 0 && event.pointerType === 'mouse') return;
        event.preventDefault();
        event.stopPropagation();
        const pointerId = event.pointerId;
        activePointerIdRef.current = pointerId;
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
            // If pointer capture failed or is unsupported, attach window-level move/end
            // listeners so releasing outside the divider never strands the resize session (V2R1-P2-6).
            const onWindowMove = (nativeEvent: PointerEvent) => {
                if (activePointerIdRef.current !== nativeEvent.pointerId) return;
                continuePanelResize(nativeEvent.clientX);
            };
            const onWindowEnd = (nativeEvent: Event) => {
                if (nativeEvent.type !== 'blur' && (nativeEvent as PointerEvent).pointerId !== pointerId) return;
                if (activePointerIdRef.current !== pointerId) return;
                activePointerIdRef.current = null;
                releaseFallbackListeners();
                endPanelResize();
            };
            window.addEventListener('pointermove', onWindowMove);
            window.addEventListener('pointerup', onWindowEnd);
            window.addEventListener('pointercancel', onWindowEnd);
            window.addEventListener('blur', onWindowEnd);
            windowFallbackCleanupRef.current = () => {
                window.removeEventListener('pointermove', onWindowMove);
                window.removeEventListener('pointerup', onWindowEnd);
                window.removeEventListener('pointercancel', onWindowEnd);
                window.removeEventListener('blur', onWindowEnd);
            };
        }
        beginPanelResize(side, event.clientX);
    }, [beginPanelResize, continuePanelResize, endPanelResize, releaseFallbackListeners, resizingSide, side]);

    const handleWebPointerMove = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
        if (activePointerIdRef.current !== event.pointerId) return;
        continuePanelResize(event.clientX);
    }, [continuePanelResize]);

    const finishWebPointer = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
        if (activePointerIdRef.current !== event.pointerId) return;
        activePointerIdRef.current = null;
        releaseFallbackListeners();
        try {
            if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
                event.currentTarget.releasePointerCapture?.(event.pointerId);
            }
        } catch {
            // Ignore capture release errors on detach.
        }
        endPanelResize();
    }, [endPanelResize, releaseFallbackListeners]);

    const handleWebDoubleClick = React.useCallback((event: React.MouseEvent<HTMLDivElement>) => {
        if (side !== 'right' || !wideRightPanel) return;
        event.preventDefault();
        event.stopPropagation();
        resetWideRightPanelWidth();
    }, [resetWideRightPanelWidth, side, wideRightPanel]);

    if (Platform.OS === 'web') {
        const isGapRight = side === 'right' && placement === 'gap';
        const showRestingPill = isGapRight && wideRightPanel;
        const gripColor = isDragging || focused
            ? theme.colors.textLink
            : hovered
                ? (wideRightPanel ? theme.colors.accent : theme.colors.textLink)
                : showRestingPill
                    ? theme.colors.divider
                    : side === 'right'
                        ? 'transparent'
                        : theme.colors.divider;
        const gripWidth = isGapRight ? (isActive ? 3 : 3) : side === 'right' ? (isActive ? 2 : 1) : 1;
        const gripHeight = side === 'right' ? (isActive ? 48 : 32) : '100%';
        const gripOpacity = isActive ? 1 : showRestingPill ? 0.65 : 1;

        return React.createElement('div', {
            role: 'separator',
            tabIndex: 0,
            'aria-label': accessibilityLabel,
            'aria-orientation': 'vertical',
            'aria-valuemax': maximumWidth,
            'aria-valuemin': minimumWidth,
            'aria-valuenow': currentWidth,
            'aria-valuetext': `${currentWidth} px`,
            'data-testid': testID ?? `desktop-${side}-panel-resize-handle`,
            title: side === 'right' && wideRightPanel ? t('sideChat.resizeSplitHint') : accessibilityLabel,
            onPointerEnter: () => setHovered(true),
            onPointerLeave: () => setHovered(false),
            onPointerDown: handleWebPointerDown,
            onPointerMove: handleWebPointerMove,
            onPointerUp: finishWebPointer,
            onPointerCancel: finishWebPointer,
            onLostPointerCapture: finishWebPointer,
            onDoubleClick: handleWebDoubleClick,
            onBlur: () => { setFocused(false); if (side === 'left') setLeftSidebarFocused(false); },
            onFocus: () => { setFocused(true); if (side === 'left') setLeftSidebarFocused(true); },
            onKeyDown: handleKeyDown,
            style: {
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: offset,
                width: 10,
                zIndex: 1200,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'col-resize',
                outline: 'none',
                touchAction: 'none',
                userSelect: 'none',
            } as React.CSSProperties,
        }, React.createElement('div', {
            'aria-hidden': true,
            style: {
                width: gripWidth,
                height: gripHeight,
                borderRadius: side === 'right' ? 999 : 0,
                backgroundColor: gripColor,
                opacity: gripOpacity,
                pointerEvents: 'none',
                transition: 'background-color 120ms ease, height 120ms ease, opacity 120ms ease',
            } as React.CSSProperties,
        }));
    }

    return (
        <View
            accessibilityLabel={accessibilityLabel}
            accessibilityRole="adjustable"
            accessibilityValue={{
                min: minimumWidth,
                max: maximumWidth,
                now: currentWidth,
                text: `${currentWidth} px`,
            }}
            onMoveShouldSetResponder={() => true}
            onResponderGrant={(event) => beginPanelResize(side, readPointerX(event))}
            onResponderMove={(event) => continuePanelResize(readPointerX(event))}
            onResponderRelease={endPanelResize}
            onResponderTerminate={endPanelResize}
            onStartShouldSetResponder={() => true}
            style={[
                styles.handle,
                { left: offset },
            ]}
            testID={testID ?? `desktop-${side}-panel-resize-handle`}
        >
            <View
                style={[
                    styles.line,
                    side === 'right' && styles.rightGrip,
                    {
                        backgroundColor: resizingSide === side || focused
                            ? theme.colors.textLink
                            : side === 'right' ? 'transparent' : theme.colors.divider,
                    },
                ]}
            />
        </View>
    );
});

const styles = StyleSheet.create(() => ({
    handle: {
        position: 'absolute',
        top: 0,
        bottom: 0,
        width: 10,
        zIndex: 1200,
        alignItems: 'center',
        justifyContent: 'center',
    },
    line: {
        width: 1,
        height: '100%',
    },
    rightGrip: {
        height: 32,
        borderRadius: 1,
    },
}));
