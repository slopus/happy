import * as React from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { StewardFeedback, StewardSuggestion } from '@slopus/happy-wire';
import { CodingAgentIcon } from '@/components/codingAgents/CodingAgentIcon';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';

export interface StewardSuggestionCapsuleProps {
    suggestion: StewardSuggestion | null;
    feedback?: StewardFeedback | null;
    watchBadgeCount?: number;
    onAccept: () => void;
    onDismiss: () => void;
    onRate?: (feedback: StewardFeedback) => void;
    onOpenWatchList?: () => void;
}

/**
 * Ultra-thin dismissible suggestion capsule rendered directly above the composer
 * ONLY when Steward has a genuine recommendation or copilot commentary. Occupies zero height
 * when silent, never steals focus, never hijacks Tab, and preserves any existing draft.
 */
export const StewardSuggestionCapsule = React.memo(function StewardSuggestionCapsule(props: StewardSuggestionCapsuleProps) {
    const { theme } = useUnistyles();
    const [ctaHovered, setCtaHovered] = React.useState(false);
    const [dismissHovered, setDismissHovered] = React.useState(false);
    const [upHovered, setUpHovered] = React.useState(false);
    const [downHovered, setDownHovered] = React.useState(false);
    const [expanded, setExpanded] = React.useState(false);
    const { suggestion, feedback = null, watchBadgeCount = 0, onAccept, onDismiss, onRate, onOpenWatchList } = props;

    React.useEffect(() => {
        setExpanded(false);
    }, [suggestion?.reason, suggestion?.kind]);

    if (!suggestion) return null;

    const ctaLabel = suggestion.ctaLabel?.trim() || '';
    const isCommentary = suggestion.kind === 'commentary';

    const renderCtaIcon = () => {
        if ((suggestion.kind === 'handoff' || suggestion.assignment) && suggestion.targetAgent) {
            return <CodingAgentIcon agent={suggestion.targetAgent} size={15} />;
        }
        if (suggestion.kind === 'parallel') {
            return (
                <View style={styles.iconStack}>
                    <View style={[styles.stackItem, styles.stackFirst]}>
                        <CodingAgentIcon agent="antigravity" size={13} />
                    </View>
                    <View style={styles.stackItem}>
                        <CodingAgentIcon agent="codex" size={13} />
                    </View>
                    <View style={styles.stackItem}>
                        <CodingAgentIcon agent="claude" size={13} />
                    </View>
                </View>
            );
        }
        if (suggestion.kind === 'sidechat') {
            return <Ionicons name="browsers-outline" size={14} color={theme.colors.accent} />;
        }
        if (suggestion.kind === 'compact') {
            return <Ionicons name="contract-outline" size={14} color={theme.colors.accent} />;
        }
        if (isCommentary) {
            return <Ionicons name="create-outline" size={14} color={theme.colors.accent} />;
        }
        return <Ionicons name="paper-plane-outline" size={14} color={theme.colors.accent} />;
    };

    return (
        <View
            testID="steward-suggestion-capsule"
            accessibilityRole="summary"
            accessibilityLabel={t('steward.capsuleAccessibilityLabel')}
            style={styles.wrapper}
        >
            <View style={styles.capsule}>
                {isCommentary ? (
                    <Pressable
                        testID="steward-commentary-toggle"
                        accessibilityRole="button"
                        accessibilityLabel={expanded ? t('steward.collapseCommentary') : t('steward.expandCommentary')}
                        onPress={() => setExpanded(prev => !prev)}
                        style={styles.left}
                    >
                        <Ionicons name="sparkles" size={14} color={theme.colors.accent} style={styles.spark} />
                        <Text style={styles.reason} numberOfLines={expanded ? undefined : 2}>
                            {suggestion.reason}
                        </Text>
                    </Pressable>
                ) : (
                    <View style={styles.left}>
                        <Ionicons name="sparkles" size={14} color={theme.colors.accent} style={styles.spark} />
                        <Text style={styles.reason} numberOfLines={2}>
                            {suggestion.reason}
                        </Text>
                    </View>
                )}
                <View style={styles.right}>
                    {Boolean(ctaLabel) && (
                        <Pressable
                            testID="steward-suggestion-accept"
                            accessibilityRole="button"
                            accessibilityLabel={ctaLabel}
                            onHoverIn={() => setCtaHovered(true)}
                            onHoverOut={() => setCtaHovered(false)}
                            onPress={onAccept}
                            style={({ pressed }) => [
                                styles.cta,
                                (pressed || ctaHovered) && styles.ctaPressed,
                            ]}
                        >
                            {renderCtaIcon()}
                            <Text style={styles.ctaText} numberOfLines={1}>
                                {ctaLabel}
                            </Text>
                        </Pressable>
                    )}
                    {onRate && (
                        <>
                            <Pressable
                                testID="steward-suggestion-thumbs-up"
                                accessibilityRole="button"
                                accessibilityLabel={t('steward.thumbsUp')}
                                accessibilityState={{ selected: feedback === 'up' }}
                                hitSlop={4}
                                onHoverIn={() => setUpHovered(true)}
                                onHoverOut={() => setUpHovered(false)}
                                onPress={() => onRate('up')}
                                style={({ pressed }) => [
                                    styles.dismiss,
                                    (pressed || upHovered || feedback === 'up') && styles.dismissPressed,
                                ]}
                            >
                                <Ionicons
                                    name={feedback === 'up' ? 'thumbs-up' : 'thumbs-up-outline'}
                                    size={14}
                                    color={feedback === 'up' ? theme.colors.accent : theme.colors.textSecondary}
                                />
                            </Pressable>
                            <Pressable
                                testID="steward-suggestion-thumbs-down"
                                accessibilityRole="button"
                                accessibilityLabel={t('steward.thumbsDown')}
                                accessibilityState={{ selected: feedback === 'down' }}
                                hitSlop={4}
                                onHoverIn={() => setDownHovered(true)}
                                onHoverOut={() => setDownHovered(false)}
                                onPress={() => onRate('down')}
                                style={({ pressed }) => [
                                    styles.dismiss,
                                    (pressed || downHovered || feedback === 'down') && styles.dismissPressed,
                                ]}
                            >
                                <Ionicons
                                    name={feedback === 'down' ? 'thumbs-down' : 'thumbs-down-outline'}
                                    size={14}
                                    color={feedback === 'down' ? theme.colors.accent : theme.colors.textSecondary}
                                />
                            </Pressable>
                        </>
                    )}
                    {watchBadgeCount > 0 && onOpenWatchList && (
                        <Pressable
                            testID="steward-suggestion-watch-badge"
                            accessibilityRole="button"
                            accessibilityLabel={t('steward.watchMoreCount', { count: watchBadgeCount })}
                            onPress={onOpenWatchList}
                            style={({ pressed }) => [
                                styles.watchBadge,
                                pressed && styles.ctaPressed,
                            ]}
                        >
                            <Ionicons name="notifications-outline" size={12} color={theme.colors.accent} />
                            <Text style={styles.watchBadgeText}>{watchBadgeCount}</Text>
                        </Pressable>
                    )}
                    <Pressable
                        testID="steward-suggestion-dismiss"
                        accessibilityRole="button"
                        accessibilityLabel={t('steward.dismissSuggestion')}
                        hitSlop={6}
                        onHoverIn={() => setDismissHovered(true)}
                        onHoverOut={() => setDismissHovered(false)}
                        onPress={onDismiss}
                        style={({ pressed }) => [
                            styles.dismiss,
                            (pressed || dismissHovered) && styles.dismissPressed,
                        ]}
                    >
                        <Ionicons name="close" size={16} color={theme.colors.textSecondary} />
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
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        paddingVertical: 6,
        paddingLeft: 12,
        paddingRight: 8,
        borderRadius: 12,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        shadowColor: theme.colors.shadow.color,
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: theme.colors.shadow.opacity,
        shadowRadius: 8,
        elevation: 2,
    },
    left: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        flex: 1,
        minWidth: 180,
    },
    spark: {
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
        gap: 6,
        minHeight: 30,
        paddingHorizontal: 11,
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
    watchBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 3,
        minHeight: 26,
        paddingHorizontal: 7,
        borderRadius: 999,
        backgroundColor: theme.colors.surface,
        borderWidth: 1,
        borderColor: theme.colors.divider,
    },
    watchBadgeText: {
        fontSize: 11.5,
        color: theme.colors.accent,
        ...Typography.default('semiBold'),
    },
    iconStack: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    stackItem: {
        width: 16,
        height: 16,
        borderRadius: 8,
        backgroundColor: theme.colors.surface,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        alignItems: 'center',
        justifyContent: 'center',
        marginLeft: -4,
        overflow: 'hidden',
    },
    stackFirst: {
        marginLeft: 0,
    },
}));
