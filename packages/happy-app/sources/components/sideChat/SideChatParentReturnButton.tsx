import * as React from 'react';
import { Platform, Pressable, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';

/** Header return control for standalone/promoted side chats to jump back to their parent conversation. */
export const SideChatParentReturnButton = React.memo(function SideChatParentReturnButton({
    compact = false,
    onPress,
    parentTitle,
}: {
    compact?: boolean;
    onPress: () => void;
    parentTitle?: string;
}) {
    const { theme } = useUnistyles();
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    const label = parentTitle
        ? t('sideChat.returnToParentWithTitle', { title: parentTitle })
        : t('sideChat.returnToParent');

    return (
        <Pressable
            accessibilityLabel={label}
            accessibilityRole="button"
            focusable
            hitSlop={4}
            onBlur={() => setFocused(false)}
            onFocus={() => setFocused(true)}
            onHoverIn={() => setHovered(true)}
            onHoverOut={() => setHovered(false)}
            onPress={onPress}
            {...(Platform.OS === 'web' ? { title: label } as any : {})}
            style={({ pressed }) => [
                styles.button,
                compact && styles.buttonCompact,
                (pressed || hovered) && styles.buttonPressed,
                focused && styles.buttonFocused,
            ]}
            testID="sidechat-return-parent"
        >
            <Ionicons name="arrow-undo-outline" size={15} color={theme.colors.header.tint} />
            {!compact ? (
                <Text numberOfLines={1} style={styles.label}>
                    {t('sideChat.returnToParent')}
                </Text>
            ) : null}
        </Pressable>
    );
});

const styles = StyleSheet.create((theme) => ({
    button: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 5,
        minHeight: Platform.OS === 'web' ? 30 : 40,
        minWidth: Platform.OS === 'web' ? 30 : 40,
        paddingHorizontal: 10,
        borderRadius: 9,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
    },
    buttonCompact: {
        paddingHorizontal: 8,
    },
    buttonPressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    buttonFocused: {
        borderColor: theme.colors.textLink,
    },
    label: {
        fontSize: 12.5,
        lineHeight: 16,
        color: theme.colors.header.tint,
        ...Typography.default('semiBold'),
    },
}));
