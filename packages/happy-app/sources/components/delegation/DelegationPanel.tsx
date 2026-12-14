import * as React from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, Switch, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { randomUUID } from 'expo-crypto';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { DelegationRoleInputSchema, type DecisionGateAction, type DelegationRole, type DelegationRoleInput, type DelegatedTask, type DelegatedTaskStatus, type DelegatedTaskSummary, type DelegatedTaskVersion } from '@slopus/happy-wire';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';
import { Modal } from '@/modal';
import { useMachine, useSession } from '@/sync/storage';
import { isHiddenRetiredSession } from '@/sync/retiredSessions';
import { listDelegationRoles, saveDelegationRole, deleteDelegationRole, readDelegatedTask, cancelDelegatedTask, resolveDelegatedTaskGate } from '@/sync/apiDelegation';
import { useRightSwipePanel } from '../RightSwipePanelHost';
import { PanelTabs, type PanelTab } from '../PanelTabs';
import { useSubagentInspector, type DelegatedTaskViewTab, type SubagentInspectorSelection } from '../subagent/SubagentInspectorContext';
import { DelegationDecisionGateCard } from './DelegationDecisionGateCard';

const EMPTY_ROLES: DelegationRole[] = [];
function roleInput(role: DelegationRole): DelegationRoleInput {
    return { id: role.id, name: role.name, description: role.description, agent: role.agent, model: role.model, effort: role.effort, autoDelegate: role.autoDelegate };
}
function newRole(): DelegationRoleInput {
    return { id: randomUUID(), name: '', description: '', agent: 'antigravity', model: '', autoDelegate: true };
}
function errorMessage(error: unknown) { return error instanceof Error ? error.message : t('delegation.requestFailed'); }
function agentLabel(agent: string) { return agent === 'antigravity' ? 'AGY' : 'Codex'; }
export function delegatedStatusLabel(status: DelegatedTaskStatus): string {
    switch (status) {
        case 'starting': return t('delegation.starting');
        case 'running': return t('delegation.running');
        case 'waiting-for-input': return t('delegation.waiting');
        case 'completed': return t('delegation.completed');
        case 'failed': return t('delegation.failed');
        case 'cancelled': return t('delegation.cancelled');
        case 'interrupted': return t('delegation.interrupted');
    }
}
function Button({ label, onPress, disabled, selected, destructive, testID }: {
    label: string; onPress: () => void; disabled?: boolean; selected?: boolean; destructive?: boolean; testID?: string;
}) {
    const [focused, setFocused] = React.useState(false);
    const [hovered, setHovered] = React.useState(false);
    return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled, selected }} disabled={disabled}
        testID={testID} onPress={onPress} onHoverIn={() => setHovered(true)} onHoverOut={() => setHovered(false)} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} hitSlop={5}
        style={(state: { pressed: boolean; hovered?: boolean }) => [styles.button, (state.pressed || hovered) && styles.pressed, selected && styles.selected, focused && styles.focused, disabled && styles.disabled]}>
        <Text style={[styles.buttonText, destructive && styles.error]}>{label}</Text>
    </Pressable>;
}

export { DelegatedTaskGroup } from './DelegatedTaskGroup';

export function DelegationInspectorPanel({
    sessionId,
    selection,
    onBack,
    onCompose,
    surfaceColor,
    embeddedInPane = false,
    paneActive = true,
    renderLiveChildSession,
}: {
    sessionId: string;
    selection: SubagentInspectorSelection;
    onBack: () => void;
    onCompose: (text: string) => void;
    surfaceColor?: string;
    embeddedInPane?: boolean;
    paneActive?: boolean;
    renderLiveChildSession?: (childSessionId: string, options?: { active?: boolean }) => React.ReactNode;
}) {
    const panel = useRightSwipePanel();
    React.useEffect(() => {
        if (embeddedInPane) return;
        return panel?.registerBackHandler(() => { onBack(); return true; });
    }, [embeddedInPane, panel, onBack]);
    const compose = (text: string) => {
        if (!embeddedInPane && panel?.isOpen) panel.closePanel(() => onCompose(text));
        else onCompose(text);
    };
    return selection.kind === 'agent-roles'
        ? <AgentRolesPanel key={`${sessionId}:roles`} sessionId={sessionId} initialRoleId={selection.roleId} surfaceColor={surfaceColor} onBack={onBack} onCompose={compose} />
        : <DelegatedTaskPanel
            key={`${selection.parentSessionId ?? sessionId}:${selection.id}`}
            sessionId={selection.parentSessionId ?? sessionId}
            taskId={selection.id}
            readOnly={!!selection.parentSessionId && selection.parentSessionId !== sessionId}
            surfaceColor={surfaceColor}
            embeddedInPane={embeddedInPane}
            paneActive={paneActive}
            renderLiveChildSession={renderLiveChildSession}
            onBack={onBack}
            onCompose={compose}
        />;
}

function Header({ title, subtitle, onBack }: { title: string; subtitle?: string; onBack: () => void }) {
    const { theme } = useUnistyles();
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    return <View style={styles.panelHeader}><Pressable accessibilityRole="button" accessibilityLabel={t('common.back')} onPress={onBack}
        onHoverIn={() => setHovered(true)} onHoverOut={() => setHovered(false)} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        style={({ pressed }) => [styles.back, (pressed || hovered) && styles.pressed, focused && styles.focused]} hitSlop={8} testID="delegation-panel-back"><Ionicons name="arrow-back" size={20} color={theme.colors.text} /></Pressable>
        <View style={styles.rowCopy}><Text numberOfLines={2} style={styles.heading}>{title}</Text>{subtitle ? <Text numberOfLines={2} style={styles.caption}>{subtitle}</Text> : null}</View></View>;
}

function AgentRolesPanel({ sessionId, initialRoleId, onBack, onCompose, surfaceColor }: { sessionId: string; initialRoleId?: string; onBack: () => void; onCompose: (text: string) => void; surfaceColor?: string }) {
    const session = useSession(sessionId);
    const inspector = useSubagentInspector();
    const { theme } = useUnistyles();
    const initialRoles = inspector?.delegationRoles ?? session?.metadata?.delegationV2?.roles ?? session?.metadata?.delegationRoles ?? EMPTY_ROLES;
    const canUseTools = session?.metadata?.capabilities?.delegation === 1;
    const [roles, setRoles] = React.useState(initialRoles);
    const [selectedId, setSelectedId] = React.useState(initialRoleId ?? 'new');
    const cache = inspector?.roleDrafts;
    const [draft, setDraft] = React.useState<DelegationRoleInput>(() => cache?.current.get(initialRoleId ?? 'new')
        ?? (initialRoles.find(role => role.id === initialRoleId) ? roleInput(initialRoles.find(role => role.id === initialRoleId)!) : newRole()));
    const [busy, setBusy] = React.useState(false);
    const [loading, setLoading] = React.useState(canUseTools);
    const [error, setError] = React.useState<string | null>(null);
    const [notice, setNotice] = React.useState<string | null>(null);
    const alive = React.useRef(true);
    const updateDraft = (patch: Partial<DelegationRoleInput>) => setDraft(current => {
        const next = { ...current, ...patch }; cache?.current.set(selectedId, next); return next;
    });
    const applyRoles = (next: DelegationRole[]) => { setRoles(next); inspector?.setDelegationRoles?.(next); };
    const load = React.useCallback(async () => {
        if (!canUseTools) { setLoading(false); return; }
        setLoading(true); setError(null);
        try { const next = await listDelegationRoles(sessionId); if (alive.current) { setRoles(next); inspector?.setDelegationRoles?.(next); } }
        catch (failure) { if (alive.current) setError(errorMessage(failure)); }
        finally { if (alive.current) setLoading(false); }
    }, [sessionId, canUseTools]);
    React.useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; }; }, [load]);
    const choose = (id: string) => {
        cache?.current.set(selectedId, draft);
        setSelectedId(id); setError(null); setNotice(null);
        setDraft(cache?.current.get(id) ?? (roles.find(role => role.id === id) ? roleInput(roles.find(role => role.id === id)!) : newRole()));
    };
    const models = session?.metadata?.flavor === draft.agent ? session.metadata.models ?? [] : [];
    const model = models.find(item => item.code === draft.model);
    const saved = roles.find(role => role.id === draft.id);
    const parsed = DelegationRoleInputSchema.safeParse({ ...draft, effort: draft.effort?.trim() || undefined });
    const dirty = !saved || JSON.stringify(roleInput(saved)) !== JSON.stringify(parsed.success ? parsed.data : draft);
    const save = async () => {
        if (!canUseTools) return;
        if (!parsed.success) { setError(t('delegation.invalidRole')); return; }
        setBusy(true); setError(null); setNotice(null);
        try {
            const result = await saveDelegationRole(sessionId, parsed.data);
            if (!alive.current) return;
            const next = roles.some(role => role.id === result.id) ? roles.map(role => role.id === result.id ? result : role) : [...roles, result];
            applyRoles(next); if (selectedId === 'new') cache?.current.delete('new'); cache?.current.set(result.id, roleInput(result));
            setSelectedId(result.id); setDraft(roleInput(result)); setNotice(t('delegation.saved'));
        } catch (failure) { if (alive.current) setError(errorMessage(failure)); }
        finally { if (alive.current) setBusy(false); }
    };
    const remove = async () => {
        if (!canUseTools) return;
        if (!saved || !await Modal.confirm(t('delegation.deleteTitle'), t('delegation.deleteHint'))) return;
        if (!alive.current) return;
        setBusy(true); setError(null);
        try {
            const result = await deleteDelegationRole(sessionId, saved.id);
            if (!alive.current) return;
            const next = result ?? roles.filter(role => role.id !== saved.id); applyRoles(next); cache?.current.delete(saved.id);
            setSelectedId('new'); const fresh = cache?.current.get('new') ?? newRole(); setDraft(fresh);
        } catch (failure) { if (alive.current) setError(errorMessage(failure)); }
        finally { if (alive.current) setBusy(false); }
    };
    return <View style={[styles.panel, surfaceColor !== undefined && { backgroundColor: surfaceColor }]} testID="delegation-role-manager"><Header title={t('delegation.rolesTitle')} onBack={onBack} />
        <ScrollView contentContainerStyle={styles.panelBody} keyboardShouldPersistTaps="handled">
            <View style={styles.actions}>{roles.map(role => <Button key={role.id} label={role.name} onPress={() => choose(role.id)} selected={selectedId === role.id} disabled={busy} />)}<Button label={t('delegation.newRole')} onPress={() => choose('new')} selected={selectedId === 'new'} disabled={busy} /></View>
            <View style={styles.actions}>{loading ? <ActivityIndicator size="small" color={theme.colors.textLink} /> : null}<Button label={t('delegation.refresh')} onPress={() => { void load(); }} disabled={loading || busy || !canUseTools} testID="delegation-roles-refresh" /></View>
            {error ? <Text style={styles.error} accessibilityRole="alert" testID="delegation-role-error">{error}</Text> : null}
            {notice ? <Text style={styles.secondary} testID="delegation-role-saved">{notice}</Text> : null}
            <Field label={t('delegation.name')}><TextInput value={draft.name} onChangeText={name => updateDraft({ name })} editable={!busy} maxLength={100} style={styles.input} accessibilityLabel={t('delegation.name')} testID="delegation-role-name" /></Field>
            <Field label={t('delegation.description')}><TextInput value={draft.description} onChangeText={description => updateDraft({ description })} editable={!busy} maxLength={10000} multiline style={[styles.input, styles.multiline]} accessibilityLabel={t('delegation.description')} testID="delegation-role-description" /></Field>
            <Field label={t('delegation.agent')}><View style={styles.actions}>{(['antigravity', 'codex'] as const).map(agent => <Button key={agent} label={agentLabel(agent)} selected={draft.agent === agent} disabled={busy}
                onPress={() => { if (draft.agent !== agent) updateDraft({ agent, model: '', effort: undefined }); }} testID={`delegation-agent-${agent}`} />)}</View></Field>
            <Field label={t('delegation.model')}><TextInput value={draft.model} onChangeText={modelCode => updateDraft({ model: modelCode })} editable={!busy} autoCapitalize="none" autoCorrect={false} maxLength={256} style={styles.input} accessibilityLabel={t('delegation.model')} testID="delegation-role-model" />
                <View style={styles.actions}>{models.slice(0, 8).map(item => <Button key={item.code} label={item.value} selected={draft.model === item.code} disabled={busy} onPress={() => updateDraft({ model: item.code, effort: undefined })} />)}</View>
                <Text style={styles.caption}>{model ? t('delegation.modelHint') : t('delegation.unknownModel')}</Text>
            </Field>
            <Field label={`${t('delegation.effort')} (${t('common.optional')})`}><TextInput value={draft.effort ?? ''} onChangeText={effort => updateDraft({ effort: effort || undefined })} editable={!busy} autoCapitalize="none" autoCorrect={false} maxLength={100} style={styles.input} accessibilityLabel={t('delegation.effort')} testID="delegation-role-effort" />
                <View style={styles.actions}>{model?.supportedEffortLevels?.map(effort => <Button key={effort} label={effort} selected={draft.effort === effort} disabled={busy} onPress={() => updateDraft({ effort })} />)}</View>
            </Field>
            <View style={styles.switchRow}><Text style={[styles.body, { flex: 1 }]}>{t('delegation.autoDelegate')}</Text><Switch value={draft.autoDelegate} onValueChange={autoDelegate => updateDraft({ autoDelegate })} disabled={busy} accessibilityLabel={t('delegation.autoDelegate')} /></View>
            <Text style={styles.caption}>{t('delegation.snapshotHint')}</Text><Text style={styles.caption}>{t('delegation.autoHint')}</Text>
            {!canUseTools ? <Text style={styles.caption}>{t('delegation.protocolHint')}</Text> : null}
            <View style={styles.actions}><Button label={busy ? t('common.loading') : t('delegation.saveRole')} onPress={() => { void save(); }} disabled={busy || loading || !canUseTools} testID="delegation-role-save" />
                {saved ? <Button label={t('common.delete')} destructive onPress={() => { void remove(); }} disabled={busy || loading || !canUseTools} testID="delegation-role-delete" /> : null}</View>
            {saved ? <Button label={t('delegation.useRole')} onPress={() => onCompose(t('delegation.useRolePrompt', { id: saved.id, name: saved.name }))} disabled={busy || dirty || !canUseTools} testID="delegation-role-use" /> : null}
        </ScrollView>
    </View>;
}

function Field({ label, children }: React.PropsWithChildren<{ label: string }>) {
    return <View style={styles.field}><Text style={styles.caption}>{label}</Text>{children}</View>;
}

function isLongPromptText(text: string | undefined): boolean {
    if (!text) return false;
    return text.length > 260 || text.split('\n').length > 6;
}

function DelegatedTaskPanel({
    sessionId,
    taskId,
    onBack,
    onCompose,
    surfaceColor,
    readOnly = false,
    embeddedInPane = false,
    paneActive = true,
    renderLiveChildSession,
}: {
    sessionId: string;
    taskId: string;
    onBack: () => void;
    onCompose: (text: string) => void;
    surfaceColor?: string;
    readOnly?: boolean;
    embeddedInPane?: boolean;
    paneActive?: boolean;
    renderLiveChildSession?: (childSessionId: string, options?: { active?: boolean }) => React.ReactNode;
}) {
    const session = useSession(sessionId);
    const machineActive = useMachine(session?.metadata?.machineId ?? '')?.active ?? false;
    const inspector = useSubagentInspector();
    const { theme } = useUnistyles();
    const live = (session?.metadata?.delegationV2?.tasks ?? session?.metadata?.delegatedTasks)?.find(item => item.id === taskId && item.parentSessionId === sessionId);
    const liveGovernance = session?.metadata?.delegationGovernanceV1?.tasks?.find(item => item.taskId === taskId && item.parentSessionId === sessionId);
    const preferences = inspector?.taskViews?.current.get(taskId);
    const [tab, setTab] = React.useState<DelegatedTaskViewTab>(preferences?.tab ?? 'task');
    const [version, setVersion] = React.useState<number | undefined>(preferences?.version);
    const [task, setTask] = React.useState<DelegatedTask | null>(null);
    const [loading, setLoading] = React.useState(false);
    const [cancelling, setCancelling] = React.useState(false);
    const [resolvingGate, setResolvingGate] = React.useState(false);
    const [cancelRequested, setCancelRequested] = React.useState(false);
    const [promptExpanded, setPromptExpanded] = React.useState(!embeddedInPane);
    const [error, setError] = React.useState<string | null>(null);
    const alive = React.useRef(true);
    const generation = React.useRef(0);
    const userPickedTabRef = React.useRef(Boolean(preferences?.tab));
    const load = React.useCallback(async () => {
        const current = ++generation.current; setLoading(true); setError(null);
        try { const record = await readDelegatedTask(sessionId, taskId); if (alive.current && generation.current === current) { setTask(record); setCancelRequested(record.cancelRequested === true); } }
        catch (failure) { if (alive.current && generation.current === current) setError(errorMessage(failure)); }
        finally { if (alive.current && generation.current === current) setLoading(false); }
    }, [sessionId, taskId]);
    React.useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; generation.current += 1; }; }, [load]);
    const prevMachineActiveRef = React.useRef(machineActive);
    React.useEffect(() => {
        const wasActive = prevMachineActiveRef.current;
        prevMachineActiveRef.current = machineActive;
        if (!wasActive && machineActive && !task && error && !loading) {
            void load();
        }
    }, [machineActive, task, error, loading, load]);
    const summary = task ?? live;
    const currentSummary = live && (!task || live.version > task.version || (live.version === task.version && live.updatedAt >= task.updatedAt)) ? live : task;
    const effectiveMaxVersions = task?.effectiveMaxVersions ?? liveGovernance?.maxVersions;
    const isActive = currentSummary ? ['starting', 'running', 'waiting-for-input'].includes(currentSummary.status) : false;
    const liveChildSessionId = currentSummary?.childSessionId ?? summary?.childSessionId ?? null;
    const liveChildSession = useSession(liveChildSessionId ?? '');
    const canShowLiveSession = Boolean(
        embeddedInPane
        && renderLiveChildSession
        && liveChildSessionId
        && liveChildSessionId !== sessionId
        && liveChildSession?.id === liveChildSessionId
        && !isHiddenRetiredSession(liveChildSession),
    );
    const hasPendingDecisionGate = Boolean(
        (task?.decisionGate && !task.decisionGate.resolvedAt)
        || liveGovernance?.awaitingDecision,
    );

    React.useEffect(() => {
        if (!embeddedInPane || userPickedTabRef.current) return;
        let preferred: DelegatedTaskViewTab = 'task';
        if (hasPendingDecisionGate) {
            preferred = 'task';
        } else if (isActive && canShowLiveSession) {
            preferred = 'live';
        } else if (!isActive && (currentSummary?.status === 'completed' || Boolean(task?.result))) {
            preferred = 'result';
        }
        if (preferred !== tab) {
            setTab(preferred);
        }
    }, [embeddedInPane, tab, canShowLiveSession, hasPendingDecisionGate, isActive, currentSummary?.status, Boolean(task?.result)]);

    const versions = new Map<number, DelegatedTaskVersion>((task?.history ?? []).map(item => [item.version, item]));
    if (task) versions.set(task.version, { version: task.version, prompt: task.prompt, context: task.context, status: task.status, startedAt: task.startedAt, updatedAt: task.updatedAt, finishedAt: task.finishedAt, error: task.error, result: task.result ?? versions.get(task.version)?.result });
    const selected = versions.get(version ?? task?.version ?? 0) ?? (task ? versions.get(task.version) : undefined);
    const remember = (nextTab = tab, nextVersion = version) => inspector?.taskViews?.current.set(taskId, { tab: nextTab, version: nextVersion });
    const cancel = async () => {
        if (readOnly || session?.metadata?.capabilities?.delegation !== 1) return;
        setCancelling(true); setError(null);
        try { const result = await cancelDelegatedTask(sessionId, taskId); if (alive.current) { if (result) setTask(result); setCancelRequested(true); } }
        catch (failure) { if (alive.current) setError(errorMessage(failure)); }
        finally { if (alive.current) setCancelling(false); }
    };
    const resolveGate = async (decision: DecisionGateAction, note?: string) => {
        const activeGate = task?.decisionGate && !task.decisionGate.resolvedAt ? task.decisionGate : undefined;
        if (readOnly || !activeGate || session?.metadata?.capabilities?.delegation !== 1) return;
        setResolvingGate(true); setError(null);
        try {
            const updated = await resolveDelegatedTaskGate(sessionId, taskId, activeGate.gateId, decision, note);
            if (alive.current) {
                setTask(updated);
                setCancelRequested(updated.cancelRequested === true);
            }
        } catch (failure) {
            if (alive.current) setError(errorMessage(failure));
        } finally {
            if (alive.current) setResolvingGate(false);
        }
    };
    const versionBadge = summary
        ? effectiveMaxVersions ? `v${summary.version}/${effectiveMaxVersions}` : `v${summary.version}`
        : undefined;
    const effectiveTab: DelegatedTaskViewTab = tab === 'live' && !canShowLiveSession ? 'task' : tab;
    const tabs: PanelTab[] = [
        ...(canShowLiveSession ? [{ key: 'live', label: t('delegation.live'), icon: 'radio-outline' as const }] : []),
        { key: 'task', label: t('delegation.task'), icon: 'document-text-outline' },
        { key: 'context', label: t('delegation.context'), icon: 'layers-outline' },
        { key: 'result', label: t('delegation.result'), icon: 'checkmark-circle-outline' },
    ];
    const subtitleText = summary
        ? `${summary.roleName} · ${agentLabel(summary.agent)} / ${summary.model || t('delegation.nativeDefault')}${versionBadge ? ` · ${versionBadge}` : ''}`
        : taskId;
    const collapsiblePrompt = embeddedInPane && isLongPromptText(task?.prompt);
    return <View style={[styles.panel, surfaceColor !== undefined && { backgroundColor: surfaceColor }]} testID="delegation-task-inspector">
        {embeddedInPane ? (
            <View style={styles.compactMetaBar} testID="delegation-pane-meta">
                <Text numberOfLines={1} style={styles.compactMetaText}>{subtitleText}</Text>
                <View style={styles.compactMetaActions}>
                    {loading ? <ActivityIndicator size="small" color={theme.colors.textLink} /> : null}
                    {currentSummary ? (
                        <View style={styles.compactStatusPill}>
                            <Text style={styles.compactStatusText} testID="delegation-task-status">{delegatedStatusLabel(currentSummary.status)}</Text>
                        </View>
                    ) : null}
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('delegation.refresh')}
                        disabled={loading}
                        onPress={() => { void load(); }}
                        testID="delegation-task-refresh"
                        style={({ pressed }) => [styles.compactRefreshBtn, pressed && styles.pressed, loading && styles.disabled]}
                    >
                        <Ionicons name="refresh-outline" size={13} color={theme.colors.textSecondary} />
                    </Pressable>
                </View>
            </View>
        ) : (
            <Header title={summary?.title ?? taskId} subtitle={subtitleText} onBack={onBack} />
        )}
        <View style={[styles.tabs, embeddedInPane && styles.embeddedTabs]}>
            <PanelTabs
                activeTab={effectiveTab}
                tabs={tabs}
                testIDPrefix="delegation"
                idPrefix={embeddedInPane ? `delegation-${taskId}` : undefined}
                touchTarget={Platform.OS !== 'web'}
                scrollable={embeddedInPane}
                onTabChange={key => {
                    const value = key as DelegatedTaskViewTab;
                    userPickedTabRef.current = true;
                    setTab(value);
                    remember(value);
                }}
            />
        </View>
        {effectiveTab === 'live' && canShowLiveSession && liveChildSessionId ? (
            <View style={styles.liveSessionHost} testID="delegation-live-session">
                {renderLiveChildSession!(liveChildSessionId, { active: paneActive })}
            </View>
        ) : (
        <ScrollView style={styles.scroll} contentContainerStyle={embeddedInPane ? styles.embeddedPanelBody : styles.panelBody}>
            {!embeddedInPane ? (
                <View style={styles.toolbar}>
                    <View style={styles.actions}>
                        {currentSummary ? <View style={styles.statusPill}><Text style={styles.secondary} testID="delegation-task-status">{delegatedStatusLabel(currentSummary.status)}</Text></View> : null}
                        {versionBadge ? <View style={styles.statusPill}><Text style={styles.secondary} testID="delegation-task-budget">{versionBadge}</Text></View> : null}
                    </View>
                    <View style={styles.actions}>{loading ? <ActivityIndicator size="small" color={theme.colors.textLink} /> : null}<Button label={t('delegation.refresh')} onPress={() => { void load(); }} disabled={loading} testID="delegation-task-refresh" /></View>
                </View>
            ) : null}
            {error ? <Text style={styles.error} accessibilityRole="alert" testID="delegation-task-error">{error}</Text> : null}
            {live && task && (live.updatedAt > task.updatedAt || live.version !== task.version) ? <Text style={styles.caption}>{t('delegation.updateAvailable')}</Text> : null}
            {effectiveTab === 'task' ? <>
                <DelegationDecisionGateCard
                    gate={task?.decisionGate}
                    verdict={task?.verdict}
                    diffStats={task?.diffStats}
                    effectiveMaxVersions={effectiveMaxVersions}
                    readOnly={readOnly || session?.metadata?.capabilities?.delegation !== 1}
                    busy={resolvingGate || loading}
                    onResolve={(decision, note) => { void resolveGate(decision, note); }}
                />
                {task ? (
                    <View style={styles.taskBlock}>
                        <Field label={t('delegation.originalPrompt')}>
                            <Text
                                selectable
                                numberOfLines={collapsiblePrompt && !promptExpanded ? 6 : undefined}
                                style={styles.body}
                                testID="delegation-task-prompt"
                            >
                                {task.prompt}
                            </Text>
                            {collapsiblePrompt ? (
                                <View style={styles.promptToggleRow}>
                                    <Button
                                        label={t(promptExpanded ? 'delegation.collapse' : 'delegation.expand')}
                                        onPress={() => setPromptExpanded(value => !value)}
                                        testID="delegation-prompt-toggle"
                                    />
                                </View>
                            ) : null}
                        </Field>
                    </View>
                ) : null}
                {live?.error || task?.error ? <Text selectable style={styles.error}>{live?.error ?? task?.error}</Text> : null}
                <View style={styles.metadataCard} testID="delegation-task-metadata">
                    {summary ? <><Field label={t('delegation.role')}><Text selectable style={styles.body}>{summary.roleName}</Text>{summary.roleId ? <Text selectable style={styles.identifier}>{summary.roleId}</Text> : null}</Field>
                        <Field label={t('delegation.route')}><Text selectable style={styles.body}>{agentLabel(summary.agent)} / {summary.model || t('delegation.nativeDefault')}{summary.effort ? ` · ${summary.effort}` : ''}</Text></Field></> : null}
                    <Field label={t('delegation.parent')}><Text selectable style={styles.identifier}>{sessionId}</Text></Field>
                    <Field label={t('delegation.task')}><Text selectable style={styles.identifier}>{taskId}</Text></Field>
                </View>
                <Text style={styles.caption}>{t('delegation.accountBoundary')}</Text>
                <Text style={styles.caption}>{t('delegation.snapshotHint')}</Text>
            </> : null}
            {effectiveTab === 'context' ? <><Field label={t('delegation.originalPrompt')}><Text selectable style={styles.body}>{selected?.prompt ?? task?.prompt ?? ''}</Text></Field><Field label={t('delegation.context')}><Text selectable style={styles.body}>{(selected ? selected.context : task?.context) ?? t('delegation.noContext')}</Text></Field></> : null}
            {effectiveTab === 'result' ? <>
                <Field label={t('delegation.history')}><View style={styles.actions}>{[...versions.keys()].sort((a, b) => a - b).map(number => <Button key={number} label={`v${number}`} selected={selected?.version === number} onPress={() => { setVersion(number); remember(effectiveTab, number); }} testID={`delegation-version-${number}`} />)}</View></Field>
                {selected?.result ? <><Text selectable style={styles.result} testID="delegation-result-text">{selected.result.text}</Text>{selected.result.truncated ? <Text style={styles.error}>{t('delegation.truncated')}</Text> : null}</> : <Text style={styles.secondary}>{t('delegation.noResult')}</Text>}
                <Text style={styles.caption}>{t('delegation.resultBoundary')}</Text>
            </> : null}
            {isActive && (cancelRequested || currentSummary?.cancelRequested) ? <Text style={styles.secondary}>{t('delegation.cancelRequested')}</Text> : null}
            {session?.metadata?.capabilities?.delegation !== 1 ? <Text style={styles.caption}>{t('delegation.protocolHint')}</Text> : null}
            <View style={styles.actions}><Button label={t('delegation.append')} onPress={() => { if (!readOnly && session?.metadata?.capabilities?.delegation === 1) onCompose(t('delegation.appendPrompt', { id: taskId })); }} disabled={readOnly || session?.metadata?.capabilities?.delegation !== 1} testID="delegation-task-append" />
                {isActive ? <Button label={t('delegation.cancelTask')} onPress={() => { void cancel(); }} disabled={readOnly || session?.metadata?.capabilities?.delegation !== 1 || cancelling || cancelRequested || currentSummary?.cancelRequested} destructive testID="delegation-task-cancel" /> : null}</View>
        </ScrollView>
        )}
    </View>;
}

const styles = StyleSheet.create(theme => ({
    panel: { flex: 1, minHeight: 0, backgroundColor: theme.colors.surface },
    compactMetaBar: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 6,
        paddingHorizontal: 10,
        paddingTop: 5,
        paddingBottom: 2,
    },
    compactMetaActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        flexShrink: 0,
    },
    compactStatusPill: {
        borderRadius: 6,
        backgroundColor: theme.colors.surfaceHigh,
        paddingHorizontal: 6,
        paddingVertical: 2,
    },
    compactStatusText: {
        fontSize: 11,
        lineHeight: 15,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    compactRefreshBtn: {
        width: 24,
        height: 24,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.colors.surface,
    },
    compactMetaText: {
        flex: 1,
        minWidth: 0,
        fontSize: 11,
        lineHeight: 16,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    liveSessionHost: { flex: 1, minHeight: 0, overflow: 'hidden' },
    promptToggleRow: { flexDirection: 'row', alignItems: 'center', marginTop: 4 },
    panelHeader: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.colors.divider, paddingHorizontal: 8, paddingVertical: 12 },
    back: { width: 40, height: 40, flexShrink: 0, alignItems: 'center', justifyContent: 'center', borderRadius: 8, borderWidth: 1, borderColor: 'transparent' },
    panelBody: { padding: 16, gap: 14, paddingBottom: 28 },
    embeddedPanelBody: { padding: 11, gap: 10, paddingBottom: 20 },
    heading: { minWidth: 0, fontSize: 14, lineHeight: 21, color: theme.colors.text, ...Typography.default('semiBold') },
    body: { fontSize: 13, lineHeight: 21, color: theme.colors.text, ...Typography.default() },
    secondary: { fontSize: 12, lineHeight: 18, color: theme.colors.textSecondary, ...Typography.default() },
    caption: { fontSize: 11, lineHeight: 18, color: theme.colors.textSecondary, ...Typography.default() },
    result: { fontSize: 13, lineHeight: 22, color: theme.colors.text, ...Typography.default() },
    error: { fontSize: 12, lineHeight: 19, color: theme.colors.textDestructive, ...Typography.default() },
    actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 7 },
    tabs: { flexDirection: 'row', paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.colors.divider },
    embeddedTabs: { paddingHorizontal: 10, paddingVertical: 5 },
    scroll: { flex: 1, minHeight: 0 },
    toolbar: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
    statusPill: { borderRadius: 8, backgroundColor: theme.colors.surfaceHigh, paddingHorizontal: 8, paddingVertical: 5 },
    taskBlock: { paddingBottom: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.colors.divider },
    metadataCard: { gap: 14, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.divider, padding: 12 },
    identifier: { fontSize: 11, lineHeight: 18, color: theme.colors.textSecondary, ...Typography.mono(), ...(Platform.OS === 'web' ? { overflowWrap: 'anywhere' as const } : {}) },
    field: { gap: 6 },
    input: { minHeight: 39, borderWidth: 1, borderColor: theme.colors.divider, borderRadius: 7, backgroundColor: theme.colors.surfacePressed, color: theme.colors.text, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13, ...Typography.default() },
    multiline: { minHeight: 80, textAlignVertical: 'top' },
    switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    button: { minHeight: 34, borderWidth: 1, borderColor: theme.colors.divider, borderRadius: 7, backgroundColor: theme.colors.surface, paddingHorizontal: 10, paddingVertical: 7, justifyContent: 'center' },
    buttonText: { color: theme.colors.text, fontSize: 12, lineHeight: 18, ...Typography.default() },
    pressed: { backgroundColor: theme.colors.surfacePressed },
    selected: { backgroundColor: theme.colors.surfaceSelected },
    focused: { borderColor: theme.colors.textLink },
    disabled: { opacity: 0.45 },
    rowCopy: { flex: 1, minWidth: 0, gap: 4 },
    rowTitle: { color: theme.colors.text, fontSize: 14, lineHeight: 20, ...Typography.default('semiBold') },
}));
