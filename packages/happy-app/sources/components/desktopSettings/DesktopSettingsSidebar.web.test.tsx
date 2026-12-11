import * as React from 'react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error narrow renderer harness
import TestRenderer from 'react-test-renderer';

const themeMock = vi.hoisted(() => ({ current: null as any }));

vi.mock('react-native', () => ({
    Image: 'Image',
    Platform: { OS: 'web', select: (values: Record<string, unknown>) => values.web ?? values.default },
    Pressable: 'Pressable',
    ScrollView: 'ScrollView',
    Text: 'Text',
    TextInput: 'TextInput',
    View: 'View',
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('@/constants/Typography', () => ({ Typography: { default: () => ({}) } }));
vi.mock('@/text', () => ({
    getCurrentLanguage: () => 'zh-Hans',
    t: (key: string) => key,
}));
vi.mock('react-native-unistyles', () => ({
    StyleSheet: {
        hairlineWidth: 1,
        create: (factory: (theme: any) => any) => {
            return new Proxy({}, {
                get: (_target, prop) => factory(themeMock.current)[prop],
            });
        },
    },
    useUnistyles: () => ({ theme: themeMock.current }),
}));

import { appThemes } from '@/themePacks';
import { DesktopSettingsSidebar, isEventOwnedBySettingsModal } from './DesktopSettingsSidebar.web';
import { DesktopSettingsSidebarDataContext } from './DesktopSettingsSidebarData.web';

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

describe('DesktopSettingsSidebar', () => {
    let renderer: TestRenderer.ReactTestRenderer | undefined;

    afterEach(() => {
        act(() => renderer?.unmount());
        renderer = undefined;
    });

    it('uses ginghamDark semantic tokens for sidebar, hover/pressed, and active surfaces without caramel fallback', () => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        themeMock.current = appThemes.ginghamDark;
        const onSelect = vi.fn();

        act(() => {
            renderer = TestRenderer.create(
                <DesktopSettingsSidebarDataContext.Provider
                    value={{
                        showDeveloper: true,
                        onlineMachineCount: 2,
                        profileDisplayName: 'Jacky',
                        profileAvatarUrl: null,
                    }}
                >
                    <DesktopSettingsSidebar activeSection="appearance" onSelectSection={onSelect} />
                </DesktopSettingsSidebarDataContext.Provider>,
            );
        });

        const sidebar = renderer!.root.findByProps({ testID: 'desktop-settings-sidebar' });
        expect(flattenStyle(sidebar.props.style).backgroundColor).toBe(appThemes.ginghamDark.colors.surface);

        const findPressable = (testID: string) => renderer!.root.find((node: any) => node.type === 'Pressable' && node.props.testID === testID);

        const activeRow = findPressable('desktop-settings-nav-appearance');
        const activeStyle = flattenStyle(activeRow.props.style({ pressed: false }));
        expect(activeStyle.backgroundColor).toBe(appThemes.ginghamDark.colors.surfaceSelected);
        expect(activeStyle.backgroundColor).toBe('#283544');

        const inactiveRow = findPressable('desktop-settings-nav-language');
        const normalStyle = flattenStyle(inactiveRow.props.style({ pressed: false }));
        expect(normalStyle.backgroundColor).toBeUndefined();
        const pressedStyle = flattenStyle(inactiveRow.props.style({ pressed: true }));
        expect(pressedStyle.backgroundColor).toBe(appThemes.ginghamDark.colors.surfacePressed);
        expect(pressedStyle.backgroundColor).toBe('#1F2A38');

        act(() => inactiveRow.props.onHoverIn());
        const hoveredRow = findPressable('desktop-settings-nav-language');
        expect(flattenStyle(hoveredRow.props.style({ pressed: false })).backgroundColor).toBe('#1F2A38');

        const devRow = findPressable('desktop-settings-nav-developer');
        expect(devRow).toBeDefined();

        const profileRow = findPressable('desktop-settings-nav-profile');
        expect(profileRow.props.accessibilityLabel).toContain('Jacky');
    });

    it('filters settings via search input, supports keyboard selection, and clears on Escape without bubbling', () => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        themeMock.current = appThemes.caramelLight;
        const onSelect = vi.fn();

        act(() => {
            renderer = TestRenderer.create(
                <DesktopSettingsSidebar activeSection="appearance" onSelectSection={onSelect} />,
            );
        });

        const input = renderer!.root.findByProps({ testID: 'desktop-settings-search-input' });
        act(() => input.props.onChangeText('声音'));
        expect(renderer!.root.findByProps({ testID: 'desktop-settings-search-result-sound' })).toBeDefined();

        const stopPropagation = vi.fn();
        const preventDefault = vi.fn();
        act(() => input.props.onKeyDown({ key: 'Escape', preventDefault, stopPropagation }));
        expect(preventDefault).toHaveBeenCalledOnce();
        expect(stopPropagation).toHaveBeenCalledOnce();
        expect(renderer!.root.findAllByProps({ testID: 'desktop-settings-search-results' })).toHaveLength(0);

        act(() => input.props.onChangeText('codex'));
        act(() => input.props.onKeyDown({ key: 'Enter', preventDefault: vi.fn(), stopPropagation: vi.fn() }));
        expect(onSelect).toHaveBeenCalledOnce();
        expect(['coding-agents', 'device-environment']).toContain(onSelect.mock.calls[0][0].id);

        act(() => input.props.onChangeText('zzzz-nonexistent-setting'));
        expect(renderer!.root.findByProps({ testID: 'desktop-settings-search-empty' })).toBeDefined();
    });

    it('keeps compact search overlay open across input blur so clicking a nav item succeeds', () => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        themeMock.current = appThemes.caramelLight;
        const onSelect = vi.fn();

        act(() => {
            renderer = TestRenderer.create(
                <DesktopSettingsSidebar activeSection="appearance" onSelectSection={onSelect} compact />,
            );
        });

        act(() => renderer!.root.findByProps({ testID: 'desktop-settings-compact-search' }).props.onPress());
        const input = renderer!.root.findByProps({ testID: 'desktop-settings-search-input' });
        act(() => input.props.onBlur());
        expect(renderer!.root.findByProps({ testID: 'desktop-settings-search-input' })).toBeDefined();

        const langRow = renderer!.root.find((node: any) => node.type === 'Pressable' && node.props.testID === 'desktop-settings-nav-language');
        act(() => langRow.props.onPress());
        expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'language' }));
        expect(renderer!.root.findByProps({ testID: 'desktop-settings-compact-search' })).toBeDefined();
    });

    it('hides search results when shrinking to compact rail with an active query so the 56px rail stays navigable', () => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        themeMock.current = appThemes.caramelLight;
        const onSelect = vi.fn();

        act(() => {
            renderer = TestRenderer.create(
                <DesktopSettingsSidebar activeSection="appearance" onSelectSection={onSelect} compact={false} />,
            );
        });
        const input = renderer!.root.findByProps({ testID: 'desktop-settings-search-input' });
        act(() => input.props.onChangeText('github'));
        expect(renderer!.root.findByProps({ testID: 'desktop-settings-search-results' })).toBeDefined();

        act(() => renderer!.update(
            <DesktopSettingsSidebar activeSection="appearance" onSelectSection={onSelect} compact={true} />,
        ));
        expect(renderer!.root.findAllByProps({ testID: 'desktop-settings-search-results' })).toHaveLength(0);
        expect(renderer!.root.findByProps({ testID: 'desktop-settings-compact-search' })).toBeDefined();
        expect(renderer!.root.find((node: any) => node.type === 'Pressable' && node.props.testID === 'desktop-settings-nav-appearance')).toBeDefined();
    });

    it('does not claim keyboard ownership when a higher modal is mounted after the settings modal', () => {
        const modalRoot: any = {
            contains: (node: any) => node === insideTarget,
            compareDocumentPosition: (other: any) => (other === higherDialog ? 4 : 2),
        };
        const insideTarget = { tagName: 'INPUT' };
        const outsideTarget = { tagName: 'BUTTON' };
        const higherDialog = { tagName: 'DIV', contains: () => false };
        const sidebarNode = { closest: () => modalRoot };

        const docNoHigher: any = {
            body: {},
            documentElement: {},
            querySelectorAll: () => [],
        };
        expect(isEventOwnedBySettingsModal(sidebarNode, insideTarget as any, docNoHigher)).toBe(true);

        const docWithHigher: any = {
            body: {},
            documentElement: {},
            querySelectorAll: () => [higherDialog],
        };
        expect(isEventOwnedBySettingsModal(sidebarNode, insideTarget as any, docWithHigher)).toBe(false);

        const prevNode = (globalThis as any).Node;
        (globalThis as any).Node = class MockNode { static DOCUMENT_POSITION_FOLLOWING = 4; };
        try {
            const fakeOutsideNode = new (globalThis as any).Node();
            expect(isEventOwnedBySettingsModal(sidebarNode, fakeOutsideNode, docNoHigher)).toBe(false);
        } finally {
            (globalThis as any).Node = prevNode;
        }
        void outsideTarget;
    });
});
