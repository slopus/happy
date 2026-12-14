import * as React from 'react';
import { ActivityIndicator, Platform, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Message } from '@/sync/typesMessage';
import { t } from '@/text';
import {
    collectConversationActivities,
    ConversationActivityStatus,
    SkillConversationActivity,
} from '@/utils/conversationActivity';
import { subagentSplitKey, useSubagentInspector } from './subagent/SubagentInspectorContext';
import { SkillBrowserProgress } from './SkillBrowserProgress';
import { SubagentActivityGroup } from './subagent/SubagentActivityGroup';

export const ConversationActivitySuppressedContext = React.createContext(false);

// Inner history anchors: a work group can grow by thousands of pixels while
// retaining its outer render key. Keep the visible activity, not the group top.
function activityAnchor(kind: string, id: string) {
    return Platform.OS === 'web' ? { dataSet: { transcriptActivity: JSON.stringify([kind, id]) } } : {};
}

export const ConversationActivityStrip = React.memo(function ConversationActivityStrip(props: {
    messages: Message[];
    nested?: boolean;
    rootSubagentId?: string;
}) {
    const suppressed = React.useContext(ConversationActivitySuppressedContext);
    const inspector = useSubagentInspector();
    const activities = React.useMemo(
        () => collectConversationActivities(props.messages, { rootSubagentId: props.rootSubagentId }),
        [props.messages, props.rootSubagentId],
    );
    // One stable group per strip keeps the user's expansion state as agents
    // arrive. Skills retain their order around the first subagent entry.
    const orderedActivities = React.useMemo(
        () => [...activities.skills, ...activities.subagents.slice(0, 1)].sort((a, b) => a.order - b.order),
        [activities.skills, activities.subagents],
    );

    const openSubagentIds = React.useMemo(() => {
        if (!inspector?.openSplitKeys?.size || activities.subagents.length === 0) return undefined;
        const set = new Set<string>();
        for (const item of activities.subagents) {
            if (inspector.openSplitKeys.has(subagentSplitKey('native', item.id))) {
                set.add(item.id);
            }
        }
        return set.size > 0 ? set : undefined;
    }, [activities.subagents, inspector?.openSplitKeys]);
    const focusedSubagentId = React.useMemo(() => {
        if (!inspector?.focusedSplitKey || activities.subagents.length === 0) return null;
        const match = activities.subagents.find(item => subagentSplitKey('native', item.id) === inspector.focusedSplitKey);
        return match?.id ?? null;
    }, [activities.subagents, inspector?.focusedSplitKey]);
    const handleTileSubagents = React.useMemo(() => (
        inspector?.openAll
            ? () => inspector.openAll!(activities.subagents.map(item => ({
                kind: 'native' as const,
                id: item.id,
                title: item.title,
                status: item.status,
                provider: item.provider,
            })))
            : undefined
    ), [activities.subagents, inspector]);

    if (suppressed || (activities.skills.length === 0 && activities.subagents.length === 0)) {
        return null;
    }

    return (
        <View style={[styles.container, props.nested && styles.nestedContainer]} testID="conversation-activities-content">
            {orderedActivities.map((activity) => activity.kind === 'skill' ? (
                    <SkillActivityRow
                        key={`skill-${activity.id}`}
                        activity={activity}
                    />
                ) : (
                    <SubagentActivityGroup
                        key="subagent-group"
                        activities={activities.subagents}
                        selectedId={inspector?.selection?.id}
                        openIds={openSubagentIds}
                        focusedId={focusedSubagentId}
                        onTileAll={handleTileSubagents}
                        onOpen={inspector ? (item) => inspector.open({ kind: 'native', id: item.id, title: item.title, status: item.status, provider: item.provider }) : undefined}
                        nested={props.nested}
                    />
                ))}
        </View>
    );
});

function SkillActivityRow(props: { activity: SkillConversationActivity }) {
    const { theme } = useUnistyles();
    const [expanded, setExpanded] = React.useState(false);
    const { activity } = props;
    const isDocumentRead = activity.source === 'document-read';
    const isCommandRead = activity.source === 'command-read';
    const isFailed = activity.status === 'failed' && !isCommandRead;
    const summary = activity.failure?.summary ?? (isFailed ? t('toolGroup.skillFailureNoDetails') : null);
    const detail = activity.failure?.detail;
    const hasAdditionalDetail = Boolean(detail && detail !== summary);
    const canExpand = isFailed && hasAdditionalDetail;
    const rowStyle = [
        styles.row,
        { paddingLeft: 8 + activity.depth * 16 },
        isFailed && styles.failedRow,
    ];
    const content = (
        <>
            <View style={styles.rowHeader}>
                <Ionicons name="sparkles-outline" size={14} color={theme.colors.textSecondary} />
                <Text style={styles.kind}>{t(isDocumentRead ? 'toolGroup.skillDocumentLabel' : activity.isBatch ? 'toolGroup.skillBatchLabel' : 'toolGroup.skillLabel')}</Text>
                <Text style={styles.title} numberOfLines={1}>{activity.name}</Text>
                <View style={styles.statusPill}>
                    <ActivityStatusIcon status={activity.status} />
                    <Text style={styles.statusText}>{isCommandRead ? t(`toolGroup.skillCommandStatus.${activity.status}`)
                        : isDocumentRead ? t(`toolGroup.skillDocumentStatus.${activity.status}`) : getStatusLabel(activity.status)}</Text>
                </View>
                {canExpand && (
                    <Ionicons
                        name={expanded ? 'chevron-up' : 'chevron-down'}
                        size={14}
                        color={theme.colors.textSecondary}
                    />
                )}
            </View>
            {isFailed && summary && (
                <Text style={styles.failureSummary} numberOfLines={expanded ? undefined : 2}>
                    {summary}
                </Text>
            )}
            {expanded && hasAdditionalDetail && (
                <Text style={styles.failureDetail}>{detail}</Text>
            )}
        </>
    );

    if (!canExpand) {
        return (
            <View {...activityAnchor('skill', activity.id)} style={rowStyle} testID={`activity-skill-${activity.name}`}>
                <View style={styles.skillLine}>
                    <View style={styles.skillCopy}>{content}</View>
                    <SkillBrowserProgress invocationMessageIds={activity.invocationMessageIds} />
                </View>
            </View>
        );
    }

    return (
        <View {...activityAnchor('skill', activity.id)} style={styles.skillLine}>
        <Pressable
            accessibilityLabel={t(
                expanded ? 'toolGroup.closeSkillDetails' : 'toolGroup.openSkillDetails',
                { title: activity.name },
            )}
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            aria-expanded={expanded}
            onPress={() => setExpanded((value) => !value)}
            style={({ pressed }) => [rowStyle, styles.skillCopy, pressed && styles.rowPressed]}
            testID={`activity-skill-${activity.name}`}
        >
            {content}
        </Pressable>
        <SkillBrowserProgress invocationMessageIds={activity.invocationMessageIds} />
        </View>
    );
}

function ActivityStatusIcon(props: { status: ConversationActivityStatus }) {
    const { theme } = useUnistyles();
    if (props.status === 'running') {
        return <ActivityIndicator size="small" color={theme.colors.warning} style={styles.spinner} />;
    }
    if (props.status === 'failed') {
        return <Ionicons name="close-circle" size={14} color={theme.colors.textDestructive} />;
    }
    if (props.status === 'cancelled') {
        return <Ionicons name="remove-circle-outline" size={14} color={theme.colors.textSecondary} />;
    }
    return <Ionicons name="checkmark-circle" size={14} color={theme.colors.success} />;
}

function getStatusLabel(status: ConversationActivityStatus): string {
    switch (status) {
        case 'running':
            return t('toolGroup.subagentStatus.running');
        case 'completed':
            return t('toolGroup.subagentStatus.completed');
        case 'failed':
            return t('toolGroup.subagentStatus.failed');
        case 'cancelled':
            return t('toolGroup.subagentStatus.cancelled');
    }
}

const styles = StyleSheet.create((theme) => ({
    skillLine: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
    skillCopy: { flex: 1, minWidth: 100 },
    container: {
        marginHorizontal: 16,
        marginTop: 4,
        gap: 4,
    },
    nestedContainer: {
        marginHorizontal: 4,
        marginBottom: 4,
    },
    row: {
        minWidth: 0,
        minHeight: 24,
        gap: 6,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 7,
        backgroundColor: theme.colors.surfaceHigh,
    },
    rowHeader: {
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    rowPressed: {
        opacity: 0.72,
    },
    failedRow: {
        backgroundColor: theme.colors.box.error.background,
        borderWidth: 1,
        borderColor: theme.colors.box.error.border,
    },
    kind: {
        flexShrink: 0,
        color: theme.colors.textSecondary,
        fontSize: 12,
        fontWeight: '600',
    },
    title: {
        flex: 1,
        minWidth: 0,
        color: theme.colors.text,
        fontSize: 12,
        fontFamily: 'monospace',
    },
    statusPill: {
        flexShrink: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 5,
        paddingVertical: 1,
        borderRadius: 999,
        backgroundColor: theme.colors.surfaceHighest,
    },
    statusText: {
        color: theme.colors.textSecondary,
        fontSize: 11,
    },
    failureSummary: {
        marginLeft: 20,
        marginTop: 3,
        color: theme.colors.box.error.text,
        fontSize: 12,
        lineHeight: 17,
    },
    failureDetail: {
        marginLeft: 20,
        marginTop: 4,
        color: theme.colors.textSecondary,
        fontFamily: 'monospace',
        fontSize: 11,
        lineHeight: 16,
    },
    spinner: {
        transform: [{ scaleX: 0.65 }, { scaleY: 0.65 }],
    },
}));
