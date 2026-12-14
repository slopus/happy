import * as React from 'react';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer does not publish declarations.
import TestRenderer from 'react-test-renderer';

const themeHolder = vi.hoisted(() => ({ current: null as any }));

vi.mock('react-native', async () => {
    const ReactModule = await import('react');
    return {
        Platform: {
            OS: 'web',
            select: (spec: Record<string, unknown>) => spec.web ?? spec.default,
        },
        Pressable: ({ children, style, ...props }: any) => ReactModule.createElement(
            'Pressable',
            { ...props, style: typeof style === 'function' ? style({ pressed: false }) : style, styleFn: style },
            typeof children === 'function' ? children({ pressed: false }) : children,
        ),
        Text: 'Text',
    };
});
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('react-native-unistyles', () => ({
    StyleSheet: {
        hairlineWidth: 1,
        create: (factory: any) => factory(themeHolder.current),
    },
    useUnistyles: () => ({ theme: themeHolder.current }),
}));
vi.mock('@/constants/Typography', () => ({ Typography: { default: () => ({}) } }));
vi.mock('@/text', () => ({
    t: (key: string, params?: { title?: string }) => params?.title ? `${key}:${params.title}` : key,
}));

import { appThemes } from '@/themePacks';
themeHolder.current = appThemes.ginghamDark;
const ginghamDark = appThemes.ginghamDark;

const { SideChatParentReturnButton } = await import('./SideChatParentReturnButton');

const flatten = (style: any) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));

describe('SideChatParentReturnButton (ginghamDark theme states)', () => {
    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    });

    it('uses distinct surface, hover/pressed, and keyboard focus tokens in ginghamDark', () => {
        const onPress = vi.fn();
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(
                <SideChatParentReturnButton onPress={onPress} parentTitle="主对话" />,
            );
        });

        const button = () => renderer.root.findByType('Pressable');
        expect(button().props.accessibilityLabel).toBe('sideChat.returnToParentWithTitle:主对话');

        const restStyle = flatten(button().props.style);
        expect(restStyle.backgroundColor).toBe(ginghamDark.colors.surface);
        expect(restStyle.borderColor).toBe(ginghamDark.colors.divider);

        // Hover produces a distinct surfacePressed step in ginghamDark
        act(() => button().props.onHoverIn());
        const hoveredStyle = flatten(button().props.style);
        expect(hoveredStyle.backgroundColor).toBe(ginghamDark.colors.surfacePressed);
        expect(hoveredStyle.backgroundColor).not.toBe(restStyle.backgroundColor);

        // Pressed state also steps to surfacePressed even without hover
        act(() => button().props.onHoverOut());
        const pressedStyle = flatten(button().props.styleFn({ pressed: true }));
        expect(pressedStyle.backgroundColor).toBe(ginghamDark.colors.surfacePressed);

        // Keyboard focus renders visible textLink border token
        act(() => button().props.onFocus());
        expect(flatten(button().props.style).borderColor).toBe(ginghamDark.colors.textLink);
        act(() => button().props.onBlur());
        expect(flatten(button().props.style).borderColor).toBe(ginghamDark.colors.divider);

        act(() => button().props.onPress());
        expect(onPress).toHaveBeenCalledTimes(1);
        act(() => renderer.unmount());
    });

    it('hides visible text label in compact mode while keeping accessible label', () => {
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(
                <SideChatParentReturnButton compact onPress={vi.fn()} />,
            );
        });
        expect(renderer.root.findByProps({ testID: 'sidechat-return-parent' }).props.accessibilityLabel).toBe('sideChat.returnToParent');
        expect(renderer.root.findAllByType('Text')).toHaveLength(0);
        act(() => renderer.unmount());
    });
});
