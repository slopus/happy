import * as React from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Typography } from '@/constants/Typography';
import { ComposerTooltip } from './DesktopShortcutTooltip';
import * as textModule from '@/text';
import type { ComposerVoiceDictationController } from '@/voice/useComposerVoiceDictation';

function isZhLanguage(): boolean {
    try {
        const fn = (textModule as { getCurrentLanguage?: () => string }).getCurrentLanguage;
        return typeof fn === 'function' ? fn().startsWith('zh') : false;
    } catch {
        return false;
    }
}

function shouldShowFocusRing(event: any): boolean {
    const target = event?.target;
    if (Platform?.OS === 'web' && typeof target?.matches === 'function') {
        return target.matches(':focus-visible');
    }
    return true;
}

interface ComposerVoiceButtonProps {
    dictation: ComposerVoiceDictationController;
    disabled?: boolean;
}

function formatElapsed(seconds: number): string {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

const BAR_WEIGHTS = [0.64, 1, 0.76] as const;
const WAITING_BAR_PHASES = [0, 1.15, 2.3] as const;

const VoiceLevelMeter = React.memo(function VoiceLevelMeter({
    fallbackLevel,
    subscribeAudioLevel,
    barColor,
    phase = 'listening',
}: {
    fallbackLevel: number;
    subscribeAudioLevel?: (listener: (level: number) => void) => () => void;
    barColor: string;
    phase?: 'connecting' | 'listening' | 'finishing';
}) {
    const styles = stylesheet;
    const [level, setLevel] = React.useState(fallbackLevel);
    const [breatheTick, setBreatheTick] = React.useState(0);

    React.useEffect(() => {
        if (phase !== 'listening') {
            setLevel(0);
            return;
        }
        if (!subscribeAudioLevel) {
            setLevel(fallbackLevel);
            return;
        }
        return subscribeAudioLevel(setLevel);
    }, [phase, subscribeAudioLevel, fallbackLevel]);

    // Gentle wave animation while microphone/socket warms up so the pill feels
    // alive immediately on click without flashing a loading spinner.
    React.useEffect(() => {
        if (phase !== 'connecting') {
            return;
        }
        let cancelled = false;
        let rafId: number | null = null;
        let timerId: ReturnType<typeof setInterval> | null = null;
        let lastFrameAt = 0;

        if (typeof requestAnimationFrame === 'function') {
            const step = (now: number) => {
                if (cancelled) return;
                if (now - lastFrameAt >= 48) {
                    lastFrameAt = now;
                    setBreatheTick(now * 0.006);
                }
                rafId = requestAnimationFrame(step);
            };
            rafId = requestAnimationFrame(step);
        } else {
            timerId = setInterval(() => {
                if (!cancelled) {
                    setBreatheTick((prev) => prev + 0.35);
                }
            }, 60);
        }

        return () => {
            cancelled = true;
            if (rafId !== null && typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(rafId);
            }
            if (timerId !== null) {
                clearInterval(timerId);
            }
        };
    }, [phase]);

    const barWebTransition = Platform.OS === 'web'
        ? ({
            transitionProperty: 'height, opacity',
            transitionDuration: '75ms',
            transitionTimingFunction: 'ease-out',
        } as any)
        : null;

    return (
        <View style={styles.levelMeter} testID="message-composer-voice-meter">
            {BAR_WEIGHTS.map((weight, index) => {
                let height: number;
                let opacity = 1;
                if (phase === 'connecting') {
                    const wave = (Math.sin(breatheTick + WAITING_BAR_PHASES[index]!) + 1) * 0.5;
                    height = Math.round(5 + wave * 5);
                    opacity = 0.72;
                } else if (phase === 'finishing') {
                    height = 4;
                    opacity = 0.5;
                } else {
                    height = Math.max(
                        4,
                        Math.min(14, Math.round(4 + Math.max(0.14, level) * 10 * weight)),
                    );
                }
                return (
                    <View
                        key={index}
                        style={[
                            styles.levelBar,
                            barWebTransition,
                            { height, opacity, backgroundColor: barColor },
                        ]}
                    />
                );
            })}
        </View>
    );
});

const VoiceElapsedTimer = React.memo(function VoiceElapsedTimer({
    startedAt,
    fallbackSeconds,
    paused = false,
    style,
}: {
    startedAt?: number | null;
    fallbackSeconds: number;
    paused?: boolean;
    style: any;
}) {
    const [elapsed, setElapsed] = React.useState(() =>
        startedAt != null ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000)) : fallbackSeconds,
    );

    React.useEffect(() => {
        if (paused) {
            return;
        }
        if (startedAt == null) {
            setElapsed(fallbackSeconds);
            return;
        }
        const update = () => {
            setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
        };
        update();
        const timer = setInterval(update, 500);
        return () => clearInterval(timer);
    }, [startedAt, fallbackSeconds, paused]);

    return (
        <Text style={style} testID="message-composer-voice-timer">
            {formatElapsed(elapsed)}
        </Text>
    );
});

export const ComposerVoiceButton = React.memo(function ComposerVoiceButton({
    dictation,
    disabled = false,
}: ComposerVoiceButtonProps) {
    const { theme } = useUnistyles();
    const styles = stylesheet;
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);

    const isZh = isZhLanguage();
    const isConnecting = dictation.status === 'connecting';
    const isFinishing = dictation.status === 'finishing';
    const isBusy = isConnecting || isFinishing;
    const isListening = dictation.status === 'listening';
    // Render the active waveform pill immediately across connecting / listening / finishing
    // so clicking mic never flashes an intermediate spinner circle before expanding.
    const isActivePill = isConnecting || isListening || isFinishing;
    // Keep button interactive during 'connecting' so hold-release and click-to-cancel work;
    // only disable while 'finishing' or when the composer itself is disabled.
    const isControlDisabled = disabled || isFinishing;

    const tooltipLabel = React.useMemo(() => {
        if (!dictation.configured) {
            return isZh ? '配置火山引擎语音' : 'Set up Volcengine voice';
        }
        if (isListening) {
            return Platform.OS === 'web'
                ? (isZh ? `停止语音听写 (${dictation.shortcutLabel})` : `Stop dictation (${dictation.shortcutLabel})`)
                : (isZh ? '停止语音听写' : 'Stop voice dictation');
        }
        if (isConnecting) {
            return isZh ? '正在连接火山引擎（点击取消）' : 'Connecting to Volcengine (click to cancel)';
        }
        if (isFinishing) {
            return isZh ? '正在整理识别结果…' : 'Finalizing transcript…';
        }
        return Platform.OS === 'web'
            ? (isZh ? `语音听写 (${dictation.shortcutLabel})` : `Voice dictation (${dictation.shortcutLabel})`)
            : (isZh ? '语音听写' : 'Voice dictation');
    }, [dictation.configured, dictation.shortcutLabel, isConnecting, isFinishing, isListening, isZh]);

    if (!dictation.enabled) {
        return null;
    }

    return (
        <View style={styles.wrapper}>
            <Pressable
                testID="message-composer-voice-button"
                accessibilityRole="button"
                accessibilityLabel={tooltipLabel}
                accessibilityState={{
                    busy: isBusy,
                    selected: isListening,
                    disabled: isControlDisabled,
                }}
                disabled={isControlDisabled}
                onPressIn={dictation.handleButtonPressIn}
                onPressOut={dictation.handleButtonPressOut}
                onPress={dictation.handleButtonPress}
                onHoverIn={() => setHovered(true)}
                onHoverOut={() => setHovered(false)}
                onFocus={(event) => setFocused(shouldShowFocusRing(event))}
                onBlur={() => setFocused(false)}
                hitSlop={Platform.OS === 'web'
                    ? { top: 5, bottom: 10, left: 2, right: 2 }
                    : { top: 4, bottom: 4, left: 4, right: 4 }}
                style={({ pressed }) => [
                    styles.buttonBase,
                    isActivePill ? styles.buttonListening : styles.buttonIdle,
                    isActivePill && (pressed || hovered) && styles.buttonListeningInteractive,
                    !isActivePill && (pressed || hovered) && styles.buttonHovered,
                    focused && styles.buttonFocused,
                    isControlDisabled && styles.buttonDisabled,
                ]}
            >
                {isActivePill ? (
                    <View style={styles.listeningContent}>
                        <VoiceLevelMeter
                            fallbackLevel={dictation.audioLevel}
                            subscribeAudioLevel={dictation.subscribeAudioLevel}
                            barColor={theme.colors.accent}
                            phase={isConnecting ? 'connecting' : isFinishing ? 'finishing' : 'listening'}
                        />
                        <VoiceElapsedTimer
                            startedAt={dictation.startedAt}
                            fallbackSeconds={dictation.elapsedSeconds}
                            paused={isFinishing}
                            style={styles.elapsedText}
                        />
                        <Ionicons name="stop" size={12} color={theme.colors.accent} />
                    </View>
                ) : (
                    <Ionicons
                        name="mic-outline"
                        size={Platform.OS === 'web' ? 18 : 20}
                        color={dictation.configured ? theme.colors.button.secondary.tint : theme.colors.textSecondary}
                    />
                )}
                <ComposerTooltip
                    testID="composer-voice-tooltip"
                    label={tooltipLabel}
                    visible={Platform.OS === 'web' && (hovered || focused)}
                />
            </Pressable>
        </View>
    );
});

const stylesheet = StyleSheet.create((theme) => ({
    wrapper: {
        marginLeft: 6,
        flexShrink: 0,
        position: 'relative',
    },
    buttonBase: {
        height: Platform.select({ web: 32, default: 36 }),
        borderRadius: Platform.select({ web: 16, default: 18 }),
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'row',
    },
    buttonIdle: {
        width: Platform.select({ web: 32, default: 36 }),
        backgroundColor: 'transparent',
    },
    buttonHovered: {
        backgroundColor: theme.colors.surfaceSelected,
    },
    buttonListening: {
        paddingHorizontal: 10,
        backgroundColor: theme.colors.surfaceSelected,
        borderWidth: 1,
        borderColor: theme.colors.accent,
    },
    buttonListeningInteractive: {
        backgroundColor: theme.colors.surfacePressed,
    },
    buttonFocused: {
        borderWidth: 1,
        borderColor: theme.colors.textLink,
    },
    buttonDisabled: {
        opacity: 0.55,
    },
    listeningContent: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    levelMeter: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
        height: 14,
    },
    levelBar: {
        width: 2.5,
        borderRadius: 2,
    },
    elapsedText: {
        fontSize: 12,
        lineHeight: 16,
        color: theme.colors.text,
        fontVariant: ['tabular-nums'],
        ...Typography.default('semiBold'),
    },
}));
