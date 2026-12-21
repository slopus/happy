import * as React from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { StewardAutoAdvanceStatus } from '@slopus/happy-wire';
import { Typography } from '@/constants/Typography';
import { isStewardAutoAdvanceAttentionStatus } from '@/sync/stewardAutoAdvanceStatus';
import { t } from '@/text';

export interface StewardAutoAdvanceCountdownCapsuleProps {
    status: StewardAutoAdvanceStatus | null | undefined;
    dismissedPausedAt?: number | null;
    busy?: boolean;
    onSendNow: (decisionId: string) => void;
    onEditInstead: (decisionId: string, promptText: string) => void;
    onCancelOnce: (decisionId: string) => void;
    onDisable: () => void;
    onReenable: () => void;
    onDismissPaused: (updatedAt: number) => void;
}

/**
 * Dynamic slot rendered directly above the composer ONLY during a live 5-second Auto-Advance
 * countdown or an un-dismissed paused alert. Occupies zero height at all other times.
 */
export const StewardAutoAdvanceCountdownCapsule = React.memo(function StewardAutoAdvanceCountdownCapsule({
    status,
    dismissedPausedAt = null,
    busy = false,
    onSendNow,
    onEditInstead,
    onCancelOnce,
    onDisable,
    onReenable,
    onDismissPaused,
}: StewardAutoAdvanceCountdownCapsuleProps) {
    const { theme } = useUnistyles();
    const [hoveredBtn, setHoveredBtn] = React.useState<string | null>(null);
    const pending = status?.phase === 'countdown' ? status.pending ?? null : null;

    // Anchor remaining duration to daemon updatedAt -> sendAt delta to stay immune to client/daemon clock skew (P2-1).
    const anchorRef = React.useRef<{ key: string; receivedAt: number; initialRemainingMs: number } | null>(null);
    const pendingKey = pending ? `${pending.decisionId}:${pending.sendAt}:${status?.updatedAt ?? 0}` : null;
    if (pending && pendingKey) {
        if (anchorRef.current?.key !== pendingKey) {
            const daemonDelta = typeof status?.updatedAt === 'number'
                ? pending.sendAt - status.updatedAt
                : pending.totalMs;
            const initialRemainingMs = Math.max(0, Math.min(pending.totalMs, daemonDelta));
            anchorRef.current = { key: pendingKey, receivedAt: Date.now(), initialRemainingMs };
        }
    } else {
        anchorRef.current = null;
    }

    const [nowMs, setNowMs] = React.useState(() => Date.now());
    React.useEffect(() => {
        if (!pendingKey) return;
        setNowMs(Date.now());
        const id = setInterval(() => setNowMs(Date.now()), 200);
        return () => clearInterval(id);
    }, [pendingKey]);

    if (!status) return null;

    if (pending && anchorRef.current) {
        const elapsed = Math.max(0, nowMs - anchorRef.current.receivedAt);
        const remainingMs = Math.max(0, anchorRef.current.initialRemainingMs - elapsed);
        const seconds = Math.max(1, Math.ceil(remainingMs / 1000));
        const totalMs = Math.max(1000, pending.totalMs);
        const progressPct = Math.max(0, Math.min(100, (remainingMs / totalMs) * 100));
        const nextStep = status.stepCount + 1;

        return (
            <View style={styles.wrapper} testID="steward-auto-advance-countdown-capsule">
                <View style={[styles.capsule, { borderColor: theme.colors.accent }]}>
                    <View style={styles.headRow}>
                        <Ionicons name="moon" size={14} color={theme.colors.accent} style={styles.icon} />
                        <Text style={styles.headline} numberOfLines={3}>
                            <Text style={[styles.countdownText, { color: theme.colors.accent }]}>
                                {t('steward.autoAdvanceCountdownLead', { seconds })}
                            </Text>
                            {' '}
                            {pending.promptText}
                        </Text>
                        <Text style={styles.stepTag}>
                            {t('steward.autoAdvanceStepProgress', { step: nextStep, maxSteps: status.maxSteps })}
                        </Text>
                    </View>

                    <View style={styles.progressTrack}>
                        <View
                            style={[
                                styles.progressFill,
                                {
                                    width: `${progressPct}%` as `${number}%`,
                                    backgroundColor: theme.colors.accent,
                                },
                            ]}
                        />
                    </View>

                    <View style={styles.actionsRow}>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityState={{ disabled: busy }}
                            disabled={busy}
                            onHoverIn={() => setHoveredBtn('send')}
                            onHoverOut={() => setHoveredBtn(null)}
                            onPress={() => onSendNow(pending.decisionId)}
                            style={({ pressed }) => [
                                styles.btn,
                                styles.btnPrimary,
                                (pressed || hoveredBtn === 'send') && styles.btnPressed,
                                busy && styles.disabled,
                            ]}
                            testID="steward-auto-advance-send-now"
                        >
                            <Text style={[styles.btnText, { color: theme.colors.accent }]}>
                                {t('steward.autoAdvanceSendNow')}
                            </Text>
                        </Pressable>

                        <Pressable
                            accessibilityRole="button"
                            accessibilityState={{ disabled: busy }}
                            disabled={busy}
                            onHoverIn={() => setHoveredBtn('edit')}
                            onHoverOut={() => setHoveredBtn(null)}
                            onPress={() => onEditInstead(pending.decisionId, pending.promptText)}
                            style={({ pressed }) => [
                                styles.btn,
                                (pressed || hoveredBtn === 'edit') && styles.btnPressed,
                                busy && styles.disabled,
                            ]}
                            testID="steward-auto-advance-edit"
                        >
                            <Text style={styles.btnText}>{t('steward.autoAdvanceEditInstead')}</Text>
                        </Pressable>

                        <Pressable
                            accessibilityRole="button"
                            accessibilityState={{ disabled: busy }}
                            disabled={busy}
                            onHoverIn={() => setHoveredBtn('cancel')}
                            onHoverOut={() => setHoveredBtn(null)}
                            onPress={() => onCancelOnce(pending.decisionId)}
                            style={({ pressed }) => [
                                styles.btn,
                                (pressed || hoveredBtn === 'cancel') && styles.btnPressed,
                                busy && styles.disabled,
                            ]}
                            testID="steward-auto-advance-cancel-once"
                        >
                            <Text style={styles.btnText}>{t('steward.autoAdvanceCancelOnce')}</Text>
                        </Pressable>

                        <Pressable
                            accessibilityRole="button"
                            accessibilityState={{ disabled: busy }}
                            disabled={busy}
                            onHoverIn={() => setHoveredBtn('disable')}
                            onHoverOut={() => setHoveredBtn(null)}
                            onPress={onDisable}
                            style={({ pressed }) => [
                                styles.btn,
                                (pressed || hoveredBtn === 'disable') && styles.btnPressed,
                                busy && styles.disabled,
                            ]}
                            testID="steward-auto-advance-disable"
                        >
                            <Text style={[styles.btnText, { color: theme.colors.textDestructive }]}>
                                {t('steward.autoAdvanceDisable')}
                            </Text>
                        </Pressable>
                    </View>
                </View>
            </View>
        );
    }

    const showPausedAlert = isStewardAutoAdvanceAttentionStatus(status)
        && dismissedPausedAt !== status.updatedAt;
    if (!showPausedAlert) return null;

    const borderColor = status.stopReason === 'safety_block' || status.stopReason === 'error'
        ? theme.colors.textDestructive
        : theme.colors.box.warning.text;

    return (
        <View style={styles.wrapper} testID="steward-auto-advance-paused-capsule">
            <View style={[styles.capsule, { borderColor }]}>
                <View style={styles.headRow}>
                    <Ionicons name="alert-circle-outline" size={15} color={borderColor} style={styles.icon} />
                    <Text style={styles.headline} numberOfLines={3}>
                        {status.stopSummary || t('steward.autoAdvancePausedFallback')}
                    </Text>
                </View>
                <View style={styles.actionsRow}>
                    <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ disabled: busy }}
                        disabled={busy}
                        onHoverIn={() => setHoveredBtn('reenable')}
                        onHoverOut={() => setHoveredBtn(null)}
                        onPress={onReenable}
                        style={({ pressed }) => [
                            styles.btn,
                            styles.btnPrimary,
                            (pressed || hoveredBtn === 'reenable') && styles.btnPressed,
                            busy && styles.disabled,
                        ]}
                        testID="steward-auto-advance-reenable"
                    >
                        <Text style={[styles.btnText, { color: theme.colors.accent }]}>
                            {t('steward.autoAdvanceReenable')}
                        </Text>
                    </Pressable>
                    <Pressable
                        accessibilityRole="button"
                        onHoverIn={() => setHoveredBtn('dismiss')}
                        onHoverOut={() => setHoveredBtn(null)}
                        onPress={() => onDismissPaused(status.updatedAt)}
                        style={({ pressed }) => [
                            styles.btn,
                            (pressed || hoveredBtn === 'dismiss') && styles.btnPressed,
                        ]}
                        testID="steward-auto-advance-dismiss-paused"
                    >
                        <Text style={styles.btnText}>{t('steward.autoAdvanceAcknowledge')}</Text>
                    </Pressable>
                </View>
            </View>
        </View>
    );
});

const styles = StyleSheet.create(theme => ({
    wrapper: {
        marginBottom: 8,
        paddingHorizontal: Platform.OS === 'web' ? 0 : 4,
    },
    capsule: {
        gap: 7,
        paddingVertical: 8,
        paddingHorizontal: 11,
        borderRadius: 12,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        shadowColor: theme.colors.shadow.color,
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: theme.colors.shadow.opacity,
        shadowRadius: 8,
        elevation: 2,
    },
    headRow: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 7,
    },
    icon: {
        marginTop: 2,
        flexShrink: 0,
    },
    headline: {
        flex: 1,
        fontSize: 12.5,
        lineHeight: 18,
        color: theme.colors.text,
        ...Typography.default(),
    },
    countdownText: {
        ...Typography.default('semiBold'),
    },
    stepTag: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        flexShrink: 0,
        marginTop: 2,
        ...Typography.default('semiBold'),
    },
    progressTrack: {
        height: 2,
        width: '100%',
        borderRadius: 2,
        backgroundColor: theme.colors.divider,
        overflow: 'hidden',
    },
    progressFill: {
        height: '100%',
        borderRadius: 2,
    },
    actionsRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 6,
    },
    btn: {
        minHeight: 28,
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 999,
        backgroundColor: theme.colors.surface,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        justifyContent: 'center',
    },
    btnPrimary: {
        borderColor: theme.colors.accent,
    },
    btnPressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    btnText: {
        fontSize: 12,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    disabled: {
        opacity: 0.55,
    },
}));
