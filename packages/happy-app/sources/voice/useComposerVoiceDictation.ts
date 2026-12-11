import * as React from 'react';
import { Platform, View } from 'react-native';
import type { MultiTextInputHandle } from '@/components/MultiTextInput';
import { useOptionalDesktopSettingsModal } from '@/components/DesktopSettingsModalContext';
import { hapticsError, hapticsLight } from '@/components/haptics';
import { Modal } from '@/modal';
import { useSetting } from '@/sync/storage';
import * as textModule from '@/text';
import { startPcmAudioCapture, type PcmAudioCaptureSession } from './pcmAudioCapture';
import {
    volcengineDictationClient,
    type VolcengineAsrSocketEvent,
    type VolcengineDictationSessionHandle,
} from './volcengineDictationClient';
import {
    applyDictationSpan,
    createDictationAnchor,
    DEFAULT_VOLCENGINE_RESOURCE_ID,
    DEFAULT_VOICE_SHORTCUT,
    formatVoiceShortcutLabel,
    hasVolcengineCredentials,
    isMacPlatform,
    isVoiceShortcutReleaseKey,
    matchesVoiceShortcut,
    resolveVolcengineAsrRequestConfig,
    type DictationAnchor,
    type VoiceDictationMode,
    type VolcengineAccessVersion,
} from './volcengineVoiceConfig';

export { applyDictationSpan, createDictationAnchor };
export type { DictationAnchor };

export type ComposerVoiceStatus = 'idle' | 'connecting' | 'listening' | 'finishing';

function isZhLanguage(): boolean {
    try {
        const fn = (textModule as { getCurrentLanguage?: () => string }).getCurrentLanguage;
        return typeof fn === 'function' ? fn().startsWith('zh') : false;
    } catch {
        return false;
    }
}

const HOLD_THRESHOLD_MS = 350;
const FINISH_FALLBACK_TIMEOUT_MS = 5000;

export interface UseComposerVoiceDictationOptions {
    inputRef: React.RefObject<MultiTextInputHandle | null>;
    composerContentRef: React.RefObject<View | null>;
    selection: { start: number; end: number };
    disabled?: boolean;
    onBeforeStart?: () => void;
}

export interface ComposerVoiceDictationController {
    enabled: boolean;
    configured: boolean;
    status: ComposerVoiceStatus;
    startedAt?: number | null;
    elapsedSeconds: number;
    audioLevel: number;
    subscribeAudioLevel?: (listener: (level: number) => void) => () => void;
    mode: VoiceDictationMode;
    shortcutLabel: string;
    start: () => Promise<void>;
    stop: () => void;
    cancel: () => void;
    handleButtonPressIn: () => void;
    handleButtonPressOut: () => void;
    handleButtonPress: () => void;
}

function normalizeMode(value: unknown): VoiceDictationMode {
    return value === 'hold' || value === 'toggle' || value === 'auto' ? value : 'auto';
}

function normalizeVersion(value: unknown): VolcengineAccessVersion {
    return value === 'legacy' || value === 'agent-plan' || value === 'v3-key' ? value : 'v3-key';
}

function normalizeString(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function isElementVisiblyMounted(el: Element): boolean {
    if (!el.isConnected) return false;
    if (el.closest('[inert], [aria-hidden="true"]')) return false;
    return typeof el.getClientRects === 'function' ? el.getClientRects().length > 0 : true;
}

function isComposerElementVisible(node: View | null): boolean {
    if (Platform.OS !== 'web') return true;
    const element = node as unknown as HTMLElement | null;
    if (!element || !isElementVisiblyMounted(element)) return false;

    // Skip global shortcut whenever any visible modal/dialog is mounted above this composer
    if (typeof document !== 'undefined') {
        const overlays = document.querySelectorAll('[aria-modal="true"], [role="dialog"]');
        for (const overlay of Array.from(overlays)) {
            if (!isElementVisiblyMounted(overlay)) continue;
            if (overlay.contains(element)) continue;
            if (typeof element.compareDocumentPosition === 'function') {
                const followingBit = typeof Node !== 'undefined' ? Node.DOCUMENT_POSITION_FOLLOWING : 4;
                if ((element.compareDocumentPosition(overlay) & followingBit) !== 0) {
                    return false;
                }
            } else {
                return false;
            }
        }
    }
    return true;
}

export function useComposerVoiceDictation({
    inputRef,
    composerContentRef,
    selection,
    disabled = false,
    onBeforeStart,
}: UseComposerVoiceDictationOptions): ComposerVoiceDictationController {
    const rawEnabled = useSetting('voiceDictationEnabled');
    const rawMode = useSetting('voiceDictationMode');
    const rawShortcut = useSetting('voiceDictationShortcut');
    const rawLanguage = useSetting('voiceAssistantLanguage');
    const rawVersion = useSetting('voiceVolcengineVersion');
    const rawApiKey = useSetting('voiceVolcengineApiKey');
    const rawAppId = useSetting('voiceVolcengineAppId');
    const rawAccessToken = useSetting('voiceVolcengineAccessToken');
    const rawResourceId = useSetting('voiceVolcengineResourceId');
    const rawCustomEndpoint = useSetting('voiceVolcengineCustomEndpoint');

    const enabled = Boolean(rawEnabled);
    const mode = normalizeMode(rawMode);
    const shortcut = typeof rawShortcut === 'string' && rawShortcut.trim() ? rawShortcut : DEFAULT_VOICE_SHORTCUT;
    const language = normalizeString(rawLanguage);
    const version = normalizeVersion(rawVersion);
    const apiKey = normalizeString(rawApiKey);
    const appId = normalizeString(rawAppId);
    const accessToken = normalizeString(rawAccessToken);
    const resourceId = normalizeString(rawResourceId) ?? DEFAULT_VOLCENGINE_RESOURCE_ID;
    const customEndpoint = normalizeString(rawCustomEndpoint);

    const configured = hasVolcengineCredentials({
        voiceVolcengineVersion: version,
        voiceVolcengineApiKey: apiKey,
        voiceVolcengineAppId: appId,
        voiceVolcengineAccessToken: accessToken,
    });

    const isMac = React.useMemo(() => isMacPlatform(), []);
    const shortcutLabel = React.useMemo(() => formatVoiceShortcutLabel(shortcut, isMac), [shortcut, isMac]);
    const settingsModal = useOptionalDesktopSettingsModal();

    const [status, setStatus] = React.useState<ComposerVoiceStatus>('idle');
    const [startedAt, setStartedAt] = React.useState<number | null>(null);

    const statusRef = React.useRef<ComposerVoiceStatus>('idle');
    statusRef.current = status;
    const selectionRef = React.useRef(selection);
    selectionRef.current = selection;

    const captureRef = React.useRef<PcmAudioCaptureSession | null>(null);
    const socketSessionRef = React.useRef<VolcengineDictationSessionHandle | null>(null);
    const anchorRef = React.useRef<DictationAnchor | null>(null);
    const pendingChunksRef = React.useRef<Uint8Array[]>([]);
    const finishRequestedRef = React.useRef(false);
    const captureStopPromiseRef = React.useRef<Promise<void> | null>(null);
    const finishFallbackTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    const mountedRef = React.useRef(true);
    const runTokenRef = React.useRef(0);

    // Cached mic permission state on Web so repeat dictations overlap mic startup with socket handshake.
    const micPermissionGrantedRef = React.useRef(false);

    // Ref-based audio level pub/sub so 30fps meter updates never re-render MessageComposer.
    const audioLevelRef = React.useRef(0);
    const audioLevelListenersRef = React.useRef<Set<(level: number) => void>>(new Set());

    // Track press-and-hold timing for auto / hold modes
    const buttonPressDownAtRef = React.useRef<number | null>(null);
    const buttonStartedOnPressInRef = React.useRef(false);
    const shortcutPressDownAtRef = React.useRef<number | null>(null);
    const shortcutStartedOnKeyDownRef = React.useRef(false);

    const emitAudioLevel = React.useCallback((level: number) => {
        audioLevelRef.current = level;
        for (const listener of audioLevelListenersRef.current) {
            listener(level);
        }
    }, []);

    const subscribeAudioLevel = React.useCallback((listener: (level: number) => void) => {
        audioLevelListenersRef.current.add(listener);
        listener(audioLevelRef.current);
        return () => {
            audioLevelListenersRef.current.delete(listener);
        };
    }, []);

    const setStatusSafe = React.useCallback((next: ComposerVoiceStatus) => {
        statusRef.current = next;
        if (mountedRef.current) {
            setStatus(next);
        }
    }, []);

    const setStartedAtSafe = React.useCallback((next: number | null) => {
        if (mountedRef.current) {
            setStartedAt(next);
        }
    }, []);

    const clearTimers = React.useCallback(() => {
        if (finishFallbackTimerRef.current) {
            clearTimeout(finishFallbackTimerRef.current);
            finishFallbackTimerRef.current = null;
        }
    }, []);

    const stopCaptureOnly = React.useCallback(async () => {
        const capture = captureRef.current;
        captureRef.current = null;
        if (capture) {
            try {
                await capture.stop();
            } catch {
                // ignore
            }
        }
    }, []);

    const resetToIdle = React.useCallback((focusInput = false) => {
        clearTimers();
        socketSessionRef.current = null;
        anchorRef.current = null;
        pendingChunksRef.current = [];
        finishRequestedRef.current = false;
        captureStopPromiseRef.current = null;
        buttonPressDownAtRef.current = null;
        buttonStartedOnPressInRef.current = false;
        shortcutPressDownAtRef.current = null;
        shortcutStartedOnKeyDownRef.current = false;
        emitAudioLevel(0);
        setStartedAtSafe(null);
        setStatusSafe('idle');
        if (focusInput) {
            inputRef.current?.focus();
        }
    }, [clearTimers, emitAudioLevel, inputRef, setStartedAtSafe, setStatusSafe]);

    // Track Web microphone permission state when enabled so repeat dictations
    // can overlap socket/Volcengine handshake with microphone startup.
    React.useEffect(() => {
        if (!enabled || Platform.OS !== 'web' || typeof navigator === 'undefined' || !navigator.permissions?.query) {
            return;
        }
        let cancelled = false;
        let permissionStatus: PermissionStatus | null = null;
        const handlePermissionChange = () => {
            if (!cancelled && permissionStatus) {
                micPermissionGrantedRef.current = permissionStatus.state === 'granted';
            }
        };
        void navigator.permissions
            .query({ name: 'microphone' as PermissionName })
            .then((result) => {
                if (cancelled) return;
                permissionStatus = result;
                micPermissionGrantedRef.current = result.state === 'granted';
                result.addEventListener?.('change', handlePermissionChange);
            })
            .catch(() => undefined);
        return () => {
            cancelled = true;
            permissionStatus?.removeEventListener?.('change', handlePermissionChange);
        };
    }, [enabled]);

    const applyTranscript = React.useCallback((transcript: string) => {
        const anchor = anchorRef.current;
        const input = inputRef.current;
        if (!anchor || !input || !transcript) return;
        const next = applyDictationSpan(anchor, transcript);
        input.setTextAndSelection(next.text, { start: next.cursor, end: next.cursor });
    }, [inputRef]);

    const openVoiceSettings = React.useCallback(() => {
        if (settingsModal) {
            settingsModal.openRoute('/settings/voice');
            return;
        }
        const isZh = isZhLanguage();
        Modal.alert(
            isZh ? '尚未配置火山引擎语音' : 'Volcengine voice not configured',
            isZh
                ? '请前往「设置 → 语音」填写火山引擎 API Key 后再开始语音听写。'
                : 'Open Settings → Voice and enter your Volcengine API Key to use voice dictation.',
        );
    }, [settingsModal]);

    const start = React.useCallback(async () => {
        if (!enabled || disabled) return;
        if (statusRef.current !== 'idle') return;

        if (!configured) {
            hapticsLight();
            openVoiceSettings();
            return;
        }

        onBeforeStart?.();
        hapticsLight();

        const runToken = ++runTokenRef.current;
        const liveText = inputRef.current?.getText() ?? '';
        anchorRef.current = createDictationAnchor(liveText, selectionRef.current);
        pendingChunksRef.current = [];
        finishRequestedRef.current = false;
        emitAudioLevel(0);
        setStartedAtSafe(null);
        setStatusSafe('connecting');

        const asrConfig = resolveVolcengineAsrRequestConfig({
            voiceAssistantLanguage: language,
            voiceVolcengineVersion: version,
            voiceVolcengineApiKey: apiKey,
            voiceVolcengineAppId: appId,
            voiceVolcengineAccessToken: accessToken,
            voiceVolcengineResourceId: resourceId,
            voiceVolcengineCustomEndpoint: customEndpoint,
        });

        const handleAsrEvent = (event: VolcengineAsrSocketEvent) => {
            if (runTokenRef.current !== runToken) return;
            if (event.type === 'ready') {
                if (statusRef.current === 'connecting' && captureRef.current) {
                    setStartedAtSafe(Date.now());
                    setStatusSafe('listening');
                }
                return;
            }
            if (event.type === 'transcript') {
                applyTranscript(event.text);
                return;
            }
            if (event.type === 'done') {
                runTokenRef.current += 1;
                if (event.text) {
                    applyTranscript(event.text);
                }
                void stopCaptureOnly();
                resetToIdle(true);
                return;
            }
            if (event.type === 'error') {
                runTokenRef.current += 1;
                hapticsError();
                void stopCaptureOnly();
                resetToIdle(false);
                const isZh = isZhLanguage();
                Modal.alert(
                    isZh ? '火山引擎语音识别失败' : 'Volcengine dictation failed',
                    event.error,
                );
            }
        };

        let socketStartPromise: Promise<VolcengineDictationSessionHandle> | null = null;
        const startSocketSession = () => {
            if (socketStartPromise) return socketStartPromise;
            socketStartPromise = volcengineDictationClient.start(asrConfig, handleAsrEvent);
            return socketStartPromise;
        };
        const cancelPendingSocket = () => {
            const pending = socketStartPromise;
            if (pending) {
                void pending.then((session) => session.cancel()).catch(() => undefined);
            }
        };

        try {
            // When mic permission is already granted, overlap socket + upstream Volcengine
            // handshake with microphone hardware startup so connecting latency drops sharply.
            if (micPermissionGrantedRef.current) {
                void startSocketSession().catch(() => undefined);
            }

            // Request microphone immediately inside the synchronous user gesture stack.
            const capture = await startPcmAudioCapture({
                onLevel: (level) => {
                    if (runTokenRef.current !== runToken) return;
                    emitAudioLevel(level);
                },
                onChunk: (pcm, level) => {
                    if (runTokenRef.current !== runToken) return;
                    if (Platform.OS !== 'web') {
                        emitAudioLevel(level);
                    }
                    if (pcm.byteLength === 0) return;
                    const session = socketSessionRef.current;
                    if (session) {
                        session.sendAudio(pcm);
                    } else if (pendingChunksRef.current.length < 30) {
                        pendingChunksRef.current.push(pcm);
                    }
                },
                onError: (error) => {
                    if (runTokenRef.current !== runToken) return;
                    runTokenRef.current += 1;
                    hapticsError();
                    void stopCaptureOnly();
                    socketSessionRef.current?.cancel();
                    resetToIdle(false);
                    const isZh = isZhLanguage();
                    Modal.alert(
                        isZh ? '录音异常' : 'Recording error',
                        error.message,
                    );
                },
            });

            if (runTokenRef.current !== runToken || !mountedRef.current) {
                await capture.stop();
                cancelPendingSocket();
                return;
            }
            captureRef.current = capture;
            micPermissionGrantedRef.current = true;

            // Enter listening immediately once the microphone is capturing; early PCM chunks
            // buffer in pendingChunksRef until the socket ack resolves.
            setStartedAtSafe(Date.now());
            setStatusSafe('listening');

            const session = await startSocketSession();

            // Re-check runToken AFTER awaiting start() in case cancel()/error/done
            // already fired synchronously or while connecting.
            if (runTokenRef.current !== runToken || !mountedRef.current) {
                session.cancel();
                await stopCaptureOnly();
                return;
            }

            socketSessionRef.current = session;
            for (const buffered of pendingChunksRef.current) {
                session.sendAudio(buffered);
            }
            pendingChunksRef.current = [];

            // If the user clicked Stop while the socket ACK was still in flight, wait for
            // capture teardown/flush to finish, send any tail PCM, and finalize exactly once.
            if (finishRequestedRef.current) {
                if (captureStopPromiseRef.current) {
                    await captureStopPromiseRef.current;
                }
                if (runTokenRef.current !== runToken || !mountedRef.current) {
                    return;
                }
                for (const tail of pendingChunksRef.current) {
                    session.sendAudio(tail);
                }
                pendingChunksRef.current = [];
                if (finishRequestedRef.current) {
                    finishRequestedRef.current = false;
                    session.finish();
                }
            }
        } catch (error) {
            if (runTokenRef.current !== runToken) {
                cancelPendingSocket();
                return;
            }
            runTokenRef.current += 1;
            hapticsError();
            await stopCaptureOnly();
            socketSessionRef.current?.cancel();
            cancelPendingSocket();
            resetToIdle(false);
            const message = error instanceof Error ? error.message : String(error);
            if (!/permission denied/i.test(message)) {
                const isZh = isZhLanguage();
                Modal.alert(
                    isZh ? '无法启动语音听写' : 'Could not start voice dictation',
                    message,
                );
            }
        }
    }, [
        enabled,
        disabled,
        configured,
        openVoiceSettings,
        onBeforeStart,
        inputRef,
        emitAudioLevel,
        setStartedAtSafe,
        setStatusSafe,
        language,
        version,
        apiKey,
        appId,
        accessToken,
        resourceId,
        customEndpoint,
        stopCaptureOnly,
        resetToIdle,
        applyTranscript,
    ]);

    const cancel = React.useCallback(() => {
        runTokenRef.current += 1;
        const session = socketSessionRef.current;
        socketSessionRef.current = null;
        session?.cancel();
        void stopCaptureOnly();
        resetToIdle(false);
    }, [resetToIdle, stopCaptureOnly]);

    const stop = React.useCallback(() => {
        if (statusRef.current !== 'listening' && statusRef.current !== 'connecting') {
            return;
        }
        hapticsLight();

        // If still connecting before capture has started, invalidate runToken so
        // the in-flight capture/socket start cannot resurrect a stopped session.
        if (statusRef.current === 'connecting' && !captureRef.current) {
            runTokenRef.current += 1;
            clearTimers();
            void stopCaptureOnly();
            resetToIdle(true);
            return;
        }

        const runToken = runTokenRef.current;
        finishRequestedRef.current = true;
        setStatusSafe('finishing');
        clearTimers();

        finishFallbackTimerRef.current = setTimeout(() => {
            if (runTokenRef.current !== runToken) return;
            runTokenRef.current += 1;
            socketSessionRef.current?.cancel();
            resetToIdle(true);
        }, FINISH_FALLBACK_TIMEOUT_MS);

        const stopPromise = stopCaptureOnly();
        captureStopPromiseRef.current = stopPromise;
        void stopPromise.then(() => {
            if (runTokenRef.current !== runToken) return;
            const session = socketSessionRef.current;
            if (!session) {
                // Socket ack is still in flight; start() will flush pendingChunksRef and call finish().
                return;
            }
            if (finishRequestedRef.current) {
                finishRequestedRef.current = false;
                session.finish();
            }
        });
    }, [clearTimers, resetToIdle, setStatusSafe, stopCaptureOnly]);

    // Button interaction handlers honoring Auto / Hold / Toggle modes
    const handleButtonPressIn = React.useCallback(() => {
        if (disabled || statusRef.current === 'finishing') return;
        buttonPressDownAtRef.current = Date.now();
        buttonStartedOnPressInRef.current = false;

        if (mode === 'hold') {
            if (statusRef.current === 'idle') {
                buttonStartedOnPressInRef.current = true;
                void start();
            }
            return;
        }

        if (mode === 'auto') {
            if (statusRef.current === 'idle') {
                buttonStartedOnPressInRef.current = true;
                void start();
            }
        }
    }, [disabled, mode, start]);

    const handleButtonPressOut = React.useCallback(() => {
        const downAt = buttonPressDownAtRef.current;
        buttonPressDownAtRef.current = null;
        const heldMs = downAt ? Date.now() - downAt : 0;

        if (mode === 'hold') {
            if (statusRef.current === 'listening' || statusRef.current === 'connecting') {
                stop();
            }
            return;
        }

        if (mode === 'auto' && buttonStartedOnPressInRef.current && heldMs >= HOLD_THRESHOLD_MS) {
            buttonStartedOnPressInRef.current = false;
            if (statusRef.current === 'listening' || statusRef.current === 'connecting') {
                stop();
            }
        }
    }, [mode, stop]);

    const handleButtonPress = React.useCallback(() => {
        if (disabled || statusRef.current === 'finishing') return;
        if (mode === 'hold') {
            return;
        }
        if (mode === 'auto') {
            if (buttonStartedOnPressInRef.current) {
                // Already started on pressIn (short tap stays listening until next press)
                buttonStartedOnPressInRef.current = false;
                return;
            }
            if (statusRef.current === 'listening' || statusRef.current === 'connecting') {
                stop();
            } else if (statusRef.current === 'idle') {
                void start();
            }
            return;
        }
        // mode === 'toggle'
        if (statusRef.current === 'idle') {
            void start();
        } else if (statusRef.current === 'listening' || statusRef.current === 'connecting') {
            stop();
        }
    }, [disabled, mode, start, stop]);

    // Web global keyboard shortcut listener (supports Auto / Hold / Toggle + blur cleanup).
    // Escape is intentionally handled by MessageComposer.handleKeyPress so higher-priority
    // overlays (@ context picker, / autocomplete, predictions) always dismiss first.
    React.useEffect(() => {
        if (Platform.OS !== 'web' || !enabled || disabled || typeof window === 'undefined') {
            return;
        }

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.defaultPrevented || event.repeat) return;
            if (!isComposerElementVisible(composerContentRef.current)) return;
            if (!matchesVoiceShortcut(event, shortcut, isMac)) return;

            event.preventDefault();
            event.stopPropagation();

            if (mode === 'toggle') {
                if (statusRef.current === 'idle') void start();
                else if (statusRef.current === 'listening' || statusRef.current === 'connecting') stop();
                return;
            }

            if (mode === 'hold') {
                shortcutPressDownAtRef.current = Date.now();
                if (statusRef.current === 'idle') {
                    shortcutStartedOnKeyDownRef.current = true;
                    void start();
                }
                return;
            }

            // mode === 'auto'
            if (statusRef.current === 'idle') {
                shortcutPressDownAtRef.current = Date.now();
                shortcutStartedOnKeyDownRef.current = true;
                void start();
            } else if (statusRef.current === 'listening' || statusRef.current === 'connecting') {
                shortcutPressDownAtRef.current = null;
                shortcutStartedOnKeyDownRef.current = false;
                stop();
            }
        };

        const handleKeyUp = (event: KeyboardEvent) => {
            if (shortcutPressDownAtRef.current === null) return;
            if (!isVoiceShortcutReleaseKey(event, shortcut, isMac)) return;

            const downAt = shortcutPressDownAtRef.current;
            const startedOnDown = shortcutStartedOnKeyDownRef.current;
            shortcutPressDownAtRef.current = null;
            shortcutStartedOnKeyDownRef.current = false;
            const heldMs = Date.now() - downAt;

            if (mode === 'hold' && startedOnDown) {
                if (statusRef.current === 'listening' || statusRef.current === 'connecting') {
                    stop();
                }
            } else if (mode === 'auto' && startedOnDown && heldMs >= HOLD_THRESHOLD_MS) {
                if (statusRef.current === 'listening' || statusRef.current === 'connecting') {
                    stop();
                }
            }
        };

        const handleWindowBlur = () => {
            if (shortcutPressDownAtRef.current === null && buttonPressDownAtRef.current === null) {
                return;
            }
            shortcutPressDownAtRef.current = null;
            shortcutStartedOnKeyDownRef.current = false;
            buttonPressDownAtRef.current = null;
            buttonStartedOnPressInRef.current = false;
            if (mode === 'hold' && (statusRef.current === 'listening' || statusRef.current === 'connecting')) {
                stop();
            }
        };

        window.addEventListener('keydown', handleKeyDown, true);
        window.addEventListener('keyup', handleKeyUp, true);
        window.addEventListener('blur', handleWindowBlur);
        return () => {
            window.removeEventListener('keydown', handleKeyDown, true);
            window.removeEventListener('keyup', handleKeyUp, true);
            window.removeEventListener('blur', handleWindowBlur);
        };
    }, [enabled, disabled, composerContentRef, shortcut, isMac, mode, start, stop]);

    // Cancel recording immediately if dictation is disabled OR composer enters sending/disabled state
    // so late transcripts cannot overwrite a freshly submitted/cleared composer with stale anchors.
    React.useEffect(() => {
        if ((!enabled || disabled) && statusRef.current !== 'idle') {
            cancel();
        }
    }, [enabled, disabled, cancel]);

    React.useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            runTokenRef.current += 1;
            socketSessionRef.current?.cancel();
            socketSessionRef.current = null;
            void stopCaptureOnly();
            clearTimers();
        };
    }, [clearTimers, stopCaptureOnly]);

    return React.useMemo(() => ({
        enabled,
        configured,
        status,
        startedAt,
        elapsedSeconds: 0,
        audioLevel: 0,
        subscribeAudioLevel,
        mode,
        shortcutLabel,
        start,
        stop,
        cancel,
        handleButtonPressIn,
        handleButtonPressOut,
        handleButtonPress,
    }), [
        enabled,
        configured,
        status,
        startedAt,
        subscribeAudioLevel,
        mode,
        shortcutLabel,
        start,
        stop,
        cancel,
        handleButtonPressIn,
        handleButtonPressOut,
        handleButtonPress,
    ]);
}
