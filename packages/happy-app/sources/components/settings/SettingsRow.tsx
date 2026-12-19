import * as React from 'react';
import * as RN from 'react-native';
import { Pressable, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Typography } from '@/constants/Typography';

function isWebPlatform(): boolean {
    try {
        return (RN as Record<string, any>).Platform?.OS === 'web';
    } catch {
        return false;
    }
}

export interface SettingsRowProps {
    readonly title: string;
    readonly subtitle?: string;
    /** Use only for entity recognition (e.g. agent/service logo), not decorative row icons. */
    readonly icon?: React.ReactNode;
    /** Right-aligned control (SettingsSelect, Switch, Segmented, Input, button, etc.). */
    readonly control?: React.ReactNode;
    readonly children?: React.ReactNode;
    /** Shows a compact per-field reset icon button beside the control when overridden. */
    readonly showReset?: boolean;
    readonly resetLabel?: string;
    readonly onReset?: () => void;
    readonly resetTestID?: string;
    readonly disabled?: boolean;
    readonly showDivider?: boolean;
    readonly style?: StyleProp<ViewStyle>;
    readonly testID?: string;
}

export const SettingsRow = React.memo<SettingsRowProps>(function SettingsRow({
    title,
    subtitle,
    icon,
    control,
    children,
    showReset = false,
    resetLabel = 'Reset',
    onReset,
    resetTestID,
    disabled = false,
    showDivider = true,
    style,
    testID,
}) {
    const { theme } = useUnistyles();
    const [resetHovered, setResetHovered] = React.useState(false);
    const [resetFocused, setResetFocused] = React.useState(false);
    const focusColor = theme.colors.textLink ?? theme.colors.accent;
    const isWeb = isWebPlatform();

    return (
        <View testID={testID} style={[disabled && styles.disabled, style]}>
            <View style={styles.row}>
                {icon ? <View style={styles.iconSlot}>{icon}</View> : null}
                <View style={styles.copyCol}>
                    <Text style={[styles.title, { color: theme.colors.text }]}>
                        {title}
                    </Text>
                    {subtitle ? (
                        <Text style={[styles.subtitle, { color: theme.colors.textSecondary }]}>
                            {subtitle}
                        </Text>
                    ) : null}
                </View>
                <View style={styles.controlCol}>
                    {showReset && onReset ? (
                        <Pressable
                            testID={resetTestID}
                            accessibilityRole="button"
                            accessibilityLabel={resetLabel}
                            disabled={disabled}
                            onPress={onReset}
                            onHoverIn={isWeb ? () => setResetHovered(true) : undefined}
                            onHoverOut={isWeb ? () => setResetHovered(false) : undefined}
                            onFocus={(event: any) => {
                                const target = event?.target;
                                if (isWeb && typeof target?.matches === 'function') {
                                    setResetFocused(target.matches(':focus-visible'));
                                } else {
                                    setResetFocused(true);
                                }
                            }}
                            onBlur={() => setResetFocused(false)}
                            style={({ pressed }) => [
                                styles.resetButton,
                                (resetHovered || pressed) && { backgroundColor: theme.colors.surfacePressed },
                                resetFocused && { borderColor: focusColor },
                                isWeb && ({ outlineStyle: 'none', outlineWidth: 0 } as any),
                            ]}
                        >
                            <Ionicons name="refresh-outline" size={15} color={theme.colors.textSecondary} />
                        </Pressable>
                    ) : null}
                    {control ?? children}
                </View>
            </View>
            {showDivider ? (
                <View style={[styles.divider, { backgroundColor: theme.colors.divider }]} />
            ) : null}
        </View>
    );
});

const styles = StyleSheet.create((theme) => ({
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 12,
        paddingHorizontal: 16,
        paddingVertical: 13,
        minHeight: 52,
    },
    iconSlot: {
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
    },
    copyCol: {
        flex: 1,
        minWidth: 160,
        gap: 2,
    },
    title: {
        ...Typography.default('semiBold'),
        fontSize: 14.5,
        lineHeight: 20,
        fontWeight: '500',
    },
    subtitle: {
        ...Typography.default('regular'),
        fontSize: 12.5,
        lineHeight: 18,
    },
    controlCol: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-end',
        gap: 8,
        flexShrink: 0,
        marginLeft: 'auto',
    },
    resetButton: {
        width: 28,
        height: 28,
        borderRadius: 7,
        borderWidth: 1,
        borderColor: 'transparent',
        alignItems: 'center',
        justifyContent: 'center',
    },
    divider: {
        height: StyleSheet.hairlineWidth ?? 1,
        marginHorizontal: 0,
    },
    disabled: {
        opacity: 0.55,
    },
}));
