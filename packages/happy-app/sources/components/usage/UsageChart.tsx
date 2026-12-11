import React from 'react';
import { View, ScrollView, Pressable } from 'react-native';
import { Text } from '@/components/StyledText';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { getUsageBucketTotal, type UsageDataPoint } from '@/sync/usageAggregation';
import { t } from '@/text';

interface UsageChartProps {
    data: UsageDataPoint[];
    metric: 'tokens' | 'cost';
    height?: number;
    onBarPress?: (dataPoint: UsageDataPoint, index: number) => void;
}

const VALUE_LABEL_SPACE = 22;
const BOTTOM_LABEL_SPACE = 44;

const styles = StyleSheet.create((theme) => ({
    container: {
        marginVertical: 12,
    },
    chartContainer: {
        flexDirection: 'row',
        alignItems: 'flex-end',
        paddingHorizontal: 12,
        paddingTop: 6,
        paddingBottom: BOTTOM_LABEL_SPACE,
    },
    barWrapper: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'flex-end',
        marginHorizontal: 3,
    },
    barValue: {
        fontSize: 10,
        lineHeight: 14,
        color: theme.colors.textSecondary,
        marginBottom: 4,
        fontWeight: '600',
        fontVariant: ['tabular-nums'],
    },
    bar: {
        width: '100%',
        borderRadius: 4,
        minHeight: 3,
    },
    barLabel: {
        position: 'absolute',
        bottom: -28,
        fontSize: 10,
        color: theme.colors.textSecondary,
        transform: [{ rotate: '-45deg' }],
        width: 60,
        textAlign: 'center',
    },
    emptyState: {
        padding: 32,
        alignItems: 'center',
        justifyContent: 'center',
    },
    emptyText: {
        fontSize: 14,
        color: theme.colors.textSecondary,
    },
}));

export const UsageChart: React.FC<UsageChartProps> = ({
    data,
    metric,
    height = 200,
    onBarPress,
}) => {
    const { theme } = useUnistyles();

    if (!data || data.length === 0) {
        return (
            <View style={styles.emptyState}>
                <Text style={styles.emptyText}>{t('usage.noData')}</Text>
            </View>
        );
    }

    const getValueForDataPoint = (point: UsageDataPoint): number => (
        metric === 'tokens'
            ? getUsageBucketTotal(point.tokens)
            : getUsageBucketTotal(point.cost)
    );

    const rawMaxValue = Math.max(...data.map(getValueForDataPoint), 0);
    const maxValue = rawMaxValue > 0 ? rawMaxValue : 1;
    // Reserve space for the top value label and bottom rotated date axis so max bars never clip.
    const plotHeight = Math.max(48, height - VALUE_LABEL_SPACE - BOTTOM_LABEL_SPACE);

    const formatLabel = (timestamp: number): string => {
        const date = new Date(timestamp * 1000);
        const now = new Date();
        const isToday = date.toDateString() === now.toDateString();

        if (isToday) {
            return date.toLocaleTimeString('en-US', { hour: 'numeric' });
        }
        return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    };

    const formatValue = (value: number): string => {
        if (metric === 'cost') {
            return `$${value.toFixed(2)}`;
        }
        if (value >= 1000000) {
            return `${(value / 1000000).toFixed(1)}M`;
        }
        if (value >= 1000) {
            return `${(value / 1000).toFixed(1)}K`;
        }
        return value.toFixed(0);
    };

    // Keep the exact same bucket set as `calculateTotals` (e.g. 31 buckets for a 30-day span).
    const displayData = data;

    return (
        <View style={styles.container}>
            <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                bounces={false}
            >
                <View style={[styles.chartContainer, { height }]}>
                    {displayData.map((point, index) => {
                        const value = getValueForDataPoint(point);
                        const barHeight = (value / maxValue) * plotHeight;
                        const showValue = value > 0 && barHeight >= 14;

                        return (
                            <Pressable
                                key={`${point.timestamp}-${index}`}
                                style={[styles.barWrapper, { minWidth: 44 }]}
                                onPress={() => onBarPress?.(point, index)}
                            >
                                {showValue ? (
                                    <Text style={styles.barValue} numberOfLines={1}>
                                        {formatValue(value)}
                                    </Text>
                                ) : null}
                                <View
                                    style={[
                                        styles.bar,
                                        {
                                            height: Math.max(barHeight, 3),
                                            backgroundColor: metric === 'cost'
                                                ? theme.colors.box.warning.text
                                                : theme.colors.accent,
                                        },
                                    ]}
                                />
                                <Text style={styles.barLabel} numberOfLines={1}>
                                    {formatLabel(point.timestamp)}
                                </Text>
                            </Pressable>
                        );
                    })}
                </View>
            </ScrollView>
        </View>
    );
};
