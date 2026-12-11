import * as React from 'react';
import { ActivityIndicator, Platform, Pressable, Text, View } from 'react-native';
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

const VoiceLevelMeter = React.memo(function VoiceLevelMeter({
    fallbackLevel,
    subscribeAudioLevel,
    barColor,
}: {
    fallbackLevel: number;
    subscribeAudioLevel?: (listener: (level: number) => void) => () => void;
    barColor: string;
}) {
    const styles = stylesheet;
    const [level, setLevel] = React.useState(fallbackLevel);

    React.useEffect(() => {
        if (!subscribeAudioLevel) {
            setLevel(fallbackLevel);
            return;
        }
        return subscribeAudioLevel(setLevel);
    }, [subscribeAudioLevel, fallbackLevel]);

    const barWebTransition = Platform.OS === 'web'
        ? ({
            transitionProperty: 'height',
            transitionDuration: '75ms',
            transitionTimingFunction: 'ease-out',
        } as any)
        : null;

    return (
        <View style={styles.levelMeter} testID="message-composer-voice-meter">
            {BAR_WEIGHTS.map((weight, index) => {
                const height = Math.max(
                    4,
                    Math.min(14, Math.round(4 + Math.max(0.14, level) * 10 * weight)),
                );
                return (
                    <View
                        key={index}
                        style={[
                            styles.levelBar,
                            barWebTransition,
                            { height, backgroundColor: barColor },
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
    style,
}: {
    startedAt?: number | null;
    fallbackSeconds: number;
    style: any;
}) {
    const [elapsed, setElapsed] = React.useState(() =>
        startedAt != null ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000)) : fallbackSeconds,
    );

    React.useEffect(() => {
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
    }, [startedAt, fallbackSeconds]);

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
                    isListening ? styles.buttonListening : styles.buttonIdle,
                    isListening && (pressed || hovered) && styles.buttonListeningInteractive,
                    !isListening && (pressed || hovered) && styles.buttonHovered,
                    focused && styles.buttonFocused,
                    isControlDisabled && styles.buttonDisabled,
                ]}
            >
                {isBusy ? (
                    <ActivityIndicator size="small" color={theme.colors.accent} />
                ) : isListening ? (
                    <View style={styles.listeningContent}>
                        <VoiceLevelMeter
                            fallbackLevel={dictation.audioLevel}
                            subscribeAudioLevel={dictation.subscribeAudioLevel}
                            barColor={theme.colors.accent}
                        />
                        <VoiceElapsedTimer
                            startedAt={dictation.startedAt}
                            fallbackSeconds={dictation.elapsedSeconds}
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
