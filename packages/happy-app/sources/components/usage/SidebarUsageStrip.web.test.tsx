import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appThemes } from '@/themePacks';

// @ts-expect-error react-test-renderer has no published type declarations.
import TestRenderer from 'react-test-renderer';

const mocks = vi.hoisted(() => ({
    onOpenChange: vi.fn(),
    onOpenUsageDialog: vi.fn(),
    onManageAccounts: vi.fn(),
    refreshAll: vi.fn(),
    refreshProvider: vi.fn(),
    refreshCodexProfile: vi.fn(),
    togglePercentageDisplay: vi.fn(),
    setRosterMode: vi.fn(),
    triggerFocus: vi.fn(),
    firstActionFocus: vi.fn(),
    backButtonFocus: vi.fn(),
    rowAgyFocus: vi.fn(),
    useAgentUsageCalls: 0,
    keydownListeners: [] as Array<(event: any) => void>,
    keyupListeners: [] as Array<(event: any) => void>,
    blurListeners: [] as Array<() => void>,
    overlaysInDom: [] as Array<{ getAttribute: (name: string) => string | null; contains: () => boolean }>,
    activeElement: null as any,
    percentageDisplay: 'used' as 'used' | 'remaining',
    rosterMode: 'compact' as 'detailed' | 'compact',
    lastRefreshAllError: null as 'unsupported-daemon' | 'offline' | 'failed' | null,
    refreshErrorNonce: 0,
    selectedMachineId: 'mac-1',
    codexStale: false,
    controllerVersion: 0,
    controllerListeners: new Set<() => void>(),
    notifyController: () => {
        mocks.controllerVersion += 1;
        for (const listener of mocks.controllerListeners) {
            listener();
        }
    },
}));

vi.mock('react-dom', () => ({
    createPortal: (node: React.ReactNode) => node,
}));
vi.mock('react-native', async () => {
    const ReactModule = await import('react');
    const Pressable = ReactModule.forwardRef<any, any>((props, ref) => {
        ReactModule.useImperativeHandle(ref, () => ({
            isConnected: true,
            focus: () => {
                if (props.testID === 'sidebar-usage-strip-trigger' || props.testID === 'sidebar-usage-rail-trigger') {
                    mocks.triggerFocus();
                } else if (props.testID === 'agent-usage-detail-back') {
                    mocks.backButtonFocus();
                } else if (props.testID === 'agent-usage-row-antigravity') {
                    mocks.rowAgyFocus();
                } else {
                    mocks.firstActionFocus();
                }
            },
            getBoundingClientRect: () => ({ left: 10, right: 270, top: 820, bottom: 860, width: 260 }),
        }), [props.testID]);
        return ReactModule.createElement('Pressable', props, props.children);
    });
    return {
        ActivityIndicator: 'ActivityIndicator',
        Image: 'Image',
        Platform: { OS: 'web', select: (values: any) => values.web ?? values.default },
        Pressable,
        ScrollView: 'ScrollView',
        View: 'View',
    };
});
vi.mock('@/components/StyledText', () => ({ Text: 'Text' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('react-native-unistyles', async () => {
    const { appThemes: actualThemes } = await vi.importActual<typeof import('@/themePacks')>('@/themePacks');
    const theme = actualThemes.ginghamDark;
    return {
        StyleSheet: {
            hairlineWidth: 1,
            create: (factory: unknown) => typeof factory === 'function'
                ? (factory as (value: typeof theme) => object)(theme)
                : factory,
        },
        useUnistyles: () => ({ theme }),
    };
});
vi.mock('@/text', () => ({
    t: (key: string, params?: Record<string, unknown>) => (
        params ? `${key}:${JSON.stringify(params)}` : key
    ),
}));
vi.mock('@/hooks/useAgentUsage', () => ({
    useAgentUsage: () => {
        React.useSyncExternalStore(
            (listener) => {
                mocks.controllerListeners.add(listener);
                return () => { mocks.controllerListeners.delete(listener); };
            },
            () => mocks.controllerVersion,
            () => mocks.controllerVersion,
        );
        const mountedRef = React.useRef(false);
        if (!mountedRef.current) {
            mountedRef.current = true;
            mocks.useAgentUsageCalls++;
        }
        return {
            machines: [{ id: mocks.selectedMachineId, active: true, metadata: { displayName: 'Mac mini' } }],
            selectedMachine: { id: mocks.selectedMachineId, active: true, metadata: { displayName: 'Mac mini' } },
            selectedMachineId: mocks.selectedMachineId,
            setSelectedMachineId: vi.fn(),
            providers: [
                {
                    provider: 'codex',
                    displayName: 'Codex',
                    status: 'ok',
                    planType: 'Pro',
                    accountLabel: 'Codex · Pro',
                    updatedAt: Date.parse('2026-12-11T09:59:00.000Z'),
                    windows: [
                        { id: 'weekly', windowMinutes: 10080, usedPercent: 56, resetsAt: Date.parse('2026-12-17T09:00:00.000Z') },
                        { id: '5h', windowMinutes: 300, usedPercent: 12, resetsAt: Date.parse('2026-12-11T14:00:00.000Z') },
                    ],
                    tightestWindow: { id: 'weekly', windowMinutes: 10080, usedPercent: 56, resetsAt: Date.parse('2026-12-17T09:00:00.000Z') },
                    errorCode: mocks.codexStale ? 'rate-limited' : null,
                    stale: mocks.codexStale,
                    retryAt: null,
                    awaitingInitialRead: false,
                    refreshTarget: { kind: 'machine-provider', provider: 'codex', machineId: 'mac-1' },
                    codexAccounts: [],
                },
                {
                    provider: 'antigravity',
                    displayName: 'Antigravity',
                    status: 'ok',
                    planType: null,
                    accountLabel: null,
                    updatedAt: Date.parse('2026-12-11T09:59:00.000Z'),
                    windows: [
                        { id: 'gemini-weekly', group: 'Gemini', label: 'Gemini', windowMinutes: 10080, usedPercent: 18, resetsAt: Date.parse('2026-12-16T17:00:00.000Z') },
                        { id: 'gemini-5h', group: 'Gemini', label: 'Gemini', windowMinutes: 300, usedPercent: 3, resetsAt: Date.parse('2026-12-11T14:48:00.000Z') },
                    ],
                    tightestWindow: { id: 'gemini-weekly', group: 'Gemini', label: 'Gemini', windowMinutes: 10080, usedPercent: 18, resetsAt: Date.parse('2026-12-16T17:00:00.000Z') },
                    errorCode: null,
                    awaitingInitialRead: false,
                    refreshTarget: { kind: 'machine-provider', provider: 'antigravity', machineId: 'mac-1' },
                },
                {
                    provider: 'claude',
                    displayName: 'Claude',
                    status: 'unauthenticated',
                    planType: null,
                    accountLabel: null,
                    updatedAt: Date.parse('2026-12-11T09:59:00.000Z'),
                    windows: [],
                    tightestWindow: null,
                    errorCode: 'not-signed-in',
                    awaitingInitialRead: false,
                    refreshTarget: { kind: 'machine-provider', provider: 'claude', machineId: 'mac-1' },
                },
            ],
            codexAccounts: { profiles: [], bindings: [], loading: false, busy: false, error: null },
            activeCodexProfileId: null,
            setSelectedCodexProfileId: vi.fn(),
            percentageDisplay: mocks.percentageDisplay,
            togglePercentageDisplay: mocks.togglePercentageDisplay,
            rosterMode: mocks.rosterMode,
            setRosterMode: mocks.setRosterMode,
            isRefreshingAll: false,
            isProviderRefreshing: () => false,
            isCodexProfileRefreshing: () => false,
            canRefreshProvider: () => true,
            getProviderRefreshError: (provider: string) => (provider === 'codex' ? mocks.lastRefreshAllError : null),
            lastRefreshAllError: mocks.lastRefreshAllError,
            refreshErrorNonce: mocks.refreshErrorNonce,
            refreshAll: mocks.refreshAll,
            refreshProvider: mocks.refreshProvider,
            refreshCodexProfile: mocks.refreshCodexProfile,
            now: Date.parse('2026-12-11T10:00:00.000Z'),
        };
    },
}));

import {
    SidebarUsageProvider,
    SidebarUsageStrip,
    computePopoverPosition,
} from './SidebarUsageStrip.web';

function textValue(node: { props: { children?: unknown } }): string {
    const children = node.props.children;
    if (Array.isArray(children)) {
        return children.map((item) => (typeof item === 'string' || typeof item === 'number' ? String(item) : '')).join('');
    }
    return String(children ?? '');
}

describe('SidebarUsageStrip.web', () => {
    const originalWindow = (globalThis as any).window;
    const originalDocument = (globalThis as any).document;
    const originalConsoleError = console.error;
    let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        vi.useFakeTimers();
        vi.clearAllMocks();
        mocks.useAgentUsageCalls = 0;
        mocks.keydownListeners = [];
        mocks.keyupListeners = [];
        mocks.blurListeners = [];
        mocks.overlaysInDom = [];
        mocks.activeElement = null;
        mocks.percentageDisplay = 'used';
        mocks.rosterMode = 'compact';
        mocks.lastRefreshAllError = null;
        mocks.refreshErrorNonce = 0;
        mocks.selectedMachineId = 'mac-1';
        mocks.codexStale = false;
        mocks.controllerVersion = 0;
        mocks.controllerListeners.clear();
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        (globalThis as any).window = {
            innerWidth: 1280,
            innerHeight: 900,
            addEventListener: (event: string, listener: any) => {
                if (event === 'keydown') mocks.keydownListeners.push(listener);
                if (event === 'keyup') mocks.keyupListeners.push(listener);
                if (event === 'blur') mocks.blurListeners.push(listener);
            },
            removeEventListener: (event: string, listener: any) => {
                if (event === 'keydown') mocks.keydownListeners = mocks.keydownListeners.filter((item) => item !== listener);
                if (event === 'keyup') mocks.keyupListeners = mocks.keyupListeners.filter((item) => item !== listener);
                if (event === 'blur') mocks.blurListeners = mocks.blurListeners.filter((item) => item !== listener);
            },
        };
        (globalThis as any).document = {
            body: {},
            documentElement: {},
            get activeElement() {
                return mocks.activeElement;
            },
            querySelectorAll: () => mocks.overlaysInDom,
            querySelector: (selector: string) => {
                if (selector.includes('aria-modal')) {
                    return mocks.overlaysInDom.find((o) => o.getAttribute('aria-modal') === 'true' || o.getAttribute('data-testid') === 'desktop-modal-root') ?? null;
                }
                return null;
            },
        };
        consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation((...values: unknown[]) => {
            if (values[0] === 'react-test-renderer is deprecated. See https://react.dev/warnings/react-test-renderer') return;
            originalConsoleError(...values);
        });
    });

    afterEach(() => {
        (globalThis as any).window = originalWindow;
        (globalThis as any).document = originalDocument;
        consoleErrorSpy.mockRestore();
        vi.useRealTimers();
    });

    it('clamps popover geometry strictly within narrow, short, and zoomed/panned visual viewports', () => {
        const narrow = computePopoverPosition(
            { left: 10, right: 230, top: 556, bottom: 596, width: 220 },
            { width: 240, height: 600, offsetLeft: 0, offsetTop: 0, layoutHeight: 600 },
            false,
        );
        expect(narrow.width).toBe(216);
        expect(narrow.left).toBe(12);
        expect(narrow.left + narrow.width).toBeLessThanOrEqual(240 - 12);

        const shortViewport = computePopoverPosition(
            { left: 56, right: 320, top: 156, bottom: 196, width: 264 },
            { width: 800, height: 200, offsetLeft: 0, offsetTop: 0, layoutHeight: 200 },
            false,
        );
        expect(shortViewport.bottom).toBeGreaterThanOrEqual(12);
        expect(shortViewport.bottom + shortViewport.maxHeight).toBeLessThanOrEqual(200 - 12);

        // Zoomed & panned visualViewport: visible rect is [200..620] x [150..470] inside 1280x900 layout viewport.
        const panned = computePopoverPosition(
            { left: 20, right: 280, top: 820, bottom: 860, width: 260 },
            { width: 420, height: 320, offsetLeft: 200, offsetTop: 150, layoutWidth: 1280, layoutHeight: 900 },
            false,
        );
        expect(panned.left).toBeGreaterThanOrEqual(200 + 12);
        expect(panned.left + panned.width).toBeLessThanOrEqual(200 + 420 - 12);
        const bottomEdge = 900 - panned.bottom;
        const topEdge = bottomEdge - panned.maxHeight;
        expect(bottomEdge).toBeLessThanOrEqual(150 + 320 - 12);
        expect(topEdge).toBeGreaterThanOrEqual(150 + 12);
    });

    it('renders compact provider chips with rich accessible summary and refreshes without toggling the popover', () => {
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(
                <SidebarUsageStrip
                    open={false}
                    onOpenChange={mocks.onOpenChange}
                    onOpenUsageDialog={mocks.onOpenUsageDialog}
                    onManageAccounts={mocks.onManageAccounts}
                />,
            );
        });

        const texts = renderer.root.findAllByType('Text').map(textValue);
        expect(texts).toContain('usage.usedLabel');
        expect(texts).toContain('56%');
        expect(texts).toContain('18%');

        const trigger = renderer.root.findByProps({ testID: 'sidebar-usage-strip-trigger' });
        expect(trigger.props.accessibilityLabel).toContain('Mac mini');
        expect(trigger.props.accessibilityLabel).toContain('Codex 56%');
        expect(trigger.props.accessibilityLabel).toContain('Antigravity 18%');
        expect(trigger.props.accessibilityLabel).toContain('Claude usage.notSignedIn');
        expect(trigger.props.style({ pressed: true })).toContainEqual(
            expect.objectContaining({ backgroundColor: appThemes.ginghamDark.colors.surfacePressed }),
        );

        const stopPropagation = vi.fn();
        act(() => {
            renderer.root.findByProps({ testID: 'sidebar-usage-strip-refresh' }).props.onPress({ stopPropagation });
        });
        expect(stopPropagation).toHaveBeenCalledOnce();
        expect(mocks.refreshAll).toHaveBeenCalledOnce();
        expect(mocks.onOpenChange).not.toHaveBeenCalled();

        act(() => renderer.unmount());
    });

    it('manages drill-down focus, ignores repeated/IME/modal-occluded Escape, and restores focus on second fresh Escape', () => {
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(
                <SidebarUsageStrip
                    open
                    onOpenChange={mocks.onOpenChange}
                    onOpenUsageDialog={mocks.onOpenUsageDialog}
                    onManageAccounts={mocks.onManageAccounts}
                />,
            );
        });
        act(() => vi.runOnlyPendingTimers());
        expect(mocks.firstActionFocus).toHaveBeenCalledOnce();

        // Drill into Antigravity detail inside popover -> focuses detail back button.
        act(() => {
            renderer.root.findByProps({ testID: 'agent-usage-row-antigravity' }).props.onPress();
        });
        act(() => vi.runOnlyPendingTimers());
        expect(renderer.root.findByProps({ testID: 'agent-usage-detail-antigravity' })).toBeTruthy();
        expect(mocks.backButtonFocus).toHaveBeenCalledOnce();

        // IME composing Escape is ignored completely.
        const imeEscape = { key: 'Escape', isComposing: true, preventDefault: vi.fn(), stopPropagation: vi.fn(), stopImmediatePropagation: vi.fn() };
        act(() => {
            mocks.keydownListeners.forEach((listener) => listener(imeEscape));
        });
        expect(imeEscape.preventDefault).not.toHaveBeenCalled();
        expect(renderer.root.findByProps({ testID: 'agent-usage-detail-antigravity' })).toBeTruthy();

        // Escape while a higher modal (e.g. DesktopSettingsModal) is open is ignored completely.
        mocks.overlaysInDom = [{ getAttribute: (name) => (name === 'aria-modal' ? 'true' : null), contains: () => false }];
        const occludedEscape = { key: 'Escape', preventDefault: vi.fn(), stopPropagation: vi.fn(), stopImmediatePropagation: vi.fn() };
        act(() => {
            mocks.keydownListeners.forEach((listener) => listener(occludedEscape));
        });
        expect(occludedEscape.preventDefault).not.toHaveBeenCalled();
        expect(mocks.onOpenChange).not.toHaveBeenCalled();
        mocks.overlaysInDom = [];

        // First fresh Escape returns to roster overview and restores focus to the originating provider row.
        const escapeEvent1 = { key: 'Escape', repeat: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), stopImmediatePropagation: vi.fn() };
        act(() => {
            mocks.keydownListeners.forEach((listener) => listener(escapeEvent1));
        });
        act(() => vi.runOnlyPendingTimers());
        expect(mocks.onOpenChange).not.toHaveBeenCalled();
        expect(renderer.root.findByProps({ testID: 'agent-usage-roster' })).toBeTruthy();
        expect(mocks.rowAgyFocus).toHaveBeenCalledOnce();

        // Held-down Escape key repeat MUST NOT close popover OR leak to an underlying drawer listener!
        const underlyingDrawerEscape = vi.fn();
        const dispatchEscapeChain = (evt: any) => {
            let stopped = false;
            evt.stopImmediatePropagation = vi.fn(() => { stopped = true; });
            for (const listener of [...mocks.keydownListeners]) {
                listener(evt);
                if (stopped) return;
            }
            underlyingDrawerEscape(evt);
        };
        const repeatEscape = { key: 'Escape', repeat: true, preventDefault: vi.fn(), stopPropagation: vi.fn() };
        act(() => {
            dispatchEscapeChain(repeatEscape);
        });
        expect(mocks.onOpenChange).not.toHaveBeenCalled();
        expect(underlyingDrawerEscape).not.toHaveBeenCalled();

        // Release Escape keyup, then press second fresh Escape -> closes popover with reason 'escape'.
        act(() => {
            mocks.keyupListeners.forEach((listener) => listener({ key: 'Escape', preventDefault: vi.fn(), stopPropagation: vi.fn(), stopImmediatePropagation: vi.fn() }));
        });
        const escapeEvent2 = { key: 'Escape', repeat: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), stopImmediatePropagation: vi.fn() };
        act(() => {
            mocks.keydownListeners.forEach((listener) => listener(escapeEvent2));
        });
        expect(mocks.onOpenChange).toHaveBeenCalledWith(false, 'escape');

        // Rerender closed while user is STILL holding Escape -> repeated Escape keydowns MUST be swallowed
        // and MUST NOT reach underlying global navigation shortcuts (e.g. window.history.back)!
        act(() => {
            renderer.update(
                <SidebarUsageStrip
                    open={false}
                    onOpenChange={mocks.onOpenChange}
                    onOpenUsageDialog={mocks.onOpenUsageDialog}
                    onManageAccounts={mocks.onManageAccounts}
                />,
            );
        });
        const postCloseRepeat = { key: 'Escape', repeat: true, preventDefault: vi.fn(), stopPropagation: vi.fn() };
        act(() => {
            dispatchEscapeChain(postCloseRepeat);
        });
        expect(underlyingDrawerEscape).not.toHaveBeenCalled();

        // Release Escape keyup -> cleans up the one-shot repeat & keyup swallowers cleanly.
        act(() => {
            mocks.keyupListeners.forEach((listener) => listener({ key: 'Escape', preventDefault: vi.fn(), stopPropagation: vi.fn(), stopImmediatePropagation: vi.fn() }));
        });
        act(() => vi.runOnlyPendingTimers());
        expect(mocks.triggerFocus).toHaveBeenCalledOnce();

        act(() => renderer.unmount());
    });

    it('hands off focus to UsageDialog without stealing it back to the sidebar trigger', () => {
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(
                <SidebarUsageStrip
                    open
                    onOpenChange={mocks.onOpenChange}
                    onOpenUsageDialog={mocks.onOpenUsageDialog}
                    onManageAccounts={mocks.onManageAccounts}
                />,
            );
        });

        act(() => {
            renderer.root.findByProps({ testID: 'agent-usage-open-history' }).props.onPress();
        });
        expect(mocks.onOpenChange).toHaveBeenCalledWith(false, 'handoff');
        expect(mocks.onOpenUsageDialog).toHaveBeenCalledWith({ initialTab: 'history' });

        // Close popover after handoff: trigger MUST NOT steal focus from UsageDialog!
        act(() => {
            renderer.update(
                <SidebarUsageStrip
                    open={false}
                    onOpenChange={mocks.onOpenChange}
                    onOpenUsageDialog={mocks.onOpenUsageDialog}
                    onManageAccounts={mocks.onManageAccounts}
                />,
            );
        });
        act(() => vi.runOnlyPendingTimers());
        expect(mocks.triggerFocus).not.toHaveBeenCalled();

        act(() => renderer.unmount());
    });

    it('dismisses on iframe window blur without stealing focus back to trigger', () => {
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(
                <SidebarUsageStrip
                    open
                    onOpenChange={mocks.onOpenChange}
                    onOpenUsageDialog={mocks.onOpenUsageDialog}
                    onManageAccounts={mocks.onManageAccounts}
                />,
            );
        });

        mocks.activeElement = { tagName: 'IFRAME' };
        act(() => {
            mocks.blurListeners.forEach((listener) => listener());
        });
        expect(mocks.onOpenChange).toHaveBeenCalledWith(false, 'outside');

        act(() => {
            renderer.update(
                <SidebarUsageStrip
                    open={false}
                    onOpenChange={mocks.onOpenChange}
                    onOpenUsageDialog={mocks.onOpenUsageDialog}
                    onManageAccounts={mocks.onManageAccounts}
                />,
            );
        });
        act(() => vi.runOnlyPendingTimers());
        expect(mocks.triggerFocus).not.toHaveBeenCalled();

        act(() => renderer.unmount());
    });

    it('shares a single stable controller and Portal instance across distinct collapsed rail and expanded strip mounts', () => {
        const sharedTriggerRef = React.createRef<any>();
        const sharedPopoverRef = React.createRef<any>();
        let renderer: any;
        const renderTree = (collapsed: boolean, open: boolean) => (
            <SidebarUsageProvider
                enabled
                popoverOpen={open}
                railMode={collapsed}
                onOpenChange={mocks.onOpenChange}
                onOpenUsageDialog={mocks.onOpenUsageDialog}
                onManageAccounts={mocks.onManageAccounts}
                triggerRef={sharedTriggerRef}
                popoverRef={sharedPopoverRef}
            >
                {collapsed ? (
                    <SidebarUsageStrip
                        key="rail"
                        railMode
                        open={open}
                        onOpenChange={mocks.onOpenChange}
                        onOpenUsageDialog={mocks.onOpenUsageDialog}
                        onManageAccounts={mocks.onManageAccounts}
                        triggerRef={sharedTriggerRef}
                        popoverRef={sharedPopoverRef}
                    />
                ) : (
                    <SidebarUsageStrip
                        key="expanded"
                        open={open}
                        onOpenChange={mocks.onOpenChange}
                        onOpenUsageDialog={mocks.onOpenUsageDialog}
                        onManageAccounts={mocks.onManageAccounts}
                        triggerRef={sharedTriggerRef}
                        popoverRef={sharedPopoverRef}
                    />
                )}
            </SidebarUsageProvider>
        );

        act(() => {
            renderer = TestRenderer.create(renderTree(true, true));
        });
        expect(mocks.useAgentUsageCalls).toBe(1);
        const initialPopoverNode = renderer.root.findByProps({ 'data-testid': 'sidebar-usage-popover' });
        const initialLiveStatusNodes = renderer.root.findAllByProps({ testID: 'sidebar-usage-strip-error-status' });
        expect(initialLiveStatusNodes).toHaveLength(1);
        const initialLiveStatusNode = initialLiveStatusNodes[0];

        // Drill into Antigravity while collapsed in railMode.
        act(() => {
            renderer.root.findByProps({ testID: 'agent-usage-row-antigravity' }).props.onPress();
        });
        expect(renderer.root.findByProps({ testID: 'agent-usage-detail-antigravity' })).toBeTruthy();

        // Expand sidebar (distinct unmounted/mounted strip instance): controller, Portal AND aria-live stay mounted!
        act(() => {
            renderer.update(renderTree(false, true));
        });
        expect(mocks.useAgentUsageCalls).toBe(1);
        expect(renderer.root.findByProps({ 'data-testid': 'sidebar-usage-popover' })).toBe(initialPopoverNode);
        const expandedLiveStatusNodes = renderer.root.findAllByProps({ testID: 'sidebar-usage-strip-error-status' });
        expect(expandedLiveStatusNodes).toHaveLength(1);
        expect(expandedLiveStatusNodes[0]).toBe(initialLiveStatusNode);
        expect(renderer.root.findByProps({ testID: 'agent-usage-detail-antigravity' })).toBeTruthy();

        // Toggle rail trigger when closed.
        act(() => {
            renderer.update(renderTree(true, false));
        });
        act(() => {
            renderer.root.findByProps({ testID: 'sidebar-usage-rail-trigger' }).props.onPress();
        });
        expect(mocks.onOpenChange).toHaveBeenCalledWith(true, 'trigger');

        act(() => renderer.unmount());
    });

    it('surfaces strip-level refresh errors and stale/rate-limited status in accessible summary alongside live percentages', () => {
        mocks.lastRefreshAllError = 'unsupported-daemon';
        mocks.codexStale = true;
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(
                <SidebarUsageStrip
                    open={false}
                    onOpenChange={mocks.onOpenChange}
                    onOpenUsageDialog={mocks.onOpenUsageDialog}
                    onManageAccounts={mocks.onManageAccounts}
                />,
            );
        });

        const trigger = renderer.root.findByProps({ testID: 'sidebar-usage-strip-trigger' });
        expect(trigger.props.accessibilityLabel).toContain('Codex 56%');
        expect(trigger.props.accessibilityLabel).toContain('usage.rateLimited');
        expect(trigger.props.accessibilityLabel).toContain('usage.daemonUnsupported');
        expect(renderer.root.findByProps({ testID: 'sidebar-usage-strip-refresh-error' })).toBeTruthy();
        const statusEl = renderer.root.findByProps({ testID: 'sidebar-usage-strip-error-status' });
        expect(statusEl.props['aria-live']).toBe('polite');
        const firstText = textValue(statusEl.findByType('Text'));

        // Consecutive identical error increments refreshErrorNonce and toggles live-region text for re-announcement
        // even when SidebarUsageStrip is memoized and receives identical props (and even on +2 multi-provider jumps).
        act(() => {
            mocks.refreshErrorNonce = 2;
            mocks.notifyController();
        });
        const secondText = textValue(renderer.root.findByProps({ testID: 'sidebar-usage-strip-error-status' }).findByType('Text'));
        expect(secondText).not.toBe(firstText);

        act(() => {
            mocks.refreshErrorNonce = 4;
            mocks.notifyController();
        });
        const thirdText = textValue(renderer.root.findByProps({ testID: 'sidebar-usage-strip-error-status' }).findByType('Text'));
        expect(thirdText).not.toBe(secondText);

        // Toggle back to trailing \u200B on mac-1, then switch to mac-2 with the same historical error:
        // live-region text MUST stay byte-for-byte identical (neither adding nor stripping \u200B).
        act(() => {
            mocks.refreshErrorNonce = 5;
            mocks.notifyController();
        });
        const beforeMachineSwitchText = textValue(renderer.root.findByProps({ testID: 'sidebar-usage-strip-error-status' }).findByType('Text'));
        expect(beforeMachineSwitchText).toBe('usage.daemonUnsupported\u200B');

        act(() => {
            mocks.selectedMachineId = 'mac-2';
            mocks.refreshErrorNonce = 9;
            mocks.notifyController();
        });
        const afterMachineSwitchText = textValue(renderer.root.findByProps({ testID: 'sidebar-usage-strip-error-status' }).findByType('Text'));
        expect(afterMachineSwitchText).toBe(beforeMachineSwitchText);

        // Collapsed railMode also mounts the persistent aria-live status node.
        act(() => {
            renderer.update(
                <SidebarUsageStrip
                    railMode
                    open={false}
                    onOpenChange={mocks.onOpenChange}
                    onOpenUsageDialog={mocks.onOpenUsageDialog}
                    onManageAccounts={mocks.onManageAccounts}
                />,
            );
        });
        expect(renderer.root.findByProps({ testID: 'sidebar-usage-strip-error-status' }).props['aria-live']).toBe('polite');

        act(() => renderer.unmount());
    });
});
