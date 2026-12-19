import * as React from 'react';
import { act } from 'react';
// @ts-expect-error renderer declarations are not installed
import TestRenderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AgentDefaultsSettingsScreen from '@/app/(app)/settings/agents';

const mocks = vi.hoisted(() => ({ overrides: {} as any, save: vi.fn(), reconcile: vi.fn() }));
vi.mock('react-native', () => ({
    View: 'View',
    Text: 'Text',
    Pressable: 'Pressable',
    ScrollView: 'ScrollView',
    Platform: { OS: 'ios', select: (v: Record<string, unknown>) => v.ios ?? v.default },
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('@/constants/Typography', () => ({ Typography: { default: () => ({}) } }));
vi.mock('@/components/layout', () => ({ layout: { maxWidth: 800 } }));
vi.mock('react-native-unistyles', () => ({
    useUnistyles: () => ({
        theme: {
            colors: {
                header: { tint: '#fff' },
                surface: '#111',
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
    StyleSheet: { hairlineWidth: 1, create: (fn: any) => fn({ colors: {} }) },
}));
vi.mock('@/components/ItemGroup', () => ({ ItemGroup: (props: any) => React.createElement('ItemGroup', props, props.children) }));
vi.mock('@/components/ItemList', () => ({ ItemList: (props: any) => React.createElement('ItemList', props, props.children) }));
vi.mock('@/hooks/useNewSessionDraft', () => ({ useNewSessionDraft: { getState: () => ({ reconcileCodexDefaults: mocks.reconcile }) } }));
vi.mock('@/sync/storage', () => ({ useSettingMutable: () => [mocks.overrides, mocks.save] }));
vi.mock('@/text', () => ({ getCurrentLanguage: () => 'zh-Hans', t: (key: string) => key }));

function findHostByTestID(root: any, testID: string) {
    return root.find((node: any) => typeof node.type === 'string' && node.props.testID === testID);
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.overrides = { codex: { permissionMode: 'safe-yolo' } };
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('Agent permission defaults', () => {
    it('shows the unavailable stored policy on the select trigger without offering it or rewriting the override', async () => {
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<AgentDefaultsSettingsScreen />); });

        const trigger = findHostByTestID(renderer.root, 'agent-default-select-codex-permissionMode');
        expect(trigger.props.accessibilityLabel).toContain('agentInput.taskPermission.unavailable');
        expect(trigger.props['aria-expanded']).toBe(false);

        act(() => trigger.props.onPress());
        const menu = findHostByTestID(renderer.root, 'agent-default-select-codex-permissionMode-menu');
        const optionLabels = menu.findAllByType('Text').map((node: any) => node.props.children);
        expect(optionLabels).not.toContain('agentInput.taskPermission.automatic');
        expect(mocks.save).not.toHaveBeenCalled();
        expect(mocks.overrides.codex.permissionMode).toBe('safe-yolo');

        const confirmOption = findHostByTestID(renderer.root, 'agent-default-option-codex-permissionMode-acceptEdits');
        act(() => confirmOption.props.onPress());
        expect(mocks.save).toHaveBeenCalledWith({ codex: { permissionMode: 'acceptEdits' } });

        act(() => renderer.unmount());
    });
});
