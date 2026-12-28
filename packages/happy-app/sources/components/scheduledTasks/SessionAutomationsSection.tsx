import * as React from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { useRouter } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { v4 as uuid } from 'uuid';
import { Switch } from '@/components/Switch';
import { Typography } from '@/constants/Typography';
import { Modal } from '@/modal';
import type { ConfigureWebhookResult, DecryptedScheduledTask } from '@/sync/scheduledTasks';
import type { Session } from '@/sync/storageTypes';
import { canScheduleAntigravitySession } from '@/utils/sessionResumeAvailability';
import { useMachine } from '@/sync/storage';
import { sync } from '@/sync/sync';
import { t } from '@/text';
import { isCompatibleScheduledSessionFlavor } from './draft';
import {
    buildScheduledWebhookCurl,
    formatTaskScheduleLine,
    getTaskDotTone,
    getTaskStatusBadge,
    useNowMinute,
    type ScheduledTaskStatusTone,
} from './scheduleFormat';
import { TaskEditor } from './TaskEditor';

function resolveDotColor(theme: ReturnType<typeof useUnistyles>['theme'], tone: ScheduledTaskStatusTone): string {
    if (tone === 'success') return theme.colors.success ?? theme.colors.status?.connected ?? theme.colors.textLink;
    if (tone === 'running') return theme.colors.textLink;
    if (tone === 'error') return theme.colors.textDestructive;
    if (tone === 'warning') return theme.colors.warning ?? theme.colors.textSecondary;
    return theme.colors.textSecondary;
}

export const SessionAutomationsSection = React.memo(function SessionAutomationsSection({
    session,
    onNavigateAway,
    onBeforeNavigateAway,
}: {
    session: Session;
    onNavigateAway?: () => void;
    onBeforeNavigateAway?: () => Promise<boolean>;
}) {
    const { theme } = useUnistyles();
    const router = useRouter();
    const snapshot = React.useSyncExternalStore(
        sync.scheduledTasks.subscribe,
        sync.scheduledTasks.getSnapshot,
    );
    const [busyTaskId, setBusyTaskId] = React.useState<string | null>(null);
    const busyRef = React.useRef(false);
    const requestIdsRef = React.useRef(new Map<string, string>());
    const [editorState, setEditorState] = React.useState<{ mode: 'create' } | { mode: 'edit'; task: DecryptedScheduledTask } | null>(null);

    React.useEffect(() => {
        if (typeof sync.scheduledTasks.retainVisible === 'function') {
            return sync.scheduledTasks.retainVisible();
        }
        sync.scheduledTasks.setVisible(true);
        return () => sync.scheduledTasks.setVisible(false);
    }, []);

    // Match strictly by current active binding so rebinding a task away immediately removes it here.
    const boundTasks = React.useMemo(
        () => snapshot.tasks.filter(task => task.conversationSessionId === session.id),
        [snapshot.tasks, session.id],
    );

    const nowMs = useNowMinute(boundTasks.length > 0);

    const handleToggle = React.useCallback(async (task: DecryptedScheduledTask, nextEnabled: boolean) => {
        if (busyRef.current) return;
        busyRef.current = true;
        setBusyTaskId(task.id);
        try {
            await sync.scheduledTasks.toggle(task, nextEnabled);
        } catch {
            Modal.alert(t('common.error'), t('scheduledTasks.operationError'));
        } finally {
            busyRef.current = false;
            setBusyTaskId(null);
        }
    }, []);

    const machine = useMachine(session.metadata?.machineId ?? '');
    const canBindCurrentSession = React.useMemo(() => {
        const meta = session.metadata;
        if (!meta) return true;
        if (meta.lifecycleState === 'archived' || meta.lifecycleState === 'archiveRequested') return false;
        if (meta.application) return false;
        if (meta.flavor?.trim().toLowerCase() === 'antigravity' && !canScheduleAntigravitySession(session, machine)) return false;
        return isCompatibleScheduledSessionFlavor(meta.flavor);
    }, [session, machine]);

    const handleRunNow = React.useCallback(async (task: DecryptedScheduledTask) => {
        if (busyRef.current || task.activeRunId || task.rule.type === 'webhook') return;
        busyRef.current = true;
        setBusyTaskId(task.id);
        // Reuse the controller-scoped idempotent requestId across remounts & surfaces until acknowledged.
        let requestId = typeof sync.scheduledTasks.getOrCreateRunRequestId === 'function'
            ? sync.scheduledTasks.getOrCreateRunRequestId(task.id, uuid)
            : requestIdsRef.current.get(task.id);
        if (!requestId) {
            requestId = uuid();
            requestIdsRef.current.set(task.id, requestId);
        }
        try {
            await sync.scheduledTasks.runNow(task.id, requestId, session.id);
            if (requestIdsRef.current.get(task.id) === requestId) requestIdsRef.current.delete(task.id);
            sync.scheduledTasks.clearRunRequestId?.(task.id, requestId);
        } catch {
            Modal.alert(t('common.error'), t('scheduledTasks.operationError'));
        } finally {
            busyRef.current = false;
            setBusyTaskId(null);
        }
    }, [session.id]);

    const openScheduledTasksSettings = React.useCallback(() => {
        void (async () => {
            if (onBeforeNavigateAway) {
                const allowed = await onBeforeNavigateAway();
                if (!allowed) return;
            }
            onNavigateAway?.();
            router.push('/scheduled-tasks' as any);
        })();
    }, [onBeforeNavigateAway, onNavigateAway, router]);

    const handleSaved = React.useCallback((taskId: string, webhookResult?: ConfigureWebhookResult) => {
        // When a webhook task is created with a one-time token from the right panel, hand off
        // the bearer credential explicitly with one-tap copy so it is never silently discarded.
        if (webhookResult?.token) {
            const url = typeof sync.scheduledTasks.webhookUrl === 'function'
                ? sync.scheduledTasks.webhookUrl(taskId, webhookResult.hookPath)
                : `/v1/hooks/${taskId}`;
            const curl = buildScheduledWebhookCurl(url, webhookResult.token, webhookResult.signature);
            Modal.alert(
                t('scheduledTasks.webhookTitle'),
                `${url}\nAuthorization: Bearer ${webhookResult.token}`,
                [
                    {
                        text: t('scheduledTasks.webhookCopyCurl'),
                        onPress: () => { void Clipboard.setStringAsync(curl); },
                    },
                    { text: t('common.ok') },
                ],
            );
        }
    }, []);

    return (
        <View style={styles.card} testID="session-automations-section">
            <View style={styles.header}>
                <Text style={styles.headerTitle} numberOfLines={1}>{t('scheduledTasks.automations')}</Text>
                <View style={styles.headerActions}>
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('scheduledTasks.automationsAdd')}
                        hitSlop={8}
                        onPress={() => setEditorState({ mode: 'create' })}
                        testID="session-automations-add"
                        style={({ pressed }) => [styles.headerIconButton, pressed && styles.pressed]}
                    >
                        <Ionicons name="add-outline" size={18} color={theme.colors.textSecondary} />
                    </Pressable>
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('scheduledTasks.automationsManage')}
                        hitSlop={8}
                        onPress={openScheduledTasksSettings}
                        testID="session-automations-manage"
                        style={({ pressed }) => [styles.headerIconButton, pressed && styles.pressed]}
                    >
                        <Ionicons name="options-outline" size={17} color={theme.colors.textSecondary} />
                    </Pressable>
                </View>
            </View>

            {snapshot.loading && snapshot.revision === 0 && boundTasks.length === 0 ? (
                <View style={styles.stateRow} testID="session-automations-loading">
                    <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                </View>
            ) : snapshot.error && boundTasks.length === 0 ? (
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('scheduledTasks.refresh')}
                    onPress={() => void sync.scheduledTasks.refresh?.(true)}
                    testID="session-automations-error"
                    style={({ pressed }) => [styles.emptyRow, pressed && styles.pressed]}
                >
                    <Ionicons name="alert-circle-outline" size={15} color={theme.colors.textDestructive} />
                    <Text style={styles.errorText} numberOfLines={2}>
                        {snapshot.error === 'server-unavailable' ? t('scheduledTasks.serverUnavailable') : t('scheduledTasks.operationError')}
                    </Text>
                </Pressable>
            ) : boundTasks.length === 0 ? (
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('scheduledTasks.automationsAdd')}
                    onPress={() => setEditorState({ mode: 'create' })}
                    testID="session-automations-empty-add"
                    style={({ pressed }) => [styles.emptyRow, pressed && styles.pressed]}
                >
                    <Ionicons name="calendar-outline" size={15} color={theme.colors.textSecondary} />
                    <Text style={styles.emptyText} numberOfLines={1}>{t('scheduledTasks.automationsEmpty')}</Text>
                </Pressable>
            ) : (
                <View style={styles.list}>
                    {boundTasks.map(task => {
                        const dotTone = getTaskDotTone(task);
                        const dotColor = resolveDotColor(theme, dotTone);
                        const statusBadge = getTaskStatusBadge(task);
                        const rowBusy = busyTaskId === task.id;
                        const fixed = task.executionKind === 'local-handler';
                        const isWebhookOnly = task.rule.type === 'webhook';
                        const subtitle = formatTaskScheduleLine(task, nowMs, t, true);
                        const statusSuffix = statusBadge && (statusBadge.tone === 'error' || statusBadge.tone === 'warning' || statusBadge.tone === 'running')
                            ? ` · ${t(statusBadge.labelKey)}`
                            : '';
                        return (
                            <View key={task.id} style={styles.row} testID={`session-automation-row-${task.id}`}>
                                <View
                                    style={styles.iconWrap}
                                    accessible
                                    accessibilityLabel={statusBadge ? t(statusBadge.labelKey) : t(task.enabled ? 'scheduledTasks.enabled' : 'scheduledTasks.paused')}
                                >
                                    <Ionicons
                                        name={isWebhookOnly ? 'link-outline' : 'calendar-outline'}
                                        size={18}
                                        color={theme.colors.textSecondary}
                                    />
                                    <View style={[styles.statusDot, { backgroundColor: dotColor, borderColor: theme.colors.surface }]} />
                                </View>
                                <View style={styles.copy}>
                                    <Text style={styles.taskTitle} numberOfLines={1}>
                                        {task.config?.title ?? t('scheduledTasks.title')}
                                    </Text>
                                    <Text
                                        style={[styles.taskSubtitle, statusBadge?.tone === 'error' && styles.errorSubtitle]}
                                        numberOfLines={1}
                                    >
                                        {`${subtitle}${statusSuffix}`}
                                    </Text>
                                </View>
                                <View style={styles.rowControls}>
                                    {!fixed && (
                                        <Pressable
                                            accessibilityRole="button"
                                            accessibilityLabel={t('scheduledTasks.edit')}
                                            hitSlop={8}
                                            disabled={rowBusy || !task.config}
                                            onPress={() => setEditorState({ mode: 'edit', task })}
                                            testID={`session-automation-edit-${task.id}`}
                                            style={({ pressed }) => [styles.actionButton, pressed && styles.pressed, (rowBusy || !task.config) && styles.disabled]}
                                        >
                                            <Ionicons name="create-outline" size={16} color={theme.colors.textSecondary} />
                                        </Pressable>
                                    )}
                                    {!isWebhookOnly && (
                                        <Pressable
                                            accessibilityRole="button"
                                            accessibilityLabel={t('scheduledTasks.runNow')}
                                            hitSlop={8}
                                            disabled={rowBusy || Boolean(task.activeRunId) || !task.config}
                                            onPress={() => void handleRunNow(task)}
                                            testID={`session-automation-run-${task.id}`}
                                            style={({ pressed }) => [
                                                styles.actionButton,
                                                pressed && styles.pressed,
                                                (rowBusy || Boolean(task.activeRunId) || !task.config) && styles.disabled,
                                            ]}
                                        >
                                            <Ionicons name="play-outline" size={16} color={theme.colors.textSecondary} />
                                        </Pressable>
                                    )}
                                    <View
                                        style={styles.switchWrap}
                                        accessibilityLabel={`${task.config?.title ?? t('scheduledTasks.title')} · ${t(task.enabled ? 'scheduledTasks.pause' : 'scheduledTasks.resume')}`}
                                        testID={`session-automation-toggle-${task.id}`}
                                    >
                                        <Switch
                                            accessibilityLabel={`${task.config?.title ?? t('scheduledTasks.title')} · ${t(task.enabled ? 'scheduledTasks.pause' : 'scheduledTasks.resume')}`}
                                            disabled={rowBusy}
                                            value={task.enabled}
                                            onValueChange={next => void handleToggle(task, next)}
                                        />
                                    </View>
                                </View>
                            </View>
                        );
                    })}
                </View>
            )}

            {editorState && (
                <TaskEditor
                    task={editorState.mode === 'edit' ? editorState.task : undefined}
                    initialSession={editorState.mode === 'create' && canBindCurrentSession ? session : undefined}
                    onSaved={handleSaved}
                    onClose={() => setEditorState(null)}
                />
            )}
        </View>
    );
});

const styles = StyleSheet.create(theme => ({
    card: {
        borderRadius: 16,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
        paddingHorizontal: 12,
        paddingVertical: 10,
        marginBottom: 12,
        gap: 8,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    headerTitle: {
        color: theme.colors.textSecondary,
        fontSize: 13,
        ...Typography.default('semiBold'),
    },
    headerActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    headerIconButton: {
        width: 34,
        height: 34,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
    stateRow: {
        paddingVertical: 10,
        alignItems: 'center',
    },
    emptyRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingVertical: 6,
        paddingHorizontal: 6,
        borderRadius: 8,
    },
    emptyText: {
        flex: 1,
        minWidth: 0,
        color: theme.colors.textSecondary,
        fontSize: 12,
    },
    errorText: {
        flex: 1,
        minWidth: 0,
        color: theme.colors.textDestructive,
        fontSize: 12,
    },
    list: {
        gap: 8,
    },
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingVertical: 2,
    },
    iconWrap: {
        width: 24,
        height: 24,
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
        flexShrink: 0,
    },
    statusDot: {
        position: 'absolute',
        top: 1,
        right: 1,
        width: 8,
        height: 8,
        borderRadius: 4,
        borderWidth: 1.5,
    },
    copy: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
    taskTitle: {
        color: theme.colors.text,
        fontSize: 13.5,
        lineHeight: 18,
        ...Typography.default('semiBold'),
    },
    taskSubtitle: {
        color: theme.colors.textSecondary,
        fontSize: 11.5,
        lineHeight: 16,
    },
    errorSubtitle: {
        color: theme.colors.textDestructive,
    },
    rowControls: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
        flexShrink: 0,
    },
    actionButton: {
        width: 34,
        height: 34,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
    switchWrap: {
        marginLeft: 2,
    },
    pressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    disabled: {
        opacity: 0.45,
    },
}));
