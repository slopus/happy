import * as React from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useNavigation, usePreventRemove } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import {
    DEFAULT_STEWARD_CONFIG,
    type StewardConfig,
    type StewardConfigPatch,
    type StewardEngine,
    type StewardMemoryPolarity,
    type StewardMemoryRule,
    type StewardMemoryScope,
    type StewardStateSnapshot,
    type StewardTalkativeness,
    type StewardUsageBucket,
} from '@slopus/happy-wire';
import { StewardAssignments } from './StewardAssignments';
import { CodingAgentIcon } from '@/components/codingAgents/CodingAgentIcon';
import { useIsDesktopModalScene } from '@/components/DesktopModalScene';
import { Item } from '@/components/Item';
import { ItemGroup } from '@/components/ItemGroup';
import { ItemList } from '@/components/ItemList';
import { SettingsScopeBar } from '@/components/settings/SettingsScopeBar';
import { SettingsSelect, type SettingsSelectOption } from '@/components/settings/SettingsSelect';
import { Switch } from '@/components/Switch';
import { Typography } from '@/constants/Typography';
import { Modal } from '@/modal';
import {
    deleteStewardMemory,
    fetchStewardState,
    findActiveStewardMachineId,
    isMachineStewardCapable,
    isMachineStewardSupported,
    toggleStewardMemoryState,
    updateStewardConfig,
    upsertStewardMemory,
    useStewardCapabilityVersion,
} from '@/sync/apiSteward';
import {
    applyStewardSnapshot,
    createDefaultStewardSnapshot,
    getStewardMachineCache,
    useStewardMachineCache,
} from '@/sync/stewardStore';
import { storage, useSocketStatus } from '@/sync/storage';
import { getCurrentLanguage, t } from '@/text';

import { useStewardModelOptions } from './useStewardModelOptions';

type StatsRange = 'today' | 'last7d' | 'all';

interface MemoryDraft {
    machineId: string;
    id?: string;
    polarity: StewardMemoryPolarity;
    scope: StewardMemoryScope;
    scopeTarget: string;
    trigger: string;
    choice: string;
}

export interface StewardSettingsManagerProps {
    initialMachineId?: string;
}

function rangeLabel(range: StatsRange): string {
    switch (range) {
        case 'today': return t('steward.range.today');
        case 'last7d': return t('steward.range.last7d');
        case 'all': return t('steward.range.all');
    }
}

function localizeEvidenceLabel(raw: string): string {
    switch (raw) {
        case '采纳':
        case '採納':
        case 'Accepted':
            return t('steward.outcome.accepted');
        case '忽略':
        case 'Dismissed':
            return t('steward.outcome.dismissed');
        case '点赞认可':
        case '按讚認可':
        case 'Upvoted':
            return t('steward.thumbsUp');
        case '点踩纠偏':
        case '倒讚糾偏':
        case 'Downvoted':
            return t('steward.thumbsDown');
        case '手动编辑':
        case '手動編輯':
        case 'Manual edit':
            return t('steward.editRule');
        default:
            return raw;
    }
}

function formatDuration(bucket: StewardUsageBucket): string {
    if (!bucket.runs) return '0.0s';
    return `${(bucket.totalDurationMs / bucket.runs / 1000).toFixed(1)}s`;
}

// Close, Escape, backdrop and settings sidebar changes all remove the modal route.
function StewardDraftGuard({ dirty }: { dirty: boolean }) {
    const navigation = useNavigation();
    const confirming = React.useRef(false);
    usePreventRemove(dirty, async ({ data }) => {
        if (confirming.current) return;
        confirming.current = true;
        try {
            const discard = await Modal.confirm(t('delegation.unsavedTitle'), t('delegation.unsavedHint'), {
                confirmText: t('delegation.discardChanges'), cancelText: t('delegation.keepEditing'), destructive: true,
            });
            if (discard && navigation.isFocused()) navigation.dispatch(data.action);
        } finally {
            confirming.current = false;
        }
    });
    return null;
}

export const StewardSettingsManager = React.memo(function StewardSettingsManager(props: StewardSettingsManagerProps) {
    const { theme } = useUnistyles();
    const capabilityVersion = useStewardCapabilityVersion();
    const machines = storage(s => s.machines);
    const [selectedMachineId, setSelectedMachineId] = React.useState<string | null>(
        () => (props.initialMachineId && isMachineStewardCapable(props.initialMachineId)
            ? props.initialMachineId
            : findActiveStewardMachineId(props.initialMachineId)),
    );

    // Keep the currently selected Steward-capable machine pinned across brief disconnects
    // instead of silently switching to another online machine B (R6 P2-4).
    const stewardMachines = React.useMemo(
        () => Object.values(machines).filter(m =>
            isMachineStewardSupported(m.id) || (m.id === selectedMachineId && isMachineStewardCapable(m.id)),
        ),
        [machines, capabilityVersion, selectedMachineId],
    );

    React.useEffect(() => {
        if (selectedMachineId && isMachineStewardCapable(selectedMachineId)) {
            return;
        }
        setSelectedMachineId(findActiveStewardMachineId(props.initialMachineId));
    }, [machines, capabilityVersion, props.initialMachineId, selectedMachineId]);

    const connectionReady = useSocketStatus().status === 'connected';
    const selectedMachine = selectedMachineId ? machines[selectedMachineId] : undefined;
    const selectedMachineActive = Boolean(selectedMachine?.active);
    const selectedDaemonStateVersion = selectedMachine?.daemonStateVersion ?? 0;

    const cache = useStewardMachineCache(selectedMachineId);
    const hasLoadedConfig = Boolean(selectedMachineId && cache?.hasSnapshot);
    const canEditMachine = Boolean(hasLoadedConfig && selectedMachineActive);
    const snapshot: StewardStateSnapshot = cache?.snapshot ?? createDefaultStewardSnapshot();
    const config: StewardConfig = snapshot.config ?? DEFAULT_STEWARD_CONFIG;

    const dynamic = snapshot.dynamicModels === true;
    const selection = useStewardModelOptions(config, selectedMachineId, selectedMachine?.metadata?.homeDir ?? null,
        dynamic && canEditMachine && connectionReady);
    const [loading, setLoading] = React.useState(false);
    const [saving, setSaving] = React.useState(false);
    const [errorText, setErrorText] = React.useState<string | null>(null);
    const [statsRange, setStatsRange] = React.useState<StatsRange>('today');
    const savedModel = config.model === 'default' ? '' : config.model;
    const [customModelDraft, setCustomModelDraft] = React.useState(savedModel);
    const [editingMemory, setEditingMemory] = React.useState<MemoryDraft | null>(null);
    const memoryBaseline = React.useRef('');

    const inDesktopModal = useIsDesktopModalScene();
    const dirty = customModelDraft.trim() !== savedModel
        || (editingMemory !== null && JSON.stringify(editingMemory) !== memoryBaseline.current);

    const loadSeqRef = React.useRef(0);
    const lastLoadAttemptKeyRef = React.useRef<string | null>(null);
    const writeQueueRef = React.useRef<Promise<void>>(Promise.resolve());
    const pendingWritesRef = React.useRef(0);
    const pendingByMachineRef = React.useRef<Record<string, number>>({});
    const selectedMachineIdRef = React.useRef<string | null>(selectedMachineId);
    selectedMachineIdRef.current = selectedMachineId;
    // Track optimistic config per machine so A -> B -> A switches never clobber A's queued writes (P2-3).
    const latestConfigByMachineRef = React.useRef<Record<string, StewardConfig>>({});

    const applyAndReconcileSnapshot = React.useCallback(async (
        targetMachineId: string,
        fresh: StewardStateSnapshot,
    ): Promise<StewardStateSnapshot> => {
        const applied = applyStewardSnapshot(targetMachineId, fresh);
        // When an unrelated incremental update (e.g. r7) landed ahead of this full snapshot (r6),
        // run one bounded catch-up read so config/memories/stats converge cleanly (R5 P2-3).
        if (applied.needsRefresh || !getStewardMachineCache(targetMachineId)?.hasSnapshot) {
            try {
                const latest = await fetchStewardState(targetMachineId);
                applyStewardSnapshot(targetMachineId, latest);
                return latest;
            } catch {
                // Keep already-applied config/memories; caller can retry on next refresh/reconnect.
            }
        }
        return fresh;
    }, []);

    // Clear machine-bound preference editor whenever active machine changes or disconnects (P1-4).
    React.useEffect(() => {
        setEditingMemory(null);
        setErrorText(null);
    }, [selectedMachineId]);

    React.useEffect(() => {
        // Only seed optimistic ref from a genuinely loaded snapshot (never from default fallback, R4 P2-6).
        if (selectedMachineId && hasLoadedConfig && (pendingByMachineRef.current[selectedMachineId] ?? 0) === 0) {
            latestConfigByMachineRef.current[selectedMachineId] = {
                ...config,
                thresholds: { ...config.thresholds },
            };
        }
    }, [selectedMachineId, hasLoadedConfig, cache?.snapshot.revision, config]);

    // Always reset custom model draft when switching machines even if both share the same model name (P2-15).
    React.useEffect(() => {
        setCustomModelDraft(savedModel);
    }, [selectedMachineId, config.engine, savedModel]);

    const loadState = React.useCallback(async () => {
        if (!selectedMachineId) return;
        const seq = ++loadSeqRef.current;
        const targetMachineId = selectedMachineId;
        setLoading(true);
        setErrorText(null);
        try {
            const fresh = await fetchStewardState(targetMachineId);
            await applyAndReconcileSnapshot(targetMachineId, fresh);
        } catch (error) {
            if (loadSeqRef.current === seq) {
                setErrorText(error instanceof Error ? error.message : t('common.error'));
            }
        } finally {
            if (loadSeqRef.current === seq) {
                setLoading(false);
            }
        }
    }, [selectedMachineId, applyAndReconcileSnapshot]);

    // Load on machine switch AND auto-recover when socket/selected machine reconnects (R5 P2-4, R6 P2-4).
    React.useEffect(() => {
        if (!selectedMachineId) {
            lastLoadAttemptKeyRef.current = null;
            return;
        }
        const attemptKey = `${selectedMachineId}:${connectionReady ? 1 : 0}:${selectedMachineActive ? 1 : 0}:${selectedDaemonStateVersion}`;
        if (lastLoadAttemptKeyRef.current === attemptKey) return;
        const prevParts = lastLoadAttemptKeyRef.current?.split(':') ?? [];
        const prevMachine = prevParts[0] ?? null;
        const wasOnline = prevParts[1] === '1' && prevParts[2] === '1';
        lastLoadAttemptKeyRef.current = attemptKey;
        if (!connectionReady || !selectedMachineActive) return;
        if (prevMachine !== selectedMachineId || !hasLoadedConfig || !wasOnline) {
            void loadState();
        }
    }, [selectedMachineId, connectionReady, selectedMachineActive, selectedDaemonStateVersion, hasLoadedConfig, loadState]);

    // Serialize config writes per machine so rapid stepper/switch clicks never lose increments (P2-2, P2-3).
    const patchConfig = React.useCallback((patch: StewardConfigPatch) => {
        if (!selectedMachineId || !canEditMachine) return Promise.resolve(false);
        const targetMachineId = selectedMachineId;
        pendingWritesRef.current += 1;
        pendingByMachineRef.current[targetMachineId] = (pendingByMachineRef.current[targetMachineId] ?? 0) + 1;
        setSaving(true);
        setErrorText(null);

        const job = async () => {
            try {
                const fresh = await updateStewardConfig(targetMachineId, patch);
                const reconciled = await applyAndReconcileSnapshot(targetMachineId, fresh);
                // Only sync optimistic ref from server once this is the final queued write for this machine (P2-3).
                if ((pendingByMachineRef.current[targetMachineId] ?? 0) <= 1) {
                    latestConfigByMachineRef.current[targetMachineId] = {
                        ...reconciled.config,
                        thresholds: { ...reconciled.config.thresholds },
                    };
                }
                return true;
            } catch (error) {
                if ((pendingByMachineRef.current[targetMachineId] ?? 0) <= 1) {
                    const confirmed = getStewardMachineCache(targetMachineId)?.snapshot.config;
                    if (confirmed) {
                        latestConfigByMachineRef.current[targetMachineId] = {
                            ...confirmed,
                            thresholds: { ...confirmed.thresholds },
                        };
                    }
                }
                if (selectedMachineIdRef.current === targetMachineId) {
                    setErrorText(error instanceof Error ? error.message : t('common.error'));
                }
                return false;
            } finally {
                pendingByMachineRef.current[targetMachineId] = Math.max(0, (pendingByMachineRef.current[targetMachineId] ?? 1) - 1);
                pendingWritesRef.current = Math.max(0, pendingWritesRef.current - 1);
                if (pendingWritesRef.current === 0) {
                    setSaving(false);
                }
            }
        };
        const next = writeQueueRef.current.then(job, job);
        writeQueueRef.current = next.then(() => undefined, () => undefined);
        return next;
    }, [selectedMachineId, canEditMachine, applyAndReconcileSnapshot]);

    const handleEngineChange = (engine: StewardEngine) => {
        if (!selectedMachineId || !canEditMachine) return;
        if (engine === config.engine || !dynamic) return;
        const base = latestConfigByMachineRef.current[selectedMachineId] ?? config;
        const change = { engine, model: 'default', effort: 'default' };
        latestConfigByMachineRef.current[selectedMachineId] = { ...base, ...change };
        void patchConfig(change);
    };

    const selectModel = (model: string) => {
        if (!selectedMachineId || !canEditMachine || model === config.model) return;
        const base = latestConfigByMachineRef.current[selectedMachineId] ?? config;
        const change = { model, ...(dynamic ? { effort: 'default' } : {}) };
        latestConfigByMachineRef.current[selectedMachineId] = { ...base, ...change };
        void patchConfig(change);
    };

    const handleModelSubmit = () => {
        const trimmed = customModelDraft.trim();
        if (trimmed) selectModel(trimmed);
    };

    const stepThreshold = (field: 'minTurns' | 'minChars' | 'cooldownTurns', delta: number) => {
        // Block mutations until target machine is online with a loaded snapshot (R4 P2-6, R6 P2-4).
        if (!selectedMachineId || !canEditMachine) return;
        const limits = {
            minTurns: [1, 20] as const,
            minChars: [0, 2000] as const,
            cooldownTurns: [0, 20] as const,
        };
        const [min, max] = limits[field];
        const baseConfig = latestConfigByMachineRef.current[selectedMachineId] ?? config;
        const currentVal = baseConfig.thresholds[field];
        const nextVal = Math.max(min, Math.min(max, currentVal + delta));
        if (nextVal === currentVal) return;
        latestConfigByMachineRef.current[selectedMachineId] = {
            ...baseConfig,
            thresholds: { ...baseConfig.thresholds, [field]: nextVal },
        };
        void patchConfig({ thresholds: { [field]: nextVal } });
    };

    const openMemoryEditor = (rule?: StewardMemoryRule) => {
        // Block preference mutations until target machine is online with a loaded snapshot (R5 P2-5, R6 P2-4).
        if (!selectedMachineId || !canEditMachine) return;
        const draft: MemoryDraft = {
            machineId: selectedMachineId,
            id: rule?.id,
            polarity: rule?.polarity ?? 'positive',
            scope: rule?.scope ?? 'project',
            scopeTarget: rule?.scopeTarget ?? '',
            trigger: rule?.trigger ?? '',
            choice: rule?.choice ?? '',
        };
        memoryBaseline.current = JSON.stringify(draft);
        setEditingMemory(draft);
    };

    const saveMemoryDraft = async () => {
        if (!selectedMachineId || !canEditMachine || !editingMemory) return;
        // Refuse saving a draft bound to another machine (P1-4).
        if (editingMemory.machineId !== selectedMachineId) {
            setEditingMemory(null);
            return;
        }
        const targetMachineId = editingMemory.machineId;
        const trigger = editingMemory.trigger.trim();
        const choice = editingMemory.choice.trim();
        if (!trigger || !choice) return;
        pendingWritesRef.current += 1;
        setSaving(true);
        setErrorText(null);
        try {
            const res = await upsertStewardMemory(targetMachineId, {
                ...(editingMemory.id ? { id: editingMemory.id } : {}),
                polarity: editingMemory.polarity,
                scope: editingMemory.scope,
                scopeTarget: editingMemory.scope === 'global' ? null : (editingMemory.scopeTarget.trim() || null),
                trigger,
                choice,
                language: getCurrentLanguage(),
            });
            if (res.state) await applyAndReconcileSnapshot(targetMachineId, res.state);
            setEditingMemory(prev => (prev?.machineId === targetMachineId ? null : prev));
        } catch (error) {
            setErrorText(error instanceof Error ? error.message : t('common.error'));
        } finally {
            pendingWritesRef.current = Math.max(0, pendingWritesRef.current - 1);
            if (pendingWritesRef.current === 0) setSaving(false);
        }
    };

    const handleToggleMemory = async (rule: StewardMemoryRule) => {
        if (!selectedMachineId || !canEditMachine) return;
        const targetMachineId = selectedMachineId;
        const nextState = rule.state === 'active' ? 'revoked' : 'active';
        pendingWritesRef.current += 1;
        setSaving(true);
        try {
            const res = await toggleStewardMemoryState(targetMachineId, rule.id, nextState);
            if (res.state) await applyAndReconcileSnapshot(targetMachineId, res.state);
        } catch (error) {
            setErrorText(error instanceof Error ? error.message : t('common.error'));
        } finally {
            pendingWritesRef.current = Math.max(0, pendingWritesRef.current - 1);
            if (pendingWritesRef.current === 0) setSaving(false);
        }
    };

    const handleDeleteMemory = async (id: string) => {
        if (!selectedMachineId || !canEditMachine) return;
        const targetMachineId = selectedMachineId;
        pendingWritesRef.current += 1;
        setSaving(true);
        try {
            const fresh = await deleteStewardMemory(targetMachineId, id);
            if (fresh) await applyAndReconcileSnapshot(targetMachineId, fresh);
        } catch (error) {
            setErrorText(error instanceof Error ? error.message : t('common.error'));
        } finally {
            pendingWritesRef.current = Math.max(0, pendingWritesRef.current - 1);
            if (pendingWritesRef.current === 0) setSaving(false);
        }
    };

    const activeBucket: StewardUsageBucket = snapshot.stats[statsRange];
    const silentPct = activeBucket.runs ? Math.round((activeBucket.silent / activeBucket.runs) * 100) : 0;
    const decidedCount = activeBucket.accepted + activeBucket.dismissed;
    const adoptPct = decidedCount ? Math.round((activeBucket.accepted / decidedCount) * 100) : 0;
    const preferenceRules = snapshot.memories.filter(m => m.kind === 'preference');
    const modelRows = Object.entries(activeBucket.byModel);

    const stewardMachineOptions = React.useMemo<SettingsSelectOption<string>[]>(
        () => stewardMachines.map((machine) => ({
            value: machine.id,
            label: machine.metadata?.displayName || machine.metadata?.host || machine.id,
            description: !machine.active ? t('codingAgents.offline') : undefined,
            testID: `steward-machine-${machine.id}`,
        })),
        [stewardMachines],
    );

    if (!selectedMachineId) {
        return (
            <ItemList>
                <ItemGroup title={t('steward.settingsTitle')}>
                    <View style={styles.emptyCard} testID="steward-settings-offline">
                        <Ionicons name="sparkles-outline" size={26} color={theme.colors.textSecondary} />
                        <Text style={styles.emptyTitle}>{t('steward.offlineTitle')}</Text>
                        <Text style={styles.emptyDesc}>{t('steward.offlineDesc')}</Text>
                    </View>
                </ItemGroup>
            </ItemList>
        );
    }

    return (
        <ItemList>
            {inDesktopModal && <StewardDraftGuard dirty={dirty} />}
            {stewardMachines.length > 1 && (
                <SettingsScopeBar
                    testID="steward-machine-scope-bar"
                    items={[{
                        key: 'machine',
                        label: t('steward.machineGroup'),
                        control: (
                            <SettingsSelect
                                testID="steward-machine-select"
                                accessibilityLabel={t('steward.machineGroup')}
                                title={t('steward.machineGroup')}
                                size="compact"
                                align="left"
                                value={selectedMachineId}
                                options={stewardMachineOptions}
                                triggerIcon={<Ionicons name="laptop-outline" size={14} color={theme.colors.textSecondary} />}
                                onChange={(nextMachineId) => setSelectedMachineId(nextMachineId)}
                            />
                        ),
                    }]}
                />
            )}

            {!selectedMachineActive && (
                <View style={styles.errorBanner} testID="steward-machine-offline-banner">
                    <Text style={styles.errorText}>{t('steward.offlineTitle')}</Text>
                </View>
            )}

            {errorText && (
                <View style={styles.errorBanner} testID="steward-settings-error">
                    <Text style={styles.errorText}>{errorText}</Text>
                </View>
            )}

            {/* 1. Global Switch (Beta, default ON) & Modes */}
            <ItemGroup title={t('steward.globalSectionTitle')}>
                <Item
                    testID="steward-global-switch-row"
                    title={`${t('steward.title')} (${t('steward.betaBadge')})`}
                    subtitle={t('steward.globalSwitchSubtitle')}
                    icon={<Ionicons name="sparkles" size={24} color={theme.colors.accent} />}
                    showChevron={false}
                    rightElement={
                        <Switch
                            testID="steward-global-switch"
                            value={config.enabled}
                            disabled={saving || !canEditMachine}
                            onValueChange={value => { void patchConfig({ enabled: value }); }}
                            accessibilityLabel={t('steward.title')}
                        />
                    }
                />
                <View style={styles.cardPadding}>
                    <Text style={styles.fieldLabel}>{t('steward.talkativenessLabel')}</Text>
                    <View style={styles.chipRow}>
                        {([
                            { id: 'chatty', label: t('steward.talkativenessChatty') },
                            { id: 'balanced', label: t('steward.talkativenessBalanced') },
                            { id: 'quiet', label: t('steward.talkativenessQuiet') },
                        ] as const satisfies ReadonlyArray<{ id: StewardTalkativeness; label: string }>).map(option => {
                            const activeLevel = config.talkativeness ?? 'chatty';
                            const selected = activeLevel === option.id;
                            const disabled = !snapshot.stewardV2 || saving || !canEditMachine;
                            return (
                                <Pressable
                                    key={option.id}
                                    testID={`steward-talkativeness-${option.id}`}
                                    accessibilityRole="button"
                                    disabled={disabled}
                                    accessibilityState={{ selected, disabled }}
                                    onPress={() => { void patchConfig({ talkativeness: option.id }); }}
                                    style={({ pressed }) => [
                                        styles.choiceChip,
                                        selected && styles.choiceChipSelected,
                                        pressed && styles.choiceChipPressed,
                                    ]}
                                >
                                    <Text style={[styles.choiceChipText, selected && styles.choiceChipTextSelected]}>
                                        {option.label}
                                    </Text>
                                </Pressable>
                            );
                        })}
                    </View>
                    <Text style={styles.thresholdHint}>
                        {(config.talkativeness ?? 'chatty') === 'chatty'
                            ? t('steward.talkativenessChattyHint')
                            : (config.talkativeness ?? 'chatty') === 'balanced'
                                ? t('steward.talkativenessBalancedHint')
                                : t('steward.talkativenessQuietHint')}
                    </Text>

                    <View style={[styles.modeGrid, styles.fieldSpacer]}>
                        <View style={[styles.modeCard, styles.modeCardActive]} testID="steward-mode-hint">
                            <View style={styles.modeTop}>
                                <Text style={styles.modeTitle}>{t('steward.modeHintTitle')}</Text>
                                <View style={styles.activePill}>
                                    <Text style={styles.activePillText}>{t('steward.modeActiveTag')}</Text>
                                </View>
                            </View>
                            <Text style={styles.modeDesc}>{t('steward.modeHintDesc')}</Text>
                        </View>
                        <View
                            style={[
                                styles.modeCard,
                                snapshot.autoAdvanceSupported ? styles.modeCardActive : styles.modeCardPlanned,
                            ]}
                            testID="steward-mode-auto"
                        >
                            <View style={styles.modeTop}>
                                <Text style={styles.modeTitle}>{t('steward.modeAutoTitle')}</Text>
                                <View style={snapshot.autoAdvanceSupported ? styles.activePill : styles.plannedPill}>
                                    <Text style={snapshot.autoAdvanceSupported ? styles.activePillText : styles.plannedPillText}>
                                        {snapshot.autoAdvanceSupported ? t('steward.modeAutoReadyTag') : t('steward.modePlannedTag')}
                                    </Text>
                                </View>
                            </View>
                            <Text style={styles.modeDesc}>
                                {snapshot.autoAdvanceSupported ? t('steward.modeAutoDesc') : t('steward.modeAutoUpgradeDesc')}
                            </Text>
                            {snapshot.autoAdvanceSupported && (
                                <View style={styles.autoCapRow} testID="steward-auto-advance-max-steps">
                                    <Text style={styles.autoCapLabel}>{t('steward.autoAdvanceMaxStepsLabel')}</Text>
                                    <View style={styles.chipRow}>
                                        {([5, 8, 15] as const).map(steps => {
                                            const currentSteps = config.autoAdvanceMaxSteps ?? 8;
                                            const selected = currentSteps === steps;
                                            return (
                                                <Pressable
                                                    key={steps}
                                                    testID={`steward-auto-advance-steps-${steps}`}
                                                    accessibilityRole="button"
                                                    disabled={saving || !canEditMachine}
                                                    accessibilityState={{ selected, disabled: saving || !canEditMachine }}
                                                    onPress={() => { void patchConfig({ autoAdvanceMaxSteps: steps }); }}
                                                    style={({ pressed }) => [
                                                        styles.choiceChip,
                                                        selected && styles.choiceChipSelected,
                                                        pressed && styles.choiceChipPressed,
                                                    ]}
                                                >
                                                    <Text style={[styles.choiceChipText, selected && styles.choiceChipTextSelected]}>
                                                        {t('steward.autoAdvanceMaxStepsOption', { count: steps })}
                                                    </Text>
                                                </Pressable>
                                            );
                                        })}
                                    </View>
                                </View>
                            )}
                        </View>
                    </View>
                </View>
            </ItemGroup>

            {/* 2. Judge model and reasoning settings from the selected machine */}
            <ItemGroup title={t('steward.modelSectionTitle')} footer={t('steward.modelSectionFooter')}>
                <View style={styles.cardPadding}>
                    <Text style={styles.fieldLabel}>{t('steward.engineLabel')}</Text>
                    <View style={styles.chipRow}>
                        {(['codex', 'antigravity', 'claude'] as const).map(engine => {
                            const selected = config.engine === engine;
                            return (
                                <Pressable
                                    key={engine}
                                    testID={`steward-engine-${engine}`}
                                    accessibilityRole="button"
                                    disabled={!dynamic || saving || !canEditMachine}
                                    accessibilityState={{ selected, disabled: !dynamic || saving || !canEditMachine }}
                                    onPress={() => handleEngineChange(engine)}
                                    style={({ pressed }) => [
                                        styles.choiceChip,
                                        selected && styles.choiceChipSelected,
                                        pressed && styles.choiceChipPressed,
                                    ]}
                                >
                                    <CodingAgentIcon agent={engine} size={15} />
                                    <Text style={[styles.choiceChipText, selected && styles.choiceChipTextSelected]}>
                                        {engine === 'codex' ? 'Codex' : engine === 'antigravity' ? 'AGY' : 'Claude Code'}
                                    </Text>
                                </Pressable>
                            );
                        })}
                    </View>

                    <Text style={[styles.fieldLabel, styles.fieldSpacer]}>{t('steward.modelLabel')}</Text>
                    <View style={styles.chipRow}>
                        {dynamic && selection.modelOptions.map(({ key: modelId, name }) => {
                            const selected = config.model === modelId;
                            return (
                                <Pressable
                                    key={modelId}
                                    testID={`steward-model-preset-${modelId}`}
                                    accessibilityRole="button"
                                    disabled={saving || !canEditMachine}
                                    accessibilityState={{ selected }}
                                    onPress={() => selectModel(modelId)}
                                    style={({ pressed }) => [
                                        styles.choiceChip,
                                        selected && styles.choiceChipSelected,
                                        pressed && styles.choiceChipPressed,
                                    ]}
                                >
                                    <Text style={[styles.choiceChipText, selected && styles.choiceChipTextSelected]}>
                                        {name}
                                    </Text>
                                </Pressable>
                            );
                        })}
                        {dynamic && <Pressable testID="steward-refresh-models" accessibilityRole="button"
                            accessibilityLabel={t('agentInput.model.refresh')}
                            disabled={!canEditMachine || selection.loading || saving}
                            onPress={() => { void selection.refresh().catch(() => {}); }}
                            style={({ pressed }) => [styles.choiceChip, pressed && styles.choiceChipPressed]}>
                            {selection.loading ? <ActivityIndicator size="small" /> : <Ionicons name="refresh" size={16} color={theme.colors.textSecondary} />}
                        </Pressable>}
                    </View>
                    {hasLoadedConfig && !dynamic && <Text style={styles.thresholdHint}>{t('steward.upgradeDaemon')}</Text>}
                    {selection.unavailable && <Text style={styles.errorText}>{t('agentInput.model.refreshFailed')}</Text>}
                    <View style={styles.inlineInputRow}>
                        <TextInput
                            testID="steward-custom-model-input"
                            value={customModelDraft}
                            maxLength={128}
                            editable={canEditMachine && !saving}
                            onChangeText={setCustomModelDraft}
                            placeholder={t('steward.customModelPlaceholder')}
                            placeholderTextColor={theme.colors.textSecondary}
                            style={styles.textInput}
                            autoCapitalize="none"
                            autoCorrect={false}
                            onSubmitEditing={handleModelSubmit}
                        />
                        <Pressable
                            testID="steward-custom-model-apply"
                            accessibilityRole="button"
                            disabled={saving || !canEditMachine || !customModelDraft.trim() || customModelDraft.trim() === config.model}
                            onPress={handleModelSubmit}
                            style={({ pressed }) => [
                                styles.smallActionBtn,
                                pressed && styles.choiceChipPressed,
                            ]}
                        >
                            <Text style={styles.smallActionBtnText}>{t('common.save')}</Text>
                        </Pressable>
                    </View>

                    {selection.efforts.length > 0 && (
                        <>
                            <Text style={[styles.fieldLabel, styles.fieldSpacer]}>{t('steward.effortLabel')}</Text>
                            <View style={styles.chipRow}>
                                {selection.efforts.map(({ key: effort, name }) => {
                                    const selected = config.effort === effort;
                                    return (
                                        <Pressable
                                            key={effort}
                                            testID={`steward-effort-${effort}`}
                                            accessibilityRole="button"
                                            disabled={saving || !canEditMachine}
                                            accessibilityState={{ selected }}
                                            onPress={() => { void patchConfig({ effort }); }}
                                            style={({ pressed }) => [
                                                styles.choiceChip,
                                                selected && styles.choiceChipSelected,
                                                pressed && styles.choiceChipPressed,
                                            ]}
                                        >
                                            <Text style={[styles.choiceChipText, selected && styles.choiceChipTextSelected]}>
                                                {name}
                                            </Text>
                                        </Pressable>
                                    );
                                })}
                            </View>
                            <Text style={styles.thresholdHint}>{t('steward.effortAutoFastHint')}</Text>
                        </>
                    )}
                </View>
            </ItemGroup>

            {/* 3. Trigger Thresholds */}
            {snapshot.modelRouting ? (
                <StewardAssignments key={selectedMachineId} machineId={selectedMachineId}
                    directory={selectedMachine?.metadata?.homeDir ?? null} routing={config.routing}
                    enabled={canEditMachine && connectionReady} saving={saving} patch={patchConfig} />
            ) : hasLoadedConfig && (
                <ItemGroup title={t('steward.assignments')}><Item title={t('steward.upgradeDaemon')} /></ItemGroup>
            )}
            <ItemGroup title={t('steward.thresholdsSectionTitle')}>
                <View style={styles.thresholdList}>
                    <View style={styles.thresholdRow}>
                        <View style={styles.thresholdMeta}>
                            <Text style={styles.thresholdTitle}>{t('steward.minTurnsTitle')}</Text>
                            <Text style={styles.thresholdHint}>{t('steward.minTurnsHint')}</Text>
                        </View>
                        <View style={styles.stepper}>
                            <Pressable testID="steward-minTurns-dec" accessibilityRole="button" disabled={!canEditMachine} onPress={() => stepThreshold('minTurns', -1)} style={({ pressed }) => [styles.stepBtn, !canEditMachine && styles.stepBtnDisabled, pressed && styles.choiceChipPressed]}>
                                <Text style={styles.stepBtnText}>−</Text>
                            </Pressable>
                            <Text testID="steward-minTurns-val" style={styles.stepValue}>{config.thresholds.minTurns}</Text>
                            <Pressable testID="steward-minTurns-inc" accessibilityRole="button" disabled={!canEditMachine} onPress={() => stepThreshold('minTurns', 1)} style={({ pressed }) => [styles.stepBtn, !canEditMachine && styles.stepBtnDisabled, pressed && styles.choiceChipPressed]}>
                                <Text style={styles.stepBtnText}>+</Text>
                            </Pressable>
                        </View>
                    </View>

                    <View style={[styles.thresholdRow, styles.thresholdDivider]}>
                        <View style={styles.thresholdMeta}>
                            <Text style={styles.thresholdTitle}>{t('steward.minCharsTitle')}</Text>
                            <Text style={styles.thresholdHint}>{t('steward.minCharsHint')}</Text>
                        </View>
                        <View style={styles.stepper}>
                            <Pressable testID="steward-minChars-dec" accessibilityRole="button" disabled={!canEditMachine} onPress={() => stepThreshold('minChars', -20)} style={({ pressed }) => [styles.stepBtn, !canEditMachine && styles.stepBtnDisabled, pressed && styles.choiceChipPressed]}>
                                <Text style={styles.stepBtnText}>−</Text>
                            </Pressable>
                            <Text testID="steward-minChars-val" style={styles.stepValue}>{config.thresholds.minChars}</Text>
                            <Pressable testID="steward-minChars-inc" accessibilityRole="button" disabled={!canEditMachine} onPress={() => stepThreshold('minChars', 20)} style={({ pressed }) => [styles.stepBtn, !canEditMachine && styles.stepBtnDisabled, pressed && styles.choiceChipPressed]}>
                                <Text style={styles.stepBtnText}>+</Text>
                            </Pressable>
                        </View>
                    </View>

                    <View style={[styles.thresholdRow, styles.thresholdDivider]}>
                        <View style={styles.thresholdMeta}>
                            <Text style={styles.thresholdTitle}>{t('steward.cooldownTitle')}</Text>
                            <Text style={styles.thresholdHint}>{t('steward.cooldownHint')}</Text>
                        </View>
                        <View style={styles.stepper}>
                            <Pressable testID="steward-cooldown-dec" accessibilityRole="button" disabled={!canEditMachine} onPress={() => stepThreshold('cooldownTurns', -1)} style={({ pressed }) => [styles.stepBtn, !canEditMachine && styles.stepBtnDisabled, pressed && styles.choiceChipPressed]}>
                                <Text style={styles.stepBtnText}>−</Text>
                            </Pressable>
                            <Text testID="steward-cooldown-val" style={styles.stepValue}>{config.thresholds.cooldownTurns}</Text>
                            <Pressable testID="steward-cooldown-inc" accessibilityRole="button" disabled={!canEditMachine} onPress={() => stepThreshold('cooldownTurns', 1)} style={({ pressed }) => [styles.stepBtn, !canEditMachine && styles.stepBtnDisabled, pressed && styles.choiceChipPressed]}>
                                <Text style={styles.stepBtnText}>+</Text>
                            </Pressable>
                        </View>
                    </View>

                    <View style={[styles.thresholdRow, styles.thresholdDivider]}>
                        <View style={styles.thresholdMeta}>
                            <Text style={styles.thresholdTitle}>{t('steward.allowWithDraftTitle')}</Text>
                            <Text style={styles.thresholdHint}>{t('steward.allowWithDraftHint')}</Text>
                        </View>
                        <Switch
                            testID="steward-allow-draft-switch"
                            value={config.thresholds.allowWithDraft}
                            disabled={saving || !canEditMachine}
                            onValueChange={value => { void patchConfig({ thresholds: { allowWithDraft: value } }); }}
                            accessibilityLabel={t('steward.allowWithDraftTitle')}
                        />
                    </View>
                </View>
            </ItemGroup>

            {/* 4. Usage & Token Stats */}
            <ItemGroup title={t('steward.statsSectionTitle')}>
                <View style={styles.cardPadding}>
                    <View style={styles.statsHeaderRow}>
                        <View style={styles.chipRow}>
                            {(['today', 'last7d', 'all'] as const).map(range => {
                                const selected = statsRange === range;
                                return (
                                    <Pressable
                                        key={range}
                                        testID={`steward-stats-range-${range}`}
                                        accessibilityRole="button"
                                        onPress={() => setStatsRange(range)}
                                        style={({ pressed }) => [
                                            styles.choiceChip,
                                            selected && styles.choiceChipSelected,
                                            pressed && styles.choiceChipPressed,
                                        ]}
                                    >
                                        <Text style={[styles.choiceChipText, selected && styles.choiceChipTextSelected]}>
                                            {rangeLabel(range)}
                                        </Text>
                                    </Pressable>
                                );
                            })}
                        </View>
                        <Pressable
                            testID="steward-stats-refresh"
                            accessibilityRole="button"
                            onPress={() => { void loadState(); }}
                            style={({ pressed }) => [styles.smallActionBtn, pressed && styles.choiceChipPressed]}
                        >
                            {loading
                                ? <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                                : <Text style={styles.smallActionBtnText}>{t('steward.refreshStats')}</Text>}
                        </Pressable>
                    </View>

                    <View style={styles.kpiGrid} testID="steward-stats-kpis">
                        <View style={styles.kpiCard}>
                            <Text style={styles.kpiValue}>{activeBucket.runs}</Text>
                            <Text style={styles.kpiLabel}>{t('steward.kpiRuns')}</Text>
                            <Text style={styles.kpiSub}>{t('steward.kpiSuggested', { count: activeBucket.suggested })}</Text>
                        </View>
                        <View style={styles.kpiCard}>
                            <Text style={styles.kpiValue}>{`${silentPct}%`}</Text>
                            <Text style={styles.kpiLabel}>{t('steward.kpiSilentRate')}</Text>
                            <Text style={styles.kpiSub}>{t('steward.kpiSilentSub', { count: activeBucket.silent })}</Text>
                        </View>
                        <View style={styles.kpiCard}>
                            <Text style={styles.kpiValue}>{decidedCount ? `${adoptPct}%` : '—'}</Text>
                            <Text style={styles.kpiLabel}>{t('steward.kpiAdoptRate')}</Text>
                            <Text style={styles.kpiSub}>{t('steward.kpiAdoptSub', { accepted: activeBucket.accepted, dismissed: activeBucket.dismissed })}</Text>
                        </View>
                        <View style={styles.kpiCard}>
                            <Text style={styles.kpiValue}>{formatDuration(activeBucket)}</Text>
                            <Text style={styles.kpiLabel}>{t('steward.kpiAvgDuration')}</Text>
                            <Text style={styles.kpiSub}>
                                {activeBucket.errors > 0
                                    ? `${t('steward.kpiCancelled', { count: activeBucket.cancelled })} · ${t('steward.outcome.error')} ${activeBucket.errors}`
                                    : t('steward.kpiCancelled', { count: activeBucket.cancelled })}
                            </Text>
                        </View>
                    </View>

                    {modelRows.length === 0 ? (
                        <Text style={styles.mutedNote}>{t('steward.noUsageYet')}</Text>
                    ) : (
                        <View style={styles.modelUsageList} testID="steward-model-usage-list">
                            {modelRows.map(([modelKey, row]) => (
                                <View key={modelKey} style={styles.modelUsageRow}>
                                    <View style={styles.modelUsageHead}>
                                        <Text style={styles.modelUsageName} numberOfLines={1}>{modelKey}</Text>
                                        <Text style={styles.modelUsageCount}>{t('steward.runsCount', { count: row.runs })}</Text>
                                    </View>
                                    <Text style={styles.modelUsageTokens}>
                                        {row.reportedRuns > 0
                                            ? t('steward.tokenBreakdown', {
                                                input: row.inputReportedRuns > 0 ? row.inputTokens.toLocaleString() : '—',
                                                cached: row.cachedReportedRuns > 0 ? row.cachedInputTokens.toLocaleString() : '—',
                                                output: row.outputReportedRuns > 0 ? row.outputTokens.toLocaleString() : '—',
                                            })
                                            : t('steward.tokensUnreported')}
                                    </Text>
                                </View>
                            ))}
                        </View>
                    )}
                </View>
            </ItemGroup>

            {/* 5. Decision Memory (confirmation-ops aligned: edit/revoke lives HERE) */}
            <ItemGroup title={t('steward.memorySectionTitle')}>
                <View style={styles.cardPadding}>
                    <View style={styles.calloutBox}>
                        <Text style={styles.calloutText}>{t('steward.memoryBoundaryCallout')}</Text>
                    </View>

                    <View style={styles.memoryHeaderRow}>
                        <Text style={styles.fieldLabel}>{t('steward.preferenceGroupTitle')}</Text>
                        <Pressable
                            testID="steward-memory-add-btn"
                            accessibilityRole="button"
                            disabled={saving || !canEditMachine}
                            onPress={() => openMemoryEditor()}
                            style={({ pressed }) => [styles.smallActionBtn, !canEditMachine && styles.stepBtnDisabled, pressed && styles.choiceChipPressed]}
                        >
                            <Text style={styles.smallActionBtnText}>{t('steward.addPreference')}</Text>
                        </Pressable>
                    </View>

                    {editingMemory && (
                        <View style={styles.editorBox} testID="steward-memory-editor">
                            <Text style={styles.editorHeading}>
                                {editingMemory.id ? t('steward.editPreferenceTitle') : t('steward.newPreferenceTitle')}
                            </Text>
                            <View style={styles.chipRow}>
                                {(['positive', 'negative'] as const).map(polarity => {
                                    const selected = editingMemory.polarity === polarity;
                                    return (
                                        <Pressable
                                            key={polarity}
                                            testID={`steward-edit-polarity-${polarity}`}
                                            accessibilityRole="button"
                                            onPress={() => setEditingMemory(prev => prev ? { ...prev, polarity } : null)}
                                            style={({ pressed }) => [
                                                styles.choiceChip,
                                                selected && styles.choiceChipSelected,
                                                pressed && styles.choiceChipPressed,
                                            ]}
                                        >
                                            <Text style={[styles.choiceChipText, selected && styles.choiceChipTextSelected]}>
                                                {polarity === 'positive' ? t('steward.polarityPositive') : t('steward.polarityNegative')}
                                            </Text>
                                        </Pressable>
                                    );
                                })}
                                {(['project', 'global'] as const).map(scope => {
                                    const selected = editingMemory.scope === scope;
                                    return (
                                        <Pressable
                                            key={scope}
                                            testID={`steward-edit-scope-${scope}`}
                                            accessibilityRole="button"
                                            onPress={() => setEditingMemory(prev => prev ? { ...prev, scope } : null)}
                                            style={({ pressed }) => [
                                                styles.choiceChip,
                                                selected && styles.choiceChipSelected,
                                                pressed && styles.choiceChipPressed,
                                            ]}
                                        >
                                            <Text style={[styles.choiceChipText, selected && styles.choiceChipTextSelected]}>
                                                {scope === 'project' ? t('steward.scopeProject') : t('steward.scopeGlobal')}
                                            </Text>
                                        </Pressable>
                                    );
                                })}
                            </View>
                            {editingMemory.scope === 'project' && (
                                <TextInput
                                    testID="steward-edit-scope-target"
                                    value={editingMemory.scopeTarget}
                                    onChangeText={scopeTarget => setEditingMemory(prev => prev ? { ...prev, scopeTarget } : null)}
                                    placeholder={t('steward.scopeTargetPlaceholder')}
                                    placeholderTextColor={theme.colors.textSecondary}
                                    style={styles.textInput}
                                />
                            )}
                            <TextInput
                                testID="steward-edit-trigger"
                                value={editingMemory.trigger}
                                onChangeText={trigger => setEditingMemory(prev => prev ? { ...prev, trigger } : null)}
                                placeholder={t('steward.triggerPlaceholder')}
                                placeholderTextColor={theme.colors.textSecondary}
                                style={styles.textInput}
                            />
                            <TextInput
                                testID="steward-edit-choice"
                                value={editingMemory.choice}
                                onChangeText={choice => setEditingMemory(prev => prev ? { ...prev, choice } : null)}
                                placeholder={t('steward.choicePlaceholder')}
                                placeholderTextColor={theme.colors.textSecondary}
                                style={styles.textInput}
                            />
                            <View style={styles.editorActions}>
                                <Pressable
                                    testID="steward-edit-cancel"
                                    accessibilityRole="button"
                                    onPress={() => setEditingMemory(null)}
                                    style={({ pressed }) => [styles.smallActionBtn, pressed && styles.choiceChipPressed]}
                                >
                                    <Text style={styles.smallActionBtnText}>{t('common.cancel')}</Text>
                                </Pressable>
                                <Pressable
                                    testID="steward-edit-save"
                                    accessibilityRole="button"
                                    disabled={saving || !canEditMachine || !editingMemory.trigger.trim() || !editingMemory.choice.trim()}
                                    onPress={() => { void saveMemoryDraft(); }}
                                    style={({ pressed }) => [styles.primaryBtn, pressed && styles.choiceChipPressed]}
                                >
                                    <Text style={styles.primaryBtnText}>{t('common.save')}</Text>
                                </Pressable>
                            </View>
                        </View>
                    )}

                    {preferenceRules.length === 0 ? (
                        <Text style={styles.mutedNote}>{t('steward.noMemoriesYet')}</Text>
                    ) : (
                        <View style={styles.memoryList} testID="steward-memory-list">
                            {preferenceRules.map(rule => {
                                const revoked = rule.state === 'revoked';
                                return (
                                    <View key={rule.id} style={[styles.memoryCard, revoked && styles.memoryCardRevoked]} testID={`steward-memory-${rule.id}`}>
                                        <View style={styles.memoryBadges}>
                                            <Text style={styles.memTag}>
                                                {rule.polarity === 'negative' ? t('steward.polarityNegative') : t('steward.polarityPositive')}
                                            </Text>
                                            <Text style={styles.memTag}>
                                                {rule.scope === 'global'
                                                    ? t('steward.scopeGlobal')
                                                    : rule.scopeTarget || t('steward.scopeProject')}
                                            </Text>
                                            <Text style={styles.memTag}>
                                                {revoked ? t('steward.stateRevoked') : t('steward.stateActive')}
                                            </Text>
                                        </View>
                                        <Text style={styles.memoryTrigger}>{rule.trigger}</Text>
                                        <Text style={styles.memoryChoice}>{`→ ${rule.choice}`}</Text>
                                        <View style={styles.memoryFooter}>
                                            <Text style={styles.memoryEvidence}>
                                                {t('steward.memoryEvidence', { count: rule.evidenceCount, label: localizeEvidenceLabel(rule.evidenceLabel) })}
                                            </Text>
                                            <View style={styles.memoryRowActions}>
                                                <Pressable
                                                    testID={`steward-memory-edit-${rule.id}`}
                                                    accessibilityRole="button"
                                                    disabled={saving || !canEditMachine}
                                                    onPress={() => openMemoryEditor(rule)}
                                                    style={({ pressed }) => [styles.smallActionBtn, !canEditMachine && styles.stepBtnDisabled, pressed && styles.choiceChipPressed]}
                                                >
                                                    <Text style={styles.smallActionBtnText}>{t('steward.editRule')}</Text>
                                                </Pressable>
                                                <Pressable
                                                    testID={`steward-memory-toggle-${rule.id}`}
                                                    accessibilityRole="button"
                                                    disabled={saving || !canEditMachine}
                                                    onPress={() => { void handleToggleMemory(rule); }}
                                                    style={({ pressed }) => [styles.smallActionBtn, !canEditMachine && styles.stepBtnDisabled, pressed && styles.choiceChipPressed]}
                                                >
                                                    <Text style={styles.smallActionBtnText}>
                                                        {revoked ? t('steward.restoreRule') : t('steward.revokeRule')}
                                                    </Text>
                                                </Pressable>
                                                <Pressable
                                                    testID={`steward-memory-delete-${rule.id}`}
                                                    accessibilityRole="button"
                                                    disabled={saving || !canEditMachine}
                                                    onPress={() => { void handleDeleteMemory(rule.id); }}
                                                    style={({ pressed }) => [styles.smallActionBtn, !canEditMachine && styles.stepBtnDisabled, pressed && styles.choiceChipPressed]}
                                                >
                                                    <Ionicons name="trash-outline" size={14} color={theme.colors.textDestructive} />
                                                </Pressable>
                                            </View>
                                        </View>
                                    </View>
                                );
                            })}
                        </View>
                    )}

                    <View style={styles.grantReservedBox} testID="steward-action-grants-reserved">
                        <Text style={styles.fieldLabel}>{t('steward.actionGrantGroupTitle')}</Text>
                        <Text style={styles.mutedNote}>{t('steward.actionGrantReservedDesc')}</Text>
                    </View>
                </View>
            </ItemGroup>
        </ItemList>
    );
});

const styles = StyleSheet.create(theme => ({
    cardPadding: {
        paddingHorizontal: 16,
        paddingVertical: 12,
        gap: 10,
    },
    emptyCard: {
        padding: 24,
        alignItems: 'center',
        gap: 8,
    },
    emptyTitle: {
        fontSize: 15,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    emptyDesc: {
        fontSize: 13,
        color: theme.colors.textSecondary,
        textAlign: 'center',
        lineHeight: 19,
        ...Typography.default(),
    },
    errorBanner: {
        marginHorizontal: 16,
        marginTop: 8,
        padding: 10,
        borderRadius: 10,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.textDestructive,
    },
    errorText: {
        fontSize: 12.5,
        color: theme.colors.textDestructive,
        ...Typography.default(),
    },
    modeGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 10,
    },
    modeCard: {
        flex: 1,
        minWidth: 220,
        padding: 12,
        borderRadius: 11,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        gap: 6,
    },
    modeCardActive: {
        borderColor: theme.colors.accent,
    },
    modeCardPlanned: {
        opacity: 0.72,
    },
    modeTop: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 6,
    },
    modeTitle: {
        fontSize: 13,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    modeDesc: {
        fontSize: 12,
        lineHeight: 17,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    autoCapRow: {
        marginTop: 4,
        paddingTop: 8,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.divider,
        gap: 6,
    },
    autoCapLabel: {
        fontSize: 11.5,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    activePill: {
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 999,
        backgroundColor: theme.colors.surface,
        borderWidth: 1,
        borderColor: theme.colors.accent,
    },
    activePillText: {
        fontSize: 10.5,
        color: theme.colors.accent,
        ...Typography.default('semiBold'),
    },
    plannedPill: {
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 999,
        backgroundColor: theme.colors.surface,
        borderWidth: 1,
        borderColor: theme.colors.divider,
    },
    plannedPillText: {
        fontSize: 10.5,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    fieldLabel: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    fieldSpacer: {
        marginTop: 6,
    },
    chipRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
    },
    choiceChip: {
        maxWidth: '100%',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 11,
        paddingVertical: 6,
        borderRadius: 9,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.divider,
    },
    choiceChipSelected: {
        backgroundColor: theme.colors.surfaceSelected,
        borderColor: theme.colors.accent,
    },
    choiceChipPressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    choiceChipText: {
        flexShrink: 1,
        fontSize: 12.5,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    choiceChipTextSelected: {
        color: theme.colors.text,
    },
    inlineInputRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    textInput: {
        flex: 1,
        minHeight: 36,
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: 9,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        fontSize: 13,
        color: theme.colors.text,
        ...Typography.default(),
    },
    smallActionBtn: {
        minHeight: 32,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 8,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        alignItems: 'center',
        justifyContent: 'center',
    },
    smallActionBtnText: {
        fontSize: 12,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    primaryBtn: {
        minHeight: 32,
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 8,
        backgroundColor: theme.colors.button.primary.background,
        alignItems: 'center',
        justifyContent: 'center',
    },
    primaryBtnText: {
        fontSize: 12,
        color: theme.colors.button.primary.tint,
        ...Typography.default('semiBold'),
    },
    thresholdList: {
        paddingHorizontal: 16,
    },
    thresholdRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        paddingVertical: 11,
    },
    thresholdDivider: {
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.divider,
    },
    thresholdMeta: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
    thresholdTitle: {
        fontSize: 13.5,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    thresholdHint: {
        fontSize: 11.5,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    stepper: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        padding: 3,
        borderRadius: 9,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.divider,
    },
    stepBtn: {
        width: 26,
        height: 26,
        borderRadius: 6,
        backgroundColor: theme.colors.surface,
        alignItems: 'center',
        justifyContent: 'center',
    },
    stepBtnDisabled: {
        opacity: 0.45,
    },
    stepBtnText: {
        fontSize: 15,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    stepValue: {
        minWidth: 36,
        textAlign: 'center',
        fontSize: 12.5,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    statsHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 8,
    },
    kpiGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
    },
    kpiCard: {
        flex: 1,
        minWidth: 130,
        padding: 10,
        borderRadius: 10,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        gap: 2,
    },
    kpiValue: {
        fontSize: 18,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    kpiLabel: {
        fontSize: 11.5,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    kpiSub: {
        fontSize: 10.5,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    modelUsageList: {
        gap: 8,
    },
    modelUsageRow: {
        padding: 10,
        borderRadius: 10,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        gap: 4,
    },
    modelUsageHead: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    modelUsageName: {
        flex: 1,
        fontSize: 12.5,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    modelUsageCount: {
        fontSize: 11.5,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    modelUsageTokens: {
        fontSize: 11.5,
        color: theme.colors.textSecondary,
        ...Typography.mono(),
    },
    calloutBox: {
        padding: 10,
        borderRadius: 10,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.divider,
    },
    calloutText: {
        fontSize: 12,
        lineHeight: 18,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    memoryHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    editorBox: {
        padding: 12,
        borderRadius: 11,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.accent,
        gap: 8,
    },
    editorHeading: {
        fontSize: 13,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    editorActions: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        gap: 8,
        marginTop: 2,
    },
    memoryList: {
        gap: 8,
    },
    memoryCard: {
        padding: 11,
        borderRadius: 10,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        gap: 4,
    },
    memoryCardRevoked: {
        opacity: 0.56,
    },
    memoryBadges: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 6,
    },
    memTag: {
        fontSize: 10.5,
        color: theme.colors.textSecondary,
        paddingHorizontal: 7,
        paddingVertical: 1,
        borderRadius: 999,
        backgroundColor: theme.colors.surface,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        ...Typography.default('semiBold'),
    },
    memoryTrigger: {
        fontSize: 12.5,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    memoryChoice: {
        fontSize: 12.5,
        color: theme.colors.text,
        ...Typography.default(),
    },
    memoryFooter: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 8,
        marginTop: 4,
    },
    memoryEvidence: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    memoryRowActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    grantReservedBox: {
        marginTop: 4,
        padding: 11,
        borderRadius: 10,
        borderWidth: 1,
        borderStyle: 'dashed',
        borderColor: theme.colors.divider,
        gap: 4,
    },
    mutedNote: {
        fontSize: 12,
        lineHeight: 17,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
}));
