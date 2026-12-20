import * as React from 'react';
import { createPortal } from 'react-dom';
import { ActivityIndicator, Platform, Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Text } from '@/components/StyledText';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';
import { useAgentUsage, type AgentUsageController } from '@/hooks/useAgentUsage';
import {
    formatProviderStatusLabel,
    getDisplayPercent,
    getHealthTone,
    type AgentUsageProviderId,
    type UsageRefreshErrorKind,
} from './agentUsageModel';
import { AgentProviderIcon } from './AgentProviderIcon';
import { AgentUsageRosterView } from './AgentUsageRosterView';
import { getUsageToneColor } from './UsageProgressBar';
import type {
    SidebarUsageProviderProps,
    SidebarUsageStripProps,
    UsagePopoverCloseReason,
} from './SidebarUsageStrip';

const POPOVER_WIDTH = 368;
const POPOVER_GUTTER = 12;
const PREFERRED_MIN_VISIBLE_HEIGHT = 180;

export type ViewportMetrics = {
    width: number;
    height: number;
    offsetLeft?: number;
    offsetTop?: number;
    layoutWidth?: number;
    layoutHeight?: number;
};

export type PopoverPosition = {
    left: number;
    bottom: number;
    width: number;
    maxHeight: number;
};

type SharedSidebarUsageContextValue = {
    controller: AgentUsageController;
    selectedProvider: AgentUsageProviderId | null;
    setSelectedProvider: React.Dispatch<React.SetStateAction<AgentUsageProviderId | null>>;
    portalOwnedByProvider: boolean;
    liveStatusOwnedByProvider: boolean;
    markLocalCloseReason: (reason: UsagePopoverCloseReason) => void;
};

const SidebarUsageContext = React.createContext<SharedSidebarUsageContextValue | null>(null);

export function computePopoverPosition(
    anchorRect: { left: number; right: number; top: number; bottom: number; width: number },
    viewport: ViewportMetrics,
    railMode: boolean,
): PopoverPosition {
    const visLeft = viewport.offsetLeft ?? 0;
    const visTop = viewport.offsetTop ?? 0;
    const visWidth = Math.max(0, viewport.width);
    const visHeight = Math.max(0, viewport.height);
    const visRight = visLeft + visWidth;
    const visBottom = visTop + visHeight;
    const layoutHeight = viewport.layoutHeight ?? visBottom;

    const availableWidth = Math.max(0, visWidth - POPOVER_GUTTER * 2);
    const width = Math.min(POPOVER_WIDTH, availableWidth);
    const preferredLeft = railMode ? anchorRect.right + 8 : anchorRect.left;
    const minLeft = visLeft + POPOVER_GUTTER;
    const maxLeft = Math.max(minLeft, visRight - width - POPOVER_GUTTER);
    const left = Math.max(minLeft, Math.min(preferredLeft, maxLeft));

    const availableHeight = Math.max(0, visHeight - POPOVER_GUTTER * 2);
    const preferredBottomEdge = railMode ? anchorRect.bottom : anchorRect.top - 8;
    const reserveHeight = Math.min(PREFERRED_MIN_VISIBLE_HEIGHT, availableHeight);
    const minBottomEdge = visTop + POPOVER_GUTTER + reserveHeight;
    const maxBottomEdge = Math.max(minBottomEdge, visBottom - POPOVER_GUTTER);
    const clampedBottomEdge = Math.max(minBottomEdge, Math.min(preferredBottomEdge, maxBottomEdge));
    const bottom = Math.max(0, layoutHeight - clampedBottomEdge);
    const maxHeight = Math.max(0, Math.min(availableHeight, clampedBottomEdge - (visTop + POPOVER_GUTTER)));

    return { left, bottom, width, maxHeight };
}

/**
 * Ensures Escape only targets the usage popover when it is the top-most dismissible surface
 * and no modal dialog (Settings, UsageDialog, CommandPalette, etc.) is mounted above it.
 */
export function isEventOwnedByUsagePopover(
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
            if (popover && (overlay === popover || popover.contains(overlay) || overlay.contains(popover))) {
                continue;
            }
            const isModalSurface = overlay.getAttribute('aria-modal') === 'true'
                || overlay.getAttribute('data-testid') === 'desktop-modal-root';
            if (isModalSurface) {
                return false;
            }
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
        if (!inPopover && !inTrigger) {
            return false;
        }
    }

    return true;
}

function getViewportMetrics(): ViewportMetrics {
    if (typeof window === 'undefined') {
        return { width: 1280, height: 800, offsetLeft: 0, offsetTop: 0, layoutWidth: 1280, layoutHeight: 800 };
    }
    const visual = window.visualViewport;
    if (visual && visual.width > 0 && visual.height > 0) {
        return {
            width: visual.width,
            height: visual.height,
            offsetLeft: visual.offsetLeft ?? 0,
            offsetTop: visual.offsetTop ?? 0,
            layoutWidth: window.innerWidth,
            layoutHeight: window.innerHeight,
        };
    }
    return {
        width: window.innerWidth,
        height: window.innerHeight,
        offsetLeft: 0,
        offsetTop: 0,
        layoutWidth: window.innerWidth,
        layoutHeight: window.innerHeight,
    };
}

function getMachineDisplayName(machine: AgentUsageController['selectedMachine']): string | null {
    if (!machine) return null;
    return machine.metadata?.displayName || machine.metadata?.host || machine.id;
}

function formatStripRefreshError(kind: UsageRefreshErrorKind): string {
    if (kind === 'unsupported-daemon') return t('usage.daemonUnsupported');
    if (kind === 'offline') return t('usage.offlineMachine');
    return t('usage.refreshFailed');
}

interface UsagePopoverHostProps {
    open: boolean;
    onOpenChange: (open: boolean, reason?: UsagePopoverCloseReason) => void;
    onOpenUsageDialog: (options: { initialTab: 'overview' | 'history'; initialProvider?: AgentUsageProviderId | null }) => void;
    onManageAccounts: () => void;
    railMode: boolean;
    restoreFocusOnClose: boolean;
    triggerRef: React.RefObject<any>;
    popoverRef: React.RefObject<any>;
    controller: AgentUsageController;
    selectedProvider: AgentUsageProviderId | null;
    setSelectedProvider: React.Dispatch<React.SetStateAction<AgentUsageProviderId | null>>;
    localCloseReasonRef: React.MutableRefObject<UsagePopoverCloseReason>;
}

/**
 * Owns the single fixed Portal, Escape gesture lifecycle, iframe blur dismiss, and focus restoration.
 * Mounted once inside SidebarUsageProviderActive so toggling collapsed/expanded sidebar triggers
 * NEVER unmounts the Portal DOM node or drops focus / scroll position.
 */
const UsagePopoverHost = React.memo(function UsagePopoverHost({
    open,
    onOpenChange,
    onOpenUsageDialog,
    onManageAccounts,
    railMode,
    restoreFocusOnClose,
    triggerRef,
    popoverRef,
    controller,
    selectedProvider,
    setSelectedProvider,
    localCloseReasonRef,
}: UsagePopoverHostProps) {
    const { theme } = useUnistyles();
    const firstFocusableRef = React.useRef<any>(null);
    const wasOpenRef = React.useRef(false);
    // Keep selectedProvider in a ref so detail -> overview transition NEVER tears down the Escape
    // listener or clears the in-progress Escape repeat/keyup swallow gesture.
    const selectedProviderRef = React.useRef<AgentUsageProviderId | null>(selectedProvider);
    selectedProviderRef.current = selectedProvider;
    const swallowEscapeRepeatRef = React.useRef(false);
    const swallowEscapeKeyUpRef = React.useRef(false);
    const pendingCloseKeyUpRef = React.useRef<((event: KeyboardEvent) => void) | null>(null);
    const pendingCloseRepeatKeyDownRef = React.useRef<((event: KeyboardEvent) => void) | null>(null);
    const pendingCloseBlurRef = React.useRef<(() => void) | null>(null);
    const [position, setPosition] = React.useState<PopoverPosition>(() => {
        const vp = getViewportMetrics();
        return {
            left: (vp.offsetLeft ?? 0) + POPOVER_GUTTER,
            bottom: 52,
            width: Math.min(POPOVER_WIDTH, Math.max(0, vp.width - POPOVER_GUTTER * 2)),
            maxHeight: Math.max(0, vp.height - 64),
        };
    });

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

    // Manage open/close focus without stealing focus from modals (UsageDialog / Settings) or outside-click targets.
    React.useEffect(() => {
        const wasOpen = wasOpenRef.current;
        wasOpenRef.current = open;
        if (open) {
            clearPendingCloseKeyUp();
            localCloseReasonRef.current = 'trigger';
            swallowEscapeRepeatRef.current = false;
            swallowEscapeKeyUpRef.current = false;
        } else if (wasOpen) {
            setSelectedProvider(null);
        }
        const closeReason = localCloseReasonRef.current;
        const shouldRestoreFocus = !open
            && wasOpen
            && restoreFocusOnClose
            && (closeReason === 'escape' || closeReason === 'trigger');

        const timeout = setTimeout(() => {
            if (open) {
                const popoverNode = popoverRef.current as Element | null;
                const active = typeof document !== 'undefined' ? document.activeElement : null;
                if (!popoverNode || !active || !popoverNode.contains(active)) {
                    firstFocusableRef.current?.focus?.();
                }
            } else if (shouldRestoreFocus) {
                const modalOpen = typeof document !== 'undefined'
                    && Boolean(document.querySelector('[aria-modal="true"], [data-testid="desktop-modal-root"]'));
                const triggerNode = triggerRef.current as (HTMLElement & { isConnected?: boolean }) | null;
                if (!modalOpen && triggerNode && triggerNode.isConnected !== false) {
                    triggerNode.focus?.();
                }
            }
        }, 0);
        return () => clearTimeout(timeout);
    }, [clearPendingCloseKeyUp, localCloseReasonRef, open, popoverRef, restoreFocusOnClose, setSelectedProvider, triggerRef]);

    // Measure trigger anchor against visual viewport (with offsetLeft/offsetTop for pinch-zoom/pan).
    const updatePosition = React.useCallback(() => {
        if (typeof window === 'undefined') return;
        const node = triggerRef.current as HTMLElement | null;
        if (!node || typeof node.getBoundingClientRect !== 'function') return;
        const rect = node.getBoundingClientRect();
        setPosition(computePopoverPosition(rect, getViewportMetrics(), railMode));
    }, [railMode, triggerRef]);

    React.useLayoutEffect(() => {
        if (!open) return;
        updatePosition();
        if (typeof window === 'undefined') return;
        const rafId = typeof window.requestAnimationFrame === 'function'
            ? window.requestAnimationFrame(updatePosition)
            : null;
        window.addEventListener('resize', updatePosition);
        window.addEventListener('scroll', updatePosition, true);
        window.addEventListener('transitionend', updatePosition, true);
        const visualViewport = window.visualViewport;
        visualViewport?.addEventListener('resize', updatePosition);
        visualViewport?.addEventListener('scroll', updatePosition);

        let observer: ResizeObserver | undefined;
        const node = triggerRef.current as HTMLElement | null;
        if (typeof ResizeObserver !== 'undefined') {
            observer = new ResizeObserver(updatePosition);
            if (node) {
                observer.observe(node);
                if (node.parentElement) {
                    observer.observe(node.parentElement);
                }
            }
            if (typeof document !== 'undefined' && document.documentElement) {
                observer.observe(document.documentElement);
            }
        }
        return () => {
            if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
                window.cancelAnimationFrame(rafId);
            }
            window.removeEventListener('resize', updatePosition);
            window.removeEventListener('scroll', updatePosition, true);
            window.removeEventListener('transitionend', updatePosition, true);
            visualViewport?.removeEventListener('resize', updatePosition);
            visualViewport?.removeEventListener('scroll', updatePosition);
            observer?.disconnect();
        };
    }, [open, railMode, triggerRef, updatePosition]);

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
    }, [localCloseReasonRef, onOpenChange, open, popoverRef]);

    // Top-layer Escape: owns the entire physical Escape gesture through keyup (including repeats across
    // detail -> overview transitions) so held Escape NEVER leaks through to underlying drawers or modals.
    React.useEffect(() => {
        if (!open || typeof window === 'undefined') return;
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) {
                return;
            }
            if (!isEventOwnedByUsagePopover(popoverRef.current, triggerRef.current, event.target)) {
                return;
            }
            // Swallow ALL held Escape repeats while popover owns Escape so underlying drawers never receive them.
            if (event.repeat) {
                event.preventDefault();
                event.stopPropagation();
                event.stopImmediatePropagation();
                swallowEscapeKeyUpRef.current = true;
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            swallowEscapeKeyUpRef.current = true;
            if (selectedProviderRef.current !== null) {
                swallowEscapeRepeatRef.current = true;
                setSelectedProvider(null);
                return;
            }
            // Swallow BOTH held Escape repeats AND matching keyup until the physical Escape key
            // is released so closing the overview can never trigger background shortcuts (e.g. history.back).
            clearPendingCloseKeyUp();
            const onCloseRepeatKeyDown = (repeatEvent: KeyboardEvent) => {
                if (repeatEvent.key !== 'Escape') return;
                if (repeatEvent.repeat) {
                    repeatEvent.preventDefault();
                    repeatEvent.stopPropagation();
                    repeatEvent.stopImmediatePropagation();
                    return;
                }
                // A brand-new non-repeat Escape press ends the previous gesture cleanly.
                clearPendingCloseKeyUp();
            };
            const onCloseKeyUp = (keyUpEvent: KeyboardEvent) => {
                if (keyUpEvent.key !== 'Escape') return;
                keyUpEvent.preventDefault();
                keyUpEvent.stopPropagation();
                keyUpEvent.stopImmediatePropagation();
                clearPendingCloseKeyUp();
            };
            const onCloseBlur = () => {
                clearPendingCloseKeyUp();
            };
            pendingCloseRepeatKeyDownRef.current = onCloseRepeatKeyDown;
            pendingCloseKeyUpRef.current = onCloseKeyUp;
            pendingCloseBlurRef.current = onCloseBlur;
            window.addEventListener('keydown', onCloseRepeatKeyDown, true);
            window.addEventListener('keyup', onCloseKeyUp, true);
            window.addEventListener('blur', onCloseBlur);
            localCloseReasonRef.current = 'escape';
            onOpenChange(false, 'escape');
        };
        const handleKeyUp = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            if (!swallowEscapeKeyUpRef.current && !swallowEscapeRepeatRef.current) return;
            swallowEscapeKeyUpRef.current = false;
            swallowEscapeRepeatRef.current = false;
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
        };
        window.addEventListener('keydown', handleKeyDown, true);
        window.addEventListener('keyup', handleKeyUp, true);
        return () => {
            window.removeEventListener('keydown', handleKeyDown, true);
            window.removeEventListener('keyup', handleKeyUp, true);
            swallowEscapeRepeatRef.current = false;
            swallowEscapeKeyUpRef.current = false;
        };
    }, [clearPendingCloseKeyUp, localCloseReasonRef, onOpenChange, open, popoverRef, setSelectedProvider, triggerRef]);

    const handleOpenHistory = React.useCallback(() => {
        localCloseReasonRef.current = 'handoff';
        onOpenChange(false, 'handoff');
        onOpenUsageDialog({ initialTab: 'history' });
    }, [localCloseReasonRef, onOpenChange, onOpenUsageDialog]);

    const handleManageAccounts = React.useCallback(() => {
        localCloseReasonRef.current = 'handoff';
        onOpenChange(false, 'handoff');
        onManageAccounts();
    }, [localCloseReasonRef, onManageAccounts, onOpenChange]);

    if (!open || typeof document === 'undefined') {
        return null;
    }

    return createPortal(
        <div
            ref={popoverRef}
            role="dialog"
            aria-modal="false"
            aria-label={t('usage.title')}
            data-testid="sidebar-usage-popover"
            style={{
                position: 'fixed',
                left: position.left,
                bottom: position.bottom,
                width: position.width,
                maxHeight: position.maxHeight,
                overflowY: 'auto',
                zIndex: 1000,
                borderRadius: 14,
                boxShadow: `0 12px 32px ${theme.colors.shadow.color}`,
            }}
        >
            <AgentUsageRosterView
                controller={controller}
                variant="popover"
                selectedProvider={selectedProvider}
                onSelectProvider={setSelectedProvider}
                onOpenDetailsAndHistory={handleOpenHistory}
                onManageAccounts={handleManageAccounts}
                firstFocusableRef={firstFocusableRef}
            />
        </div>,
        document.body,
    );
});

const SidebarUsageLiveStatus = React.memo(function SidebarUsageLiveStatus({
    controller,
}: {
    controller: AgentUsageController;
}) {
    const stripRefreshError = controller.lastRefreshAllError;
    const refreshErrorText = stripRefreshError ? formatStripRefreshError(stripRefreshError) : null;
    const machineId = controller.selectedMachineId ?? '__none__';
    const nonce = controller.refreshErrorNonce ?? 0;
    const prevErrorRef = React.useRef<{ machineId: string; text: string | null; nonce: number }>({
        machineId,
        text: refreshErrorText,
        nonce,
    });
    const [repeatToggle, setRepeatToggle] = React.useState(false);

    React.useEffect(() => {
        const prev = prevErrorRef.current;
        prevErrorRef.current = { machineId, text: refreshErrorText, nonce };
        if (!refreshErrorText || prev.text !== refreshErrorText) {
            setRepeatToggle(false);
            return;
        }
        // When switching devices that share the same historical error text, keep `repeatToggle`
        // unchanged so the live region performs ZERO DOM text mutation (neither adding nor stripping `\u200B`).
        if (prev.machineId !== machineId) {
            return;
        }
        if (prev.nonce !== nonce) {
            setRepeatToggle((value) => !value);
        }
    }, [machineId, nonce, refreshErrorText]);

    // Toggle a trailing zero-width space on repeated identical failures on the same machine
    // so aria-live re-announces retries without re-announcing historical errors on device switch.
    const liveAnnouncementText = refreshErrorText
        ? `${refreshErrorText}${repeatToggle ? '\u200B' : ''}`
        : '';

    return (
        <View
            accessibilityLiveRegion="polite"
            style={styles.srOnly}
            testID="sidebar-usage-strip-error-status"
            {...({ role: 'status', 'aria-live': 'polite' } as any)}
        >
            <Text>{liveAnnouncementText}</Text>
        </View>
    );
});

function SidebarUsageProviderActive({
    popoverOpen = false,
    railMode = false,
    onOpenChange,
    onOpenUsageDialog,
    onManageAccounts,
    restoreFocusOnClose = true,
    triggerRef: externalTriggerRef,
    popoverRef: externalPopoverRef,
    children,
}: Omit<SidebarUsageProviderProps, 'enabled'>) {
    const controller = useAgentUsage();
    const [selectedProvider, setSelectedProvider] = React.useState<AgentUsageProviderId | null>(null);
    const localCloseReasonRef = React.useRef<UsagePopoverCloseReason>('trigger');
    const internalTriggerRef = React.useRef<any>(null);
    const internalPopoverRef = React.useRef<any>(null);
    const triggerRef = externalTriggerRef ?? internalTriggerRef;
    const popoverRef = externalPopoverRef ?? internalPopoverRef;

    const portalOwnedByProvider = Boolean(onOpenChange && onOpenUsageDialog && onManageAccounts);
    const prevOpenRef = React.useRef(Boolean(popoverOpen));
    React.useEffect(() => {
        const wasOpen = prevOpenRef.current;
        prevOpenRef.current = Boolean(popoverOpen);
        if (!portalOwnedByProvider && wasOpen && !popoverOpen) {
            setSelectedProvider(null);
        }
    }, [popoverOpen, portalOwnedByProvider]);

    const markLocalCloseReason = React.useCallback((reason: UsagePopoverCloseReason) => {
        localCloseReasonRef.current = reason;
    }, []);

    const value = React.useMemo<SharedSidebarUsageContextValue>(
        () => ({
            controller,
            selectedProvider,
            setSelectedProvider,
            portalOwnedByProvider,
            liveStatusOwnedByProvider: true,
            markLocalCloseReason,
        }),
        [controller, markLocalCloseReason, portalOwnedByProvider, selectedProvider],
    );

    return (
        <SidebarUsageContext.Provider value={value}>
            {children}
            {/* Mounted once at provider level so rail <-> expanded layout switches never recreate aria-live. */}
            <SidebarUsageLiveStatus controller={controller} />
            {portalOwnedByProvider ? (
                <UsagePopoverHost
                    open={Boolean(popoverOpen)}
                    onOpenChange={onOpenChange!}
                    onOpenUsageDialog={onOpenUsageDialog!}
                    onManageAccounts={onManageAccounts!}
                    railMode={railMode}
                    restoreFocusOnClose={restoreFocusOnClose}
                    triggerRef={triggerRef}
                    popoverRef={popoverRef}
                    controller={controller}
                    selectedProvider={selectedProvider}
                    setSelectedProvider={setSelectedProvider}
                    localCloseReasonRef={localCloseReasonRef}
                />
            ) : null}
        </SidebarUsageContext.Provider>
    );
}

/**
 * Keeps a single stable multi-agent usage controller AND single Portal DOM node across
 * collapsed icon-rail and expanded sidebar strip transitions.
 */
export function SidebarUsageProvider({
    enabled = true,
    ...rest
}: SidebarUsageProviderProps) {
    if (!enabled) {
        return <>{rest.children}</>;
    }
    return <SidebarUsageProviderActive {...rest} />;
}

type SidebarUsageStripInnerProps = SidebarUsageStripProps & {
    controller: AgentUsageController;
    selectedProvider: AgentUsageProviderId | null;
    setSelectedProvider: React.Dispatch<React.SetStateAction<AgentUsageProviderId | null>>;
    portalOwnedByProvider: boolean;
    liveStatusOwnedByProvider: boolean;
    markLocalCloseReason?: (reason: UsagePopoverCloseReason) => void;
};

const SidebarUsageStripInner = React.memo(function SidebarUsageStripInner({
    open,
    onOpenChange,
    onOpenUsageDialog,
    onManageAccounts,
    railMode = false,
    restoreFocusOnClose = true,
    triggerRef: externalTriggerRef,
    popoverRef: externalPopoverRef,
    controller,
    selectedProvider,
    setSelectedProvider,
    portalOwnedByProvider,
    liveStatusOwnedByProvider,
    markLocalCloseReason,
}: SidebarUsageStripInnerProps) {
    const { theme } = useUnistyles();
    const internalTriggerRef = React.useRef<any>(null);
    const triggerRef = externalTriggerRef ?? internalTriggerRef;
    const internalPopoverRef = React.useRef<any>(null);
    const popoverRef = externalPopoverRef ?? internalPopoverRef;
    const localCloseReasonRef = React.useRef<UsagePopoverCloseReason>('trigger');
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    const [refreshHovered, setRefreshHovered] = React.useState(false);

    const machineOffline = !controller.selectedMachine || controller.selectedMachine.active === false;
    const stripRefreshError = controller.lastRefreshAllError;

    const highestUsed = React.useMemo(() => {
        let max = 0;
        for (const provider of controller.providers) {
            if (provider.tightestWindow && provider.tightestWindow.usedPercent > max) {
                max = provider.tightestWindow.usedPercent;
            }
        }
        return max;
    }, [controller.providers]);
    const highestTone = getHealthTone(highestUsed);

    // Include stale / rate-limited / refresh error status alongside percentages so screen readers
    // never miss error or cached-reading states when a live percentage is also shown.
    const stripAccessibilityLabel = React.useMemo(() => {
        const modeLabel = controller.percentageDisplay === 'used'
            ? t('usage.usedLabel')
            : t('usage.remainingLabel');
        const deviceLabel = getMachineDisplayName(controller.selectedMachine);
        const providerSummaries = controller.providers.map((provider) => {
            const refreshError = controller.getProviderRefreshError(provider.provider);
            const statusNotes: string[] = [];
            if (provider.stale) {
                statusNotes.push(provider.errorCode === 'rate-limited' ? t('usage.rateLimited') : t('usage.staleHint'));
            }
            if (refreshError) {
                statusNotes.push(formatStripRefreshError(refreshError));
            }
            const extraStatus = statusNotes.length > 0 ? statusNotes.join(' · ') : null;
            if (provider.tightestWindow) {
                const pct = getDisplayPercent(provider.tightestWindow.usedPercent, controller.percentageDisplay);
                return extraStatus
                    ? `${provider.displayName} ${pct}% (${extraStatus})`
                    : `${provider.displayName} ${pct}%`;
            }
            const baseStatus = formatProviderStatusLabel(provider);
            return extraStatus && extraStatus !== baseStatus
                ? `${provider.displayName} ${baseStatus} (${extraStatus})`
                : `${provider.displayName} ${baseStatus}`;
        });
        return [
            t('usage.openUsagePopover'),
            deviceLabel,
            modeLabel,
            providerSummaries.join(' · '),
            stripRefreshError ? formatStripRefreshError(stripRefreshError) : null,
        ].filter(Boolean).join(' · ');
    }, [controller, stripRefreshError]);

    const handleTriggerPress = React.useCallback(() => {
        if (open) {
            localCloseReasonRef.current = 'trigger';
            markLocalCloseReason?.('trigger');
            onOpenChange(false, 'trigger');
            return;
        }
        onOpenChange(true, 'trigger');
    }, [markLocalCloseReason, onOpenChange, open]);

    const standalonePortal = !portalOwnedByProvider ? (
        <UsagePopoverHost
            open={open}
            onOpenChange={onOpenChange}
            onOpenUsageDialog={onOpenUsageDialog}
            onManageAccounts={onManageAccounts}
            railMode={railMode}
            restoreFocusOnClose={restoreFocusOnClose}
            triggerRef={triggerRef}
            popoverRef={popoverRef}
            controller={controller}
            selectedProvider={selectedProvider}
            setSelectedProvider={setSelectedProvider}
            localCloseReasonRef={localCloseReasonRef}
        />
    ) : null;

    const refreshErrorText = stripRefreshError ? formatStripRefreshError(stripRefreshError) : null;
    const liveStatusNode = !liveStatusOwnedByProvider
        ? <SidebarUsageLiveStatus controller={controller} />
        : null;

    if (railMode) {
        return (
            <View style={styles.railFooter} testID="sidebar-usage-rail-footer">
                <Pressable
                    ref={triggerRef}
                    accessibilityLabel={stripAccessibilityLabel}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: open }}
                    aria-expanded={open}
                    aria-haspopup="dialog"
                    onBlur={() => setFocused(false)}
                    onFocus={() => setFocused(true)}
                    onHoverIn={() => setHovered(true)}
                    onHoverOut={() => setHovered(false)}
                    {...(Platform.OS === 'web'
                        ? { onClick: handleTriggerPress }
                        : { onPress: handleTriggerPress })}
                    style={({ pressed }) => [
                        styles.railTrigger,
                        open && styles.surfaceSelected,
                        (pressed || hovered) && styles.surfacePressed,
                        focused && styles.focusedOutline,
                    ]}
                    testID="sidebar-usage-rail-trigger"
                    {...({ title: stripAccessibilityLabel } as any)}
                >
                    <Ionicons
                        name="speedometer-outline"
                        size={19}
                        color={stripRefreshError
                            ? theme.colors.status.error
                            : highestTone !== 'healthy'
                                ? getUsageToneColor(highestTone, theme.colors)
                                : (hovered || open ? theme.colors.text : theme.colors.textSecondary)}
                    />
                    {stripRefreshError || highestTone !== 'healthy' ? (
                        <View
                            style={[
                                styles.railStatusDot,
                                {
                                    backgroundColor: stripRefreshError
                                        ? theme.colors.status.error
                                        : getUsageToneColor(highestTone, theme.colors),
                                },
                            ]}
                        />
                    ) : null}
                </Pressable>
                {liveStatusNode}
                {standalonePortal}
            </View>
        );
    }

    return (
        <View style={styles.stripContainer} testID="sidebar-usage-strip">
            <Pressable
                ref={triggerRef}
                accessibilityLabel={stripAccessibilityLabel}
                accessibilityRole="button"
                accessibilityState={{ expanded: open }}
                aria-expanded={open}
                aria-haspopup="dialog"
                onBlur={() => setFocused(false)}
                onFocus={() => setFocused(true)}
                onHoverIn={() => setHovered(true)}
                onHoverOut={() => setHovered(false)}
                onPress={handleTriggerPress}
                style={({ pressed }) => [
                    styles.stripButton,
                    open && styles.surfaceSelected,
                    (pressed || hovered) && styles.surfacePressed,
                    focused && styles.focusedOutline,
                ]}
                testID="sidebar-usage-strip-trigger"
            >
                <Text style={styles.unitLabel} numberOfLines={1}>
                    {controller.percentageDisplay === 'used' ? t('usage.usedLabel') : t('usage.remainingLabel')}
                </Text>
                <View style={styles.chipsRow}>
                    {controller.providers.map((provider) => {
                        const tightest = provider.tightestWindow;
                        const hasLive = tightest !== null;
                        const displayPct = hasLive
                            ? getDisplayPercent(tightest.usedPercent, controller.percentageDisplay)
                            : null;
                        const tone = hasLive ? getHealthTone(tightest.usedPercent) : 'healthy';
                        const pctColor = tone === 'healthy'
                            ? theme.colors.text
                            : getUsageToneColor(tone, theme.colors);

                        return (
                            <View
                                key={provider.provider}
                                style={styles.providerChip}
                                testID={`sidebar-usage-chip-${provider.provider}`}
                            >
                                <AgentProviderIcon provider={provider.provider} size={14} framed={false} />
                                {hasLive ? (
                                    <Text style={[styles.chipPercent, { color: pctColor }]} numberOfLines={1}>
                                        {`${displayPct}%`}
                                    </Text>
                                ) : provider.status === 'unauthenticated' || provider.status === 'error' ? (
                                    <Ionicons
                                        name="warning-outline"
                                        size={12}
                                        color={theme.colors.textSecondary}
                                    />
                                ) : (
                                    <Text style={styles.chipMuted} numberOfLines={1}>--</Text>
                                )}
                            </View>
                        );
                    })}
                </View>
            </Pressable>

            <Pressable
                accessibilityLabel={refreshErrorText ? `${t('usage.refreshAll')} · ${refreshErrorText}` : t('usage.refreshAll')}
                accessibilityRole="button"
                accessibilityState={{ disabled: machineOffline || controller.isRefreshingAll }}
                disabled={machineOffline || controller.isRefreshingAll}
                onHoverIn={() => setRefreshHovered(true)}
                onHoverOut={() => setRefreshHovered(false)}
                onPress={(event) => {
                    event?.stopPropagation?.();
                    void controller.refreshAll();
                }}
                style={({ pressed }) => [
                    styles.refreshButton,
                    (pressed || refreshHovered) && !machineOffline && styles.surfacePressed,
                    (machineOffline || controller.isRefreshingAll) && styles.disabled,
                ]}
                testID="sidebar-usage-strip-refresh"
                {...(refreshErrorText ? { title: refreshErrorText } as any : {})}
            >
                {controller.isRefreshingAll ? (
                    <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                ) : stripRefreshError ? (
                    <Ionicons
                        name="alert-circle-outline"
                        size={14}
                        color={theme.colors.status.error}
                        testID="sidebar-usage-strip-refresh-error"
                    />
                ) : (
                    <Ionicons name="refresh-outline" size={14} color={theme.colors.textSecondary} />
                )}
            </Pressable>

            {/* Keep aria-live region mounted continuously in both rail and expanded modes. */}
            {liveStatusNode}

            {standalonePortal}
        </View>
    );
});

function StandaloneSidebarUsageStrip(props: SidebarUsageStripProps) {
    const controller = useAgentUsage();
    const [selectedProvider, setSelectedProvider] = React.useState<AgentUsageProviderId | null>(null);
    return (
        <SidebarUsageStripInner
            {...props}
            controller={controller}
            selectedProvider={selectedProvider}
            setSelectedProvider={setSelectedProvider}
            portalOwnedByProvider={false}
            liveStatusOwnedByProvider={false}
        />
    );
}

export const SidebarUsageStrip = React.memo(function SidebarUsageStrip(props: SidebarUsageStripProps) {
    const shared = React.useContext(SidebarUsageContext);
    if (shared) {
        return (
            <SidebarUsageStripInner
                {...props}
                controller={shared.controller}
                selectedProvider={shared.selectedProvider}
                setSelectedProvider={shared.setSelectedProvider}
                portalOwnedByProvider={shared.portalOwnedByProvider}
                liveStatusOwnedByProvider={shared.liveStatusOwnedByProvider}
                markLocalCloseReason={shared.markLocalCloseReason}
            />
        );
    }
    return <StandaloneSidebarUsageStrip {...props} />;
});

const styles = StyleSheet.create((theme) => ({
    stripContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.divider,
        paddingHorizontal: 8,
        paddingVertical: 5,
        gap: 4,
        backgroundColor: 'transparent',
    },
    stripButton: {
        flex: 1,
        minWidth: 0,
        minHeight: 30,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 6,
        paddingVertical: 4,
        borderRadius: 7,
    },
    surfacePressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    surfaceSelected: {
        backgroundColor: theme.colors.surfaceSelected,
    },
    focusedOutline: {
        outlineWidth: 1,
        outlineColor: theme.colors.textLink,
    } as any,
    disabled: {
        opacity: 0.45,
    },
    unitLabel: {
        color: theme.colors.textSecondary,
        fontSize: 11,
        flexShrink: 0,
        ...Typography.default('semiBold'),
    },
    chipsRow: {
        flex: 1,
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        overflow: 'hidden',
    },
    providerChip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        flexShrink: 0,
    },
    chipPercent: {
        fontSize: 12,
        fontVariant: ['tabular-nums'],
        ...Typography.default('semiBold'),
    },
    chipMuted: {
        color: theme.colors.textSecondary,
        fontSize: 11,
        ...Typography.default(),
    },
    refreshButton: {
        width: 26,
        height: 26,
        borderRadius: 6,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    railFooter: {
        alignItems: 'center',
        paddingVertical: 2,
    },
    railTrigger: {
        width: 38,
        height: 38,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
    },
    railStatusDot: {
        position: 'absolute',
        top: 7,
        right: 7,
        width: 6,
        height: 6,
        borderRadius: 3,
    },
    srOnly: {
        position: 'absolute',
        width: 1,
        height: 1,
        overflow: 'hidden',
        opacity: 0,
    },
}));
