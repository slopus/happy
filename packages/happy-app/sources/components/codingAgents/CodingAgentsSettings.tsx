import * as React from 'react';
import * as RN from 'react-native';
import { ActivityIndicator, Pressable, Switch, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { supportedCodingAgentIds, type CodingAgentId, type CodingAgentObservation } from '@slopus/happy-wire';
import { ItemList } from '@/components/ItemList';
import { layout } from '@/components/layout';
import { SettingsScopeBar } from '@/components/settings/SettingsScopeBar';
import { SettingsSelect, type SettingsSelectOption } from '@/components/settings/SettingsSelect';
import { Typography } from '@/constants/Typography';
import { mapMetadataOptions } from '@/components/modelModeOptions';
import { useAntigravityModelCatalog } from '@/hooks/useAntigravityModelCatalog';
import { useClaudeModelCatalog } from '@/hooks/useClaudeModelCatalog';
import { useCodexAccounts } from '@/hooks/useCodexAccounts';
import { useCodexModelCatalog } from '@/hooks/useCodexModelCatalog';
import { useNewSessionDraft } from '@/hooks/useNewSessionDraft';
import {
    setAgentDefaultOverride,
    type AgentDefaultField,
    type AgentDefaultOverrides,
    type AgentKey,
} from '@/sync/agentDefaults';
import { storage, useAllMachines, useSettingMutable } from '@/sync/storage';
import type { Metadata } from '@/sync/storageTypes';
import { getCurrentLanguage, t } from '@/text';
import { isMachineOnline } from '@/utils/machineUtils';
import { AgentDefaultsFields, clearSingleAgentOverrides, hasAnyAgentOverride } from './AgentDefaultsFields';
import { CodingAgentIcon } from './CodingAgentIcon';
import { inspectCodingAgents, updateCodingAgent } from './codingAgentOps';

export const codingAgentLabels: Record<CodingAgentId, string> = {
    codex: 'Codex',
    claude: 'Claude Code',
    opencode: 'OpenCode',
    antigravity: 'Antigravity',
    gemini: 'Gemini CLI',
    openclaw: 'OpenClaw',
};

const WIDE_MASTER_DETAIL_BREAKPOINT = 680;

function useSafeWindowWidth(): number {
    try {
        const hook = (RN as Record<string, unknown>).useWindowDimensions;
        return typeof hook === 'function' ? (hook as () => { width: number })().width : 1024;
    } catch {
        return 1024;
    }
}

function isWebPlatform(): boolean {
    try {
        return (RN as Record<string, any>).Platform?.OS === 'web';
    } catch {
        return false;
    }
}

function isZhLocaleSafe(): boolean {
    try {
        return getCurrentLanguage().startsWith('zh');
    } catch {
        return false;
    }
}

export default function CodingAgentsSettings() {
    const { theme } = useUnistyles();
    const windowWidth = useSafeWindowWidth();
    const isWide = windowWidth >= WIDE_MASTER_DETAIL_BREAKPOINT;
    const isZh = isZhLocaleSafe();
    const isWeb = isWebPlatform();

    const params = useLocalSearchParams<{ machineId?: string; agent?: string }>();
    const machines = useAllMachines({ includeOffline: true });
    const draftMachine = useNewSessionDraft((s) => s.selectedMachineId);
    const [machineId, setMachineId] = React.useState(params.machineId || draftMachine || machines[0]?.id || '');

    React.useEffect(() => {
        if (params.machineId) setMachineId(params.machineId);
    }, [params.machineId]);

    React.useEffect(() => {
        if (!machineId && machines.length) {
            setMachineId(draftMachine || machines[0]!.id);
        }
    }, [machineId, draftMachine, machines]);

    const supportedAgentIds: readonly CodingAgentId[] = supportedCodingAgentIds;
    const initialAgent: CodingAgentId = params.agent && supportedAgentIds.includes(params.agent as CodingAgentId)
        ? (params.agent as CodingAgentId)
        : (supportedAgentIds[0] ?? 'codex');
    const [selectedAgentId, setSelectedAgentId] = React.useState<CodingAgentId>(initialAgent);
    const [hoveredAgentId, setHoveredAgentId] = React.useState<CodingAgentId | null>(null);

    const machine = machines.find((item) => item.id === machineId);
    const online = !!machine && isMachineOnline(machine);

    // Model defaults are scoped to the selected machine (and Codex account).
    // The daemon's live model catalog is the source of truth whenever supported;
    // static options remain a disconnected/older-daemon fallback.
    const catalogDirectory = machine?.metadata?.homeDir ?? null;
    const codexAccounts = useCodexAccounts();
    const codexAccountProfileId = codexAccounts.loading || codexAccounts.error
        ? undefined
        : codexAccounts.bindings.find((binding) => binding.machineId === machineId)?.profileId ?? null;
    const codexCatalog = useCodexModelCatalog({
        machineId: machineId || null,
        directory: catalogDirectory,
        accountScopeKey: codexAccountProfileId ?? null,
        expectedCodexAccountProfileId: codexAccountProfileId,
        enabled: selectedAgentId === 'codex'
            && online
            && !codexAccounts.loading
            && !codexAccounts.error
            && machine?.metadata?.codexModelCatalog === 1
            && Boolean(catalogDirectory),
        cacheEnabled: selectedAgentId === 'codex'
            && !codexAccounts.loading
            && !codexAccounts.error
            && Boolean(catalogDirectory),
    });
    const antigravityCatalog = useAntigravityModelCatalog({
        machineId: machineId || null,
        directory: catalogDirectory,
        enabled: selectedAgentId === 'antigravity'
            && online
            && machine?.metadata?.antigravityModelCatalog === 1
            && Boolean(catalogDirectory),
    });
    const claudeCatalog = useClaudeModelCatalog({
        machineId: machineId || null,
        directory: catalogDirectory,
        enabled: selectedAgentId === 'claude'
            && online
            && Boolean(catalogDirectory),
    });
    const liveCatalogRefreshRef = React.useRef<Partial<Record<CodingAgentId, () => Promise<void>>>>({});
    liveCatalogRefreshRef.current = {
        codex: codexCatalog.refresh,
        antigravity: antigravityCatalog.refresh,
        claude: claudeCatalog.refresh,
    };
    const liveModelCatalog = React.useMemo(() => {
        if (selectedAgentId === 'codex') {
            return {
                options: codexCatalog.catalog?.models.length ? mapMetadataOptions(codexCatalog.catalog.models) : null,
                metadata: codexCatalog.catalog ? {
                    host: machine?.metadata?.host ?? '',
                    path: catalogDirectory ?? '',
                    flavor: 'codex',
                    models: codexCatalog.catalog.models,
                    modelsUpdatedAt: codexCatalog.catalog.observedAt,
                } as Metadata : null,
                fresh: Boolean(codexCatalog.fresh && codexCatalog.catalog?.models.length),
            };
        }
        if (selectedAgentId === 'antigravity') {
            return {
                options: antigravityCatalog.catalog?.models.length ? mapMetadataOptions(antigravityCatalog.catalog.models) : null,
                metadata: antigravityCatalog.catalog ? {
                    host: machine?.metadata?.host ?? '',
                    path: catalogDirectory ?? '',
                    flavor: 'antigravity',
                    models: antigravityCatalog.catalog.models,
                    modelsUpdatedAt: antigravityCatalog.catalog.observedAt,
                    currentModelCode: antigravityCatalog.catalog.currentModelCode ?? undefined,
                    thoughtLevels: antigravityCatalog.catalog.thoughtLevels,
                    currentThoughtLevelCode: antigravityCatalog.catalog.currentThoughtLevelCode ?? undefined,
                } as Metadata : null,
                fresh: Boolean(antigravityCatalog.verified && antigravityCatalog.catalog?.models.length),
            };
        }
        if (selectedAgentId === 'claude') {
            return {
                options: claudeCatalog.catalog?.models.length ? mapMetadataOptions(claudeCatalog.catalog.models) : null,
                metadata: claudeCatalog.catalog ? {
                    host: machine?.metadata?.host ?? '',
                    path: catalogDirectory ?? '',
                    flavor: 'claude',
                    models: claudeCatalog.catalog.models,
                    modelsUpdatedAt: claudeCatalog.catalog.observedAt,
                } as Metadata : null,
                fresh: Boolean(claudeCatalog.catalog?.models.length && !claudeCatalog.loading && !claudeCatalog.error),
            };
        }
        return { options: undefined, metadata: undefined, fresh: undefined };
    }, [
        selectedAgentId,
        codexCatalog.catalog,
        codexCatalog.fresh,
        antigravityCatalog.catalog,
        antigravityCatalog.verified,
        claudeCatalog.catalog,
        claudeCatalog.loading,
        claudeCatalog.error,
        machine?.metadata?.host,
        catalogDirectory,
    ]);

    const [configured, setConfigured] = useSettingMutable('codingAgentMachines');
    const [agentDefaultOverrides, setAgentDefaultOverrides] = useSettingMutable('agentDefaultOverrides');

    const selection = configured[machineId] ?? ['codex'];
    const enabled = supportedCodingAgentIds.filter((id) => selection.includes(id));

    const [observations, setObservations] = React.useState<CodingAgentObservation[]>([]);
    const [busy, setBusy] = React.useState<'inspect' | CodingAgentId | null>(null);
    const [checking, setChecking] = React.useState<CodingAgentId | null>(null);
    const [rowNotices, setRowNotices] = React.useState<Partial<Record<CodingAgentId, string>>>({});
    const [notice, setNotice] = React.useState('');
    const generation = React.useRef(0);
    const inFlight = React.useRef(false);

    const refresh = React.useCallback(async (checkUpdates: boolean, id?: CodingAgentId) => {
        if (!online || inFlight.current) return;
        inFlight.current = true;
        const current = generation.current;
        setBusy(id ?? 'inspect');
        setChecking(id ?? null);
        setNotice('');
        if (id) setRowNotices((items) => ({ ...items, [id]: undefined }));
        try {
            const result = id
                ? await inspectCodingAgents(machineId, checkUpdates, id)
                : await inspectCodingAgents(machineId, checkUpdates);
            if (current === generation.current) {
                setObservations((items) => (
                    id
                        ? [...items.filter((item) => item.id !== id), ...result.agents.filter((item) => item.id === id)]
                        : result.agents
                ));
                if (id) void liveCatalogRefreshRef.current[id]?.().catch(() => {});
            }
        } catch {
            if (current === generation.current) {
                if (id) setRowNotices((items) => ({ ...items, [id]: t('codingAgents.unavailable') }));
                else setNotice(t('codingAgents.unavailable'));
            }
        } finally {
            if (current === generation.current) {
                inFlight.current = false;
                setBusy(null);
                setChecking(null);
            }
        }
    }, [machineId, online]);

    React.useEffect(() => {
        generation.current += 1;
        setObservations([]);
        setNotice('');
        setRowNotices({});
        setBusy(null);
        setChecking(null);
        inFlight.current = false;
        void refresh(false);
        return () => {
            generation.current += 1;
        };
    }, [refresh]);

    const toggle = (id: CodingAgentId, value: boolean) => {
        // Read the shared store at the action boundary so another settings view
        // cannot be overwritten by a stale render from this page.
        const latest = storage.getState().settings.codingAgentMachines;
        const currentSelection = latest[machineId] ?? ['codex'];
        setConfigured({
            ...latest,
            [machineId]: value
                ? [...new Set([...currentSelection, id])]
                : currentSelection.filter((agent) => agent !== id),
        });
    };

    const update = async (agent: CodingAgentObservation) => {
        if (!agent.updateToken || inFlight.current || !online) return;
        inFlight.current = true;
        const current = generation.current;
        setBusy(agent.id);
        setNotice('');
        setRowNotices((items) => ({ ...items, [agent.id]: undefined }));
        try {
            const result = await updateCodingAgent(machineId, agent.id, agent.updateToken);
            if (current !== generation.current) return;
            setRowNotices((items) => ({
                ...items,
                [agent.id]: t(result.success ? 'codingAgents.updated' : 'codingAgents.failed'),
            }));
            // Consume the preview token even on failure; a retry requires a new
            // user-triggered check and never silently replays an install.
            setObservations((items) => items.map((item) => (
                item.id === agent.id ? (result.agent ?? { ...item, updateToken: undefined }) : item
            )));
            if (result.success) void liveCatalogRefreshRef.current[agent.id]?.().catch(() => {});
        } catch {
            if (current === generation.current) {
                setRowNotices((items) => ({ ...items, [agent.id]: t('codingAgents.failed') }));
                setObservations((items) => items.map((item) => (
                    item.id === agent.id ? { ...item, updateToken: undefined } : item
                )));
            }
        } finally {
            if (current === generation.current) {
                inFlight.current = false;
                setBusy(null);
            }
        }
    };

    const updateOverride = React.useCallback((
        agent: AgentKey,
        field: AgentDefaultField,
        value: string | null,
    ) => {
        setAgentDefaultOverrides(setAgentDefaultOverride(agentDefaultOverrides, agent, field, value));
        useNewSessionDraft.getState().reconcileCodexDefaults();
    }, [agentDefaultOverrides, setAgentDefaultOverrides]);

    const clearAllOverrides = React.useCallback(() => {
        setAgentDefaultOverrides({});
        useNewSessionDraft.getState().reconcileCodexDefaults();
    }, [setAgentDefaultOverrides]);

    const clearSelectedAgentOverrides = React.useCallback((agent: AgentKey) => {
        setAgentDefaultOverrides(clearSingleAgentOverrides(agentDefaultOverrides, agent));
        useNewSessionDraft.getState().reconcileCodexDefaults();
    }, [agentDefaultOverrides, setAgentDefaultOverrides]);

    const machineOptions = React.useMemo<SettingsSelectOption<string>[]>(
        () => machines.map((item) => {
            const onlineState = isMachineOnline(item);
            return {
                value: item.id,
                label: item.metadata?.displayName || item.metadata?.host || item.id,
                description: item.metadata?.host && item.metadata?.displayName && item.metadata.displayName !== item.metadata.host
                    ? item.metadata.host
                    : undefined,
                meta: onlineState ? t('codingAgents.online') : t('codingAgents.offline'),
                testID: `coding-agents-machine-option-${item.id}`,
            };
        }),
        [machines],
    );

    const anyOverrides = Object.keys((agentDefaultOverrides ?? {}) as AgentDefaultOverrides).length > 0;
    const selectedObservation = observations.find((item) => item.id === selectedAgentId);
    const selectedInstalled = selectedObservation?.installed === true || machine?.metadata?.cliAvailability?.[selectedAgentId] === true;
    const selectedStatus = !online
        ? t('codingAgents.offline')
        : !selectedInstalled
            ? t('codingAgents.notInstalled')
            : selectedObservation?.version
                ? `CLI ${selectedObservation.version}`
                : t('codingAgents.detected');
    const selectedHasOverrides = hasAnyAgentOverride(agentDefaultOverrides, selectedAgentId);

    return (
        <ItemList style={{ paddingTop: 0 }}>
            <SettingsScopeBar
                testID="coding-agents-scope-bar"
                items={machines.length > 0 ? [{
                    key: 'machine',
                    label: isZh ? '位于' : 'On',
                    control: (
                        <SettingsSelect
                            testID="coding-agents-machine-select"
                            accessibilityLabel={t('codingAgents.machine')}
                            title={t('codingAgents.machine')}
                            size="compact"
                            align="left"
                            value={machineId}
                            options={machineOptions}
                            disabled={!!busy && busy !== 'inspect'}
                            triggerIcon={<Ionicons name="laptop-outline" size={14} color={theme.colors.textSecondary} />}
                            onChange={(nextMachineId) => setMachineId(nextMachineId)}
                        />
                    ),
                }] : []}
                actions={anyOverrides ? (
                    <Pressable
                        testID="coding-agents-clear-all-overrides"
                        accessibilityRole="button"
                        accessibilityLabel={t('agentDefaults.clearOverrides')}
                        onPress={clearAllOverrides}
                        style={({ pressed }) => [
                            styles.ghostAction,
                            { borderColor: theme.colors.divider },
                            pressed && { backgroundColor: theme.colors.surfacePressed },
                        ]}
                    >
                        <Ionicons name="refresh-outline" size={14} color={theme.colors.textSecondary} />
                        <Text style={[styles.ghostActionText, { color: theme.colors.textSecondary }]}>
                            {t('agentDefaults.clearOverrides')}
                        </Text>
                    </Pressable>
                ) : null}
            />

            <View style={styles.sectionWrapper}>
                <View style={styles.sectionContainer}>
                    <View style={styles.sectionHeaderRow}>
                        <View style={styles.sectionHeaderLeft}>
                            <Text style={[styles.sectionTitle, { color: theme.colors.text }]}>
                                {t('settings.codingAgents')}
                            </Text>
                            <Text style={[styles.sectionMeta, { color: theme.colors.textSecondary }]}>
                                {enabled.length ? `${t('codingAgents.enabledCount')} ${enabled.length}` : t('codingAgents.noneEnabled')}
                            </Text>
                            {busy === 'inspect' ? <ActivityIndicator size="small" color={theme.colors.textLink} /> : null}
                        </View>
                    </View>

                    <View
                        testID="coding-agents-master-detail"
                        style={[
                            styles.splitCard,
                            !isWide && styles.splitCardStacked,
                            {
                                backgroundColor: theme.colors.surface,
                                borderColor: theme.colors.divider,
                            },
                        ]}
                    >
                        {/* Left Master List: Agent Providers */}
                        <View
                            testID="coding-agents-master-list"
                            style={[
                                styles.masterPane,
                                isWide ? styles.masterPaneWide : styles.masterPaneStacked,
                                {
                                    backgroundColor: theme.colors.surfaceHigh ?? theme.colors.surface,
                                    borderColor: theme.colors.divider,
                                },
                            ]}
                        >
                            {supportedCodingAgentIds.map((id, index) => {
                                const agent = observations.find((item) => item.id === id);
                                const installed = agent?.installed === true || machine?.metadata?.cliAvailability?.[id] === true;
                                const status = !online
                                    ? t('codingAgents.offline')
                                    : !installed
                                        ? t('codingAgents.notInstalled')
                                        : agent?.version
                                            ? `CLI ${agent.version}`
                                            : t('codingAgents.detected');
                                const isSelected = selectedAgentId === id;
                                const isHovered = hoveredAgentId === id;
                                const isOverridden = hasAnyAgentOverride(agentDefaultOverrides, id);

                                return (
                                    <View
                                        key={id}
                                        testID={`coding-agent-row-${id}`}
                                        style={[
                                            styles.providerRow,
                                            index > 0 && { borderTopWidth: StyleSheet.hairlineWidth ?? 1, borderTopColor: theme.colors.divider },
                                            isSelected && { backgroundColor: theme.colors.surfaceSelected },
                                            !isSelected && isHovered && { backgroundColor: theme.colors.surfacePressed },
                                        ]}
                                    >
                                        <Pressable
                                            testID={`coding-agent-select-${id}`}
                                            accessibilityRole="button"
                                            accessibilityLabel={codingAgentLabels[id]}
                                            accessibilityState={{ selected: isSelected }}
                                            onPress={() => setSelectedAgentId(id)}
                                            onHoverIn={isWeb ? () => setHoveredAgentId(id) : undefined}
                                            onHoverOut={isWeb ? () => setHoveredAgentId((prev) => (prev === id ? null : prev)) : undefined}
                                            style={({ pressed }) => [
                                                styles.providerSelectArea,
                                                !isSelected && pressed && { backgroundColor: theme.colors.surfacePressed },
                                                isWeb && ({ outlineStyle: 'none', outlineWidth: 0 } as any),
                                            ]}
                                        >
                                            <CodingAgentIcon agent={id} size={22} />
                                            <View style={styles.providerCopy}>
                                                <View style={styles.providerNameRow}>
                                                    <Text
                                                        numberOfLines={1}
                                                        style={[
                                                            styles.providerName,
                                                            { color: theme.colors.text },
                                                        ]}
                                                    >
                                                        {codingAgentLabels[id]}
                                                    </Text>
                                                    {agent?.updateToken ? (
                                                        <Ionicons
                                                            name="arrow-up-circle-outline"
                                                            size={14}
                                                            color={theme.colors.textLink}
                                                        />
                                                    ) : null}
                                                    {isOverridden ? (
                                                        <View
                                                            testID={`coding-agent-override-dot-${id}`}
                                                            style={[styles.overrideDot, { backgroundColor: theme.colors.accent }]}
                                                        />
                                                    ) : null}
                                                </View>
                                                <Text numberOfLines={1} style={[styles.secondary, { color: theme.colors.textSecondary }]}>
                                                    {status}
                                                </Text>
                                            </View>
                                        </Pressable>
                                        <View style={styles.providerSwitchWrap}>
                                            <Switch
                                                testID={`coding-agent-enable-${id}`}
                                                accessibilityLabel={`${t('codingAgents.enable')} ${codingAgentLabels[id]}`}
                                                value={enabled.includes(id)}
                                                disabled={!machineId || !!busy || (!installed && !enabled.includes(id))}
                                                onValueChange={(value) => toggle(id, value)}
                                                trackColor={{ false: theme.colors.divider, true: theme.colors.accent }}
                                            />
                                        </View>
                                    </View>
                                );
                            })}
                        </View>

                        {/* Right Detail Pane: Selected Provider Status, Update & Default Settings */}
                        <View testID={`coding-agent-detail-${selectedAgentId}`} style={styles.detailPane}>
                            <View style={[styles.detailHeader, { borderBottomColor: theme.colors.divider }]}>
                                <View style={styles.detailIdentity}>
                                    <CodingAgentIcon agent={selectedAgentId} size={26} />
                                    <View style={styles.detailTitleCol}>
                                        <Text style={[styles.detailTitle, { color: theme.colors.text }]}>
                                            {codingAgentLabels[selectedAgentId]}
                                        </Text>
                                        <Text style={[styles.secondary, { color: theme.colors.textSecondary }]}>
                                            {selectedStatus}
                                            {selectedObservation?.latestVersion
                                                ? ` · ${t('codingAgents.latest')} ${selectedObservation.latestVersion}`
                                                : ''}
                                        </Text>
                                    </View>
                                </View>

                                <View style={styles.detailActions}>
                                    <Pressable
                                        testID={`coding-agent-check-${selectedAgentId}`}
                                        accessibilityRole="button"
                                        accessibilityLabel={`${t('codingAgents.check')} ${codingAgentLabels[selectedAgentId]}`}
                                        disabled={!online || !!busy}
                                        onPress={() => void refresh(true, selectedAgentId)}
                                        style={({ pressed }) => [
                                            styles.actionButton,
                                            {
                                                backgroundColor: theme.colors.surface,
                                                borderColor: theme.colors.divider,
                                            },
                                            pressed && { backgroundColor: theme.colors.surfacePressed },
                                            (!online || !!busy) && styles.disabled,
                                        ]}
                                    >
                                        {checking === selectedAgentId ? (
                                            <ActivityIndicator size="small" color={theme.colors.textLink} />
                                        ) : (
                                            <Ionicons name="refresh-outline" size={14} color={theme.colors.textLink} />
                                        )}
                                        <Text style={[styles.actionText, { color: theme.colors.textLink }]}>
                                            {t('codingAgents.check')}
                                        </Text>
                                    </Pressable>

                                    {selectedObservation?.updateToken ? (
                                        <Pressable
                                            testID={`coding-agent-update-${selectedAgentId}`}
                                            accessibilityRole="button"
                                            accessibilityLabel={`${t('codingAgents.update')} ${codingAgentLabels[selectedAgentId]}`}
                                            disabled={!!busy || !online}
                                            onPress={() => void update(selectedObservation)}
                                            style={({ pressed }) => [
                                                styles.actionButton,
                                                {
                                                    backgroundColor: theme.colors.surfaceSelected,
                                                    borderColor: theme.colors.textLink,
                                                },
                                                pressed && { backgroundColor: theme.colors.surfacePressed },
                                                (!!busy || !online) && styles.disabled,
                                            ]}
                                        >
                                            {busy === selectedAgentId && checking !== selectedAgentId ? (
                                                <ActivityIndicator size="small" color={theme.colors.textLink} />
                                            ) : (
                                                <Ionicons name="download-outline" size={14} color={theme.colors.textLink} />
                                            )}
                                            <Text style={[styles.actionText, { color: theme.colors.textLink }]}>
                                                {t('codingAgents.update')} {selectedObservation.latestVersion}
                                            </Text>
                                        </Pressable>
                                    ) : null}

                                    {selectedHasOverrides ? (
                                        <Pressable
                                            testID={`coding-agent-reset-defaults-${selectedAgentId}`}
                                            accessibilityRole="button"
                                            accessibilityLabel={`${t('agentDefaults.useCodeDefault')} · ${codingAgentLabels[selectedAgentId]}`}
                                            onPress={() => clearSelectedAgentOverrides(selectedAgentId)}
                                            style={({ pressed }) => [
                                                styles.iconActionButton,
                                                { borderColor: theme.colors.divider },
                                                pressed && { backgroundColor: theme.colors.surfacePressed },
                                            ]}
                                        >
                                            <Ionicons name="refresh-outline" size={15} color={theme.colors.textSecondary} />
                                        </Pressable>
                                    ) : null}
                                </View>
                            </View>

                            {(selectedObservation?.reason === 'manual-update'
                                || selectedObservation?.reason === 'check-failed'
                                || rowNotices[selectedAgentId]
                                || notice) ? (
                                    <View style={[styles.noticeBlock, { borderBottomColor: theme.colors.divider }]}>
                                        {selectedObservation?.reason === 'manual-update' ? (
                                            <Text style={[styles.secondary, { color: theme.colors.textSecondary }]}>
                                                {t('codingAgents.manualUpdate')}
                                            </Text>
                                        ) : null}
                                        {selectedObservation?.reason === 'check-failed' ? (
                                            <Text style={[styles.secondary, { color: theme.colors.textSecondary }]}>
                                                {t('codingAgents.checkFailed')}
                                            </Text>
                                        ) : null}
                                        {rowNotices[selectedAgentId] ? (
                                            <Text accessibilityRole="alert" style={[styles.secondary, { color: theme.colors.textSecondary }]}>
                                                {rowNotices[selectedAgentId]}
                                            </Text>
                                        ) : null}
                                        {notice ? (
                                            <Text accessibilityRole="alert" style={[styles.secondary, { color: theme.colors.textSecondary }]}>
                                                {notice}
                                            </Text>
                                        ) : null}
                                    </View>
                                ) : null}

                            <View style={styles.defaultsSubheader}>
                                <Text style={[styles.defaultsSubheaderText, { color: theme.colors.textSecondary }]}>
                                    {t('agentDefaults.title')}
                                </Text>
                            </View>

                            <AgentDefaultsFields
                                agent={selectedAgentId}
                                overrides={agentDefaultOverrides}
                                onUpdateOverride={updateOverride}
                                modelOptions={liveModelCatalog.options}
                                modelMetadata={liveModelCatalog.metadata}
                                modelCatalogFresh={liveModelCatalog.fresh}
                            />
                        </View>
                    </View>

                    <Text style={[styles.footerText, { color: theme.colors.groupped?.sectionTitle ?? theme.colors.textSecondary }]}>
                        {t('codingAgents.explanation')}
                    </Text>
                </View>
            </View>
        </ItemList>
    );
}

const styles = StyleSheet.create((theme) => ({
    sectionWrapper: {
        alignItems: 'center',
        width: '100%',
    },
    sectionContainer: {
        width: '100%',
        maxWidth: layout.maxWidth,
        paddingHorizontal: 16,
        paddingTop: 6,
        paddingBottom: 24,
    },
    sectionHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 10,
        paddingHorizontal: 2,
    },
    sectionHeaderLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        flexWrap: 'wrap',
    },
    sectionTitle: {
        ...Typography.default('semiBold'),
        fontSize: 15,
        lineHeight: 20,
    },
    sectionMeta: {
        ...Typography.default('regular'),
        fontSize: 13,
        lineHeight: 18,
    },
    splitCard: {
        flexDirection: 'row',
        borderRadius: 14,
        borderWidth: StyleSheet.hairlineWidth ?? 1,
        overflow: 'hidden',
        minHeight: 310,
    },
    splitCardStacked: {
        flexDirection: 'column',
        minHeight: 0,
    },
    masterPane: {
        flexShrink: 0,
    },
    masterPaneWide: {
        width: 244,
        borderRightWidth: StyleSheet.hairlineWidth ?? 1,
    },
    masterPaneStacked: {
        width: '100%',
        borderBottomWidth: StyleSheet.hairlineWidth ?? 1,
    },
    providerRow: {
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 60,
    },
    providerSelectArea: {
        flex: 1,
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingLeft: 14,
        paddingRight: 8,
        paddingVertical: 11,
    },
    providerCopy: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
    providerNameRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    providerName: {
        ...Typography.default('semiBold'),
        fontSize: 14,
        lineHeight: 19,
        flexShrink: 1,
    },
    overrideDot: {
        width: 6,
        height: 6,
        borderRadius: 3,
        flexShrink: 0,
    },
    providerSwitchWrap: {
        paddingRight: 12,
        paddingLeft: 4,
        alignItems: 'center',
        justifyContent: 'center',
    },
    detailPane: {
        flex: 1,
        minWidth: 0,
    },
    detailHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 12,
        paddingHorizontal: 18,
        paddingVertical: 15,
        borderBottomWidth: StyleSheet.hairlineWidth ?? 1,
    },
    detailIdentity: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 11,
        flex: 1,
        minWidth: 160,
    },
    detailTitleCol: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
    detailTitle: {
        ...Typography.default('semiBold'),
        fontSize: 16,
        lineHeight: 22,
    },
    detailActions: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 8,
    },
    actionButton: {
        borderRadius: 8,
        borderWidth: 1,
        paddingHorizontal: 10,
        paddingVertical: 6,
        minHeight: 32,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    iconActionButton: {
        width: 32,
        height: 32,
        borderRadius: 8,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
    actionText: {
        ...Typography.default('regular'),
        fontSize: 13,
        lineHeight: 17,
    },
    ghostAction: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 10,
        paddingVertical: 5,
        minHeight: 30,
        borderRadius: 8,
        borderWidth: 1,
    },
    ghostActionText: {
        ...Typography.default('regular'),
        fontSize: 12.5,
    },
    noticeBlock: {
        paddingHorizontal: 18,
        paddingVertical: 10,
        gap: 4,
        borderBottomWidth: StyleSheet.hairlineWidth ?? 1,
    },
    defaultsSubheader: {
        paddingHorizontal: 16,
        paddingTop: 14,
        paddingBottom: 4,
    },
    defaultsSubheaderText: {
        ...Typography.default('semiBold'),
        fontSize: 12,
        lineHeight: 16,
        letterSpacing: 0.4,
        textTransform: 'uppercase',
    },
    secondary: {
        ...Typography.default('regular'),
        fontSize: 12.5,
        lineHeight: 17,
    },
    footerText: {
        ...Typography.default('regular'),
        fontSize: 13,
        lineHeight: 19,
        paddingHorizontal: 4,
        paddingTop: 10,
    },
    disabled: {
        opacity: 0.45,
    },
}));
