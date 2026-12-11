import * as React from 'react';
import { act } from 'react';
// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appThemes } from '@/themePacks';
import { settingsDefaults } from '@/sync/settings';

const mocks = vi.hoisted(() => ({
    theme: null as any,
    settings: {} as Record<string, any>,
    routerPush: vi.fn(),
    testVolcengineVoiceConnection: vi.fn(),
    openExternalUrl: vi.fn(),
}));

vi.mock('react-native', () => ({
    Platform: { OS: 'web', select: (opts: Record<string, unknown>) => opts.web ?? opts.default },
    ActivityIndicator: (props: any) => React.createElement('ActivityIndicator', props),
    Pressable: ({ children, style, ...props }: any) => React.createElement(
        'Pressable',
        { ...props, style: typeof style === 'function' ? style({ pressed: false }) : style },
        typeof children === 'function' ? children({ pressed: false }) : children,
    ),
    TextInput: (props: any) => React.createElement('TextInput', props),
    View: (props: any) => React.createElement('View', props),
}));

vi.mock('react-native-unistyles', () => ({
    useUnistyles: () => ({ theme: mocks.theme }),
    StyleSheet: {
        hairlineWidth: 1,
        create: (factory: (theme: any) => Record<string, any>) => new Proxy({}, {
            get(_target, prop) {
                return factory(mocks.theme)[prop as string];
            },
        }),
    },
}));

vi.mock('@expo/vector-icons', () => ({
    Ionicons: (props: any) => React.createElement('Ionicons', props),
}));

vi.mock('@/components/StyledText', () => ({
    Text: (props: any) => React.createElement('Text', props),
}));

vi.mock('@/components/Item', () => ({
    Item: ({ rightElement, ...props }: any) => React.createElement('Item', props, rightElement),
}));

vi.mock('@/components/ItemGroup', () => ({
    ItemGroup: ({ children, ...props }: any) => React.createElement('ItemGroup', props, children),
}));

vi.mock('@/components/ItemList', () => ({
    ItemList: ({ children, ...props }: any) => React.createElement('ItemList', props, children),
}));

vi.mock('@/components/Switch', () => ({
    Switch: (props: any) => React.createElement('Switch', props),
}));

vi.mock('@/constants/Typography', () => ({
    Typography: {
        default: () => ({}),
        mono: () => ({}),
    },
}));

vi.mock('@/components/DesktopSettingsNavigation', () => ({
    useSettingsRouter: () => ({ push: mocks.routerPush }),
}));

vi.mock('@/auth/AuthContext', () => ({
    useAuth: () => ({ credentials: { token: 'auth-token', secret: 'auth-secret' } }),
}));

vi.mock('@/sync/storage', () => ({
    useSettingMutable: (key: string) => [
        mocks.settings[key],
        (value: any) => {
            mocks.settings[key] = value;
        },
    ],
}));

vi.mock('@/sync/apiVoice', () => ({
    testVolcengineVoiceConnection: (...args: any[]) => mocks.testVolcengineVoiceConnection(...args),
}));

vi.mock('@/text', () => ({
    getCurrentLanguage: () => 'zh-Hans',
    t: (key: string) => key,
}));

vi.mock('@/utils/openExternalUrl', () => ({
    openExternalUrl: (...args: any[]) => mocks.openExternalUrl(...args),
}));

import VoiceSettingsScreen from './voice';

function collectText(node: any): string {
    if (node == null) return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(collectText).join(' ');
    const ownText = [node.props?.title, node.props?.subtitle, node.props?.detail]
        .filter((v) => typeof v === 'string')
        .join(' ');
    const childText = Array.isArray(node.children) ? node.children.map(collectText).join(' ') : '';
    return `${ownText} ${childText}`.trim();
}

describe('VoiceSettingsScreen (Volcengine + Orca UX)', () => {
    beforeEach(() => {
        mocks.theme = appThemes.ginghamDark;
        mocks.settings = { ...settingsDefaults };
        mocks.routerPush.mockReset();
        mocks.testVolcengineVoiceConnection.mockReset();
        mocks.openExternalUrl.mockReset();
    });

    it('renders Orca dictation controls and Volcengine provider configuration without ElevenLabs', () => {
        let renderer!: any;
        act(() => {
            renderer = TestRenderer.create(<VoiceSettingsScreen />);
        });

        expect(renderer.root.findByProps({ testID: 'voice-dictation-enable-switch' }).props.value).toBe(false);
        expect(renderer.root.findByProps({ testID: 'voice-mode-auto' })).toBeDefined();
        expect(renderer.root.findByProps({ testID: 'voice-mode-hold' })).toBeDefined();
        expect(renderer.root.findByProps({ testID: 'voice-mode-toggle' })).toBeDefined();
        expect(renderer.root.findByProps({ testID: 'voice-volcengine-version-v3-key' })).toBeDefined();
        expect(renderer.root.findByProps({ testID: 'voice-volcengine-version-legacy' })).toBeDefined();
        expect(renderer.root.findByProps({ testID: 'voice-volcengine-version-agent-plan' })).toBeDefined();
        expect(renderer.root.findByProps({ testID: 'voice-volcengine-model-volc.seedasr.sauc.duration' })).toBeDefined();

        const visibleText = collectText(renderer.toJSON());
        expect(visibleText).toContain('火山引擎');
        expect(visibleText).toContain('豆包流式语音识别模型 2.0');
        expect(visibleText).not.toContain('ElevenLabs');
    });

    it('switches to legacy App ID + Access Token inputs and runs speed test cleanly', async () => {
        mocks.settings.voiceVolcengineApiKey = 'fake-volc-key';
        mocks.testVolcengineVoiceConnection.mockResolvedValue({
            ok: true,
            connectMs: 95,
            firstResponseMs: 72,
            totalMs: 167,
            endpoint: 'wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async',
            resourceId: 'volc.seedasr.sauc.duration',
        });

        let renderer!: any;
        act(() => {
            renderer = TestRenderer.create(<VoiceSettingsScreen />);
        });

        await act(async () => {
            await renderer.root.findByProps({ testID: 'voice-volcengine-speed-test-button' }).props.onPress();
        });

        expect(mocks.testVolcengineVoiceConnection).toHaveBeenCalledTimes(1);
        const resultBox = renderer.root.findByProps({ testID: 'voice-volcengine-speed-test-result' });
        expect(collectText(resultBox)).toContain('95 ms');

        // Switch to legacy mode and re-render
        act(() => {
            renderer.root.findByProps({ testID: 'voice-volcengine-version-legacy' }).props.onPress();
            renderer.update(<VoiceSettingsScreen />);
        });
        expect(mocks.settings.voiceVolcengineVersion).toBe('legacy');
        expect(renderer.root.findByProps({ testID: 'voice-volcengine-app-id-input' })).toBeDefined();
        expect(renderer.root.findByProps({ testID: 'voice-volcengine-access-token-input' })).toBeDefined();
    });
});
