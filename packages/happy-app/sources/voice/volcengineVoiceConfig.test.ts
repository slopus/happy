import { describe, expect, it } from 'vitest';
import {
    applyDictationSpan,
    captureVoiceShortcutFromKeyEvent,
    createDictationAnchor,
    DEFAULT_VOLCENGINE_RESOURCE_ID,
    formatVoiceShortcutKeys,
    formatVoiceShortcutLabel,
    hasVolcengineCredentials,
    isVoiceShortcutReleaseKey,
    matchesVoiceShortcut,
    resolveVolcengineAsrRequestConfig,
} from './volcengineVoiceConfig';
import {
    downsampleTo16kPcm16,
    PcmChunkAccumulator,
    TARGET_ASR_CHUNK_BYTES,
} from './pcmUtils';

describe('volcengineVoiceConfig', () => {
    it('validates credentials per Volcengine access version', () => {
        expect(hasVolcengineCredentials({
            voiceVolcengineVersion: 'v3-key',
            voiceVolcengineApiKey: 'key-123',
            voiceVolcengineAppId: null,
            voiceVolcengineAccessToken: null,
        })).toBe(true);

        expect(hasVolcengineCredentials({
            voiceVolcengineVersion: 'v3-key',
            voiceVolcengineApiKey: '   ',
            voiceVolcengineAppId: 'app-1',
            voiceVolcengineAccessToken: 'tok-1',
        })).toBe(false);

        expect(hasVolcengineCredentials({
            voiceVolcengineVersion: 'legacy',
            voiceVolcengineApiKey: 'key-123',
            voiceVolcengineAppId: 'app-1',
            voiceVolcengineAccessToken: 'tok-1',
        })).toBe(true);

        expect(hasVolcengineCredentials({
            voiceVolcengineVersion: 'legacy',
            voiceVolcengineApiKey: 'key-123',
            voiceVolcengineAppId: 'app-1',
            voiceVolcengineAccessToken: null,
        })).toBe(false);

        expect(hasVolcengineCredentials({
            voiceVolcengineVersion: 'agent-plan',
            voiceVolcengineApiKey: 'plan-key',
            voiceVolcengineAppId: null,
            voiceVolcengineAccessToken: null,
        })).toBe(true);
    });

    it('resolves request config with defaults and version-specific fields', () => {
        const v3 = resolveVolcengineAsrRequestConfig({
            voiceAssistantLanguage: 'zh-CN',
            voiceVolcengineVersion: 'v3-key',
            voiceVolcengineApiKey: '  my-key  ',
            voiceVolcengineAppId: 'ignored-app',
            voiceVolcengineAccessToken: 'ignored-token',
            voiceVolcengineResourceId: '',
            voiceVolcengineCustomEndpoint: null,
        });
        expect(v3).toEqual({
            accessVersion: 'v3-key',
            apiKey: 'my-key',
            resourceId: DEFAULT_VOLCENGINE_RESOURCE_ID,
            customEndpoint: null,
            language: 'zh-CN',
            sampleRate: 16000,
        });

        const legacy = resolveVolcengineAsrRequestConfig({
            voiceAssistantLanguage: null,
            voiceVolcengineVersion: 'legacy',
            voiceVolcengineApiKey: 'ignored-key',
            voiceVolcengineAppId: 'app-id',
            voiceVolcengineAccessToken: 'acc-token',
            voiceVolcengineResourceId: 'volc.bigasr.sauc.duration',
            voiceVolcengineCustomEndpoint: 'wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async',
        });
        expect(legacy).toEqual({
            accessVersion: 'legacy',
            appId: 'app-id',
            accessToken: 'acc-token',
            resourceId: 'volc.bigasr.sauc.duration',
            customEndpoint: 'wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async',
            language: null,
            sampleRate: 16000,
        });
    });

    it('formats, matches, and captures keyboard shortcuts across macOS and non-macOS', () => {
        expect(formatVoiceShortcutKeys('Mod+E', true)).toEqual(['⌘', 'E']);
        expect(formatVoiceShortcutLabel('Mod+E', true)).toBe('⌘E');
        expect(formatVoiceShortcutKeys('Mod+E', false)).toEqual(['Ctrl', 'E']);
        expect(formatVoiceShortcutLabel('Mod+E', false)).toBe('Ctrl+E');

        expect(matchesVoiceShortcut({
            key: 'e',
            code: 'KeyE',
            metaKey: true,
            ctrlKey: false,
            altKey: false,
            shiftKey: false,
        }, 'Mod+E', true)).toBe(true);

        expect(matchesVoiceShortcut({
            key: 'e',
            code: 'KeyE',
            metaKey: false,
            ctrlKey: true,
            altKey: false,
            shiftKey: false,
        }, 'Mod+E', false)).toBe(true);

        // Ignore IME composition
        expect(matchesVoiceShortcut({
            key: 'e',
            code: 'KeyE',
            metaKey: true,
            ctrlKey: false,
            altKey: false,
            shiftKey: false,
            isComposing: true,
        }, 'Mod+E', true)).toBe(false);

        // Require a modifier for standard keys
        expect(captureVoiceShortcutFromKeyEvent({
            key: 'e',
            code: 'KeyE',
            metaKey: false,
            ctrlKey: false,
            altKey: false,
            shiftKey: false,
        }, true)).toBeNull();

        expect(captureVoiceShortcutFromKeyEvent({
            key: 'd',
            code: 'KeyD',
            metaKey: true,
            ctrlKey: false,
            altKey: false,
            shiftKey: true,
        }, true)).toBe('Mod+Shift+D');

        // Reject bare Shift+letter, '+' key, and IME composing (keyCode 229)
        expect(captureVoiceShortcutFromKeyEvent({
            key: 'A',
            code: 'KeyA',
            metaKey: false,
            ctrlKey: false,
            altKey: false,
            shiftKey: true,
        }, true)).toBeNull();
        expect(captureVoiceShortcutFromKeyEvent({
            key: '+',
            metaKey: true,
            ctrlKey: false,
            altKey: false,
            shiftKey: true,
        }, true)).toBeNull();
        expect(captureVoiceShortcutFromKeyEvent({
            key: 'e',
            code: 'KeyE',
            keyCode: 229,
            metaKey: true,
            ctrlKey: false,
            altKey: false,
            shiftKey: false,
        }, true)).toBeNull();

        // Preserve Ctrl cap alongside Cmd on macOS
        expect(formatVoiceShortcutKeys('Mod+Ctrl+E', true)).toEqual(['⌘', '⌃', 'E']);

        // Release key matching ignores unrelated modifiers
        expect(isVoiceShortcutReleaseKey({
            key: 'Shift',
            metaKey: true,
            ctrlKey: false,
            altKey: false,
            shiftKey: false,
        }, 'Mod+E', true)).toBe(false);
        expect(isVoiceShortcutReleaseKey({
            key: 'Meta',
            metaKey: false,
            ctrlKey: false,
            altKey: false,
            shiftKey: false,
        }, 'Mod+E', true)).toBe(true);
    });

    it('downsamples 48kHz Float32 audio to 16kHz PCM16 and chunks into 200ms packets', () => {
        const samples48k = new Float32Array(48000); // 1 second at 48kHz
        for (let i = 0; i < samples48k.length; i += 1) {
            samples48k[i] = Math.sin((2 * Math.PI * 440 * i) / 48000) * 0.5;
        }
        const { pcm, level } = downsampleTo16kPcm16(samples48k, 48000, 16000);
        expect(pcm.byteLength).toBe(16000 * 2); // 1 second of 16kHz int16
        expect(level).toBeGreaterThan(0.2);

        const accumulator = new PcmChunkAccumulator(TARGET_ASR_CHUNK_BYTES);
        const packets = accumulator.push(pcm);
        expect(packets).toHaveLength(5); // 1000ms / 200ms = 5 packets
        expect(packets[0]!.byteLength).toBe(6400);
        expect(accumulator.flush()).toBeNull();
    });

    it('replaces only the active dictation span at the cursor without duplicating words', () => {
        const anchor = createDictationAnchor('请帮我修复  这个问题', { start: 6, end: 6 });
        const step1 = applyDictationSpan(anchor, '火山');
        expect(step1).toEqual({ text: '请帮我修复 火山 这个问题', cursor: 8 });

        const step2 = applyDictationSpan(anchor, '火山引擎语音识别');
        expect(step2).toEqual({ text: '请帮我修复 火山引擎语音识别 这个问题', cursor: 14 });
    });
});
