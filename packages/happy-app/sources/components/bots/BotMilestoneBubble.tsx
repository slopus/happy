import * as React from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { SCHEDULED_SILENT_NOOP_MARKER, type BotMilestoneMeta } from '@slopus/happy-wire';
import { Typography } from '@/constants/Typography';
import { Text } from '@/components/StyledText';
import { t } from '@/text';
import { multiplyColorOpacity } from '@/utils/colorOpacity';

export interface BotMilestoneBubbleProps {
    milestone: BotMilestoneMeta;
}

/**
 * Compact semantic-token progress milestone card pushed asynchronously by
 * background workers/sub-tasks into a Bot's main chat without locking it.
 */
export const BotMilestoneBubble = React.memo(function BotMilestoneBubble({ milestone }: BotMilestoneBubbleProps) {
    const { theme } = useUnistyles();
    const styles = stylesheet;

    const isDone = milestone.status === 'done';
    const isBlocked = milestone.status === 'blocked';
    const stripeColor = isDone
        ? theme.colors.success
        : isBlocked
            ? theme.colors.box.warning.border
            : theme.colors.accent;
    const badgeBg = isDone
        ? multiplyColorOpacity(theme.colors.success, theme.dark ? 0.18 : 0.12)
        : isBlocked
            ? multiplyColorOpacity(theme.colors.box.warning.border, theme.dark ? 0.2 : 0.14)
            : multiplyColorOpacity(theme.colors.accent, theme.dark ? 0.18 : 0.12);
    const badgeBorder = isDone
        ? multiplyColorOpacity(theme.colors.success, theme.dark ? 0.38 : 0.3)
        : isBlocked
            ? multiplyColorOpacity(theme.colors.box.warning.border, theme.dark ? 0.42 : 0.34)
            : multiplyColorOpacity(theme.colors.accent, theme.dark ? 0.38 : 0.3);
    const badgeTextColor = isDone
        ? theme.colors.markdown.alerts.tip.title
        : isBlocked
            ? theme.colors.markdown.alerts.warning.title
            : theme.colors.text;
    // Use high-contrast opacity-tinted body text (>= 5.5:1 across all light & dark theme packs on surfaceHigh).
    const secondaryCopyColor = multiplyColorOpacity(theme.colors.text, theme.dark ? 0.78 : 0.74);
    const iconName = isDone
        ? 'checkmark-circle-outline'
        : isBlocked
            ? 'alert-circle-outline'
            : 'radio-outline';
    const statusLabel = isDone
        ? t('stewardBot.milestoneStatusDone')
        : isBlocked
            ? t('stewardBot.milestoneStatusBlocked')
            : t('stewardBot.milestoneStatusRunning');
    const sourceLabel = [milestone.fromAgent, milestone.fromTitle].filter(Boolean).join(' · ');

    return (
        <View
            testID="bot-milestone-bubble"
            style={[
                styles.card,
                {
                    backgroundColor: theme.colors.surfaceHigh,
                    borderColor: theme.colors.divider,
                    borderLeftColor: stripeColor,
                },
            ]}
        >
            <View style={styles.headerRow}>
                <Ionicons name={iconName} size={15} color={badgeTextColor} style={styles.headerIcon} />
                <View
                    testID="bot-milestone-stage"
                    style={[styles.stagePill, { backgroundColor: badgeBg, borderColor: badgeBorder }]}
                >
                    <Text style={[styles.stageText, { color: badgeTextColor }]} numberOfLines={1}>
                        {milestone.stage}
                    </Text>
                </View>
                <Text testID="bot-milestone-status" style={[styles.statusText, { color: secondaryCopyColor }]} numberOfLines={1}>
                    {statusLabel}
                </Text>
                {sourceLabel ? (
                    <Text testID="bot-milestone-source" style={[styles.sourceText, { color: secondaryCopyColor }]} numberOfLines={1}>
                        {sourceLabel}
                    </Text>
                ) : null}
            </View>
            <Text testID="bot-milestone-summary" selectable style={styles.summaryText}>
                {milestone.summary}
            </Text>
            {milestone.details ? (
                <Text testID="bot-milestone-details" selectable style={[styles.detailsText, { color: secondaryCopyColor }]}>
                    {milestone.details}
                </Text>
            ) : null}
        </View>
    );
});

export interface SilentNoopScheduledPillProps {
    text: string;
}

/**
 * Quiet 1-line audit pill for routine scheduled checks that reported
 * `[PAWS_SILENT_NOOP]` (nothing actionable, zero unread noise).
 */
export const SilentNoopScheduledPill = React.memo(function SilentNoopScheduledPill({ text }: SilentNoopScheduledPillProps) {
    const { theme } = useUnistyles();
    const styles = stylesheet;
    const secondaryCopyColor = multiplyColorOpacity(theme.colors.text, theme.dark ? 0.78 : 0.74);
    const suffix = text
        .trim()
        .replace(new RegExp(`^${SCHEDULED_SILENT_NOOP_MARKER.replace(/[[\]]/g, '\\$&')}[\\s:—–-]*`, 'i'), '')
        .trim();

    return (
        <View
            testID="scheduled-silent-noop-pill"
            style={[
                styles.noopPill,
                {
                    backgroundColor: theme.colors.surfaceHigh,
                    borderColor: theme.colors.divider,
                },
            ]}
        >
            <Ionicons name="checkmark-done-outline" size={14} color={secondaryCopyColor} />
            <Text style={[styles.noopText, { color: secondaryCopyColor }]} numberOfLines={2}>
                {suffix ? `${t('stewardBot.silentNoopCheckLabel')} · ${suffix}` : t('stewardBot.silentNoopCheckLabel')}
            </Text>
        </View>
    );
});

const stylesheet = StyleSheet.create((theme) => ({
    card: {
        width: '100%',
        borderRadius: 12,
        borderWidth: StyleSheet.hairlineWidth,
        borderLeftWidth: 3,
        paddingHorizontal: 13,
        paddingVertical: 10,
        gap: 6,
    },
    headerRow: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 6,
    },
    headerIcon: {
        flexShrink: 0,
    },
    stagePill: {
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: 999,
        borderWidth: 1,
        maxWidth: '70%',
    },
    stageText: {
        fontSize: 11.5,
        lineHeight: 15,
        ...Typography.default('semiBold'),
    },
    statusText: {
        fontSize: 11.5,
        lineHeight: 15,
        ...Typography.default('semiBold'),
    },
    sourceText: {
        fontSize: 11,
        lineHeight: 15,
        flexShrink: 1,
        ...Typography.default(),
    },
    summaryText: {
        fontSize: 13.5,
        lineHeight: 20,
        color: theme.colors.text,
        ...Typography.default(),
    },
    detailsText: {
        fontSize: 12.5,
        lineHeight: 18,
        ...Typography.default(),
    },
    noopPill: {
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 999,
        borderWidth: StyleSheet.hairlineWidth,
        maxWidth: '100%',
    },
    noopText: {
        fontSize: 12,
        lineHeight: 16,
        flexShrink: 1,
        ...Typography.default(),
    },
}));
