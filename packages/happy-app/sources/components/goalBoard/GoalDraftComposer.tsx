import * as React from 'react';
import { Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { GoalTask } from '@slopus/happy-wire';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';
import { layout } from '@/components/layout';
import { MessageComposer } from '@/components/MessageComposer';
import type { MultiTextInputHandle } from '@/components/MultiTextInput';
import { SessionConfigPanel, type SessionConfigPanelHandle } from '@/components/SessionConfigPanel';
import { SubmittedAttachmentPreview } from '@/components/SubmittedAttachmentPreview';
import { hapticsLight } from '@/components/haptics';
import { Modal } from '@/modal';
import { useAllMachines, useSetting, storage } from '@/sync/storage';
import {
    createNewSessionDraftStore,
    NewSessionDraftProvider,
    newSessionDraftSnapshot,
    useNewSessionDraft,
    useNewSessionDraftStore,
    type NewSessionDraftStore,
} from '@/hooks/useNewSessionDraft';
import { useImagePicker } from '@/hooks/useImagePicker';
import { enabledCodingAgents } from '@/utils/codingAgentSelection';
import { isMachineOnline } from '@/utils/machineUtils';
import { resolveNewSessionModeSelection } from '@/utils/newSessionModeSelection';
import { resolveNewSessionSpawnSettings } from '@/utils/newSessionSpawnSettings';
import {
    getComposeHomeExperience,
    isImageOnlyAttachmentAgent,
    supportsAgentAttachments,
} from '@/utils/newSessionExperience';
import { ensureSessionHydratedWithRetry } from '@/sync/ensureSessionHydratedWithRetry';
import type { NewSessionAgentType } from '@/sync/persistence';
import { ProjectConversationEmptyState } from './ProjectConversationEmptyState';
import {
    buildGoalDraftScopeKey,
    canSubmitGoalDraft,
    completeGoalDraftSubmissionManually,
    currentGoalDraftAccountOwner,
    dismissGoalDraftSubmission,
    getGoalDraftAttachmentEpoch,
    getGoalDraftEditorState,
    getGoalDraftSubmission,
    invalidateGoalDraftAttachmentEpoch,
    restoreGoalDraftSubmission,
    retryGoalDraftSubmission,
    setGoalDraftDiscussing,
    setGoalDraftImages,
    setGoalDraftText,
    submitGoalDraft,
    subscribeGoalDraftEditorState,
    subscribeGoalDraftScopeReady,
    subscribeGoalDraftSubmission,
    type GoalDraftCreatedEvent,
    type GoalDraftTarget,
} from './goalDraftRuntime';

const CODING_AGENT_OPTIONS: { key: NewSessionAgentType; label: string }[] = [
    { key: 'claude', label: 'claude code' },
    { key: 'codex', label: 'codex' },
    { key: 'opencode', label: 'opencode' },
    { key: 'antigravity', label: 'Antigravity' },
];

const MAX_CONFIG_STORES = 20;
const goalDraftConfigStores = new Map<string, NewSessionDraftStore>();
let configStoreAccountOwner: string | null = null;

function getOrCreateGoalDraftConfigStore(machineId: string, directory: string): NewSessionDraftStore {
    const owner = currentGoalDraftAccountOwner();
    if (configStoreAccountOwner !== null && configStoreAccountOwner !== owner) {
        goalDraftConfigStores.clear();
    }
    configStoreAccountOwner = owner;

    const existing = goalDraftConfigStores.get(machineId);
    if (existing) {
        goalDraftConfigStores.delete(machineId);
        goalDraftConfigStores.set(machineId, existing);
        return existing;
    }

    const globalSnapshot = newSessionDraftSnapshot(useNewSessionDraft.getState());
    const crossMachineMagpie = globalSnapshot.selectedMachineId !== machineId && Boolean(globalSnapshot.useMagpie);
    const seeded = {
        ...globalSnapshot,
        input: '',
        selectedMachineId: machineId,
        selectedPath: directory,
        worktreeKey: null,
        sessionType: 'simple' as const,
        ...(crossMachineMagpie
            ? { useMagpie: undefined, modelMode: 'default', modelSelection: undefined, fastMode: false }
            : {}),
    };
    const store = createNewSessionDraftStore(seeded, () => {});
    goalDraftConfigStores.set(machineId, store);
    while (goalDraftConfigStores.size > MAX_CONFIG_STORES) {
        const oldest = goalDraftConfigStores.keys().next().value;
        if (oldest === undefined) break;
        goalDraftConfigStores.delete(oldest);
    }
    return store;
}

/** Test-only helper to clear isolated per-machine config stores between specs. */
export function resetGoalDraftConfigStoresForTests(): void {
    goalDraftConfigStores.clear();
    configStoreAccountOwner = null;
}

export type GoalDraftComposerProps = {
    machineId: string;
    target: GoalDraftTarget;
    task?: Pick<GoalTask, 'title' | 'goal'>;
    scopeOverviewGoal?: string;
    offline: boolean;
    readOnly: boolean;
    compact?: boolean;
    onOpenStewardTemplates?: () => void;
    onFiles?: () => void;
    onNavigateReady: (sessionId: string, event: GoalDraftCreatedEvent) => void;
};

/**
 * Instant in-place draft composer for Goal First projects, features, and tasks (PC Web + Mobile).
 * Reuses `SessionConfigPanel` (with `lockedWorkspace`) and `MessageComposer` inside an isolated
 * `NewSessionDraftProvider` so `/new` global launch state is never mutated, and defers session
 * spawning until the user actually sends their first message.
 */
export const GoalDraftComposer = React.memo(function GoalDraftComposer(props: GoalDraftComposerProps) {
    const accountOwner = currentGoalDraftAccountOwner();
    const isolatedStore = React.useMemo(
        () => getOrCreateGoalDraftConfigStore(props.machineId, props.target.directory),
        [accountOwner, props.machineId],
    );
    return (
        <NewSessionDraftProvider store={isolatedStore}>
            <GoalDraftComposerInner {...props} />
        </NewSessionDraftProvider>
    );
});

const GoalDraftComposerInner = React.memo(function GoalDraftComposerInner(props: GoalDraftComposerProps) {
    const {
        machineId,
        target,
        task,
        scopeOverviewGoal,
        offline,
        readOnly,
        compact = false,
        onOpenStewardTemplates,
        onFiles,
        onNavigateReady,
    } = props;

    const { theme } = useUnistyles();
    const insets = useSafeAreaInsets();
    const machines = useAllMachines({ includeOffline: true });
    const agentDefaultOverrides = useSetting('agentDefaultOverrides');
    const codingAgentMachines = useSetting('codingAgentMachines');
    const launchDraftStore = useNewSessionDraftStore();
    const agentType = useNewSessionDraft(s => s.agentType);

    const scopeKey = React.useMemo(
        () => buildGoalDraftScopeKey(machineId, target),
        [machineId, target.featurePath, target.taskId],
    );

    const editorState = React.useSyncExternalStore(
        React.useCallback(listener => subscribeGoalDraftEditorState(scopeKey, listener), [scopeKey]),
        () => getGoalDraftEditorState(scopeKey),
        () => getGoalDraftEditorState(scopeKey),
    );
    const submission = React.useSyncExternalStore(
        React.useCallback(listener => subscribeGoalDraftSubmission(scopeKey, listener), [scopeKey]),
        () => getGoalDraftSubmission(scopeKey),
        () => getGoalDraftSubmission(scopeKey),
    );

    const composerInputRef = React.useRef<MultiTextInputHandle>(null);
    const configPanelRef = React.useRef<SessionConfigPanelHandle>(null);
    const onNavigateReadyRef = React.useRef(onNavigateReady);
    onNavigateReadyRef.current = onNavigateReady;
    const mountedRef = React.useRef(true);
    React.useEffect(() => {
        mountedRef.current = true;
        return () => { mountedRef.current = false; };
    }, []);

    // Only transition into the newly created live session if this exact draft view is still mounted.
    React.useEffect(() => {
        return subscribeGoalDraftScopeReady(scopeKey, event => {
            if (!mountedRef.current) return;
            onNavigateReadyRef.current(event.session.sessionId, event);
        });
    }, [scopeKey]);

    // Sync uncontrolled MultiTextInput when switching between different project/task draft scopes.
    const previousScopeRef = React.useRef(scopeKey);
    React.useEffect(() => {
        if (previousScopeRef.current === scopeKey) return;
        previousScopeRef.current = scopeKey;
        const nextText = getGoalDraftEditorState(scopeKey).text;
        composerInputRef.current?.setTextAndSelection(nextText, { start: nextText.length, end: nextText.length });
    }, [scopeKey]);

    const lockedWorkspace = React.useMemo(
        () => ({ machineId, directory: target.directory }),
        [machineId, target.directory],
    );

    const selectedMachine = React.useMemo(
        () => machines.find(m => m.id === machineId) ?? null,
        [machines, machineId],
    );
    const online = !offline && Boolean(selectedMachine && isMachineOnline(selectedMachine));
    const availableCodingAgents = React.useMemo(
        () => enabledCodingAgents(CODING_AGENT_OPTIONS, machineId, codingAgentMachines, selectedMachine?.metadata?.cliAvailability),
        [machineId, codingAgentMachines, selectedMachine?.metadata?.cliAvailability],
    );

    const composeExperience = React.useMemo(
        () => getComposeHomeExperience({ agentType, activeImageAgent: false, imagePluginInstalled: false }),
        [agentType],
    );
    const canAttach = composeExperience.canAttach;
    const imageAttachmentsOnly = isImageOnlyAttachmentAgent(agentType);

    const attachmentGeneration = React.useMemo(() => ({
        currentDraftEpoch: () => getGoalDraftAttachmentEpoch(scopeKey),
        invalidate: () => invalidateGoalDraftAttachmentEpoch(scopeKey),
    }), [scopeKey]);

    const setImagesForScope = React.useCallback(
        (update: Parameters<typeof setGoalDraftImages>[1]) => setGoalDraftImages(scopeKey, update),
        [scopeKey],
    );

    const { selectedImages, pickImages, pickAttachment, removeImage, addImages, prepareAddImages } = useImagePicker({
        selection: {
            images: editorState.images,
            setImages: setImagesForScope,
            generation: attachmentGeneration,
        },
    });

    const sending = Boolean(submission && !['failed', 'restored'].includes(submission.phase));
    const submittedAttachmentIds = React.useMemo(
        () => (submission && submission.phase !== 'restored' ? new Set(submission.attachments.map(img => img.id)) : null),
        [submission],
    );
    const visibleSelectedImages = React.useMemo(
        () => (submittedAttachmentIds ? selectedImages.filter(img => !submittedAttachmentIds.has(img.id)) : selectedImages),
        [selectedImages, submittedAttachmentIds],
    );
    const canSubmitNow = !readOnly && online && availableCodingAgents.some(a => a.key === agentType) && canSubmitGoalDraft(submission);

    const handleTextChange = React.useCallback((nextText: string) => {
        setGoalDraftText(scopeKey, nextText);
    }, [scopeKey]);

    const fillDraft = React.useCallback((prompt: string) => {
        hapticsLight();
        setGoalDraftText(scopeKey, prompt);
        composerInputRef.current?.setTextAndSelection(prompt, { start: prompt.length, end: prompt.length });
        composerInputRef.current?.focus();
    }, [scopeKey]);

    const handleSend = React.useCallback(() => {
        const liveState = getGoalDraftEditorState(scopeKey);
        const trimmed = liveState.text.trim();
        const userImages = canAttach ? liveState.images : [];
        if ((!trimmed && userImages.length === 0) || !canSubmitGoalDraft(getGoalDraftSubmission(scopeKey))) return;
        if (readOnly || !online) return;

        const liveSelection = configPanelRef.current?.getSelection();
        if (liveSelection?.modelUnavailable) {
            Modal.alert(t('common.error'), t('agentInput.model.chooseAgain'));
            return;
        }

        const draft = launchDraftStore.getState();
        const spawnAgent = draft.agentType;
        const machine = storage.getState().machines[machineId] ?? selectedMachine;
        if (!machine || !isMachineOnline(machine)) return;
        if (!enabledCodingAgents(CODING_AGENT_OPTIONS, machineId, storage.getState().settings.codingAgentMachines, machine.metadata?.cliAvailability).some(a => a.key === spawnAgent)) {
            return;
        }
        if (userImages.length > 0 && !supportsAgentAttachments(spawnAgent, userImages)) {
            Modal.alert(t('imageUpload.notSupportedTitle'), t('imageUpload.notSupportedMessage'));
            return;
        }

        const resolvedModes = resolveNewSessionModeSelection({
            agent: spawnAgent,
            permissionMode: draft.permissionMode,
            permissionSelection: draft.permissionSelection,
            modelMode: draft.modelMode,
            effortLevel: draft.effortLevel,
            modelSelection: draft.modelSelection,
            effortSelection: draft.effortSelection,
            agentDefaultOverrides,
        });
        const spawnSettings = resolveNewSessionSpawnSettings({
            draftWorktreeKey: null,
            resolvedModes,
            liveSelection,
        });

        const submittedRevision = liveState.revision;
        const submittedImageIds = new Set(userImages.map(img => img.id));

        void submitGoalDraft({
            scopeKey,
            machineId,
            target,
            text: liveState.text,
            prompt: trimmed,
            agent: spawnAgent,
            permissionMode: spawnSettings.permissionMode,
            modelMode: spawnSettings.modelMode,
            effortLevel: spawnSettings.effortLevel,
            fastMode: spawnSettings.fastMode,
            expectedCodexAccountProfileId: spawnSettings.expectedCodexAccountProfileId,
            magpieModel: spawnSettings.magpieModel,
            discussing: liveState.discussing && (spawnAgent === 'codex' || spawnAgent === 'claude'),
            images: userImages,
            onReleased: () => {
                if (getGoalDraftEditorState(scopeKey).revision === submittedRevision) {
                    setGoalDraftText(scopeKey, '');
                    setGoalDraftDiscussing(scopeKey, false);
                    composerInputRef.current?.setTextAndSelection('', { start: 0, end: 0 });
                }
            },
            onAccepted: () => {
                attachmentGeneration.invalidate();
                setGoalDraftImages(scopeKey, current => current.filter(img => !submittedImageIds.has(img.id)));
            },
        });
    }, [
        scopeKey,
        canAttach,
        readOnly,
        online,
        launchDraftStore,
        machineId,
        selectedMachine,
        agentDefaultOverrides,
        target,
        attachmentGeneration,
    ]);

    const handleRestore = React.useCallback(() => {
        const restored = restoreGoalDraftSubmission(scopeKey);
        if (restored !== null) {
            composerInputRef.current?.setTextAndSelection(restored, { start: restored.length, end: restored.length });
            composerInputRef.current?.focus();
        }
    }, [scopeKey]);

    const scopeKeyRef = React.useRef(scopeKey);
    scopeKeyRef.current = scopeKey;
    const checkingSessionScopeRef = React.useRef<string | null>(null);
    const handleCheckSession = React.useCallback(async () => {
        const requestedScope = scopeKey;
        if (checkingSessionScopeRef.current === requestedScope) return;
        const current = getGoalDraftSubmission(requestedScope);
        const expectedSessionId = current?.sessionId;
        if (!expectedSessionId) return;
        checkingSessionScopeRef.current = requestedScope;
        try {
            const hydrated = await ensureSessionHydratedWithRetry(
                expectedSessionId,
                () => mountedRef.current && scopeKeyRef.current === requestedScope,
            );
            if (hydrated && mountedRef.current && scopeKeyRef.current === requestedScope) {
                completeGoalDraftSubmissionManually(requestedScope, expectedSessionId);
            }
        } finally {
            if (checkingSessionScopeRef.current === requestedScope) {
                checkingSessionScopeRef.current = null;
            }
        }
    }, [scopeKey]);

    const emptyTask = React.useMemo(
        () => task ?? {
            title: target.kind === 'task'
                ? (target.taskTitle || target.featureTitle || target.projectTitle)
                : (target.featureTitle || target.projectTitle),
            goal: scopeOverviewGoal ?? '',
        },
        [task, target.kind, target.taskTitle, target.featureTitle, target.projectTitle, scopeOverviewGoal],
    );

    const stageLabel = React.useMemo(() => {
        if (!submission) return '';
        if (submission.phase === 'restored') return t('newSession.submissionRestored');
        if (submission.phase === 'failed') {
            if (submission.errorMessage) return submission.errorMessage;
            if (submission.failure === 'interrupted') return t('newSession.submissionInterrupted');
            return t('newSession.submissionFailed');
        }
        if (submission.phase === 'saving') return t('newSession.submissionSaving');
        if (submission.phase === 'spawning') return t('newSession.submissionSpawning');
        if (submission.phase === 'hydrating' || submission.phase === 'binding') return t('newSession.submissionHydrating');
        if (submission.phase === 'sending') return t('newSession.submissionSending');
        return t('newSession.submissionProjecting');
    }, [submission]);

    const targetLabel = target.kind === 'task'
        ? (target.taskTitle || target.featureTitle || target.projectTitle)
        : (target.featureTitle || target.projectTitle);

    const body = (
        <View style={styles.root} testID="goal-draft-composer">
            <View style={styles.upper}>
                {submission ? (
                    <ScrollView
                        style={styles.submittingScroll}
                        contentContainerStyle={styles.submittingScrollContent}
                        keyboardShouldPersistTaps="handled"
                    >
                        <View style={styles.submittingCard} testID="goal-draft-starting">
                            {submission.attachments.length > 0 && (
                                <SubmittedAttachmentPreview
                                    images={submission.attachments}
                                    testID="goal-draft-starting-attachments"
                                />
                            )}
                            {!!submission.text && (
                                <Text selectable style={styles.submittingText} testID="goal-draft-starting-text">
                                    {submission.text}
                                </Text>
                            )}
                            <Text style={styles.submittingMeta}>
                                {[submission.agent, submission.modelMode && submission.modelMode !== 'default' ? submission.modelMode : null, targetLabel]
                                    .filter(Boolean)
                                    .join(' · ')}
                            </Text>
                            <Text
                                style={[
                                    styles.submittingProgress,
                                    submission.phase === 'failed' && styles.submittingProgressError,
                                ]}
                                accessibilityLiveRegion="polite"
                                testID="goal-draft-starting-stage"
                            >
                                {stageLabel}
                            </Text>
                            {['failed', 'restored'].includes(submission.phase) && (
                                <View style={styles.submittingActions}>
                                    {submission.retry && (
                                        <Pressable
                                            accessibilityRole="button"
                                            onPress={() => { void retryGoalDraftSubmission(scopeKey); }}
                                            style={({ pressed }) => [styles.actionChip, pressed && styles.actionChipPressed]}
                                            testID="goal-draft-retry"
                                        >
                                            <Text style={styles.actionChipText}>{t('common.retry')}</Text>
                                        </Pressable>
                                    )}
                                    {submission.sessionId && (
                                        <Pressable
                                            accessibilityRole="button"
                                            onPress={() => { void handleCheckSession(); }}
                                            style={({ pressed }) => [styles.actionChip, pressed && styles.actionChipPressed]}
                                            testID="goal-draft-check-session"
                                        >
                                            <Text style={styles.actionChipText}>{t('newSession.submissionCheckSession')}</Text>
                                        </Pressable>
                                    )}
                                    <Pressable
                                        accessibilityRole="button"
                                        onPress={handleRestore}
                                        style={({ pressed }) => [styles.actionChip, pressed && styles.actionChipPressed]}
                                        testID="goal-draft-restore"
                                    >
                                        <Text style={styles.actionChipText}>{t('newSession.submissionRestore')}</Text>
                                    </Pressable>
                                    <Pressable
                                        accessibilityRole="button"
                                        onPress={() => dismissGoalDraftSubmission(scopeKey)}
                                        style={({ pressed }) => [styles.actionChip, pressed && styles.actionChipPressed]}
                                        testID="goal-draft-dismiss"
                                    >
                                        <Text style={styles.actionChipText}>{t('newSession.submissionDismiss')}</Text>
                                    </Pressable>
                                </View>
                            )}
                        </View>
                    </ScrollView>
                ) : (
                    <ProjectConversationEmptyState
                        scope={target.kind === 'task' ? 'task' : 'global'}
                        task={emptyTask}
                        archivePath={target.kind === 'task' ? undefined : target.featurePath}
                        compact={compact}
                        scrollable={true}
                        onDraft={fillDraft}
                        onOpenStewardTemplates={target.kind !== 'task' && !readOnly && !offline ? onOpenStewardTemplates : undefined}
                        onFiles={target.kind === 'task' ? onFiles : undefined}
                    />
                )}
            </View>

            <View style={[styles.composerDock, compact && { paddingBottom: Math.max(8, insets.bottom) }]}>
                <SessionConfigPanel
                    ref={configPanelRef}
                    layout="composer"
                    collapsible={false}
                    lockedWorkspace={lockedWorkspace}
                    renderComposer={controls => (
                        <MessageComposer
                            ref={composerInputRef}
                            mode="home"
                            discussionMode={agentType === 'codex' || agentType === 'claude' ? {
                                active: editorState.discussing,
                                disabled: sending,
                                onToggle: () => setGoalDraftDiscussing(scopeKey, !editorState.discussing),
                            } : undefined}
                            placeholder={t('composeHome.placeholder')}
                            initialValue={editorState.text}
                            onChangeText={handleTextChange}
                            onSend={handleSend}
                            isSending={sending}
                            isSendDisabled={!canSubmitNow}
                            selectedImages={canAttach && visibleSelectedImages.length > 0 ? visibleSelectedImages : undefined}
                            selectedImagesPresentation="compact"
                            onPickImages={canAttach ? (imageAttachmentsOnly ? pickImages : pickAttachment) : undefined}
                            onRemoveImage={canAttach ? removeImage : undefined}
                            onAddImages={canAttach ? addImages : undefined}
                            onPrepareAddImages={canAttach ? prepareAddImages : undefined}
                            imageAttachmentsOnly={imageAttachmentsOnly}
                            leadingControls={editorState.discussing && (agentType === 'codex' || agentType === 'claude') ? undefined : controls.leading}
                            trailingControls={controls.trailing}
                            belowComposer={undefined}
                        />
                    )}
                />
            </View>
        </View>
    );

    if (Platform.OS === 'web') return body;
    return (
        <KeyboardAvoidingView style={styles.flexOne} behavior="padding">
            {body}
        </KeyboardAvoidingView>
    );
});

const styles = StyleSheet.create(theme => ({
    flexOne: { flex: 1 },
    root: {
        flex: 1,
        minHeight: 0,
        width: '100%',
    },
    upper: {
        flex: 1,
        minHeight: 0,
    },
    submittingScroll: {
        flex: 1,
    },
    submittingScrollContent: {
        flexGrow: 1,
        justifyContent: 'flex-end',
        paddingHorizontal: 18,
        paddingVertical: 14,
    },
    submittingCard: {
        width: '100%',
        maxWidth: layout.maxWidth,
        alignSelf: 'center',
        padding: 12,
        gap: 8,
        borderRadius: 12,
        backgroundColor: theme.colors.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
    },
    submittingText: {
        ...Typography.default(),
        color: theme.colors.text,
        fontSize: 14,
        lineHeight: 20,
    },
    submittingMeta: {
        ...Typography.default(),
        color: theme.colors.textSecondary,
        fontSize: 12,
    },
    submittingProgress: {
        ...Typography.default('semiBold'),
        color: theme.colors.textLink,
        fontSize: 13,
    },
    submittingProgressError: {
        color: theme.colors.textDestructive,
    },
    submittingActions: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
        marginTop: 2,
    },
    actionChip: {
        minHeight: 32,
        justifyContent: 'center',
        paddingHorizontal: 12,
        borderRadius: 999,
        backgroundColor: theme.colors.surfacePressed,
    },
    actionChipPressed: {
        opacity: 0.72,
    },
    actionChipText: {
        ...Typography.default('semiBold'),
        fontSize: 12,
        color: theme.colors.text,
    },
    composerDock: {
        width: '100%',
        paddingHorizontal: 14,
        paddingTop: 6,
        paddingBottom: 12,
        flexShrink: 0,
    },
}));
