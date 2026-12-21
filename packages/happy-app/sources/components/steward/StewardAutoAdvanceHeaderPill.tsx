import * as React from 'react';
import { Pressable, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { StewardAutoAdvanceStatus } from '@slopus/happy-wire';
import { Typography } from '@/constants/Typography';
import {
    isStewardAutoAdvanceActiveStatus,
    isStewardAutoAdvanceAttentionStatus,
} from '@/sync/stewardAutoAdvanceStatus';
import { t } from '@/text';

export interface StewardAutoAdvanceHeaderPillProps {
    status: StewardAutoAdvanceStatus | null | undefined;
    compact?: boolean;
    busy?: boolean;
    onPress: () => void;
}

/**
 * Scheme 1 header status pill: completely absent when Auto-Advance is OFF and clear.
 * Lights up ONLY while Auto-Advance is active (1 tap turns it OFF) or paused on an alert.
 */
export const StewardAutoAdvanceHeaderPill = React.memo(function StewardAutoAdvanceHeaderPill({
    status,
    compact = false,
    busy = false,
    onPress,
}: StewardAutoAdvanceHeaderPillProps) {
    const { theme } = useUnistyles();
    const [hovered, setHovered] = React.useState(false);
    const pending = status?.phase === 'countdown' ? status.pending ?? null : null;

    // Anchor remaining duration to daemon updatedAt -> sendAt delta so client/daemon clock skew
    // never distorts the live countdown (P2-1).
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
        const id = setInterval(() => setNowMs(Date.now()), 250);
        return () => clearInterval(id);
    }, [pendingKey]);

    const active = isStewardAutoAdvanceActiveStatus(status);
    const attention = isStewardAutoAdvanceAttentionStatus(status);
    if (!status || (!active && !attention)) {
        return null;
    }

    let accentColor = theme.colors.accent;
    let label = compact ? t('steward.autoAdvanceHeaderActiveCompact') : t('steward.autoAdvanceHeaderActive');

    if (active) {
        if (status.phase === 'countdown' && pending && anchorRef.current) {
            const elapsed = Math.max(0, nowMs - anchorRef.current.receivedAt);
            const remainingMs = Math.max(0, anchorRef.current.initialRemainingMs - elapsed);
            const sec = Math.max(1, Math.ceil(remainingMs / 1000));
            label = t('steward.autoAdvanceHeaderCountdown', { seconds: sec });
        } else if (status.phase === 'judging') {
            label = compact
                ? t('steward.autoAdvanceHeaderActiveCompact')
                : t('steward.autoAdvanceHeaderJudging');
        } else if (status.phase === 'delivering') {
            label = compact
                ? t('steward.autoAdvanceHeaderActiveCompact')
                : t('steward.autoAdvanceHeaderDelivering');
        }
    } else if (status.stopReason === 'safety_block' || status.stopReason === 'error') {
        accentColor = theme.colors.textDestructive;
        label = status.stopReason === 'safety_block'
            ? t('steward.autoAdvanceHeaderBlocked')
            : t('steward.autoAdvanceHeaderError');
    } else if (status.stopReason === 'step_limit') {
        accentColor = theme.colors.box.warning.text;
        label = t('steward.autoAdvanceHeaderStepLimit');
    } else {
        accentColor = theme.colors.box.warning.text;
        label = t('steward.autoAdvanceHeaderNeedsHuman');
    }

    return (
        <Pressable
            accessibilityLabel={active ? t('steward.autoAdvanceHeaderDisableA11y') : label}
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            hitSlop={6}
            onHoverIn={() => setHovered(true)}
            onHoverOut={() => setHovered(false)}
            onPress={onPress}
            style={({ pressed }) => [
                styles.pill,
                { borderColor: accentColor },
                (pressed || hovered) && styles.pressed,
                busy && styles.disabled,
            ]}
            testID="steward-auto-advance-header-pill"
        >
            <Ionicons name="moon" size={12} color={accentColor} />
            <Text numberOfLines={1} style={[styles.label, { color: theme.colors.text }]}>
                {label}
            </Text>
            {active && !compact ? (
                <Ionicons name="close" size={12} color={theme.colors.textSecondary} />
            ) : null}
        </Pressable>
    );
});

const styles = StyleSheet.create(theme => ({
    pill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        height: 28,
        borderRadius: 999,
        borderWidth: 1,
        backgroundColor: theme.colors.surface,
        paddingHorizontal: 9,
        maxWidth: 168,
    },
    label: {
        fontSize: 12,
        flexShrink: 1,
        ...Typography.default('semiBold'),
    },
    pressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    disabled: {
        opacity: 0.55,
    },
}));
