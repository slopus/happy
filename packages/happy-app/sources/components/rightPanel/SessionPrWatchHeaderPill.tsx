import * as React from 'react';
import { Pressable, Text, View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { PrWatchSnapshot } from '@slopus/happy-wire';
import { Typography } from '@/constants/Typography';
import { isPrWatchHeaderVisibleState } from '@/sync/prWatchStatus';
import { t } from '@/text';

export const SessionPrWatchHeaderPill = React.memo(function SessionPrWatchHeaderPill({
    watch,
    compact = false,
    onPress,
}: {
    watch: PrWatchSnapshot | null | undefined;
    compact?: boolean;
    onPress: () => void;
}) {
    const { theme } = useUnistyles();

    if (!watch || !isPrWatchHeaderVisibleState(watch)) {
        return null;
    }

    let dotColor = theme.colors.textLink;
    let label = t('prWatch.headerPillCompact', { prNumber: watch.prNumber });

    if (watch.state === 'ready_to_merge') {
        dotColor = theme.colors.success;
        label = compact
            ? t('prWatch.headerPillCompact', { prNumber: watch.prNumber })
            : t('prWatch.headerPillReady', { prNumber: watch.prNumber });
    } else if (watch.state === 'fixing') {
        dotColor = theme.colors.textLink;
        label = compact
            ? t('prWatch.headerPillCompact', { prNumber: watch.prNumber })
            : t('prWatch.headerPillFixing', {
                prNumber: watch.prNumber,
                round: watch.fixRound,
                maxRounds: watch.maxFixRounds,
            });
    } else if (watch.state === 'conflict') {
        dotColor = theme.colors.box.warning.text;
        label = compact
            ? t('prWatch.headerPillCompact', { prNumber: watch.prNumber })
            : t('prWatch.headerPillConflict', { prNumber: watch.prNumber });
    } else if (watch.state === 'exhausted') {
        dotColor = theme.colors.textDestructive;
        label = compact
            ? t('prWatch.headerPillCompact', { prNumber: watch.prNumber })
            : t('prWatch.headerPillExhausted', { prNumber: watch.prNumber });
    } else if (watch.state === 'ci_failing_coalescing') {
        dotColor = theme.colors.box.warning.text;
        label = compact
            ? t('prWatch.headerPillCompact', { prNumber: watch.prNumber })
            : t('prWatch.headerPillCoalescing', { prNumber: watch.prNumber });
    } else if (watch.state === 'manual_refresh') {
        dotColor = theme.colors.textSecondary;
        label = compact
            ? t('prWatch.headerPillCompact', { prNumber: watch.prNumber })
            : t('prWatch.headerPillManual', { prNumber: watch.prNumber });
    } else {
        dotColor = theme.colors.textLink;
        label = compact
            ? t('prWatch.headerPillCompact', { prNumber: watch.prNumber })
            : t('prWatch.headerPillWatching', {
                prNumber: watch.prNumber,
                passed: watch.checks.passed,
                total: watch.checks.total,
            });
    }

    return (
        <Pressable
            accessibilityLabel={label}
            accessibilityRole="button"
            hitSlop={6}
            onPress={onPress}
            style={({ pressed }) => [
                styles.pill,
                { borderColor: dotColor },
                pressed && styles.pressed,
            ]}
            testID="session-pr-watch-header-pill"
        >
            <View style={[styles.dot, { backgroundColor: dotColor }]} />
            <Text numberOfLines={1} style={[styles.label, { color: theme.colors.text }]}>
                {label}
            </Text>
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
        maxWidth: 176,
    },
    dot: {
        width: 7,
        height: 7,
        borderRadius: 3.5,
        flexShrink: 0,
    },
    label: {
        fontSize: 12,
        flexShrink: 1,
        ...Typography.default('semiBold'),
    },
    pressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
}));
