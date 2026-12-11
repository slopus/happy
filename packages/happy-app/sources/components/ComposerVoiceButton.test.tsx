import * as React from 'react';
import { act } from 'react';
// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appThemes } from '@/themePacks';
import type { ComposerVoiceDictationController } from '@/voice/useComposerVoiceDictation';

const mocks = vi.hoisted(() => ({
    theme: null as any,
}));

vi.mock('react-native', () => ({
    Platform: { OS: 'web', select: (opts: Record<string, unknown>) => opts.web ?? opts.default },
    ActivityIndicator: (props: any) => React.createElement('ActivityIndicator', props),
    Pressable: ({ children, style, ...props }: any) => React.createElement(
        'Pressable',
        { ...props, style: typeof style === 'function' ? style({ pressed: false }) : style },
        typeof children === 'function' ? children({ pressed: false }) : children,
    ),
    Text: (props: any) => React.createElement('Text', props),
    View: (props: any) => React.createElement('View', props),
}));

vi.mock('react-native-unistyles', () => ({
    useUnistyles: () => ({ theme: mocks.theme }),
    StyleSheet: {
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

vi.mock('@/constants/Typography', () => ({
    Typography: {
        default: () => ({}),
        mono: () => ({}),
    },
}));

vi.mock('@/text', () => ({
    getCurrentLanguage: () => 'zh-Hans',
}));

vi.mock('./DesktopShortcutTooltip', () => ({
    ComposerTooltip: (props: any) => React.createElement('ComposerTooltip', props),
}));

import { ComposerVoiceButton } from './ComposerVoiceButton';

function makeController(overrides: Partial<ComposerVoiceDictationController> = {}): ComposerVoiceDictationController {
    return {
        enabled: true,
        configured: true,
        status: 'idle',
        elapsedSeconds: 0,
        audioLevel: 0,
        mode: 'auto',
        shortcutLabel: '⌘E',
        start: vi.fn(async () => undefined),
        stop: vi.fn(),
        cancel: vi.fn(),
        handleButtonPressIn: vi.fn(),
        handleButtonPressOut: vi.fn(),
        handleButtonPress: vi.fn(),
        ...overrides,
    };
}

describe('ComposerVoiceButton', () => {
    beforeEach(() => {
        mocks.theme = appThemes.caramelLight;
    });

    it('renders nothing when dictation is disabled', () => {
        let renderer!: any;
        act(() => {
            renderer = TestRenderer.create(
                <ComposerVoiceButton dictation={makeController({ enabled: false })} />,
            );
        });
        expect(renderer.toJSON()).toBeNull();
    });

    it('renders idle mic icon when dictation is enabled and shows live meter + timer while listening', () => {
        const controller = makeController({ status: 'idle', configured: true });
        let renderer!: any;
        act(() => {
            renderer = TestRenderer.create(<ComposerVoiceButton dictation={controller} />);
        });

        const button = renderer.root.findByProps({ testID: 'message-composer-voice-button' });
        expect(button.props.accessibilityLabel).toContain('⌘E');

        act(() => {
            renderer.update(
                <ComposerVoiceButton
                    dictation={makeController({ status: 'listening', elapsedSeconds: 7, audioLevel: 0.6 })}
                />,
            );
        });

        const timer = renderer.root.findByProps({ testID: 'message-composer-voice-timer' });
        expect(timer.props.children).toBe('0:07');
        expect(renderer.root.findByProps({ testID: 'message-composer-voice-meter' })).toBeDefined();
    });

    it('consumes non-default dark theme (ginghamDark) tokens without warm default leakage', () => {
        mocks.theme = appThemes.ginghamDark;
        let renderer!: any;
        act(() => {
            renderer = TestRenderer.create(
                <ComposerVoiceButton
                    dictation={makeController({ status: 'listening', elapsedSeconds: 3, audioLevel: 0.5 })}
                />,
            );
        });

        const button = renderer.root.findByProps({ testID: 'message-composer-voice-button' });
        const rawStyle = typeof button.props.style === 'function'
            ? button.props.style({ pressed: false })
            : button.props.style;
        const flattened = ([] as any[]).concat(rawStyle).filter(Boolean);
        const listeningStyle = flattened.find((entry) => entry.backgroundColor === appThemes.ginghamDark.colors.surfaceSelected);
        expect(listeningStyle).toBeDefined();
        expect(listeningStyle.borderColor).toBe(appThemes.ginghamDark.colors.accent);
        expect(listeningStyle.backgroundColor).not.toBe(appThemes.caramelDark.colors.surfaceSelected);
    });

    it('renders the waveform pill immediately during connecting and finishing without flashing a spinner', () => {
        let renderer!: any;
        act(() => {
            renderer = TestRenderer.create(
                <ComposerVoiceButton dictation={makeController({ status: 'connecting' })} />,
            );
        });

        expect(renderer.root.findAllByType('ActivityIndicator')).toHaveLength(0);
        expect(renderer.root.findByProps({ testID: 'message-composer-voice-meter' })).toBeDefined();
        expect(renderer.root.findByProps({ testID: 'message-composer-voice-timer' }).props.children).toBe('0:00');
        expect(renderer.root.findByProps({ testID: 'message-composer-voice-button' }).props.disabled).toBe(false);

        act(() => {
            renderer.update(
                <ComposerVoiceButton dictation={makeController({ status: 'finishing', elapsedSeconds: 4 })} />,
            );
        });

        expect(renderer.root.findAllByType('ActivityIndicator')).toHaveLength(0);
        expect(renderer.root.findByProps({ testID: 'message-composer-voice-meter' })).toBeDefined();
        expect(renderer.root.findByProps({ testID: 'message-composer-voice-button' }).props.disabled).toBe(true);
    });
});
