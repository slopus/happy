import * as React from 'react';
import { View, Text, TextInput, Pressable, ScrollView, KeyboardAvoidingView, Platform } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Ionicons } from '@expo/vector-icons';
import { v4 as uuid } from 'uuid';
import type { ScheduleRule, ScheduledTaskAgent, ScheduledTaskWebhookFilter } from '@slopus/happy-wire';
import { DesktopDialogFrame } from '@/components/DesktopDialogFrame';
import { Item } from '@/components/Item';
import { ItemGroup } from '@/components/ItemGroup';
import { Switch } from '@/components/Switch';
import { Typography } from '@/constants/Typography';
import { Modal } from '@/modal';
import { t } from '@/text';
import { sync } from '@/sync/sync';
import { useAllMachines, useAllSessions } from '@/sync/storage';
import type { Metadata, Session } from '@/sync/storageTypes';
import { isMachineOnline } from '@/utils/machineUtils';
import { getSessionName } from '@/utils/sessionUtils';
import { useCodexAccounts } from '@/hooks/useCodexAccounts';
import { useCodexModelCatalog } from '@/hooks/useCodexModelCatalog';
import { useClaudeModelCatalog } from '@/hooks/useClaudeModelCatalog';
import { getLatestSessionModelMetadata } from '@/utils/newSessionModelMetadata';
import { getSuggestedModelModes, getEffortLevelsForModel } from '@/components/modelModeOptions';
import type { ConfigureWebhookResult, DecryptedScheduledTask } from '@/sync/scheduledTasks';
import {
    createScheduleDraft,
    isCompatibleScheduledSessionFlavor,
    localScheduleDateTime,
    mapSessionFlavorToScheduledAgent,
    prepareScheduleDraft,
    type ScheduleDraft,
} from './draft';
import { ScheduleChoice as Choice } from './ScheduleChoice';

type RepeatChoiceKey = 'interval_minutes' | 'interval' | 'daily' | 'weekly' | 'once' | 'webhook';
type SessionBindingChoiceKey = 'dedicated' | 'new-each-run' | 'existing';

interface WebhookEditorState {
    signatureEnabled: boolean;
    signatureHeader: string;
    signaturePrefix: string;
    signatureEncoding: 'hex' | 'base64';
    signatureSecret: string;
    hasExistingSecret: boolean;
    filters: Array<{ id: string; path: string; op: ScheduledTaskWebhookFilter['op']; value: string; rawInValues?: string[] }>;
}

const DEFAULT_WEBHOOK_STATE: WebhookEditorState = {
    signatureEnabled: false,
    signatureHeader: 'x-hub-signature-256',
    signaturePrefix: 'sha256=',
    signatureEncoding: 'hex',
    signatureSecret: '',
    hasExistingSecret: false,
    filters: [],
};

function Field({ label, value, onChange, multiline = false, testID, disabled = false, placeholder }: {
    label: string; value: string; onChange: (value: string) => void; multiline?: boolean; testID?: string; disabled?: boolean; placeholder?: string;
}) {
    const { theme } = useUnistyles();
    return <View style={styles.field}><Text style={styles.label}>{label}</Text><TextInput accessibilityLabel={label} testID={testID} value={value}
        onChangeText={onChange} multiline={multiline} editable={!disabled} placeholder={placeholder} placeholderTextColor={theme.colors.textSecondary} autoCapitalize="none" autoCorrect={false}
        style={[styles.input, multiline && styles.instruction, disabled && styles.disabled]} /></View>;
}

function EditorButton({ label, onPress, disabled, primary, testID }: { label: string; onPress: () => void; disabled: boolean; primary?: boolean; testID?: string }) {
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    return <Pressable testID={testID} accessibilityRole="button" disabled={disabled} onPress={onPress}
        onHoverIn={() => setHovered(true)} onHoverOut={() => setHovered(false)} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        style={({ pressed }) => [styles.button, primary && styles.selected, !disabled && (hovered || pressed) && styles.pressed,
            focused && styles.focused, disabled && styles.disabled]}><Text style={[styles.label, primary && styles.primaryLabel]}>{label}</Text></Pressable>;
}

export const TaskEditor = React.memo(function TaskEditor({
    task: liveTask,
    template,
    initialSession,
    onClose,
    onSaved,
}: {
    task?: DecryptedScheduledTask;
    template?: { title: string; prompt: string; repeat?: ScheduleRule['type'] };
    initialSession?: Session;
    onClose: () => void;
    onSaved?: (taskId: string, webhookResult?: ConfigureWebhookResult) => void;
}) {
    // Freeze the version and reference configuration together with this editor's draft.
    const task = React.useRef(liveTask).current;
    const machines = useAllMachines({ includeOffline: true });
    const sessions = useAllSessions();
    const accounts = useCodexAccounts();
    const { theme } = useUnistyles();
    const initial = React.useMemo(() => {
        const draft = createScheduleDraft();
        if (task?.config) {
            const config = task.config, rule = task.rule;
            Object.assign(draft, config, {
                model: config.model ?? '',
                effort: config.effort ?? '',
                machineId: task.machineId,
                repeat: rule.type,
                timezone: rule.timezone,
                newChatEachRun: task.newChatEachRun,
                conversationSessionId: task.conversationSessionId ?? null,
                notificationPolicy: task.notificationPolicy,
            });
            if (rule.type === 'once') Object.assign(draft, localScheduleDateTime(rule.at, rule.timezone));
            if (rule.type === 'daily' || rule.type === 'weekly') draft.time = rule.time;
            if (rule.type === 'weekly') draft.weekdays = rule.weekdays;
            if (rule.type === 'interval') {
                if ('minutes' in rule) {
                    draft.intervalUnit = 'minutes';
                    draft.minutes = String(rule.minutes);
                } else {
                    draft.intervalUnit = 'hours';
                    draft.hours = String(rule.hours);
                }
                draft.intervalAnchor = rule.anchor;
            }
        } else if (initialSession) {
            const sessionMachineId = initialSession.metadata?.machineId ?? '';
            const machine = machines.find(m => m.id === sessionMachineId)
                ?? machines.find(m => m.metadata?.scheduledTasks === 1 && isMachineOnline(m))
                ?? machines[0];
            draft.machineId = sessionMachineId || machine?.id || '';
            draft.directory = initialSession.metadata?.path || initialSession.metadata?.homeDir || machine?.metadata?.homeDir || '';
            draft.agent = mapSessionFlavorToScheduledAgent(initialSession.metadata?.flavor);
            draft.conversationSessionId = initialSession.id;
            draft.newChatEachRun = false;
            draft.repeat = 'interval';
            draft.intervalUnit = 'minutes';
            draft.minutes = '5';
            if (template) {
                draft.title = template.title;
                draft.prompt = template.prompt;
                if (template.repeat) draft.repeat = template.repeat;
            }
        } else {
            const machine = machines.find(m => m.metadata?.scheduledTasks === 1 && isMachineOnline(m))
                ?? machines.find(m => m.metadata?.scheduledTasks === 1)
                ?? machines[0];
            draft.machineId = machine?.id ?? '';
            draft.directory = machine?.metadata?.homeDir ?? '';
            if (template) {
                draft.title = template.title;
                draft.prompt = template.prompt;
                if (template.repeat) draft.repeat = template.repeat;
            }
        }
        return draft;
    }, []);
    const baseline = React.useRef(initial);
    const directoryEdited = React.useRef(Boolean(initialSession?.metadata?.path));
    const [draft, setDraft] = React.useState(initial);
    const [webhookState, setWebhookState] = React.useState<WebhookEditorState>(DEFAULT_WEBHOOK_STATE);
    const [webhookLoaded, setWebhookLoaded] = React.useState(!Boolean(task && typeof sync.scheduledTasks.getWebhook === 'function'));
    const [webhookLoading, setWebhookLoading] = React.useState(Boolean(task && (task.rule.type === 'webhook' || task.webhookEnabled)));
    const [webhookLoadError, setWebhookLoadError] = React.useState(false);
    const [webhookReloadSeq, setWebhookReloadSeq] = React.useState(0);
    const [webhookStateDirty, setWebhookStateDirty] = React.useState(false);
    const signatureDirtyRef = React.useRef(false);
    const filtersDirtyRef = React.useRef(false);
    const persistedVersionRef = React.useRef<number | null>(null);
    const createTimestampRef = React.useRef<number | null>(null);
    const webhookConfiguredRef = React.useRef(Boolean(task?.webhookEnabled));
    const [advanced, setAdvanced] = React.useState(false);
    const [advancedHovered, setAdvancedHovered] = React.useState(false);
    const [advancedFocused, setAdvancedFocused] = React.useState(false);
    const [refreshHovered, setRefreshHovered] = React.useState(false);
    const [refreshFocused, setRefreshFocused] = React.useState(false);
    const [busy, setBusy] = React.useState(false);
    const busyRef = React.useRef(false);
    const closingRef = React.useRef(false);
    const [error, setError] = React.useState<string | null>(null);
    const id = React.useRef(task?.id ?? uuid()).current;
    const selectedMachine = machines.find(machine => machine.id === draft.machineId);
    const webhookPolicyLocked = Boolean(task) && draft.repeat === 'webhook' && (!webhookLoaded || webhookLoading || webhookLoadError);

    // Load existing webhook configuration once whenever editing a webhook task or converting a timed task to webhook;
    // keep policy controls locked until initial GET succeeds so server-retained filters are never overwritten.
    React.useEffect(() => {
        if (!task || webhookLoaded || (task.rule.type !== 'webhook' && !task.webhookEnabled && draft.repeat !== 'webhook')) {
            setWebhookLoading(false);
            if (!task) setWebhookLoadError(false);
            return;
        }
        if (typeof sync.scheduledTasks.getWebhook !== 'function') {
            setWebhookLoaded(true);
            setWebhookLoading(false);
            setWebhookLoadError(false);
            return;
        }
        let active = true;
        setWebhookLoading(true);
        setWebhookLoadError(false);
        void sync.scheduledTasks.getWebhook(task.id).then(status => {
            if (!active) return;
            setWebhookLoaded(true);
            setWebhookLoadError(false);
            setWebhookState(current => ({
                ...current,
                hasExistingSecret: Boolean(status.hasSecret),
                ...(!signatureDirtyRef.current ? {
                    signatureEnabled: Boolean(status.signature),
                    signatureHeader: status.signature?.header ?? 'x-hub-signature-256',
                    signaturePrefix: status.signature?.prefix ?? '',
                    signatureEncoding: status.signature?.encoding ?? 'hex',
                    signatureSecret: '',
                } : {}),
                ...(!filtersDirtyRef.current ? {
                    filters: (status.filters ?? []).map(filter => ({
                        id: uuid(),
                        path: filter.path,
                        op: filter.op,
                        value: filter.op === 'exists'
                            ? ''
                            : filter.op === 'in'
                                ? filter.value.join('\n')
                                : filter.value,
                        ...(filter.op === 'in' ? { rawInValues: [...filter.value] } : {}),
                    })),
                } : {}),
            }));
        }).catch(() => {
            if (active) setWebhookLoadError(true);
        }).finally(() => {
            if (active) setWebhookLoading(false);
        });
        return () => { active = false; };
    }, [task, draft.repeat, webhookLoaded, webhookReloadSeq]);

    // The machine directory can arrive after the editor opens. Automatic defaults
    // update the dirty baseline, while preserving anything the user already typed.
    React.useEffect(() => {
        if (task || !machines.length) return;
        if (draft.machineId) {
            const homeDir = selectedMachine?.metadata?.homeDir;
            if (!draft.directory && homeDir && !directoryEdited.current) {
                if (baseline.current.machineId === draft.machineId && !baseline.current.directory) {
                    baseline.current = { ...baseline.current, directory: homeDir };
                }
                setDraft(current => current.machineId === draft.machineId && !current.directory ? { ...current, directory: homeDir } : current);
            }
            return;
        }
        const machine = machines.find(m => m.metadata?.scheduledTasks === 1 && isMachineOnline(m))
            ?? machines.find(m => m.metadata?.scheduledTasks === 1)
            ?? machines[0];
        baseline.current = { ...baseline.current, machineId: machine.id, directory: baseline.current.directory || machine.metadata?.homeDir || '' };
        setDraft(current => current.machineId ? current : {
            ...current,
            machineId: machine.id,
            directory: directoryEdited.current ? current.directory : current.directory || machine.metadata?.homeDir || '',
        });
    }, [machines, task, draft.machineId, draft.directory, selectedMachine]);

    const currentProfile = accounts.bindings.find(binding => binding.machineId === draft.machineId)?.profileId ?? undefined;
    const usingPinnedTaskProfile = Boolean(task?.config && !draft.resetBinding);
    const codexAccountReady = usingPinnedTaskProfile || !accounts.loading;
    const pinnedCodexProfile = usingPinnedTaskProfile ? task?.config?.codexAccountProfileId : currentProfile;
    const immediateCatalogDirectory = /^(\/|[A-Za-z]:[\\/]|\\\\)/.test(draft.directory.trim())
        ? draft.directory.trim()
        : (selectedMachine?.metadata?.homeDir || null);
    const [catalogDirectory, setCatalogDirectory] = React.useState<string | null>(immediateCatalogDirectory);
    React.useEffect(() => {
        if (!directoryEdited.current || immediateCatalogDirectory === catalogDirectory) {
            setCatalogDirectory(immediateCatalogDirectory);
            return;
        }
        const timer = setTimeout(() => {
            setCatalogDirectory(immediateCatalogDirectory);
        }, 350);
        return () => clearTimeout(timer);
    }, [immediateCatalogDirectory, catalogDirectory]);
    const machineOnline = Boolean(selectedMachine && isMachineOnline(selectedMachine));
    const liveCodexCatalogEnabled = draft.agent === 'codex'
        && machineOnline
        && codexAccountReady
        && selectedMachine?.metadata?.codexModelCatalog === 1
        && Boolean(catalogDirectory);
    const liveClaudeCatalogEnabled = draft.agent === 'claude'
        && machineOnline
        && Boolean(catalogDirectory);
    const codexCatalog = useCodexModelCatalog({
        machineId: draft.machineId || null,
        directory: catalogDirectory,
        accountScopeKey: pinnedCodexProfile ?? null,
        expectedCodexAccountProfileId: usingPinnedTaskProfile ? (task?.config?.codexAccountProfileId ?? null) : undefined,
        enabled: liveCodexCatalogEnabled,
    });
    const claudeCatalog = useClaudeModelCatalog({
        machineId: draft.machineId || null,
        directory: catalogDirectory,
        enabled: liveClaudeCatalogEnabled,
    });
    const fallbackModelMetadata = getLatestSessionModelMetadata({
        sessions,
        selectedMachineId: draft.machineId,
        agent: draft.agent === 'claude' ? 'claude' : 'codex',
        codexAccountProfileId: draft.agent === 'codex'
            ? (codexAccountReady ? (pinnedCodexProfile ?? null) : undefined)
            : null,
    });
    const liveModels = draft.agent === 'codex' ? codexCatalog.catalog?.models : claudeCatalog.catalog?.models;
    const liveObservedAt = draft.agent === 'codex' ? codexCatalog.catalog?.observedAt : claudeCatalog.catalog?.observedAt;
    const modelMetadata: Metadata | null = liveModels?.length
        ? {
            host: selectedMachine?.metadata?.host ?? '',
            path: catalogDirectory ?? '',
            flavor: draft.agent,
            models: liveModels,
            modelsUpdatedAt: liveObservedAt,
        }
        : fallbackModelMetadata;
    const suggestedModels = draft.agent === 'codex'
        ? (modelMetadata?.models?.length ? getSuggestedModelModes('codex', modelMetadata, t) : [])
        : getSuggestedModelModes('claude', modelMetadata, t);
    const models = [
        { key: '', name: t('scheduledTasks.defaultModel') },
        ...suggestedModels
            .filter(model => model.key !== 'default')
            .map(model => ({ key: model.key, name: model.name })),
    ];
    const effortModelKey = draft.model || (draft.agent === 'claude' ? 'default' : '');
    const efforts = [
        { key: '', name: t('scheduledTasks.defaultModel') },
        ...getEffortLevelsForModel(draft.agent, effortModelKey, modelMetadata)
            .filter(option => ['low', 'medium', 'high', 'xhigh', 'max'].includes(option.key))
            .map(option => ({ key: option.key, name: option.name })),
    ];
    const liveCatalogEnabled = liveCodexCatalogEnabled || liveClaudeCatalogEnabled;
    const modelCatalogLoading = draft.agent === 'codex' ? codexCatalog.loading : claudeCatalog.loading;
    const modelCatalogError = draft.agent === 'codex' ? codexCatalog.error : claudeCatalog.error;
    const refreshModelCatalog = () => {
        if (busyRef.current || modelCatalogLoading) return;
        const refresh = draft.agent === 'codex' ? codexCatalog.refresh : claudeCatalog.refresh;
        void refresh().catch(() => {});
    };

    const machineSessions = React.useMemo(() => {
        if (!draft.machineId) return [];
        return sessions
            .filter(item => {
                if (item.metadata?.machineId !== draft.machineId) return false;
                if (item.metadata?.lifecycleState === 'archived' || item.metadata?.lifecycleState === 'archiveRequested') return false;
                if (item.metadata?.application) return false;
                if (!isCompatibleScheduledSessionFlavor(item.metadata?.flavor)) return false;
                return true;
            })
            .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
            .slice(0, 40);
    }, [sessions, draft.machineId]);

    const bindingMode: SessionBindingChoiceKey = draft.newChatEachRun
        ? 'new-each-run'
        : draft.conversationSessionId
            ? 'existing'
            : 'dedicated';

    const repeatChoiceValue: RepeatChoiceKey = draft.repeat === 'interval' && draft.intervalUnit === 'minutes'
        ? 'interval_minutes'
        : draft.repeat;

    const bindingChanged = Boolean(
        task?.config
        && !draft.newChatEachRun
        && !draft.conversationSessionId
        && (draft.machineId !== task.machineId || draft.agent !== task.config.agent || draft.directory !== task.config.directory),
    );

    const update = <K extends keyof ScheduleDraft>(key: K, value: ScheduleDraft[K]) => {
        if (busyRef.current) return;
        if (key === 'directory') directoryEdited.current = true;
        setDraft(current => ({ ...current, [key]: value }));
    };

    const updateWebhook = (patch: Partial<WebhookEditorState>) => {
        if (busyRef.current || webhookPolicyLocked) return;
        if ('filters' in patch) filtersDirtyRef.current = true;
        if ('signatureEnabled' in patch || 'signatureHeader' in patch || 'signaturePrefix' in patch || 'signatureEncoding' in patch || 'signatureSecret' in patch) {
            signatureDirtyRef.current = true;
        }
        setWebhookStateDirty(true);
        setWebhookState(current => ({ ...current, ...patch }));
    };

    const updateWebhookFilters = (updater: (filters: WebhookEditorState['filters']) => WebhookEditorState['filters']) => {
        if (busyRef.current || webhookPolicyLocked) return;
        filtersDirtyRef.current = true;
        setWebhookStateDirty(true);
        setWebhookState(current => ({ ...current, filters: updater(current.filters) }));
    };

    const close = async () => {
        if (busyRef.current || closingRef.current) return;
        closingRef.current = true;
        try {
            const isDirty = JSON.stringify(baseline.current) !== JSON.stringify(draft) || webhookStateDirty;
            if (isDirty && !await Modal.confirm(t('scheduledTasks.discardTitle'), t('scheduledTasks.discardBody'), { destructive: true })) return;
            onClose();
        } finally { closingRef.current = false; }
    };

    const save = async () => {
        if (busyRef.current || closingRef.current) return;
        busyRef.current = true;
        setBusy(true); setError(null);
        try {
            if (!selectedMachine) throw new Error('machine-required');
            if (selectedMachine.metadata?.scheduledTasks !== 1) throw new Error('machine-upgrade-required');
            const bindingChanging = !draft.newChatEachRun
                && Boolean(draft.conversationSessionId)
                && draft.conversationSessionId !== task?.conversationSessionId;
            const hasExplicitBoundSession = !draft.newChatEachRun
                && Boolean(draft.conversationSessionId)
                && (!task || Boolean(task.explicitConversationBinding) || bindingChanging);
            const requiresV2Machine = draft.repeat === 'webhook'
                || draft.permissionMode === 'yolo'
                || hasExplicitBoundSession;
            if (requiresV2Machine && selectedMachine.metadata?.scheduledTasksGenericWebhook !== 1) {
                throw new Error('machine-upgrade-required');
            }
            if (!draft.newChatEachRun && draft.conversationSessionId && (!task || bindingChanging)) {
                const targetSession = sessions.find(item => item.id === draft.conversationSessionId)
                    ?? (initialSession?.id === draft.conversationSessionId ? initialSession : undefined);
                if (!targetSession) {
                    throw new Error('binding-unavailable');
                }
                const archived = targetSession.metadata?.lifecycleState === 'archived' || targetSession.metadata?.lifecycleState === 'archiveRequested';
                const wrongMachine = targetSession.metadata?.machineId !== draft.machineId;
                if (archived || wrongMachine || targetSession.metadata?.application || !isCompatibleScheduledSessionFlavor(targetSession.metadata?.flavor)) {
                    throw new Error('binding-unavailable');
                }
            }
            if (draft.repeat === 'webhook' && webhookState.signatureEnabled && !webhookState.signatureSecret.trim() && !webhookState.hasExistingSecret) {
                throw new Error('webhook-secret-required');
            }
            const expectedVersion = persistedVersionRef.current ?? task?.version ?? -1;
            const effectiveNow = expectedVersion === -1
                ? (createTimestampRef.current ?? (createTimestampRef.current = Date.now()))
                : Date.now();
            const pinnedProfile = task?.config && !draft.resetBinding ? task.config.codexAccountProfileId : currentProfile;
            const prepared = prepareScheduleDraft(
                { ...draft, codexAccountProfileId: draft.agent === 'codex' ? pinnedProfile : undefined },
                effectiveNow,
                task?.config ? { config: task.config, machineId: task.machineId, conversationSessionId: task.conversationSessionId } : undefined,
            );
            const saveInput: Parameters<typeof sync.scheduledTasks.save>[0] = {
                id,
                machineId: draft.machineId,
                rule: prepared.rule,
                enabled: task?.enabled ?? true,
                newChatEachRun: draft.newChatEachRun,
                notificationPolicy: draft.notificationPolicy,
                ...(prepared.conversationSessionId !== (task?.conversationSessionId ?? null)
                    ? { conversationSessionId: prepared.conversationSessionId }
                    : {}),
            };
            const savedTask = await sync.scheduledTasks.save(saveInput, prepared.config, expectedVersion, prepared.resetBinding);
            if (savedTask && typeof savedTask.version === 'number') {
                persistedVersionRef.current = savedTask.version;
            } else {
                persistedVersionRef.current = expectedVersion + 1;
            }

            let webhookResult: ConfigureWebhookResult | undefined;
            if (prepared.rule.type === 'webhook' && typeof sync.scheduledTasks.configureWebhook === 'function') {
                const validFilters: ScheduledTaskWebhookFilter[] = [];
                for (const filter of webhookState.filters) {
                    const path = filter.path.trim();
                    if (!path) continue;
                    if (filter.op === 'exists') {
                        validFilters.push({ path, op: 'exists' });
                    } else if (filter.op === 'in') {
                        const values = filter.rawInValues
                            ? [...filter.rawInValues]
                            : (filter.value.includes('\n')
                                ? filter.value.split(/\r?\n/)
                                : filter.value.split(',')
                            ).map(v => v.trim()).filter(Boolean);
                        if (values.length > 0) validFilters.push({ path, op: 'in', value: values });
                    } else {
                        validFilters.push({ path, op: filter.op, value: filter.value });
                    }
                }
                const isFirstEnable = !task && !webhookConfiguredRef.current;
                const sendSignature = isFirstEnable ? webhookState.signatureEnabled : signatureDirtyRef.current;
                const sendFilters = isFirstEnable || filtersDirtyRef.current;
                const shouldConfigure = !webhookPolicyLocked && (isFirstEnable || signatureDirtyRef.current || filtersDirtyRef.current);
                if (shouldConfigure) {
                    const signature = webhookState.signatureEnabled
                        ? {
                            header: webhookState.signatureHeader.trim().toLowerCase() || 'x-hub-signature-256',
                            encoding: webhookState.signatureEncoding,
                            prefix: webhookState.signaturePrefix.trim(),
                            ...(webhookState.signatureSecret.trim() ? { secret: webhookState.signatureSecret.trim() } : {}),
                        }
                        : null;
                    // Omit `enabled` when editing an existing task's webhook policy so concurrent toggles
                    // from another screen are never overwritten (only pass enabled=true on initial minting).
                    webhookResult = await sync.scheduledTasks.configureWebhook(id, {
                        ...(isFirstEnable ? { enabled: true } : {}),
                        rotate: isFirstEnable,
                        ...(sendSignature ? { signature } : {}),
                        ...(sendFilters ? { filters: validFilters } : {}),
                    });
                    webhookConfiguredRef.current = webhookResult.enabled;
                }
            }

            if (webhookResult) {
                onSaved?.(id, webhookResult);
            } else {
                onSaved?.(id);
            }
            onClose();
        } catch (caught) {
            const code = caught instanceof Error ? caught.message : '';
            if (code === 'invalid-directory' || code === 'binding-reset-required') setAdvanced(true);
            setError(
                code === 'version-conflict' ? t('scheduledTasks.conflict')
                    : code === 'binding-reset-required' ? t('scheduledTasks.bindingRequired')
                        : code === 'conversation-write-fence-required' || code === 'binding-unavailable' ? t('scheduledTasks.bindingUnavailable')
                            : code === 'time-must-be-future' ? t('scheduledTasks.future')
                                : code === 'machine-required' ? t('scheduledTasks.selectMachine')
                                    : code === 'machine-upgrade-required' ? t('scheduledTasks.upgradeRequired')
                                        : code === 'account-unavailable' ? t('scheduledTasks.accountUnavailable')
                                            : ['network-error', 'request-failed', 'authentication-required', 'account-changed', 'encryption-unavailable'].includes(code)
                                                ? t('scheduledTasks.error')
                                                : t('scheduledTasks.invalid'),
            );
        } finally { busyRef.current = false; setBusy(false); }
    };

    const days = t('scheduledTasks.weekdaysShort').split(' ');
    const agentOptions: Array<{ key: ScheduledTaskAgent; name: string }> = [
        { key: 'codex', name: 'Codex' },
        { key: 'claude', name: 'Claude Code' },
    ];

    return <DesktopDialogFrame visible title={t(task ? 'scheduledTasks.edit' : 'scheduledTasks.create')} onClose={() => void close()} maxWidth={680} testID="scheduled-task-editor">
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.editorBody}>
        <ScrollView style={styles.formScroll} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.form}>
            <Field label={t('scheduledTasks.name')} value={draft.title} onChange={v => update('title', v)} disabled={busy} testID="scheduled-task-name" />
            <Field label={t('scheduledTasks.instruction')} value={draft.prompt} onChange={v => update('prompt', v)} multiline disabled={busy} testID="scheduled-task-prompt" />
            {draft.repeat === 'webhook' && (
                <Text style={styles.hint}>{t('scheduledTasks.webhookTemplateHint')}</Text>
            )}
            <Choice
                title={t('scheduledTasks.repeat')}
                value={repeatChoiceValue}
                options={[
                    { key: 'interval_minutes', name: t('scheduledTasks.intervalMinutes') },
                    { key: 'interval', name: t('scheduledTasks.interval') },
                    { key: 'daily', name: t('scheduledTasks.daily') },
                    { key: 'weekly', name: t('scheduledTasks.weekly') },
                    { key: 'once', name: t('scheduledTasks.once') },
                    { key: 'webhook', name: t('scheduledTasks.webhook') },
                ]}
                disabled={busy}
                onChange={key => setDraft(current => {
                    if (key === 'interval_minutes') {
                        return { ...current, repeat: 'interval', intervalUnit: 'minutes', intervalAnchor: undefined };
                    }
                    if (key === 'interval') {
                        return { ...current, repeat: 'interval', intervalUnit: 'hours', intervalAnchor: undefined };
                    }
                    return {
                        ...current,
                        repeat: key as ScheduleDraft['repeat'],
                        ...(key === 'once' && !task ? localScheduleDateTime(Date.now() + 120000, current.timezone) : {}),
                    };
                })}
                testID="scheduled-task-repeat"
            />
            {draft.repeat !== 'webhook' && (
                <View style={styles.fieldRow}>
                    {draft.repeat === 'once' && (
                        <View style={styles.fieldColumn}>
                            <Field label={t('scheduledTasks.date')} value={draft.date} onChange={v => update('date', v)} disabled={busy} testID="scheduled-task-date" />
                        </View>
                    )}
                    <View style={styles.fieldColumn}>
                        {draft.repeat === 'interval' ? (
                            draft.intervalUnit === 'minutes' ? (
                                <Field
                                    label={t('scheduledTasks.minutes')}
                                    value={draft.minutes}
                                    disabled={busy}
                                    testID="scheduled-task-minutes"
                                    onChange={v => setDraft(current => ({ ...current, minutes: v, intervalAnchor: undefined }))}
                                />
                            ) : (
                                <Field
                                    label={t('scheduledTasks.hours')}
                                    value={draft.hours}
                                    disabled={busy}
                                    testID="scheduled-task-hours"
                                    onChange={v => setDraft(current => ({ ...current, hours: v, intervalAnchor: undefined }))}
                                />
                            )
                        ) : (
                            <Field label={t('scheduledTasks.time')} value={draft.time} onChange={v => update('time', v)} disabled={busy} testID="scheduled-task-time" />
                        )}
                    </View>
                </View>
            )}
            {draft.repeat === 'weekly' && (
                <View style={styles.field}>
                    <Text style={styles.label}>{t('scheduledTasks.weekdays')}</Text>
                    <View style={styles.days}>
                        {days.map((label, index) => (
                            <Pressable
                                key={index}
                                disabled={busy}
                                accessibilityRole="checkbox"
                                accessibilityState={{ checked: draft.weekdays.includes(index), disabled: busy }}
                                onPress={() => update('weekdays', draft.weekdays.includes(index) ? draft.weekdays.filter(day => day !== index) : [...draft.weekdays, index])}
                                style={({ pressed }) => [styles.day, draft.weekdays.includes(index) && styles.selected, pressed && styles.pressed, busy && styles.disabled]}
                            >
                                <Text style={styles.label}>{label}</Text>
                            </Pressable>
                        ))}
                    </View>
                </View>
            )}

            {draft.repeat === 'webhook' && (
                <View style={styles.webhookBox} testID="scheduled-task-webhook-config">
                    <Text style={styles.sectionTitle}>{t('scheduledTasks.webhookTitle')}</Text>
                    {!task && <Text style={styles.hint}>{t('scheduledTasks.webhookSaveFirstHint')}</Text>}
                    {webhookLoadError && (
                        <Pressable
                            accessibilityRole="button"
                            onPress={() => setWebhookReloadSeq(v => v + 1)}
                            style={({ pressed }) => [styles.smallButton, pressed && styles.pressed]}
                            testID="scheduled-webhook-policy-retry"
                        >
                            <Ionicons name="refresh-outline" size={14} color={theme.colors.textDestructive} />
                            <Text style={styles.smallButtonLabel}>{`${t('scheduledTasks.operationError')} · ${t('scheduledTasks.refresh')}`}</Text>
                        </Pressable>
                    )}
                    <ItemGroup>
                        <Item
                            title={t('scheduledTasks.webhookSecurity')}
                            showChevron={false}
                            rightElement={<Switch disabled={busy || webhookPolicyLocked} value={webhookState.signatureEnabled} onValueChange={value => updateWebhook({ signatureEnabled: value })} />}
                        />
                    </ItemGroup>
                    {webhookState.signatureEnabled && (
                        <View style={styles.webhookSubFields}>
                            <View style={styles.fieldRow}>
                                <View style={styles.fieldColumn}>
                                    <Field
                                        label={t('scheduledTasks.webhookSignatureHeader')}
                                        value={webhookState.signatureHeader}
                                        onChange={value => updateWebhook({ signatureHeader: value })}
                                        disabled={busy || webhookPolicyLocked}
                                        testID="scheduled-webhook-sig-header"
                                    />
                                </View>
                                <View style={styles.fieldColumn}>
                                    <Field
                                        label={t('scheduledTasks.webhookSignaturePrefix')}
                                        value={webhookState.signaturePrefix}
                                        onChange={value => updateWebhook({ signaturePrefix: value })}
                                        disabled={busy || webhookPolicyLocked}
                                        testID="scheduled-webhook-sig-prefix"
                                    />
                                </View>
                            </View>
                            <Field
                                label={t('scheduledTasks.webhookSignatureSecret')}
                                value={webhookState.signatureSecret}
                                placeholder={webhookState.hasExistingSecret ? t('scheduledTasks.webhookSignatureSecretSet') : undefined}
                                onChange={value => updateWebhook({ signatureSecret: value })}
                                disabled={busy || webhookPolicyLocked}
                                testID="scheduled-webhook-sig-secret"
                            />
                        </View>
                    )}
                    <View style={styles.webhookFilterHeader}>
                        <Text style={styles.label}>{t('scheduledTasks.webhookFilters')}</Text>
                        <Pressable
                            accessibilityRole="button"
                            disabled={busy || webhookPolicyLocked || webhookState.filters.length >= 16}
                            onPress={() => updateWebhookFilters(filters => filters.length >= 16 ? filters : [...filters, { id: uuid(), path: '', op: 'equals', value: '' }])}
                            style={({ pressed }) => [styles.smallButton, pressed && styles.pressed, (busy || webhookPolicyLocked) && styles.disabled]}
                            testID="scheduled-webhook-add-filter"
                        >
                            <Ionicons name="add" size={14} color={theme.colors.text} />
                            <Text style={styles.smallButtonLabel}>{t('scheduledTasks.webhookAddFilter')}</Text>
                        </Pressable>
                    </View>
                    {webhookState.filters.map(filter => (
                        <View key={filter.id} style={styles.filterRow}>
                            <TextInput
                                style={[styles.input, styles.filterInput]}
                                value={filter.path}
                                editable={!busy && !webhookPolicyLocked}
                                placeholder={t('scheduledTasks.webhookFilterPath')}
                                placeholderTextColor={theme.colors.textSecondary}
                                autoCapitalize="none"
                                autoCorrect={false}
                                onChangeText={text => {
                                    updateWebhookFilters(filters => filters.map(item =>
                                        item.id === filter.id ? { ...item, path: text } : item,
                                    ));
                                }}
                            />
                            <TextInput
                                style={[styles.input, styles.filterInput]}
                                value={filter.value}
                                multiline={filter.op === 'in'}
                                editable={!busy && !webhookPolicyLocked && filter.op !== 'exists'}
                                placeholder={t('scheduledTasks.webhookFilterValue')}
                                placeholderTextColor={theme.colors.textSecondary}
                                autoCapitalize="none"
                                autoCorrect={false}
                                onChangeText={text => {
                                    updateWebhookFilters(filters => filters.map(item =>
                                        item.id === filter.id ? { ...item, value: text, rawInValues: undefined } : item,
                                    ));
                                }}
                            />
                            <Pressable
                                accessibilityRole="button"
                                disabled={busy || webhookPolicyLocked}
                                onPress={() => updateWebhookFilters(filters => filters.filter(item => item.id !== filter.id))}
                                style={({ pressed }) => [styles.iconRemove, pressed && styles.pressed]}
                                testID={`scheduled-webhook-remove-filter-${filter.id}`}
                            >
                                <Ionicons name="close-outline" size={18} color={theme.colors.textSecondary} />
                            </Pressable>
                        </View>
                    ))}
                </View>
            )}

            <View style={styles.section}>
                <Text style={styles.sectionTitle}>{t('scheduledTasks.executionSettings')}</Text>
                <Choice
                    title={t('scheduledTasks.machine')}
                    value={draft.machineId}
                    options={machines.map(machine => ({ key: machine.id, name: machine.metadata?.displayName ?? machine.metadata?.host ?? machine.id }))}
                    disabled={busy}
                    placeholder={t('scheduledTasks.selectMachine')}
                    onChange={key => {
                        if (key === draft.machineId) return;
                        const machine = machines.find(m => m.id === key);
                        directoryEdited.current = false;
                        setDraft(current => ({
                            ...current,
                            machineId: key,
                            directory: machine?.metadata?.homeDir ?? '',
                            model: '',
                            effort: '',
                            conversationSessionId: null,
                        }));
                    }}
                    testID="scheduled-task-machine"
                />
                {!selectedMachine && <Text style={styles.hint}>{machines.length ? t('scheduledTasks.selectMachine') : t('scheduledTasks.noMachines')}</Text>}
                {selectedMachine && (selectedMachine.metadata?.scheduledTasks !== 1 || (draft.repeat === 'webhook' && selectedMachine.metadata?.scheduledTasksGenericWebhook !== 1)) && <Text style={styles.hint}>{t('scheduledTasks.upgradeRequired')}</Text>}
                {selectedMachine && !isMachineOnline(selectedMachine) && <Text style={styles.hint}>{t('scheduledTasks.offlineHint')}</Text>}
                <View style={styles.fieldRow}>
                    <View style={styles.fieldColumn}>
                        <Choice
                            title={t('scheduledTasks.engine')}
                            value={draft.agent}
                            options={agentOptions}
                            disabled={busy}
                            onChange={key => setDraft(current => current.agent === key ? current : { ...current, agent: key as ScheduledTaskAgent, model: '', effort: '' })}
                            testID="scheduled-task-engine"
                        />
                    </View>
                    <View style={styles.fieldColumn}>
                        <Choice
                            title={t('scheduledTasks.model')}
                            value={draft.model}
                            options={models}
                            disabled={busy}
                            onChange={key => setDraft(current => current.model === key ? current : { ...current, model: key, effort: '' })}
                            testID="scheduled-task-model"
                        />
                    </View>
                </View>
                {liveCatalogEnabled && (
                    <View style={styles.modelCatalogRow} testID="scheduled-task-model-catalog-bar">
                        <Text style={styles.modelCatalogStatus} accessibilityLiveRegion="polite" numberOfLines={2}>
                            {modelCatalogLoading
                                ? t('scheduledTasks.loadingModels')
                                : modelCatalogError
                                    ? t('scheduledTasks.modelsUnavailable')
                                    : ''}
                        </Text>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('scheduledTasks.refreshModels')}
                            accessibilityState={{ disabled: busy || modelCatalogLoading }}
                            disabled={busy || modelCatalogLoading}
                            onPress={refreshModelCatalog}
                            onHoverIn={() => setRefreshHovered(true)}
                            onHoverOut={() => setRefreshHovered(false)}
                            onFocus={() => setRefreshFocused(true)}
                            onBlur={() => setRefreshFocused(false)}
                            style={({ pressed }) => [
                                styles.smallButton,
                                !(busy || modelCatalogLoading) && (refreshHovered || pressed) && styles.pressed,
                                refreshFocused && styles.focused,
                                (busy || modelCatalogLoading) && styles.disabled,
                            ]}
                            testID="scheduled-task-refresh-models"
                        >
                            <Ionicons name="refresh-outline" size={14} color={theme.colors.text} />
                            <Text style={styles.smallButtonLabel}>{t('scheduledTasks.refreshModels')}</Text>
                        </Pressable>
                    </View>
                )}
                <Choice
                    title={t('scheduledTasks.permissions')}
                    value={draft.permissionMode}
                    options={[
                        { key: 'read-only', name: t('scheduledTasks.readOnly') },
                        { key: 'default', name: t('scheduledTasks.standard') },
                        { key: 'acceptEdits', name: t('scheduledTasks.acceptEdits') },
                        { key: 'plan', name: t('scheduledTasks.plan') },
                        { key: 'yolo', name: t('scheduledTasks.permissionYolo') },
                    ]}
                    disabled={busy}
                    onChange={key => update('permissionMode', key as ScheduleDraft['permissionMode'])}
                    testID="scheduled-task-permissions"
                />
                {draft.permissionMode === 'yolo' && (
                    <Text style={styles.hint}>{t('scheduledTasks.permissionYoloHint')}</Text>
                )}
                <Choice
                    title={t('scheduledTasks.sessionBindingMode')}
                    value={bindingMode}
                    options={[
                        { key: 'dedicated', name: t('scheduledTasks.sessionBindingDedicated') },
                        { key: 'existing', name: t('scheduledTasks.sessionBindingExisting') },
                        { key: 'new-each-run', name: t('scheduledTasks.sessionBindingNewEachRun') },
                    ]}
                    disabled={busy}
                    onChange={key => {
                        if (key === 'new-each-run') {
                            setDraft(current => ({ ...current, newChatEachRun: true, conversationSessionId: null }));
                        } else if (key === 'dedicated') {
                            setDraft(current => ({ ...current, newChatEachRun: false, conversationSessionId: null }));
                        } else {
                            const fallbackId = draft.conversationSessionId ?? machineSessions[0]?.id ?? null;
                            setDraft(current => ({ ...current, newChatEachRun: false, conversationSessionId: fallbackId }));
                        }
                    }}
                    testID="scheduled-task-session-mode"
                />
                {bindingMode === 'existing' && (
                    machineSessions.length > 0 ? (
                        <Choice
                            title={t('scheduledTasks.boundSession')}
                            value={draft.conversationSessionId ?? ''}
                            placeholder={t('scheduledTasks.selectExistingSession')}
                            options={machineSessions.map(item => ({ key: item.id, name: getSessionName(item) }))}
                            disabled={busy}
                            onChange={key => {
                                const picked = machineSessions.find(item => item.id === key);
                                setDraft(current => ({
                                    ...current,
                                    newChatEachRun: false,
                                    conversationSessionId: key,
                                    ...(picked?.metadata?.path && !directoryEdited.current ? { directory: picked.metadata.path } : {}),
                                }));
                            }}
                            testID="scheduled-task-session-picker"
                        />
                    ) : (
                        <Text style={styles.hint}>{t('scheduledTasks.noMatchingSessions')}</Text>
                    )
                )}
                {task && bindingChanged && <Item title={t('scheduledTasks.resetBinding')} subtitle={t('scheduledTasks.resetBindingHint')} showChevron={false}
                    rightElement={<Switch disabled={busy} value={draft.resetBinding} onValueChange={value => update('resetBinding', value)} />} />}
            </View>
            <Pressable testID="scheduled-task-advanced" accessibilityRole="button" accessibilityLabel={t('scheduledTasks.advanced')} accessibilityState={{ expanded: advanced, disabled: busy }}
                disabled={busy} onPress={() => setAdvanced(v => !v)} onHoverIn={() => setAdvancedHovered(true)} onHoverOut={() => setAdvancedHovered(false)}
                onFocus={() => setAdvancedFocused(true)} onBlur={() => setAdvancedFocused(false)}
                style={({ pressed }) => [styles.advancedTrigger, (advancedHovered || pressed) && styles.pressed, advancedFocused && styles.focused, busy && styles.disabled]}>
                <View style={styles.advancedCopy}><Text style={styles.label}>{t('scheduledTasks.advanced')}</Text>
                    <Text style={styles.summary} numberOfLines={1}>{draft.timezone} · {draft.directory || t('scheduledTasks.directory')}</Text></View>
                <Ionicons name={advanced ? 'chevron-up' : 'chevron-down'} color={theme.colors.textSecondary} size={16} />
            </Pressable>
            {advanced && <View style={styles.advancedContent}>
                <Field label={t('scheduledTasks.directory')} value={draft.directory} onChange={v => update('directory', v)} disabled={busy} testID="scheduled-task-directory" />
                <Field label={t('scheduledTasks.timezone')} value={draft.timezone} onChange={v => update('timezone', v)} disabled={busy} testID="scheduled-task-timezone" />
                <Choice title={t('scheduledTasks.effort')} value={draft.effort} options={efforts} disabled={busy} onChange={key => update('effort', key)} testID="scheduled-task-effort" />
                <Choice title={t('scheduledTasks.notification')} value={draft.notificationPolicy} options={[{ key: 'all', name: t('scheduledTasks.notifyAll') }, { key: 'important', name: t('scheduledTasks.notifyImportant') }, { key: 'none', name: t('scheduledTasks.notifyNone') }]}
                    disabled={busy} onChange={key => update('notificationPolicy', key as ScheduleDraft['notificationPolicy'])} testID="scheduled-task-notifications" />
                {task && !bindingChanged && (
                    <ItemGroup>
                        <Item title={t('scheduledTasks.resetBinding')} subtitle={t('scheduledTasks.resetBindingHint')} showChevron={false} rightElement={<Switch disabled={busy} value={draft.resetBinding} onValueChange={value => update('resetBinding', value)} />} />
                    </ItemGroup>
                )}<Text style={styles.hint}>{t('scheduledTasks.importantHint')}</Text>
            </View>}
            {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        </ScrollView>
        <View style={styles.footer}><EditorButton label={t('scheduledTasks.cancel')} onPress={() => void close()} disabled={busy} />
            <EditorButton testID="scheduled-task-save" primary label={t(busy ? 'scheduledTasks.saving' : 'scheduledTasks.save')} onPress={() => void save()} disabled={busy} /></View>
        </KeyboardAvoidingView>
    </DesktopDialogFrame>;
});

const styles = StyleSheet.create(theme => ({
    editorBody: { flexShrink: 1, minHeight: 0 }, formScroll: { flexShrink: 1, minHeight: 0 }, form: { paddingVertical: 12, paddingHorizontal: 16, gap: 12 },
    field: { gap: 7 }, label: { color: theme.colors.text, fontSize: 14 }, input: { color: theme.colors.text, backgroundColor: theme.colors.input.background, borderColor: theme.colors.divider, borderWidth: 1, borderRadius: 10, padding: 12, fontSize: 15, minHeight: 44 },
    instruction: { minHeight: 100, textAlignVertical: 'top' }, hint: { color: theme.colors.textSecondary, fontSize: 13, lineHeight: 20, paddingHorizontal: 8 },
    fieldRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 }, fieldColumn: { flex: 1, flexBasis: 220, minWidth: 0 },
    modelCatalogRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 2 },
    modelCatalogStatus: { flex: 1, minWidth: 0, color: theme.colors.textSecondary, fontSize: 12, lineHeight: 18 },
    section: { gap: 10, paddingTop: 8 }, sectionTitle: { color: theme.colors.textSecondary, fontSize: 13, ...Typography.default('semiBold') },
    webhookBox: { gap: 10, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: theme.colors.divider, backgroundColor: theme.colors.surfaceHigh ?? theme.colors.surface },
    webhookSubFields: { gap: 10 },
    webhookFilterHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    smallButton: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: theme.colors.divider, backgroundColor: theme.colors.surface },
    smallButtonLabel: { color: theme.colors.text, fontSize: 12, ...Typography.default('semiBold') },
    filterRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    filterInput: { flex: 1, minHeight: 40, padding: 9, fontSize: 13 },
    iconRemove: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
    advancedTrigger: { minHeight: 52, padding: 12, borderWidth: 1, borderColor: theme.colors.divider, borderRadius: 10, flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: theme.colors.surface },
    advancedCopy: { flex: 1, minWidth: 0, gap: 4 }, summary: { color: theme.colors.textSecondary, fontSize: 12, lineHeight: 18 }, advancedContent: { gap: 12 },
    focused: { borderColor: theme.colors.textLink }, disabled: { opacity: 0.5 },
    days: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    day: { padding: 10, minWidth: 40, borderRadius: 8, backgroundColor: theme.colors.surface }, selected: { backgroundColor: theme.colors.surfaceSelected }, pressed: { backgroundColor: theme.colors.surfacePressed },
    footer: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.divider, flexDirection: 'row', justifyContent: 'flex-end', padding: 16, gap: 10 },
    button: { minHeight: 44, paddingHorizontal: 20, alignItems: 'center', justifyContent: 'center', borderRadius: 10, borderWidth: 1, borderColor: 'transparent', backgroundColor: theme.colors.surface }, primaryLabel: { ...Typography.default('semiBold') }, error: { color: theme.colors.textDestructive, fontSize: 14, padding: 8 },
}));
