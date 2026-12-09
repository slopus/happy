import * as React from 'react';
import { Text, View } from 'react-native';
import { Octicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';
import { CodingAgentIcon } from './codingAgents/CodingAgentIcon';
import { useDesktopReadingWidth } from './DesktopReadingWidth';
import type { ContextHandoffEndpoint } from './continuationTranscript';

export function ContextHandoffDivider({ endpoints, description }: {
    endpoints?: { from: ContextHandoffEndpoint; to: ContextHandoffEndpoint };
    description?: string;
}) {
    const { theme } = useUnistyles();
    const readingWidth = useDesktopReadingWidth();
    const title = t(endpoints ? 'session.contextHandoff' : 'session.continueBoundary');
    const label = endpoints ? `${title} · ${endpoints.from.label} → ${endpoints.to.label}` : title;
    return <View testID="session-continuation-boundary" style={[styles.container, { maxWidth: readingWidth }]}
        accessible accessibilityLabel={[label, description].filter(Boolean).join('. ')}>
        <View style={styles.row}>
            <View style={styles.line} />
            <View style={styles.content}>
                <View style={styles.titleGroup}>
                    <Octicons name="arrow-switch" size={14} color={theme.colors.textSecondary} />
                    <Text style={styles.title}>{title}</Text>
                </View>
                {endpoints ? <View style={styles.models}>
                    <Endpoint endpoint={endpoints.from} />
                    <Octicons name="arrow-right" size={14} color={theme.colors.textSecondary} style={styles.arrow} />
                    <Endpoint endpoint={endpoints.to} />
                </View> : null}
            </View>
            <View style={styles.line} />
        </View>
        {description ? <Text style={styles.description}>{description}</Text> : null}
    </View>;
}

function Endpoint({ endpoint }: { endpoint: ContextHandoffEndpoint }) {
    return <View style={styles.endpoint}>
        {endpoint.agent ? <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.icon}>
            <CodingAgentIcon agent={endpoint.agent} size={18} />
        </View> : null}
        <Text style={styles.model} numberOfLines={1} ellipsizeMode="tail">{endpoint.label}</Text>
    </View>;
}

const styles = StyleSheet.create(theme => ({
    container: { width: '100%', alignSelf: 'center', marginVertical: 16, paddingHorizontal: 20, paddingVertical: 8 },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 16 },
    line: { flex: 1, minWidth: 12, maxWidth: 96, height: 1, backgroundColor: theme.colors.divider },
    content: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 10, flexShrink: 1, minWidth: 0, maxWidth: '90%' },
    titleGroup: { flexDirection: 'row', alignItems: 'center', gap: 7, flexShrink: 1, maxWidth: '100%' },
    title: { ...Typography.default(), fontSize: 13, lineHeight: 20, color: theme.colors.textSecondary, flexShrink: 1 },
    models: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, flexShrink: 1, minWidth: 0, maxWidth: '100%' },
    endpoint: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1, minWidth: 0 },
    icon: { width: 18, height: 18, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
    model: { ...Typography.default(), fontSize: 13, lineHeight: 20, color: theme.colors.text, flexShrink: 1 },
    arrow: { flexShrink: 0 },
    description: { ...Typography.default(), fontSize: 12, lineHeight: 18, color: theme.colors.textSecondary, textAlign: 'center', marginTop: 8 },
}));
