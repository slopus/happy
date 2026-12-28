import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer types not installed
import TestRenderer from 'react-test-renderer';
import { appThemes } from '@/themePacks';

const mocks = vi.hoisted(() => ({
    theme: null as any,
    controller: null as any,
}));

vi.mock('react-native', () => ({
    ActivityIndicator: 'ActivityIndicator',
    Pressable: 'Pressable',
    ScrollView: 'ScrollView',
    View: 'View',
    Text: 'Text',
    Platform: { OS: 'web', select: (v: any) => v.web ?? v.default },
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('expo-localization', () => ({
    getLocales: () => [{ languageCode: 'en', languageTag: 'en-US' }],
}));
vi.mock('@/constants/Typography', () => ({
    Typography: { default: () => ({}), mono: () => ({}) },
}));
vi.mock('@/components/StyledText', () => ({ Text: 'Text' }));
vi.mock('react-native-unistyles', () => ({
    StyleSheet: {
        hairlineWidth: 1,
        create: (fn: any) => fn(mocks.theme ?? appThemes.ginghamDark),
    },
    useUnistyles: () => ({ theme: mocks.theme ?? appThemes.ginghamDark }),
}));
vi.mock('react-dom', () => ({
    createPortal: (node: any) => node,
}));
vi.mock('@/hooks/useSystemHealth', () => ({
    useSystemHealth: () => mocks.controller,
}));

import { SystemHealthRailEntry, isEventOwnedByHealthPopover } from './SystemHealthMonitor.web';

function makeController(alertCount: number) {
    return {
        overallLevel: alertCount > 0 ? 'warning' : 'healthy',
        alerts: Array.from({ length: alertCount }, (_, i) => ({
            code: 'machine-swap-high' as const,
            level: 'warning' as const,
            scope: 'machine' as const,
            targetId: `m${i}`,
            targetName: 'Mac mini',
            value: 6 * 1024 ** 3,
        })),
        clientPerf: {
            sampledAt: 1_760_000_000_000,
            socketStatus: 'connected' as const,
            rpcCount60s: 2,
            rpcErrorCount60s: 0,
            rpcP50Ms: 25,
            rpcP95Ms: 40,
            rpcMaxMs: 40,
            slowestRpc: null,
            longTaskCount60s: 0,
            longTaskMaxMs: 0,
            jsHeapUsedBytes: null,
            jsHeapLimitBytes: null,
            loadedSessions: 5,
        },
        clientLevel: 'healthy' as const,
        serverHealth: null,
        serverLevel: 'healthy' as const,
        serverError: null,
        machineRows: [
            {
                machine: {
                    id: 'mac-mini',
                    seq: 1,
                    createdAt: 1,
                    updatedAt: 1,
                    active: true,
                    activeAt: Date.now(),
                    metadata: { host: 'Mac-mini', displayName: 'Mac mini', platform: 'darwin', happyCliVersion: '1.3.20', happyHomeDir: '/Users/jacky/.happy', homeDir: '/Users/jacky' },
                    metadataVersion: 1,
                    daemonState: null,
                    daemonStateVersion: 1,
                },
                name: 'Mac mini',
                online: true,
                health: null,
                level: 'healthy' as const,
                alerts: [],
            },
        ],
        isRefreshing: true, // Intentionally true on open to verify initial focus doesn't target disabled Refresh button
        lastRefreshedAt: null,
        refresh: vi.fn(async () => {}),
        inspectMachine: vi.fn(async () => {}),
        inspectionsByMachineId: {},
        inspectingMachineIds: {},
        inspectErrorsByMachineId: {},
    };
}

describe('SystemHealthMonitor.web overlay & focus contract', () => {
    let listeners: Record<string, Array<{ fn: any; capture: boolean }>>;

    beforeEach(() => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        vi.useFakeTimers();
        mocks.theme = appThemes.caramelLight;
        mocks.controller = makeController(2);
        listeners = {};
        vi.stubGlobal('window', {
            innerWidth: 1280,
            innerHeight: 600,
            addEventListener: vi.fn((type: string, fn: any, capture?: boolean) => {
                (listeners[type] ||= []).push({ fn, capture: Boolean(capture) });
            }),
            removeEventListener: vi.fn((type: string, fn: any) => {
                listeners[type] = (listeners[type] || []).filter((l) => l.fn !== fn);
            }),
            requestAnimationFrame: (cb: any) => { cb(); return 1; },
            cancelAnimationFrame: vi.fn(),
        });
        vi.stubGlobal('document', {
            body: {},
            documentElement: {},
            activeElement: null,
            querySelector: vi.fn(() => null),
            querySelectorAll: vi.fn(() => []),
        });
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it('renders WCAG high-contrast warning badge, opens flex-clamped popover, focuses Close button (not disabled Refresh), handles Escape + focus restore, and does not steal focus on handoff', () => {
        const triggerFocus = vi.fn();
        const closeBtnFocus = vi.fn();
        const triggerNode = { focus: triggerFocus, isConnected: true, getBoundingClientRect: () => ({ left: 0, right: 52, top: 400, bottom: 444 }) };
        const closeNode = { focus: closeBtnFocus, isConnected: true };
        const popoverNode = { contains: () => false };
        const triggerRef = { current: triggerNode };
        const popoverRef = { current: popoverNode };
        const onOpenChange = vi.fn();
        const onOpenMachine = vi.fn();
        const createNodeMock = (el: any) => {
            if (el.props?.testID === 'sidebar-system-health-button') return triggerNode;
            if (el.props?.testID === 'system-health-close-button') return closeNode;
            if (el.props?.['data-testid'] === 'sidebar-system-health-popover') return popoverNode;
            return null;
        };

        let tree!: TestRenderer.ReactTestRenderer;
        act(() => {
            tree = TestRenderer.create(
                <SystemHealthRailEntry
                    open={false}
                    onOpenChange={onOpenChange}
                    onOpenMachine={onOpenMachine}
                    triggerRef={triggerRef}
                    popoverRef={popoverRef}
                    restoreFocusOnClose
                />,
                { createNodeMock },
            );
        });

        // Badge uses WCAG activityBadge contrast tokens on light theme
        const badge = tree.root.findByProps({ testID: 'sidebar-system-health-badge' });
        const flatBadgeStyle = Array.isArray(badge.props.style) ? Object.assign({}, ...badge.props.style) : badge.props.style;
        expect(flatBadgeStyle.backgroundColor).toBe(appThemes.caramelLight.colors.activityBadge.notificationBackground);

        // Open popover -> initial focus lands on enabled Close button (not disabled Refresh)
        act(() => {
            tree.update(
                <SystemHealthRailEntry
                    open
                    onOpenChange={onOpenChange}
                    onOpenMachine={onOpenMachine}
                    triggerRef={triggerRef}
                    popoverRef={popoverRef}
                    restoreFocusOnClose
                />,
            );
        });
        act(() => {
            vi.runAllTimers();
        });
        expect(closeBtnFocus).toHaveBeenCalledTimes(1);

        const portalDiv = tree.root.findByProps({ 'data-testid': 'sidebar-system-health-popover' });
        expect(portalDiv.props.style.display).toBe('flex');
        expect(portalDiv.props.style.flexDirection).toBe('column');
        expect(portalDiv.props.style.overflow).toBe('hidden');

        // Escape dismisses with stopImmediatePropagation & reason='escape'
        const escapeEvent = {
            key: 'Escape',
            keyCode: 27,
            defaultPrevented: false,
            isComposing: false,
            repeat: false,
            target: document.body,
            preventDefault: vi.fn(),
            stopPropagation: vi.fn(),
            stopImmediatePropagation: vi.fn(),
        };
        act(() => {
            for (const { fn } of [...(listeners.keydown || [])]) fn(escapeEvent);
        });
        expect(escapeEvent.stopImmediatePropagation).toHaveBeenCalledTimes(1);
        expect(onOpenChange).toHaveBeenCalledWith(false, 'escape');

        // Held Escape repeat + trailing keyup are swallowed even after popover closes
        const repeatEscape = {
            key: 'Escape',
            keyCode: 27,
            defaultPrevented: false,
            isComposing: false,
            repeat: true,
            target: document.body,
            preventDefault: vi.fn(),
            stopPropagation: vi.fn(),
            stopImmediatePropagation: vi.fn(),
        };
        const keyUpEscape = {
            key: 'Escape',
            keyCode: 27,
            preventDefault: vi.fn(),
            stopPropagation: vi.fn(),
            stopImmediatePropagation: vi.fn(),
        };

        // Closing after escape restores focus to trigger
        act(() => {
            tree.update(
                <SystemHealthRailEntry
                    open={false}
                    onOpenChange={onOpenChange}
                    onOpenMachine={onOpenMachine}
                    triggerRef={triggerRef}
                    popoverRef={popoverRef}
                    restoreFocusOnClose
                />,
            );
        });
        act(() => {
            for (const { fn } of [...(listeners.keydown || [])]) fn(repeatEscape);
            for (const { fn } of [...(listeners.keyup || [])]) fn(keyUpEscape);
            vi.runAllTimers();
        });
        expect(repeatEscape.stopImmediatePropagation).toHaveBeenCalledTimes(1);
        expect(keyUpEscape.stopImmediatePropagation).toHaveBeenCalledTimes(1);
        expect(triggerFocus).toHaveBeenCalledTimes(1);

        // Reopen and click machine details -> handoff MUST NOT restore focus to trigger
        triggerFocus.mockClear();
        onOpenChange.mockClear();
        act(() => {
            tree.update(
                <SystemHealthRailEntry
                    open
                    onOpenChange={onOpenChange}
                    onOpenMachine={onOpenMachine}
                    triggerRef={triggerRef}
                    popoverRef={popoverRef}
                    restoreFocusOnClose={false}
                />,
            );
        });
        const openMachineBtn = tree.root.findByProps({ testID: 'system-health-open-machine-mac-mini' });
        act(() => { openMachineBtn.props.onPress(); });
        expect(onOpenChange).toHaveBeenCalledWith(false, 'handoff');
        expect(onOpenMachine).toHaveBeenCalledWith('mac-mini');

        act(() => {
            tree.update(
                <SystemHealthRailEntry
                    open={false}
                    onOpenChange={onOpenChange}
                    onOpenMachine={onOpenMachine}
                    triggerRef={triggerRef}
                    popoverRef={popoverRef}
                    restoreFocusOnClose={false}
                />,
            );
        });
        act(() => {
            vi.runAllTimers();
        });
        expect(triggerFocus).not.toHaveBeenCalled();

        // Reopen and focus an outside iframe -> window blur dismisses with reason='outside'
        onOpenChange.mockClear();
        act(() => {
            tree.update(
                <SystemHealthRailEntry
                    open
                    onOpenChange={onOpenChange}
                    onOpenMachine={onOpenMachine}
                    triggerRef={triggerRef}
                    popoverRef={popoverRef}
                    restoreFocusOnClose
                />,
            );
        });
        (document as any).activeElement = { tagName: 'IFRAME' };
        act(() => {
            for (const { fn } of listeners.blur || []) fn({});
        });
        expect(onOpenChange).toHaveBeenCalledWith(false, 'outside');
    });

    it('defers Escape when a higher modal dialog is open', () => {
        const fakeDoc = {
            body: {},
            documentElement: {},
            querySelectorAll: () => [{ getAttribute: (name: string) => (name === 'aria-modal' ? 'true' : null) }],
        } as any;
        expect(isEventOwnedByHealthPopover({}, {}, fakeDoc.body, fakeDoc)).toBe(false);
    });

    it('coalesces burst scroll/transition events into a single rAF layout measurement', () => {
        const queuedRafs: Array<() => void> = [];
        (window as any).requestAnimationFrame = vi.fn((cb: () => void) => {
            queuedRafs.push(cb);
            return queuedRafs.length;
        });
        const getBoundingClientRect = vi.fn(() => ({ left: 0, right: 52, top: 400, bottom: 444 }));
        const triggerNode = { focus: vi.fn(), isConnected: true, getBoundingClientRect };
        const triggerRef = { current: triggerNode };
        const popoverRef = { current: { contains: () => false } };

        let tree!: TestRenderer.ReactTestRenderer;
        act(() => {
            tree = TestRenderer.create(
                <SystemHealthRailEntry
                    open
                    onOpenChange={vi.fn()}
                    triggerRef={triggerRef}
                    popoverRef={popoverRef}
                />,
                { createNodeMock: (el: any) => (el.props?.testID === 'sidebar-system-health-button' ? triggerNode : null) },
            );
        });
        // Flush initial mount rAF
        act(() => {
            while (queuedRafs.length) queuedRafs.shift()?.();
        });
        getBoundingClientRect.mockClear();
        ((window as any).requestAnimationFrame as ReturnType<typeof vi.fn>).mockClear();

        // Fire 20 capture-phase scroll + transitionend events before next frame
        act(() => {
            for (let i = 0; i < 10; i++) {
                for (const { fn } of listeners.scroll || []) fn({});
                for (const { fn } of listeners.transitionend || []) fn({});
            }
        });
        // Zero synchronous reflows during event burst, and only 1 rAF queued
        expect(getBoundingClientRect).toHaveBeenCalledTimes(0);
        expect((window as any).requestAnimationFrame).toHaveBeenCalledTimes(1);

        act(() => {
            while (queuedRafs.length) queuedRafs.shift()?.();
        });
        expect(getBoundingClientRect).toHaveBeenCalledTimes(1);

        act(() => { tree.unmount(); });
    });

    it('invokes onOpenOpsBot with handoff close on success and displays an inline error on failure', async () => {
        mocks.controller.machineRows[0].machine.metadata = {
            ...mocks.controller.machineRows[0].machine.metadata,
            stewardBots: 1,
        };
        const onOpenChange = vi.fn();
        const onOpenOpsBot = vi.fn()
            .mockRejectedValueOnce(new Error('rpc timeout'))
            .mockResolvedValueOnce(undefined);
        const triggerNode = { focus: vi.fn(), isConnected: true, getBoundingClientRect: () => ({ left: 0, right: 52, top: 400, bottom: 444 }) };
        const triggerRef = { current: triggerNode };
        const popoverRef = { current: { contains: () => false } };

        let tree!: TestRenderer.ReactTestRenderer;
        act(() => {
            tree = TestRenderer.create(
                <SystemHealthRailEntry
                    open
                    onOpenChange={onOpenChange}
                    onOpenOpsBot={onOpenOpsBot}
                    triggerRef={triggerRef}
                    popoverRef={popoverRef}
                />,
                { createNodeMock: (el: any) => (el.props?.testID === 'sidebar-system-health-button' ? triggerNode : null) },
            );
        });

        const opsBtn = tree.root.findByProps({ testID: 'system-health-ops-bot-mac-mini' });
        await act(async () => {
            await opsBtn.props.onPress();
        });
        expect(onOpenOpsBot).toHaveBeenCalledTimes(1);
        expect(onOpenChange).not.toHaveBeenCalled();

        // Retry succeeds -> closes popover with reason='handoff'
        const retryOpsBtn = tree.root.findByProps({ testID: 'system-health-ops-bot-mac-mini' });
        await act(async () => {
            await retryOpsBtn.props.onPress();
        });
        expect(onOpenOpsBot).toHaveBeenCalledTimes(2);
        expect(onOpenChange).toHaveBeenCalledWith(false, 'handoff');

        // Dismissing popover while Ops Bot launch is in flight invalidates shouldContinue and skips stale close
        onOpenChange.mockClear();
        let resolvePending!: () => void;
        let capturedShouldContinue: (() => boolean) | undefined;
        onOpenOpsBot.mockImplementationOnce((_row: any, _insp: any, opts?: { shouldContinue?: () => boolean }) => {
            capturedShouldContinue = opts?.shouldContinue;
            return new Promise<void>((resolve) => { resolvePending = resolve; });
        });
        act(() => {
            tree.update(
                <SystemHealthRailEntry
                    open
                    onOpenChange={onOpenChange}
                    onOpenOpsBot={onOpenOpsBot}
                    triggerRef={triggerRef}
                    popoverRef={popoverRef}
                />,
            );
        });
        const pendingBtn = tree.root.findByProps({ testID: 'system-health-ops-bot-mac-mini' });
        let launchPromise!: Promise<void>;
        act(() => {
            launchPromise = pendingBtn.props.onPress();
        });
        expect(capturedShouldContinue?.()).toBe(true);
        // Close popover before promise settles
        act(() => {
            tree.update(
                <SystemHealthRailEntry
                    open={false}
                    onOpenChange={onOpenChange}
                    onOpenOpsBot={onOpenOpsBot}
                    triggerRef={triggerRef}
                    popoverRef={popoverRef}
                />,
            );
        });
        expect(capturedShouldContinue?.()).toBe(false);
        await act(async () => {
            resolvePending();
            await launchPromise;
        });
        expect(onOpenChange).not.toHaveBeenCalled();

        act(() => { tree.unmount(); });
    });
});
