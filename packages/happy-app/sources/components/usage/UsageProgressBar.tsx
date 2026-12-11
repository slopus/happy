import * as React from 'react';
import { View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { getHealthTone, type UsageHealthTone } from './agentUsageModel';

export function getUsageToneColor(
    tone: UsageHealthTone,
    colors: {
        success: string;
        box: { warning: { text: string } };
        status: { error: string };
    },
): string {
    if (tone === 'critical') return colors.status.error;
    if (tone === 'warning') return colors.box.warning.text;
    return colors.success;
}

export const UsageProgressBar = React.memo(function UsageProgressBar({
    displayPercent,
    usedPercent,
    compact = false,
}: {
    displayPercent: number;
    usedPercent: number;
    compact?: boolean;
}) {
    const { theme } = useUnistyles();
    const clampedFill = Math.min(100, Math.max(0, displayPercent));
    const tone = getHealthTone(usedPercent);
    const fillColor = getUsageToneColor(tone, theme.colors);

    return (
        <View
            style={[
                styles.track,
                compact ? styles.trackCompact : styles.trackFull,
            ]}
            accessibilityRole="progressbar"
            accessibilityValue={{ min: 0, max: 100, now: clampedFill }}
        >
            {clampedFill > 0 ? (
                <View
                    style={[
                        styles.fill,
                        {
                            width: `${clampedFill}%`,
                            backgroundColor: fillColor,
                            minWidth: compact ? 4 : 6,
                        },
                    ]}
                />
            ) : null}
        </View>
    );
});

const styles = StyleSheet.create((theme) => ({
    track: {
        backgroundColor: theme.colors.divider,
        borderRadius: 999,
        overflow: 'hidden',
    },
    trackFull: {
        height: 6,
        width: '100%',
    },
    trackCompact: {
        height: 5,
        width: 34,
        flexShrink: 0,
    },
    fill: {
        height: '100%',
        borderRadius: 999,
    },
}));
