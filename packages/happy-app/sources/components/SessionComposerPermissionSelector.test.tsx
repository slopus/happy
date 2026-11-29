vi.mock('react-native-svg', () => ({ default: 'Svg', Path: 'Path', Rect: 'Rect', Circle: 'Circle' }));
import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Modal, Platform } from 'react-native';
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }) }));

// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';

const mocks = vi.hoisted(() => ({
    firstOptionFocus: vi.fn(),
    keydownHandler: null as ((event: any) => void) | null,
    triggerFocus: vi.fn(),
}));

vi.mock('react-native', async () => {
    const ReactModule = await import('react');
    const Pressable = ReactModule.forwardRef<any, any>((props, ref) => {
        ReactModule.useImperativeHandle(ref, () => ({
            focus: props.testID === 'session-composer-permission-trigger'
                ? mocks.triggerFocus
                : props.testID === 'session-composer-permission-option-confirm'
                    ? mocks.firstOptionFocus
                    : vi.fn(),
            measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) => {
                callback(120, 700, 140, 32);
            },
        }), [props.testID]);
        return ReactModule.createElement('Pressable', props, props.children);
    });
    const Modal = (props: any) => props.visible
        ? ReactModule.createElement('Modal', props, props.children)
        : null;

    return {
        Modal,
        KeyboardAvoidingView: 'KeyboardAvoidingView',
        Keyboard: { addListener: () => ({ remove() {} }) },
        LayoutAnimation: { configureNext() {}, Presets: { easeInEaseOut: {} } },
        ScrollView: 'ScrollView',
        Platform: { OS: 'web' },
        Pressable,
        Text: 'Text',
        View: 'View',
        useWindowDimensions: () => ({ width: 390, height: 844 }),
    };
});
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('@/components/haptics', () => ({ hapticsLight: vi.fn() }));
vi.mock('@/constants/Typography', () => ({ Typography: { default: () => ({}) } }));
vi.mock('@/text', () => ({
    t: (key: string) => ({
        'agentInput.taskPermission.title': 'Task permissions',
        'agentInput.taskPermission.confirm': 'Needs confirmation',
        'agentInput.taskPermission.confirmShort': 'Ask first',
        'agentInput.taskPermission.confirmDescription': 'Uses the agent confirmation flow for actions that need extra permission. Device and outer sandbox limits still apply.',
        'agentInput.taskPermission.fullAccess': 'Full access',
        'agentInput.taskPermission.fullAccessShort': 'Full',
        'agentInput.taskPermission.automatic': 'Auto approve',
        'agentInput.taskPermission.automaticDescription': 'Allows workspace operations and asks on failure.',
        'agentInput.codexPermissionMode.readOnly': 'Read Only',
        'agentInput.codexPermissionMode.default': 'CLI settings',
        'agentInput.taskPermission.fullAccessDescription': 'Bypasses agent confirmations where supported. Device and outer sandbox limits still apply.',
        'agentInput.taskPermission.changesNextMessages': 'Applies to messages sent after this change.',
        'agentInput.taskPermission.unavailable': 'Unavailable',
    } as Record<string, string>)[key] ?? key,
}));
vi.mock('react-native-unistyles', () => {
    const theme = {
        colors: {
            button: { primary: { background: '#08f' } },
            divider: '#444',
            input: { background: '#111' },
            shadow: { color: '#000', opacity: 0.2 },
            surfaceHigh: '#222',
            text: '#fff',
            textSecondary: '#aaa',
            warning: '#f90',
            permission: { fullAccess: '#f90' },
        },
    };
    return {
        StyleSheet: {
            hairlineWidth: 1,
            create: (factory: any) => factory(theme),
        },
        useUnistyles: () => ({ theme }),
    };
});

import { SessionComposerPermissionSelector } from './SessionComposerPermissionSelector';

describe('SessionComposerPermissionSelector', () => {
    const originalConsoleError = console.error;
    let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
    let renderer: any;

    beforeEach(() => {
        Platform.OS = 'web';
        vi.useFakeTimers();
        vi.clearAllMocks();
        mocks.keydownHandler = null;
        vi.stubGlobal('window', {
            addEventListener: vi.fn((event: string, handler: (event: any) => void) => {
                if (event === 'keydown') mocks.keydownHandler = handler;
            }),
            removeEventListener: vi.fn(),
        });
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation((...values: unknown[]) => {
            if (values[0] === 'react-test-renderer is deprecated. See https://react.dev/warnings/react-test-renderer') return;
            originalConsoleError(...values);
        });
    });

    afterEach(() => {
        if (renderer) {
            act(() => renderer.unmount());
        }
        renderer = undefined;
        consoleErrorSpy.mockRestore();
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it('uses a native sheet without a trigger measurement and preserves the value across dismiss/reopen', () => {
        Platform.OS = 'android';
        const onLevelChange = vi.fn();
        act(() => { renderer = TestRenderer.create(<SessionComposerPermissionSelector online supported level="confirm"
            unavailableReason={null} onLevelChange={onLevelChange} />); });
        act(() => renderer.root.findByProps({ testID: 'session-composer-permission-trigger' }).props.onPress());
        const panel = renderer.root.findByProps({ testID: 'session-composer-permission-picker' });
        const flatten = (style: any): any => Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean).map(flatten)) : style;
        expect(flatten(panel.props.style).position).not.toBe('absolute');
        act(() => renderer.root.findByProps({ testID: 'session-composer-permission-scrim' }).props.onPress());
        expect(onLevelChange).not.toHaveBeenCalled();
        act(() => renderer.root.findByProps({ testID: 'session-composer-permission-trigger' }).props.onPress());
        expect(renderer.root.findByProps({ testID: 'session-composer-permission-option-confirm' }).props.accessibilityState.checked).toBe(true);
        act(() => renderer.root.findByType(Modal).props.onRequestClose());
        expect(renderer.root.findAllByProps({ testID: 'session-composer-permission-picker' })).toHaveLength(0);
        expect(onLevelChange).not.toHaveBeenCalled();
    });

    it('opens a stable two-level radio dialog with explicit risk descriptions', () => {
        act(() => {
            renderer = TestRenderer.create(
                <SessionComposerPermissionSelector
                    online
                    supported
                    level="confirm"
                    unavailableReason={null}
                    onLevelChange={vi.fn()}
                />,
            );
        });

        const trigger = renderer.root.findByProps({ testID: 'session-composer-permission-trigger' });
        expect(trigger.props.accessibilityRole).toBe('button');
        expect(trigger.props.accessibilityLabel).toBe('Task permissions: Needs confirmation');
        expect(trigger.props['aria-expanded']).toBe(false);
        expect(renderer.root.findByProps({ testID: 'session-composer-permission-trigger-label' }).props.children)
            .toBe('Ask first');

        act(() => trigger.props.onPress());
        const picker = renderer.root.findByProps({ testID: 'session-composer-permission-picker' });
        expect(picker.props.role).toBe('dialog');
        const placement = picker.props.style.find((value: any) => value?.position === 'absolute');
        const dimensions = picker.props.style.find((value: any) => value?.width);
        expect(placement.left).toBeGreaterThanOrEqual(8);
        expect(placement.left + dimensions.width).toBeLessThanOrEqual(382);
        expect(renderer.root.findByProps({ testID: 'session-composer-permission-trigger' }).props['aria-expanded']).toBe(true);

        const confirmOption = renderer.root.findByProps({ testID: 'session-composer-permission-option-confirm' });
        const fullOption = renderer.root.findByProps({ testID: 'session-composer-permission-option-full-access' });
        expect(confirmOption.props.accessibilityRole).toBe('radio');
        expect(confirmOption.props.accessibilityState).toEqual({ checked: true });
        expect(confirmOption.props.accessibilityLabel).toContain('Needs confirmation.');
        expect(confirmOption.props.accessibilityLabel).toContain('agent confirmation flow');
        expect(confirmOption.props.accessibilityLabel).toContain('outer sandbox limits still apply');
        expect(fullOption.props.accessibilityRole).toBe('radio');
        expect(fullOption.props.accessibilityState).toEqual({ checked: false });
        expect(fullOption.props.accessibilityLabel).toContain('Full access.');
        expect(fullOption.props.accessibilityLabel).toContain('where supported');
        expect(fullOption.props.accessibilityLabel).toContain('outer sandbox limits still apply');

        act(() => vi.runOnlyPendingTimers());
        expect(mocks.firstOptionFocus).toHaveBeenCalledOnce();
    });

    it('does not label read-only as confirmation and applies confirmation when selected', async () => {
        const onLevelChange = vi.fn().mockResolvedValue(true);
        act(() => { renderer = TestRenderer.create(<SessionComposerPermissionSelector online supported currentMode="read-only" level={null} unavailableReason={null} onLevelChange={onLevelChange} />); });
        const trigger = renderer.root.findByProps({ testID: 'session-composer-permission-trigger' });
        expect(trigger.props.accessibilityLabel).toBe('Task permissions: Read Only');
        act(() => trigger.props.onPress());
        const option = renderer.root.findByProps({ testID: 'session-composer-permission-option-confirm' });
        expect(option.props.accessibilityState.checked).toBe(false);
        await act(async () => { option.props.onPress(); });
        expect(onLevelChange).toHaveBeenCalledWith('confirm');
    });

    it('shows an unavailable historical automatic policy without offering it or changing the current selection', () => {
        const onLevelChange = vi.fn();
        act(() => { renderer = TestRenderer.create(<SessionComposerPermissionSelector online supported currentMode="safe-yolo" level="automatic" unavailableReason={null} onLevelChange={onLevelChange} />); });
        const trigger = renderer.root.findByProps({ testID: 'session-composer-permission-trigger' });
        expect(trigger.props.accessibilityLabel).toBe('Task permissions: Auto approve · Unavailable');
        act(() => trigger.props.onPress());
        expect(renderer.root.findAllByProps({ testID: 'session-composer-permission-option-automatic' })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'session-composer-permission-option-confirm' })).not.toHaveLength(0);
        expect(onLevelChange).not.toHaveBeenCalled();
    });

    it('offers the restricted automatic option only for supported Codex sessions', async () => {
        const onLevelChange = vi.fn().mockResolvedValue(true);
        act(() => { renderer = TestRenderer.create(<SessionComposerPermissionSelector online supported supportsAutomatic level="confirm" unavailableReason={null} onLevelChange={onLevelChange} />); });
        act(() => renderer.root.findByProps({ testID: 'session-composer-permission-trigger' }).props.onPress());
        const option = renderer.root.findByProps({ testID: 'session-composer-permission-option-automatic' });
        expect(option.props.accessibilityLabel).toContain('asks on failure');
        await act(async () => { option.props.onPress(); });
        expect(onLevelChange).toHaveBeenCalledWith('automatic');
    });

    it('closes on Escape and restores focus to its trigger', () => {
        act(() => {
            renderer = TestRenderer.create(
                <SessionComposerPermissionSelector
                    online
                    supported
                    level="confirm"
                    unavailableReason={null}
                    onLevelChange={vi.fn()}
                />,
            );
        });
        act(() => renderer.root.findByProps({ testID: 'session-composer-permission-trigger' }).props.onPress());
        act(() => vi.runOnlyPendingTimers());

        const preventDefault = vi.fn();
        const stopPropagation = vi.fn();
        act(() => mocks.keydownHandler?.({ key: 'Escape', preventDefault, stopPropagation }));
        expect(renderer.root.findAllByProps({ testID: 'session-composer-permission-picker' })).toHaveLength(0);

        act(() => vi.runOnlyPendingTimers());
        expect(mocks.triggerFocus).toHaveBeenCalledOnce();
        expect(preventDefault).toHaveBeenCalledOnce();
        expect(stopPropagation).toHaveBeenCalledOnce();
    });

    it('restores trigger focus when the full-access confirmation is cancelled', async () => {
        const onLevelChange = vi.fn().mockResolvedValue(false);
        act(() => {
            renderer = TestRenderer.create(
                <SessionComposerPermissionSelector
                    online
                    supported
                    level="confirm"
                    unavailableReason={null}
                    onLevelChange={onLevelChange}
                />,
            );
        });
        act(() => renderer.root.findByProps({ testID: 'session-composer-permission-trigger' }).props.onPress());

        await act(async () => {
            renderer.root.findByProps({ testID: 'session-composer-permission-option-full-access' }).props.onPress();
            await Promise.resolve();
        });
        act(() => vi.runOnlyPendingTimers());

        expect(onLevelChange).toHaveBeenCalledWith('full-access');
        expect(mocks.triggerFocus).toHaveBeenCalled();
        expect(renderer.root.findAllByProps({ testID: 'session-composer-permission-picker' })).toHaveLength(0);
    });

    it('disables unsupported agents with an accurate unavailable label and reason', () => {
        act(() => {
            renderer = TestRenderer.create(
                <SessionComposerPermissionSelector
                    online
                    supported={false}
                    level={null}
                    unavailableReason="This agent does not expose task permissions."
                    onLevelChange={vi.fn()}
                />,
            );
        });

        const trigger = renderer.root.findByProps({ testID: 'session-composer-permission-trigger' });
        expect(trigger.props.disabled).toBe(true);
        expect(trigger.props.accessibilityLabel).toBe('Task permissions: Unavailable');
        expect(trigger.props.accessibilityHint).toBe('This agent does not expose task permissions.');
        expect(renderer.root.findByProps({ testID: 'session-composer-permission-disabled-reason' }).props.children)
            .toBe('This agent does not expose task permissions.');
    });

    it('disables selection while offline without repeating the header status', () => {
        act(() => {
            renderer = TestRenderer.create(
                <SessionComposerPermissionSelector
                    online={false}
                    supported
                    level="full-access"
                    unavailableReason="Machine offline"
                    onLevelChange={vi.fn()}
                />,
            );
        });

        const trigger = renderer.root.findByProps({ testID: 'session-composer-permission-trigger' });
        expect(trigger.props.disabled).toBe(true);
        expect(trigger.props.accessibilityHint).toBe('Machine offline');
        expect(trigger.props.accessibilityLabel).toBe('Task permissions: Full access');
        expect(renderer.root.findByProps({ testID: 'session-composer-permission-trigger-label' }).props.children)
            .toBe('Full');
        expect(renderer.root.findAllByProps({ testID: 'session-composer-permission-disabled-reason' })).toHaveLength(0);
    });
});
