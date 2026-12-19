import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error narrow renderer harness
import TestRenderer from 'react-test-renderer';

const mocks = vi.hoisted(() => ({
    theme: null as any,
    dismissHandler: null as null | { enabled: boolean; isInside: (node: any) => boolean; onDismiss: () => void },
    portalCalls: [] as Array<{ container: any }>,
}));

vi.mock('react-dom', () => ({
    createPortal: (children: any, container: any) => {
        mocks.portalCalls.push({ container });
        return React.createElement('PortalHost', { container }, children);
    },
}));

vi.mock('react-native', () => ({
    Platform: { OS: 'web', select: (values: Record<string, unknown>) => values.web ?? values.default },
    Pressable: 'Pressable',
    ScrollView: 'ScrollView',
    Text: 'Text',
    TextInput: 'TextInput',
    View: 'View',
}));

vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('@/constants/Typography', () => ({ Typography: { default: () => ({}) } }));
vi.mock('@/text', () => ({ getCurrentLanguage: () => 'zh-Hans' }));
vi.mock('@/hooks/useWebPopoverDismiss', () => ({
    useWebPopoverDismiss: (options: { enabled: boolean; isInside: (node: any) => boolean; onDismiss: () => void }) => {
        mocks.dismissHandler = options;
    },
}));
vi.mock('react-native-unistyles', () => ({
    StyleSheet: {
        hairlineWidth: 1,
        create: (factory: (theme: any) => any) => new Proxy({}, {
            get: (_target, prop) => factory(mocks.theme)[prop],
        }),
    },
    useUnistyles: () => ({ theme: mocks.theme }),
}));

import { appThemes } from '@/themePacks';
import {
    computeSelectPopoverPosition,
    resolveSettingsSelectTriggerLabel,
} from './SettingsSelect.types';
import { SettingsSelect } from './SettingsSelect.web';

function flattenStyle(style: unknown): Record<string, unknown> {
    if (!style) return {};
    if (Array.isArray(style)) {
        return style.reduce<Record<string, unknown>>((acc, part) => ({ ...acc, ...flattenStyle(part) }), {});
    }
    if (typeof style === 'object') {
        return style as Record<string, unknown>;
    }
    return {};
}

function findHostByTestID(root: TestRenderer.ReactTestInstance, testID: string) {
    return root.find((node: any) => typeof node.type === 'string' && node.props.testID === testID);
}

function findAllHostByTestID(root: TestRenderer.ReactTestInstance, testID: string) {
    return root.findAll((node: any) => typeof node.type === 'string' && node.props.testID === testID);
}

describe('SettingsSelect (Web)', () => {
    let renderer: TestRenderer.ReactTestRenderer | undefined;
    let listeners: Record<string, Set<(event: any) => void>>;
    const originalWindow = (globalThis as any).window;
    const originalDocument = (globalThis as any).document;
    const originalRaf = (globalThis as any).requestAnimationFrame;

    beforeEach(() => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        mocks.theme = appThemes.ginghamDark;
        mocks.dismissHandler = null;
        mocks.portalCalls = [];
        listeners = {
            keydown: new Set(),
            keyup: new Set(),
            resize: new Set(),
            scroll: new Set(),
        };
        (globalThis as any).window = {
            innerWidth: 1280,
            innerHeight: 900,
            addEventListener: (type: string, fn: (event: any) => void) => {
                listeners[type] ??= new Set();
                listeners[type].add(fn);
            },
            removeEventListener: (type: string, fn: (event: any) => void) => {
                listeners[type]?.delete(fn);
            },
        };
        (globalThis as any).document = {
            body: { tagName: 'BODY' },
        };
        (globalThis as any).requestAnimationFrame = (cb: () => void) => {
            cb();
            return 1;
        };
    });

    afterEach(() => {
        act(() => renderer?.unmount());
        renderer = undefined;
        (globalThis as any).window = originalWindow;
        (globalThis as any).document = originalDocument;
        (globalThis as any).requestAnimationFrame = originalRaf;
    });

    it('computes below/above flip and clamps horizontal edges within the viewport', () => {
        const below = computeSelectPopoverPosition({
            anchor: { left: 900, top: 100, width: 140, height: 34 },
            viewport: { width: 1000, height: 800 },
            menuMinWidth: 240,
            estimatedHeight: 200,
            align: 'right',
        });
        expect(below.side).toBe('below');
        expect(below.left).toBe(750);
        expect(below.top).toBe(140);

        const above = computeSelectPopoverPosition({
            anchor: { left: 20, top: 720, width: 160, height: 34 },
            viewport: { width: 1000, height: 800 },
            menuMinWidth: 240,
            estimatedHeight: 220,
            align: 'left',
        });
        expect(above.side).toBe('above');
        expect(above.top).toBeLessThan(720);
        expect(above.left).toBe(20);
    });

    it('renders floating portal popover with ginghamDark tokens, selects options, and toggles closed on trigger re-click', () => {
        const onChange = vi.fn();
        act(() => {
            renderer = TestRenderer.create(
                <SettingsSelect
                    testID="perm-select"
                    accessibilityLabel="权限"
                    value="default"
                    options={[
                        { value: 'default', label: '默认' },
                        { value: 'plan', label: '计划模式', description: '先规划再执行' },
                        { value: 'yolo', label: 'Yolo 模式' },
                    ]}
                    onChange={onChange}
                />,
            );
        });

        const trigger = () => findHostByTestID(renderer!.root, 'perm-select');
        expect(trigger().props['aria-expanded']).toBe(false);
        expect(trigger().props['aria-haspopup']).toBe('listbox');
        expect(findAllHostByTestID(renderer!.root, 'perm-select-menu')).toHaveLength(0);

        // Open
        act(() => trigger().props.onPress());
        expect(trigger().props['aria-expanded']).toBe(true);
        const menu = findHostByTestID(renderer!.root, 'perm-select-menu');
        expect(flattenStyle(menu.props.style).backgroundColor).toBe(appThemes.ginghamDark.colors.surface);

        // Selected row uses ginghamDark surfaceSelected (#283544), not caramel fallback
        const defaultOption = findHostByTestID(renderer!.root, 'perm-select-option-default');
        expect(flattenStyle(defaultOption.props.style({ pressed: false })).backgroundColor).toBe('#283544');

        // Re-click trigger closes cleanly
        act(() => trigger().props.onPress());
        expect(findAllHostByTestID(renderer!.root, 'perm-select-menu')).toHaveLength(0);

        // Re-open and choose 'yolo'
        act(() => trigger().props.onPress());
        act(() => findHostByTestID(renderer!.root, 'perm-select-option-yolo').props.onPress());
        expect(onChange).toHaveBeenCalledWith('yolo');
        expect(findAllHostByTestID(renderer!.root, 'perm-select-menu')).toHaveLength(0);
    });

    it('consumes Escape on both keydown and matching keyup so outer settings modal stays open, and restores focus', () => {
        const focus = vi.fn();
        act(() => {
            renderer = TestRenderer.create(
                <SettingsSelect
                    testID="esc-select"
                    accessibilityLabel="模型"
                    value="opus"
                    options={[
                        { value: 'opus', label: 'Opus' },
                        { value: 'sonnet', label: 'Sonnet' },
                    ]}
                    onChange={vi.fn()}
                />,
                {
                    createNodeMock: (element: any) => (
                        element.type === 'Pressable' && element.props?.testID === 'esc-select'
                            ? {
                                focus,
                                getBoundingClientRect: () => ({ left: 200, top: 120, width: 160, height: 34 }),
                                closest: () => null,
                            }
                            : null
                    ),
                },
            );
        });

        act(() => findHostByTestID(renderer!.root, 'esc-select').props.onPress());
        expect(findAllHostByTestID(renderer!.root, 'esc-select-menu')).toHaveLength(1);

        const keyDownEvent = {
            key: 'Escape',
            isComposing: false,
            preventDefault: vi.fn(),
            stopPropagation: vi.fn(),
            stopImmediatePropagation: vi.fn(),
        };
        act(() => {
            for (const fn of listeners.keydown) fn(keyDownEvent);
        });

        expect(keyDownEvent.preventDefault).toHaveBeenCalledOnce();
        expect(keyDownEvent.stopImmediatePropagation).toHaveBeenCalledOnce();
        expect(findAllHostByTestID(renderer!.root, 'esc-select-menu')).toHaveLength(0);
        expect(focus).toHaveBeenCalledOnce();

        const keyUpEvent = {
            key: 'Escape',
            preventDefault: vi.fn(),
            stopPropagation: vi.fn(),
            stopImmediatePropagation: vi.fn(),
        };
        act(() => {
            for (const fn of listeners.keyup) fn(keyUpEvent);
        });
        expect(keyUpEvent.preventDefault).toHaveBeenCalledOnce();
        expect(keyUpEvent.stopImmediatePropagation).toHaveBeenCalledOnce();
    });

    it('supports outside click dismiss without stealing focus back to the trigger', () => {
        const focus = vi.fn();
        act(() => {
            renderer = TestRenderer.create(
                <SettingsSelect
                    testID="outside-select"
                    accessibilityLabel="范围"
                    value="all"
                    options={[
                        { value: 'all', label: '所有会话' },
                        { value: 'current', label: '当前会话' },
                    ]}
                    onChange={vi.fn()}
                />,
                {
                    createNodeMock: (element: any) => (
                        element.type === 'Pressable' && element.props?.testID === 'outside-select'
                            ? { focus, getBoundingClientRect: () => ({ left: 100, top: 100, width: 140, height: 34 }) }
                            : null
                    ),
                },
            );
        });

        act(() => findHostByTestID(renderer!.root, 'outside-select').props.onPress());
        expect(mocks.dismissHandler?.enabled).toBe(true);

        act(() => mocks.dismissHandler?.onDismiss());
        expect(findAllHostByTestID(renderer!.root, 'outside-select-menu')).toHaveLength(0);
        expect(focus).not.toHaveBeenCalled();
    });

    it('closes the first open dropdown automatically when a second dropdown opens', () => {
        act(() => {
            renderer = TestRenderer.create(
                <>
                    <SettingsSelect
                        testID="first-select"
                        accessibilityLabel="第一个"
                        value="a"
                        options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]}
                        onChange={vi.fn()}
                    />
                    <SettingsSelect
                        testID="second-select"
                        accessibilityLabel="第二个"
                        value="x"
                        options={[{ value: 'x', label: 'X' }, { value: 'y', label: 'Y' }]}
                        onChange={vi.fn()}
                    />
                </>,
            );
        });

        act(() => findHostByTestID(renderer!.root, 'first-select').props.onPress());
        expect(findAllHostByTestID(renderer!.root, 'first-select-menu')).toHaveLength(1);
        expect(findAllHostByTestID(renderer!.root, 'second-select-menu')).toHaveLength(0);

        act(() => findHostByTestID(renderer!.root, 'second-select').props.onPress());
        expect(findAllHostByTestID(renderer!.root, 'first-select-menu')).toHaveLength(0);
        expect(findAllHostByTestID(renderer!.root, 'second-select-menu')).toHaveLength(1);
    });

    it('supports keyboard ArrowDown + Enter selection and multi-select summary without closing on toggle', () => {
        const onSingle = vi.fn();
        act(() => {
            renderer = TestRenderer.create(
                <SettingsSelect
                    testID="kb-select"
                    accessibilityLabel="主题"
                    value="adaptive"
                    options={[
                        { value: 'adaptive', label: '跟随系统' },
                        { value: 'light', label: '浅色' },
                        { value: 'dark', label: '深色' },
                    ]}
                    onChange={onSingle}
                />,
            );
        });

        act(() => findHostByTestID(renderer!.root, 'kb-select').props.onPress());
        act(() => {
            for (const fn of listeners.keydown) {
                fn({ key: 'ArrowDown', isComposing: false, preventDefault: vi.fn(), stopPropagation: vi.fn() });
            }
        });
        act(() => {
            for (const fn of listeners.keydown) {
                fn({ key: 'Enter', isComposing: false, preventDefault: vi.fn(), stopPropagation: vi.fn() });
            }
        });
        expect(onSingle).toHaveBeenCalledWith('light');

        // Multi-select keeps popover open and computes summary count
        const onMulti = vi.fn();
        act(() => {
            renderer!.update(
                <SettingsSelect
                    testID="multi-select"
                    accessibilityLabel="导航项"
                    multiple
                    values={['pr', 'usage']}
                    options={[
                        { value: 'pr', label: 'PR' },
                        { value: 'issues', label: '问题' },
                        { value: 'usage', label: '用量' },
                    ]}
                    onChange={onMulti}
                />,
            );
        });

        expect(resolveSettingsSelectTriggerLabel({
            multiple: true,
            accessibilityLabel: '导航项',
            values: ['pr', 'usage'],
            options: [
                { value: 'pr', label: 'PR' },
                { value: 'issues', label: '问题' },
                { value: 'usage', label: '用量' },
            ],
            onChange: onMulti,
        }, true)).toBe('已开启 2/3 项');

        act(() => findHostByTestID(renderer!.root, 'multi-select').props.onPress());
        act(() => findHostByTestID(renderer!.root, 'multi-select-option-issues').props.onPress());
        expect(onMulti).toHaveBeenCalledWith(['pr', 'usage', 'issues']);
        // Popover stays open in multi-select mode
        expect(findAllHostByTestID(renderer!.root, 'multi-select-menu')).toHaveLength(1);
    });
});
