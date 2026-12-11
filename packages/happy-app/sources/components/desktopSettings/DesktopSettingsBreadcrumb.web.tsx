import * as React from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Typography } from '@/constants/Typography';
import {
    getDesktopSettingsItemById,
    isSettingsDetailChildRoute,
    isZhLocale,
    type DesktopSettingsSectionId,
} from './desktopSettingsNav.web';

export type DesktopSettingsBreadcrumbProps = {
    rootLabel: string;
    activeSection: DesktopSettingsSectionId;
    routeName: string;
    routeTitle?: string | ((props: { children: string; tintColor?: string }) => React.ReactNode);
    canGoBack: boolean;
    onBackToSection?: () => void;
};

export const DesktopSettingsBreadcrumb = React.memo(function DesktopSettingsBreadcrumb({
    rootLabel,
    activeSection,
    routeName,
    routeTitle,
    canGoBack,
    onBackToSection,
}: DesktopSettingsBreadcrumbProps) {
    const { theme } = useUnistyles();
    const isZh = isZhLocale();
    const sectionLabel = getDesktopSettingsItemById(activeSection).getLabel(isZh);
    const isDetailChild = isSettingsDetailChildRoute(routeName);
    const [hovered, setHovered] = React.useState(false);

    const isFunctionTitle = typeof routeTitle === 'function';
    const routeTitleString = typeof routeTitle === 'string' && routeTitle.trim().length > 0
        ? routeTitle
        : null;
    const isSettingsIndexRoute = routeName === 'settings/index';
    const currentLeafLabel = isDetailChild
        ? (routeTitleString ?? sectionLabel)
        : (isSettingsIndexRoute ? sectionLabel : (routeTitleString ?? sectionLabel));

    const showThreeLevels = isDetailChild && (isFunctionTitle || currentLeafLabel !== sectionLabel);
    const parentClickable = Boolean(onBackToSection) && (canGoBack || isDetailChild);

    return (
        <View
            style={styles.row}
            accessibilityRole={'navigation' as any}
            accessibilityLabel={isZh ? `${rootLabel}路径` : `${rootLabel} breadcrumb`}
            testID="desktop-settings-breadcrumb"
        >
            <Text style={styles.mutedText} numberOfLines={1}>
                {rootLabel}
            </Text>
            <Text style={styles.separator} accessible={false}>/</Text>

            {showThreeLevels ? (
                <>
                    {parentClickable ? (
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={sectionLabel}
                            onPress={onBackToSection}
                            onHoverIn={Platform?.OS === 'web' ? () => setHovered(true) : undefined}
                            onHoverOut={Platform?.OS === 'web' ? () => setHovered(false) : undefined}
                            style={({ pressed }) => [
                                styles.parentButton,
                                (hovered || pressed) && { backgroundColor: theme.colors.surfacePressed },
                            ]}
                            testID="desktop-settings-breadcrumb-parent"
                        >
                            <Text style={styles.mutedText} numberOfLines={1}>
                                {sectionLabel}
                            </Text>
                        </Pressable>
                    ) : (
                        <Text style={styles.mutedText} numberOfLines={1}>
                            {sectionLabel}
                        </Text>
                    )}
                    <Text style={styles.separator} accessible={false}>/</Text>
                </>
            ) : null}

            {isFunctionTitle ? (
                <View style={styles.currentContainer}>
                    {routeTitle({ children: currentLeafLabel, tintColor: theme.colors.header.tint })}
                </View>
            ) : (
                <Text style={styles.currentText} numberOfLines={1} testID="desktop-settings-breadcrumb-current">
                    {currentLeafLabel}
                </Text>
            )}
        </View>
    );
});

const styles = StyleSheet.create((theme) => ({
    row: {
        flex: 1,
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    mutedText: {
        fontSize: 14,
        lineHeight: 20,
        color: theme.colors.textSecondary ?? theme.colors.header.tint,
        ...Typography.default('regular'),
        flexShrink: 0,
    },
    separator: {
        fontSize: 13,
        lineHeight: 20,
        color: theme.colors.textSecondary ?? theme.colors.header.tint,
        opacity: 0.55,
        flexShrink: 0,
    },
    parentButton: {
        paddingHorizontal: 6,
        paddingVertical: 2,
        marginHorizontal: -6,
        borderRadius: 6,
        flexShrink: 0,
    },
    currentContainer: {
        flex: 1,
        minWidth: 0,
    },
    currentText: {
        flex: 1,
        minWidth: 0,
        fontSize: 14.5,
        lineHeight: 20,
        color: theme.colors.header.tint,
        ...Typography.default('semiBold'),
    },
}));
