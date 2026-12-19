import * as React from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Ionicons, Octicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { t } from '@/text';
import { CapabilityBlockCard } from './CapabilityBlockCard';
import type { CapabilityKey } from './sessionCapabilityHubModel';
import { usePluginSurfaceViews } from '../plugins/usePluginSurfaceViews';

type PlaceholderBlockKey = CapabilityKey | 'sessionActions' | 'folderBrowser';

const PLACEHOLDER_BLOCK_ORDER: PlaceholderBlockKey[] = [
    'outputs',
    'sources',
    'sessionActions',
    'skills',
    'quickPrompts',
    'images',
    'folderBrowser',
    'files',
];

function renderPlaceholderBlockIcon(key: PlaceholderBlockKey, color: string) {
    switch (key) {
        case 'outputs':
            return <Ionicons color={color} name="sparkles-outline" size={16} />;
        case 'sources':
            return <Ionicons color={color} name="link-outline" size={16} />;
        case 'sessionActions':
            return <Ionicons color={color} name="ellipsis-horizontal-circle-outline" size={17} />;
        case 'skills':
            return <Ionicons color={color} name="flash-outline" size={16} />;
        case 'quickPrompts':
            return <Ionicons color={color} name="chatbubble-ellipses-outline" size={16} />;
        case 'images':
            return <Ionicons color={color} name="image-outline" size={16} />;
        case 'folderBrowser':
            return <Ionicons color={color} name="folder-outline" size={16} />;
        case 'artifacts':
            return <Ionicons color={color} name="document-text-outline" size={16} />;
        case 'files':
            return <Octicons color={color} name="file-code" size={15} />;
    }
}

export const CapabilityHubPlaceholder = React.memo(function CapabilityHubPlaceholder() {
    const { theme } = useUnistyles();
    const pluginViews = usePluginSurfaceViews('right-panel');
    const generatedImagesViewAvailable = pluginViews.some((view) => (
        view.componentId === 'generated-images-session-images'
    ));

    return (
        <ScrollView
            contentContainerStyle={styles.summaryContent}
            showsVerticalScrollIndicator={false}
        >
            <View style={[styles.heading, styles.placeholderHeading]}>
                <Text numberOfLines={1} style={[styles.headingTitle, { color: theme.colors.text }]}>
                    {t('rightPanelCapabilityHub.title')}
                </Text>
                <Text style={[styles.placeholderCopy, { color: theme.colors.textSecondary }]}>
                    {t('rightPanelCapabilityHub.emptyHomeDescription')}
                </Text>
            </View>

            <View style={styles.grid}>
                {PLACEHOLDER_BLOCK_ORDER.filter((key) => key !== 'images' || generatedImagesViewAvailable).map((key) => (
                    <CapabilityBlockCard
                        count={0}
                        disabled={true}
                        icon={renderPlaceholderBlockIcon(key, theme.colors.textSecondary)}
                        key={key}
                        preview={null}
                        title={t(`rightPanelCapabilityHub.blocks.${key}` as const)}
                    />
                ))}
            </View>
        </ScrollView>
    );
});

const styles = StyleSheet.create(() => ({
    summaryContent: {
        paddingBottom: 24,
        paddingHorizontal: 12,
        paddingTop: 10,
    },
    heading: {
        alignItems: 'center',
        flexDirection: 'row',
        justifyContent: 'space-between',
        marginBottom: 12,
        paddingHorizontal: 2,
    },
    headingTitle: {
        fontSize: 19,
        fontWeight: '700',
        letterSpacing: -0.4,
    },
    placeholderHeading: {
        alignItems: 'stretch',
        flexDirection: 'column',
    },
    placeholderCopy: {
        fontSize: 13,
        lineHeight: 18,
        marginTop: 6,
    },
    grid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        rowGap: 10,
    },
}));
