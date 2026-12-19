import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SkillsScreen from '@/app/(app)/settings/skills';

// react-test-renderer 没有随包发布 TypeScript 声明。
// @ts-expect-error 测试只使用 create/unmount 所需的最小接口。
import TestRenderer from 'react-test-renderer';

const mocks = vi.hoisted(() => ({
    scanSkills: vi.fn(),
}));

vi.mock('react-native', () => ({
    ActivityIndicator: 'ActivityIndicator',
    Platform: { OS: 'ios', select: (v: Record<string, unknown>) => v.ios ?? v.default },
    Pressable: 'Pressable',
    ScrollView: 'ScrollView',
    Text: 'Text',
    TextInput: 'TextInput',
    View: 'View',
}));
vi.mock('expo-router', () => ({
    useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('@/constants/Typography', () => ({ Typography: { default: () => ({}) } }));
vi.mock('@/components/Item', () => ({ Item: 'Item' }));
vi.mock('@/components/ItemGroup', () => ({ ItemGroup: 'ItemGroup' }));
vi.mock('@/components/ItemList', () => ({ ItemList: 'ItemList' }));
vi.mock('@/components/layout', () => ({ layout: { maxWidth: 800 } }));
vi.mock('@/sync/storage', () => ({
    useAllMachines: () => [
        { id: 'machine-a', metadata: { displayName: '机器 A' } },
        { id: 'machine-b', metadata: { displayName: '机器 B' } },
    ],
}));
vi.mock('@/sync/skills', () => ({
    scanSkills: mocks.scanSkills,
}));
vi.mock('react-native-unistyles', () => {
    const theme = {
        colors: {
            accent: '#00ff88',
            button: { primary: { background: '#00ff88' } },
            divider: '#333333',
            input: { background: '#131316', placeholder: '#6b6b76' },
            modal: { backdrop: 'rgba(0,0,0,0.4)', border: '#444444' },
            surface: '#131316',
            surfacePressed: '#1f1f24',
            surfaceSelected: '#283544',
            text: '#ffffff',
            textDestructive: '#ff3b30',
            textLink: '#6ea8fe',
            textSecondary: '#6b6b76',
        },
    };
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
    getCurrentLanguage: () => 'zh-Hans',
    t: (key: string) => ({
        'settingsSkills.machine': '机器',
        'settingsSkills.searchPlaceholder': '搜索名称或触发词…',
    })[key] ?? key,
}));

function findHostByTestID(root: any, testID: string) {
    return root.find((node: any) => typeof node.type === 'string' && node.props.testID === testID);
}

describe('SkillsScreen 可访问语义', () => {
    const originalConsoleError = console.error;
    let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        mocks.scanSkills.mockReset();
        mocks.scanSkills.mockResolvedValue([]);
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation((...values: unknown[]) => {
            if (values[0] === 'react-test-renderer is deprecated. See https://react.dev/warnings/react-test-renderer') return;
            originalConsoleError(...values);
        });
    });

    afterEach(() => {
        consoleErrorSpy.mockRestore();
    });

    it('为紧凑机器下拉选择器和搜索框提供稳定语义，并支持切换机器', async () => {
        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<SkillsScreen />);
        });
        await act(async () => {
            await Promise.resolve();
        });

        const trigger = findHostByTestID(renderer.root, 'skills-machine-select');
        const searchInput = renderer.root.findByType('TextInput');

        expect(trigger.props['aria-haspopup']).toBe('listbox');
        expect(trigger.props['aria-expanded']).toBe(false);
        expect(trigger.props.accessibilityLabel).toBe('机器: 机器 A');
        expect(searchInput.props.accessibilityLabel).toBe('搜索名称或触发词…');

        act(() => trigger.props.onPress());
        const optionA = findHostByTestID(renderer.root, 'skills-machine-option-machine-a');
        const optionB = findHostByTestID(renderer.root, 'skills-machine-option-machine-b');
        expect(optionA.props.accessibilityRole).toBe('radio');
        expect(optionA.props['aria-checked']).toBe(true);
        expect(optionB.props['aria-checked']).toBe(false);

        await act(async () => {
            optionB.props.onPress();
            await Promise.resolve();
        });
        expect(mocks.scanSkills).toHaveBeenLastCalledWith('machine-b');

        act(() => renderer.unmount());
    });
});
