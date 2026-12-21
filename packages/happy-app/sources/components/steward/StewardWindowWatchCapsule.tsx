import * as React from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Typography } from '@/constants/Typography';
import type { StewardWindowWatchItem } from '@/hooks/useStewardWindowWatch';
import { t } from '@/text';

export interface StewardWindowWatchCapsuleProps {
    alerts: readonly StewardWindowWatchItem[];
    canOpenInSplit: boolean;
    canReturnToSuggestion?: boolean;
    onOpenSplit: (sessionId: string) => void;
    onSwitchMain: (sessionId: string) => void;
    onAcknowledge: (eventKey: string) => void;
    onReturnToSuggestion?: () => void;
}

function describeWatchItem(item: StewardWindowWatchItem): string {
    switch (item.reason) {
        case 'permission':
            return t('steward.watchPermission', { title: item.title });
        case 'pr_ready_to_merge':
            return t('steward.watchPrReady', { title: item.title, prNumber: item.prNumber ?? 0 });
        case 'pr_conflict':
            return t('steward.watchPrConflict', { title: item.title, prNumber: item.prNumber ?? 0 });
        case 'pr_exhausted':
            return t('steward.watchPrExhausted', { title: item.title, prNumber: item.prNumber ?? 0 });
        case 'decision_gate':
            return t('steward.watchDecisionGate', { title: item.title });
        case 'failed':
            return t('steward.watchFailed', { title: item.title });
        case 'completed_unread':
            return t('steward.watchCompleted', { title: item.title, minutes: Math.max(1, item.ageMinutes) });
    }
}

/**
 * Single-slot cross-window nudge rendered in the existing Steward capsule area.
 * Driven 100% by local session metadata (zero transcripts, zero polling).
 * PC Web defaults to opening the target window in the right split pane without
 * leaving the active conversation; narrow/mobile screens switch directly.
 */
function isPrWatchAlertReason(reason: StewardWindowWatchItem['reason']): boolean {
    return reason === 'pr_ready_to_merge' || reason === 'pr_conflict' || reason === 'pr_exhausted';
}

export const StewardWindowWatchCapsule = React.memo(function StewardWindowWatchCapsule(props: StewardWindowWatchCapsuleProps) {
    const { theme } = useUnistyles();
    const {
        alerts,
        canOpenInSplit,
        canReturnToSuggestion = false,
        onOpenSplit,
        onSwitchMain,
        onAcknowledge,
        onReturnToSuggestion,
    } = props;
    const [expanded, setExpanded] = React.useState(false);

    React.useEffect(() => {
        if (alerts.length <= 1) setExpanded(false);
    }, [alerts.length]);

    if (alerts.length === 0) return null;

    const primary = alerts[0];

    const renderRow = (item: StewardWindowWatchItem, index: number, showToggle: boolean) => {
        const useSplitForItem = canOpenInSplit && !isPrWatchAlertReason(item.reason);
        const actionLabel = useSplitForItem ? t('steward.watchOpenSplit') : t('steward.watchSwitch');
        const handleOpen = () => {
            if (useSplitForItem) onOpenSplit(item.sessionId);
            else onSwitchMain(item.sessionId);
        };
        return (
        <View key={item.eventKey} style={[styles.row, index > 0 && styles.rowBorder]} testID={`steward-watch-row-${item.sessionId}`}>
            <View style={styles.left}>
                <Ionicons
                    name={item.urgent ? 'alert-circle' : 'notifications-outline'}
                    size={14}
                    color={item.urgent ? theme.colors.warning : theme.colors.accent}
                    style={styles.icon}
                />
                <Text style={styles.reason} numberOfLines={2}>
                    {describeWatchItem(item)}
                </Text>
            </View>
            <View style={styles.right}>
                <Pressable
                    testID={index === 0 ? 'steward-watch-open-primary' : `steward-watch-open-${item.sessionId}`}
                    accessibilityRole="button"
                    accessibilityLabel={actionLabel}
                    onPress={handleOpen}
                    style={({ pressed }) => [styles.cta, pressed && styles.ctaPressed]}
                >
                    <Ionicons
                        name={useSplitForItem ? 'browsers-outline' : 'arrow-forward-outline'}
                        size={13}
                        color={theme.colors.accent}
                    />
                    <Text style={styles.ctaText} numberOfLines={1}>
                        {actionLabel}
                    </Text>
                </Pressable>
                {showToggle && alerts.length > 1 && (
                    <Pressable
                        testID="steward-watch-expand"
                        accessibilityRole="button"
                        accessibilityLabel={t('steward.watchMoreCount', { count: alerts.length })}
                        onPress={() => setExpanded(prev => !prev)}
                        style={({ pressed }) => [styles.badge, pressed && styles.ctaPressed]}
                    >
                        <Text style={styles.badgeText}>{expanded ? t('steward.watchCollapse') : `+${alerts.length - 1}`}</Text>
                    </Pressable>
                )}
                {canReturnToSuggestion && index === 0 && onReturnToSuggestion && (
                    <Pressable
                        testID="steward-watch-return"
                        accessibilityRole="button"
                        accessibilityLabel={t('steward.watchBackToTip')}
                        onPress={onReturnToSuggestion}
                        style={({ pressed }) => [styles.badge, pressed && styles.ctaPressed]}
                    >
                        <Text style={styles.badgeText}>{t('steward.watchBackToTip')}</Text>
                    </Pressable>
                )}
                <Pressable
                    testID={index === 0 ? 'steward-watch-ack-primary' : `steward-watch-ack-${item.sessionId}`}
                    accessibilityRole="button"
                    accessibilityLabel={t('steward.watchAcknowledge')}
                    hitSlop={6}
                    onPress={() => onAcknowledge(item.eventKey)}
                    style={({ pressed }) => [styles.dismiss, pressed && styles.dismissPressed]}
                >
                    <Ionicons name="close" size={16} color={theme.colors.textSecondary} />
                </Pressable>
            </View>
        </View>
        );
    };

    const visibleItems = expanded ? alerts : [primary];

    return (
        <View
            testID="steward-window-watch-capsule"
            accessibilityRole="summary"
            accessibilityLabel={t('steward.watchAccessibilityLabel')}
            style={styles.wrapper}
        >
            <View style={styles.capsule}>
                {visibleItems.map((item, idx) => renderRow(item, idx, idx === 0))}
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
        borderRadius: 12,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        shadowColor: theme.colors.shadow.color,
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: theme.colors.shadow.opacity,
        shadowRadius: 8,
        elevation: 2,
        paddingVertical: 4,
        paddingLeft: 12,
        paddingRight: 8,
    },
    row: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        paddingVertical: 3,
    },
    rowBorder: {
        borderTopWidth: 1,
        borderTopColor: theme.colors.divider,
        marginTop: 2,
        paddingTop: 6,
    },
    left: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        flex: 1,
        minWidth: 180,
    },
    icon: {
        flexShrink: 0,
    },
    reason: {
        flex: 1,
        fontSize: 13,
        lineHeight: 18,
        color: theme.colors.text,
        ...Typography.default(),
    },
    right: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        flexShrink: 0,
        marginLeft: 'auto',
    },
    cta: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        minHeight: 30,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 999,
        backgroundColor: theme.colors.surface,
        borderWidth: 1,
        borderColor: theme.colors.divider,
    },
    ctaPressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    ctaText: {
        fontSize: 12.5,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    badge: {
        minHeight: 28,
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 999,
        backgroundColor: theme.colors.surface,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        alignItems: 'center',
        justifyContent: 'center',
    },
    badgeText: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    dismiss: {
        width: 28,
        height: 28,
        borderRadius: 14,
        alignItems: 'center',
        justifyContent: 'center',
    },
    dismissPressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
}));
