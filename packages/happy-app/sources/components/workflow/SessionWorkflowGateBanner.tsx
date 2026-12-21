import * as React from 'react';
import { Pressable, Text, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { findActiveWorkflowGateNode, type WorkflowRunV1 } from '@slopus/happy-wire';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';
import { useDesktopReadingWidth } from '../DesktopReadingWidth';

/** Stream-level reminder banner shown only while a human workflow gate is awaiting confirmation.
 *  Never attached to the composer input box. */
export const SessionWorkflowGateBanner = React.memo(function SessionWorkflowGateBanner({
    run,
    onOpenFlow,
}: {
    run: WorkflowRunV1 | null | undefined;
    onOpenFlow: () => void;
}) {
    const readingWidth = useDesktopReadingWidth();
    const activeGateNode = React.useMemo(() => findActiveWorkflowGateNode(run), [run]);
    if (!run || !activeGateNode) return null;

    return (
        <View style={[styles.wrap, { maxWidth: readingWidth }]} testID="session-workflow-gate-banner">
            <View style={styles.card}>
                <View style={styles.copy}>
                    <Text numberOfLines={1} style={styles.title}>
                        {t('workflow.gateBannerTitle', { title: activeGateNode.title })}
                    </Text>
                    <Text numberOfLines={2} style={styles.subtitle}>
                        {activeGateNode.gate?.prompt || t('workflow.gateBannerSubtitle')}
                    </Text>
                </View>
                <Pressable
                    accessibilityLabel={t('workflow.openFlow')}
                    accessibilityRole="button"
                    onPress={onOpenFlow}
                    style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
                    testID="session-workflow-gate-banner-open"
                >
                    <Text style={styles.buttonText}>{t('workflow.openFlow')}</Text>
                </Pressable>
            </View>
        </View>
    );
});

const styles = StyleSheet.create(theme => ({
    wrap: {
        width: '100%',
        alignSelf: 'center',
        paddingHorizontal: 16,
        paddingTop: 6,
        paddingBottom: 6,
    },
    card: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.colors.box?.warning?.border ?? theme.colors.divider,
        backgroundColor: theme.colors.box?.warning?.background ?? theme.colors.surfaceHigh,
        paddingHorizontal: 12,
        paddingVertical: 9,
    },
    copy: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
    title: {
        fontSize: 12,
        lineHeight: 17,
        color: theme.colors.box?.warning?.text ?? theme.colors.text,
        ...Typography.default('semiBold'),
    },
    subtitle: {
        fontSize: 11.5,
        lineHeight: 16,
        color: theme.colors.text,
        ...Typography.default(),
    },
    button: {
        minHeight: 30,
        borderRadius: 7,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
        paddingHorizontal: 10,
        paddingVertical: 5,
        justifyContent: 'center',
        flexShrink: 0,
    },
    buttonPressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    buttonText: {
        fontSize: 12,
        lineHeight: 16,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
}));
