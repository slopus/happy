import * as React from 'react';
import { View, Text, TextInput, Pressable, ActivityIndicator, useWindowDimensions, BackHandler, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { v4 as uuid } from 'uuid';
import { Item } from '@/components/Item';
import { ItemList } from '@/components/ItemList';
import { ItemGroup } from '@/components/ItemGroup';
import { Switch } from '@/components/Switch';
import { Typography } from '@/constants/Typography';
import { Modal } from '@/modal';
import { t } from '@/text';
import { sync } from '@/sync/sync';
import { useAllMachines, useAllSessions } from '@/sync/storage';
import { isMachineOnline } from '@/utils/machineUtils';
import { getSessionName } from '@/utils/sessionUtils';
import { useWebPopoverDismiss } from '@/hooks/useWebPopoverDismiss';
import {
    isScheduledRunTerminal,
    type ScheduleRule,
    type ScheduledTaskWebhookStatus,
} from '@slopus/happy-wire';
import type {
    ConfigureWebhookResult,
    DecryptedScheduledTask,
} from '@/sync/scheduledTasks';
import {
    buildScheduledWebhookCurl,
    formatScheduledWebhookUrl,
    formatTaskScheduleLine,
    getTaskStatusBadge,
    useNowMinute,
} from './scheduleFormat';
import { ScheduleChoice } from './ScheduleChoice';
import {
    ScheduledTaskDetail,
    WorkspaceButton as Button,
    formatRunReason,
    resolveToneColor,
} from './ScheduledTaskDetail';
import { TaskEditor } from './TaskEditor';
import { WebhookDeliveriesDialog } from './WebhookDeliveriesDialog';

const INITIAL_HISTORY_LIMIT = 8;

function TaskRowMenu({
    task,
    busy,
    onEdit,
    onRunNow,
    onDeliveries,
    onDelete,
}: {
    task: DecryptedScheduledTask;
    busy: boolean;
    onEdit: () => void;
    onRunNow: () => void;
    onDeliveries: () => void;
    onDelete: () => void;
}) {
    const { theme } = useUnistyles();
    const [open, setOpen] = React.useState(false);
    const rootRef = React.useRef<View>(null);
    const fixed = task.executionKind === 'local-handler';
    const isWebhookOnly = task.rule.type === 'webhook';
    const showDeliveries = !fixed && (isWebhookOnly || Boolean(task.webhookEnabled));

    useWebPopoverDismiss({
        enabled: open,
        isInside: target => (rootRef.current as unknown as HTMLElement | null)?.contains(target) ?? false,
        onDismiss: () => setOpen(false),
    });

    const webKeys = Platform.OS === 'web' ? {
        onKeyDownCapture: (event: React.KeyboardEvent<HTMLElement>) => {
            if (open && event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                setOpen(false);
            }
        },
    } : {};

    return (
        <View ref={rootRef} style={styles.menuRoot} {...webKeys}>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('scheduledTasks.moreActions')}
                accessibilityState={{ expanded: open, disabled: busy }}
                disabled={busy}
                onPress={event => {
                    event.stopPropagation?.();
                    setOpen(current => !current);
                }}
                testID={`scheduled-task-more-${task.id}`}
                style={({ pressed }) => [styles.iconMenuButton, pressed && styles.pressed, busy && styles.disabled]}
            >
                <Ionicons name="ellipsis-horizontal" size={16} color={theme.colors.textSecondary} />
            </Pressable>
            {open && (
                <View style={styles.menuPopover} testID={`scheduled-task-menu-${task.id}`}>
                    {!fixed && task.config && (
                        <Pressable
                            accessibilityRole="button"
                            onPress={event => { event.stopPropagation?.(); setOpen(false); onEdit(); }}
                            style={({ pressed }) => [styles.menuItem, pressed && styles.pressed]}
                        >
                            <Ionicons name="create-outline" size={15} color={theme.colors.text} />
                            <Text style={styles.menuItemText}>{t('scheduledTasks.edit')}</Text>
                        </Pressable>
                    )}
                    {!isWebhookOnly && task.config && (
                        <Pressable
                            accessibilityRole="button"
                            disabled={Boolean(task.activeRunId)}
                            onPress={event => { event.stopPropagation?.(); setOpen(false); onRunNow(); }}
                            style={({ pressed }) => [styles.menuItem, pressed && styles.pressed, Boolean(task.activeRunId) && styles.disabled]}
                        >
                            <Ionicons name="play-outline" size={15} color={theme.colors.text} />
                            <Text style={styles.menuItemText}>{t('scheduledTasks.runNow')}</Text>
                        </Pressable>
                    )}
                    {showDeliveries && (
                        <Pressable
                            accessibilityRole="button"
                            onPress={event => { event.stopPropagation?.(); setOpen(false); onDeliveries(); }}
                            style={({ pressed }) => [styles.menuItem, pressed && styles.pressed]}
                        >
                            <Ionicons name="list-outline" size={15} color={theme.colors.text} />
                            <Text style={styles.menuItemText}>{t('scheduledTasks.webhookDeliveries')}</Text>
                        </Pressable>
                    )}
                    <Pressable
                        accessibilityRole="button"
                        onPress={event => { event.stopPropagation?.(); setOpen(false); onDelete(); }}
                        style={({ pressed }) => [styles.menuItem, pressed && styles.pressed]}
                    >
                        <Ionicons name="trash-outline" size={15} color={theme.colors.textDestructive} />
                        <Text style={[styles.menuItemText, styles.menuItemDestructive]}>{t('scheduledTasks.remove')}</Text>
                    </Pressable>
                </View>
            )}
        </View>
    );
}

function TaskRow({
    task,
    selected,
    nowMs,
    busy,
    boundSessionLabel,
    onPress,
    onToggle,
    onOpenSession,
    onEdit,
    onRunNow,
    onDeliveries,
    onDelete,
}: {
    task: DecryptedScheduledTask;
    selected: boolean;
    nowMs: number;
    busy: boolean;
    boundSessionLabel: string | null;
    onPress: () => void;
    onToggle: (nextEnabled: boolean) => void;
    onOpenSession: () => void;
    onEdit: () => void;
    onRunNow: () => void;
    onDeliveries: () => void;
    onDelete: () => void;
}) {
    const { theme } = useUnistyles();
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    const scheduleLine = formatTaskScheduleLine(task, nowMs, t, false);
    const statusBadge = getTaskStatusBadge(task);
    const badgeColor = statusBadge ? resolveToneColor(theme, statusBadge.tone) : theme.colors.textSecondary;
    const queuedCount = task.queuedRunCount ?? 0;

    return <View style={styles.taskRowShell}>
        <View
            style={[
                styles.taskRow,
                hovered && styles.pressed,
                selected && styles.taskSelected,
                focused && styles.focused,
            ]}
        >
            <View style={styles.taskRowTop}>
                <Pressable
                    onPress={onPress}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    testID={`scheduled-task-row-${task.id}`}
                    {...(Platform.OS === 'web' ? { 'aria-current': selected ? 'true' as const : undefined } : {})}
                    onHoverIn={() => setHovered(true)}
                    onHoverOut={() => setHovered(false)}
                    onFocus={() => setFocused(true)}
                    onBlur={() => setFocused(false)}
                    style={styles.taskRowMain}
                >
                    <Text numberOfLines={2} style={styles.runTitle}>{task.config?.title ?? t('scheduledTasks.title')}</Text>
                    {task.config?.prompt ? (
                        <Text numberOfLines={2} style={styles.promptPreview}>{task.config.prompt}</Text>
                    ) : null}
                </Pressable>
                <View style={styles.taskRowControls}>
                    <Switch
                        disabled={busy}
                        value={task.enabled}
                        onValueChange={next => onToggle(next)}
                    />
                    <TaskRowMenu
                        task={task}
                        busy={busy}
                        onEdit={onEdit}
                        onRunNow={onRunNow}
                        onDeliveries={onDeliveries}
                        onDelete={onDelete}
                    />
                </View>
            </View>
            <View style={styles.taskMetaRow}>
                <Pressable
                    onPress={onPress}
                    onHoverIn={() => setHovered(true)}
                    onHoverOut={() => setHovered(false)}
                    style={styles.taskMetaSelect}
                >
                    <Text style={styles.meta} numberOfLines={1}>{scheduleLine}</Text>
                    {statusBadge && (
                        <View style={[styles.statusPill, { borderColor: badgeColor }]}>
                            <Text style={[styles.statusPillText, { color: badgeColor }]}>{t(statusBadge.labelKey)}</Text>
                        </View>
                    )}
                    {queuedCount > 0 && (
                        <View style={styles.badge}>
                            <Text style={styles.badgeText}>{t('scheduledTasks.queuedCount', { count: queuedCount })}</Text>
                        </View>
                    )}
                </Pressable>
                {boundSessionLabel && (
                    <Pressable
                        accessibilityRole="link"
                        onPress={onOpenSession}
                        testID={`scheduled-task-session-link-${task.id}`}
                        style={({ pressed }) => [styles.sessionLinkWrap, pressed && styles.pressed]}
                    >
                        <Text numberOfLines={1} style={styles.sessionLinkText}>{boundSessionLabel}</Text>
                    </Pressable>
                )}
            </View>
        </View>
    </View>;
}

export const ScheduledTasksWorkspace = React.memo(function ScheduledTasksWorkspace() {
    const snapshot = React.useSyncExternalStore(sync.scheduledTasks.subscribe, sync.scheduledTasks.getSnapshot);
    const machines = useAllMachines({ includeOffline: true });
    const sessions = useAllSessions();
    const machineKey = machines.map(machine => machine.id).sort().join(':');
    const previousMachineKey = React.useRef(machineKey);
    const { width } = useWindowDimensions();
    const wide = width >= 1000;
    const { theme } = useUnistyles();
    const router = useRouter();
    const params = useLocalSearchParams<{ taskId?: string; runId?: string }>();
    const [selectedId, setSelectedId] = React.useState<string | null>(params.taskId ?? null);
    const [auditRunId, setAuditRunId] = React.useState<string | null>(params.runId ?? null);
    const [linkedRunId, setLinkedRunId] = React.useState<string | null>(params.runId ?? null);
    const [historyLimit, setHistoryLimit] = React.useState(INITIAL_HISTORY_LIMIT);
    const [filter, setFilter] = React.useState<'all' | 'enabled' | 'paused'>('all');
    const [machineFilter, setMachineFilter] = React.useState<string>('');
    const [projectFilter, setProjectFilter] = React.useState<string>('');
    const [query, setQuery] = React.useState('');
    const [editor, setEditor] = React.useState<{ taskId?: string; template?: { title: string; prompt: string; repeat?: ScheduleRule['type'] } } | null>(null);
    const [deliveriesTaskId, setDeliveriesTaskId] = React.useState<string | null>(null);
    const [webhookStatus, setWebhookStatus] = React.useState<ScheduledTaskWebhookStatus | null>(null);
    const [issuedWebhookTokens, setIssuedWebhookTokens] = React.useState<Record<string, { token: string; hookPath?: string }>>({});
    const [copiedKey, setCopiedKey] = React.useState<string | null>(null);
    const [busy, setBusy] = React.useState(false);
    const [measuredDetailWidth, setMeasuredDetailWidth] = React.useState<number | null>(null);
    const copiedTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    const busyRef = React.useRef(false);
    const focused = React.useRef(false);
    const attempt = React.useRef(0);
    const generation = React.useRef(snapshot.accountGeneration);
    const requestIds = React.useRef(new Map<string, string>());
    const [launch, setLaunch] = React.useState<{ taskId: string; runId: string; generation: number } | null>(null);
    const [error, setError] = React.useState<string | null>(null);
    const [notice, setNotice] = React.useState<string | null>(null);
    const nowMs = useNowMinute(true);

    const sessionById = React.useMemo(() => {
        const map = new Map<string, (typeof sessions)[number]>();
        for (const item of sessions) map.set(item.id, item);
        return map;
    }, [sessions]);

    const projectOptions = React.useMemo(() => {
        const dirs = new Set<string>();
        for (const item of snapshot.tasks) {
            if (item.config?.directory) dirs.add(item.config.directory);
        }
        return Array.from(dirs).sort();
    }, [snapshot.tasks]);

    const selectTask = (id: string | null) => {
        attempt.current++; setLaunch(null); setNotice(null); setError(null); setSelectedId(id); setAuditRunId(null); setLinkedRunId(null); setHistoryLimit(INITIAL_HISTORY_LIMIT);
        router.setParams({ taskId: id ?? undefined, runId: undefined });
    };
    const selectAudit = (id: string | null) => { setAuditRunId(id); router.setParams({ runId: id ?? undefined }); };

    useFocusEffect(React.useCallback(() => {
        focused.current = true;
        const release = typeof sync.scheduledTasks.retainVisible === 'function'
            ? sync.scheduledTasks.retainVisible()
            : (sync.scheduledTasks.setVisible(true), () => sync.scheduledTasks.setVisible(false));
        return () => { focused.current = false; attempt.current++; setLaunch(null); release(); };
    }, []));
    React.useEffect(() => {
        if (previousMachineKey.current === machineKey) return;
        previousMachineKey.current = machineKey;
        if (focused.current) void sync.scheduledTasks.refresh();
    }, [machineKey]);
    React.useEffect(() => {
        if (generation.current === snapshot.accountGeneration) return;
        generation.current = snapshot.accountGeneration;
        attempt.current++; requestIds.current.clear(); setLaunch(null); setEditor(null); setDeliveriesTaskId(null);
        setSelectedId(null); setAuditRunId(null); setLinkedRunId(null); setHistoryLimit(INITIAL_HISTORY_LIMIT); setError(null); setNotice(null);
        setWebhookStatus(null); setIssuedWebhookTokens({});
        router.setParams({ taskId: undefined, runId: undefined });
    }, [snapshot.accountGeneration, router]);
    React.useEffect(() => { if (params.taskId) setSelectedId(params.taskId); }, [params.taskId]);
    React.useEffect(() => { setAuditRunId(params.runId ?? null); }, [params.taskId, params.runId]);
    React.useEffect(() => {
        if (!selectedId) return;
        let current = true;
        void sync.scheduledTasks.history(selectedId).catch(() => { if (current && focused.current) setError(t('scheduledTasks.operationError')); });
        return () => { current = false; };
    }, [selectedId, snapshot.revision]);
    React.useEffect(() => {
        if (wide || !selectedId) return;
        const subscription = BackHandler.addEventListener('hardwareBackPress', () => { selectTask(null); return true; });
        return () => subscription.remove();
    }, [wide, selectedId]);
    React.useEffect(() => {
        if (copiedTimerRef.current) {
            clearTimeout(copiedTimerRef.current);
            copiedTimerRef.current = null;
        }
        setCopiedKey(null);
    }, [selectedId, snapshot.accountGeneration]);
    React.useEffect(() => {
        if (!wide && !selectedId) setMeasuredDetailWidth(null);
    }, [wide, selectedId]);
    React.useEffect(() => () => {
        if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    }, []);

    const selected = snapshot.tasks.find(task => task.id === selectedId);
    const selectedIdRef = React.useRef<string | null>(selectedId);
    selectedIdRef.current = selectedId;

    // Fetch webhook status when a non-local-handler webhook-capable task is selected.
    // Reset immediately on task/account change so stale state from a previous task never flashes.
    React.useEffect(() => {
        setWebhookStatus(null);
        if (!selected || selected.executionKind === 'local-handler' || (selected.rule.type !== 'webhook' && !selected.webhookEnabled)) {
            return;
        }
        if (typeof sync.scheduledTasks.getWebhook !== 'function') return;
        let active = true;
        const targetId = selected.id;
        const capturedGeneration = snapshot.accountGeneration;
        void sync.scheduledTasks.getWebhook(targetId)
            .then(status => {
                if (active && generation.current === capturedGeneration) setWebhookStatus(status);
            })
            .catch(() => {
                if (active && generation.current === capturedGeneration) setWebhookStatus(null);
            });
        return () => { active = false; };
    }, [selected?.id, selected?.executionKind, selected?.webhookEnabled, selected?.rule.type, snapshot.revision, snapshot.accountGeneration]);

    const runs = selectedId ? snapshot.histories[selectedId] ?? [] : [];
    const activeRun = runs.find(run => run.id === selected?.activeRunId) ?? runs.find(run => !isScheduledRunTerminal(run.status));
    const fixed = selected?.executionKind === 'local-handler';
    const pendingRun = activeRun?.status === 'pending' && !activeRun.webhookRequestId && activeRun.trigger !== 'webhook' ? activeRun : undefined;
    const orderedRuns = activeRun ? [activeRun, ...runs.filter(run => run.id !== activeRun.id)] : runs;
    const linkedRun = linkedRunId ? orderedRuns.find(run => run.id === linkedRunId) : undefined;
    const visibleRuns = linkedRun ? [linkedRun, ...orderedRuns.filter(run => run.id !== linkedRun.id).slice(0, historyLimit - 1)] : orderedRuns.slice(0, historyLimit);
    const inspectedRun = auditRunId ? orderedRuns.find(run => run.id === auditRunId) : undefined;
    if (inspectedRun && !visibleRuns.includes(inspectedRun)) visibleRuns.push(inspectedRun);
    const canResume = selected?.rule.type !== 'once' || selected.rule.at > nowMs;
    const machine = machines.find(m => m.id === selected?.machineId);
    const normalizedQuery = query.trim().toLocaleLowerCase();
    const filtered = snapshot.tasks.filter(task => {
        if (filter !== 'all' && task.enabled !== (filter === 'enabled')) return false;
        if (machineFilter && task.machineId !== machineFilter) return false;
        if (projectFilter && task.config?.directory !== projectFilter) return false;
        if (!normalizedQuery) return true;
        const haystack = `${task.config?.title ?? ''} ${task.config?.prompt ?? ''}`.toLocaleLowerCase();
        return haystack.includes(normalizedQuery);
    });
    const launchedRun = launch ? snapshot.histories[launch.taskId]?.find(run => run.id === launch.runId) : undefined;
    React.useEffect(() => {
        if (!launch || !focused.current || launch.generation !== snapshot.accountGeneration || launch.taskId !== selectedId) return;
        if (launchedRun?.sessionId) {
            setLaunch(null);
            router.push(`/session/${launchedRun.sessionId}`);
        } else if (launchedRun && isScheduledRunTerminal(launchedRun.status)) {
            setLaunch(null); setError(formatRunReason(launchedRun) ?? t('scheduledTasks.runFailed'));
        } else if (launchedRun?.status === 'pending' && machine && !isMachineOnline(machine)) {
            setLaunch(null); setNotice(t('scheduledTasks.offlineHint'));
        }
    }, [launch, launchedRun, snapshot.accountGeneration, selectedId, machine, router]);
    React.useEffect(() => {
        if (!launch) return;
        // A single UI wait limit, with no status request or retry loop. Events keep the run card current.
        const timeout = setTimeout(() => { setLaunch(null); if (focused.current) setNotice(t('scheduledTasks.launchQueued')); }, 30000);
        return () => clearTimeout(timeout);
    }, [launch]);
    const perform = async (action: () => Promise<void>) => {
        if (busyRef.current) return;
        busyRef.current = true; setBusy(true); setError(null); setNotice(null);
        const capturedGeneration = snapshot.accountGeneration;
        try { await action(); }
        catch (caught) { if (focused.current && generation.current === capturedGeneration) setError(caught instanceof Error && caught.message === 'version-conflict' ? t('scheduledTasks.conflict') : t('scheduledTasks.operationError')); }
        finally { busyRef.current = false; setBusy(false); }
    };
    const launchTaskNow = (target: DecryptedScheduledTask) => {
        if (busyRef.current || launch || target.activeRunId || (target.id === selected?.id && activeRun)) return;
        const taskId = target.id, capturedGeneration = snapshot.accountGeneration, currentAttempt = ++attempt.current;
        const targetFixed = target.executionKind === 'local-handler';
        let requestId = typeof sync.scheduledTasks.getOrCreateRunRequestId === 'function'
            ? sync.scheduledTasks.getOrCreateRunRequestId(taskId, uuid)
            : requestIds.current.get(taskId);
        if (!requestId) { requestId = uuid(); requestIds.current.set(taskId, requestId); }
        const id = requestId;
        void perform(async () => {
            const run = await sync.scheduledTasks.runNow(taskId, id);
            if (requestIds.current.get(taskId) === id) requestIds.current.delete(taskId);
            sync.scheduledTasks.clearRunRequestId?.(taskId, id);
            if (focused.current && currentAttempt === attempt.current && generation.current === capturedGeneration) {
                if (targetFixed) {
                    if (selectedId === taskId) selectAudit(run.id);
                    setNotice(t('scheduledTasks.audit.localQueued'));
                } else {
                    if (selectedId !== taskId) selectTask(taskId);
                    setLaunch({ taskId, runId: run.id, generation: capturedGeneration });
                }
            }
        });
    };
    const launchNow = () => {
        if (!selected) return;
        launchTaskNow(selected);
    };

    const copyText = async (key: string, value: string) => {
        try {
            await Clipboard.setStringAsync(value);
            setCopiedKey(key);
            if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
            copiedTimerRef.current = setTimeout(() => {
                setCopiedKey(current => (current === key ? null : current));
                copiedTimerRef.current = null;
            }, 1800);
        } catch {
            setError(t('scheduledTasks.operationError'));
        }
    };

    const handleConfigureWebhook = (target: DecryptedScheduledTask, enabled: boolean, rotate = false) => {
        if (typeof sync.scheduledTasks.configureWebhook !== 'function') return;
        const capturedGeneration = snapshot.accountGeneration;
        void perform(async () => {
            const result = await sync.scheduledTasks.configureWebhook(target.id, { enabled, rotate });
            if (generation.current !== capturedGeneration) return;
            if (result.token) {
                setIssuedWebhookTokens(current => ({
                    ...current,
                    [target.id]: { token: result.token!, hookPath: result.hookPath },
                }));
            } else if (!enabled) {
                setIssuedWebhookTokens(current => {
                    const next = { ...current };
                    delete next[target.id];
                    return next;
                });
            }
            if (selectedIdRef.current === target.id) {
                setWebhookStatus({
                    enabled: result.enabled,
                    hookPath: result.enabled ? (result.hookPath ?? `/v1/hooks/${target.id}`) : null,
                    hasSecret: Boolean(result.hasSecret),
                    signature: result.signature ?? null,
                    filters: result.filters ?? [],
                    maxDeliveryAgeMinutes: result.maxDeliveryAgeMinutes ?? null,
                });
            }
        });
    };

    const templates: Array<{ title: string; prompt: string; icon: React.ComponentProps<typeof Ionicons>['name']; repeat?: ScheduleRule['type'] }> = [
        { title: t('scheduledTasks.webhookTemplatePreset'), prompt: t('scheduledTasks.webhookTemplatePresetPrompt'), icon: 'link-outline', repeat: 'webhook' },
        { title: t('scheduledTasks.dailyBrief'), prompt: t('scheduledTasks.dailyBriefPrompt'), icon: 'newspaper-outline' },
        { title: t('scheduledTasks.accountUpdates'), prompt: t('scheduledTasks.accountUpdatesPrompt'), icon: 'at-outline' },
        { title: t('scheduledTasks.weeklyReview'), prompt: t('scheduledTasks.weeklyReviewPrompt'), icon: 'folder-open-outline' },
    ];

    const selectedIssuedWebhook = selected ? issuedWebhookTokens[selected.id] : undefined;
    const selectedWebhookEnabled = Boolean(selected && !fixed && (webhookStatus?.enabled ?? selected.webhookEnabled));
    const selectedWebhookUrl = selected && !fixed
        ? (typeof sync.scheduledTasks.webhookUrl === 'function'
            ? sync.scheduledTasks.webhookUrl(selected.id, selectedIssuedWebhook?.hookPath ?? webhookStatus?.hookPath)
            : formatScheduledWebhookUrl('', selected.id, selectedIssuedWebhook?.hookPath ?? webhookStatus?.hookPath))
        : '';
    const selectedCurl = selected && selectedIssuedWebhook?.token
        ? buildScheduledWebhookCurl(selectedWebhookUrl, selectedIssuedWebhook.token, webhookStatus?.signature)
        : '';
    const selectedBoundSessionId = selected?.conversationSessionId ?? (!selected?.newChatEachRun ? selected?.lastRunSessionId ?? null : null);
    const selectedBoundSession = selectedBoundSessionId ? sessionById.get(selectedBoundSessionId) : undefined;
    const selectedBoundSessionName = selectedBoundSession
        ? getSessionName(selectedBoundSession)
        : selectedBoundSessionId
            ? `${t('scheduledTasks.boundSession')} (${selectedBoundSessionId.slice(0, 8)})`
            : null;
    const deliveriesTask = deliveriesTaskId ? snapshot.tasks.find(item => item.id === deliveriesTaskId) : undefined;
    const fallbackDetailWidth = wide ? Math.max(0, width - 380) : width;
    const effectiveDetailWidth = measuredDetailWidth !== null
        ? Math.min(measuredDetailWidth, fallbackDetailWidth)
        : fallbackDetailWidth;
    const canConfigureWebhook = typeof sync.scheduledTasks.configureWebhook === 'function';

    return <View style={styles.root} testID="scheduled-tasks-workspace">
        {(wide || !selected) && <View style={[styles.list, wide && styles.wideList]}>
            <View style={styles.listHeader}>
                <View style={styles.headerTopRow}>
                    <View style={styles.titleRow}>
                        <Ionicons name="time-outline" size={22} color={theme.colors.text} />
                        <Text style={styles.title}>{t('scheduledTasks.title')}</Text>
                    </View>
                    <Button label={t('scheduledTasks.create')} primary icon="add" onPress={() => setEditor({})} testID="scheduled-task-create" />
                </View>
                <TextInput accessibilityLabel={t('scheduledTasks.search')} placeholder={t('scheduledTasks.search')} value={query} onChangeText={setQuery} style={styles.search} placeholderTextColor={theme.colors.textSecondary} />
                {(machines.length > 1 || projectOptions.length > 1) && (
                    <View style={styles.scopeRow}>
                        {machines.length > 1 && (
                            <View style={styles.scopeField}>
                                <ScheduleChoice
                                    title={t('scheduledTasks.machine')}
                                    value={machineFilter}
                                    options={[
                                        { key: '', name: t('scheduledTasks.allMachines') },
                                        ...machines.map(item => ({ key: item.id, name: item.metadata?.displayName ?? item.metadata?.host ?? item.id })),
                                    ]}
                                    onChange={setMachineFilter}
                                    testID="scheduled-tasks-machine-filter"
                                />
                            </View>
                        )}
                        {projectOptions.length > 1 && (
                            <View style={styles.scopeField}>
                                <ScheduleChoice
                                    title={t('scheduledTasks.directory')}
                                    value={projectFilter}
                                    options={[
                                        { key: '', name: t('scheduledTasks.allProjects') },
                                        ...projectOptions.map(dir => ({ key: dir, name: dir.split(/[\\/]/).filter(Boolean).pop() ?? dir })),
                                    ]}
                                    onChange={setProjectFilter}
                                    testID="scheduled-tasks-project-filter"
                                />
                            </View>
                        )}
                    </View>
                )}
                <View style={styles.filters}>
                    {(['all', 'enabled', 'paused'] as const).map(key => (
                        <Button key={key} label={t(`scheduledTasks.${key}`)} primary={key === filter} selected={key === filter} onPress={() => setFilter(key)} />
                    ))}
                </View>
            </View>
            <ItemList style={styles.listScroll} containerStyle={styles.taskRows}>
                {snapshot.loading && !snapshot.tasks.length && <ActivityIndicator style={styles.loading} color={theme.colors.textSecondary} />}
                {filtered.map(task => {
                    const rowSessionId = task.conversationSessionId ?? (!task.newChatEachRun ? task.lastRunSessionId ?? null : null);
                    const rowSession = rowSessionId ? sessionById.get(rowSessionId) : undefined;
                    const rowSessionLabel = rowSession ? getSessionName(rowSession) : null;
                    return (
                        <TaskRow
                            key={task.id}
                            task={task}
                            selected={task.id === selectedId}
                            nowMs={nowMs}
                            busy={busy}
                            boundSessionLabel={rowSessionLabel}
                            onPress={() => selectTask(task.id)}
                            onToggle={next => void perform(() => sync.scheduledTasks.toggle(task, next))}
                            onOpenSession={() => { if (rowSessionId) router.push(`/session/${rowSessionId}`); }}
                            onEdit={() => { setLaunch(null); attempt.current++; setEditor({ taskId: task.id }); }}
                            onRunNow={() => launchTaskNow(task)}
                            onDeliveries={() => setDeliveriesTaskId(task.id)}
                            onDelete={() => void (async () => {
                                if (await Modal.confirm(t('scheduledTasks.remove'), t('scheduledTasks.removeConfirm'), { destructive: true })) {
                                    await perform(async () => {
                                        await sync.scheduledTasks.remove(task);
                                        if (selectedId === task.id) selectTask(null);
                                    });
                                }
                            })()}
                        />
                    );
                })}
            </ItemList>
            <View style={styles.listFooter}><Button label={t('scheduledTasks.refresh')} icon="refresh-outline" onPress={() => void sync.scheduledTasks.refresh(true)} disabled={busy || snapshot.loading} /></View>
        </View>}
        {(wide || selected) && (
            <View
                style={styles.detailPane}
                onLayout={event => {
                    const nextWidth = Math.round(event.nativeEvent.layout.width);
                    if (nextWidth > 0) setMeasuredDetailWidth(current => (current === nextWidth ? current : nextWidth));
                }}
            >
                <ItemList style={styles.detail} containerStyle={styles.detailContent}>
                    {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
                    {notice && <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text>}
                    {snapshot.error && <ItemGroup><Item title={snapshot.error === 'server-unavailable' ? t('scheduledTasks.serverUnavailable') : t('scheduledTasks.operationError')} onPress={() => void sync.scheduledTasks.refresh(true)} /></ItemGroup>}
                    {selected ? (
                        <ScheduledTaskDetail
                            task={selected}
                            wide={wide}
                            detailWidth={effectiveDetailWidth}
                            nowMs={nowMs}
                            busy={busy}
                            machine={machine}
                            machines={machines}
                            runs={runs}
                            runsLoaded={Boolean(selectedId && snapshot.histories[selectedId])}
                            orderedRuns={orderedRuns}
                            visibleRuns={visibleRuns}
                            activeRun={activeRun}
                            pendingRun={pendingRun}
                            auditRunId={auditRunId}
                            canResume={canResume}
                            launchActive={Boolean(launch)}
                            error={error}
                            selectedBoundSessionId={selectedBoundSessionId}
                            selectedBoundSessionName={selectedBoundSessionName}
                            selectedWebhookEnabled={selectedWebhookEnabled}
                            selectedWebhookUrl={selectedWebhookUrl}
                            selectedIssuedWebhook={selectedIssuedWebhook}
                            selectedCurl={selectedCurl}
                            canConfigureWebhook={canConfigureWebhook}
                            copiedKey={copiedKey}
                            onBack={() => selectTask(null)}
                            onRunNow={launchNow}
                            onToggleEnabled={() => void perform(() => sync.scheduledTasks.toggle(selected, pendingRun ? false : !selected.enabled))}
                            onEdit={() => { setLaunch(null); attempt.current++; setEditor({ taskId: selected.id }); }}
                            onDelete={() => void (async () => {
                                if (await Modal.confirm(t('scheduledTasks.remove'), t('scheduledTasks.removeConfirm'), { destructive: true })) {
                                    await perform(async () => {
                                        await sync.scheduledTasks.remove(selected);
                                        selectTask(null);
                                    });
                                }
                            })()}
                            onOpenSession={sessionId => router.push(`/session/${sessionId}`)}
                            onSelectAudit={selectAudit}
                            onShowMoreRuns={() => setHistoryLimit(limit => limit + 20)}
                            onAbandonRun={run => void (async () => {
                                if (await Modal.confirm(t('scheduledTasks.abandon'), t('scheduledTasks.abandonConfirm'), { destructive: true })) {
                                    await perform(() => sync.scheduledTasks.abandon(run.taskId, run.id));
                                }
                            })()}
                            onCopyText={(key, value) => void copyText(key, value)}
                            onConfigureWebhook={(enabled, rotate = false) => handleConfigureWebhook(selected, enabled, rotate)}
                            onOpenDeliveries={() => setDeliveriesTaskId(selected.id)}
                        />
                    ) : (
                        <View style={styles.empty}>
                            <Ionicons name="time-outline" color={theme.colors.textSecondary} size={48} />
                            <Text style={styles.heading}>{t('scheduledTasks.emptyTitle')}</Text>
                            <Text style={styles.emptyHint}>{t('scheduledTasks.emptyHint')}</Text>
                            <View style={styles.templates}>
                                {templates.map(template => (
                                    <Button key={template.title} label={template.title} icon={template.icon} onPress={() => setEditor({ template })} />
                                ))}
                            </View>
                        </View>
                    )}
                </ItemList>
            </View>
        )}
        {!wide && !selected && !snapshot.tasks.length && !snapshot.loading && <View style={styles.mobileEmpty}><Text style={styles.emptyHint}>{snapshot.error === 'server-unavailable' ? t('scheduledTasks.serverUnavailable') : t('scheduledTasks.emptyHint')}</Text></View>}
        {editor && (
            <TaskEditor
                task={editor.taskId ? snapshot.tasks.find(task => task.id === editor.taskId) : undefined}
                template={editor.template}
                onSaved={(taskId, webhookResult?: ConfigureWebhookResult) => {
                    if (!focused.current || generation.current !== snapshot.accountGeneration) return;
                    if (webhookResult?.token) {
                        setIssuedWebhookTokens(current => ({
                            ...current,
                            [taskId]: { token: webhookResult.token!, hookPath: webhookResult.hookPath },
                        }));
                    }
                    setQuery('');
                    setFilter('all');
                    selectTask(taskId);
                }}
                onClose={() => setEditor(null)}
            />
        )}
        {deliveriesTask && (
            <WebhookDeliveriesDialog
                taskId={deliveriesTask.id}
                taskTitle={deliveriesTask.config?.title ?? t('scheduledTasks.title')}
                onClose={() => setDeliveriesTaskId(null)}
                onSelectRun={runId => {
                    selectTask(deliveriesTask.id);
                    selectAudit(runId);
                }}
            />
        )}
    </View>;
});

const styles = StyleSheet.create(theme => ({
    root: { flex: 1, flexDirection: 'row', backgroundColor: theme.colors.surface },
    list: { flex: 1, minWidth: 0 },
    wideList: { flexGrow: 0, flexShrink: 0, flexBasis: 380, width: 380, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: theme.colors.divider },
    listHeader: { padding: 16, gap: 12 },
    headerTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    title: { color: theme.colors.text, fontSize: 20, ...Typography.default('semiBold') },
    search: { backgroundColor: theme.colors.input.background, borderColor: theme.colors.divider, borderWidth: 1, borderRadius: 9, padding: 10, color: theme.colors.text, fontSize: 14 },
    scopeRow: { gap: 8 },
    scopeField: { minWidth: 0 },
    filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    pressed: { backgroundColor: theme.colors.surfacePressed },
    focused: { borderColor: theme.colors.textLink },
    taskRows: { paddingHorizontal: 10, gap: 8, paddingBottom: 16 },
    taskRowShell: { position: 'relative' },
    taskRow: { gap: 8, padding: 14, borderRadius: 12, borderWidth: 1.5, borderColor: theme.colors.divider, backgroundColor: theme.colors.surface },
    taskSelected: { backgroundColor: theme.colors.surfaceSelected, borderColor: theme.colors.textLink },
    taskRowTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
    taskRowMain: { flex: 1, minWidth: 0, gap: 4 },
    promptPreview: { color: theme.colors.textSecondary, fontSize: 12.5, lineHeight: 18 },
    taskRowControls: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 0 },
    taskMetaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
    taskMetaSelect: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, flexShrink: 1 },
    statusPill: { paddingVertical: 2, paddingHorizontal: 7, borderRadius: 6, borderWidth: 1 },
    statusPillText: { fontSize: 11.5, ...Typography.default('semiBold') },
    sessionLinkWrap: { borderRadius: 4, paddingVertical: 1, paddingHorizontal: 2, maxWidth: 180 },
    sessionLinkText: { color: theme.colors.textLink, fontSize: 12.5, textDecorationLine: 'underline' },
    menuRoot: { position: 'relative' },
    iconMenuButton: { width: 30, height: 30, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
    menuPopover: { position: 'absolute', top: 34, right: 0, minWidth: 160, zIndex: 30, padding: 4, borderRadius: 10, borderWidth: 1, borderColor: theme.colors.divider, backgroundColor: theme.colors.surface, gap: 2 },
    menuItem: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 7 },
    menuItemText: { color: theme.colors.text, fontSize: 13.5 },
    menuItemDestructive: { color: theme.colors.textDestructive },
    badge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 2, paddingHorizontal: 7, borderRadius: 6, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.divider },
    badgeText: { color: theme.colors.textSecondary, fontSize: 12 },
    listScroll: { backgroundColor: theme.colors.surface },
    listFooter: { padding: 12 },
    detailPane: { flex: 1, minWidth: 0, backgroundColor: theme.colors.surface },
    detail: { flex: 1, minWidth: 0, backgroundColor: theme.colors.surface },
    detailContent: { width: '100%', maxWidth: 1120, alignSelf: 'center', padding: 20, paddingBottom: 48 },
    heading: { color: theme.colors.text, fontSize: 24, ...Typography.default('semiBold') },
    meta: { color: theme.colors.textSecondary, fontSize: 13, lineHeight: 20 },
    disabled: { opacity: 0.45 },
    runTitle: { color: theme.colors.text, fontSize: 15, ...Typography.default('semiBold') },
    empty: { paddingVertical: 80, alignItems: 'center', gap: 18 },
    emptyHint: { color: theme.colors.textSecondary, fontSize: 14, lineHeight: 23, textAlign: 'center', maxWidth: 500 },
    templates: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 12, width: '100%', marginTop: 16 },
    loading: { padding: 20 },
    mobileEmpty: { position: 'absolute', top: '42%', left: 24, right: 24 },
    error: { color: theme.colors.textDestructive, paddingHorizontal: 4, paddingBottom: 12, fontSize: 14, lineHeight: 22 },
    notice: { color: theme.colors.textSecondary, paddingHorizontal: 4, paddingBottom: 12, fontSize: 14, lineHeight: 22 },
}));
