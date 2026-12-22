import { Modal } from '@/modal';
import { getAgentPermissionModeForTaskLevel, getTaskPermissionLevelForAgentMode, normalizeTaskPermissionMode, resolveTaskPermissionAgent, supportsTaskPermissionLevel, isTaskPermissionModeSelectable } from '@/utils/taskPermissionModes';
import * as React from 'react';
import { useAllSessions, useMachine, useSetting } from '@/sync/storage';
import { enabledCodingAgents } from '@/utils/codingAgentSelection';
import { buildCodexCatalogMetadata, getLatestSessionModelMetadata } from '@/utils/newSessionModelMetadata';
import { resolveNewSessionModeSelection } from '@/utils/newSessionModeSelection';
import { supportsAgentAttachments } from '@/utils/newSessionExperience';
import { getSuggestedModelModes, getEffortLevelsForModel } from '@/components/modelModeOptions';
import { isMachineOnline } from '@/utils/machineUtils';
import { supportsCodexFast } from '@/utils/codexFast';
import { useClaudeModelCatalog } from './useClaudeModelCatalog';
import { useAntigravityModelCatalog } from './useAntigravityModelCatalog';
import { useCodexModelCatalog } from './useCodexModelCatalog';
import { useMagpieModelCatalog } from './useMagpieModelCatalog';
import { useCodexAccounts } from './useCodexAccounts';
import { useSpawnSession } from './useSpawnSession';
import { t } from '@/text';
import { replyRelayInstruction } from '@/utils/replyAgentRelay';
import type { DraftModeSelection, NewSessionAgentType } from '@/sync/persistence';
import { resolveAgentDefaultConfig } from '@/sync/agentDefaults';
import type { Metadata } from '@/sync/storageTypes';
import type { SessionAgentComposerArgs, SessionAgentComposer } from './useSessionAgentComposer.types';
import { preserveConversationSwitchDraft } from '@/sync/messageStagingQueueRuntime';
import { beginConversationSwitchActivity } from '@/sync/conversationSwitchActivity';
import { appendPendingConversationSubmission, getConversationSubmissions, subscribeConversationSubmissions,
    submitConversationSubmission, supportsDurableConversationSubmission, updatePendingConversationSubmissionPreferences } from '@/sync/conversationSubmissionRuntime';
import { runDraftExclusive } from '@/components/sideChat/sideChatDraftLocks';

const agents: { key: NewSessionAgentType; label: string }[] = [
    { key: 'codex', label: 'Codex' }, { key: 'claude', label: 'Claude Code' },
    { key: 'opencode', label: 'OpenCode' }, { key: 'antigravity', label: 'Antigravity' },
];
type Choice = { permissionMode?: string | null; modelMode?: string | null; effortLevel?: string | null;
    modelSelection?: DraftModeSelection; effortSelection?: DraftModeSelection; fastMode?: boolean };
export function useSessionAgentComposer(args: SessionAgentComposerArgs): SessionAgentComposer | undefined {
    const { session, base } = args;
    const liveArgs = React.useRef(args);
    liveArgs.current = args;
    const acceptedRelay = React.useRef<string | null>(null);
    const [relayAgent, setRelayAgent] = React.useState<string | null>(null);
    const submissionJobs = React.useSyncExternalStore(subscribeConversationSubmissions, getConversationSubmissions, getConversationSubmissions);
    const activeJob = submissionJobs.find(job => !job.settled && (job.sourceId === session.id || job.rootId === session.id || job.checkpoint?.targetId === session.id));
    const machineId = session.metadata?.machineId ?? null;
    const directory = session.metadata?.path ?? null;
    const machine = useMachine(machineId ?? '');
    const sessions = useAllSessions();
    const configured = useSetting('codingAgentMachines');
    const defaults = useSetting('agentDefaultOverrides');
    const accounts = useCodexAccounts();
    const accountProfile = accounts.loading || accounts.error ? undefined
        : accounts.bindings.find(b => b.machineId === machineId)?.profileId ?? null;
    const flavor = session.metadata?.flavor ?? 'claude';
    const current = (['gpt', 'openai'].includes(flavor) ? 'codex' : flavor) as NewSessionAgentType;
    const scope = JSON.stringify([session.id, machineId, directory]);
    const [draft, setDraft] = React.useState<{ scope: string; agent: NewSessionAgentType; magpie?: boolean; choices: Partial<Record<NewSessionAgentType, Choice>> }>({ scope, agent: current, choices: {} });
    React.useEffect(() => {
        const currentDefaults = resolveAgentDefaultConfig(defaults, 'codex');
        setDraft(previous => {
            const codex = previous.choices.codex;
            const resetModel = !previous.magpie && codex?.modelSelection && codex.modelSelection.defaultValue !== currentDefaults.modelMode;
            const resetEffort = codex?.effortSelection && codex.effortSelection.defaultValue !== currentDefaults.effortLevel;
            if (!codex || (!resetModel && !resetEffort)) return previous;
            return { ...previous, choices: { ...previous.choices, codex: {
                ...codex,
                ...(resetModel ? { modelMode: undefined, modelSelection: undefined } : {}),
                ...(resetEffort ? { effortLevel: undefined, effortSelection: undefined } : {}),
            } } };
        });
    }, [defaults]);
    const available = enabledCodingAgents(agents, machineId, configured, machine?.metadata?.cliAvailability);
    // The current agent remains available for cancelling a staged switch.
    const destinations = agents.filter(agent => agent.key === current || available.some(other => other.key === agent.key));
    const liveRelayDestination = React.useRef({ available, online: false, accountProfile, baseOnline: base.online });
    const selected = activeJob?.args.agent ?? (draft.scope === scope && destinations.some(a => a.key === draft.agent) ? draft.agent : current);
    const useMagpie = activeJob ? !!activeJob.args.magpieModel : draft.scope === scope && selected === 'codex' && draft.magpie === true;
    const pending = selected !== current || useMagpie;
    const activeSelection = React.useRef({ scope, selected, useMagpie });
    activeSelection.current = { scope, selected, useMagpie };
    const choice = (draft.scope === scope ? draft.choices[selected] : undefined) ?? (activeJob ? {
        permissionMode: activeJob.args.permissionMode, modelMode: activeJob.args.modelMode,
        effortLevel: activeJob.args.effortLevel, fastMode: activeJob.args.fastMode,
        ...activeJob.desiredPreferences,
        modelSelection: { agent: selected, defaultValue: resolveAgentDefaultConfig(defaults, selected).modelMode },
        effortSelection: { agent: selected, defaultValue: resolveAgentDefaultConfig(defaults, selected).effortLevel },
    } : undefined);
    const online = Boolean(machine && isMachineOnline(machine));
    const paneActive = args.paneActive ?? true;
    const effectiveOnline = online && paneActive;
    liveRelayDestination.current = { available, online: effectiveOnline, accountProfile, baseOnline: base.online };
    const runningMagpie = current === 'codex' && !session.metadata?.codexAccountProfileId && session.metadata?.codexMagpieConnection === true;
    const discoverMagpie = selected === 'codex' && online && !runningMagpie && !!machine?.metadata?.magpieModelCatalog
        && !session.metadata?.application && available.some(agent => agent.key === 'codex');
    const magpie = useMagpieModelCatalog(machineId, directory, discoverMagpie);
    const magpieMetadata: Metadata | null = magpie.catalog && !runningMagpie
        ? { path: directory ?? '', host: '', flavor: 'codex', ...magpie.catalog }
        : null;
    const magpieModels = magpieMetadata ? getSuggestedModelModes('codex', magpieMetadata, t) : [];
    const claude = useClaudeModelCatalog({ machineId, directory, enabled: pending && selected === 'claude' && online });
    const antigravity = useAntigravityModelCatalog({ machineId, directory, enabled: pending && selected === 'antigravity' && online });
    const canDiscoverCodex = selected === 'codex'
        && current !== 'codex'
        && online
        && accountProfile !== undefined
        && machine?.metadata?.codexModelCatalog === 1
        && Boolean(directory)
        && available.some(agent => agent.key === 'codex');
    const codex = useCodexModelCatalog({
        machineId,
        directory,
        accountScopeKey: accountProfile ?? null,
        expectedCodexAccountProfileId: accountProfile,
        enabled: canDiscoverCodex,
        cacheEnabled: selected === 'codex'
            && current !== 'codex'
            && accountProfile !== undefined
            && Boolean(directory)
            && available.some(agent => agent.key === 'codex'),
    });
    const metadata = getLatestSessionModelMetadata({ sessions, selectedMachineId: machineId, agent: selected, codexAccountProfileId: accountProfile });
    const codexMetadata: Metadata | null = selected === 'codex' && codex.catalog
        ? buildCodexCatalogMetadata({
            catalog: codex.catalog,
            fallbackMetadata: metadata,
            host: machine?.metadata?.host ?? '',
            path: directory ?? '',
            machineId,
            codexAccountProfileId: accountProfile,
        })
        : metadata;
    const modelMetadata: Metadata | null = selected === 'antigravity' && antigravity.catalog
        ? { host: '', path: directory ?? '', flavor: 'antigravity', ...antigravity.catalog, modelsUpdatedAt: antigravity.catalog.observedAt }
        : useMagpie ? magpieMetadata
        : selected === 'codex' ? codexMetadata
        : selected === 'claude' && claude.catalog
        ? { ...metadata, host: metadata?.host ?? '', path: directory ?? '', flavor: 'claude', models: claude.catalog.models, modelsUpdatedAt: claude.catalog.observedAt }
        : metadata;
    const models = selected === 'antigravity' && antigravity.catalog?.models.length === 0 ? [] : useMagpie ? magpieModels : selected === 'codex' && (accountProfile === undefined || !modelMetadata?.models?.length)
        ? [{ key: 'default', name: t('agentInput.model.cliAutomatic'), description: null }]
        : getSuggestedModelModes(selected, modelMetadata, t);
    const selection = resolveNewSessionModeSelection({ agent: selected, permissionMode: choice?.permissionMode,
        modelMode: choice?.modelMode, effortLevel: choice?.effortLevel,
        modelSelection: useMagpie ? { agent: 'codex', defaultValue: resolveAgentDefaultConfig(defaults, 'codex').modelMode } : choice?.modelSelection,
        effortSelection: choice?.effortSelection, agentDefaultOverrides: defaults,
        modelOptions: models, effortMetadata: modelMetadata });
    if (choice?.permissionMode) selection.permissionMode = choice.permissionMode;
    const explicitCodexModel = selected === 'codex' && choice?.modelMode && choice.modelMode !== 'default'
        && (useMagpie || (choice.modelSelection?.agent === 'codex'
            && choice.modelSelection.defaultValue === resolveAgentDefaultConfig(defaults, 'codex').modelMode))
        ? choice.modelMode : null;
    const antigravityUnavailable = selected === 'antigravity' && antigravity.verified && (
        !models.length || (selection.modelMode !== 'default' && !models.some(model => model.key === selection.modelMode))
        || (!!selection.effortLevel && !!modelMetadata?.models?.find(model => model.code === selection.modelMode)?.supportedEffortLevels
            && !getEffortLevelsForModel(selected, selection.modelMode, modelMetadata).some(level => level.key === selection.effortLevel)));
    const modelUnavailable = (explicitCodexModel !== null && !models.some(model => model.key === explicitCodexModel)) || antigravityUnavailable;
    const effortLevels = modelUnavailable ? [] : getEffortLevelsForModel(selected, selection.modelMode, modelMetadata);
    const spawn = useSpawnSession();
    const attemptRef = React.useRef<object | null>(null);
    const [preparing, setPreparing] = React.useState(false);
    const [sendingAction, setSendingAction] = React.useState<'in-chat' | 'new-session' | null>(null);
    const lifecycle = React.useRef({ scope, mounted: true });
    if (lifecycle.current.scope !== scope) lifecycle.current = { scope, mounted: true };
    React.useEffect(() => {
        const owner = lifecycle.current;
        owner.mounted = true;
        return () => { owner.mounted = false; };
    }, [scope]);
    const busy = preparing || spawn.sending || Boolean(spawn.hydrationError);
    const persistPendingChoice = (change: Choice) => {
        if (!activeJob) return;
        const { permissionMode, modelMode, effortLevel, fastMode } = change;
        void updatePendingConversationSubmissionPreferences(session.id, {
            ...(permissionMode !== undefined ? { permissionMode } : {}), ...(modelMode !== undefined ? { modelMode } : {}),
            ...(effortLevel !== undefined ? { effortLevel } : {}), ...(fastMode !== undefined ? { fastMode } : {}),
        }).catch(error => Modal.alert(t('common.error'), error instanceof Error ? error.message : t('common.retry')));
    };
    const update = (change: Choice) => {
        if (!paneActive || busy || attemptRef.current) return;
        setDraft(previous => ({ scope, agent: selected, magpie: useMagpie, choices: { ...(previous.scope === scope ? previous.choices : {}),
            [selected]: { ...choice, ...(previous.scope === scope ? previous.choices[selected] : undefined), ...change } } }));
        persistPendingChoice(change);
    };
    const targetAvailable = available.some(a => a.key === selected);
    const disabled = activeJob ? activeJob.status === 'failed' : !online || !targetAvailable || modelUnavailable
        || (selected === 'codex' && !useMagpie && accountProfile === undefined);
    const submitWithDestination = async (continueInCurrentConversation: boolean, relay?: { agent: NewSessionAgentType; reply: NonNullable<SessionAgentComposerArgs['replyMessage']> }) => {
        const target = relay?.agent ?? selected;
        const targetUseMagpie = !relay && useMagpie;
        const targetChoice = relay ? undefined : choice;
        const targetMetadata = relay ? getLatestSessionModelMetadata({ sessions, selectedMachineId: machineId, agent: target, codexAccountProfileId: accountProfile }) : modelMetadata;
        const targetModels = target === 'codex' && (accountProfile === undefined || !targetMetadata?.models?.length)
            ? [{ key: 'default', name: t('agentInput.model.cliAutomatic'), description: null }]
            : getSuggestedModelModes(target, targetMetadata, t);
        const targetSelectionRaw = relay ? resolveNewSessionModeSelection({ agent: target, permissionMode: undefined, modelMode: undefined, effortLevel: undefined, agentDefaultOverrides: defaults, modelOptions: targetModels, effortMetadata: targetMetadata }) : { ...selection };
        const targetSelection = {
            ...targetSelectionRaw,
            permissionMode: normalizeTaskPermissionMode(target, targetSelectionRaw.permissionMode) ?? resolveAgentDefaultConfig(defaults, target).permissionMode,
        };
        if (target === 'antigravity' && (relay || !antigravity.verified)) {
            const configured = resolveAgentDefaultConfig(defaults, target);
            // Optimistic labels must not turn a different project's native default into an explicit launch setting.
            if ((!targetChoice?.modelMode || targetChoice.modelMode === 'default') && configured.modelMode === 'default') targetSelection.modelMode = 'default';
            if ((!targetChoice?.effortLevel || targetChoice.effortLevel === 'default') && (!configured.effortLevel || configured.effortLevel === 'default')) targetSelection.effortLevel = null;
        }
        const targetDisabled = relay ? !online || !base.online || !available.some(agent => agent.key === target)
            || (target === 'codex' && accountProfile === undefined) : disabled;
        const relayCurrent = () => !relay || (liveArgs.current.session.id === session.id
            && liveArgs.current.replyMessage?.id === relay.reply.id && activeSelection.current.scope === scope
            && activeSelection.current.selected === current && !activeSelection.current.useMagpie
            && liveRelayDestination.current.online && liveRelayDestination.current.baseOnline
            && liveRelayDestination.current.available.some(agent => agent.key === target)
            && (target !== 'codex' || liveRelayDestination.current.accountProfile === accountProfile));
        if (relay && (acceptedRelay.current === relay.reply.id || pending || activeJob || target === current || !relayCurrent())) return false;
        if ((!relay && !pending) || targetDisabled || spawn.sending || attemptRef.current) return false;
        const attempt = {};
        const owner = lifecycle.current;
        attemptRef.current = attempt;
        setPreparing(true);
        if (relay) setRelayAgent(target);
        setSendingAction(continueInCurrentConversation ? 'in-chat' : 'new-session');
        const finishActivity = continueInCurrentConversation
            ? beginConversationSwitchActivity(session.metadata?.conversationRootSessionId ?? session.id, session.id, target)
            : () => {};
        let recovery: Awaited<ReturnType<typeof preserveConversationSwitchDraft>> | undefined;
        let acknowledged = false;
        const executeSubmission = async (): Promise<boolean> => {
            if (!isTaskPermissionModeSelectable(target, targetSelection.permissionMode)) {
                Modal.alert(t('common.error'), t('agentInput.taskPermission.chooseSupported')); return false;
            }
            if (spawn.hydrationError) return await spawn.retryHydration();
            if (relay) args.preserveReplyDraft?.();
            // In-chat switches use their own durable, tab-owned snapshot. A shared
            // source-draft write must not arbitrate two independent reservations.
            if (!continueInCurrentConversation) args.flushDraft();
            let submission: Awaited<ReturnType<SessionAgentComposerArgs['readSubmission']>>;
            try { const prepared = relay ? { prompt: replyRelayInstruction(relay.reply), displayText: t('session.replyRelayPrompt'), draftText: t('session.replyRelayPrompt') } : args.readSubmission(); submission = prepared instanceof Promise ? await prepared : prepared; }
            catch (error) { Modal.alert(t('common.error'), error instanceof Error ? error.message : String(error)); return false; }
            const attachments = submission.images ?? [];
            if (continueInCurrentConversation && !submission.prompt.trim() && !attachments.length && !submission.literalAnnotationPrefix && !submission.bringBackSnippets?.length && !submission.composerReferences?.length) return false;
            const supportsAttachments = supportsAgentAttachments(target, attachments);
            if (attachments.length && !supportsAttachments) {
                Modal.alert(t('imageUpload.notSupportedTitle'), t('imageUpload.notSupportedMessage'));
                return false;
            }
            if (activeJob) {
                if (!continueInCurrentConversation) return false;
                // This turn freezes its current target controls independently of
                // the first message's immutable native startup configuration.
                const appended = await appendPendingConversationSubmission(session.id, submission, {
                    permissionMode: targetSelection.permissionMode as import('@/sync/messageMeta').MessageModeMeta['permissionMode'],
                    permissionModeExplicit: true,
                    model: targetSelection.modelMode && targetSelection.modelMode !== 'default' ? targetSelection.modelMode : null,
                    effort: targetSelection.effortLevel && targetSelection.effortLevel !== 'default' ? targetSelection.effortLevel : null,
                    fast: targetChoice?.fastMode === true,
                });
                if (!appended) throw new Error('Conversation submission changed');
                acknowledged = true;
                await submission.onPreserved?.(); await submission.onQueued?.();
                return true;
            }
            try {
                if (continueInCurrentConversation) {
                    recovery = await preserveConversationSwitchDraft(session.id, submission);
                    await submission.onPreserved?.();
                }
            } catch {
                Modal.alert(t('common.error'), t('messageQueue.attachmentsSaveFailed'));
                return false;
            }
            if (!owner.mounted || lifecycle.current !== owner || !relayCurrent()) return false;
            const spawnArgs = { machineId: machineId!, machine: machine!, path: directory, agent: target,
                worktreeKey: null, ...targetSelection, fastMode: targetChoice?.fastMode === true && supportsCodexFast(targetMetadata, targetSelection.modelMode),
                ...(targetUseMagpie ? { magpieModel: targetSelection.modelMode, expectedCodexAccountProfileId: null }
                    : target === 'codex' ? { expectedCodexAccountProfileId: accountProfile } : {}),
                prompt: submission.prompt, displayText: submission.displayText, images: submission.images, continuationSourceSessionId: session.id,
                ...(submission.annotationReview ? { annotationReview: submission.annotationReview } : {}),
                ...(submission.literalAnnotationPrefix ? { literalAnnotationPrefix: submission.literalAnnotationPrefix } : {}),
                ...(submission.literalDraft ? { literalDraft: true } : {}),
                ...(submission.composerReferences?.length ? { composerReferences: submission.composerReferences } : {}),
                ...(submission.bringBackSnippets?.length ? { bringBackSnippets: submission.bringBackSnippets } : {}),
                ...(submission.fileReference?.motion ? { motionReference: submission.fileReference } : {}),
                ...(continueInCurrentConversation ? { continueInCurrentConversation: true } : {}),
            };
            if (continueInCurrentConversation && supportsDurableConversationSubmission(spawnArgs)) {
                await submitConversationSubmission(spawnArgs, recovery!.id);
                // A persisted SwitchJob now owns the complete recovery copy.
                // Delivery cleanup remains with its later daemon receipt.
                acknowledged = true;
                await submission.onQueued?.();
                return true;
            }
            return await spawn.spawn(spawnArgs, false, continueInCurrentConversation ? async () => {
                // This is the actual first-prompt ACK, even if the view remounted
                // or the later active-pointer commit returns false.
                acknowledged = true;
                let currentOwner = false;
                try { currentOwner = await recovery!.accepted(); } catch { /* Leave uncertain storage inert. */ }
                if (currentOwner) await submission.onQueued?.();
            } : args.flushDraft);
        };
        try {
            // Serialize non-relay agent-switch submissions under the same per-session lock
            // as annotation Return/Move transfers so a pill cannot be both returned and sent (V2R3-P1-6).
            return relay ? await executeSubmission() : await runDraftExclusive(session.id, executeSubmission);
        } catch (error) {
            Modal.alert(t('common.error'), error instanceof Error ? error.message : t('common.retry'));
            return false;
        } finally {
            if (relay && acknowledged) acceptedRelay.current = relay.reply.id;
            finishActivity();
            if (recovery && !acknowledged) {
                try { await recovery.failed(); } catch { /* A restored pending copy stays manual. */ }
            }
            if (attemptRef.current === attempt) attemptRef.current = null;
            if (owner.mounted && lifecycle.current === owner) { setPreparing(false); setSendingAction(null); setRelayAgent(null); }
        }
    };
    const submitInChat = () => submitWithDestination(true);
    const submitNewSession = () => submitWithDestination(false);
    if (!directory || !machineId || !agents.some(a => a.key === current) || session.metadata?.application) return undefined;
    const selectAgent = (key: string) => {
        const target = destinations.find(agent => agent.key === key);
        if (!paneActive || activeJob || busy || attemptRef.current || !target || (key === selected && !useMagpie)) return;
        setDraft(previous => {
            const choices = previous.scope === scope ? { ...previous.choices } : {};
            if (previous.magpie) delete choices.codex;
            return { scope, agent: target.key, choices };
        });
    };
    const handoffCatalog = selected !== 'codex' && available.some(agent => agent.key === 'codex')
        ? getLatestSessionModelMetadata({ sessions, selectedMachineId: machineId, agent: 'codex', codexAccountProfileId: accountProfile })
        : null;
    const preferredCodexHandoffModel = handoffCatalog?.models?.find(m => m.code === defaults?.codex?.modelMode)
        ?? handoffCatalog?.models?.find(m => m.isDefault);
    const nativeRoutes = selected === 'codex' ? magpieModels.map(model => ({
        ...model, key: `magpie::${model.key}`, connectionLabel: 'Magpie',
    })) : [];
    const accountModels = selected === 'codex' && (accountProfile === undefined || !codexMetadata?.models?.length)
        ? [{ key: 'default', name: t('agentInput.model.cliAutomatic'), description: null }]
        : getSuggestedModelModes(selected, codexMetadata, t);
    const sourceModels = (useMagpie ? current === 'codex' ? base.modelOptions : accountModels : pending ? models : base.modelOptions)
        .map(model => ({ ...model, ...(nativeRoutes.length && current === 'codex' && (!pending || useMagpie)
            ? { connectionLabel: runningMagpie ? 'Magpie' : session.metadata?.codexAccountProfileId ? 'ChatGPT' : 'Codex' } : {}) }));
    // A following turn may change model within the accepted connection. A
    // native/Magpie connection change requires a new, separately guarded switch.
    const options = activeJob ? useMagpie ? nativeRoutes : sourceModels : [...sourceModels, ...nativeRoutes];
    const stagedModel = modelUnavailable && explicitCodexModel
        ? { key: explicitCodexModel, name: explicitCodexModel }
        : selected === 'codex' && selection.modelMode === 'default'
        ? { key: 'default', name: t('agentInput.model.cliAutomatic') }
        : models.find(model => model.key === selection.modelMode) ?? null;
    const displayedModel = useMagpie
        ? { key: `magpie::${choice?.modelMode}`, name: magpieModels.find(model => model.key === choice?.modelMode)?.name ?? choice?.modelMode ?? '' }
        : pending ? stagedModel : base.model;
    const refreshCurrent = pending
        ? (selected === 'claude'
            ? claude.refresh
            : selected === 'antigravity'
                ? antigravity.refresh
                : canDiscoverCodex
                    ? codex.refresh
                    : undefined)
        : base.onRefreshModels;
    const onModelChange = (key: string) => {
        if (!paneActive || busy || attemptRef.current || !options.some(model => model.key === key)) return;
        if (key.startsWith('magpie::')) {
            const modelId = key.slice('magpie::'.length);
            if (!magpieModels.some(model => model.key === modelId)) return;
            persistPendingChoice({ modelMode: modelId, fastMode: useMagpie && choice?.fastMode === true && supportsCodexFast(magpieMetadata, modelId) });
            setDraft(previous => ({ scope, agent: 'codex', magpie: true, choices: {
                ...(previous.scope === scope ? previous.choices : {}),
                codex: { ...(useMagpie ? { ...choice, ...previous.choices.codex } : {}), modelMode: modelId,
                    fastMode: useMagpie && choice?.fastMode === true && supportsCodexFast(magpieMetadata, modelId) },
            } }));
        } else if (useMagpie) {
            if (current === 'codex') {
                selectAgent(current);
                base.onModelChange(key);
            } else {
                setDraft(previous => ({ scope, agent: 'codex', choices: {
                    ...(previous.scope === scope ? previous.choices : {}),
                    codex: { modelMode: key, fastMode: false,
                        modelSelection: { agent: 'codex', defaultValue: resolveAgentDefaultConfig(defaults, 'codex').modelMode } },
                } }));
            }
        } else if (pending) {
            update({ modelMode: key, fastMode: false,
                modelSelection: { agent: selected, defaultValue: resolveAgentDefaultConfig(defaults, selected).modelMode } });
        } else {
            base.onModelChange(key);
        }
    };
    const executionAccepted = !!activeJob?.remote && !['failed', 'cancelled', 'interrupted'].includes(activeJob.remote.status);
    return { pendingAgent: pending ? selected : null, sending: preparing || spawn.sending, sendingAction, disabled,
        submissionSending: !!activeJob && activeJob.status !== 'failed',
        ...(activeJob ? { submissionHint: t(activeJob.status === 'failed' ? 'messageQueue.switchFailed'
            : executionAccepted ? activeJob.followers.length ? 'messageQueue.switchAcceptedFollowing' : 'messageQueue.switchAccepted'
                : activeJob.status === 'unknown' ? 'messageQueue.switchConfirming' : 'messageQueue.switchPreparing') } : {}),
        submit: submitNewSession,
        submitInChat,
        submitNewSession,
        preferredCodexHandoffModel: preferredCodexHandoffModel?.code,
        canSelectHandoffAgent: (agentKey: string) => (
            effectiveOnline
            && !busy
            && !activeJob
            && destinations.some(d => d.key === agentKey)
            && available.some(a => a.key === agentKey)
            && (agentKey !== 'codex' || accountProfile !== undefined)
        ),
        replyRelay: args.replyMessage && acceptedRelay.current !== args.replyMessage.id && !pending && !activeJob && !spawn.hydrationError ? {
            messageId: args.replyMessage.id,
            agents: agents.filter(agent => ['codex', 'claude', 'antigravity'].includes(agent.key) && agent.key !== current)
                .map(agent => ({ ...agent, label: agent.key === 'antigravity' ? 'AGY' : agent.label,
                    available: online && base.online && available.some(other => other.key === agent.key)
                        && (agent.key !== 'codex' || accountProfile !== undefined) })),
            busyAgent: relayAgent,
            onRelay: key => {
                const target = agents.find(agent => agent.key === key && ['codex', 'claude', 'antigravity'].includes(key));
                return target && args.replyMessage ? submitWithDestination(true, { agent: target.key, reply: args.replyMessage }) : Promise.resolve(false);
            },
        } : undefined,
        permissionSelector: pending ? {
            online: effectiveOnline && !busy, supported: resolveTaskPermissionAgent(selected) !== null,
            supportsAutomatic: supportsTaskPermissionLevel(selected, 'automatic'), currentMode: normalizeTaskPermissionMode(selected, selection.permissionMode),
            fullAccessOnly: selected === 'antigravity',
            level: getTaskPermissionLevelForAgentMode(selected, selection.permissionMode), unavailableReason: null,
            onLevelChange: async level => {
                const mode = getAgentPermissionModeForTaskLevel(selected, level);
                if (!mode || busy || attemptRef.current || !effectiveOnline) return false;
                if (level === 'full-access' && getTaskPermissionLevelForAgentMode(selected, selection.permissionMode) !== 'full-access'
                    && !await Modal.confirm(t('agentInput.taskPermission.riskTitle'), t('agentInput.taskPermission.riskMessage'),
                        { cancelText: t('common.cancel'), confirmText: t('agentInput.taskPermission.riskConfirm'), destructive: true })) return false;
                if (activeSelection.current.scope !== scope || activeSelection.current.selected !== selected || activeSelection.current.useMagpie !== useMagpie) return false;
                update({ permissionMode: mode });
                return true;
            },
        } : undefined,
        modeSelector: {
            ...(pending ? {
                online: effectiveOnline, unifiedCodex: selected === 'codex',
                refreshScope: `${scope}:${selected}:${selected === 'codex' ? (accountProfile ?? 'unbound') : ''}`,
                modelsLoading: (selected === 'antigravity' && antigravity.loading)
                    || (canDiscoverCodex && !useMagpie && !codexMetadata?.models?.length && codex.loading),
                modelsError: (selected === 'antigravity' && antigravity.error)
                    || (canDiscoverCodex && !useMagpie && !codexMetadata?.models?.length && codex.error),
                selectionUnavailable: antigravityUnavailable,
                effort: effortLevels.find(e => e.key === selection.effortLevel) ?? null, effortOptions: effortLevels,
                onEffortChange: key => update({ effortLevel: key,
                    effortSelection: { agent: selected, defaultValue: resolveAgentDefaultConfig(defaults, selected).effortLevel } }),
                supportsFast: !modelUnavailable && supportsCodexFast(modelMetadata, selection.modelMode), fastMode: choice?.fastMode === true,
                onFastModeChange: enabled => update({ fastMode: enabled }),
            } : base),
            ownerScope: scope,
            online: effectiveOnline && (pending || base.online) && !busy,
            model: displayedModel,
            modelOptions: options,
            onRefreshModels: discoverMagpie || refreshCurrent ? async () => {
                const results = await Promise.allSettled([
                    discoverMagpie ? magpie.refresh() : Promise.resolve(),
                    refreshCurrent ? refreshCurrent() : Promise.resolve(),
                ]);
                const rejected = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
                if (rejected) throw rejected.reason;
            } : undefined,
            onOpenModels: pending ? selected === 'antigravity' ? antigravity.ensureFresh : undefined : base.onOpenModels,
            onModelChange,
            agentSwitcher: { id: selected, current: useMagpie || (runningMagpie && !pending) ? 'Magpie' : agents.find(a => a.key === selected)!.label,
                options: busy || activeJob ? [] : destinations, onSelect: selectAgent,
            },
        },
    };
}
