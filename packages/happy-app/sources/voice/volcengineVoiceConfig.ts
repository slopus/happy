import type { Settings } from '@/sync/settings';

export type VolcengineAccessVersion = 'v3-key' | 'legacy' | 'agent-plan';
export type VoiceDictationMode = 'auto' | 'hold' | 'toggle';

export const DEFAULT_VOICE_SHORTCUT = 'Mod+E';
export const DEFAULT_VOLCENGINE_RESOURCE_ID = 'volc.seedasr.sauc.duration';
export const DEFAULT_VOLCENGINE_ENDPOINT = 'wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async';

export const VOLCENGINE_CONSOLE_KEY_URL = 'https://console.volcengine.com/speech/app';
export const VOLCENGINE_ASR_DOCS_URL = 'https://www.volcengine.com/docs/6561/1354869';

export interface VolcengineAsrModelOption {
    readonly resourceId: string;
    readonly titleZh: string;
    readonly titleEn: string;
    readonly subtitleZh: string;
    readonly subtitleEn: string;
    readonly recommended?: boolean;
}

export const VOLCENGINE_ASR_MODELS: readonly VolcengineAsrModelOption[] = [
    {
        resourceId: 'volc.seedasr.sauc.duration',
        titleZh: '豆包流式语音识别模型 2.0',
        titleEn: 'Doubao Streaming ASR 2.0',
        subtitleZh: 'Seed-ASR 2.0 小时版 · 中英混说、上下文理解与标点优化',
        subtitleEn: 'Seed-ASR 2.0 duration billing · high accuracy & punctuation',
        recommended: true,
    },
    {
        resourceId: 'volc.seedasr.sauc.concurrent',
        titleZh: '豆包流式语音识别模型 2.0（并发版）',
        titleEn: 'Doubao Streaming ASR 2.0 (Concurrent)',
        subtitleZh: 'Seed-ASR 2.0 并发计费资源包',
        subtitleEn: 'Seed-ASR 2.0 concurrency billing resource',
    },
    {
        resourceId: 'volc.bigasr.sauc.duration',
        titleZh: '豆包流式语音识别模型 1.0',
        titleEn: 'Doubao Streaming ASR 1.0',
        subtitleZh: '旧版 BigASR 1.0 小时版（兼容已购 1.0 资源包）',
        subtitleEn: 'Legacy BigASR 1.0 duration billing',
    },
];

export interface VolcengineAsrRequestConfig {
    accessVersion: VolcengineAccessVersion;
    apiKey?: string;
    appId?: string;
    accessToken?: string;
    resourceId: string;
    customEndpoint?: string | null;
    language?: string | null;
    sampleRate: number;
}

type VoiceSettingsSlice = Pick<
    Settings,
    | 'voiceAssistantLanguage'
    | 'voiceDictationEnabled'
    | 'voiceDictationMode'
    | 'voiceDictationShortcut'
    | 'voiceVolcengineVersion'
    | 'voiceVolcengineApiKey'
    | 'voiceVolcengineAppId'
    | 'voiceVolcengineAccessToken'
    | 'voiceVolcengineResourceId'
    | 'voiceVolcengineCustomEndpoint'
>;

export function hasVolcengineCredentials(
    settings: Pick<
        VoiceSettingsSlice,
        'voiceVolcengineVersion' | 'voiceVolcengineApiKey' | 'voiceVolcengineAppId' | 'voiceVolcengineAccessToken'
    >,
): boolean {
    if (settings.voiceVolcengineVersion === 'legacy') {
        return Boolean(settings.voiceVolcengineAppId?.trim() && settings.voiceVolcengineAccessToken?.trim());
    }
    return Boolean(settings.voiceVolcengineApiKey?.trim());
}

export function resolveVolcengineAsrRequestConfig(
    settings: Pick<
        VoiceSettingsSlice,
        | 'voiceAssistantLanguage'
        | 'voiceVolcengineVersion'
        | 'voiceVolcengineApiKey'
        | 'voiceVolcengineAppId'
        | 'voiceVolcengineAccessToken'
        | 'voiceVolcengineResourceId'
        | 'voiceVolcengineCustomEndpoint'
    >,
    sampleRate = 16000,
): VolcengineAsrRequestConfig {
    const resourceId = settings.voiceVolcengineResourceId?.trim() || DEFAULT_VOLCENGINE_RESOURCE_ID;
    const customEndpoint = settings.voiceVolcengineCustomEndpoint?.trim() || null;
    const language = settings.voiceAssistantLanguage?.trim() || null;

    if (settings.voiceVolcengineVersion === 'legacy') {
        return {
            accessVersion: 'legacy',
            appId: settings.voiceVolcengineAppId?.trim() || '',
            accessToken: settings.voiceVolcengineAccessToken?.trim() || '',
            resourceId,
            customEndpoint,
            language,
            sampleRate,
        };
    }

    return {
        accessVersion: settings.voiceVolcengineVersion,
        apiKey: settings.voiceVolcengineApiKey?.trim() || '',
        resourceId,
        customEndpoint,
        language,
        sampleRate,
    };
}

// ─── Desktop Keyboard Shortcut Helpers ───────────────────────────────────────

export interface ParsedVoiceShortcut {
    mod: boolean;
    ctrl: boolean;
    alt: boolean;
    shift: boolean;
    key: string; // Upper-case single char or special key name (e.g. 'E', 'Space')
}

export function isMacPlatform(): boolean {
    if (typeof navigator === 'undefined') return false;
    const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform
        ?? navigator.platform
        ?? navigator.userAgent
        ?? '';
    return /mac|iphone|ipad|ipod/i.test(platform);
}

export function parseVoiceShortcut(shortcut: string | null | undefined): ParsedVoiceShortcut {
    const raw = (shortcut || DEFAULT_VOICE_SHORTCUT).trim();
    const parts = raw.split('+').map((p) => p.trim()).filter(Boolean);
    const parsed: ParsedVoiceShortcut = {
        mod: false,
        ctrl: false,
        alt: false,
        shift: false,
        key: 'E',
    };

    for (const part of parts) {
        const lower = part.toLowerCase();
        if (lower === 'mod' || lower === 'cmd' || lower === 'meta' || lower === 'command') {
            parsed.mod = true;
        } else if (lower === 'ctrl' || lower === 'control') {
            parsed.ctrl = true;
        } else if (lower === 'alt' || lower === 'option') {
            parsed.alt = true;
        } else if (lower === 'shift') {
            parsed.shift = true;
        } else {
            parsed.key = part.length === 1 ? part.toUpperCase() : part;
        }
    }

    return parsed;
}

export function formatVoiceShortcutKeys(shortcut: string | null | undefined, isMac = isMacPlatform()): string[] {
    const parsed = parseVoiceShortcut(shortcut);
    const keys: string[] = [];
    if (parsed.mod) keys.push(isMac ? '⌘' : 'Ctrl');
    if (parsed.ctrl && (isMac || !parsed.mod)) keys.push(isMac ? '⌃' : 'Ctrl');
    if (parsed.alt) keys.push(isMac ? '⌥' : 'Alt');
    if (parsed.shift) keys.push(isMac ? '⇧' : 'Shift');
    keys.push(parsed.key === 'Space' ? 'Space' : parsed.key);
    return keys;
}

export function formatVoiceShortcutLabel(shortcut: string | null | undefined, isMac = isMacPlatform()): string {
    const keys = formatVoiceShortcutKeys(shortcut, isMac);
    return isMac ? keys.join('') : keys.join('+');
}

export interface KeyboardEventLike {
    key: string;
    code?: string;
    keyCode?: number;
    metaKey: boolean;
    ctrlKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    isComposing?: boolean;
}

function isImeComposing(event: KeyboardEventLike): boolean {
    return Boolean(event.isComposing || event.keyCode === 229 || event.key === 'Process');
}

function normalizeEventKey(event: KeyboardEventLike): string | null {
    if (event.code && /^Key[A-Z]$/.test(event.code)) {
        return event.code.slice(3);
    }
    if (event.code && /^Digit[0-9]$/.test(event.code)) {
        return event.code.slice(5);
    }
    if (event.code === 'Space' || event.key === ' ') {
        return 'Space';
    }
    const k = event.key;
    if (!k || k === '+') return null;
    if (['Meta', 'Control', 'Alt', 'Shift', 'CapsLock', 'Tab', 'Escape', 'Enter', 'Backspace', 'Delete', 'Process'].includes(k)) {
        return null;
    }
    if (k.length === 1 && /^[a-zA-Z0-9]$/.test(k)) {
        return k.toUpperCase();
    }
    if (/^F([1-9]|1[0-2])$/i.test(k)) {
        return k.toUpperCase();
    }
    return null;
}

export function matchesVoiceShortcut(
    event: KeyboardEventLike,
    shortcut: string | null | undefined,
    isMac = isMacPlatform(),
): boolean {
    if (isImeComposing(event)) return false;
    const parsed = parseVoiceShortcut(shortcut);
    const eventKey = normalizeEventKey(event);
    if (!eventKey || eventKey !== parsed.key) return false;

    const expectedMeta = isMac ? parsed.mod : false;
    const expectedCtrl = isMac ? parsed.ctrl : (parsed.mod || parsed.ctrl);
    return (
        event.metaKey === expectedMeta
        && event.ctrlKey === expectedCtrl
        && event.altKey === parsed.alt
        && event.shiftKey === parsed.shift
    );
}

/**
 * Checks if a `keyup` event releases the shortcut's primary key or one of the
 * shortcut's configured modifier keys (ignoring unrelated modifiers).
 */
export function isVoiceShortcutReleaseKey(
    event: KeyboardEventLike,
    shortcut: string | null | undefined,
    isMac = isMacPlatform(),
): boolean {
    const parsed = parseVoiceShortcut(shortcut);
    const eventKey = normalizeEventKey(event);
    if (eventKey && eventKey === parsed.key) {
        return true;
    }
    if (event.key === 'Meta' && isMac && parsed.mod) return true;
    if (event.key === 'Control' && (parsed.ctrl || (!isMac && parsed.mod))) return true;
    if (event.key === 'Alt' && parsed.alt) return true;
    if (event.key === 'Shift' && parsed.shift) return true;
    return false;
}

/**
 * Captures a user-pressed keyboard shortcut in the Settings recorder.
 * Requires a primary modifier (Cmd/Ctrl/Alt) or F1-F12 so normal typing (including Shift+A)
 * can never be hijacked.
 */
export function captureVoiceShortcutFromKeyEvent(
    event: KeyboardEventLike,
    isMac = isMacPlatform(),
): string | null {
    if (isImeComposing(event)) return null;
    const key = normalizeEventKey(event);
    if (!key) return null;

    const isFunctionKey = /^F([1-9]|1[0-2])$/.test(key);
    const hasPrimaryModifier = event.metaKey || event.ctrlKey || event.altKey;
    if (!hasPrimaryModifier && !isFunctionKey) {
        return null;
    }

    const parts: string[] = [];
    if (isMac) {
        if (event.metaKey) parts.push('Mod');
        if (event.ctrlKey) parts.push('Ctrl');
    } else {
        if (event.ctrlKey || event.metaKey) parts.push('Mod');
    }
    if (event.altKey) parts.push('Alt');
    if (event.shiftKey) parts.push('Shift');
    parts.push(key);
    return parts.join('+');
}

// ─── Non-destructive Composer Dictation Span Helpers ─────────────────────────

export interface DictationAnchor {
    prefix: string;
    suffix: string;
}

export function createDictationAnchor(
    currentText: string,
    selection: { start: number; end: number },
): DictationAnchor {
    const safeStart = Math.max(0, Math.min(selection.start, currentText.length));
    const safeEnd = Math.max(safeStart, Math.min(selection.end, currentText.length));
    return {
        prefix: currentText.slice(0, safeStart),
        suffix: currentText.slice(safeEnd),
    };
}

export function applyDictationSpan(
    anchor: DictationAnchor,
    transcript: string,
): { text: string; cursor: number } {
    const text = `${anchor.prefix}${transcript}${anchor.suffix}`;
    const cursor = anchor.prefix.length + transcript.length;
    return { text, cursor };
}
