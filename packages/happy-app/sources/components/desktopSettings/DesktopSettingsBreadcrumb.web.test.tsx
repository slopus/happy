import * as React from 'react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error narrow renderer harness
import TestRenderer from 'react-test-renderer';

vi.mock('react-native', () => ({
    Platform: { OS: 'web' },
    Pressable: 'Pressable',
    Text: 'Text',
    View: 'View',
}));
vi.mock('@/constants/Typography', () => ({ Typography: { default: () => ({}) } }));
vi.mock('@/text', () => ({
    getCurrentLanguage: () => 'zh-Hans',
    t: (key: string) => ({
        'settings.appearance': '外观',
        'settingsSkills.title': 'Skills',
        'settings.machines': '设备',
    }[key] ?? key),
}));
vi.mock('react-native-unistyles', () => {
    const theme = {
        colors: {
            surfacePressed: '#1F2A38',
            textSecondary: '#8FA2B0',
            header: { tint: '#E6EEF5', background: '#1A2330' },
        },
    };
    return {
        StyleSheet: { create: (factory: (t: typeof theme) => any) => factory(theme) },
        useUnistyles: () => ({ theme }),
    };
});

import { DesktopSettingsBreadcrumb } from './DesktopSettingsBreadcrumb.web';

function getTextStrings(root: any): string[] {
    return root.findAllByType('Text').map((node: any) => node.children.join(''));
}

describe('DesktopSettingsBreadcrumb', () => {
    let renderer: TestRenderer.ReactTestRenderer | undefined;

    afterEach(() => {
        act(() => renderer?.unmount());
        renderer = undefined;
    });

    it('renders a two-level breadcrumb on top-level settings sections', () => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        act(() => {
            renderer = TestRenderer.create(
                <DesktopSettingsBreadcrumb
                    rootLabel="设置"
                    activeSection="appearance"
                    routeName="settings/index"
                    routeTitle="设置"
                    canGoBack={false}
                />,
            );
        });

        expect(getTextStrings(renderer!.root)).toEqual(['设置', '/', '外观']);
        expect(renderer!.root.findAllByProps({ testID: 'desktop-settings-breadcrumb-parent' })).toHaveLength(0);
    });

    it('renders a three-level clickable breadcrumb for detail child routes', () => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        const onBack = vi.fn();
        act(() => {
            renderer = TestRenderer.create(
                <DesktopSettingsBreadcrumb
                    rootLabel="设置"
                    activeSection="skills"
                    routeName="settings/skill"
                    routeTitle="my-skill"
                    canGoBack={true}
                    onBackToSection={onBack}
                />,
            );
        });

        expect(getTextStrings(renderer!.root)).toEqual(['设置', '/', 'Skills', '/', 'my-skill']);
        act(() => renderer!.root.findByProps({ testID: 'desktop-settings-breadcrumb-parent' }).props.onPress());
        expect(onBack).toHaveBeenCalledOnce();
    });

    it('uses the active section label instead of repeating Settings for inline settings/index sections', () => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        act(() => {
            renderer = TestRenderer.create(
                <DesktopSettingsBreadcrumb
                    rootLabel="设置"
                    activeSection="machines"
                    routeName="settings/index"
                    routeTitle="设置"
                    canGoBack={false}
                />,
            );
        });
        expect(getTextStrings(renderer!.root)).toEqual(['设置', '/', '设备']);
        expect(renderer!.root.findByProps({ testID: 'desktop-settings-breadcrumb' }).props.accessibilityLabel).toBe('设置路径');
    });

    it('keeps a clickable three-level breadcrumb for detail routes with a custom render-function headerTitle (machine/[id])', () => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        const onBack = vi.fn();
        act(() => {
            renderer = TestRenderer.create(
                <DesktopSettingsBreadcrumb
                    rootLabel="设置"
                    activeSection="machines"
                    routeName="machine/[id]"
                    routeTitle={() => React.createElement('Text', null, 'MacBook Air')}
                    canGoBack={true}
                    onBackToSection={onBack}
                />,
            );
        });
        expect(getTextStrings(renderer!.root)).toEqual(['设置', '/', '设备', '/', 'MacBook Air']);
        act(() => renderer!.root.findByProps({ testID: 'desktop-settings-breadcrumb-parent' }).props.onPress());
        expect(onBack).toHaveBeenCalledOnce();
    });
});
