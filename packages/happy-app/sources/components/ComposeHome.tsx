import { DrawerTap } from './DrawerTap';
import { useRoleConfigurationReturn } from '@/hooks/useRoleConfigurationReturn';
import { RoleConfigurationReturnButton } from '@/components/delegation/RoleConfigurationReturnButton';
import { enabledCodingAgents } from '@/utils/codingAgentSelection';
import * as React from 'react';
import { View, Text, Pressable, Platform, ScrollView, useWindowDimensions } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { useRouter, useNavigation, useLocalSearchParams } from 'expo-router';
import { DrawerActions, useIsFocused } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { Header } from './navigation/Header';
import { layout } from './layout';
import { MessageComposer } from './MessageComposer';
import { SubmittedAttachmentPreview } from './SubmittedAttachmentPreview';
import type { MultiTextInputHandle } from './MultiTextInput';
import { SessionConfigPanel, type SessionConfigPanelHandle } from './SessionConfigPanel';
import { ComposeHomeParticles } from './ComposeHomeParticles';
import { useIsTablet } from '@/utils/responsive';
import {
    DESKTOP_MAIN_MIN_WIDTH,
    getPersistentHeaderContentInset,
    getDesktopRightPanelPresentation,
    getPersistentNavigationControlsWidth,
    TAURI_HEADER_CONTROL_LEFT,
} from '@/utils/desktopNavigationLayout';
import { isTauri } from '@/utils/isTauri';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';
import { storage, useProfile, useAllMachines, useIsDataReady, useLocalSetting, useLocalSettingMutable, useSetting } from '@/sync/storage';
import { useNewSessionDraft, useNewSessionDraftStore } from '@/hooks/useNewSessionDraft';
import { useFirstSubmission } from '@/hooks/useFirstSubmission';
import { canSubmitFirstSubmission, containsSubmissionAttachments, matchSubmissionAttachmentIds } from '@/sync/firstSubmission';
import { useComposeDraftSelectionGeneration, useComposeDraft, useComposeDraftStore } from '@/sync/composeDraft';
import { captureComposeAssociationDraft, useComposeAssociationDraft } from '@/sync/composeAssociationDraftRuntime';
import { useSessionAssociationControls } from '@/components/associations/SessionAssociationControls';
import { buildRoleConfigurationContext, readRoleConfiguration } from '@/sync/roleConfigurationHandoff';
import { useImagePicker } from '@/hooks/useImagePicker';
import { getDisplayName, getAvatarUrl } from '@/sync/profile';
import { Avatar } from './Avatar';
import { RightSwipePanelHost, useRightSwipePanel } from './RightSwipePanelHost';
import { CapabilityHubPlaceholder } from './rightPanel/CapabilityHubPlaceholder';
import { DesktopRightPanel, DesktopRightPanelToggleButton } from './DesktopRightPanel';
import { isMachineOnline } from '@/utils/machineUtils';
import { resolveNewSessionModeSelection } from '@/utils/newSessionModeSelection';
import { resolveNewSessionSpawnSettings } from '@/utils/newSessionSpawnSettings';
import {
    getComposeHomeExperience,
    isImageOnlyAttachmentAgent,
} from '@/utils/newSessionExperience';
import type { NewSessionAgentType } from '@/sync/persistence';
import { useShallow } from 'zustand/react/shallow';
import { hapticsLight } from './haptics';
import { Modal } from '@/modal';
import type { AttachmentPreview } from '@/sync/attachmentTypes';
import { sync } from '@/sync/sync';
import { resolveAbsolutePath } from '@/utils/pathUtils';
import { isScratchSessionPath, isScratchWorkspaceSelection } from '@/utils/scratchWorkspace';
import { useDesktopWorkspaceLayout } from '@/hooks/useDesktopWorkspaceLayout';
import { useDesktopSettingsModal } from './DesktopSettingsModal';
import { GlobalSessionMobileHeaderEntry } from './sessionActivity/GlobalSessionMonitor';

// Agent display labels for the compose chip. Mirrors the list used in /new.
const AGENT_LABELS: Record<string, string> = {
    claude: 'claude code',
    codex: 'codex',
    opencode: 'opencode',
    antigravity: 'Antigravity',
};

const HEADER_MODE_AGENT_OPTIONS = Object.entries(AGENT_LABELS).map(([key, label]) => ({ key: key as NewSessionAgentType, label }));

/**
 * Compose-first new-session page. A greeting and a real text input with every
 * editable launch setting kept in its footer. Sending spawns a session inline
 * via useSpawnSession. It only spawns when the target is
 * actually reachable — a selected, online machine and no fresh-worktree request;
 * otherwise the send button stays disabled (greyed) rather than bouncing
 * elsewhere. Creating a new worktree / spawning on an offline machine is not
 * supported here.
 *
 * 两种模式：
 *  - 'home'（默认）：主首页；手机布局左侧显示会话抽屉按钮，所有布局右侧显示设置头像。
 *  - 'screen'：作为 `/new` 路由打开；手机布局显示局部返回按钮，桌面布局使用持久导航控件。
 */
type ComposeHomeProps = {
    variant?: 'home' | 'screen';
    roleConfigurationId?: string;
};

type SubmittedComposeSnapshot = {
    text: string;
    textRevision: number;
    userAttachmentIds: string[];
    images: AttachmentPreview[];
};

const CompactRightPanelToggleButton = React.memo(function CompactRightPanelToggleButton({
    panelLabel,
}: {
    panelLabel: string;
}) {
    const panel = useRightSwipePanel();
    if (!panel) return null;

    return (
        <DesktopRightPanelToggleButton
            expanded={panel.isOpen}
            label={panel.isOpen
                ? t('desktopWorkspace.hidePanel', { panel: panelLabel })
                : t('desktopWorkspace.showPanel', { panel: panelLabel })}
            onPress={panel.isOpen ? () => panel.closePanel() : panel.openPanel}
        />
    );
});

export const ComposeHome = React.memo(({ variant = 'home', roleConfigurationId }: ComposeHomeProps) => {
    const isScreen = variant === 'screen';
    const roleConfigurationReturn = useRoleConfigurationReturn({ reference: roleConfigurationId });
    const { theme } = useUnistyles();
    const { openSettings: showSettings } = useDesktopSettingsModal();
    const router = useRouter();
    const navigation = useNavigation();
    const insets = useSafeAreaInsets();
    const isTablet = useIsTablet();
    const isFocused = useIsFocused();
    const desktopWeb = Platform.OS === 'web' && isTablet;
    const { width: windowWidth, height: windowHeight } = useWindowDimensions();
    const inTauri = isTauri();
    const isMacTauri = inTauri && typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);
    const profile = useProfile();
    const machines = useAllMachines();
    const isDataReady = useIsDataReady();
    React.useEffect(() => {
        if (!isDataReady) return;
        const timer = setTimeout(() => { void sync.sessionRouteBecameInteractive(); }, 0);
        return () => clearTimeout(timer);
    }, [isDataReady]);
    const desktopSkinId = useLocalSetting('desktopSkinId');
    const dreamskin = Platform.OS === 'web' && isTablet && desktopSkinId !== 'default';
    const [desktopRightPanelCollapsed, setDesktopRightPanelCollapsed] = useLocalSettingMutable('desktopRightPanelCollapsed');
    const {
        leftVisible: desktopLeftSidebarVisible,
        leftWidth: desktopLeftSidebarWidth,
        rightPanelAvailable: desktopRightPanelAvailable,
        rightExpandedWidth: desktopRightPanelExpandedWidth,
        rightWidth: desktopRightPanelWidth,
    } = useDesktopWorkspaceLayout();
    const agentDefaultOverrides = useSetting('agentDefaultOverrides');
    const codingAgentMachines = useSetting('codingAgentMachines');
    const { pending, submit, retry, restore, checkSession, dismiss } = useFirstSubmission();
    const sending = pending?.phase === 'saving';
    const hydrationError = pending?.failure === 'hydrate';
    const { text, setText, discussing, setDiscussing, images: draftImages, setImages: setDraftImages } = useComposeDraft();
    const composeDraftStore = useComposeDraftStore();
    const attachmentSelectionGeneration = useComposeDraftSelectionGeneration();
    const launchDraftStore = useNewSessionDraftStore();
    const [releasedSubmission, setReleasedSubmission] = React.useState<SubmittedComposeSnapshot | null>(null);
    const composerInputRef = React.useRef<MultiTextInputHandle>(null);
    const configPanelRef = React.useRef<SessionConfigPanelHandle>(null);

    // 兼容已经存在的 Agent 深链接：路由带 ?agentId=<id> 时仍可读取本地数据，
    // 用于显示个性化问候 + 预设提示词；当前 UI 不再提供创建或进入入口。
    // 早期生图风格画廊入口已下线（源码保留在 components/agents/），不再挂载到首页或 /new。
    const { agentId, sidebarListId } = useLocalSearchParams<{ agentId?: string; sidebarListId?: string }>();
    const agents = useLocalSetting('agents');

    // 预设提示词「填充」走 MessageComposer 转发出来的命令式 ref：输入框是非受控的
    // （MultiTextInput 用 defaultValue 播种），setText 只改父级状态、看不见。调用
    // setTextAndSelection 才会真正改写原生输入框，并回调 onChangeText 同步父级 text
    // 与发送按钮的 hasText 状态。随后 focus 让光标落到末尾，但不自动发送。
    const fillPreset = React.useCallback((prompt: string) => {
        hapticsLight();
        const len = prompt.length;
        composerInputRef.current?.setTextAndSelection(prompt, { start: len, end: len });
        composerInputRef.current?.focus();
    }, []);

    const { agentType, selectedMachineId, worktreeKey } = useNewSessionDraft(useShallow((s) => ({
        agentType: s.agentType,
        selectedMachineId: s.selectedMachineId,
        worktreeKey: s.worktreeKey,
    })));
    const selectedPath = useNewSessionDraft(s => s.selectedPath);

    // Claude/Codex accept images and staged files; OpenCode and Antigravity accept images via ACP.
    const composeExperience = React.useMemo(
        () => getComposeHomeExperience({ agentType, activeImageAgent: false, imagePluginInstalled: false }),
        [agentType],
    );
    const canAttach = composeExperience.canAttach;
    const imageAttachmentsOnly = isImageOnlyAttachmentAgent(agentType);
    const { selectedImages, pickImages, pickAttachment, removeImage, addImages, prepareAddImages } = useImagePicker({
        selection: {
            images: draftImages,
            setImages: setDraftImages,
            generation: attachmentSelectionGeneration,
        },
    });
    const isReleasedSubmissionVisible = !!pending && !!releasedSubmission
        && !['failed', 'restored'].includes(pending.phase)
        && pending.text === releasedSubmission.text;
    const showReleasedPreview = isReleasedSubmissionVisible || (!!pending && !!releasedSubmission
        && pending.phase === 'failed' && pending.retry === 'project' && pending.text === releasedSubmission.text);
    const releasedIds = isReleasedSubmissionVisible ? new Set(releasedSubmission.userAttachmentIds) : null;
    const visibleSelectedImages = releasedIds ? selectedImages.filter(image => !releasedIds.has(image.id)) : selectedImages;
    const hasImages = canAttach && selectedImages.length > 0;

    const name = getDisplayName(profile);
    const selectedMachine = React.useMemo(
        () => machines.find((m) => m.id === selectedMachineId),
        [machines, selectedMachineId],
    );
    const displayAgent = React.useMemo(() => {
        if (!agentId) return null;
        return agents.find((a) => a.id === agentId && a.kind !== 'image-styles') ?? null;
    }, [agentId, agents]);
    const online = selectedMachine ? isMachineOnline(selectedMachine) : false;
    const isNoProject = isScratchWorkspaceSelection(selectedPath);
    const associationDirectory = isNoProject || worktreeKey === '__new__' ? null
        : worktreeKey && worktreeKey !== '__none__' ? worktreeKey
            : resolveAbsolutePath(selectedPath?.trim() || '~', selectedMachine?.metadata?.homeDir);
    const associationDraft = useComposeAssociationDraft(selectedMachineId, associationDirectory);
    const associationControls = useSessionAssociationControls({
        machineId: selectedMachineId, path: associationDirectory,
        value: associationDraft.snapshot.associations, onChange: associationDraft.onChange,
        ownerKey: associationDraft.ownerKey, pending: sending,
        disabled: sending || !online || !associationDraft.ownerKey,
    });
    const availableCodingAgents = React.useMemo(() => enabledCodingAgents(HEADER_MODE_AGENT_OPTIONS, selectedMachineId, codingAgentMachines, selectedMachine?.metadata?.cliAvailability), [selectedMachine, selectedMachineId, codingAgentMachines]);

    const openDrawer = React.useCallback(() => {
        navigation.dispatch(DrawerActions.openDrawer());
    }, [navigation]);

    const openSettings = React.useCallback(() => {
        showSettings();
    }, [showSettings]);

    const goBack = React.useCallback(() => {
        if (roleConfigurationReturn) { void roleConfigurationReturn.back(); return; }
        if (router.canGoBack()) {
            router.back();
            return;
        }
        router.replace('/');
    }, [router, roleConfigurationReturn]);

    const handleTextChange = React.useCallback((nextText: string) => {
        setText(nextText);
    }, [setText]);

    const releaseSubmittedText = React.useCallback((snapshot: SubmittedComposeSnapshot) => {
        setReleasedSubmission(snapshot);
        if (composeDraftStore.getState().revision === snapshot.textRevision) {
            composerInputRef.current?.setTextAndSelection('', { start: 0, end: 0 });
            setText('');
        }
    }, [setText, composeDraftStore]);
    const clearQueuedSubmission = React.useCallback((snapshot: SubmittedComposeSnapshot) => {
        attachmentSelectionGeneration.invalidate();
        const acceptedIds = new Set(snapshot.userAttachmentIds);
        composeDraftStore.getState().setImages(current => current.filter(image => !acceptedIds.has(image.id)));
    }, [composeDraftStore, attachmentSelectionGeneration]);

    const handleSend = React.useCallback(() => {
        const liveText = composeDraftStore.getState().text;
        const trimmed = liveText.trim();
        const userImages = hasImages ? selectedImages : [];
        const images = userImages.length > 0 ? userImages : undefined;
        if ((!trimmed && !images) || !canSubmitFirstSubmission(pending, images ?? [])) return;
        const prompt = trimmed;

        const draft = launchDraftStore.getState();
        const liveSelection = configPanelRef.current?.getSelection();
        if (liveSelection?.modelUnavailable) {
            Modal.alert(t('common.error'), t('agentInput.model.chooseAgain'));
            return;
        }
        const configuration = roleConfigurationId ? readRoleConfiguration(roleConfigurationId) : null;
        if (roleConfigurationId && !configuration) { Modal.alert(t('common.error'), t('delegation.configurationUnavailable')); return; }
        if (configuration && draft.selectedMachineId !== configuration.machineId) { Modal.alert(t('common.error'), t('delegation.configurationMachineChanged')); return; }
        const machine = machines.find((m) => m.id === draft.selectedMachineId);
        const spawnAgent = draft.agentType;
        if (!enabledCodingAgents(HEADER_MODE_AGENT_OPTIONS, draft.selectedMachineId, storage.getState().settings.codingAgentMachines, machine?.metadata?.cliAvailability).some(agent => agent.key === spawnAgent)) return;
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
            draftWorktreeKey: draft.worktreeKey,
            resolvedModes,
            liveSelection,
        });

        // Spawnable only when a machine is selected, online, and we're not asked to
        // create a fresh worktree. The send button is disabled in every other case
        // (see `canSpawn` below), so this is just a safety guard.
        const canSpawn = !!draft.selectedMachineId
            && !!machine
            && isMachineOnline(machine)
            && spawnSettings.worktreeKey !== '__new__';
        if (!canSpawn) return;

        // Transfer text only after the recovery record is durably saved. Keep
        // original attachments selected until the encrypted queue accepts them.
        const submittedSnapshot: SubmittedComposeSnapshot = {
            text: liveText,
            textRevision: composeDraftStore.getState().revision,
            userAttachmentIds: userImages.map((image) => image.id),
            images: (images ?? []).map(image => ({ ...image })),
        };
        const associationPath = isScratchWorkspaceSelection(draft.selectedPath)
            ? null
            : spawnSettings.worktreeKey && !['__none__', '__new__'].includes(spawnSettings.worktreeKey)
                ? spawnSettings.worktreeKey
                : resolveAbsolutePath(draft.selectedPath?.trim() || '~', machine!.metadata?.homeDir);
        const submittedAssociations = Platform.OS === 'web' && associationPath
            ? captureComposeAssociationDraft(draft.selectedMachineId!, associationPath) : null;
        setReleasedSubmission(null);
        void submit({
            machineId: draft.selectedMachineId!,
            machine: machine!,
            path: draft.selectedPath,
            agent: spawnAgent,
            ...spawnSettings,
            discussing: Platform.OS === 'web' && discussing && (spawnAgent === 'codex' || spawnAgent === 'claude'),
            prompt: configuration ? `${buildRoleConfigurationContext(configuration)}\n\nCurrent user request:\n${prompt}` : prompt,
            images,
            sidebarListId,
            ...(configuration ? { roleConfigurationId: configuration.id } : {}),
            ...(submittedAssociations ? { associations: submittedAssociations.associations } : {}),
        }, liveText, () => releaseSubmittedText(submittedSnapshot), () => {
            clearQueuedSubmission(submittedSnapshot);
            submittedAssociations?.accepted();
        });
    }, [agentDefaultOverrides, pending, machines, discussing, submit, hasImages, selectedImages, sidebarListId, clearQueuedSubmission, releaseSubmittedText, composeDraftStore, launchDraftStore, roleConfigurationId]);

    const handleRetryHydration = React.useCallback(async () => {
        await retry();
    }, [retry]);

    const restoreSubmission = React.useCallback(async (omitAttachments = false) => {
        if (!pending || !['failed', 'restored'].includes(pending.phase)) return;
        if (omitAttachments) {
            if (!await Modal.confirm(t('newSession.submissionRestoreTextOnly'), t('newSession.submissionOmitAttachmentsWarning'))) return;
        } else if (!containsSubmissionAttachments(pending.attachments, composeDraftStore.getState().images)) {
            if (await Modal.confirm(t('newSession.submissionRestore'), t('newSession.submissionAttachmentRecovery'),
                { confirmText: t('common.continue'), cancelText: t('common.cancel') })) (imageAttachmentsOnly ? pickImages : pickAttachment)();
            return;
        }
        if (!omitAttachments && pending.phase !== 'restored' && (pending.failure === 'interrupted' || pending.sessionId) && !await Modal.confirm(t('newSession.submissionInterrupted'),
            t('newSession.submissionRestoreWarning'))) return;
        const current = composeDraftStore.getState().text;
        const restored = current && current !== pending.text ? `${current}\n\n${pending.text}` : pending.text;
        if (!await restore(restored, omitAttachments)) return;
        if (omitAttachments) {
            composeDraftStore.getState().setImages(images => {
                const omittedIds = matchSubmissionAttachmentIds(pending.attachments, images);
                return images.filter(image => !omittedIds.has(image.id));
            });
        }
        setDiscussing(Platform.OS === 'web' && pending.discussing === true);
        setText(restored);
        composerInputRef.current?.setTextAndSelection(restored, { start: restored.length, end: restored.length });
    }, [pending, restore, setText, setDiscussing, imageAttachmentsOnly, pickImages, pickAttachment]);

    // The send target must be reachable: an online machine and no fresh-worktree
    // request. When it isn't, MessageComposer's send button greys out (via
    // isSendDisabled) instead of letting a doomed spawn through.
    const canSpawn = online && worktreeKey !== '__new__' && availableCodingAgents.some(agent => agent.key === agentType);
    const canSubmit = canSpawn;
    const desktopRightPanelPresentation = getDesktopRightPanelPresentation({
        available: desktopRightPanelAvailable,
        collapsed: desktopRightPanelCollapsed,
    });
    const showDesktopRightPanel = desktopRightPanelPresentation === 'expanded';
    const persistentHeaderContentInset = isTablet && Platform.OS !== 'web'
        ? getPersistentHeaderContentInset({
            windowWidth,
            headerMaxWidth: layout.headerMaxWidth,
            headerHorizontalPadding: Platform.select({ ios: 8, default: 16 }) ?? 16,
            sidebarVisible: desktopLeftSidebarVisible,
            sidebarWidth: desktopLeftSidebarWidth,
            rightPanelWidth: showDesktopRightPanel ? desktopRightPanelWidth : 0,
            // SidebarNavigator 同时存在 `left: sidebar + 16` 和非 Tauri 环境下的
            // `paddingLeft: 16`，命中区域计算必须包含第二段偏移。
            controlStartPadding: isMacTauri ? TAURI_HEADER_CONTROL_LEFT : 16,
            buttonCount: 3,
            controlsWidth: getPersistentNavigationControlsWidth(3),
            targetHitSlop: 8,
        })
        : 0;

    const capabilityHubLabel = t('rightPanelCapabilityHub.title');
    const rightPanelToggleButton = desktopRightPanelAvailable ? (
        <DesktopRightPanelToggleButton
            globalPlacement={desktopWeb && isFocused}
            expanded={showDesktopRightPanel}
            label={showDesktopRightPanel
                ? t('desktopWorkspace.hidePanel', { panel: capabilityHubLabel })
                : t('desktopWorkspace.showPanel', { panel: capabilityHubLabel })}
            onPress={() => setDesktopRightPanelCollapsed(showDesktopRightPanel)}
        />
    ) : !isTablet ? (
        <CompactRightPanelToggleButton panelLabel={capabilityHubLabel} />
    ) : null;
    const nativeHome = Platform.OS !== 'web';
    const HomeBodyContainer = dreamskin || nativeHome ? ScrollView : View;
    const composeContent = (
        <View style={[styles.container, Platform.OS === 'web' && isTablet && { backgroundColor: dreamskin ? 'transparent' : theme.colors.surface }]}>
            <Header
                title={undefined}
                headerShadowVisible={false}
                headerTransparent={true}
                headerContentLeftInset={persistentHeaderContentInset}
                headerLeft={() => (
                    isScreen && !isTablet ? (
                        <Pressable
                            onPress={goBack}
                            hitSlop={12}
                            style={styles.headerButton}
                            testID="compose-home-back-button"
                        >
                            <Ionicons name="chevron-back" size={28} color={theme.colors.header.tint} />
                        </Pressable>
                    ) : !isScreen && !isTablet ? (
                        <DrawerTap hitSlop={12}>
                            <Pressable
                                onPress={openDrawer}
                                hitSlop={12}
                                style={styles.headerButton}
                                testID="compose-home-drawer-button"
                            >
                                <Ionicons name="menu-outline" size={26} color={theme.colors.header.tint} />
                            </Pressable>
                        </DrawerTap>
                    ) : null
                )}
                headerRight={isScreen && !rightPanelToggleButton && !roleConfigurationReturn ? undefined : () => (
                    <View style={styles.desktopHeaderActions}>
                        {roleConfigurationReturn && <RoleConfigurationReturnButton onPress={roleConfigurationReturn.back} />}
                        {!isScreen && (!isTablet || Platform.OS !== 'web') && <GlobalSessionMobileHeaderEntry />}
                        {rightPanelToggleButton}
                        {!isScreen && (
                            <Pressable
                                accessibilityLabel={t('settings.title')}
                                onPress={openSettings}
                                hitSlop={12}
                                style={styles.headerButton}
                                testID="compose-home-settings-button"
                            >
                                <Avatar
                                    id={profile.id}
                                    size={28}
                                    imageUrl={getAvatarUrl(profile)}
                                    thumbhash={profile.avatar?.thumbhash}
                                />
                            </Pressable>
                        )}
                    </View>
                )}
            />

            <KeyboardAvoidingView
                style={styles.body}
                behavior="padding"
            >
                <HomeBodyContainer
                    style={styles.body}
                    {...(dreamskin ? {
                        contentContainerStyle: styles.dreamskinScrollContent,
                        keyboardShouldPersistTaps: 'handled' as const,
                        testID: 'dreamskin-home-scroll',
                    } : nativeHome ? {
                        contentContainerStyle: styles.nativeScrollContent,
                        keyboardShouldPersistTaps: 'handled' as const,
                        testID: 'native-home-scroll',
                    } : {})}
                >
                <View style={[styles.greetWrap, dreamskin && windowHeight >= 700 && styles.dreamskinGreetWrap, desktopWeb && styles.desktopGreetWrap]}>
                    {!dreamskin && !desktopWeb && <ComposeHomeParticles mode={theme.dark ? 'dark' : 'light'} />}
                    <View style={[styles.greetingContent, desktopWeb && styles.desktopGreetingContent]}>
                        {desktopWeb && <Ionicons name="terminal-outline" size={40} color={theme.colors.textSecondary} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />}
                        <Text
                            style={[styles.greeting, isTablet && styles.greetingDesktop, desktopWeb && styles.desktopGreetingCentered]}
                            testID="compose-home-greeting"
                        >
                            {displayAgent
                                ? t('composeHome.greetingAgent', { name: displayAgent.name })
                                : name
                                    ? t('composeHome.greeting', { name })
                                    : t('composeHome.greetingNoName')}
                        </Text>
                    </View>
                </View>

                <View style={[styles.composer, { paddingBottom: insets.bottom + 12 }]}>
                    {displayAgent && displayAgent.presets.length > 0 && (
                        <View style={styles.presetRow}>
                            {displayAgent.presets.map((preset, i) => (
                                <Pressable
                                    key={`${preset.label}-${i}`}
                                    onPress={() => fillPreset(preset.prompt)}
                                    style={styles.presetChip}
                                    hitSlop={6}
                                >
                                    <Text style={styles.presetChipText} numberOfLines={1}>{preset.label}</Text>
                                </Pressable>
                            ))}
                        </View>
                    )}
                    {pending && (
                        <View style={styles.startingSubmission} testID="compose-home-starting">
                            <ScrollView style={styles.startingSubmissionScroll}>
                                {showReleasedPreview && releasedSubmission && releasedSubmission.images.length > 0 && <SubmittedAttachmentPreview images={releasedSubmission.images} testID="compose-home-starting-attachments" />}
                                <Text selectable style={styles.startingSubmissionText} testID="compose-home-starting-text">{pending.text}</Text>
                            </ScrollView>
                            <Text style={styles.startingSubmissionProgress}>{[
                                pending.agent,
                                pending.modelMode,
                                (pending.isScratch || isScratchSessionPath(pending.path, {
                                    happyHomeDir: machines.find((m) => m.id === pending.machineId)?.metadata?.happyHomeDir,
                                    homeDir: machines.find((m) => m.id === pending.machineId)?.metadata?.homeDir,
                                }))
                                    ? t('directoryPicker.noProject')
                                    : pending.path,
                            ].filter(Boolean).join(' · ')}</Text>
                            <Text style={styles.startingSubmissionProgress} accessibilityLiveRegion="polite">
                                {pending.phase === 'restored' ? t('newSession.submissionRestored') : pending.phase === 'failed'
                                    ? pending.failure === 'storage' ? t('newSession.submissionSaveFailed')
                                        : pending.failure === 'interrupted' ? t('newSession.submissionInterrupted')
                                            : t('newSession.submissionFailed')
                                    : pending.phase === 'saving' ? t('newSession.submissionSaving')
                                        : pending.phase === 'spawning' ? t('newSession.submissionSpawning')
                                            : pending.phase === 'hydrating' ? t('newSession.submissionHydrating')
                                                : pending.phase === 'sending' ? t('newSession.submissionSending')
                                                    : t('newSession.submissionProjecting')}
                            </Text>
                            {pending.attachments.length > 0 && <Text style={styles.startingSubmissionProgress}>{t('newSession.submissionAttachmentRecovery')}</Text>}
                            {['failed', 'restored'].includes(pending.phase) && <View style={styles.startingSubmissionActions}>
                                {pending.retry && !hydrationError && <Pressable accessibilityRole="button" onPress={handleRetryHydration} style={styles.sessionHydrationRetry} testID="compose-home-submission-retry"><Text style={styles.sessionHydrationRetryText}>{t('common.retry')}</Text></Pressable>}
                                {pending.sessionId && <Pressable accessibilityRole="button" onPress={checkSession} style={styles.sessionHydrationRetry} testID="compose-home-check-session"><Text style={styles.sessionHydrationRetryText}>{t('newSession.submissionCheckSession')}</Text></Pressable>}
                                <Pressable accessibilityRole="button" onPress={() => restoreSubmission()} style={styles.sessionHydrationRetry} testID="compose-home-restore-submission"><Text style={styles.sessionHydrationRetryText}>{t('newSession.submissionRestore')}</Text></Pressable>
                                {pending.attachments.length > 0 && <Pressable accessibilityRole="button" onPress={() => restoreSubmission(true)} style={styles.sessionHydrationRetry} testID="compose-home-restore-text-only"><Text style={styles.sessionHydrationRetryText}>{t('newSession.submissionRestoreTextOnly')}</Text></Pressable>}
                                <Pressable accessibilityRole="button" onPress={dismiss} style={({ pressed }) => [styles.sessionHydrationRetry, pressed && styles.sessionHydrationRetryPressed]} testID="compose-home-dismiss-submission"><Text style={styles.sessionHydrationRetryText}>{t('newSession.submissionDismiss')}</Text></Pressable>
                            </View>}
                        </View>
                    )}
                    {hydrationError && (
                        <View
                            style={styles.sessionHydrationError}
                            testID="compose-home-session-hydration-error"
                        >
                            <Text style={styles.sessionHydrationErrorText}>
                                {t('newSession.sessionHydrationFailed')}
                            </Text>
                            <Pressable
                                accessibilityRole="button"
                                onPress={handleRetryHydration}
                                disabled={sending}
                                style={({ pressed }) => [
                                    styles.sessionHydrationRetry,
                                    pressed && styles.sessionHydrationRetryPressed,
                                ]}
                                testID="compose-home-session-hydration-retry"
                            >
                                <Text style={styles.sessionHydrationRetryText}>{t('common.retry')}</Text>
                            </Pressable>
                        </View>
                    )}
                    <SessionConfigPanel ref={configPanelRef} layout="composer" collapsible={false}
                        renderComposer={(controls) => (
                        <MessageComposer
                        ref={composerInputRef}
                        mode="home"
                        associationMenuSection={Platform.OS === 'web' ? associationControls.menuSection : undefined}
                        discussionMode={Platform.OS === 'web' && (agentType === 'codex' || agentType === 'claude') ? {
                            active: discussing, disabled: sending,
                            onToggle: () => setDiscussing(!discussing),
                        } : undefined}
                        placeholder={t('composeHome.placeholder')}
                        initialValue={text}
                        onChangeText={handleTextChange}
                        onSend={handleSend}
                        isSending={sending}
                        isSendDisabled={!canSubmit || !canSubmitFirstSubmission(pending, selectedImages)}
                        selectedImages={canAttach && visibleSelectedImages.length ? visibleSelectedImages : undefined}
                        selectedImagesPresentation="compact"
                        onPickImages={canAttach ? (imageAttachmentsOnly ? pickImages : pickAttachment) : undefined}
                        onRemoveImage={canAttach ? removeImage : undefined}
                        onAddImages={canAttach ? addImages : undefined}
                        onPrepareAddImages={canAttach ? prepareAddImages : undefined}
                        imageAttachmentsOnly={imageAttachmentsOnly}
                        leadingControls={Platform.OS === 'web' && discussing && (agentType === 'codex' || agentType === 'claude') ? undefined : controls.leading}
                        trailingControls={controls.trailing}
                        belowComposer={controls.below}
                    />
                        )}
                    />
                    {Platform.OS === 'web' ? associationControls.dialogs : null}
                    <Text style={styles.byline}>{t('composeHome.byline')}</Text>
                </View>
                </HomeBodyContainer>
            </KeyboardAvoidingView>
        </View>
    );

    if (!desktopRightPanelAvailable) {
        return (
            <RightSwipePanelHost
                closeAccessibilityLabel={t('desktopWorkspace.hidePanel', { panel: capabilityHubLabel })}
                gestureEnabled={false}
                openAccessibilityLabel={t('desktopWorkspace.showPanel', { panel: capabilityHubLabel })}
                panelAccessibilityLabel={capabilityHubLabel}
                panelContent={<CapabilityHubPlaceholder />}
            >
                {composeContent}
            </RightSwipePanelHost>
        );
    }

    return (
        <View style={[styles.desktopWorkspace, dreamskin && { backgroundColor: 'transparent' }]}>
            <View style={styles.desktopWorkspaceMain} testID="desktop-workspace-main">
                {composeContent}
            </View>
            <View
                {...(Platform.OS === 'web' ? { inert: showDesktopRightPanel ? undefined : true } as any : {})}
                aria-hidden={!showDesktopRightPanel}
                accessibilityElementsHidden={!showDesktopRightPanel}
                importantForAccessibility={showDesktopRightPanel ? 'auto' : 'no-hide-descendants'}
                pointerEvents={showDesktopRightPanel ? 'auto' : 'none'}
                style={[
                    styles.desktopWorkspacePanelClip,
                    { width: showDesktopRightPanel ? desktopRightPanelWidth : 0 },
                ]}
            >
                <View
                    {...(Platform.OS === 'web' ? {
                        dataSet: {
                            happyMotion: 'desktop-panel',
                            happyMotionSide: 'right',
                            happyMotionState: showDesktopRightPanel ? 'open' : 'closed',
                        },
                    } as any : {})}
                    style={[
                        styles.desktopWorkspacePanel,
                        { width: desktopRightPanelExpandedWidth },
                        Platform.OS === 'web' && styles.desktopWorkspacePanelWeb,
                    ]}
                    testID="desktop-right-panel-motion"
                >
                    <DesktopRightPanel
                        activeTab="capabilities"
                        collapseAccessibilityLabel={t('desktopWorkspace.hidePanel', {
                            panel: t('rightPanelCapabilityHub.title'),
                        })}
                        collapseLabel={t('desktopWorkspace.hidePanelShort')}
                        onCollapse={() => setDesktopRightPanelCollapsed(true)}
                        onTabChange={() => undefined}
                        showCollapseButton={false}
                        tabs={[{
                            key: 'capabilities',
                            label: t('rightPanelCapabilityHub.title'),
                            icon: 'sparkles-outline',
                        }]}
                    >
                        <CapabilityHubPlaceholder />
                    </DesktopRightPanel>
                </View>
            </View>
        </View>
    );
});

const styles = StyleSheet.create((theme) => ({
    startingSubmission: {
        width: '100%', maxWidth: layout.maxWidth, alignSelf: 'center', padding: 12,
        marginBottom: 10, gap: 8, borderRadius: 12, backgroundColor: theme.colors.surface,
    },
    startingSubmissionScroll: { maxHeight: 120 },
    startingSubmissionText: { ...Typography.default(), color: theme.colors.text, fontSize: 14 },
    startingSubmissionProgress: { ...Typography.default(), color: theme.colors.textSecondary, fontSize: 13 },
    startingSubmissionActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    desktopWorkspace: {
        backgroundColor: theme.colors.groupped.background,
        flex: 1,
        flexDirection: 'row',
    },
    desktopWorkspaceMain: {
        ...(Platform.OS === 'web' ? { borderRadius: 20, overflow: 'hidden' as const } : {}),
        flex: 1,
        minWidth: DESKTOP_MAIN_MIN_WIDTH,
    },
    desktopWorkspacePanel: {
        flex: 1,
        flexShrink: 0,
    },
    desktopWorkspacePanelClip: {
        minWidth: 0,
        alignSelf: 'stretch',
        overflow: Platform.OS === 'web' ? 'visible' : 'hidden',
    },
    desktopWorkspacePanelWeb: {
        paddingLeft: 10,
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
    },
    desktopHeaderActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
    },
    container: {
        flex: 1,
        backgroundColor: theme.colors.groupped.background,
    },
    headerButton: {
        width: 36,
        height: 36,
        alignItems: 'center',
        justifyContent: 'center',
    },
    body: {
        flex: 1,
    },
    dreamskinScrollContent: {
        flexGrow: 1,
    },
    nativeScrollContent: { flexGrow: 1 },
    greetWrap: {
        flex: 1,
        justifyContent: 'flex-start',
        paddingHorizontal: 26,
        paddingTop: 28,
    },
    dreamskinGreetWrap: {
        justifyContent: 'center',
        paddingTop: 0,
        minHeight: 96,
    },
    desktopGreetWrap: {
        alignItems: 'center',
        justifyContent: 'center',
        paddingTop: 0,
    },
    greetingContent: {
        width: '100%',
        maxWidth: layout.maxWidth,
        alignSelf: 'center',
    },
    desktopGreetingContent: {
        alignItems: 'center',
        gap: 24,
    },
    greeting: {
        ...Typography.display('semiBold'),
        fontSize: 26,
        lineHeight: 34,
        color: theme.colors.text,
        maxWidth: 360,
    },
    greetingDesktop: {
        maxWidth: 520,
    },
    desktopGreetingCentered: {
        maxWidth: 760,
        textAlign: 'center',
    },
    composer: {
        paddingHorizontal: 14,
        paddingTop: 8,
    },
    sessionHydrationError: {
        width: '100%',
        maxWidth: layout.maxWidth,
        alignSelf: 'center',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        marginBottom: 10,
        paddingVertical: 9,
        paddingHorizontal: 12,
        borderRadius: 12,
        backgroundColor: theme.colors.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.status.error,
    },
    sessionHydrationErrorText: {
        ...Typography.default(),
        flex: 1,
        fontSize: 13,
        lineHeight: 18,
        color: theme.colors.textDestructive,
    },
    sessionHydrationRetry: {
        minHeight: 32,
        justifyContent: 'center',
        paddingHorizontal: 12,
        borderRadius: 999,
        backgroundColor: theme.colors.surfacePressed,
    },
    sessionHydrationRetryPressed: {
        opacity: 0.72,
    },
    sessionHydrationRetryText: {
        ...Typography.default('semiBold'),
        fontSize: 12,
        color: theme.colors.text,
    },
    presetRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
        paddingHorizontal: 4,
        paddingBottom: 10,
    },
    presetChip: {
        maxWidth: 240,
        paddingVertical: 7,
        paddingHorizontal: 13,
        borderRadius: 999,
        backgroundColor: theme.colors.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
    },
    presetChipText: {
        ...Typography.default('semiBold'),
        fontSize: 13,
        color: theme.colors.text,
    },
    byline: {
        ...Typography.default(),
        textAlign: 'center',
        fontSize: 11,
        color: theme.colors.textSecondary,
        marginTop: 9,
    },
}));
