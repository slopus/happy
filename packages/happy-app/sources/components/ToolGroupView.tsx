import { getEffectiveToolName } from '@/utils/toolIdentity';
import { useOpenSessionFile } from '@/hooks/useOpenSessionFile';
import * as React from 'react';
import { View, Text, Pressable, ActivityIndicator, Platform } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Ionicons, Octicons } from '@expo/vector-icons';
import {
    AgentWorkGroupItem,
    ToolGroupItem,
    ToolDisplayItem,
    formatWorkDuration,
    generateGroupSummary,
    groupToolCallsForDisplay,
} from '@/hooks/useGroupedMessages';
import { MessageView } from './MessageView';
import { WorkGroupViewport, useWorkGroupViewportIdentity } from './WorkGroupViewport';
import { TranscriptGroupExpansionContext, TranscriptReadingMarker } from './transcriptReading';
import { Metadata } from '@/sync/storageTypes';
import { layout } from './layout';
import { useDesktopReadingWidth } from './DesktopReadingWidth';
import { useElapsedTime } from '@/hooks/useElapsedTime';
import { t } from '@/text';
import { Message, ToolCallMessage } from '@/sync/typesMessage';
import { getToolSummaryCategory, getToolSummaryDetail, ToolSummaryCategory } from '@/utils/toolDisplay';
import { isTodoChecklistTool } from '@/utils/todoChecklist';
import { useRouter } from 'expo-router';
import { formatMCPTitle } from './tools/views/MCPToolView';
import {
    ConversationActivityStrip,
    ConversationActivitySuppressedContext,
} from './ConversationActivityStrip';

interface ToolGroupViewProps {
    group: ToolGroupItem;
    metadata: Metadata | null;
    sessionId?: string;
    expanded: boolean;
    onToggle: () => void;
    nested?: boolean;
    hideSingleToolChildren?: boolean;
    renderMessageAttachments?: (message: Message) => React.ReactNode;
}

export const ToolGroupView = React.memo<ToolGroupViewProps>((props) => {
    const readingWidth = useDesktopReadingWidth();
    const { group, metadata, sessionId, expanded, onToggle, nested, hideSingleToolChildren, renderMessageAttachments } = props;
    const viewportIdentity = useWorkGroupViewportIdentity(sessionId);
    const router = useRouter();
    const openFile = useOpenSessionFile(sessionId);
    const summary = React.useMemo(() => generateGroupSummary(group.messages), [group.messages]);
    const summaryCategory = React.useMemo(() => getGroupSummaryCategory(group.messages), [group.messages]);
    const suppressChildren = hideSingleToolChildren && group.messages.length === 1 && group.messages[0]?.kind === 'tool-call';
    const singleToolMessage = suppressChildren && group.messages[0]?.kind === 'tool-call'
        ? group.messages[0]
        : null;
    const handleSingleToolPress = React.useCallback(() => {
        if (!singleToolMessage || !sessionId) {
            onToggle();
            return;
        }
        const filePath = isFileEditTool(singleToolMessage.tool.name) && !singleToolMessage.tool.inputBlob && !singleToolMessage.tool.outputBlob
            && typeof singleToolMessage.tool.input?.file_path === 'string'
            ? singleToolMessage.tool.input.file_path
            : null;
        if (filePath) {
            openFile(filePath);
            return;
        }
        router.push(`/session/${sessionId}/message/${singleToolMessage.id}`);
    }, [onToggle, router, sessionId, singleToolMessage, openFile]);
    const renderGroupMessage = React.useCallback((msg: Message) => (
        <TranscriptReadingMarker key={msg.id} messageId={msg.id} depth={2}>
        <ToolGroupMessageRow
            message={msg}
            metadata={metadata}
            sessionId={sessionId}
        />
        {renderMessageAttachments?.(msg)}
        </TranscriptReadingMarker>
    ), [metadata, sessionId, renderMessageAttachments]);

    const body = (
        <View style={nested ? styles.nestedInnerContainer : [styles.innerContainer, { maxWidth: readingWidth }]}>
            <CollapseHeader
                testID="conversation-tool-group-toggle"
                expanded={expanded}
                hasRunning={group.hasRunning}
                label={summary}
                onPress={singleToolMessage ? handleSingleToolPress : onToggle}
                category={summaryCategory}
                showChevron
            />
            <ConversationActivityStrip messages={group.messages} />
            {expanded && !suppressChildren && (
                <WorkGroupViewport style={styles.content} items={group.messages} getKey={message => viewportIdentity.keyFor(message.id)}
                    getReadingMessageIds={message => [message.id]}
                    stateKeys={viewportIdentity.stateKeys('tools', group.messages)} measurementScope={viewportIdentity.ownerKey}
                    renderItem={renderGroupMessage} accessibilityLabel={summary} testID="conversation-tool-group-content" />
            )}
        </View>
    );

    if (nested) {
        return (
            <View style={styles.nestedOuterContainer}>
                {body}
            </View>
        );
    }

    return (
        <View style={styles.outerContainer}>
            {body}
        </View>
    );
});

interface AgentWorkGroupViewProps {
    group: AgentWorkGroupItem;
    metadata: Metadata | null;
    sessionId?: string;
    expanded: boolean;
    onToggle: () => void;
    renderMessageAttachments?: (message: Message) => React.ReactNode;
}

export const AgentWorkGroupView = React.memo<AgentWorkGroupViewProps>((props) => {
    const readingWidth = useDesktopReadingWidth();
    const durableExpansion = React.useContext(TranscriptGroupExpansionContext);
    const { group, metadata, sessionId, expanded, onToggle, renderMessageAttachments } = props;
    const viewportIdentity = useWorkGroupViewportIdentity(sessionId);
    const summaryCategory = React.useMemo(() => getGroupSummaryCategory(group.messages), [group.messages]);
    const runningElapsedSeconds = useElapsedTime(group.completedAt === null ? group.startedAt : null);
    const durationMs = group.completedAt === null
        ? runningElapsedSeconds * 1000
        : group.completedAt - group.startedAt;
    const label = t('toolGroup.workedFor', { duration: formatWorkDuration(durationMs) });
    const nestedItemsNewestFirst = React.useMemo(
        () => groupToolCallsForDisplay(group.messages, true, {
            groupSingleToolCalls: true,
            showRunning: group.hasRunning,
        }),
        [group.hasRunning, group.messages],
    );
    const nestedItems = React.useMemo(
        () => [...nestedItemsNewestFirst].reverse(),
        [nestedItemsNewestFirst],
    );
    React.useEffect(() => {
        if (!durableExpansion?.observe) return;
        for (const item of nestedItems) {
            if (item.type === 'tool-group' && durableExpansion.isExpanded(item)) durableExpansion.observe(item);
        }
    }, [nestedItems, durableExpansion]);

    const [collapsedToolGroups, setCollapsedToolGroups] = React.useState<Set<string>>(() => {
        const initial = new Set<string>();
        for (const item of nestedItemsNewestFirst) {
            if (item.type === 'tool-group' && !item.hasPendingPermission) {
                initial.add(item.id);
            }
        }
        return initial;
    });
    const knownToolGroupsRef = React.useRef(new Set(
        nestedItemsNewestFirst.filter(item => item.type === 'tool-group').map(item => item.id),
    ));
    const manuallyCollapsedToolGroupsRef = React.useRef<Set<string>>(new Set());

    React.useEffect(() => {
        setCollapsedToolGroups((prev) => {
            let changed = false;
            const next = new Set(prev);
            for (const item of nestedItemsNewestFirst) {
                if (item.type !== 'tool-group') {
                    continue;
                }
                knownToolGroupsRef.current.add(item.id);
                if (item.hasPendingPermission && next.has(item.id) && !manuallyCollapsedToolGroupsRef.current.has(item.id)) {
                    next.delete(item.id);
                    changed = true;
                    continue;
                }
                if (!item.hasPendingPermission && !next.has(item.id)) {
                    next.add(item.id);
                    changed = true;
                }
            }
            return changed ? next : prev;
        });
    }, [nestedItemsNewestFirst]);

    const handleToggleNestedGroup = React.useCallback((groupId: string) => {
        setCollapsedToolGroups((prev) => {
            const next = new Set(prev);
            if (next.has(groupId)) {
                next.delete(groupId);
                manuallyCollapsedToolGroupsRef.current.delete(groupId);
            } else {
                next.add(groupId);
                manuallyCollapsedToolGroupsRef.current.add(groupId);
            }
            return next;
        });
    }, []);

    const renderNestedItem = React.useCallback((item: ToolDisplayItem) => {
        if (item.type === 'tool-group') {
            return (
                <TranscriptReadingMarker key={item.id} messageId={item.messages[0]?.id ?? item.id} depth={1}>
                <ToolGroupView
                    group={item}
                    metadata={metadata}
                    sessionId={sessionId}
                    expanded={durableExpansion ? durableExpansion.isExpanded(item)
                        : (item.hasPendingPermission && !manuallyCollapsedToolGroupsRef.current.has(item.id))
                            || (knownToolGroupsRef.current.has(item.id) && !collapsedToolGroups.has(item.id))}
                    onToggle={() => durableExpansion ? durableExpansion.toggle(item) : handleToggleNestedGroup(item.id)}
                    nested
                    hideSingleToolChildren
                    renderMessageAttachments={renderMessageAttachments}
                />
                </TranscriptReadingMarker>
            );
        }
        return (
            <TranscriptReadingMarker key={item.id} messageId={item.message.id} depth={1}>
            <MessageView
                message={item.message}
                metadata={metadata}
                sessionId={sessionId}
            />
            {renderMessageAttachments?.(item.message)}
            </TranscriptReadingMarker>
        );
    }, [collapsedToolGroups, handleToggleNestedGroup, metadata, sessionId, durableExpansion, renderMessageAttachments]);

    return (
        <View style={styles.outerContainer}>
            <View style={[styles.innerContainer, { maxWidth: readingWidth }]}>
                <CollapseHeader
                    testID="conversation-agent-work-toggle"
                    expanded={expanded}
                    hasRunning={group.hasRunning}
                    label={label}
                    onPress={onToggle}
                    category={summaryCategory}
                />
                <ConversationActivityStrip messages={group.messages} />
                {expanded && (
                    <ConversationActivitySuppressedContext.Provider value>
                        <WorkGroupViewport style={styles.content} items={nestedItems} getKey={item => JSON.stringify([item.type,
                            viewportIdentity.keyFor(item.type === 'message' ? item.message.id : item.messages[0]?.id ?? item.id)])}
                            getReadingMessageIds={item => item.type === 'message' ? [item.message.id] : item.messages.map(message => message.id)}
                            stateKeys={viewportIdentity.stateKeys('work', group.messages)} measurementScope={viewportIdentity.ownerKey}
                            renderItem={renderNestedItem} accessibilityLabel={label} testID="conversation-agent-work-content" />
                    </ConversationActivitySuppressedContext.Provider>
                )}
            </View>
        </View>
    );
});

function CollapseHeader(props: {
    testID?: string;
    expanded: boolean;
    hasRunning: boolean;
    label: string;
    onPress: () => void;
    category?: ToolSummaryCategory | null;
    showChevron?: boolean;
    disabled?: boolean;
}) {
    const { theme } = useUnistyles();
    const showChevron = props.showChevron ?? true;
    const content = (
        <>
            {props.category ? (
                <View testID="conversation-tool-summary-icon" style={styles.headerIcon}>
                    <ToolSummaryIcon category={props.category} color={theme.colors.textSecondary} />
                </View>
            ) : null}
            <Text style={styles.summaryText} numberOfLines={1}>
                {props.label}
            </Text>
            {props.hasRunning && (
                <ActivityIndicator
                    size="small"
                    color={theme.colors.textSecondary}
                    style={{ transform: [{ scaleX: 0.7 }, { scaleY: 0.7 }] }}
                />
            )}
            {showChevron ? (
                <Ionicons
                    testID="conversation-collapse-chevron"
                    name={props.expanded ? 'chevron-down' : 'chevron-forward'}
                    size={13}
                    color={theme.colors.textSecondary}
                />
            ) : null}
        </>
    );

    if (props.disabled) {
        return (
            <View
                testID={props.testID}
                accessibilityState={{ expanded: props.expanded }}
                style={styles.header}
            >
                {content}
            </View>
        );
    }

    return (
        <Pressable
            testID={props.testID}
            accessibilityRole="button"
            accessibilityState={{ expanded: props.expanded }}
            onPress={props.onPress}
            style={({ pressed }) => [
                styles.header,
                pressed && styles.headerPressed,
            ]}
        >
            {content}
        </Pressable>
    );
}

function ToolGroupMessageRow(props: {
    message: Message;
    metadata: Metadata | null;
    sessionId?: string;
}) {
    if (props.message.kind !== 'tool-call') {
        return (
            <MessageView
                message={props.message}
                metadata={props.metadata}
                sessionId={props.sessionId}
            />
        );
    }

    const shouldRenderFullTool = props.message.tool.permission?.status === 'pending'
        || props.message.tool.name === 'AskUserQuestion'
        || isTodoChecklistTool(props.message.tool);
    if (shouldRenderFullTool) {
        return (
            <MessageView
                message={props.message}
                metadata={props.metadata}
                sessionId={props.sessionId}
            />
        );
    }

    return (
        <ToolSummaryRow
            message={props.message}
            sessionId={props.sessionId}
        />
    );
}

function ToolSummaryRow(props: {
    message: ToolCallMessage;
    sessionId?: string;
}) {
    const { theme } = useUnistyles();
    const router = useRouter();
    const openFile = useOpenSessionFile(props.sessionId);
    const { tool } = props.message;
    const category = getToolSummaryCategory(getEffectiveToolName(tool));
    const detail = getToolSummaryDetail(tool);
    const title = getToolRowTitle(category, tool.name);
    const filePath = isFileEditTool(tool.name) && !tool.inputBlob && !tool.outputBlob && typeof tool.input?.file_path === 'string'
        ? tool.input.file_path
        : null;
    const isPressable = Boolean(props.sessionId);
    const handlePress = React.useCallback(() => {
        if (!props.sessionId) return;
        if (filePath) {
            openFile(filePath);
            return;
        }
        router.push(`/session/${props.sessionId}/message/${props.message.id}`);
    }, [filePath, props.message.id, props.sessionId, router, openFile]);

    const content = (
        <>
            <View style={styles.toolSummaryIcon}>
                <ToolSummaryIcon category={category} color={theme.colors.textSecondary} />
            </View>
            <Text style={styles.toolSummaryTitle} numberOfLines={1}>
                {title}
            </Text>
            {detail ? (
                <View style={styles.toolSummaryDetailPill}>
                    <Text style={styles.toolSummaryDetailText} numberOfLines={1}>
                        {detail}
                    </Text>
                </View>
            ) : null}
        </>
    );

    if (!isPressable) {
        return (
            <View style={styles.toolSummaryRow}>
                {content}
            </View>
        );
    }

    return (
        <Pressable
            onPress={handlePress}
            style={({ pressed }) => [
                styles.toolSummaryRow,
                pressed && styles.toolSummaryRowPressed,
            ]}
        >
            {content}
        </Pressable>
    );
}

function ToolSummaryIcon(props: {
    category: ToolSummaryCategory;
    color: string;
}) {
    switch (props.category) {
        case 'terminal':
            return <Octicons name="terminal" size={12} color={props.color} />;
        case 'edit':
            return <Octicons name="file-diff" size={12} color={props.color} />;
        case 'read':
            return <Octicons name="eye" size={12} color={props.color} />;
        case 'search':
            return <Octicons name="search" size={12} color={props.color} />;
        case 'web':
            return <Ionicons name="globe-outline" size={13} color={props.color} />;
        case 'task':
            return <Octicons name="rocket" size={12} color={props.color} />;
        case 'skill':
            return <Ionicons name="sparkles-outline" size={13} color={props.color} />;
        default:
            return <Ionicons name="construct-outline" size={13} color={props.color} />;
    }
}

function getGroupSummaryCategory(messages: Message[]): ToolSummaryCategory | null {
    const categories = new Set<ToolSummaryCategory>();
    for (const message of messages) {
        if (message.kind === 'tool-call') {
            categories.add(getToolSummaryCategory(getEffectiveToolName(message.tool)));
        }
    }
    if (categories.size === 1) {
        return categories.values().next().value ?? null;
    }
    return categories.size > 1 ? 'other' : null;
}

function getToolRowTitle(category: ToolSummaryCategory, toolName: string): string {
    if (toolName.startsWith('mcp__')) {
        return formatMCPTitle(toolName);
    }

    switch (category) {
        case 'terminal':
            return t('tools.names.terminal');
        case 'edit':
            return t('toolGroup.editedFile');
        case 'read':
            return t('tools.names.readFile');
        case 'search':
            return t('tools.names.search');
        case 'web':
            return t('tools.names.fetchUrl');
        case 'task':
            return t('tools.names.task');
        case 'skill':
            return t('toolGroup.skillLabel');
        default:
            return toolName;
    }
}

function isFileEditTool(toolName: string): boolean {
    return toolName === 'Edit' || toolName === 'MultiEdit' || toolName === 'Write';
}

const styles = StyleSheet.create((theme) => ({
    outerContainer: {
        flexDirection: 'row',
        justifyContent: 'center',
    },
    innerContainer: {
        flexGrow: 1,
        flexBasis: 0,
        minWidth: 0,
        maxWidth: layout.maxWidth,
        marginVertical: 6,
        overflow: 'hidden',
    },
    nestedOuterContainer: {
        overflow: 'hidden',
    },
    nestedInnerContainer: {
        minWidth: 0,
        overflow: 'hidden',
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        alignSelf: 'stretch',
        marginHorizontal: 16,
        minHeight: 24,
        paddingVertical: 2,
        borderRadius: 4,
    },
    headerPressed: {
        opacity: 0.6,
    },
    headerIcon: {
        width: 14,
        height: 18,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    summaryText: {
        flexShrink: 1,
        minWidth: 0,
        fontSize: 13,
        lineHeight: 20,
        color: theme.colors.textSecondary,
    },
    content: {
        marginTop: 2,
        gap: 2,
    },
    toolSummaryRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        minHeight: 24,
        marginHorizontal: 16,
        paddingVertical: 2,
        borderRadius: 4,
        overflow: 'hidden',
    },
    toolSummaryRowPressed: {
        opacity: 0.65,
    },
    toolSummaryIcon: {
        width: 14,
        height: 18,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    toolSummaryTitle: {
        flexShrink: 0,
        fontSize: 13,
        lineHeight: 18,
        color: theme.colors.textSecondary,
    },
    toolSummaryDetailPill: {
        flexShrink: 1,
        minWidth: 0,
        maxWidth: '100%',
        borderRadius: 3,
        paddingHorizontal: 4,
        paddingVertical: 1,
        backgroundColor: theme.colors.surfaceHighest,
    },
    toolSummaryDetailText: {
        fontSize: 12,
        lineHeight: 16,
        color: theme.colors.textSecondary,
        fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
    },
}));
