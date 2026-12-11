import * as React from 'react';
import { View, Text, Pressable, Platform } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Ionicons } from '@expo/vector-icons';
import { ToolViewProps } from './_all';
import type { TodoItem, TodoItemStatus } from '@/sync/storageTypes';
import { extractTodoChecklistItems, summarizeTodoChecklist } from '@/utils/todoChecklist';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';

export type Todo = TodoItem;

function getStepStatusLabel(status: TodoItemStatus): string {
    switch (status) {
        case 'completed':
            return t('tools.todoChecklist.statusCompleted');
        case 'in_progress':
            return t('tools.todoChecklist.statusInProgress');
        case 'skipped':
            return t('tools.todoChecklist.statusSkipped');
        case 'failed':
            return t('tools.todoChecklist.statusFailed');
        case 'pending':
        default:
            return t('tools.todoChecklist.statusPending');
    }
}

function getStepIconName(status: TodoItemStatus): React.ComponentProps<typeof Ionicons>['name'] {
    switch (status) {
        case 'completed':
            return 'checkmark-circle';
        case 'in_progress':
            return 'radio-button-on';
        case 'skipped':
            return 'remove-circle-outline';
        case 'failed':
            return 'alert-circle-outline';
        case 'pending':
        default:
            return 'ellipse-outline';
    }
}

export const TodoView = React.memo<ToolViewProps>(({ tool }) => {
    const { theme } = useUnistyles();
    const todosList = React.useMemo(() => extractTodoChecklistItems(tool), [tool]);
    const summary = React.useMemo(() => summarizeTodoChecklist(todosList), [todosList]);
    const [userExpanded, setUserExpanded] = React.useState<boolean | null>(null);
    const expanded = userExpanded ?? summary.hasIncomplete;
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);

    const handleToggle = React.useCallback(() => {
        setUserExpanded((prev) => !(prev ?? summary.hasIncomplete));
    }, [summary.hasIncomplete]);

    if (todosList.length === 0) {
        return null;
    }

    const headerLabel = summary.current
        ? t('tools.todoChecklist.progressWithCurrent', {
            done: summary.done,
            total: summary.total,
            current: summary.current.content,
        })
        : t('tools.todoChecklist.progress', {
            done: summary.done,
            total: summary.total,
        });

    const getStepIconColor = (status: TodoItemStatus): string => {
        switch (status) {
            case 'completed':
                return theme.colors.success;
            case 'in_progress':
                return theme.colors.textLink;
            case 'failed':
                return theme.colors.textDestructive;
            case 'skipped':
            case 'pending':
            default:
                return theme.colors.textSecondary;
        }
    };

    const isWeb = Platform.OS === 'web';

    return (
        <View style={styles.card} testID="todo-checklist-card">
            <Pressable
                testID="todo-checklist-toggle"
                accessibilityRole="button"
                accessibilityLabel={headerLabel}
                accessibilityState={{ expanded }}
                aria-expanded={expanded}
                onPress={handleToggle}
                onHoverIn={isWeb ? () => setHovered(true) : undefined}
                onHoverOut={isWeb ? () => setHovered(false) : undefined}
                onFocus={isWeb ? () => setFocused(true) : undefined}
                onBlur={isWeb ? () => setFocused(false) : undefined}
                style={({ pressed }) => [
                    styles.header,
                    (hovered || pressed) && styles.headerInteractive,
                    focused && styles.headerFocused,
                ]}
            >
                <View style={styles.headerIcon} aria-hidden={isWeb ? true : undefined}>
                    <Ionicons
                        name="list-outline"
                        size={15}
                        color={theme.colors.textSecondary}
                    />
                </View>
                <Text style={styles.headerLabel} numberOfLines={1}>
                    {headerLabel}
                </Text>
                <Ionicons
                    testID="todo-checklist-chevron"
                    name={expanded ? 'chevron-down' : 'chevron-forward'}
                    size={14}
                    color={theme.colors.textSecondary}
                    aria-hidden={isWeb ? true : undefined}
                />
            </Pressable>

            {expanded && (
                <View
                    style={styles.list}
                    testID="todo-checklist-items"
                    role={isWeb ? 'list' : undefined}
                >
                    {todosList.map((todo, index) => {
                        const statusLabel = getStepStatusLabel(todo.status);
                        const iconName = getStepIconName(todo.status);
                        const iconColor = getStepIconColor(todo.status);

                        let textStyle: object | object[] = [styles.stepText, styles.pendingText];
                        let statusTextStyle: object | object[] = styles.stepStatusLabel;
                        if (todo.status === 'completed') {
                            textStyle = [styles.stepText, styles.completedText];
                        } else if (todo.status === 'skipped') {
                            textStyle = [styles.stepText, styles.skippedText];
                        } else if (todo.status === 'in_progress') {
                            textStyle = [styles.stepText, styles.inProgressText];
                            statusTextStyle = [styles.stepStatusLabel, styles.statusEmphasizedLabel];
                        } else if (todo.status === 'failed') {
                            textStyle = [styles.stepText, styles.failedText];
                            statusTextStyle = [styles.stepStatusLabel, styles.statusEmphasizedLabel];
                        }

                        return (
                            <View
                                key={todo.id || `todo-${index}`}
                                style={styles.stepRow}
                                testID={`todo-checklist-step-${index}`}
                                role={isWeb ? 'listitem' : undefined}
                                accessible={!isWeb ? true : undefined}
                                accessibilityLabel={!isWeb ? `${statusLabel}: ${todo.content}` : undefined}
                            >
                                <View
                                    style={styles.stepIcon}
                                    aria-hidden={isWeb ? true : undefined}
                                    importantForAccessibility={!isWeb ? 'no-hide-descendants' : undefined}
                                    accessibilityElementsHidden={!isWeb ? true : undefined}
                                >
                                    <Ionicons
                                        name={iconName}
                                        size={14}
                                        color={iconColor}
                                        aria-hidden={isWeb ? true : undefined}
                                    />
                                </View>
                                <Text
                                    style={textStyle}
                                    importantForAccessibility={!isWeb ? 'no' : undefined}
                                    accessibilityElementsHidden={!isWeb ? true : undefined}
                                >
                                    {todo.content}
                                </Text>
                                <Text
                                    style={statusTextStyle}
                                    testID={`todo-checklist-step-status-${index}`}
                                    numberOfLines={1}
                                    importantForAccessibility={!isWeb ? 'no' : undefined}
                                    accessibilityElementsHidden={!isWeb ? true : undefined}
                                >
                                    {statusLabel}
                                </Text>
                            </View>
                        );
                    })}
                </View>
            )}
        </View>
    );
});

const styles = StyleSheet.create((theme) => ({
    card: {
        backgroundColor: theme.colors.surface,
        borderColor: theme.colors.divider,
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: theme.borderRadius.md,
        marginVertical: theme.margins.xs,
        overflow: 'hidden',
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.margins.sm,
        paddingHorizontal: theme.margins.md - 1,
        paddingVertical: 8,
        minHeight: 36,
        borderWidth: 1,
        borderColor: 'transparent',
        borderRadius: theme.borderRadius.md,
    },
    headerInteractive: {
        backgroundColor: theme.colors.surfacePressed,
    },
    headerFocused: {
        borderColor: theme.colors.textLink,
    },
    headerIcon: {
        width: 16,
        height: 18,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    headerLabel: {
        flex: 1,
        minWidth: 0,
        fontSize: 13,
        lineHeight: 18,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    list: {
        paddingHorizontal: theme.margins.md,
        paddingTop: 2,
        paddingBottom: 10,
        gap: 6,
    },
    stepRow: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: theme.margins.sm,
    },
    stepIcon: {
        width: 16,
        height: 19,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    stepText: {
        flex: 1,
        minWidth: 0,
        fontSize: 13,
        lineHeight: 19,
        ...Typography.default(),
    },
    inProgressText: {
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    pendingText: {
        color: theme.colors.text,
    },
    completedText: {
        color: theme.colors.text,
        textDecorationLine: 'line-through',
    },
    skippedText: {
        color: theme.colors.text,
        fontStyle: 'italic',
    },
    failedText: {
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    stepStatusLabel: {
        flexShrink: 0,
        fontSize: 12,
        lineHeight: 19,
        color: theme.colors.text,
        ...Typography.default(),
    },
    statusEmphasizedLabel: {
        ...Typography.default('semiBold'),
    },
}));
