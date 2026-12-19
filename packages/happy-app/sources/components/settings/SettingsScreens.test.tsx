import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error narrow renderer harness
import TestRenderer from 'react-test-renderer';

const mocks = vi.hoisted(() => ({
    platform: 'web',
    settings: {
        viewInline: false,
        expandTodos: false,
        showLineNumbers: true,
        showLineNumbersInToolViews: false,
        wrapLinesInDiffs: false,
        diffStyle: 'unified',
        alwaysShowContextSize: false,
        avatarStyle: 'gradient',
        showFlavorIcons: true,
    } as Record<string, any>,
    localSettings: {
        themePreference: 'adaptive',
        themePack: 'caramel',
        desktopSkinId: 'none',
        mascot: 'marmot',
        hapticFeedbackEnabled: true,
        webSound: {
            enabled: true,
            volume: 0.5,
            scope: 'all',
            muteViewedSession: true,
            sounds: {
                started: 'start',
                completed: 'complete',
                failed: 'error',
                permission: 'approval',
                question: 'approval',
            },
        },
    } as Record<string, any>,
    applyTheme: vi.fn(),
    previewWebSound: vi.fn(),
}));

vi.mock('react-native', () => ({
    Platform: {
        get OS() { return mocks.platform; },
        select: (values: Record<string, unknown>) => values[mocks.platform] ?? values.default,
    },
    Pressable: 'Pressable',
    ScrollView: 'ScrollView',
    Text: 'Text',
    View: 'View',
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('expo-image', () => ({ Image: 'Image' }));
vi.mock('@react-native-community/slider', () => ({ default: 'Slider' }));
vi.mock('@/constants/Typography', () => ({ Typography: { default: () => ({}) } }));
vi.mock('@/components/ItemGroup', () => ({ ItemGroup: 'ItemGroup' }));
vi.mock('@/components/ItemList', () => ({ ItemList: 'ItemList' }));
vi.mock('@/components/Switch', () => ({ Switch: 'Switch' }));
vi.mock('@/components/DesktopSkinPicker', () => ({ DesktopSkinPicker: 'DesktopSkinPicker' }));
vi.mock('@/components/BrowserNotificationSettings', () => ({ BrowserNotificationSettings: 'BrowserNotificationSettings' }));
vi.mock('@/components/ThemeTransition', () => ({ runThemeTransition: (fn: () => void) => fn() }));
vi.mock('@/components/mascots', () => ({
    MASCOT_IDS: ['marmot'],
    getMascotImage: () => 1,
    getMascotName: () => 'Marmot',
    getMascotTheme: () => 'caramel',
}));
vi.mock('@/unistyles', () => ({ applyTheme: mocks.applyTheme }));
vi.mock('@/utils/responsive', () => ({ useIsTablet: () => true }));
vi.mock('@/text', () => ({
    getCurrentLanguage: () => 'zh-Hans',
    t: (key: string) => key,
}));
vi.mock('@/sync/webSoundAlerts', () => ({
    WEB_SOUND_CHOICES: ['off', 'approval', 'complete', 'error', 'start', 'submit'],
    previewWebSound: mocks.previewWebSound,
}));
vi.mock('@/sync/storage', async () => {
    const ReactModule = await import('react');
    return {
        useSettingMutable: (key: string) => {
            const [value, setValue] = ReactModule.useState(mocks.settings[key]);
            return [value, (next: any) => {
                mocks.settings[key] = next;
                setValue(next);
            }];
        },
        useLocalSettingMutable: (key: string) => {
            const [value, setValue] = ReactModule.useState(mocks.localSettings[key]);
            return [value, (next: any) => {
                mocks.localSettings[key] = next;
                setValue(next);
            }];
        },
    };
});
vi.mock('react-native-unistyles', () => ({
    StyleSheet: { hairlineWidth: 1, create: (fn: any) => fn({ colors: { surface: '#111' } }) },
    useUnistyles: () => ({
        theme: {
            colors: {
                surface: '#111',
                surfaceHigh: '#181818',
                surfacePressed: '#222',
                surfaceSelected: '#283544',
                divider: '#333',
                text: '#fff',
                textSecondary: '#aaa',
                textLink: '#6ea8fe',
                accent: '#00ff88',
                modal: { backdrop: 'rgba(0,0,0,0.4)', border: '#444' },
            },
        },
    }),
}));

import AppearanceSettingsScreen from '@/app/(app)/settings/appearance';
import SoundSettingsScreen from '@/app/(app)/settings/sound';
import { SettingsSelect } from './SettingsSelect';

function findHostByTestID(root: any, testID: string) {
    return root.find((node: any) => typeof node.type === 'string' && node.props.testID === testID);
}

describe('Appearance & Sound Settings dropdown selectors', () => {
    let renderer: TestRenderer.ReactTestRenderer | undefined;

    beforeEach(() => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        vi.clearAllMocks();
        mocks.platform = 'web';
        mocks.localSettings.themePreference = 'adaptive';
        mocks.localSettings.themePack = 'caramel';
        mocks.settings.diffStyle = 'unified';
        mocks.settings.avatarStyle = 'gradient';
        mocks.previewWebSound.mockResolvedValue(true);
    });

    afterEach(() => {
        act(() => renderer?.unmount());
        renderer = undefined;
    });

    it('lets Appearance screen select theme, diff style, and avatar style via dropdowns instead of blind click-cycling', () => {
        act(() => { renderer = TestRenderer.create(<AppearanceSettingsScreen />); });

        // Theme preference opens menu and picks 'dark' directly in one selection
        const themeTrigger = findHostByTestID(renderer!.root, 'appearance-theme-preference');
        expect(themeTrigger.props['aria-haspopup']).toBe('listbox');
        act(() => themeTrigger.props.onPress());
        act(() => findHostByTestID(renderer!.root, 'appearance-theme-preference-option-dark').props.onPress());
        expect(mocks.localSettings.themePreference).toBe('dark');
        expect(mocks.applyTheme).toHaveBeenCalledWith('caramel', 'dark');

        // Diff style opens dropdown and selects split
        act(() => findHostByTestID(renderer!.root, 'appearance-diff-style').props.onPress());
        act(() => findHostByTestID(renderer!.root, 'appearance-diff-style-option-split').props.onPress());
        expect(mocks.settings.diffStyle).toBe('split');

        // Avatar style opens dropdown and selects brutalist
        act(() => findHostByTestID(renderer!.root, 'appearance-avatar-style').props.onPress());
        act(() => findHostByTestID(renderer!.root, 'appearance-avatar-style-option-brutalist').props.onPress());
        expect(mocks.settings.avatarStyle).toBe('brutalist');
    });

    it('opens the native theme sheet and switches Terminal from dark to light', () => {
        mocks.platform = 'android';
        mocks.localSettings.themePreference = 'dark';
        mocks.localSettings.themePack = 'terminal';
        act(() => { renderer = TestRenderer.create(<AppearanceSettingsScreen />); });

        const trigger = findHostByTestID(renderer!.root, 'appearance-theme-preference');
        act(() => trigger.props.onPress());
        const menu = findHostByTestID(renderer!.root, 'appearance-theme-preference-menu');
        expect(menu.props.accessibilityRole).toBe('radiogroup');
        const light = findHostByTestID(menu, 'appearance-theme-preference-option-light');
        expect(light.props.accessibilityRole).toBe('radio');
        expect(light.props.accessibilityState.checked).toBe(false);
        act(() => light.props.onPress());

        expect(trigger.props.accessibilityState.expanded).toBe(false);
        expect(mocks.localSettings.themePreference).toBe('light');
        expect(mocks.applyTheme).toHaveBeenCalledWith('terminal', 'light');
    });

    it('exposes native multi-select options as a list of checkboxes', () => {
        mocks.platform = 'android';
        const onChange = vi.fn();
        act(() => {
            renderer = TestRenderer.create(
                <SettingsSelect
                    multiple
                    testID="filters"
                    accessibilityLabel="Filters"
                    values={[]}
                    options={[{ value: 'all', label: 'All' }]}
                    onChange={onChange}
                />
            );
        });
        const trigger = findHostByTestID(renderer!.root, 'filters');
        act(() => trigger.props.onPress());
        const menu = findHostByTestID(renderer!.root, 'filters-menu');
        expect(menu.props.accessibilityRole).toBe('list');
        const option = findHostByTestID(menu, 'filters-option-all');
        expect(option.props.accessibilityRole).toBe('checkbox');
        act(() => option.props.onPress());
        expect(onChange).toHaveBeenCalledWith(['all']);
        expect(trigger.props.accessibilityState.expanded).toBe(true);
    });

    it('uses dropdown selectors for Sound alert scope and per-event sounds alongside preview buttons', async () => {
        act(() => { renderer = TestRenderer.create(<SoundSettingsScreen />); });

        // Scope dropdown selects 'pinned'
        const scopeTrigger = findHostByTestID(renderer!.root, 'web-sound-scope-select');
        expect(scopeTrigger.props['aria-haspopup']).toBe('listbox');
        act(() => scopeTrigger.props.onPress());
        act(() => findHostByTestID(renderer!.root, 'web-sound-scope-pinned').props.onPress());
        expect(mocks.localSettings.webSound.scope).toBe('pinned');

        // Event sound trigger shows current label AND opens dropdown + previews on select
        const completedTrigger = findHostByTestID(renderer!.root, 'web-sound-event-completed');
        expect(completedTrigger.props.accessibilityLabel).toContain('完成');
        act(() => completedTrigger.props.onPress());
        await act(async () => {
            findHostByTestID(renderer!.root, 'web-sound-choice-completed-submit').props.onPress();
        });
        expect(mocks.localSettings.webSound.sounds.completed).toBe('submit');
        expect(mocks.previewWebSound).toHaveBeenCalledWith('submit', 0.5);

        // Preview button works right beside the dropdown
        await act(async () => {
            findHostByTestID(renderer!.root, 'web-sound-preview-completed').props.onPress();
        });
        expect(mocks.previewWebSound).toHaveBeenCalledTimes(2);
    });
});
