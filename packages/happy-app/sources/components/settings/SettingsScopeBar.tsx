import * as React from 'react';
import { Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Typography } from '@/constants/Typography';

export interface SettingsScopeItem {
    readonly key: string;
    readonly label?: string;
    readonly control: React.ReactNode;
}

export interface SettingsScopeBarProps {
    readonly items: readonly SettingsScopeItem[];
    readonly actions?: React.ReactNode;
    readonly maxWidth?: number;
    readonly style?: StyleProp<ViewStyle>;
    readonly testID?: string;
}

export const SettingsScopeBar = React.memo<SettingsScopeBarProps>(function SettingsScopeBar({
    items,
    actions,
    maxWidth = 800,
    style,
    testID,
}) {
    const { theme } = useUnistyles();

    if (items.length === 0 && !actions) return null;

    return (
        <View style={[styles.wrapper, style]} testID={testID}>
            <View style={[styles.inner, { maxWidth }]}>
                <View style={styles.itemsRow}>
                    {items.map((item) => (
                        <View key={item.key} style={styles.scopePair}>
                            {item.label ? (
                                <Text style={[styles.label, { color: theme.colors.textSecondary }]}>
                                    {item.label}
                                </Text>
                            ) : null}
                            {item.control}
                        </View>
                    ))}
                </View>
                {actions ? <View style={styles.actionsRow}>{actions}</View> : null}
            </View>
        </View>
    );
});

const styles = StyleSheet.create(() => ({
    wrapper: {
        alignItems: 'center',
        width: '100%',
    },
    inner: {
        width: '100%',
        paddingHorizontal: 16,
        paddingTop: 14,
        paddingBottom: 6,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 10,
    },
    itemsRow: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 12,
        flexShrink: 1,
    },
    scopePair: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        flexShrink: 1,
    },
    label: {
        ...Typography.default('regular'),
        fontSize: 13,
        lineHeight: 18,
    },
    actionsRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        marginLeft: 'auto',
    },
}));
