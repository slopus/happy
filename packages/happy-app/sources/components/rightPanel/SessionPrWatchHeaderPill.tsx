import * as React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { ParsedGithubPrUrl, PrWatchSnapshot } from '@slopus/happy-wire';
import { Typography } from '@/constants/Typography';
import { isPrWatchHeaderVisibleState } from '@/sync/prWatchStatus';
import { t } from '@/text';

export const SessionPrWatchHeaderPill = React.memo(function SessionPrWatchHeaderPill({
    watch,
    suggestedPr,
    suggestBinding = false,
    compact = false,
    onPress,
    onBindSuggested,
    onDismissSuggested,
}: {
    watch: PrWatchSnapshot | null | undefined;
    suggestedPr?: ParsedGithubPrUrl | null;
    suggestBinding?: boolean;
    compact?: boolean;
    onPress: () => void;
    onBindSuggested?: (pr: ParsedGithubPrUrl) => void;
    onDismissSuggested?: (pr: ParsedGithubPrUrl) => void;
}) {
    const { theme } = useUnistyles();

    if (watch && isPrWatchHeaderVisibleState(watch)) {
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
    }

    if (suggestedPr && onBindSuggested) {
        const suggestLabel = compact
            ? t('prWatch.suggestBindCompact', { prNumber: suggestedPr.prNumber })
            : t('prWatch.suggestBindPill', { prNumber: suggestedPr.prNumber });
        return (
            <View
                style={[styles.suggestPill, { borderColor: theme.colors.divider }]}
                testID="session-pr-watch-suggest-pill"
            >
                <Pressable
                    accessibilityLabel={suggestLabel}
                    accessibilityRole="button"
                    disabled={suggestBinding}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 0 }}
                    onPress={() => onBindSuggested(suggestedPr)}
                    style={({ pressed }) => [
                        styles.suggestBindButton,
                        !onDismissSuggested && styles.suggestBindButtonSolo,
                        pressed && styles.pressed,
                        suggestBinding && styles.disabled,
                    ]}
                    testID="session-pr-watch-suggest-bind"
                >
                    <Ionicons color={theme.colors.textLink} name="git-pull-request-outline" size={13} />
                    <Text numberOfLines={1} style={[styles.label, { color: theme.colors.textLink }]}>
                        {suggestLabel}
                    </Text>
                </Pressable>
                {onDismissSuggested && (
                    <Pressable
                        accessibilityLabel={t('prWatch.suggestBindDismiss')}
                        accessibilityRole="button"
                        disabled={suggestBinding}
                        hitSlop={{ top: 6, bottom: 6, left: 0, right: 6 }}
                        onPress={() => onDismissSuggested(suggestedPr)}
                        style={({ pressed }) => [
                            styles.suggestDismissButton,
                            pressed && styles.pressed,
                            suggestBinding && styles.disabled,
                        ]}
                        testID="session-pr-watch-suggest-dismiss"
                    >
                        <Ionicons color={theme.colors.textSecondary} name="close" size={12} />
                    </Pressable>
                )}
            </View>
        );
    }

    return null;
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
    suggestPill: {
        flexDirection: 'row',
        alignItems: 'center',
        height: 28,
        borderRadius: 999,
        borderWidth: 1,
        backgroundColor: theme.colors.surface,
        maxWidth: 184,
    },
    suggestBindButton: {
        flexDirection: 'row',
        alignItems: 'center',
        flexShrink: 1,
        minWidth: 0,
        gap: 4,
        height: '100%',
        paddingLeft: 9,
        paddingRight: 6,
        borderTopLeftRadius: 999,
        borderBottomLeftRadius: 999,
    },
    suggestBindButtonSolo: {
        paddingRight: 9,
        borderTopRightRadius: 999,
        borderBottomRightRadius: 999,
    },
    suggestDismissButton: {
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        minWidth: 24,
        height: '100%',
        paddingLeft: 3,
        paddingRight: 7,
        borderTopRightRadius: 999,
        borderBottomRightRadius: 999,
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
    disabled: {
        opacity: 0.5,
    },
}));
