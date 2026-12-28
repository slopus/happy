import * as React from 'react';
import { createPortal } from 'react-dom';
import { Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Text } from '@/components/StyledText';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';
import type { MachineHealthInspectResponse } from '@slopus/happy-wire';
import { useSystemHealth, type MachineHealthRow } from '@/hooks/useSystemHealth';
import { SystemHealthPanel } from './SystemHealthPanel';
import { getHealthLevelColor, getHealthLevelLabel } from './systemHealthFormat';

export type HealthPopoverCloseReason = 'trigger' | 'escape' | 'outside' | 'handoff' | 'programmatic';

export interface SystemHealthRailEntryProps {
    open: boolean;
    onOpenChange: (open: boolean, reason?: HealthPopoverCloseReason) => void;
    onOpenMachine?: (machineId: string) => void;
    onOpenOpsBot?: (
        row: MachineHealthRow,
        inspection?: MachineHealthInspectResponse,
        options?: { shouldContinue?: () => boolean },
    ) => Promise<void> | void;
    triggerRef: React.RefObject<any>;
    popoverRef: React.RefObject<any>;
    restoreFocusOnClose?: boolean;
}

const POPOVER_WIDTH = 416;
const POPOVER_GUTTER = 12;

export function isEventOwnedByHealthPopover(
    popoverNode: unknown,
    triggerNode: unknown,
    target: EventTarget | null,
    doc: Document | undefined = typeof document === 'undefined' ? undefined : document,
): boolean {
    if (!doc) return true;
    const popover = popoverNode as Element | null;
    const trigger = triggerNode as Element | null;

    if (typeof doc.querySelectorAll === 'function') {
        const followingBit = typeof Node !== 'undefined' ? Node.DOCUMENT_POSITION_FOLLOWING : 4;
        const overlays = doc.querySelectorAll(
            '[aria-modal="true"], [data-testid="desktop-modal-root"], [role="dialog"]',
        );
        for (const overlay of Array.from(overlays)) {
            if (popover && (overlay === popover || popover.contains?.(overlay) || overlay.contains?.(popover))) {
                continue;
            }
            const isModalSurface = overlay.getAttribute('aria-modal') === 'true'
                || overlay.getAttribute('data-testid') === 'desktop-modal-root';
            if (isModalSurface) return false;
            if (
                popover
                && typeof popover.compareDocumentPosition === 'function'
                && (popover.compareDocumentPosition(overlay) & followingBit) !== 0
            ) {
                return false;
            }
        }
    }

    if (
        typeof Node !== 'undefined'
        && target instanceof Node
        && target !== doc.body
        && target !== doc.documentElement
    ) {
        const inPopover = Boolean(popover?.contains?.(target));
        const inTrigger = Boolean(trigger?.contains?.(target));
        if (!inPopover && !inTrigger) return false;
    }

    return true;
}

function computeHealthPopoverRect(anchorRect: { left: number; right: number; top: number; bottom: number }) {
    const vpWidth = typeof window !== 'undefined' ? (window.visualViewport?.width ?? window.innerWidth) : 1280;
    const vpHeight = typeof window !== 'undefined' ? (window.visualViewport?.height ?? window.innerHeight) : 800;
    const vpLeft = typeof window !== 'undefined' ? (window.visualViewport?.offsetLeft ?? 0) : 0;
    const vpTop = typeof window !== 'undefined' ? (window.visualViewport?.offsetTop ?? 0) : 0;
    const layoutHeight = typeof window !== 'undefined' ? window.innerHeight : 800;

    const width = Math.min(POPOVER_WIDTH, Math.max(280, vpWidth - POPOVER_GUTTER * 2));
    const minLeft = vpLeft + POPOVER_GUTTER;
    const maxLeft = Math.max(minLeft, vpLeft + vpWidth - width - POPOVER_GUTTER);
    const left = Math.max(minLeft, Math.min(anchorRect.right + 8, maxLeft));

    const availableHeight = Math.max(0, vpHeight - POPOVER_GUTTER * 2);
    const preferredBottomEdge = Math.min(vpTop + vpHeight - POPOVER_GUTTER, Math.max(anchorRect.bottom, vpTop + POPOVER_GUTTER + Math.min(260, availableHeight)));
    const bottom = Math.max(POPOVER_GUTTER, layoutHeight - preferredBottomEdge);
    const maxHeight = Math.max(180, Math.min(availableHeight, preferredBottomEdge - (vpTop + POPOVER_GUTTER)));

    return { left, bottom, width, maxHeight };
}

export const SystemHealthRailEntry = React.memo(function SystemHealthRailEntry({
    open,
    onOpenChange,
    onOpenMachine,
    onOpenOpsBot,
    triggerRef,
    popoverRef,
    restoreFocusOnClose = true,
}: SystemHealthRailEntryProps) {
    const { theme } = useUnistyles();
    const controller = useSystemHealth({ enabled: true, panelOpen: open });
    const firstFocusableRef = React.useRef<any>(null);
    const wasOpenRef = React.useRef(false);
    const aliveRef = React.useRef(true);
    const openRef = React.useRef(open);
    openRef.current = open;
    const openGenerationRef = React.useRef(0);
    const openingOpsBotRef = React.useRef(false);
    const localCloseReasonRef = React.useRef<HealthPopoverCloseReason>('trigger');
    const pendingCloseKeyUpRef = React.useRef<((event: KeyboardEvent) => void) | null>(null);
    const pendingCloseRepeatKeyDownRef = React.useRef<((event: KeyboardEvent) => void) | null>(null);
    const pendingCloseBlurRef = React.useRef<(() => void) | null>(null);
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    const [openingOpsBotMachineId, setOpeningOpsBotMachineId] = React.useState<string | null>(null);
    const [opsBotError, setOpsBotError] = React.useState<{ machineId: string; message: string } | null>(null);
    const [position, setPosition] = React.useState({ left: 64, bottom: 52, width: POPOVER_WIDTH, maxHeight: 560 });

    React.useEffect(() => {
        aliveRef.current = true;
        return () => {
            aliveRef.current = false;
        };
    }, []);

    React.useEffect(() => {
        openGenerationRef.current += 1;
        if (!open) {
            setOpsBotError(null);
        }
    }, [open]);

    const clearPendingCloseKeyUp = React.useCallback(() => {
        if (typeof window === 'undefined') return;
        if (pendingCloseKeyUpRef.current) {
            window.removeEventListener('keyup', pendingCloseKeyUpRef.current, true);
            pendingCloseKeyUpRef.current = null;
        }
        if (pendingCloseRepeatKeyDownRef.current) {
            window.removeEventListener('keydown', pendingCloseRepeatKeyDownRef.current, true);
            pendingCloseRepeatKeyDownRef.current = null;
        }
        if (pendingCloseBlurRef.current) {
            window.removeEventListener('blur', pendingCloseBlurRef.current);
            pendingCloseBlurRef.current = null;
        }
    }, []);

    React.useEffect(() => () => {
        clearPendingCloseKeyUp();
    }, [clearPendingCloseKeyUp]);

    const updatePosition = React.useCallback(() => {
        const node = triggerRef.current as HTMLElement | null;
        if (!node || typeof node.getBoundingClientRect !== 'function') return;
        const next = computeHealthPopoverRect(node.getBoundingClientRect());
        setPosition((prev) => (
            prev.left === next.left
            && prev.bottom === next.bottom
            && prev.width === next.width
            && prev.maxHeight === next.maxHeight
                ? prev
                : next
        ));
    }, [triggerRef]);

    React.useLayoutEffect(() => {
        if (!open || typeof window === 'undefined') return;
        let rafPending = false;
        let rafId: number | null = null;
        let cancelled = false;
        const schedulePositionUpdate = () => {
            if (cancelled) return;
            if (typeof window.requestAnimationFrame !== 'function') {
                updatePosition();
                return;
            }
            if (rafPending) return;
            rafPending = true;
            const id = window.requestAnimationFrame(() => {
                rafPending = false;
                rafId = null;
                if (!cancelled) {
                    updatePosition();
                }
            });
            // Only store handle if callback did not already run synchronously (e.g. test stubs).
            if (rafPending) {
                rafId = id;
            }
        };

        updatePosition();
        schedulePositionUpdate();
        window.addEventListener('resize', schedulePositionUpdate);
        window.addEventListener('scroll', schedulePositionUpdate, true);
        window.addEventListener('transitionend', schedulePositionUpdate, true);
        window.visualViewport?.addEventListener('resize', schedulePositionUpdate);
        window.visualViewport?.addEventListener('scroll', schedulePositionUpdate);

        let observer: ResizeObserver | undefined;
        const node = triggerRef.current as HTMLElement | null;
        if (typeof ResizeObserver !== 'undefined') {
            observer = new ResizeObserver(schedulePositionUpdate);
            if (node) {
                observer.observe(node);
                if (node.parentElement) observer.observe(node.parentElement);
            }
            if (typeof document !== 'undefined' && document.documentElement) {
                observer.observe(document.documentElement);
            }
        }
        return () => {
            cancelled = true;
            rafPending = false;
            if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
                window.cancelAnimationFrame(rafId);
            }
            rafId = null;
            window.removeEventListener('resize', schedulePositionUpdate);
            window.removeEventListener('scroll', schedulePositionUpdate, true);
            window.removeEventListener('transitionend', schedulePositionUpdate, true);
            window.visualViewport?.removeEventListener('resize', schedulePositionUpdate);
            window.visualViewport?.removeEventListener('scroll', schedulePositionUpdate);
            observer?.disconnect();
        };
    }, [open, triggerRef, updatePosition]);

    // Manage open/close focus safely without stealing focus from modals or outside-click targets.
    React.useEffect(() => {
        const wasOpen = wasOpenRef.current;
        wasOpenRef.current = open;
        if (open) {
            clearPendingCloseKeyUp();
            localCloseReasonRef.current = 'trigger';
        }
        const closeReason = localCloseReasonRef.current;
        const shouldRestore = !open
            && wasOpen
            && restoreFocusOnClose
            && (closeReason === 'escape' || closeReason === 'trigger');

        const timer = setTimeout(() => {
            if (open) {
                const popoverNode = popoverRef.current as Element | null;
                const active = typeof document !== 'undefined' ? document.activeElement : null;
                if (!popoverNode || !active || !popoverNode.contains(active)) {
                    firstFocusableRef.current?.focus?.();
                }
            } else if (shouldRestore) {
                const modalOpen = typeof document !== 'undefined'
                    && Boolean(document.querySelector('[aria-modal="true"], [data-testid="desktop-modal-root"]'));
                const triggerNode = triggerRef.current as (HTMLElement & { isConnected?: boolean }) | null;
                if (!modalOpen && triggerNode && triggerNode.isConnected !== false) {
                    triggerNode.focus?.();
                }
            }
        }, 0);
        return () => clearTimeout(timer);
    }, [clearPendingCloseKeyUp, open, popoverRef, restoreFocusOnClose, triggerRef]);

    // Dismiss when focus moves into an embedded iframe (whose pointer events do not bubble to parent document).
    React.useEffect(() => {
        if (!open || typeof window === 'undefined' || typeof document === 'undefined') return;
        const handleWindowBlur = () => {
            const active = document.activeElement;
            if (!active || active.tagName !== 'IFRAME') return;
            const popoverNode = popoverRef.current as Element | null;
            if (popoverNode?.contains?.(active)) return;
            localCloseReasonRef.current = 'outside';
            onOpenChange(false, 'outside');
        };
        window.addEventListener('blur', handleWindowBlur);
        return () => window.removeEventListener('blur', handleWindowBlur);
    }, [onOpenChange, open, popoverRef]);

    // Full top-layer Escape ownership (IME-safe, repeat/keyup swallowing so held Escape never leaks).
    React.useEffect(() => {
        if (!open || typeof window === 'undefined') return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) {
                return;
            }
            if (!isEventOwnedByHealthPopover(popoverRef.current, triggerRef.current, event.target)) {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            if (event.repeat) return;

            clearPendingCloseKeyUp();
            const onCloseRepeat = (repeatEvent: KeyboardEvent) => {
                if (repeatEvent === event || repeatEvent.key !== 'Escape') return;
                if (repeatEvent.repeat) {
                    repeatEvent.preventDefault();
                    repeatEvent.stopPropagation();
                    repeatEvent.stopImmediatePropagation();
                    return;
                }
                clearPendingCloseKeyUp();
            };
            const onCloseKeyUp = (upEvent: KeyboardEvent) => {
                if (upEvent.key !== 'Escape') return;
                upEvent.preventDefault();
                upEvent.stopPropagation();
                upEvent.stopImmediatePropagation();
                clearPendingCloseKeyUp();
            };
            const onCloseBlur = () => clearPendingCloseKeyUp();

            pendingCloseRepeatKeyDownRef.current = onCloseRepeat;
            pendingCloseKeyUpRef.current = onCloseKeyUp;
            pendingCloseBlurRef.current = onCloseBlur;
            window.addEventListener('keydown', onCloseRepeat, true);
            window.addEventListener('keyup', onCloseKeyUp, true);
            window.addEventListener('blur', onCloseBlur);

            localCloseReasonRef.current = 'escape';
            onOpenChange(false, 'escape');
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [clearPendingCloseKeyUp, onOpenChange, open, popoverRef, triggerRef]);

    const levelColor = getHealthLevelColor(controller.overallLevel, theme.colors);
    const badgeBg = controller.overallLevel === 'critical'
        ? theme.colors.status.error
        : theme.colors.activityBadge.notificationBackground;
    const badgeText = theme.colors.activityBadge.notificationText;
    const alertCount = controller.alerts.length;
    const statusText = getHealthLevelLabel(controller.overallLevel);
    const ariaLabel = alertCount > 0
        ? `${t('systemHealth.openLabel')} (${statusText} · ${t('systemHealth.activeAlerts', { count: alertCount })})`
        : `${t('systemHealth.openLabel')} (${statusText})`;

    const handleTriggerPress = React.useCallback(() => {
        if (open) {
            localCloseReasonRef.current = 'trigger';
            onOpenChange(false, 'trigger');
            return;
        }
        onOpenChange(true, 'trigger');
    }, [onOpenChange, open]);

    const handleOpenMachine = React.useCallback((machineId: string) => {
        localCloseReasonRef.current = 'handoff';
        onOpenChange(false, 'handoff');
        onOpenMachine?.(machineId);
    }, [onOpenChange, onOpenMachine]);

    const handleOpenOpsBot = React.useCallback(async (row: MachineHealthRow, inspection?: MachineHealthInspectResponse) => {
        if (!onOpenOpsBot || openingOpsBotRef.current) return;
        const launchGen = openGenerationRef.current;
        const shouldContinue = () => aliveRef.current && openRef.current && openGenerationRef.current === launchGen;
        openingOpsBotRef.current = true;
        setOpeningOpsBotMachineId(row.machine.id);
        setOpsBotError(null);
        try {
            localCloseReasonRef.current = 'handoff';
            await onOpenOpsBot(row, inspection, { shouldContinue });
            if (!shouldContinue()) return;
            onOpenChange(false, 'handoff');
        } catch {
            if (!shouldContinue()) return;
            localCloseReasonRef.current = 'trigger';
            setOpsBotError({
                machineId: row.machine.id,
                message: t('systemHealth.openOpsBotFailed'),
            });
        } finally {
            openingOpsBotRef.current = false;
            if (aliveRef.current) {
                setOpeningOpsBotMachineId(null);
            }
        }
    }, [onOpenChange, onOpenOpsBot]);

    const handleCloseFromPanel = React.useCallback(() => {
        localCloseReasonRef.current = 'trigger';
        onOpenChange(false, 'trigger');
    }, [onOpenChange]);

    return (
        <View style={styles.railSlot}>
            <Pressable
                ref={triggerRef}
                accessibilityRole="button"
                accessibilityLabel={ariaLabel}
                accessibilityState={{ expanded: open }}
                aria-expanded={open}
                aria-haspopup="dialog"
                onBlur={() => setFocused(false)}
                onFocus={() => setFocused(true)}
                onHoverIn={() => setHovered(true)}
                onHoverOut={() => setHovered(false)}
                onPress={handleTriggerPress}
                style={({ pressed }) => [
                    styles.railTrigger,
                    open && styles.surfaceSelected,
                    (pressed || hovered) && styles.surfacePressed,
                    focused && styles.focusedOutline,
                ]}
                testID="sidebar-system-health-button"
                {...({ title: ariaLabel } as any)}
            >
                <Ionicons
                    name="pulse-outline"
                    size={20}
                    color={controller.overallLevel !== 'healthy' ? levelColor : theme.colors.textSecondary}
                />
                {alertCount > 0 ? (
                    <View style={[styles.alertBadge, { backgroundColor: badgeBg }]} testID="sidebar-system-health-badge">
                        <Text style={[styles.alertBadgeText, { color: badgeText }]}>
                            {alertCount > 9 ? '9+' : String(alertCount)}
                        </Text>
                    </View>
                ) : (
                    <View style={[styles.healthyDot, { backgroundColor: levelColor }]} />
                )}
            </Pressable>

            {open && typeof document !== 'undefined'
                ? createPortal(
                    <div
                        ref={popoverRef}
                        role="dialog"
                        aria-modal="false"
                        aria-label={t('systemHealth.title')}
                        data-testid="sidebar-system-health-popover"
                        style={{
                            position: 'fixed',
                            left: position.left,
                            bottom: position.bottom,
                            width: position.width,
                            maxHeight: position.maxHeight,
                            display: 'flex',
                            flexDirection: 'column',
                            overflow: 'hidden',
                            zIndex: 1000,
                            borderRadius: 14,
                            boxShadow: `0 12px 32px ${theme.colors.shadow.color}`,
                        }}
                    >
                        <SystemHealthPanel
                            controller={controller}
                            onClose={handleCloseFromPanel}
                            onOpenMachine={onOpenMachine ? handleOpenMachine : undefined}
                            onOpenOpsBot={onOpenOpsBot ? handleOpenOpsBot : undefined}
                            openingOpsBotMachineId={openingOpsBotMachineId}
                            opsBotError={opsBotError}
                            firstFocusableRef={firstFocusableRef}
                        />
                    </div>,
                    document.body,
                )
                : null}
        </View>
    );
});

const styles = StyleSheet.create((theme) => ({
    railSlot: {
        alignItems: 'center',
        justifyContent: 'center',
    },
    railTrigger: {
        alignItems: 'center',
        borderRadius: 10,
        height: 44,
        justifyContent: 'center',
        position: 'relative',
        width: 44,
    },
    surfacePressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    surfaceSelected: {
        backgroundColor: theme.colors.surfaceSelected,
    },
    focusedOutline: {
        borderColor: theme.colors.textLink,
        borderWidth: 1.5,
    },
    healthyDot: {
        position: 'absolute',
        right: 9,
        top: 9,
        width: 6,
        height: 6,
        borderRadius: 3,
    },
    alertBadge: {
        position: 'absolute',
        right: 5,
        top: 5,
        minWidth: 16,
        height: 16,
        paddingHorizontal: 3,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
    alertBadgeText: {
        fontSize: 10,
        ...Typography.default('semiBold'),
    },
}));
