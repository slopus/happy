import * as React from 'react';
import {
    View,
    Text,
    TextInput,
    Pressable,
    ScrollView,
    KeyboardAvoidingView,
    Platform,
    useWindowDimensions,
    type TextStyle,
} from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Ionicons } from '@expo/vector-icons';
import { v4 as uuid } from 'uuid';
import type { ScheduleRule, ScheduledTaskAgent, ScheduledTaskWebhookFilter } from '@slopus/happy-wire';
import { DesktopDialogFrame } from '@/components/DesktopDialogFrame';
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
import { canScheduleAntigravitySession } from '@/utils/sessionResumeAvailability';
import { useAntigravityModelCatalog } from '@/hooks/useAntigravityModelCatalog';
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
import { displayedSchedulePermission, formatDraftScheduleSummary, getAgentDisplayName } from './scheduleFormat';
import { ScheduleChoice as Choice } from './ScheduleChoice';

type RepeatChoiceKey = 'interval_minutes' | 'interval' | 'daily' | 'weekly' | 'once' | 'webhook';
type SessionBindingChoiceKey = 'dedicated' | 'new-each-run' | 'existing';

const TWO_COLUMN_BREAKPOINT = 900;
const NARROW_VIEWPORT_BREAKPOINT = 480;

const webWrapText: TextStyle = Platform.OS === 'web'
    ? ({ overflowWrap: 'anywhere', wordBreak: 'break-word' } as unknown as TextStyle)
    : {};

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

function EditorCard({
    title,
    icon,
    headerRight,
    testID,
    children,
}: {
    title: string;
    icon: React.ComponentProps<typeof Ionicons>['name'];
    headerRight?: React.ReactNode;
    testID?: string;
    children: React.ReactNode;
}) {
    const { theme } = useUnistyles();
    return (
        <View style={styles.card} testID={testID}>
            <View style={styles.cardHeader}>
                <View style={styles.cardHeaderTitleRow}>
                    <Ionicons name={icon} size={14} color={theme.colors.textSecondary} />
                    <Text style={styles.cardHeaderTitle} numberOfLines={1}>{title}</Text>
                </View>
                {headerRight}
            </View>
            <View style={styles.cardBody}>{children}</View>
        </View>
    );
}

function EditorCallout({
    tone,
    icon,
    children,
    action,
    testID,
    accessibilityRole,
}: {
    tone: 'info' | 'warning' | 'error';
    icon: React.ComponentProps<typeof Ionicons>['name'];
    children: React.ReactNode;
    action?: React.ReactNode;
    testID?: string;
    accessibilityRole?: 'alert';
}) {
    const { theme } = useUnistyles();
    const iconColor = tone === 'error'
        ? (theme.colors.box?.error?.text ?? theme.colors.textDestructive)
        : tone === 'warning'
            ? (theme.colors.box?.warning?.border ?? theme.colors.warning ?? theme.colors.textSecondary)
            : theme.colors.textSecondary;

    return (
        <View
            testID={testID}
            accessibilityRole={accessibilityRole}
            style={[
                styles.callout,
                tone === 'warning' && styles.calloutWarning,
                tone === 'error' && styles.calloutError,
            ]}
        >
            <Ionicons name={icon} size={15} color={iconColor} style={styles.calloutIcon} />
            <View style={styles.calloutContent}>
                <Text
                    style={[
                        styles.calloutText,
                        tone === 'error' && styles.calloutErrorText,
                        tone === 'warning' && styles.calloutWarningText,
                        webWrapText,
                    ]}
                >
                    {children}
                </Text>
                {action}
            </View>
        </View>
    );
}

function EditorToggleRow({
    title,
    subtitle,
    value,
    onValueChange,
    disabled,
    tone = 'default',
    testID,
}: {
    title: string;
    subtitle?: string;
    value: boolean;
    onValueChange: (value: boolean) => void;
    disabled: boolean;
    tone?: 'default' | 'warning';
    testID?: string;
}) {
    return (
        <View style={[styles.toggleRow, tone === 'warning' && styles.toggleRowWarning]}>
            <View style={styles.toggleRowCopy}>
                <Text style={styles.toggleRowTitle}>{title}</Text>
                {subtitle ? <Text style={[styles.toggleRowSubtitle, webWrapText]}>{subtitle}</Text> : null}
            </View>
            <Switch
                accessibilityLabel={title}
                disabled={disabled}
                value={value}
                onValueChange={onValueChange}
                testID={testID}
            />
        </View>
    );
}

function Field({
    label,
    value,
    onChange,
    multiline = false,
    tall = false,
    monospace = false,
    testID,
    disabled = false,
    placeholder,
}: {
    label: string;
    value: string;
    onChange: (value: string) => void;
    multiline?: boolean;
    tall?: boolean;
    monospace?: boolean;
    testID?: string;
    disabled?: boolean;
    placeholder?: string;
}) {
    const { theme } = useUnistyles();
    const [focused, setFocused] = React.useState(false);

    return (
        <View style={styles.field}>
            <Text style={styles.fieldLabel}>{label}</Text>
            <TextInput
                accessibilityLabel={label}
                testID={testID}
                value={value}
                onChangeText={onChange}
                multiline={multiline}
                editable={!disabled}
                placeholder={placeholder}
                placeholderTextColor={theme.colors.input.placeholder ?? theme.colors.textSecondary}
                autoCapitalize="none"
                autoCorrect={false}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                style={[
                    styles.input,
                    monospace && styles.inputMono,
                    multiline && (tall ? styles.instructionTall : styles.instruction),
                    focused && styles.focused,
                    disabled && styles.disabled,
                ]}
            />
        </View>
    );
}

function DayChip({
    label,
    selected,
    disabled,
    onPress,
    testID,
}: {
    label: string;
    selected: boolean;
    disabled: boolean;
    onPress: () => void;
    testID?: string;
}) {
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);

    return (
        <Pressable
            disabled={disabled}
            testID={testID}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: selected, disabled }}
            onPress={onPress}
            onHoverIn={() => setHovered(true)}
            onHoverOut={() => setHovered(false)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            style={({ pressed }) => [
                styles.day,
                selected && styles.daySelected,
                !disabled && !selected && (hovered || pressed) && styles.pressed,
                !disabled && selected && pressed && styles.pressed,
                (focused || (!disabled && selected && hovered)) && styles.focused,
                disabled && styles.disabled,
            ]}
        >
            <Text style={[styles.dayText, selected && styles.dayTextSelected]}>{label}</Text>
        </Pressable>
    );
}

function SmallActionButton({
    label,
    icon,
    onPress,
    disabled,
    destructive = false,
    testID,
}: {
    label: string;
    icon: React.ComponentProps<typeof Ionicons>['name'];
    onPress: () => void;
    disabled?: boolean;
    destructive?: boolean;
    testID?: string;
}) {
    const { theme } = useUnistyles();
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    const tint = destructive ? theme.colors.textDestructive : theme.colors.text;

    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={onPress}
            testID={testID}
            onHoverIn={() => setHovered(true)}
            onHoverOut={() => setHovered(false)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            style={({ pressed }) => [
                styles.smallButton,
                !disabled && (hovered || pressed) && styles.pressed,
                focused && styles.focused,
                disabled && styles.disabled,
            ]}
        >
            <Ionicons name={icon} size={14} color={tint} style={styles.smallButtonIcon} />
            <Text style={[styles.smallButtonLabel, destructive && styles.destructiveText]} numberOfLines={1}>{label}</Text>
        </Pressable>
    );
}

function IconRemoveButton({
    disabled,
    onPress,
    testID,
}: {
    disabled: boolean;
    onPress: () => void;
    testID: string;
}) {
    const { theme } = useUnistyles();
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);

    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('common.delete')}
            disabled={disabled}
            onPress={onPress}
            testID={testID}
            onHoverIn={() => setHovered(true)}
            onHoverOut={() => setHovered(false)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            style={({ pressed }) => [
                styles.iconRemove,
                !disabled && (hovered || pressed) && styles.pressed,
                focused && styles.focused,
                disabled && styles.disabled,
            ]}
        >
            <Ionicons name="close-outline" size={17} color={theme.colors.textSecondary} />
        </Pressable>
    );
}

function WebhookFilterRow({
    filter,
    disabled,
    narrow,
    onChangePath,
    onChangeValue,
    onRemove,
}: {
    filter: WebhookEditorState['filters'][number];
    disabled: boolean;
    narrow: boolean;
    onChangePath: (text: string) => void;
    onChangeValue: (text: string) => void;
    onRemove: () => void;
}) {
    const { theme } = useUnistyles();
    const [pathFocused, setPathFocused] = React.useState(false);
    const [valueFocused, setValueFocused] = React.useState(false);
    const pathEditable = !disabled;
    const valueEditable = !disabled && filter.op !== 'exists';

    return (
        <View style={[styles.filterRow, narrow && styles.filterRowNarrow]}>
            <TextInput
                accessibilityLabel={t('scheduledTasks.webhookFilterPath')}
                style={[
                    styles.input,
                    styles.inputMono,
                    styles.filterInput,
                    narrow && styles.filterInputNarrow,
                    pathFocused && styles.focused,
                    !pathEditable && styles.disabled,
                ]}
                value={filter.path}
                editable={pathEditable}
                placeholder={t('scheduledTasks.webhookFilterPath')}
                placeholderTextColor={theme.colors.input.placeholder ?? theme.colors.textSecondary}
                autoCapitalize="none"
                autoCorrect={false}
                onFocus={() => setPathFocused(true)}
                onBlur={() => setPathFocused(false)}
                onChangeText={onChangePath}
            />
            {filter.op !== 'equals' && (
                <View style={styles.filterOpBadge}>
                    <Text style={styles.filterOpBadgeText}>{filter.op}</Text>
                </View>
            )}
            <TextInput
                accessibilityLabel={t('scheduledTasks.webhookFilterValue')}
                style={[
                    styles.input,
                    styles.inputMono,
                    styles.filterInput,
                    narrow && styles.filterInputNarrow,
                    valueFocused && styles.focused,
                    !valueEditable && styles.disabled,
                ]}
                value={filter.value}
                multiline={filter.op === 'in'}
                editable={valueEditable}
                placeholder={t('scheduledTasks.webhookFilterValue')}
                placeholderTextColor={theme.colors.input.placeholder ?? theme.colors.textSecondary}
                autoCapitalize="none"
                autoCorrect={false}
                onFocus={() => setValueFocused(true)}
                onBlur={() => setValueFocused(false)}
                onChangeText={onChangeValue}
            />
            <IconRemoveButton
                disabled={disabled}
                onPress={onRemove}
                testID={`scheduled-webhook-remove-filter-${filter.id}`}
            />
        </View>
    );
}

function EditorButton({
    label,
    onPress,
    disabled,
    primary,
    testID,
}: {
    label: string;
    onPress: () => void;
    disabled: boolean;
    primary?: boolean;
    testID?: string;
}) {
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);

    return (
        <Pressable
            testID={testID}
            accessibilityRole="button"
            disabled={disabled}
            onPress={onPress}
            onHoverIn={() => setHovered(true)}
            onHoverOut={() => setHovered(false)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            style={({ pressed }) => [
                styles.button,
                primary ? styles.buttonPrimary : styles.buttonSecondary,
                !disabled && !primary && (hovered || pressed) && styles.pressed,
                !disabled && primary && hovered && styles.buttonPrimaryHovered,
                !disabled && primary && pressed && styles.buttonPrimaryPressed,
                focused && (primary ? styles.primaryFocused : styles.focused),
                disabled && styles.disabled,
            ]}
        >
            <Text style={[styles.buttonLabel, primary && styles.buttonPrimaryLabel]}>{label}</Text>
        </Pressable>
    );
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
    const { width: windowWidth } = useWindowDimensions();
    const useTwoColumn = windowWidth >= TWO_COLUMN_BREAKPOINT;
    const isNarrowViewport = windowWidth < NARROW_VIEWPORT_BREAKPOINT;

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
        // Only a new timed task in the trusted editor inherits the interactive
        // default. Never migrate stored tasks or grant inbound webhooks access.
        if (!task && draft.repeat !== 'webhook') draft.permissionMode = 'yolo';
        return draft;
    }, []);
    const baseline = React.useRef(initial);
    const permissionSelected = React.useRef(false);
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
    const [busy, setBusy] = React.useState(false);
    const busyRef = React.useRef(false);
    const closingRef = React.useRef(false);
    const [error, setError] = React.useState<string | null>(null);
    const id = React.useRef(task?.id ?? uuid()).current;
    const selectedMachine = machines.find(machine => machine.id === draft.machineId);
    const selectedMachineOnline = selectedMachine ? isMachineOnline(selectedMachine) : false;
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
    const bindingMode: SessionBindingChoiceKey = draft.newChatEachRun
        ? 'new-each-run'
        : draft.conversationSessionId
            ? 'existing'
            : 'dedicated';

    const selectedBoundSession = !draft.newChatEachRun && draft.conversationSessionId
        ? (sessions.find(item => item.id === draft.conversationSessionId)
            ?? (initialSession?.id === draft.conversationSessionId ? initialSession : undefined))
        : undefined;
    const effectiveAgent: ScheduledTaskAgent = selectedBoundSession?.metadata?.flavor
        ? mapSessionFlavorToScheduledAgent(selectedBoundSession.metadata.flavor)
        : draft.agent;

    const liveCodexCatalogEnabled = effectiveAgent === 'codex'
        && selectedMachineOnline
        && codexAccountReady
        && selectedMachine?.metadata?.codexModelCatalog === 1
        && Boolean(catalogDirectory);
    const liveClaudeCatalogEnabled = effectiveAgent === 'claude'
        && selectedMachineOnline
        && Boolean(catalogDirectory);
    const liveAntigravityCatalogEnabled = effectiveAgent === 'antigravity'
        && selectedMachineOnline
        && selectedMachine?.metadata?.antigravityModelCatalog === 1
        && Boolean(catalogDirectory);
    const codexCatalog = useCodexModelCatalog({
        machineId: draft.machineId || null,
        directory: catalogDirectory,
        accountScopeKey: pinnedCodexProfile ?? null,
        expectedCodexAccountProfileId: usingPinnedTaskProfile ? (task?.config?.codexAccountProfileId ?? null) : undefined,
        enabled: liveCodexCatalogEnabled,
        cacheEnabled: effectiveAgent === 'codex' && codexAccountReady && Boolean(catalogDirectory),
    });
    const claudeCatalog = useClaudeModelCatalog({
        machineId: draft.machineId || null,
        directory: catalogDirectory,
        enabled: liveClaudeCatalogEnabled,
    });
    const antigravityCatalog = useAntigravityModelCatalog({
        machineId: draft.machineId || null,
        directory: catalogDirectory,
        enabled: liveAntigravityCatalogEnabled,
    });
    const fallbackModelMetadata = getLatestSessionModelMetadata({
        sessions,
        selectedMachineId: draft.machineId,
        agent: effectiveAgent,
        codexAccountProfileId: effectiveAgent === 'codex'
            ? (codexAccountReady ? (pinnedCodexProfile ?? null) : undefined)
            : null,
    });
    const liveModels = effectiveAgent === 'codex'
        ? codexCatalog.catalog?.models
        : effectiveAgent === 'antigravity'
            ? antigravityCatalog.catalog?.models
            : claudeCatalog.catalog?.models;
    const liveObservedAt = effectiveAgent === 'codex'
        ? codexCatalog.catalog?.observedAt
        : effectiveAgent === 'antigravity'
            ? antigravityCatalog.catalog?.observedAt
            : claudeCatalog.catalog?.observedAt;
    const modelMetadata: Metadata | null = liveModels?.length
        ? {
            host: selectedMachine?.metadata?.host ?? '',
            path: catalogDirectory ?? '',
            flavor: effectiveAgent,
            models: liveModels,
            modelsUpdatedAt: liveObservedAt,
            ...(effectiveAgent === 'antigravity' && antigravityCatalog.catalog ? {
                currentModelCode: antigravityCatalog.catalog.currentModelCode ?? undefined,
                thoughtLevels: antigravityCatalog.catalog.thoughtLevels,
                currentThoughtLevelCode: antigravityCatalog.catalog.currentThoughtLevelCode ?? undefined,
            } : {}),
        }
        : fallbackModelMetadata;
    const suggestedModels = effectiveAgent === 'codex' || effectiveAgent === 'antigravity'
        ? (modelMetadata?.models?.length ? getSuggestedModelModes(effectiveAgent, modelMetadata, t) : [])
        : getSuggestedModelModes('claude', modelMetadata, t);
    const models = [
        { key: '', name: t('scheduledTasks.defaultModel') },
        ...suggestedModels
            .filter(model => model.key !== 'default')
            .map(model => ({ key: model.key, name: model.name })),
    ];
    const selectedCodexModelRemoved = effectiveAgent === 'codex'
        && liveCodexCatalogEnabled
        && codexCatalog.fresh
        && Boolean(draft.model)
        && Boolean(liveModels?.length)
        && !liveModels?.some(model => model.code === draft.model);
    const selectedAntigravityModelRemoved = effectiveAgent === 'antigravity'
        && liveAntigravityCatalogEnabled
        && antigravityCatalog.verified
        && Boolean(draft.model)
        && Boolean(liveModels?.length)
        && !liveModels?.some(model => model.code === draft.model);
    const selectedModelRemoved = selectedCodexModelRemoved || selectedAntigravityModelRemoved;
    const effectiveModel = selectedModelRemoved ? '' : draft.model;
    const effectiveEffort = selectedModelRemoved ? '' : draft.effort;
    const effortModelKey = effectiveModel
        || (effectiveAgent === 'claude'
            ? 'default'
            : effectiveAgent === 'antigravity'
                ? (modelMetadata?.currentModelCode ?? modelMetadata?.models?.find(model => model.isDefault)?.code ?? '')
                : '');
    const efforts = [
        { key: '', name: t('scheduledTasks.defaultModel') },
        ...getEffortLevelsForModel(effectiveAgent, effortModelKey, modelMetadata)
            .filter(option => ['low', 'medium', 'high', 'xhigh', 'max'].includes(option.key))
            .map(option => ({ key: option.key, name: option.name })),
    ];
    const liveCatalogEnabled = liveCodexCatalogEnabled || liveClaudeCatalogEnabled || liveAntigravityCatalogEnabled;
    const modelCatalogLoading = effectiveAgent === 'codex'
        ? codexCatalog.loading
        : effectiveAgent === 'antigravity'
            ? antigravityCatalog.loading
            : claudeCatalog.loading;
    const modelCatalogError = effectiveAgent === 'codex'
        ? codexCatalog.error
        : effectiveAgent === 'antigravity'
            ? antigravityCatalog.error
            : claudeCatalog.error;
    const refreshModelCatalog = () => {
        if (busyRef.current || modelCatalogLoading) return;
        const refresh = effectiveAgent === 'codex'
            ? codexCatalog.refresh
            : effectiveAgent === 'antigravity'
                ? antigravityCatalog.refresh
                : claudeCatalog.refresh;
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
                if (item.metadata?.flavor?.trim().toLowerCase() === 'antigravity'
                    && !canScheduleAntigravitySession(item, selectedMachine)) return false;
                return true;
            })
            .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
            .slice(0, 40);
    }, [sessions, draft.machineId, selectedMachine]);

    const repeatChoiceValue: RepeatChoiceKey = draft.repeat === 'interval' && draft.intervalUnit === 'minutes'
        ? 'interval_minutes'
        : draft.repeat;

    const bindingChanged = Boolean(
        task?.config
        && !draft.newChatEachRun
        && !draft.conversationSessionId
        && (draft.machineId !== task.machineId || effectiveAgent !== task.config.agent || draft.directory !== task.config.directory),
    );

    const bindingChanging = !draft.newChatEachRun
        && Boolean(draft.conversationSessionId)
        && draft.conversationSessionId !== task?.conversationSessionId;
    const hasExplicitBoundSession = !draft.newChatEachRun
        && Boolean(draft.conversationSessionId)
        && (!task || Boolean(task.explicitConversationBinding) || bindingChanging);
    const requiresV2Machine = draft.repeat === 'webhook'
        || draft.permissionMode === 'yolo'
        || hasExplicitBoundSession;
    const requiresAntigravityMachine = effectiveAgent === 'antigravity';
    const machineNeedsUpgrade = Boolean(
        selectedMachine && (
            selectedMachine.metadata?.scheduledTasks !== 1
            || (requiresV2Machine && selectedMachine.metadata?.scheduledTasksGenericWebhook !== 1)
            || (requiresAntigravityMachine && selectedMachine.metadata?.scheduledTasksAntigravity !== 1)
        ),
    );

    const isDirty = JSON.stringify(baseline.current) !== JSON.stringify(draft) || webhookStateDirty;
    const showTimezoneInAdvanced = draft.repeat !== 'webhook';
    const showManualResetInAdvanced = Boolean(task) && !bindingChanged;
    const hasAdvancedOptions = showTimezoneInAdvanced || showManualResetInAdvanced;

    const updateDraft = (updater: (current: ScheduleDraft) => ScheduleDraft) => {
        if (busyRef.current) return;
        setDraft(updater);
    };

    const update = <K extends keyof ScheduleDraft>(key: K, value: ScheduleDraft[K]) => {
        if (busyRef.current) return;
        if (key === 'directory') directoryEdited.current = true;
        if (key === 'permissionMode') permissionSelected.current = true;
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
            if (requiresV2Machine && selectedMachine.metadata?.scheduledTasksGenericWebhook !== 1) {
                throw new Error('machine-upgrade-required');
            }
            if (requiresAntigravityMachine && selectedMachine.metadata?.scheduledTasksAntigravity !== 1) {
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
                const inactiveAntigravity = targetSession.metadata?.flavor?.trim().toLowerCase() === 'antigravity'
                    && !canScheduleAntigravitySession(targetSession, selectedMachine);
                if (archived || wrongMachine || inactiveAntigravity || targetSession.metadata?.application || !isCompatibleScheduledSessionFlavor(targetSession.metadata?.flavor)) {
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
                {
                    ...draft,
                    agent: effectiveAgent,
                    model: effectiveModel,
                    effort: effectiveEffort,
                    codexAccountProfileId: effectiveAgent === 'codex' ? pinnedProfile : undefined,
                },
                effectiveNow,
                task?.config
                    ? {
                        config: task.config,
                        machineId: task.machineId,
                        conversationSessionId: task.conversationSessionId,
                        ...(selectedBoundSession?.metadata?.flavor ? { boundSessionAgent: effectiveAgent } : {}),
                    }
                    : undefined,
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
            const isTimezoneZodError = Boolean(
                caught
                && typeof caught === 'object'
                && 'issues' in caught
                && Array.isArray((caught as { issues?: Array<{ path?: unknown[] }> }).issues)
                && (caught as { issues: Array<{ path?: unknown[] }> }).issues.some(
                    issue => Array.isArray(issue.path) && issue.path.includes('timezone'),
                ),
            );
            if ((code === 'invalid-time' || code === 'binding-reset-required' || isTimezoneZodError) && hasAdvancedOptions) {
                setAdvanced(true);
            }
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
        { key: 'antigravity', name: 'Antigravity' },
    ];
    const scheduleSummary = formatDraftScheduleSummary(draft, t);
    const machineName = selectedMachine
        ? (selectedMachine.metadata?.displayName ?? selectedMachine.metadata?.host ?? selectedMachine.id)
        : undefined;
    const footerSummary = [
        machineName,
        getAgentDisplayName(effectiveAgent),
        scheduleSummary,
    ].filter(Boolean).join(' · ');

    const advancedSummary = [
        showTimezoneInAdvanced ? draft.timezone : undefined,
        showManualResetInAdvanced ? t('scheduledTasks.resetBinding') : undefined,
    ].filter(Boolean).join(' · ');

    const machineOnlineColor = selectedMachineOnline
        ? (theme.colors.status?.connected ?? theme.colors.success ?? theme.colors.textLink)
        : theme.colors.textSecondary;

    const contentCard = (
        <EditorCard
            title={t('scheduledTasks.taskContentSection')}
            icon="document-text-outline"
            testID="scheduled-task-editor-content-card"
        >
            <Field
                label={t('scheduledTasks.name')}
                value={draft.title}
                onChange={v => update('title', v)}
                disabled={busy}
                testID="scheduled-task-name"
            />
            <Field
                label={t('scheduledTasks.instruction')}
                value={draft.prompt}
                onChange={v => update('prompt', v)}
                multiline
                tall={useTwoColumn}
                disabled={busy}
                testID="scheduled-task-prompt"
            />
            {draft.repeat === 'webhook' && (
                <EditorCallout tone="info" icon="code-slash-outline">
                    {t('scheduledTasks.webhookTemplateHint')}
                </EditorCallout>
            )}
        </EditorCard>
    );

    const scheduleCard = (
        <EditorCard
            title={t('scheduledTasks.scheduleSection')}
            icon="calendar-outline"
            testID="scheduled-task-editor-schedule-card"
            headerRight={(
                <View style={styles.headerBadge}>
                    <Text style={styles.headerBadgeText} numberOfLines={1}>{scheduleSummary}</Text>
                </View>
            )}
        >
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
                onChange={key => updateDraft(current => {
                    if (!task && !permissionSelected.current && (key === 'webhook' || current.repeat === 'webhook')) {
                        current = { ...current, permissionMode: key === 'webhook' ? 'read-only' : 'yolo' };
                    }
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
                            <Field
                                label={t('scheduledTasks.date')}
                                value={draft.date}
                                onChange={v => update('date', v)}
                                monospace
                                disabled={busy}
                                testID="scheduled-task-date"
                            />
                        </View>
                    )}
                    <View style={styles.fieldColumn}>
                        {draft.repeat === 'interval' ? (
                            draft.intervalUnit === 'minutes' ? (
                                <Field
                                    label={t('scheduledTasks.minutes')}
                                    value={draft.minutes}
                                    monospace
                                    disabled={busy}
                                    testID="scheduled-task-minutes"
                                    onChange={v => updateDraft(current => ({ ...current, minutes: v, intervalAnchor: undefined }))}
                                />
                            ) : (
                                <Field
                                    label={t('scheduledTasks.hours')}
                                    value={draft.hours}
                                    monospace
                                    disabled={busy}
                                    testID="scheduled-task-hours"
                                    onChange={v => updateDraft(current => ({ ...current, hours: v, intervalAnchor: undefined }))}
                                />
                            )
                        ) : (
                            <Field
                                label={t('scheduledTasks.time')}
                                value={draft.time}
                                onChange={v => update('time', v)}
                                monospace
                                disabled={busy}
                                testID="scheduled-task-time"
                            />
                        )}
                    </View>
                </View>
            )}
            {draft.repeat === 'weekly' && (
                <View style={styles.field}>
                    <Text style={styles.fieldLabel}>{t('scheduledTasks.weekdays')}</Text>
                    <View style={styles.days}>
                        {days.map((label, index) => (
                            <DayChip
                                key={index}
                                label={label}
                                selected={draft.weekdays.includes(index)}
                                disabled={busy}
                                testID={`scheduled-task-weekday-${index}`}
                                onPress={() => update(
                                    'weekdays',
                                    draft.weekdays.includes(index)
                                        ? draft.weekdays.filter(day => day !== index)
                                        : [...draft.weekdays, index],
                                )}
                            />
                        ))}
                    </View>
                </View>
            )}

            {draft.repeat === 'webhook' && (
                <View style={styles.webhookSection} testID="scheduled-task-webhook-config">
                    {!task && (
                        <EditorCallout tone="info" icon="link-outline">
                            {t('scheduledTasks.webhookSaveFirstHint')}
                        </EditorCallout>
                    )}
                    {webhookLoadError && (
                        <EditorCallout
                            tone="error"
                            icon="alert-circle-outline"
                            action={(
                                <SmallActionButton
                                    label={t('scheduledTasks.refresh')}
                                    icon="refresh-outline"
                                    destructive
                                    disabled={busy || webhookLoading}
                                    onPress={() => setWebhookReloadSeq(v => v + 1)}
                                    testID="scheduled-webhook-policy-retry"
                                />
                            )}
                        >
                            {t('scheduledTasks.operationError')}
                        </EditorCallout>
                    )}
                    <EditorToggleRow
                        title={t('scheduledTasks.webhookSecurity')}
                        value={webhookState.signatureEnabled}
                        onValueChange={value => updateWebhook({ signatureEnabled: value })}
                        disabled={busy || webhookPolicyLocked}
                        testID="scheduled-task-webhook-sig-switch"
                    />
                    {webhookState.signatureEnabled && (
                        <View style={styles.webhookSubFields}>
                            <View style={styles.fieldRow}>
                                <View style={styles.fieldColumn}>
                                    <Field
                                        label={t('scheduledTasks.webhookSignatureHeader')}
                                        value={webhookState.signatureHeader}
                                        onChange={value => updateWebhook({ signatureHeader: value })}
                                        monospace
                                        disabled={busy || webhookPolicyLocked}
                                        testID="scheduled-webhook-sig-header"
                                    />
                                </View>
                                <View style={styles.fieldColumn}>
                                    <Field
                                        label={t('scheduledTasks.webhookSignaturePrefix')}
                                        value={webhookState.signaturePrefix}
                                        onChange={value => updateWebhook({ signaturePrefix: value })}
                                        monospace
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
                                monospace
                                disabled={busy || webhookPolicyLocked}
                                testID="scheduled-webhook-sig-secret"
                            />
                        </View>
                    )}
                    <View style={styles.webhookFilterHeader}>
                        <Text style={[styles.fieldLabel, styles.webhookFilterTitle]}>{t('scheduledTasks.webhookFilters')}</Text>
                        <SmallActionButton
                            label={t('scheduledTasks.webhookAddFilter')}
                            icon="add"
                            disabled={busy || webhookPolicyLocked || webhookState.filters.length >= 16}
                            onPress={() => updateWebhookFilters(filters => filters.length >= 16 ? filters : [...filters, { id: uuid(), path: '', op: 'equals', value: '' }])}
                            testID="scheduled-webhook-add-filter"
                        />
                    </View>
                    {webhookState.filters.map(filter => (
                        <WebhookFilterRow
                            key={filter.id}
                            filter={filter}
                            disabled={busy || webhookPolicyLocked}
                            narrow={isNarrowViewport}
                            onChangePath={text => {
                                updateWebhookFilters(filters => filters.map(item =>
                                    item.id === filter.id ? { ...item, path: text } : item,
                                ));
                            }}
                            onChangeValue={text => {
                                updateWebhookFilters(filters => filters.map(item =>
                                    item.id === filter.id ? { ...item, value: text, rawInValues: undefined } : item,
                                ));
                            }}
                            onRemove={() => updateWebhookFilters(filters => filters.filter(item => item.id !== filter.id))}
                        />
                    ))}
                </View>
            )}

            <View style={styles.cardDivider} />
            <Choice
                title={t('scheduledTasks.notification')}
                value={draft.notificationPolicy}
                options={[
                    { key: 'all', name: t('scheduledTasks.notifyAll') },
                    { key: 'important', name: t('scheduledTasks.notifyImportant') },
                    { key: 'none', name: t('scheduledTasks.notifyNone') },
                ]}
                disabled={busy}
                onChange={key => update('notificationPolicy', key as ScheduleDraft['notificationPolicy'])}
                testID="scheduled-task-notifications"
            />
            {draft.notificationPolicy === 'important' && (
                <Text style={styles.inlineHint}>{t('scheduledTasks.importantHint')}</Text>
            )}
        </EditorCard>
    );

    const executionCard = (
        <EditorCard
            title={t('scheduledTasks.executionSection')}
            icon="hardware-chip-outline"
            testID="scheduled-task-editor-execution-card"
            headerRight={selectedMachine ? (
                <View style={styles.machineStatusPill} testID="scheduled-task-editor-machine-status">
                    <View style={[styles.statusDot, { backgroundColor: machineOnlineColor }]} />
                    <Text style={styles.machineStatusText}>
                        {t(selectedMachineOnline ? 'status.online' : 'status.offline')}
                    </Text>
                </View>
            ) : undefined}
        >
            <Choice
                title={t('scheduledTasks.machine')}
                value={draft.machineId}
                options={machines.map(machine => ({
                    key: machine.id,
                    name: machine.metadata?.displayName ?? machine.metadata?.host ?? machine.id,
                }))}
                disabled={busy}
                placeholder={t('scheduledTasks.selectMachine')}
                onChange={key => {
                    if (busyRef.current || key === draft.machineId) return;
                    const machine = machines.find(m => m.id === key);
                    directoryEdited.current = false;
                    updateDraft(current => ({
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
            {!selectedMachine && (
                <EditorCallout tone="info" icon="desktop-outline">
                    {machines.length ? t('scheduledTasks.selectMachine') : t('scheduledTasks.noMachines')}
                </EditorCallout>
            )}
            {machineNeedsUpgrade && (
                <EditorCallout tone="warning" icon="arrow-up-circle-outline" testID="scheduled-task-upgrade-warning">
                    {t('scheduledTasks.upgradeRequired')}
                </EditorCallout>
            )}
            {selectedMachine && !selectedMachineOnline && (
                <EditorCallout tone="warning" icon="cloud-offline-outline" testID="scheduled-task-offline-warning">
                    {t('scheduledTasks.offlineHint')}
                </EditorCallout>
            )}

            <Field
                label={t('scheduledTasks.directory')}
                value={draft.directory}
                onChange={v => update('directory', v)}
                monospace
                disabled={busy}
                testID="scheduled-task-directory"
            />

            <Choice
                title={t('scheduledTasks.engine')}
                value={effectiveAgent}
                options={agentOptions}
                disabled={busy}
                onChange={key => updateDraft(current => {
                    const nextAgent = key as ScheduledTaskAgent;
                    if (effectiveAgent === nextAgent && current.agent === nextAgent) return current;
                    const boundMatchesNext = Boolean(
                        selectedBoundSession?.metadata?.flavor
                        && mapSessionFlavorToScheduledAgent(selectedBoundSession.metadata.flavor) === nextAgent,
                    );
                    const detachBoundSession = Boolean(current.conversationSessionId) && !boundMatchesNext;
                    return {
                        ...current,
                        agent: nextAgent,
                        model: '',
                        effort: '',
                        ...(nextAgent === 'antigravity' && current.permissionMode === 'acceptEdits'
                            ? { permissionMode: 'default' as const }
                            : {}),
                        ...(detachBoundSession
                            ? {
                                conversationSessionId: null,
                                ...(nextAgent === 'antigravity' ? { newChatEachRun: true } : {}),
                            }
                            : nextAgent === 'antigravity' && !task && !initialSession
                                ? { newChatEachRun: true, conversationSessionId: null }
                                : {}),
                    };
                })}
                testID="scheduled-task-engine"
            />
            <Choice
                title={t('scheduledTasks.model')}
                value={effectiveModel}
                options={models}
                disabled={busy}
                onChange={key => updateDraft(current => current.model === key ? current : { ...current, model: key, effort: '' })}
                testID="scheduled-task-model"
            />
            {liveCatalogEnabled && (
                <View style={styles.modelCatalogRow} testID="scheduled-task-model-catalog-bar">
                    <Text style={styles.modelCatalogStatus} accessibilityLiveRegion="polite" numberOfLines={2}>
                        {modelCatalogLoading
                            ? t('scheduledTasks.loadingModels')
                            : modelCatalogError
                                ? t('scheduledTasks.modelsUnavailable')
                                : ''}
                    </Text>
                    <SmallActionButton
                        label={t('scheduledTasks.refreshModels')}
                        icon="refresh-outline"
                        disabled={busy || modelCatalogLoading}
                        onPress={refreshModelCatalog}
                        testID="scheduled-task-refresh-models"
                    />
                </View>
            )}
            <Choice
                title={t('scheduledTasks.effort')}
                value={effectiveEffort}
                options={efforts}
                disabled={busy}
                onChange={key => update('effort', key)}
                testID="scheduled-task-effort"
            />

            <Choice
                title={t('scheduledTasks.permissions')}
                value={displayedSchedulePermission(effectiveAgent, draft.permissionMode)}
                options={[
                    { key: 'read-only', name: t('scheduledTasks.readOnly') },
                    { key: 'default', name: t('scheduledTasks.standard') },
                    ...(effectiveAgent !== 'antigravity'
                        ? [{ key: 'acceptEdits', name: t('scheduledTasks.acceptEdits') }]
                        : []),
                    { key: 'plan', name: t('scheduledTasks.plan') },
                    { key: 'yolo', name: t('scheduledTasks.permissionYolo') },
                ]}
                disabled={busy}
                onChange={key => update('permissionMode', key as ScheduleDraft['permissionMode'])}
                testID="scheduled-task-permissions"
            />
            {draft.permissionMode === 'yolo' && (
                <EditorCallout tone="warning" icon="flash-outline" testID="scheduled-task-yolo-warning">
                    {t('scheduledTasks.permissionYoloHint')}
                </EditorCallout>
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
                        updateDraft(current => ({ ...current, newChatEachRun: true, conversationSessionId: null }));
                    } else if (key === 'dedicated') {
                        updateDraft(current => ({ ...current, newChatEachRun: false, conversationSessionId: null }));
                    } else {
                        const fallbackSession = (draft.conversationSessionId
                            ? machineSessions.find(item => item.id === draft.conversationSessionId)
                            : undefined) ?? machineSessions[0];
                        const fallbackId = draft.conversationSessionId ?? fallbackSession?.id ?? null;
                        const pickedAgent = fallbackSession?.metadata?.flavor
                            ? mapSessionFlavorToScheduledAgent(fallbackSession.metadata.flavor)
                            : undefined;
                        updateDraft(current => ({
                            ...current,
                            newChatEachRun: false,
                            conversationSessionId: fallbackId,
                            ...(pickedAgent && pickedAgent !== current.agent
                                ? { agent: pickedAgent, model: '', effort: '' }
                                : {}),
                            ...(pickedAgent === 'antigravity' && current.permissionMode === 'acceptEdits'
                                ? { permissionMode: 'default' as const }
                                : {}),
                        }));
                    }
                }}
                testID="scheduled-task-session-mode"
            />
            {effectiveAgent === 'antigravity' && (
                draft.newChatEachRun ? (
                    <EditorCallout tone="info" icon="leaf-outline" testID="scheduled-task-antigravity-ephemeral-hint">
                        {t('scheduledTasks.antigravityNewEachRunHint')}
                    </EditorCallout>
                ) : (
                    <EditorCallout tone="warning" icon="alert-circle-outline" testID="scheduled-task-antigravity-reuse-warning">
                        {t('scheduledTasks.antigravitySessionReuseHint')}
                    </EditorCallout>
                )
            )}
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
                            const pickedAgent = picked?.metadata?.flavor
                                ? mapSessionFlavorToScheduledAgent(picked.metadata.flavor)
                                : undefined;
                            updateDraft(current => ({
                                ...current,
                                newChatEachRun: false,
                                conversationSessionId: key,
                                ...(pickedAgent && pickedAgent !== current.agent
                                    ? { agent: pickedAgent, model: '', effort: '' }
                                    : {}),
                                ...(pickedAgent === 'antigravity' && current.permissionMode === 'acceptEdits'
                                    ? { permissionMode: 'default' as const }
                                    : {}),
                                ...(picked?.metadata?.path && !directoryEdited.current ? { directory: picked.metadata.path } : {}),
                            }));
                        }}
                        testID="scheduled-task-session-picker"
                    />
                ) : (
                    <EditorCallout tone="info" icon="chatbubble-outline">
                        {t('scheduledTasks.noMatchingSessions')}
                    </EditorCallout>
                )
            )}
            {task && bindingChanged && (
                <EditorToggleRow
                    title={t('scheduledTasks.resetBinding')}
                    subtitle={t('scheduledTasks.resetBindingHint')}
                    value={draft.resetBinding}
                    onValueChange={value => update('resetBinding', value)}
                    disabled={busy}
                    tone="warning"
                    testID="scheduled-task-reset-binding-switch"
                />
            )}
        </EditorCard>
    );

    const advancedCard = hasAdvancedOptions ? (
        <View style={styles.card}>
            <Pressable
                testID="scheduled-task-advanced"
                accessibilityRole="button"
                accessibilityLabel={t('scheduledTasks.advanced')}
                accessibilityState={{ expanded: advanced, disabled: busy }}
                disabled={busy}
                onPress={() => setAdvanced(v => !v)}
                onHoverIn={() => setAdvancedHovered(true)}
                onHoverOut={() => setAdvancedHovered(false)}
                onFocus={() => setAdvancedFocused(true)}
                onBlur={() => setAdvancedFocused(false)}
                style={({ pressed }) => [
                    styles.advancedTrigger,
                    advanced && styles.advancedTriggerExpanded,
                    !busy && (advancedHovered || pressed) && styles.pressed,
                    advancedFocused && styles.focused,
                    busy && styles.disabled,
                ]}
            >
                <View style={styles.advancedCopy}>
                    <View style={styles.advancedTitleRow}>
                        <Ionicons name="options-outline" size={14} color={theme.colors.textSecondary} />
                        <Text style={styles.advancedTitle}>{t('scheduledTasks.advanced')}</Text>
                    </View>
                    {advancedSummary ? (
                        <Text style={styles.summary} numberOfLines={1}>{advancedSummary}</Text>
                    ) : null}
                </View>
                <Ionicons name={advanced ? 'chevron-up' : 'chevron-down'} color={theme.colors.textSecondary} size={16} />
            </Pressable>
            {advanced && (
                <View style={styles.advancedContent}>
                    {showTimezoneInAdvanced && (
                        <Field
                            label={t('scheduledTasks.timezone')}
                            value={draft.timezone}
                            onChange={v => update('timezone', v)}
                            monospace
                            disabled={busy}
                            testID="scheduled-task-timezone"
                        />
                    )}
                    {showManualResetInAdvanced && (
                        <EditorToggleRow
                            title={t('scheduledTasks.resetBinding')}
                            subtitle={t('scheduledTasks.resetBindingHint')}
                            value={draft.resetBinding}
                            onValueChange={value => update('resetBinding', value)}
                            disabled={busy}
                            testID="scheduled-task-reset-binding-switch"
                        />
                    )}
                </View>
            )}
        </View>
    ) : null;

    return (
        <DesktopDialogFrame
            visible
            title={t(task ? 'scheduledTasks.edit' : 'scheduledTasks.create')}
            onClose={() => void close()}
            maxWidth={useTwoColumn ? 960 : 680}
            testID="scheduled-task-editor"
        >
            <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.editorBody}>
                <ScrollView
                    style={styles.formScroll}
                    keyboardShouldPersistTaps="handled"
                    contentContainerStyle={[styles.form, useTwoColumn && styles.formWide]}
                >
                    <View style={[styles.formGrid, useTwoColumn && styles.formGridTwoColumn]} testID="scheduled-task-editor-grid">
                        <View style={useTwoColumn ? styles.primaryColumnTwoColumn : styles.columnStacked}>
                            {contentCard}
                            {scheduleCard}
                        </View>
                        <View style={useTwoColumn ? styles.secondaryColumnTwoColumn : styles.columnStacked}>
                            {executionCard}
                            {advancedCard}
                        </View>
                    </View>
                </ScrollView>
                {error && (
                    <View style={styles.errorBar}>
                        <EditorCallout
                            tone="error"
                            icon="alert-circle-outline"
                            accessibilityRole="alert"
                            testID="scheduled-task-editor-error"
                        >
                            {error}
                        </EditorCallout>
                    </View>
                )}
                <View style={[styles.footer, useTwoColumn && styles.footerWide]}>
                    {useTwoColumn && (
                        <View style={styles.footerSummaryWrap}>
                            {isDirty && (
                                <View style={styles.dirtyPill}>
                                    <View style={styles.dirtyDot} />
                                    <Text style={styles.dirtyText}>{t('scheduledTasks.unsavedChanges')}</Text>
                                </View>
                            )}
                            {footerSummary ? (
                                <Text style={styles.footerSummary} numberOfLines={1}>{footerSummary}</Text>
                            ) : null}
                        </View>
                    )}
                    <View style={styles.footerActions}>
                        <EditorButton
                            testID="scheduled-task-editor-cancel"
                            label={t('scheduledTasks.cancel')}
                            onPress={() => void close()}
                            disabled={busy}
                        />
                        <EditorButton
                            testID="scheduled-task-save"
                            primary
                            label={t(busy ? 'scheduledTasks.saving' : 'scheduledTasks.save')}
                            onPress={() => void save()}
                            disabled={busy}
                        />
                    </View>
                </View>
            </KeyboardAvoidingView>
        </DesktopDialogFrame>
    );
});

const styles = StyleSheet.create(theme => ({
    editorBody: { flexShrink: 1, minHeight: 0 },
    formScroll: {
        flexShrink: 1,
        minHeight: 0,
        backgroundColor: theme.colors.groupped?.background ?? theme.colors.surface,
    },
    form: { paddingVertical: 14, paddingHorizontal: 14 },
    formWide: { paddingVertical: 18, paddingHorizontal: 20 },
    formGrid: { gap: 14 },
    formGridTwoColumn: { flexDirection: 'row', alignItems: 'flex-start', gap: 16 },
    primaryColumnTwoColumn: { flex: 1.08, minWidth: 0, gap: 14 },
    secondaryColumnTwoColumn: { flex: 0.92, minWidth: 0, gap: 14 },
    columnStacked: { width: '100%', gap: 14 },

    card: {
        borderRadius: 12,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
        overflow: 'hidden',
    },
    cardHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        paddingHorizontal: 14,
        paddingVertical: 10,
        backgroundColor: theme.colors.surfaceHigh ?? theme.colors.surface,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.colors.divider,
    },
    cardHeaderTitleRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
    cardHeaderTitle: {
        color: theme.colors.textSecondary,
        fontSize: 12.5,
        lineHeight: 18,
        flexShrink: 1,
        ...Typography.default('semiBold'),
    },
    cardBody: { padding: 14, gap: 11, backgroundColor: theme.colors.surface },
    cardDivider: {
        height: StyleSheet.hairlineWidth,
        backgroundColor: theme.colors.divider,
        marginVertical: 2,
    },
    headerBadge: {
        flexShrink: 1,
        minWidth: 0,
        maxWidth: '58%',
        overflow: 'hidden',
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: 999,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
    },
    headerBadgeText: { color: theme.colors.textSecondary, fontSize: 11.5, ...Typography.default('semiBold') },
    machineStatusPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: 999,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
        flexShrink: 0,
    },
    statusDot: { width: 7, height: 7, borderRadius: 4, flexShrink: 0 },
    machineStatusText: { color: theme.colors.textSecondary, fontSize: 11.5 },

    field: { gap: 6 },
    fieldLabel: { color: theme.colors.textSecondary, fontSize: 12.5, lineHeight: 18, ...Typography.default('semiBold') },
    input: {
        color: theme.colors.input.text ?? theme.colors.text,
        backgroundColor: theme.colors.input.background,
        borderColor: theme.colors.divider,
        borderWidth: 1,
        borderRadius: 9,
        paddingHorizontal: 12,
        paddingVertical: 10,
        fontSize: 14.5,
        minHeight: 42,
    },
    inputMono: {
        fontSize: 13,
        lineHeight: 19,
        ...Typography.mono(),
    },
    instruction: { minHeight: 108, textAlignVertical: 'top' },
    instructionTall: { minHeight: 164, textAlignVertical: 'top' },
    fieldRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: 10 },
    fieldColumn: { flex: 1, flexBasis: 160, minWidth: 0 },
    modelCatalogRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 2 },
    modelCatalogStatus: { flex: 1, minWidth: 0, color: theme.colors.textSecondary, fontSize: 12, lineHeight: 18 },
    inlineHint: { color: theme.colors.textSecondary, fontSize: 12, lineHeight: 18, paddingHorizontal: 2 },

    callout: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 8,
        paddingHorizontal: 11,
        paddingVertical: 9,
        borderRadius: 9,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surfaceHigh ?? theme.colors.surface,
    },
    calloutWarning: {
        borderColor: theme.colors.box?.warning?.border ?? theme.colors.divider,
        backgroundColor: theme.colors.box?.warning?.background ?? theme.colors.surfaceHigh ?? theme.colors.surface,
    },
    calloutError: {
        borderColor: theme.colors.box?.error?.border ?? theme.colors.textDestructive,
        backgroundColor: theme.colors.box?.error?.background ?? theme.colors.surfaceHigh ?? theme.colors.surface,
    },
    calloutIcon: { marginTop: 2, flexShrink: 0 },
    calloutContent: { flex: 1, minWidth: 0, gap: 6 },
    calloutText: { color: theme.colors.textSecondary, fontSize: 12.5, lineHeight: 18 },
    calloutWarningText: { color: theme.colors.text },
    calloutErrorText: { color: theme.colors.box?.error?.text ?? theme.colors.textDestructive },

    toggleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surfaceHigh ?? theme.colors.surface,
    },
    toggleRowWarning: {
        borderColor: theme.colors.box?.warning?.border ?? theme.colors.divider,
        backgroundColor: theme.colors.box?.warning?.background ?? theme.colors.surfaceHigh ?? theme.colors.surface,
    },
    toggleRowCopy: { flex: 1, minWidth: 0, gap: 2 },
    toggleRowTitle: { color: theme.colors.text, fontSize: 13.5, lineHeight: 19, ...Typography.default('semiBold') },
    toggleRowSubtitle: { color: theme.colors.textSecondary, fontSize: 12, lineHeight: 17 },

    webhookSection: { gap: 10, paddingTop: 2 },
    webhookSubFields: { gap: 10 },
    webhookFilterHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    webhookFilterTitle: { flexShrink: 1, minWidth: 0 },
    smallButton: {
        flexDirection: 'row',
        alignItems: 'center',
        alignSelf: 'flex-start',
        flexShrink: 0,
        maxWidth: '100%',
        gap: 4,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
    },
    smallButtonIcon: { flexShrink: 0 },
    smallButtonLabel: { color: theme.colors.text, fontSize: 12, flexShrink: 1, ...Typography.default('semiBold') },
    destructiveText: { color: theme.colors.textDestructive },
    filterRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    filterRowNarrow: { flexWrap: 'wrap' },
    filterInput: { flex: 1, minWidth: 0, minHeight: 38, paddingHorizontal: 9, paddingVertical: 8, fontSize: 12.5 },
    filterInputNarrow: { flexBasis: 130 },
    filterOpBadge: {
        paddingHorizontal: 6,
        paddingVertical: 3,
        borderRadius: 6,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surfaceHigh ?? theme.colors.surface,
        flexShrink: 0,
    },
    filterOpBadgeText: { color: theme.colors.textSecondary, fontSize: 11, ...Typography.mono() },
    iconRemove: {
        width: 32,
        height: 32,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 8,
        borderWidth: 1,
        borderColor: 'transparent',
        flexShrink: 0,
    },

    days: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    day: {
        paddingHorizontal: 10,
        paddingVertical: 8,
        minWidth: 42,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
    },
    daySelected: { backgroundColor: theme.colors.surfaceSelected },
    dayText: { color: theme.colors.textSecondary, fontSize: 13 },
    dayTextSelected: { color: theme.colors.text, ...Typography.default('semiBold') },

    advancedTrigger: {
        minHeight: 48,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderRadius: 11,
        borderWidth: 1,
        borderColor: 'transparent',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        backgroundColor: theme.colors.surface,
    },
    advancedTriggerExpanded: {
        borderBottomLeftRadius: 0,
        borderBottomRightRadius: 0,
    },
    advancedCopy: { flex: 1, minWidth: 0, gap: 2 },
    advancedTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
    advancedTitle: { color: theme.colors.text, fontSize: 13, lineHeight: 18, flexShrink: 1, ...Typography.default('semiBold') },
    summary: { color: theme.colors.textSecondary, fontSize: 12, lineHeight: 17 },
    advancedContent: {
        padding: 14,
        gap: 12,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
    },

    errorBar: {
        flexShrink: 0,
        paddingHorizontal: 16,
        paddingTop: 10,
        paddingBottom: 4,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
    },
    footer: {
        flexShrink: 0,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-end',
        paddingHorizontal: 16,
        paddingVertical: 12,
        gap: 12,
    },
    footerWide: { justifyContent: 'space-between', paddingHorizontal: 20 },
    footerSummaryWrap: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 0 },
    dirtyPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 999,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.box?.warning?.border ?? theme.colors.divider,
        backgroundColor: theme.colors.box?.warning?.background ?? theme.colors.surfaceHigh ?? theme.colors.surface,
        flexShrink: 0,
    },
    dirtyDot: {
        width: 6,
        height: 6,
        borderRadius: 3,
        backgroundColor: theme.colors.box?.warning?.border ?? theme.colors.textLink,
    },
    dirtyText: { color: theme.colors.text, fontSize: 11.5, ...Typography.default('semiBold') },
    footerSummary: { flex: 1, minWidth: 0, color: theme.colors.textSecondary, fontSize: 12.5 },
    footerActions: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 0 },

    button: {
        minHeight: 40,
        paddingHorizontal: 18,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 9,
        borderWidth: 1,
    },
    buttonSecondary: {
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
    },
    buttonPrimary: {
        borderColor: 'transparent',
        backgroundColor: theme.colors.button?.primary?.background ?? theme.colors.surfaceSelected,
    },
    buttonPrimaryHovered: { opacity: 0.9 },
    buttonPrimaryPressed: { opacity: 0.82 },
    buttonLabel: { color: theme.colors.text, fontSize: 14, ...Typography.default('semiBold') },
    buttonPrimaryLabel: {
        color: theme.colors.button?.primary?.tint ?? theme.colors.text,
        ...Typography.default('semiBold'),
    },

    pressed: { backgroundColor: theme.colors.surfacePressed },
    focused: { borderColor: theme.colors.textLink },
    primaryFocused: { borderColor: theme.colors.text },
    disabled: { opacity: 0.45 },
}));
