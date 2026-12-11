import * as React from 'react';
import { act } from 'react';
// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appThemes } from '@/themePacks';
import { DesktopSettingsModalContext } from './DesktopSettingsModalContext';

const mocks = vi.hoisted(() => ({
    settings: {
        agentInputEnterToSend: true,
        voiceDictationEnabled: false,
        voiceDictationMode: 'toggle',
        voiceDictationShortcut: 'Mod+E',
        voiceAssistantLanguage: null,
        voiceVolcengineVersion: 'v3-key',
        voiceVolcengineApiKey: null as string | null,
        voiceVolcengineAppId: null as string | null,
        voiceVolcengineAccessToken: null as string | null,
        voiceVolcengineResourceId: 'volc.seedasr.sauc.duration',
        voiceVolcengineCustomEndpoint: null as string | null,
    } as Record<string, any>,
    openRoute: vi.fn(),
    startPcmAudioCapture: vi.fn(),
    dictationStart: vi.fn(),
    liveText: '',
    onSetText: vi.fn(),
    multiTextInputRenders: 0,
}));

vi.mock('react-native', async () => {
    const ReactModule = await import('react');
    const Pressable = ReactModule.forwardRef<any, any>(({ children, style, ...props }, ref) =>
        ReactModule.createElement(
            'Pressable',
            { ...props, ref, style: typeof style === 'function' ? style({ pressed: false }) : style },
            typeof children === 'function' ? children({ pressed: false }) : children,
        ));
    return {
        Platform: { OS: 'web', select: (opts: Record<string, unknown>) => opts.web ?? opts.default },
        useWindowDimensions: () => ({ width: 1280, height: 800 }),
        View: ReactModule.forwardRef<any, any>((props, ref) => ReactModule.createElement('View', { ...props, ref })),
        Text: (props: any) => ReactModule.createElement('Text', props),
        ActivityIndicator: (props: any) => ReactModule.createElement('ActivityIndicator', props),
        Pressable,
    };
});

vi.mock('react-native-unistyles', () => ({
    useUnistyles: () => ({ theme: appThemes.caramelLight }),
    StyleSheet: {
        create: (factory: (theme: any, runtime: any) => Record<string, any>) => factory(appThemes.caramelLight, {}),
    },
}));

vi.mock('@expo/vector-icons', () => ({
    Ionicons: (props: any) => React.createElement('Ionicons', props),
}));

vi.mock('@/constants/Typography', () => ({
    Typography: { default: () => ({}), mono: () => ({}) },
}));

vi.mock('@/sync/storage', () => ({
    useSetting: (key: string) => mocks.settings[key],
}));

vi.mock('@/text', () => ({
    getCurrentLanguage: () => 'zh-Hans',
    t: (key: string) => key,
}));

vi.mock('@/modal', () => ({
    Modal: { alert: vi.fn(), confirm: vi.fn() },
}));

vi.mock('@/hooks/useWebPopoverDismiss', () => ({ useWebPopoverDismiss: vi.fn() }));
vi.mock('@/hooks/useComposerAbortConfirmation', () => ({
    useComposerAbortConfirmation: () => ({ confirm: vi.fn(), handleEscape: vi.fn(() => false), isArmed: false }),
}));
vi.mock('@/hooks/useComposerSurface', () => ({ useComposerSurface: () => ({}) }));
vi.mock('./fileWorkspace/context', () => ({ useFileWorkspace: () => null }));
vi.mock('./DesktopReadingWidth', () => ({ useDesktopReadingWidth: () => 960 }));
vi.mock('./DesktopShortcutTooltip', () => ({
    ComposerTooltip: (props: any) => React.createElement('ComposerTooltip', props),
}));
vi.mock('./AgentInputAttachmentStrip', () => ({ AgentInputAttachmentStrip: 'AgentInputAttachmentStrip' }));
vi.mock('./AgentInputAutocomplete', () => ({ AgentInputAutocomplete: 'AgentInputAutocomplete' }));
vi.mock('./ComposerReferenceChips', () => ({ ComposerReferenceChips: 'ComposerReferenceChips' }));
vi.mock('./ComposerContextHost', () => ({ ComposerContextHost: 'ComposerContextHost' }));
vi.mock('./ComposerContextPicker', () => ({ ComposerContextPicker: 'ComposerContextPicker' }));
vi.mock('./DiscussionModeButton', () => ({ DiscussionModeButton: 'DiscussionModeButton' }));
vi.mock('./thinking/ThinkingMode', () => ({ ThinkingModeControl: () => null }));
vi.mock('./SessionComposerModeSelector', () => ({ SessionComposerModeSelector: 'SessionComposerModeSelector' }));
vi.mock('./SessionComposerPermissionSelector', () => ({ SessionComposerPermissionSelector: 'SessionComposerPermissionSelector' }));
vi.mock('./ComposerAgentAction', () => ({ ComposerAgentAction: 'ComposerAgentAction', getComposerAgentActionStyle: () => ({}) }));
vi.mock('./ComposerActionIcon', () => ({ ComposerActionIcon: 'ComposerActionIcon' }));
vi.mock('./StatusDot', () => ({ StatusDot: 'StatusDot' }));
vi.mock('./haptics', () => ({ hapticsLight: vi.fn(), hapticsError: vi.fn() }));
vi.mock('./Shaker', () => ({
    Shaker: React.forwardRef<any, any>((props, ref) => React.createElement('Shaker', { ...props, ref })),
}));
vi.mock('./autocomplete/useActiveWord', () => ({ useActiveWord: () => null }));
vi.mock('./autocomplete/useActiveSuggestions', () => ({ useActiveSuggestions: () => [[], -1, vi.fn(), vi.fn()] }));
vi.mock('./MultiTextInput', () => ({
    MULTI_TEXT_INPUT_FONT_SIZE: 16,
    MULTI_TEXT_INPUT_LINE_HEIGHT: 22,
    MultiTextInput: React.forwardRef<any, any>((props, ref) => {
        mocks.multiTextInputRenders += 1;
        React.useImperativeHandle(ref, () => ({
            getText: () => mocks.liveText,
            setTextAndSelection: (text: string, selection: { start: number; end: number }) => {
                mocks.liveText = text;
                mocks.onSetText(text, selection);
                props.onChangeText?.(text);
                props.onStateChange?.({ text, selection });
            },
            focus: vi.fn(),
            blur: vi.fn(),
        }));
        return React.createElement('MultiTextInput', props);
    }),
}));

vi.mock('@/voice/pcmAudioCapture', () => ({
    startPcmAudioCapture: (...args: any[]) => mocks.startPcmAudioCapture(...args),
}));

vi.mock('@/voice/volcengineDictationClient', () => ({
    volcengineDictationClient: {
        start: (...args: any[]) => mocks.dictationStart(...args),
    },
}));

import { MessageComposer } from './MessageComposer';

describe('MessageComposer voice dictation integration', () => {
    beforeEach(() => {
        mocks.settings.voiceDictationEnabled = false;
        mocks.settings.voiceVolcengineApiKey = null;
        mocks.openRoute.mockReset();
        mocks.startPcmAudioCapture.mockReset();
        mocks.dictationStart.mockReset();
        mocks.liveText = '';
        mocks.onSetText.mockReset();
        mocks.multiTextInputRenders = 0;
    });

    it('hides the voice button when voiceDictationEnabled is false', () => {
        let renderer!: any;
        act(() => {
            renderer = TestRenderer.create(
                <MessageComposer mode="session" sessionId="s1" initialValue="" placeholder="Ask" onSend={vi.fn()} />,
            );
        });
        expect(renderer.root.findAllByProps({ testID: 'message-composer-voice-button' })).toHaveLength(0);
    });

    it('shows voice button left of Send when enabled and opens voice settings if API key is missing', () => {
        mocks.settings.voiceDictationEnabled = true;
        const onSend = vi.fn();
        let renderer!: any;
        act(() => {
            renderer = TestRenderer.create(
                <DesktopSettingsModalContext.Provider
                    value={{ isDesktop: true, openSettings: vi.fn(), openRoute: mocks.openRoute }}
                >
                    <MessageComposer mode="session" sessionId="s1" initialValue="" placeholder="Ask" onSend={onSend} />
                </DesktopSettingsModalContext.Provider>,
            );
        });

        const voiceButton = renderer.root.findByProps({ testID: 'message-composer-voice-button' });
        act(() => {
            voiceButton.props.onPress();
        });

        expect(mocks.openRoute).toHaveBeenCalledWith('/settings/voice');
        expect(onSend).not.toHaveBeenCalled();
    });

    it('streams recognized text into the draft without auto-sending', async () => {
        mocks.settings.voiceDictationEnabled = true;
        mocks.settings.voiceVolcengineApiKey = 'configured-key';
        mocks.liveText = '前缀 ';

        let onAsrEvent: ((event: any) => void) | null = null;
        mocks.startPcmAudioCapture.mockResolvedValue({ stop: vi.fn(async () => undefined) });
        mocks.dictationStart.mockImplementation(async (_cfg: any, cb: (event: any) => void) => {
            onAsrEvent = cb;
            return {
                requestId: 'req-live',
                sendAudio: vi.fn(),
                finish: vi.fn(),
                cancel: vi.fn(),
            };
        });

        const onSend = vi.fn();
        let renderer!: any;
        act(() => {
            renderer = TestRenderer.create(
                <MessageComposer mode="session" sessionId="s1" initialValue="前缀 " placeholder="Ask" onSend={onSend} />,
            );
        });

        await act(async () => {
            renderer.root.findByProps({ testID: 'message-composer-voice-button' }).props.onPress();
        });

        act(() => {
            onAsrEvent?.({ requestId: 'req-live', type: 'ready' });
            onAsrEvent?.({ requestId: 'req-live', type: 'transcript', text: '帮我重构一下', isFinal: false });
            onAsrEvent?.({ requestId: 'req-live', type: 'done', text: '帮我重构一下语音模块。' });
        });

        expect(mocks.liveText).toBe('前缀 帮我重构一下语音模块。');
        expect(onSend).not.toHaveBeenCalled();
    });

    it('cancels in-flight capture cleanly if stopped during connecting or when isSending becomes true', async () => {
        mocks.settings.voiceDictationEnabled = true;
        mocks.settings.voiceVolcengineApiKey = 'configured-key';

        let resolveCapture!: (session: { stop: () => Promise<void> }) => void;
        const stopCapture = vi.fn(async () => undefined);
        mocks.startPcmAudioCapture.mockImplementation(() => new Promise((resolve) => {
            resolveCapture = resolve;
        }));

        let renderer!: any;
        act(() => {
            renderer = TestRenderer.create(
                <MessageComposer mode="session" sessionId="s1" initialValue="" placeholder="Ask" onSend={vi.fn()} />,
            );
        });

        // Start connecting — flush dynamic import microtask so startPcmAudioCapture is in flight
        await act(async () => {
            renderer.root.findByProps({ testID: 'message-composer-voice-button' }).props.onPress();
            await Promise.resolve();
        });
        const buttonWhileConnecting = renderer.root.findByProps({ testID: 'message-composer-voice-button' });
        expect(buttonWhileConnecting.props.disabled).toBe(false);
        expect(resolveCapture).toBeTypeOf('function');

        // User stops while still connecting
        act(() => {
            buttonWhileConnecting.props.onPress();
        });

        // Late getUserMedia capture resolves after user already stopped -> must stop immediately & never connect socket
        await act(async () => {
            resolveCapture({ stop: stopCapture });
            await Promise.resolve();
        });
        expect(stopCapture).toHaveBeenCalledTimes(1);
        expect(mocks.dictationStart).not.toHaveBeenCalled();

        // Also verify isSending=true mid-dictation cancels active session and drops late transcripts
        let onAsrEvent: ((event: any) => void) | null = null;
        const cancelSocket = vi.fn();
        mocks.startPcmAudioCapture.mockResolvedValue({ stop: stopCapture });
        mocks.dictationStart.mockImplementation(async (_cfg: any, cb: (event: any) => void) => {
            onAsrEvent = cb;
            return { requestId: 'req-send-race', sendAudio: vi.fn(), finish: vi.fn(), cancel: cancelSocket };
        });

        await act(async () => {
            renderer.root.findByProps({ testID: 'message-composer-voice-button' }).props.onPress();
        });
        mocks.liveText = ''; // Simulate send clearing the draft
        act(() => {
            renderer.update(
                <MessageComposer mode="session" sessionId="s1" initialValue="" placeholder="Ask" onSend={vi.fn()} isSending />,
            );
        });
        expect(cancelSocket).toHaveBeenCalledTimes(1);
        act(() => {
            onAsrEvent?.({ requestId: 'req-send-race', type: 'transcript', text: '不应该写回', isFinal: false });
        });
        expect(mocks.liveText).toBe('');
    });

    it('does not re-render MessageComposer during audio level bursts and flushes buffered audio when stopped before socket ack', async () => {
        mocks.settings.voiceDictationEnabled = true;
        mocks.settings.voiceVolcengineApiKey = 'configured-key';

        let captureCallbacks: any = null;
        let resolveSocket!: (handle: any) => void;
        const sendAudio = vi.fn();
        const finishSocket = vi.fn();
        mocks.startPcmAudioCapture.mockImplementation(async (cbs: any) => {
            captureCallbacks = cbs;
            return {
                stop: vi.fn(async () => {
                    cbs.onChunk(Uint8Array.from([9, 8, 7]), 0);
                }),
            };
        });
        mocks.dictationStart.mockImplementation(() => new Promise((resolve) => {
            resolveSocket = resolve;
        }));

        const onSend = vi.fn();
        let renderer!: any;
        act(() => {
            renderer = TestRenderer.create(
                <MessageComposer mode="session" sessionId="s1" initialValue="" placeholder="Ask" onSend={onSend} />,
            );
        });

        await act(async () => {
            renderer.root.findByProps({ testID: 'message-composer-voice-button' }).props.onPress();
            await Promise.resolve();
            await Promise.resolve();
        });

        // Enters listening as soon as microphone capture resolves, even while socket ack is still pending
        expect(renderer.root.findByProps({ testID: 'message-composer-voice-meter' })).toBeDefined();

        const rendersBeforeLevelBurst = mocks.multiTextInputRenders;
        act(() => {
            for (let i = 1; i <= 20; i += 1) {
                captureCallbacks.onLevel(i / 20);
            }
            captureCallbacks.onChunk(Uint8Array.from([1, 2, 3, 4]), 0.5);
        });
        expect(mocks.multiTextInputRenders).toBe(rendersBeforeLevelBurst);

        // User stops before socket ack returns -> transitions to finishing, then flushes buffered + tail audio and calls finish once
        await act(async () => {
            renderer.root.findByProps({ testID: 'message-composer-voice-button' }).props.onPress();
            await Promise.resolve();
        });

        await act(async () => {
            resolveSocket({
                requestId: 'req-buffered-stop',
                sendAudio,
                finish: finishSocket,
                cancel: vi.fn(),
            });
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(sendAudio).toHaveBeenCalledTimes(2);
        expect(finishSocket).toHaveBeenCalledTimes(1);
    });
});
