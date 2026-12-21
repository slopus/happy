import * as React from 'react';
import { Pressable, Text, View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { isWorkflowAwaitingHuman, type WorkflowRunV1 } from '@slopus/happy-wire';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';

export const SessionWorkflowHeaderPill = React.memo(function SessionWorkflowHeaderPill({
    run,
    compact = false,
    onPress,
}: {
    run: WorkflowRunV1 | null | undefined;
    compact?: boolean;
    onPress: () => void;
}) {
    const { theme } = useUnistyles();

    if (!run) return null;
    const awaiting = isWorkflowAwaitingHuman(run);
    const active = awaiting || run.status === 'running' || run.status === 'failed';
    if (!active) return null;

    const dotColor = awaiting
        ? (theme.colors.box?.warning?.text ?? theme.colors.text)
        : run.status === 'failed'
            ? (theme.colors.textDestructive ?? theme.colors.text)
            : (theme.colors.textLink ?? theme.colors.accent);

    const label = compact
        ? t('workflow.headerPillCompact')
        : awaiting
            ? t('workflow.headerPillAwaiting')
            : run.status === 'failed'
                ? t('workflow.headerPillFailed')
                : t('workflow.headerPillRunning');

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
            testID="session-workflow-header-pill"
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
        maxWidth: 168,
    },
    pressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    dot: {
        width: 7,
        height: 7,
        borderRadius: 3.5,
        flexShrink: 0,
    },
    label: {
        fontSize: 12,
        lineHeight: 16,
        ...Typography.default('semiBold'),
    },
}));
