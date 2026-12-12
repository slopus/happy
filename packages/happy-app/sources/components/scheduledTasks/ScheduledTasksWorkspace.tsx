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
    type ScheduledRun,
    type ScheduledRunStatus,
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
    getAgentDisplayName,
    getPermissionDisplayKey,
    getTaskStatusBadge,
    useNowMinute,
    type ScheduledTaskStatusTone,
} from './scheduleFormat';
import { ScheduleChoice } from './ScheduleChoice';
import { TaskEditor } from './TaskEditor';
import { WebhookDeliveriesDialog } from './WebhookDeliveriesDialog';

function resolveToneColor(theme: ReturnType<typeof useUnistyles>['theme'], tone: ScheduledTaskStatusTone): string {
    if (tone === 'success') return theme.colors.success ?? theme.colors.textLink;
    if (tone === 'running') return theme.colors.textLink;
    if (tone === 'error') return theme.colors.textDestructive;
    if (tone === 'warning') return theme.colors.warning ?? theme.colors.textSecondary;
    return theme.colors.textSecondary;
}

function runStatus(status: ScheduledRunStatus): string {
    const keys = { pending: 'pending', claimed: 'claimed', running: 'running', 'waiting-for-input': 'waitingForInput', uncertain: 'uncertain', completed: 'completed', failed: 'failed', cancelled: 'cancelled', skipped: 'skipped' } as const;
    return t(`scheduledTasks.${keys[status]}`);
}
function instant(at: number | null, timezone?: string): string {
    return at === null ? '—' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', ...(timezone ? { timeZone: timezone } : {}) }).format(at);
}
function reason(run: Pick<ScheduledRun, 'reason' | 'status' | 'executionKind'>): string | undefined {
    if (!run.reason) return undefined;
    if (run.reason === 'configuration-invalid') return t('scheduledTasks.invalid');
    if (run.reason === 'binding-unavailable') return t('scheduledTasks.bindingUnavailable');
    if (run.reason === 'task-paused') return t('scheduledTasks.paused');
    if (run.reason === 'previous-run-active') return t('scheduledTasks.skipped') + ' · ' + t('scheduledTasks.running');
    if (run.reason === 'tracking-ended') return t('scheduledTasks.abandon');
    if (run.reason === 'processor-startup-failed') return t('scheduledTasks.startupFailed');
    if (run.reason === 'startup-deadline-exceeded') return t('scheduledTasks.startupTimeout');
    if (run.status === 'failed') return t(run.executionKind === 'local-handler' ? 'scheduledTasks.audit.localFailed' : 'scheduledTasks.runFailed');
    return t('scheduledTasks.uncertain');
}
const auditTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'medium' });
function triggerLabel(run: ScheduledRun): string {
    const source = run.trigger ?? (run.webhookRequestId ? 'webhook' : 'unknownSource');
    return t(`scheduledTasks.audit.${source}`);
}
function auditStatus(status: ScheduledRunStatus): string {
    if (status === 'pending') return t('scheduledTasks.audit.received');
    if (status === 'claimed') return t('scheduledTasks.audit.machineClaimed');
    return runStatus(status);
}
function RunAudit({ run, machineName }: { run: ScheduledRun; machineName: string }) {
    // For older runs, only use timestamps that were actually recorded.
    const audit = run.audit ?? [];
    const legacy = !audit.length || audit[0].status !== 'pending';
    const recorded = audit.length ? audit : [
        { at: run.createdAt, status: 'pending' as const, reason: null },
        ...(run.startedAt === null ? [] : [{ at: run.startedAt, status: 'running' as const, reason: null }]),
        ...(run.finishedAt === null ? [] : [{ at: run.finishedAt, status: run.status, reason: null }]),
    ];
    return <View style={styles.audit} testID={`scheduled-run-audit-${run.id}`}>
        <Text style={styles.runTitle}>{t('scheduledTasks.audit.timeline')}</Text>
        {legacy && <Text style={styles.meta}>{t('scheduledTasks.audit.legacy')}</Text>}
        <View style={styles.auditTimeline}>
            {recorded.map((event, index) => <View key={index} style={styles.auditEvent}>
                <View style={styles.auditDot} />
                <View style={styles.auditEventText}>
                    <Text style={styles.text}>{auditStatus(event.status)}</Text>
                    <Text style={styles.meta}>{auditTime.format(event.at)}</Text>
                    {event.reason && <Text selectable style={styles.meta}>{event.reason}</Text>}
                </View>
            </View>)}
        </View>
        <Text style={styles.meta}>{t('scheduledTasks.audit.source')} · {triggerLabel(run)}{run.executionKind === 'local-handler' ? ` · ${t('scheduledTasks.audit.fixedProgram')}` : ''}</Text>
        <Text selectable style={styles.meta}>{t('scheduledTasks.machine')} · {machineName}</Text>
        <Text selectable style={styles.meta}>{t('scheduledTasks.audit.runId')} · {run.id}</Text>
        {run.webhookRequestId && <Text selectable style={styles.meta}>{t('scheduledTasks.audit.requestId')} · {run.webhookRequestId}</Text>}
    </View>;
}
function Button({ label, onPress, disabled, testID, icon, primary = false, expanded, selected }: {
    label: string; onPress: () => void; disabled?: boolean; testID?: string;
    icon?: React.ComponentProps<typeof Ionicons>['name']; primary?: boolean; expanded?: boolean; selected?: boolean;
}) {
    const { theme } = useUnistyles();
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    return <Pressable accessibilityLabel={label} accessibilityRole="button" accessibilityState={{ disabled, expanded, selected }} disabled={disabled} onPress={onPress} testID={testID}
        {...(Platform.OS === 'web' && selected !== undefined ? { 'aria-pressed': selected } : {})}
        onHoverIn={() => setHovered(true)} onHoverOut={() => setHovered(false)} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        style={({ pressed }) => [styles.button, primary && styles.selected, !disabled && (hovered || pressed) && styles.pressed,
            selected && styles.selected, (focused || selected) && styles.focused, disabled && styles.disabled]}>
        {icon && <Ionicons name={icon} size={17} color={theme.colors.text} />}<Text style={styles.text}>{label}</Text>
    </Pressable>;
}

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
    const [historyLimit, setHistoryLimit] = React.useState(20);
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
    const [detailsOpen, setDetailsOpen] = React.useState(false);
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
        attempt.current++; setLaunch(null); setNotice(null); setError(null); setSelectedId(id); setAuditRunId(null); setLinkedRunId(null); setHistoryLimit(20);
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
        setSelectedId(null); setAuditRunId(null); setLinkedRunId(null); setHistoryLimit(20); setError(null); setNotice(null);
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
    React.useEffect(() => { setDetailsOpen(false); }, [selectedId]);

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
    const canResume = selected?.rule.type !== 'once' || selected.rule.at > Date.now();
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
            setLaunch(null); setError(reason(launchedRun) ?? t('scheduledTasks.runFailed'));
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
            setTimeout(() => setCopiedKey(current => (current === key ? null : current)), 1800);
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

    const renderRun = (run: ScheduledRun) => <View key={run.id} style={styles.run} testID={`scheduled-run-${run.id}`}>
        <View style={styles.titleRow}><Ionicons name={run.status === 'completed' ? 'checkmark-circle-outline' : run.status === 'failed' || run.status === 'uncertain' ? 'alert-circle-outline' : 'time-outline'} size={20} color={run.status === 'failed' ? theme.colors.textDestructive : theme.colors.textSecondary} /><Text style={styles.runTitle}>{runStatus(run.status)}</Text><Text style={styles.meta}>{triggerLabel(run)} · {instant(run.createdAt)}</Text></View>
        {run.startedAt !== null && <Text style={styles.meta}>{t('scheduledTasks.startedAt')} · {instant(run.startedAt)}</Text>}
        {run.finishedAt !== null && <Text style={styles.meta}>{t('scheduledTasks.finishedAt')} · {instant(run.finishedAt)}</Text>}
        {run.status === 'pending' && machine && !isMachineOnline(machine) && <Text style={styles.meta}>{t('scheduledTasks.offlineHint')}</Text>}
        {run.missedUntil && <Text style={styles.meta}>{t('scheduledTasks.missed')}</Text>}
        {reason(run) && <Text style={run.status === 'failed' ? styles.failureText : styles.meta}>{reason(run)}</Text>}
        <View style={styles.actions}><Button label={t('scheduledTasks.audit.details')} icon={auditRunId === run.id ? 'chevron-up' : 'chevron-down'} expanded={auditRunId === run.id}
            onPress={() => selectAudit(auditRunId === run.id ? null : run.id)} testID={`scheduled-run-inspect-${run.id}`} />
            {run.sessionId && <Button label={t('scheduledTasks.openResult')} icon="chatbubble-outline" primary onPress={() => router.push(`/session/${run.sessionId}`)} testID="scheduled-run-open-result" />}
            {(run.status === 'uncertain' || run.status === 'waiting-for-input') && <Button label={t('scheduledTasks.abandon')} disabled={busy} onPress={() => void (async () => { if (await Modal.confirm(t('scheduledTasks.abandon'), t('scheduledTasks.abandonConfirm'), { destructive: true })) await perform(() => sync.scheduledTasks.abandon(run.taskId, run.id)); })()} />}</View>
        {auditRunId === run.id && <RunAudit run={run} machineName={machines.find(item => item.id === run.machineId)?.metadata?.displayName ?? run.machineId} />}
    </View>;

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
        {(wide || selected) && <ItemList style={styles.detail} containerStyle={styles.detailContent}>
            {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
            {notice && <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text>}
            {snapshot.error && <ItemGroup><Item title={snapshot.error === 'server-unavailable' ? t('scheduledTasks.serverUnavailable') : t('scheduledTasks.operationError')} onPress={() => void sync.scheduledTasks.refresh(true)} /></ItemGroup>}
            {selected ? <>
                {!wide && <Button label={t('common.back')} icon="arrow-back" onPress={() => selectTask(null)} />}
                <View style={styles.detailHeader}>
                    <Text style={styles.heading}>{selected.config?.title ?? t('scheduledTasks.title')}</Text>
                    <Text style={styles.meta}>
                        {fixed && !selected.enabled
                            ? t('scheduledTasks.audit.timePlanOff')
                            : `${formatTaskScheduleLine(selected, nowMs, t, false)}${selected.nextAt ? ` · ${instant(selected.nextAt, selected.rule.timezone)}` : ''}`}
                    </Text>
                    {selectedBoundSessionId && selectedBoundSessionName && (
                        <Pressable
                            accessibilityRole="link"
                            onPress={() => router.push(`/session/${selectedBoundSessionId}`)}
                            testID="scheduled-task-detail-bound-session"
                            style={({ pressed }) => [styles.boundSessionChip, pressed && styles.pressed]}
                        >
                            <Ionicons name="chatbubble-outline" size={14} color={theme.colors.textLink} />
                            <Text style={styles.sessionLinkText} numberOfLines={1}>{selectedBoundSessionName}</Text>
                        </Pressable>
                    )}
                    <View style={styles.actions}>
                        {selected.rule.type !== 'webhook' && (
                            <Button label={t(launch ? 'scheduledTasks.openingSession' : 'scheduledTasks.runNow')} icon="play-outline" primary onPress={launchNow} disabled={busy || !!launch || !!activeRun || !!selected.activeRunId || !selected.config} testID="scheduled-task-run-now" />
                        )}
                        {(selected.enabled || pendingRun || canResume) && <Button label={fixed ? t(selected.enabled || pendingRun ? 'scheduledTasks.audit.pausePlan' : 'scheduledTasks.audit.resumePlan') : t(selected.enabled || pendingRun ? 'scheduledTasks.pause' : 'scheduledTasks.resume')} icon={selected.enabled || pendingRun ? 'pause-outline' : 'play-circle-outline'} onPress={() => void perform(() => sync.scheduledTasks.toggle(selected, pendingRun ? false : !selected.enabled))} disabled={busy} testID="scheduled-task-toggle" />}
                        {!fixed && <Button label={t('scheduledTasks.edit')} icon="create-outline" onPress={() => { setLaunch(null); attempt.current++; setEditor({ taskId: selected.id }); }} disabled={busy || !selected.config} />}
                        <Button label={t('scheduledTasks.remove')} icon="trash-outline" disabled={busy} onPress={() => void (async () => { if (await Modal.confirm(t('scheduledTasks.remove'), t('scheduledTasks.removeConfirm'), { destructive: true })) await perform(async () => { await sync.scheduledTasks.remove(selected); selectTask(null); }); })()} testID="scheduled-task-delete" />
                    </View>
                    {launch && <View style={styles.titleRow} accessibilityLiveRegion="polite"><ActivityIndicator size="small" color={theme.colors.textSecondary} /><Text style={styles.meta}>{t('scheduledTasks.openingSession')}</Text></View>}
                </View>

                {!fixed && (selected.rule.type === 'webhook' || selectedWebhookEnabled) && (
                    machine?.metadata?.scheduledTasksGenericWebhook === 1 ? (
                    <ItemGroup title={t('scheduledTasks.webhookTitle')}>
                        <View style={styles.webhookPanel} testID="scheduled-task-webhook-panel">
                            <Item
                                title={t('scheduledTasks.webhookEnable')}
                                subtitle={t('scheduledTasks.webhookEnableHint')}
                                showChevron={false}
                                rightElement={
                                    <Switch
                                        disabled={busy}
                                        value={selectedWebhookEnabled}
                                        onValueChange={next => handleConfigureWebhook(selected, next, next)}
                                    />
                                }
                            />
                            {selectedWebhookEnabled && (
                                <View style={styles.webhookUrlBlock}>
                                    <Text style={styles.meta}>{t('scheduledTasks.webhookUrl')}</Text>
                                    <Text selectable style={styles.webhookCode} testID="scheduled-task-webhook-url">
                                        {selectedWebhookUrl}
                                    </Text>
                                    {selectedIssuedWebhook?.token ? (
                                        <Text selectable style={styles.webhookCode} testID="scheduled-task-webhook-bearer">
                                            {`Authorization: Bearer ${selectedIssuedWebhook.token}`}
                                        </Text>
                                    ) : (
                                        <Text style={styles.meta}>{t('scheduledTasks.webhookUrlTokenHidden')}</Text>
                                    )}
                                    <View style={styles.actions}>
                                        <Button
                                            label={t(copiedKey === 'url' ? 'scheduledTasks.webhookCopied' : 'scheduledTasks.webhookCopyUrl')}
                                            icon="copy-outline"
                                            disabled={busy}
                                            onPress={() => void copyText('url', selectedWebhookUrl)}
                                            testID="scheduled-task-webhook-copy-url"
                                        />
                                        <Button
                                            label={t(copiedKey === 'curl' ? 'scheduledTasks.webhookCopied' : 'scheduledTasks.webhookCopyCurl')}
                                            icon="terminal-outline"
                                            disabled={busy || !selectedIssuedWebhook?.token}
                                            onPress={() => { if (selectedCurl) void copyText('curl', selectedCurl); }}
                                            testID="scheduled-task-webhook-copy-curl"
                                        />
                                        <Button
                                            label={t('scheduledTasks.webhookRotate')}
                                            icon="key-outline"
                                            disabled={busy}
                                            onPress={() => void (async () => {
                                                if (await Modal.confirm(t('scheduledTasks.webhookRotate'), t('scheduledTasks.webhookRotateConfirm'), { destructive: true })) {
                                                    handleConfigureWebhook(selected, true, true);
                                                }
                                            })()}
                                            testID="scheduled-task-webhook-rotate"
                                        />
                                        <Button
                                            label={t('scheduledTasks.webhookDeliveries')}
                                            icon="list-outline"
                                            disabled={busy}
                                            onPress={() => setDeliveriesTaskId(selected.id)}
                                            testID="scheduled-task-webhook-deliveries"
                                        />
                                    </View>
                                </View>
                            )}
                        </View>
                    </ItemGroup>
                    ) : (
                        <ItemGroup title={t('scheduledTasks.webhookTitle')}>
                            <Item title={t('scheduledTasks.upgradeRequired')} showChevron={false} />
                        </ItemGroup>
                    )
                )}

                <ItemGroup title={t('scheduledTasks.history')}>
                    {selectedId && !snapshot.histories[selectedId] && !error ? <ActivityIndicator color={theme.colors.textSecondary} style={styles.loading} />
                        : !runs.length && !error && <Item title={t('scheduledTasks.noRuns')} showChevron={false} />}
                    {visibleRuns.map(renderRun)}
                    {orderedRuns.length > historyLimit && <Item title={t('scheduledTasks.audit.showMore')} onPress={() => setHistoryLimit(limit => limit + 20)} />}
                </ItemGroup>
                <ItemGroup title={fixed ? t('scheduledTasks.audit.fixedProgram') : t('scheduledTasks.instruction')}>
                    <Text selectable style={styles.prompt}>{fixed ? t('scheduledTasks.audit.fixedProgramHint') : selected.config?.prompt ?? t('scheduledTasks.operationError')}</Text>
                </ItemGroup>
                <View style={styles.settings}>
                    <View style={styles.titleRow}>
                        <Ionicons name="desktop-outline" size={17} color={theme.colors.textSecondary} />
                        <Text style={styles.meta}>
                            {machine?.metadata?.displayName ?? machine?.metadata?.host ?? selected.machineId} · {fixed ? t('scheduledTasks.audit.fixedProgram') : `${getAgentDisplayName(selected.config?.agent)} · ${selected.config?.model ?? t('scheduledTasks.defaultModel')}`}
                        </Text>
                    </View>
                    <Button label={t('scheduledTasks.executionSettings')} icon={detailsOpen ? 'chevron-up' : 'chevron-down'} expanded={detailsOpen} onPress={() => setDetailsOpen(value => !value)} />
                </View>
                {detailsOpen && <ItemGroup>
                    <Item title={t('scheduledTasks.directory')} detail={selected.config?.directory} showChevron={false} />
                    <Item title={t('scheduledTasks.timezone')} detail={selected.rule.timezone} showChevron={false} />
                    {!fixed && <Item title={t('scheduledTasks.permissions')} detail={t(getPermissionDisplayKey(selected.config?.permissionMode))} showChevron={false} />}
                    {!fixed && <Item title={t('scheduledTasks.newChat')} detail={t(selected.newChatEachRun ? 'common.yes' : 'common.no')} showChevron={false} />}
                    {!fixed && selected.rule.type !== 'webhook' && !selectedWebhookEnabled && machine?.metadata?.scheduledTasksGenericWebhook === 1 && typeof sync.scheduledTasks.configureWebhook === 'function' && (
                        <Item
                            title={t('scheduledTasks.webhookEnable')}
                            subtitle={t('scheduledTasks.webhookEnableHint')}
                            showChevron={false}
                            rightElement={<Switch disabled={busy} value={false} onValueChange={next => { if (next) handleConfigureWebhook(selected, true, true); }} />}
                        />
                    )}
                </ItemGroup>}
            </> : <View style={styles.empty}><Ionicons name="time-outline" color={theme.colors.textSecondary} size={48} /><Text style={styles.heading}>{t('scheduledTasks.emptyTitle')}</Text><Text style={styles.emptyHint}>{t('scheduledTasks.emptyHint')}</Text>
                <View style={styles.templates}>{templates.map(template => <Button key={template.title} label={template.title} icon={template.icon} onPress={() => setEditor({ template })} />)}</View>
            </View>}
        </ItemList>}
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
    selected: { backgroundColor: theme.colors.surfaceSelected },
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
    boundSessionChip: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingVertical: 4, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: theme.colors.divider, backgroundColor: theme.colors.surfaceHigh ?? theme.colors.surface },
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
    detail: { flex: 1, minWidth: 0, backgroundColor: theme.colors.surface },
    detailContent: { width: '100%', maxWidth: 840, alignSelf: 'center', padding: 20, paddingBottom: 48 },
    detailHeader: { gap: 12, paddingHorizontal: 28, paddingTop: 10, paddingBottom: 18 },
    heading: { color: theme.colors.text, fontSize: 24, ...Typography.default('semiBold') },
    text: { color: theme.colors.text, fontSize: 14 },
    meta: { color: theme.colors.textSecondary, fontSize: 13, lineHeight: 20 },
    actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
    button: { minHeight: 40, paddingHorizontal: 11, paddingVertical: 9, borderWidth: 1, borderColor: theme.colors.divider, borderRadius: 9, backgroundColor: theme.colors.surface, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
    disabled: { opacity: 0.45 },
    webhookPanel: { gap: 8 },
    webhookUrlBlock: { paddingHorizontal: 16, paddingBottom: 16, gap: 10 },
    webhookCode: { color: theme.colors.text, backgroundColor: theme.colors.input.background, borderWidth: 1, borderColor: theme.colors.divider, borderRadius: 8, padding: 10, fontSize: 12.5, lineHeight: 18, ...Typography.mono() },
    prompt: { padding: 18, color: theme.colors.text, fontSize: 15, lineHeight: 23 },
    run: { padding: 16, gap: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.colors.divider },
    runTitle: { color: theme.colors.text, fontSize: 15, ...Typography.default('semiBold') },
    settings: { padding: 28, gap: 12, alignItems: 'flex-start' },
    failureText: { color: theme.colors.textDestructive, fontSize: 13, lineHeight: 20 },
    audit: { marginTop: 4, padding: 12, gap: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.divider, borderRadius: 10, backgroundColor: theme.colors.surface },
    auditTimeline: { paddingVertical: 4, gap: 10 },
    auditEvent: { flexDirection: 'row', gap: 10 },
    auditDot: { marginTop: 6, height: 8, width: 8, borderRadius: 4, backgroundColor: theme.colors.textSecondary },
    auditEventText: { flex: 1, minWidth: 0 },
    empty: { paddingVertical: 80, alignItems: 'center', gap: 18 },
    emptyHint: { color: theme.colors.textSecondary, fontSize: 14, lineHeight: 23, textAlign: 'center', maxWidth: 500 },
    templates: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 12, width: '100%', marginTop: 16 },
    loading: { padding: 20 },
    mobileEmpty: { position: 'absolute', top: '42%', left: 24, right: 24 },
    error: { color: theme.colors.textDestructive, padding: 16, fontSize: 14, lineHeight: 22 },
    notice: { color: theme.colors.textSecondary, padding: 16, fontSize: 14, lineHeight: 22 },
}));
