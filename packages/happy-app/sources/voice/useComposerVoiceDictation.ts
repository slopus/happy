import * as React from 'react';
import { Platform, View } from 'react-native';
import type { MultiTextInputHandle } from '@/components/MultiTextInput';
import { useOptionalDesktopSettingsModal } from '@/components/DesktopSettingsModalContext';
import { hapticsError, hapticsLight } from '@/components/haptics';
import { Modal } from '@/modal';
import { useSetting } from '@/sync/storage';
import * as textModule from '@/text';
import { startPcmAudioCapture, type PcmAudioCaptureSession } from './pcmAudioCapture';
import { updateDictatingSplitTab, useDictatingSplitTabIds } from './dictatingSplitTabRegistry';
export { useDictatingSplitTabIds };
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
    /** False when the hosting split pane / tab is hidden (tab switch, maximize away, collapse) so dictation stops & finalizes cleanly (V3R1-P1-3). */
    paneVisible?: boolean;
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

type WebVoiceShortcutParticipant = {
    order: number;
    lastActivatedAt: number;
    composerContentRef: React.RefObject<View | null>;
    statusRef: React.RefObject<ComposerVoiceStatus>;
    paneVisibleRef: React.RefObject<boolean>;
};

let voiceShortcutOrderCounter = 0;
let voiceActivationCounter = 0;
const webVoiceShortcutParticipants = new Set<WebVoiceShortcutParticipant>();

function isBusyVoiceStatus(status: ComposerVoiceStatus): boolean {
    return status === 'listening' || status === 'connecting' || status === 'finishing';
}

function hasAnotherBusyVoiceParticipant(selfStatusRef: React.RefObject<ComposerVoiceStatus>): boolean {
    for (const participant of webVoiceShortcutParticipants) {
        if (participant.statusRef !== selfStatusRef && isBusyVoiceStatus(participant.statusRef.current)) {
            return true;
        }
    }
    return false;
}

function getComposerPaneScope(element: HTMLElement | null): HTMLElement | null {
    if (!element) return null;
    return element.closest<HTMLElement>('[data-testid="sidechat-workspace"], [data-testid="desktop-workspace-main"]') ?? element;
}

/**
 * Resolve stage-scoped logical split pane identity (`${stageId}::${paneId}`) so sibling
 * Orca pane chrome headers and externally rendered pane bodies (including Main) map to
 * the exact same logical pane for voice focus & activation routing (V3R1-P1-4).
 */
function getLogicalSplitPaneKey(element: Element | null): string | null {
    if (!element || typeof element.closest !== 'function') return null;
    const paneEl = element.closest('[data-split-pane]');
    const paneId = paneEl?.getAttribute('data-split-pane');
    if (!paneEl || !paneId) return null;
    const stageId = paneEl.getAttribute('data-split-stage')
        ?? paneEl.closest('[data-split-stage]')?.getAttribute('data-split-stage')
        ?? '';
    return `${stageId}::${paneId}`;
}

function doesTargetBelongToComposerPane(composerEl: HTMLElement | null, target: Element): boolean {
    if (!composerEl) return false;
    if (composerEl.contains(target)) return true;
    const composerPaneKey = getLogicalSplitPaneKey(composerEl);
    if (composerPaneKey !== null) {
        return getLogicalSplitPaneKey(target) === composerPaneKey;
    }
    const scope = getComposerPaneScope(composerEl);
    return Boolean(scope && scope.contains(target));
}

function isParticipantVisible(participant: WebVoiceShortcutParticipant): boolean {
    if (participant.paneVisibleRef.current === false) return false;
    return isComposerElementVisible(participant.composerContentRef.current);
}

function isActiveWebVoiceShortcutOwner(self: WebVoiceShortcutParticipant): boolean {
    // 1. Any participant currently connecting, listening, or finishing retains EXCLUSIVE
    //    shortcut ownership — even if hidden during finalization — so pressing the shortcut
    //    stops that dictation and NEVER starts a second composer concurrently (V3R1-P1-3).
    for (const participant of webVoiceShortcutParticipants) {
        if (isBusyVoiceStatus(participant.statusRef.current)) {
            return participant === self;
        }
    }

    if (!isParticipantVisible(self)) return false;
    const visible: WebVoiceShortcutParticipant[] = [];
    for (const participant of webVoiceShortcutParticipants) {
        if (isParticipantVisible(participant)) {
            visible.push(participant);
        }
    }
    if (visible.length <= 1) return true;

    // 2. If focus lives inside a specific composer or its logical split pane (including its
    //    sibling Orca tab header), route strictly to it (V2R1-P1-6, V3R1-P1-4).
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    if (activeEl instanceof Element) {
        const directFocusOwner = visible.find(participant => {
            const el = participant.composerContentRef.current as unknown as HTMLElement | null;
            return Boolean(el && el.contains(activeEl));
        });
        if (directFocusOwner) {
            return directFocusOwner === self;
        }
        const paneFocusOwner = visible.find(participant => {
            const el = participant.composerContentRef.current as unknown as HTMLElement | null;
            return doesTargetBelongToComposerPane(el, activeEl);
        });
        if (paneFocusOwner) {
            return paneFocusOwner === self;
        }
        // If focus lives inside a split pane that has NO visible eligible composer (e.g. Files
        // filter input, Capabilities, Launcher), reject the shortcut instead of recording into
        // a different conversation pane (V3R3-P1-4).
        if (getLogicalSplitPaneKey(activeEl) !== null) {
            return false;
        }
    }

    // 3. Otherwise route to the most recently interacted visible composer (tie-break by registration order).
    let winner = visible[0];
    for (let i = 1; i < visible.length; i += 1) {
        const candidate = visible[i];
        if (candidate.lastActivatedAt > winner.lastActivatedAt
            || (candidate.lastActivatedAt === winner.lastActivatedAt && candidate.order < winner.order)) {
            winner = candidate;
        }
    }
    return winner === self;
}

export function useComposerVoiceDictation({
    inputRef,
    composerContentRef,
    selection,
    disabled = false,
    paneVisible = true,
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
    const paneVisibleRef = React.useRef<boolean>(paneVisible);
    paneVisibleRef.current = paneVisible;
    const selectionRef = React.useRef(selection);
    selectionRef.current = selection;

    const captureRef = React.useRef<PcmAudioCaptureSession | null>(null);
    const socketSessionRef = React.useRef<VolcengineDictationSessionHandle | null>(null);
    const anchorRef = React.useRef<DictationAnchor | null>(null);
    // Track the exact draft string expected by the active dictation run so late ASR finalization
    // never overwrites an independent replacement such as Quick Prompt insertion (V3R3-P1-5).
    const lastExpectedDraftTextRef = React.useRef<string | null>(null);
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
        lastExpectedDraftTextRef.current = null;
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
        // Never steal focus back into a hidden or overlay-obscured composer when late ASR finishes (V3R3-P1-3).
        const canFocus = focusInput
            && paneVisibleRef.current !== false
            && (Platform.OS !== 'web'
                || typeof Element === 'undefined'
                || !(composerContentRef.current instanceof Element)
                || isComposerElementVisible(composerContentRef.current));
        if (canFocus) {
            inputRef.current?.focus();
        }
    }, [clearTimers, composerContentRef, emitAudioLevel, inputRef, setStartedAtSafe, setStatusSafe]);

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
        const currentLiveText = input.getText();
        if (lastExpectedDraftTextRef.current !== null && currentLiveText !== lastExpectedDraftTextRef.current) {
            // Fence against overwriting an independent draft edit/replacement (e.g. Quick Prompt) (V3R3-P1-5).
            return;
        }
        const next = applyDictationSpan(anchor, transcript);
        lastExpectedDraftTextRef.current = next.text;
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
        if (!enabled || disabled || paneVisibleRef.current === false) return;
        if (statusRef.current !== 'idle') return;
        if (Platform.OS === 'web' && hasAnotherBusyVoiceParticipant(statusRef)) return;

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
        lastExpectedDraftTextRef.current = liveText;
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

        const participant: WebVoiceShortcutParticipant = {
            order: ++voiceShortcutOrderCounter,
            lastActivatedAt: 0,
            composerContentRef,
            statusRef,
            paneVisibleRef,
        };
        webVoiceShortcutParticipants.add(participant);

        const markActivated = (event: Event) => {
            const target = event.target;
            if (!(target instanceof Element)) return;
            const composerEl = composerContentRef.current as unknown as HTMLElement | null;
            if (doesTargetBelongToComposerPane(composerEl, target)) {
                participant.lastActivatedAt = ++voiceActivationCounter;
            }
        };

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.defaultPrevented || event.repeat) return;
            if (!isActiveWebVoiceShortcutOwner(participant)) return;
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

        document.addEventListener('focusin', markActivated, true);
        document.addEventListener('pointerdown', markActivated, true);
        window.addEventListener('keydown', handleKeyDown, true);
        window.addEventListener('keyup', handleKeyUp, true);
        window.addEventListener('blur', handleWindowBlur);
        return () => {
            webVoiceShortcutParticipants.delete(participant);
            document.removeEventListener('focusin', markActivated, true);
            document.removeEventListener('pointerdown', markActivated, true);
            window.removeEventListener('keydown', handleKeyDown, true);
            window.removeEventListener('keyup', handleKeyUp, true);
            window.removeEventListener('blur', handleWindowBlur);
        };
    }, [enabled, disabled, composerContentRef, shortcut, isMac, mode, start, stop]);

    // Register this composer's split tab while connecting, listening, or finishing so switching
    // to a sibling tab inside the same leaf retains this tab mounted hidden through ASR finish (V3R2-P1-3).
    React.useEffect(() => {
        if (Platform.OS !== 'web' || typeof Element === 'undefined' || status === 'idle') return;
        const element = composerContentRef.current as unknown as HTMLElement | null;
        if (!(element instanceof Element) || typeof element.closest !== 'function') return;
        const tabHost = element.closest('[data-split-tab]');
        const tabId = tabHost?.getAttribute('data-split-tab');
        if (!tabHost || !tabId) return;
        const stageId = tabHost.getAttribute('data-split-stage')
            ?? tabHost.closest('[data-split-stage]')?.getAttribute('data-split-stage')
            ?? '';
        if (!stageId) return;
        updateDictatingSplitTab(stageId, tabId, 1);
        return () => {
            updateDictatingSplitTab(stageId, tabId, -1);
        };
    }, [composerContentRef, status]);

    // Stop & finalize dictation whenever the hosting pane becomes hidden (e.g. tab switch,
    // maximize another pane, or split collapse) instead of leaving mic/socket active (V3R1-P1-3).
    React.useEffect(() => {
        if (paneVisible !== false) return;
        if (statusRef.current === 'listening' || statusRef.current === 'connecting') {
            stop();
        }
    }, [paneVisible, stop]);

    // Also detect direct DOM visibility loss (CSS display:none / inert / aria-hidden) while recording on Web.
    React.useEffect(() => {
        if (Platform.OS !== 'web' || typeof Element === 'undefined' || (status !== 'listening' && status !== 'connecting')) return;
        const element = composerContentRef.current as unknown as HTMLElement | null;
        if (!(element instanceof Element)) return;
        let hadVisibleRect = typeof element.getClientRects === 'function' && element.getClientRects().length > 0;
        const checkVisible = () => {
            if (statusRef.current !== 'listening' && statusRef.current !== 'connecting') return;
            const explicitlyHidden = !element.isConnected || Boolean(element.closest('[inert], [aria-hidden="true"]'));
            const rectCount = typeof element.getClientRects === 'function' ? element.getClientRects().length : 1;
            if (rectCount > 0) hadVisibleRect = true;
            if (explicitlyHidden || (hadVisibleRect && rectCount === 0)) {
                stop();
            }
        };
        checkVisible();
        const resizeObserver = typeof ResizeObserver !== 'undefined'
            ? new ResizeObserver(checkVisible)
            : null;
        resizeObserver?.observe(element);
        return () => {
            resizeObserver?.disconnect();
        };
    }, [composerContentRef, status, stop]);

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
