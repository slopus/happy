import { ComposerAgentAction, getComposerAgentActionStyle } from './ComposerAgentAction';
import { ThinkingModeControl } from './thinking/ThinkingMode';
import { useWebPopoverDismiss } from '@/hooks/useWebPopoverDismiss';
import { ComposerActionIcon } from './ComposerActionIcon';
import { Ionicons } from '@expo/vector-icons';
import * as React from 'react';
import { View, Platform, useWindowDimensions, Text, ActivityIndicator, Pressable } from 'react-native';
import { ComposerTooltip } from './DesktopShortcutTooltip';
import { AgentInputAttachmentStrip } from './AgentInputAttachmentStrip';
import type { AttachmentPreview } from '@/sync/attachmentTypes';
import type { AttachmentGalleryPresentation } from '@/utils/attachmentGalleryLayout';
import { generateThumbhash } from '@/utils/thumbhash';
import { getImagesFromClipboard } from '@/utils/pasteImages.web';
import { useDesktopReadingWidth } from './DesktopReadingWidth';
import { MultiTextInput, KeyPressEvent, MULTI_TEXT_INPUT_FONT_SIZE, MULTI_TEXT_INPUT_LINE_HEIGHT } from './MultiTextInput';
import { Typography } from '@/constants/Typography';
import { hapticsLight, hapticsError } from './haptics';
import { Shaker, ShakeInstance } from './Shaker';
import { StatusDot } from './StatusDot';
import { useActiveWord } from './autocomplete/useActiveWord';
import { useActiveSuggestions } from './autocomplete/useActiveSuggestions';
import { AgentInputAutocomplete } from './AgentInputAutocomplete';
import { parseComposerDraft, serializeComposerDraft, type ComposerReference } from '@/sync/composerReferences';
import type { ContextItem } from './autocomplete/contextItems';
import { ComposerReferenceChips } from './ComposerReferenceChips';
import { ComposerContextHost } from './ComposerContextHost';
import { ComposerContextPicker, type ComposerContextPickerHandle } from './ComposerContextPicker';
import { findActiveWord } from './autocomplete/findActiveWord';
import { TextInputState, MultiTextInputHandle } from './MultiTextInput';
import { applySuggestion } from './autocomplete/applySuggestion';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { useSetting } from '@/sync/storage';
import { Theme } from '@/theme';
import { t } from '@/text';
import { Modal } from '@/modal';
import { MAX_PDF_FILE_SIZE } from '@/sync/attachmentLimits';
import type { ComposerAutocompleteSuggestion } from './autocomplete/types';
import { supportsDesktopComposerModeSelector } from '@/utils/desktopNavigationLayout';
import {
    SessionComposerModeSelector,
    type SessionComposerModeSelectorConfig,
} from './SessionComposerModeSelector';
import {
    SessionComposerPermissionSelector,
    type SessionComposerPermissionSelectorConfig,
} from './SessionComposerPermissionSelector';
import {
    type SessionComposerDirectorySelectorConfig,
} from './SessionComposerDirectorySelector';
import { resolveComposerPrimaryAction } from './composerPrimaryAction';
import { useComposerAbortConfirmation } from '@/hooks/useComposerAbortConfirmation';
import { DiscussionModeButton, type DiscussionModeButtonProps } from './DiscussionModeButton';
import { ComposerVoiceButton } from './ComposerVoiceButton';
import { useComposerVoiceDictation } from '@/voice/useComposerVoiceDictation';
import { useComposerSurface } from '@/hooks/useComposerSurface';
import { useFileWorkspace } from './fileWorkspace/context';
import type { AssociationMenuSectionProps } from './associations/types';

interface MessageComposerProps {
    // Drives layout differences between the home compose box and the in-session
    // input. `home` hides the session-only toolbar affordances (agent/abort/git)
    // and the status/context rows; `session` renders the full set.
    mode: 'home' | 'session';
    // `initialValue` seeds the uncontrolled textarea once; keystrokes never
    // round-trip back into it via React, which is what keeps fast typing/
    // deletion crisp. The parent reads the live text via the imperative ref.
    initialValue: string;
    placeholder: string;
    // Fires on every keystroke so the parent can sync derived state (drafts,
    // hasText) — typically wrapped in startTransition / debounce by the caller.
    onChangeText?: (text: string) => void;
    /** Unaccepted auxiliary text. Never contributes to hasPayload or the draft. */
    predictionText?: string | null;
    onDismissPrediction?: () => void;
    onPredictionInputActivity?: () => void;
    sessionId?: string;
    /** Navigation only: opening role settings never changes or sends the draft. */
    onManageDelegationRoles?: () => void;
    /** Explicit association management belongs to the existing + menu only. */
    associationMenuSection?: React.ReactElement<AssociationMenuSectionProps> | null;
    onSend: () => void;
    /** Keyboard-only queue shortcut; the primary button also stages submissions. */
    onQueue?: () => void;
    sendIcon?: React.ReactNode;
    sendLabel?: string;
    sendHint?: string;
    /** Web-only staged Agent target; ordinary send keeps the current conversation. */
    newSessionAgent?: string | null;
    /** Explicit alternative to ordinary send: continue in a separate new session. */
    onNewSession?: () => void;
    onAbort?: () => void | Promise<void>;
    showAbortButton?: boolean;
    connectionStatus?: {
        text: string;
        color: string;
        dotColor: string;
        isPulsing?: boolean;
        cliStatus?: {
            claude: boolean | null;
            codex: boolean | null;
            gemini?: boolean | null;
            opencode?: boolean | null;
        };
    };
    autocompletePrefixes?: string[];
    autocompleteSuggestions?: (query: string) => Promise<ComposerAutocompleteSuggestion[]>;
    usageData?: {
        inputTokens: number;
        outputTokens: number;
        cacheCreation: number;
        cacheRead: number;
        contextSize: number;
    };
    alwaysShowContextSize?: boolean;
    agentType?: 'claude' | 'codex' | 'gemini' | 'opencode' | 'antigravity' | 'openclaw';
    onAgentClick?: () => void;
    machineName?: string | null;
    onMachineClick?: () => void;
    currentPath?: string | null;
    onPathClick?: () => void;
    blockSend?: boolean;
    isSendDisabled?: boolean;
    isSending?: boolean;
    sendingAction?: 'in-chat' | 'new-session' | null;
    minHeight?: number;
    zenMode?: boolean;
    /** Optional controls rendered at the leading edge of the composer's footer. */
    leadingControls?: React.ReactNode;
    trailingControls?: React.ReactNode;
    belowComposer?: React.ReactNode;
    /** Discussion toggle for home and session; available when auxiliary controls are hidden. */
    discussionMode?: DiscussionModeButtonProps;
    /** Pending contextual content, such as selected-passage annotations. */
    hasContext?: boolean;
    contextContent?: React.ReactNode;
    /** Running-session model/effort controls. Picks affect future messages only. */
    modeSelector?: SessionComposerModeSelectorConfig;
    /** Friendly per-turn permission controls. Picks affect future messages only. */
    permissionSelector?: SessionComposerPermissionSelectorConfig;
    /** Working directory for the next and subsequent messages. */
    directorySelector?: SessionComposerDirectorySelectorConfig;
    /** Image attachments waiting to be sent (expImageUpload feature). */
    selectedImages?: AttachmentPreview[];
    selectedImagesPresentation?: AttachmentGalleryPresentation;
    onPickImages?: () => void;
    onRemoveImage?: (id: string) => void;
    onAddImages?: (images: AttachmentPreview[]) => void;
    onPrepareAddImages?: () => (images: AttachmentPreview[]) => void;
    imageAttachmentsOnly?: boolean;
}

const MAX_CONTEXT_SIZE = 190000;

// Stable fallbacks so home mode can omit session autocomplete providers.
// The shared context picker handles @ independently of those providers.
// Keep fallback props stable across MessageComposer renders.
const EMPTY_AUTOCOMPLETE_PREFIXES: string[] = ['@'];
const EMPTY_AUTOCOMPLETE_SUGGESTIONS = async () => [];

const stylesheet = StyleSheet.create((theme, runtime) => ({
    container: {
        alignItems: 'center',
        paddingBottom: 8,
        paddingTop: 8,
    },
    innerContainer: {
        width: '100%',
        position: 'relative',
    },
    unifiedPanel: {
        // In light mode input.background equals the screen background, so a faint
        // hairline divider makes the box nearly invisible — use a stronger grey
        // border there. Dark mode already reads as a box via fill contrast.
        backgroundColor: theme.colors.input.background,
        borderRadius: Platform.select({ default: 16, android: 20 }),
        borderWidth: 1,
        borderColor: theme.dark ? theme.colors.divider : '#C9C9CE',
        overflow: Platform.OS === 'web' ? 'visible' : 'hidden',
        paddingVertical: 2,
        paddingBottom: 8,
        paddingHorizontal: 8,
    },
    inputContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        borderWidth: 0,
        paddingLeft: 8,
        paddingRight: 8,
        paddingVertical: 4,
        minHeight: 40,
    },
    inputEditor: { flex: 1 },
    predictionEditor: {
        position: 'absolute', top: 4, bottom: 4, left: 8, right: 8,
    },
    predictionGhost: {
        flex: 1,
        paddingVertical: Platform.OS === 'web' ? 10 : 8,
        color: theme.colors.input.placeholder,
        opacity: 0.65,
        fontSize: MULTI_TEXT_INPUT_FONT_SIZE,
        lineHeight: MULTI_TEXT_INPUT_LINE_HEIGHT,
        ...Typography.default(),
    },

    // Overlay styles
    autocompleteOverlay: {
        position: 'absolute',
        bottom: '100%',
        left: 0,
        right: 0,
        marginBottom: 8,
        zIndex: 1000,
    },

    composerPanelContainer: { position: 'relative', overflow: 'visible' },
    contextOverlay: { position: 'absolute', bottom: '100%', left: 0, right: 0, zIndex: 1000 },

    // Button styles
    actionButtonsContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 0,
    },
    actionButtonsLeft: {
        flexDirection: 'row',
        gap: 2,
        alignItems: 'center',
        flex: 1,
        minWidth: 0,
        overflow: Platform.OS === 'web' ? 'visible' : 'hidden',
    },
    actionButtonsRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    nativeActionsLeft: { flex: 0, flexBasis: 'auto', flexShrink: 0, overflow: 'visible' },
    nativeActionsRight: { flex: 1, minWidth: 0, flexShrink: 1, justifyContent: 'flex-end' },
    // Yoga gives positive `flex` an implicit zero basis, even with flexBasis:auto.
    // Keep the icons at their intrinsic width and give remaining space to the model.
    discussionActionsLeft: { flex: 0, flexBasis: 'auto', flexShrink: 0 },
    discussionActionsRight: { flex: 1, minWidth: 0, flexShrink: 1, justifyContent: 'flex-end', marginLeft: 4 },
    machineLabel: {
        flexDirection: 'row',
        alignItems: 'center',
        height: 32,
        maxWidth: '100%',
        minWidth: 0,
        paddingHorizontal: 10,
        gap: 6,
    },
    machineLabelText: {
        flexShrink: 1,
        color: theme.colors.textSecondary,
        fontSize: 13,
        ...Typography.default('semiBold'),
    },
    actionButtonsRight: {
        flexDirection: 'row',
        alignItems: 'center',
        flexShrink: 0,
    },
    sendButton: {
        width: Platform.select({ web: 32, default: 40 }),
        height: Platform.select({ web: 32, default: 40 }),
        borderRadius: Platform.select({ web: 16, default: 20 }),
        justifyContent: 'center',
        alignItems: 'center',
        flexShrink: 0,
        marginLeft: 8,
    },
    sendButtonHovered: {
        shadowColor: theme.colors.shadow.color,
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: theme.colors.shadow.opacity,
        shadowRadius: 5,
        elevation: 2,
    },
    sendButtonActive: {
        backgroundColor: theme.colors.button.composer.background,
    },
    sendButtonInactive: {
        backgroundColor: theme.colors.button.composer.disabled,
    },
    abortConfirmationLabel: {
        color: theme.colors.button.composer.tint,
        fontSize: 12,
        lineHeight: 16,
        ...Typography.default('semiBold'),
    },
    imagePickerButton: {
        width: Platform.select({ web: 32, default: 36 }),
        height: Platform.select({ web: 32, default: 36 }),
        borderRadius: Platform.select({ web: 16, default: 18 }),
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        zIndex: 2,
    },
    imagePickerButtonActive: {
        backgroundColor: theme.colors.surfaceHigh,
    },

}));

const getContextWarning = (contextSize: number, alwaysShow: boolean = false, theme: Theme) => {
    const percentageUsed = (contextSize / MAX_CONTEXT_SIZE) * 100;
    const percentageRemaining = Math.max(0, Math.min(100, 100 - percentageUsed));

    if (percentageRemaining <= 5) {
        return { text: t('agentInput.context.remaining', { percent: Math.round(percentageRemaining) }), color: theme.colors.warningCritical };
    } else if (percentageRemaining <= 10) {
        return { text: t('agentInput.context.remaining', { percent: Math.round(percentageRemaining) }), color: theme.colors.warning };
    } else if (alwaysShow) {
        // Show context remaining in neutral color when not near limit
        return { text: t('agentInput.context.remaining', { percent: Math.round(percentageRemaining) }), color: theme.colors.warning };
    }
    return null; // No display needed
};

// Stable sub-trees extracted from MessageComposer so they don't reconcile when
// the input's keystroke-derived state (hasText / inputState) flips. Their
// props are derived from session metadata, not from the textarea content,
// so memo skips re-render on typing entirely.

type StatusRowProps = {
    connectionStatus?: MessageComposerProps['connectionStatus'];
    contextWarning: { text: string; color: string } | null;
};

const AgentInputStatusRow = React.memo(function AgentInputStatusRow(p: StatusRowProps) {
    const { theme } = useUnistyles();
    if (!p.connectionStatus && !p.contextWarning) {
        return null;
    }
    return (
        <View style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: 16,
            paddingBottom: 4,
            minHeight: 20,
        }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, gap: 11 }}>
                {p.connectionStatus && (
                    <>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                            <StatusDot
                                color={p.connectionStatus.dotColor}
                                isPulsing={p.connectionStatus.isPulsing}
                                size={6}
                            />
                            <Text style={{
                                fontSize: 11,
                                color: p.connectionStatus.color,
                                ...Typography.default()
                            }}>
                                {p.connectionStatus.text}
                            </Text>
                        </View>
                        {p.connectionStatus.cliStatus && (
                            <>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                                    <Text style={{
                                        fontSize: 11,
                                        color: p.connectionStatus.cliStatus.claude ? theme.colors.success : theme.colors.textDestructive,
                                        ...Typography.default()
                                    }}>
                                        {p.connectionStatus.cliStatus.claude ? '✓' : '✗'}
                                    </Text>
                                    <Text style={{
                                        fontSize: 11,
                                        color: p.connectionStatus.cliStatus.claude ? theme.colors.success : theme.colors.textDestructive,
                                        ...Typography.default()
                                    }}>
                                        claude
                                    </Text>
                                </View>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                                    <Text style={{
                                        fontSize: 11,
                                        color: p.connectionStatus.cliStatus.codex ? theme.colors.success : theme.colors.textDestructive,
                                        ...Typography.default()
                                    }}>
                                        {p.connectionStatus.cliStatus.codex ? '✓' : '✗'}
                                    </Text>
                                    <Text style={{
                                        fontSize: 11,
                                        color: p.connectionStatus.cliStatus.codex ? theme.colors.success : theme.colors.textDestructive,
                                        ...Typography.default()
                                    }}>
                                        codex
                                    </Text>
                                </View>
                                {p.connectionStatus.cliStatus.gemini !== undefined && (
                                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                                        <Text style={{
                                            fontSize: 11,
                                            color: p.connectionStatus.cliStatus.gemini ? theme.colors.success : theme.colors.textDestructive,
                                            ...Typography.default()
                                        }}>
                                            {p.connectionStatus.cliStatus.gemini ? '✓' : '✗'}
                                        </Text>
                                        <Text style={{
                                            fontSize: 11,
                                            color: p.connectionStatus.cliStatus.gemini ? theme.colors.success : theme.colors.textDestructive,
                                            ...Typography.default()
                                        }}>
                                            gemini
                                        </Text>
                                    </View>
                                )}
                                {p.connectionStatus.cliStatus.opencode !== undefined && (
                                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                                        <Text style={{
                                            fontSize: 11,
                                            color: p.connectionStatus.cliStatus.opencode ? theme.colors.success : theme.colors.textDestructive,
                                            ...Typography.default()
                                        }}>
                                            {p.connectionStatus.cliStatus.opencode ? '✓' : '✗'}
                                        </Text>
                                        <Text style={{
                                            fontSize: 11,
                                            color: p.connectionStatus.cliStatus.opencode ? theme.colors.success : theme.colors.textDestructive,
                                            ...Typography.default()
                                        }}>
                                            opencode
                                        </Text>
                                    </View>
                                )}
                            </>
                        )}
                    </>
                )}
                {p.contextWarning && (
                    <Text style={{
                        fontSize: 11,
                        color: p.contextWarning.color,
                        marginLeft: p.connectionStatus ? 8 : 0,
                        ...Typography.default()
                    }}>
                        {p.connectionStatus ? '• ' : ''}{p.contextWarning.text}
                    </Text>
                )}
            </View>
        </View>
    );
});

type ContextChipsProps = {
    machineName?: string | null;
    onMachineClick?: () => void;
    currentPath?: string | null;
    onPathClick?: () => void;
};

const AgentInputContextChips = React.memo(function AgentInputContextChips(p: ContextChipsProps) {
    const { theme } = useUnistyles();
    if (!(p.machineName !== undefined && p.onMachineClick) && !(p.currentPath && p.onPathClick)) {
        return null;
    }
    return (
        <View style={{
            backgroundColor: theme.colors.surfacePressed,
            borderRadius: 12,
            padding: 8,
            marginBottom: 8,
            gap: 4,
        }}>
            {p.machineName !== undefined && p.onMachineClick && (
                <Pressable
                    onPress={() => {
                        hapticsLight();
                        p.onMachineClick?.();
                    }}
                    hitSlop={{ top: 5, bottom: 10, left: 0, right: 0 }}
                    style={(s) => ({
                        flexDirection: 'row',
                        alignItems: 'center',
                        borderRadius: Platform.select({ default: 16, android: 20 }),
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        height: 32,
                        opacity: s.pressed ? 0.7 : 1,
                        gap: 6,
                    })}
                >
                    <Ionicons name="desktop-outline" size={14} color={theme.colors.textSecondary} />
                    <Text style={{
                        fontSize: 13,
                        color: theme.colors.text,
                        fontWeight: '600',
                        ...Typography.default('semiBold'),
                    }}>
                        {p.machineName === null ? t('agentInput.noMachinesAvailable') : p.machineName}
                    </Text>
                </Pressable>
            )}
            {p.currentPath && p.onPathClick && (
                <Pressable
                    onPress={() => {
                        hapticsLight();
                        p.onPathClick?.();
                    }}
                    hitSlop={{ top: 5, bottom: 10, left: 0, right: 0 }}
                    style={(s) => ({
                        flexDirection: 'row',
                        alignItems: 'center',
                        borderRadius: Platform.select({ default: 16, android: 20 }),
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        height: 32,
                        opacity: s.pressed ? 0.7 : 1,
                        gap: 6,
                    })}
                >
                    <Ionicons name="folder-outline" size={14} color={theme.colors.textSecondary} />
                    <Text style={{
                        fontSize: 13,
                        color: theme.colors.text,
                        fontWeight: '600',
                        ...Typography.default('semiBold'),
                    }}>
                        {p.currentPath}
                    </Text>
                </Pressable>
            )}
        </View>
    );
});

export const MessageComposer = React.memo(React.forwardRef<MultiTextInputHandle, MessageComposerProps>((props, ref) => {
    const readingWidth = useDesktopReadingWidth();
    const styles = stylesheet;
    const { theme } = useUnistyles();
    const { width: screenWidth } = useWindowDimensions();
    const [hoveredAction, setHoveredAction] = React.useState<'attach' | 'send' | 'new-session' | null>(null);
    const [focusedAction, setFocusedAction] = React.useState<'send' | 'new-session' | null>(null);
    const [directoryInvalid, setDirectoryInvalid] = React.useState(false);
    const isSendBlocked = (props.blockSend ?? false)
        || directoryInvalid
        || Boolean(props.directorySelector?.switching);
    const isSession = props.mode === 'session';
    const composerSurface = useComposerSurface(theme.colors.input.background, theme.colors.divider, isSession, theme.dark);
    const autocompletePrefixes = React.useMemo(() => props.autocompletePrefixes
        ? Array.from(new Set(['@', ...props.autocompletePrefixes])) : EMPTY_AUTOCOMPLETE_PREFIXES, [props.autocompletePrefixes]);
    const autocompleteSuggestions = props.autocompleteSuggestions ?? EMPTY_AUTOCOMPLETE_SUGGESTIONS;

    // `hasText` drives only the send-button appearance/enabled state. It's
    // updated via startTransition from the keystroke handler so a busy reducer
    // never blocks the next character from landing in the textarea.
    const initialDraft = React.useRef(parseComposerDraft(props.initialValue)).current;
    const [references, setReferences] = React.useState<ComposerReference[]>(initialDraft.references);
    const referencesRef = React.useRef(references);
    referencesRef.current = references;
    const [hasText, setHasText] = React.useState(() => props.initialValue.trim().length > 0);
    const hasImages = (props.selectedImages?.length ?? 0) > 0;
    const hasPayload = hasText || hasImages || !!props.hasContext;
    const primaryAction = resolveComposerPrimaryAction({
        mode: props.mode,
        showAbortButton: props.showAbortButton ?? false,
        hasAbortHandler: Boolean(props.onAbort),
        hasPayload,
    });
    const isAbortAction = primaryAction === 'abort';
    const sendingNewSession = Boolean(props.isSending && props.sendingAction === 'new-session');
    const sendingMessage = Boolean(props.isSending && !sendingNewSession);
    const canPressSendButton = !props.isSending
        && !props.isSendDisabled
        && !isSendBlocked
        && hasPayload;

    // Calculate context warning
    const contextWarning = props.usageData?.contextSize
        ? getContextWarning(props.usageData.contextSize, props.alwaysShowContextSize ?? false, theme)
        : null;

    const agentInputEnterToSend = useSetting('agentInputEnterToSend');


    // Abort button state
    const [isAborting, setIsAborting] = React.useState(false);
    const shakerRef = React.useRef<ShakeInstance>(null);
    const sendBlockShakerRef = React.useRef<ShakeInstance>(null);
    const inputRef = React.useRef<MultiTextInputHandle>(null);
    const composerContentRef = React.useRef<View>(null);
    const composerPanelRef = React.useRef<View>(null);
    const autocompleteOverlayRef = React.useRef<View>(null);

    // The input refreshes its imperative handle whenever its callbacks change.
    // Forward each operation to the live handle rather than retaining the first
    // render's callbacks (or a handle whose input has since been replaced).
    React.useImperativeHandle(ref, () => ({
        getText: () => serializeComposerDraft(inputRef.current?.getText() ?? '', referencesRef.current),
        setTextAndSelection: (text, selection) => {
            const parsed = parseComposerDraft(text);
            referencesRef.current = parsed.references;
            setReferences(parsed.references);
            inputRef.current?.setTextAndSelection(parsed.text, {
                start: Math.min(selection.start, parsed.text.length), end: Math.min(selection.end, parsed.text.length),
            });
        },
        focus: () => inputRef.current?.focus(),
        blur: () => inputRef.current?.blur(),
    }), []);

    // Web paste/drag — intercept image pastes and file drops for the
    // attachment feature. Both handlers funnel through props.onAddImages.
    React.useEffect(() => {
        if (Platform.OS !== 'web' || !props.onAddImages) return;
        const composerElement = composerContentRef.current as unknown as HTMLElement | null;
        if (!composerElement) return;

        const handlePaste = async (e: ClipboardEvent) => {
            // A retained home/new-session composer can share the same draft.
            // Only the composer containing the paste target should add images.
            if (e.defaultPrevented) return;
            const files = getImagesFromClipboard(e);
            if (!files.length) return;
            e.preventDefault();
            const { fileToAttachmentPreview } = await import('@/utils/pasteImages.web');
            const previews = (await Promise.all(
                files.map((f) => fileToAttachmentPreview(f, generateThumbhash))
            )).filter(Boolean) as Omit<AttachmentPreview, 'id'>[];
            if (previews.length) {
                props.onAddImages!(previews.map((p) => ({
                    ...p,
                    id: `paste_${Date.now()}_${Math.random().toString(36).slice(2)}`,
                })));
            }
        };

        // Only a visible composer may own a document-wide drag. A retained
        // home composer otherwise receives the same drop as the session composer.
        const isVisible = () => composerElement.isConnected && composerElement.getClientRects().length > 0 && !composerElement.closest('[inert], [aria-hidden="true"]');
        let disposed = false;
        const isFileDrag = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
        let overlay: HTMLDivElement | null = null;
        const hideOverlay = () => { overlay?.remove(); overlay = null; };
        const showOverlay = () => {
            if (overlay) return;
            overlay = document.createElement('div');
            overlay.setAttribute('role', 'status');
            overlay.setAttribute('data-testid', 'file-drop-overlay');
            Object.assign(overlay.style, {
                position: 'fixed', inset: '0', zIndex: '2147483647', pointerEvents: 'none',
                display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                backgroundColor: theme.colors.surface, opacity: '0.96', color: theme.colors.text,
                textAlign: 'center', gap: '12px',
            });
            const icon = document.createElement('div');
            icon.textContent = '↧';
            Object.assign(icon.style, { fontSize: '64px', lineHeight: '1', color: theme.colors.textSecondary });
            const title = document.createElement('strong');
            title.textContent = t('imageUpload.dropTitle');
            Object.assign(title.style, { fontSize: '30px' });
            const hint = document.createElement('span');
            hint.textContent = t('imageUpload.dropHint');
            Object.assign(hint.style, { fontSize: '18px', color: theme.colors.textSecondary });
            overlay.append(icon, title, hint);
            document.body.appendChild(overlay);
        };
        const handleDragOver = (e: DragEvent) => {
            if (e.defaultPrevented || !isVisible() || !isFileDrag(e)) return;
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
            showOverlay();
        };
        const handleDragLeave = (e: DragEvent) => {
            if (!e.relatedTarget && (e.clientX <= 0 || e.clientY <= 0 || e.clientX >= window.innerWidth || e.clientY >= window.innerHeight)) hideOverlay();
        };
        const handleDrop = async (e: DragEvent) => {
            hideOverlay();
            if (e.defaultPrevented || !isVisible() || !isFileDrag(e)) return;
            e.preventDefault();
            const files = Array.from(e.dataTransfer?.files ?? []);
            const add = props.onPrepareAddImages?.() ?? props.onAddImages!;
            const previews: AttachmentPreview[] = [];
            for (const file of files) {
                const image = file.type.startsWith('image/');
                const media = file.type.startsWith('audio/') || file.type.startsWith('video/');
                if (!image && props.imageAttachmentsOnly) {
                    Modal.alert(t('imageUpload.notSupportedTitle'), t('imageUpload.notSupportedMessage'), [{ text: t('common.ok') }]);
                    continue;
                }
                const limit = image || media ? 50 * 1024 * 1024 : MAX_PDF_FILE_SIZE;
                if (file.size > limit) {
                    Modal.alert(t('imageUpload.fileTooLargeTitle'), t('imageUpload.fileTooLargeMessage', { name: file.name, maxMb: limit / 1024 / 1024 }), [{ text: t('common.ok') }]);
                    continue;
                }
                const id = `drop_${Date.now()}_${Math.random().toString(36).slice(2)}`;
                if (image) {
                    try {
                        const { normalizeImageForUpload } = await import('@/utils/normalizeImageForUpload');
                        const normalized = await normalizeImageForUpload(URL.createObjectURL(file), 0, 0);
                        if (normalized.size > limit) {
                            Modal.alert(t('imageUpload.fileTooLargeTitle'), t('imageUpload.fileTooLargeMessage', { name: file.name, maxMb: limit / 1024 / 1024 }), [{ text: t('common.ok') }]);
                            continue;
                        }
                        const dimensions = await new Promise<{ width: number; height: number }>((resolve, reject) => {
                            const img = new Image();
                            img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
                            img.onerror = reject;
                            img.src = normalized.uri;
                        });
                        const thumbhash = dimensions.width && dimensions.height ? await generateThumbhash(normalized.uri, dimensions.width, dimensions.height) : undefined;
                        previews.push({ ...normalized, ...dimensions, name: file.name, thumbhash, id });
                    } catch {
                        Modal.alert(t('imageUpload.normalizeFailedTitle'), t('imageUpload.normalizeFailedMessage', { count: 1 }), [{ text: t('common.ok') }]);
                    }
                } else {
                    previews.push({ id, uri: URL.createObjectURL(file), width: 0, height: 0, size: file.size, name: file.name, mimeType: file.type || 'application/octet-stream', kind: media ? (file.type.startsWith('audio/') ? 'audio' : 'video') : 'file' });
                }
            }
            if (!disposed && previews.length) add(previews);
        };
        composerElement.addEventListener('paste', handlePaste);
        document.addEventListener('dragover', handleDragOver);
        document.addEventListener('dragleave', handleDragLeave);
        document.addEventListener('dragend', hideOverlay);
        document.addEventListener('drop', handleDrop);
        return () => {
            disposed = true;
            hideOverlay();
            composerElement.removeEventListener('paste', handlePaste);
            document.removeEventListener('dragover', handleDragOver);
            document.removeEventListener('dragleave', handleDragLeave);
            document.removeEventListener('dragend', hideOverlay);
            document.removeEventListener('drop', handleDrop);
        };
    }, [props.onAddImages, props.onPrepareAddImages, props.imageAttachmentsOnly, theme]);

    // Autocomplete state — text + selection. Updated via startTransition so
    // typing renders the character immediately and the autocomplete pipeline
    // catches up on the next idle frame instead of blocking input.
    const [inputState, setInputState] = React.useState<TextInputState>(() => ({
        text: initialDraft.text,
        selection: { start: initialDraft.text.length, end: initialDraft.text.length }
    }));

    const onChangeTextProp = props.onChangeText;
    const handleTextChange = React.useCallback((text: string) => {
        React.startTransition(() => {
            setHasText(text.trim().length > 0 || referencesRef.current.length > 0);
        });
        onChangeTextProp?.(serializeComposerDraft(text, referencesRef.current));
    }, [onChangeTextProp]);

    const handleInputStateChange = React.useCallback((newState: TextInputState) => {
        React.startTransition(() => {
            setInputState(newState);
        });
    }, []);

    const voiceDictation = useComposerVoiceDictation({
        inputRef,
        composerContentRef,
        selection: inputState.selection,
        disabled: Boolean(props.isSending),
        onBeforeStart: props.onDismissPrediction,
    });

    const [contextFromButton, setContextFromButton] = React.useState(false);
    const [dismissedContext, setDismissedContext] = React.useState<string | null>(null);
    const contextPickerRef = React.useRef<ComposerContextPickerHandle>(null);
    const contextTriggerRef = React.useRef<View>(null);
    const fileWorkspace = useFileWorkspace();
    const canAssociateMotionProject = Platform.OS === 'web' && isSession && !!props.sessionId
        && fileWorkspace?.sessionId === props.sessionId && !fileWorkspace.readOnly
        && !!fileWorkspace.root && !!fileWorkspace.requestMotionAssociation;
    const mentionWord = findActiveWord(inputState.text, inputState.selection, ['@']);
    const contextIdentity = `${inputState.text}\u0000${inputState.selection.start}:${inputState.selection.end}`;
    const contextOpen = contextFromButton || (!!mentionWord && dismissedContext !== contextIdentity);
    const closeContext = React.useCallback((restoreFocus = true) => {
        setContextFromButton(false);
        setDismissedContext(contextIdentity);
        if (restoreFocus) inputRef.current?.focus();
    }, [contextIdentity]);
    const selectContext = React.useCallback((item: ContextItem) => {
        if (item.action === 'associate-motion-project') {
            if (!contextFromButton || !canAssociateMotionProject) return;
            setContextFromButton(false);
            setDismissedContext(contextIdentity);
            fileWorkspace?.requestMotionAssociation?.();
            return;
        }
        if (item.action === 'manage-roles') {
            setContextFromButton(false);
            setDismissedContext(contextIdentity);
            props.onManageDelegationRoles?.();
            return;
        }
        const text = item.reference ? '' : item.text;
        if (item.reference && !referencesRef.current.some(r => r.kind === item.reference!.kind && r.id === item.reference!.id)) {
            if (referencesRef.current.length >= 8) { Modal.alert(t('composerContext.referenceLimit')); return; }
            referencesRef.current = [...referencesRef.current, item.reference];
            setReferences(referencesRef.current);
        }
        const input = inputRef.current;
        if (!input) return;
        const liveText = input.getText();
        // Use the actual token range, preserving text on both sides of the caret.
        const word = findActiveWord(liveText, inputState.selection, ['@']);
        const start = word?.offset ?? inputState.selection.start;
        const end = word?.endOffset ?? inputState.selection.end;
        const inserted = text ? `${text} ` : '';
        const after = text && liveText[end] === ' ' ? liveText.slice(end + 1) : liveText.slice(end);
        const result = liveText.slice(0, start) + inserted + after;
        const cursor = start + inserted.length;
        setContextFromButton(false);
        setDismissedContext(`${result}\u0000${cursor}:${cursor}`);
        input.setTextAndSelection(result, { start: cursor, end: cursor });
        input.focus();
        hapticsLight();
    }, [inputState.selection, contextIdentity, props.onManageDelegationRoles, contextFromButton, canAssociateMotionProject, fileWorkspace?.requestMotionAssociation]);

    const removeReference = React.useCallback((reference: ComposerReference) => {
        referencesRef.current = referencesRef.current.filter(r => r.kind !== reference.kind || r.id !== reference.id);
        setReferences(referencesRef.current);
        const text = inputRef.current?.getText() ?? '';
        setHasText(!!text.trim() || referencesRef.current.length > 0);
        onChangeTextProp?.(serializeComposerDraft(text, referencesRef.current));
    }, [onChangeTextProp]);

    // Use the tracked selection from inputState
    const activeWord = useActiveWord(inputState.text, inputState.selection, autocompletePrefixes);
    const [dismissedAutocomplete, setDismissedAutocomplete] = React.useState<string | null>(null);
    const autocompleteDismissed = dismissedAutocomplete === contextIdentity;
    React.useEffect(() => {
        // A dismissal belongs to the current input state, not a text value the
        // user might return to later by deleting or moving the cursor.
        setDismissedAutocomplete(current => current === contextIdentity ? current : null);
        setDismissedContext(current => current === contextIdentity ? current : null);
    }, [contextIdentity]);
    // Using default options: clampSelection=true, autoSelectFirst=true, wrapAround=true
    const [suggestions, selected, moveUp, moveDown] = useActiveSuggestions(activeWord?.startsWith('@') || contextOpen || autocompleteDismissed ? null : activeWord, autocompleteSuggestions, { clampSelection: true, wrapAround: true });

    useWebPopoverDismiss({
        enabled: !contextOpen && suggestions.length > 0 && !autocompleteDismissed,
        onDismiss: () => setDismissedAutocomplete(contextIdentity),
        isInside: target => [autocompleteOverlayRef, composerPanelRef]
            .some(ref => !!(ref.current as unknown as HTMLElement | null)?.contains(target)),
    });

    const predictionText = !hasText && references.length === 0 && !hasImages && !props.hasContext && !isSendBlocked
        && !props.isSending && !props.showAbortButton ? props.predictionText : null;
    const acceptPrediction = React.useCallback(() => {
        if (!predictionText || inputRef.current?.getText() !== '') return;
        inputRef.current.setTextAndSelection(predictionText, { start: predictionText.length, end: predictionText.length });
        inputRef.current.focus();
    }, [predictionText]);

    // Handle suggestion selection
    const handleSuggestionSelect = React.useCallback((index: number) => {
        if (!suggestions[index] || !inputRef.current) return;

        const suggestion = suggestions[index];

        // Apply the suggestion
        const result = applySuggestion(
            inputState.text,
            inputState.selection,
            suggestion.insertText ?? suggestion.text,
            autocompletePrefixes,
            true // add space after
        );

        // Use imperative API to set text and selection
        inputRef.current.setTextAndSelection(result.text, {
            start: result.cursorPosition,
            end: result.cursorPosition
        });

        // Small haptic feedback
        hapticsLight();
    }, [suggestions, inputState, autocompletePrefixes]);

    // Handle abort button press
    const handleAbortPress = React.useCallback(async () => {
        if (!props.onAbort) return;

        hapticsError();
        setIsAborting(true);
        const startTime = Date.now();

        try {
            await props.onAbort?.();

            // Ensure minimum 300ms loading time
            const elapsed = Date.now() - startTime;
            if (elapsed < 300) {
                await new Promise(resolve => setTimeout(resolve, 300 - elapsed));
            }
        } catch (error) {
            // Shake on error
            shakerRef.current?.shake();
            console.error('Abort RPC call failed:', error);
        } finally {
            setIsAborting(false);
        }
    }, [props.onAbort]);

    const {
        confirm: confirmAbortShortcut,
        handleEscape: handleAbortEscape,
        isArmed: isAbortConfirmationArmed,
    } = useComposerAbortConfirmation({
        enabled: Platform.OS === 'web'
            && Boolean(props.showAbortButton)
            && Boolean(props.onAbort)
            && !isAborting,
        onConfirm: handleAbortPress,
    });

    const handleBlockedSendAttempt = React.useCallback(() => {
        if (!isSendBlocked || (!hasText && !props.hasContext) || props.isSending) return;
        hapticsError();
        sendBlockShakerRef.current?.shake();
    }, [hasText, props.hasContext, isSendBlocked, props.isSending]);

    const handleSendPress = React.useCallback(() => {
        if (isSendBlocked) {
            handleBlockedSendAttempt();
            return;
        }
        if (props.isSendDisabled || props.isSending) return;

        hapticsLight();
        // Live read avoids stalling behind the transitioned `hasText`.
        const liveHasText = (inputRef.current?.getText() ?? '').trim().length > 0 || referencesRef.current.length > 0;
        if (liveHasText || hasImages || props.hasContext) {
            props.onSend();
        }
    }, [handleBlockedSendAttempt, hasImages, props.hasContext, isSendBlocked, props.isSendDisabled, props.isSending, props.onSend]);

    const handleNewSessionPress = React.useCallback(() => {
        if (isSendBlocked || props.isSendDisabled || props.isSending || !props.onNewSession) return;
        hapticsLight();
        props.onNewSession();
    }, [isSendBlocked, props.isSendDisabled, props.isSending, props.onNewSession]);

    // Handle keyboard navigation
    const handleKeyPress = React.useCallback((event: KeyPressEvent): boolean => {
        if (contextOpen) {
            if (event.key === 'Escape') { closeContext(); return true; }
            if (contextPickerRef.current?.handleKey(event)) return true;
        }
        // Handle autocomplete navigation first
        if (suggestions.length > 0) {
            if (event.key === 'ArrowUp') {
                moveUp();
                return true;
            } else if (event.key === 'ArrowDown') {
                moveDown();
                return true;
            } else if ((event.key === 'Enter' || (event.key === 'Tab' && !event.shiftKey))) {
                // Both Enter and Tab select the current suggestion
                // If none selected (selected === -1), select the first one
                const indexToSelect = selected >= 0 ? selected : 0;
                handleSuggestionSelect(indexToSelect);
                return true;
            } else if (event.key === 'Escape') {
                // Dismiss this text/cursor state without rewriting the user's draft.
                setDismissedAutocomplete(contextIdentity);
                return true;
            }
        }

        if (predictionText && inputRef.current?.getText() === '') {
            if ((event.key === 'Tab' || event.key === 'ArrowRight') && !event.shiftKey) {
                acceptPrediction();
                return true;
            }
            if (event.key === 'Escape') {
                props.onDismissPrediction?.();
                return true;
            }
        }

        if (event.key === 'Escape' && (voiceDictation.status === 'listening' || voiceDictation.status === 'connecting')) {
            voiceDictation.stop();
            return true;
        }

        // On PC, Escape uses a recoverable two-step confirmation. Native keeps
        // the existing one-press hardware-keyboard behavior.
        if (event.key === 'Escape' && props.showAbortButton && props.onAbort && !isAborting) {
            if (Platform.OS === 'web') {
                return handleAbortEscape();
            }
            handleAbortPress();
            return true;
        }

        // A staged target still sends normally on Enter. Tab must not create a new session.
        if (props.newSessionAgent && event.key === 'Tab') return false;

        // Original key handling
        if (Platform.OS === 'web') {
            // On mobile web (touch devices), Enter should insert a newline since
            // there's no Shift key available. Users send via the send button instead.
            // Use pointer:coarse media query instead of ontouchstart/maxTouchPoints
            // to avoid false positives on Windows touch-screen laptops with keyboards.
            const isTouchDevice = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
            if (event.key === 'Tab' && !event.shiftKey && props.onQueue && !isTouchDevice
                && (inputRef.current?.getText().trim() || referencesRef.current.length || hasImages || props.hasContext)) {
                if (!isSendBlocked && !props.isSendDisabled && !props.isSending) props.onQueue();
                return true;
            }
            if (agentInputEnterToSend && event.key === 'Enter' && !event.shiftKey && !isTouchDevice) {
                // Read live text from the textarea — `hasText` is debounced via
                // startTransition and would lag behind a quick type-then-Enter.
                const liveText = inputRef.current?.getText() ?? '';
                if (liveText.trim() || referencesRef.current.length || hasImages || props.hasContext) {
                    if (isSendBlocked) {
                        handleBlockedSendAttempt();
                    } else if (!props.isSendDisabled && !props.isSending) {
                        props.onSend();
                    }
                    return true; // Key was handled
                }
            }
        }
        return false; // Key was not handled
    }, [contextOpen, closeContext, contextIdentity, suggestions, moveUp, moveDown, selected, handleSuggestionSelect, voiceDictation, props.showAbortButton, props.onAbort, isAborting, handleAbortEscape, handleAbortPress, agentInputEnterToSend, props.onSend, props.onQueue, props.isSending, hasImages, props.hasContext, isSendBlocked, handleBlockedSendAttempt, props.isSendDisabled, predictionText, acceptPrediction, props.onDismissPrediction, props.newSessionAgent]);




    return (
        <View pointerEvents={Platform.OS === 'web' ? 'box-none' : 'auto'} style={[
            styles.container,
            { paddingHorizontal: screenWidth > 700 ? 12 : 8 }
        ]}>
            <View pointerEvents={Platform.OS === 'web' ? 'box-none' : 'auto'} style={[
                styles.innerContainer,
                { maxWidth: readingWidth }
            ]} ref={composerContentRef} testID="message-composer-content">
                {/* Autocomplete suggestions overlay */}
                {!contextOpen && !autocompleteDismissed && suggestions.length > 0 && (
                    <View ref={autocompleteOverlayRef} testID="composer-autocomplete-overlay" style={[
                        styles.autocompleteOverlay,
                        { paddingHorizontal: screenWidth > 700 ? 0 : 8 }
                    ]}>
                        <AgentInputAutocomplete
                            suggestions={suggestions.map(s => {
                                const Component = s.component;
                                return <Component key={s.key} />;
                            })}
                            selectedIndex={selected}
                            onSelect={handleSuggestionSelect}
                            itemHeight={48}
                        />
                    </View>
                )}

                {isSession && (
                    <>
                        <AgentInputStatusRow
                            connectionStatus={props.connectionStatus}
                            contextWarning={contextWarning}
                        />

                    </>
                )}

                {/* Box 2: Action Area (Input + Send) */}
                <Shaker ref={sendBlockShakerRef}>
                <View style={styles.composerPanelContainer}>
                <View ref={composerPanelRef} style={[styles.unifiedPanel, composerSurface]} testID="composer-input-panel">
                    {props.contextContent}
                    {/* Attachment preview strip */}
                    {props.selectedImages && props.selectedImages.length > 0 && (
                        <AgentInputAttachmentStrip
                            images={props.selectedImages}
                            onRemove={props.onRemoveImage ?? (() => {})}
                            presentation={props.selectedImagesPresentation}
                        />
                    )}
                    {references.length > 0 && <ComposerReferenceChips references={references} onRemove={removeReference} />}
                    {/* Input field */}
                    <View style={[styles.inputContainer, !isSession && { minHeight: Platform.OS === 'web' ? 68 : 48 }, props.minHeight ? { minHeight: props.minHeight } : undefined]}>
                        <View style={predictionText ? styles.predictionEditor : styles.inputEditor}>
                            <MultiTextInput
                                testID={isSession ? 'session-message-input' : 'new-session-message-input'}
                                ref={inputRef}
                                defaultValue={initialDraft.text}
                                paddingTop={Platform.OS === 'web' ? 10 : 8}
                                paddingBottom={Platform.OS === 'web' ? 10 : 8}
                                onChangeText={handleTextChange}
                                placeholder={predictionText ? '' : props.placeholder}
                                onInputActivity={props.onPredictionInputActivity ?? props.onDismissPrediction}
                                onKeyPress={handleKeyPress}
                                onStateChange={handleInputStateChange}
                                maxHeight={Platform.OS === 'web' ? 480 : 120}
                            />
                        </View>
                        {predictionText && <Text testID="composer-prediction-text"
                            onPress={Platform.OS === 'web' ? () => inputRef.current?.focus() : acceptPrediction}
                            accessibilityRole={Platform.OS === 'web' ? undefined : 'button'}
                            accessibilityLabel={Platform.OS === 'web' ? predictionText : t('agentInput.prediction.accept')}
                            accessibilityHint={Platform.OS === 'web' ? undefined : predictionText}
                            style={styles.predictionGhost}>{predictionText}</Text>}
                    </View>

                    {/* Action buttons below input */}
                    <View style={styles.actionButtonsContainer}>
                        <View style={{ flexDirection: 'column', flex: 1, gap: 2 }}>
                            {/* Composer actions stay on one row. */}
                            <View testID="composer-actions-row" style={styles.actionButtonsRow}>
                                <View style={[styles.actionButtonsLeft, Platform.OS !== 'web' && styles.nativeActionsLeft, props.discussionMode && styles.discussionActionsLeft]}>

                                {/* The same content chooser as typing @. */}
                                {!props.zenMode && (props.onPickImages || !props.imageAttachmentsOnly) && (
                                    <Pressable
                                        ref={contextTriggerRef}
                                        accessibilityRole="button"
                                        accessibilityLabel={t('composerContext.title')}
                                        testID="composer-context-trigger"
                                        onPress={() => {
                                            props.onDismissPrediction?.();
                                            hapticsLight();
                                            if (contextOpen) closeContext();
                                            else { setDismissedContext(null); setContextFromButton(true); }
                                        }}
                                        hitSlop={{ top: 6, bottom: 6, left: 1, right: 1 }}
                                        onHoverIn={() => setHoveredAction('attach')}
                                        onHoverOut={() => setHoveredAction(null)}
                                        style={(p) => [
                                            styles.imagePickerButton,
                                            (props.selectedImages?.length ?? 0) > 0 && styles.imagePickerButtonActive,
                                            (p.pressed || hoveredAction === 'attach') && { backgroundColor: theme.colors.surfaceSelected },
                                        ]}
                                    >
                                        <Ionicons
                                            name="add"
                                            size={18}
                                            color={(props.selectedImages?.length ?? 0) > 0
                                                ? theme.colors.radio.active
                                                : theme.colors.button.secondary.tint}
                                        />
                                        <ComposerTooltip testID="composer-attach-tooltip" label={t('composerContext.title')} visible={Platform.OS === 'web' && hoveredAction === 'attach' && !contextOpen} />
                                    </Pressable>
                                )}


                                <ThinkingModeControl sessionId={isSession && !props.newSessionAgent ? props.sessionId : undefined} />
                                {props.discussionMode && <DiscussionModeButton {...props.discussionMode} />}

                                {!props.zenMode && isSession && !props.discussionMode?.active && props.permissionSelector && supportsDesktopComposerModeSelector({
                                    isWeb: Platform.OS === 'web',
                                    windowWidth: screenWidth,
                                }) ? (
                                    <SessionComposerPermissionSelector {...props.permissionSelector} />
                                ) : null}


                                {!props.zenMode && props.leadingControls}

                                </View>

                                {/* Model selection and primary action. */}
                                <View style={[styles.actionButtonsRight, Platform.OS !== 'web' && styles.nativeActionsRight, props.discussionMode && styles.discussionActionsRight]}>
                                {/* Inline execution controls are desktop affordances. Narrow Web and native
                                    layouts keep the compact composer and use the existing session menu. */}
                                {props.trailingControls}
                                {isSession && props.modeSelector ? (
                                    <SessionComposerModeSelector {...props.modeSelector} compact={screenWidth < 600} />
                                ) : null}

                                {Platform.OS === 'web' && props.newSessionAgent && props.onNewSession ? (
                                    <Shaker
                                        testID="message-composer-new-session-surface"
                                        style={[
                                            styles.sendButton,
                                            hoveredAction === 'new-session' && styles.sendButtonHovered,
                                            (sendingNewSession || (!props.isSending && !props.isSendDisabled && !isSendBlocked))
                                                ? styles.sendButtonActive : styles.sendButtonInactive,
                                            getComposerAgentActionStyle(props.newSessionAgent, t('sidebar.newSession')),
                                        ]}
                                    >
                                        <Pressable
                                            testID="message-composer-new-session-button"
                                            accessibilityRole="button"
                                            accessibilityLabel={t('sidebar.newSession')}
                                            accessibilityHint={t('agentInput.newAgentSessionHint')}
                                            onFocus={() => setFocusedAction('new-session')}
                                            onBlur={() => setFocusedAction(null)}
                                            onHoverIn={() => setHoveredAction('new-session')}
                                            onHoverOut={() => setHoveredAction(null)}
                                            onPress={handleNewSessionPress}
                                            disabled={Boolean(props.isSending || props.isSendDisabled || isSendBlocked)}
                                            style={({ pressed }) => ({ width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.75 : 1 })}
                                        >
                                            <ComposerAgentAction agent={props.newSessionAgent} label={t('sidebar.newSession')} busy={sendingNewSession}
                                                color={theme.colors.button.composer.tint}
                                                fallback={<ActivityIndicator size="small" color={theme.colors.button.composer.tint} />} />
                                            <ComposerTooltip testID="composer-new-session-tooltip" label={t('sidebar.newSession')} visible={hoveredAction === 'new-session' || focusedAction === 'new-session'} />
                                        </Pressable>
                                    </Shaker>
                                ) : null}

                                <ComposerVoiceButton
                                    dictation={voiceDictation}
                                    disabled={Boolean(props.isSending)}
                                />

                                {/* Primary action: stop while running and empty, send when there is a payload. */}
                                <Shaker
                                    testID="message-composer-action-surface"
                                    ref={shakerRef}
                                    style={[
                                        styles.sendButton,
                                        hoveredAction === 'send' && styles.sendButtonHovered,
                                        (isAbortAction || isAbortConfirmationArmed || canPressSendButton || sendingMessage)
                                            ? styles.sendButtonActive
                                            : styles.sendButtonInactive,
                                    ]}
                                >
                                    <Pressable
                                        testID={(isAbortAction || isAbortConfirmationArmed)
                                            ? 'message-composer-abort-button'
                                            : 'message-composer-send-button'}
                                        accessibilityRole="button"
                                        accessibilityLabel={(isAbortAction || isAbortConfirmationArmed)
                                            ? t('keyboardShortcuts.stopRunningAgent')
                                            : (props.sendLabel ?? t('keyboardShortcuts.sendMessage'))}
                                        accessibilityHint={(isAbortAction || isAbortConfirmationArmed) ? undefined : props.sendHint}
                                        onFocus={() => setFocusedAction('send')}
                                        onBlur={() => setFocusedAction(null)}
                                        onHoverIn={() => setHoveredAction('send')}
                                        onHoverOut={() => setHoveredAction(null)}
                                        style={(p) => ({
                                            width: '100%',
                                            height: '100%',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            opacity: p.pressed ? 0.75 : 1,
                                        })}
                                        hitSlop={Platform.OS === 'web'
                                            ? { top: 5, bottom: 10, left: 0, right: 0 }
                                            : { top: 4, bottom: 4, left: 4, right: 4 }}
                                        onPress={isAbortConfirmationArmed
                                            ? confirmAbortShortcut
                                            : isAbortAction
                                                ? handleAbortPress
                                                : handleSendPress}
                                        disabled={(isAbortAction || isAbortConfirmationArmed)
                                            ? isAborting
                                            : !canPressSendButton}
                                    >
                                        {((isAbortAction || isAbortConfirmationArmed) && isAborting)
                                            || (!isAbortAction && !isAbortConfirmationArmed && sendingMessage) ? (
                                            <ActivityIndicator
                                                size="small"
                                                color={theme.colors.button.composer.tint}
                                            />
                                        ) : isAbortConfirmationArmed ? (
                                            <Text style={styles.abortConfirmationLabel}>Esc</Text>
                                        ) : (
                                            <ComposerActionIcon size={Platform.OS === 'web' ? 20 : 24} stop={isAbortAction} color={theme.colors.button.composer.tint} />
                                        )}
                                        {!isAbortAction && !isAbortConfirmationArmed && (
                                            <ComposerTooltip
                                                testID="composer-send-tooltip"
                                                label={props.sendLabel ?? t('keyboardShortcuts.sendMessage')}
                                                visible={Platform.OS === 'web' && (hoveredAction === 'send' || focusedAction === 'send')}
                                            />
                                        )}
                                    </Pressable>
                                </Shaker>
                                </View>
                            </View>
                        </View>
                    </View>

                </View>
                {contextOpen && <View style={styles.contextOverlay}>
                    <ComposerContextHost anchorRef={composerPanelRef} fromButton={contextFromButton} onClose={() => closeContext(false)}>
                        <ComposerContextPicker
                            ref={contextPickerRef}
                            ownerRef={composerContentRef}
                            query={contextFromButton ? '' : mentionWord?.activeWord.slice(1) ?? ''}
                            sessionId={props.sessionId}
                            canManageRoles={!!props.onManageDelegationRoles}
                            canAssociateMotionProject={contextFromButton && !props.associationMenuSection && canAssociateMotionProject}
                            associationSection={contextFromButton && props.associationMenuSection
                                ? React.cloneElement(props.associationMenuSection, { onBeforeAction: (dismiss = true) => {
                                    // Keep a stable focus owner while the selected menu row is
                                    // unmounted, so the dialog can return to this + trigger.
                                    if (Platform.OS === 'web') (contextTriggerRef.current as unknown as HTMLElement | null)?.focus?.();
                                    if (dismiss) closeContext(false);
                                } })
                                : undefined}
                            onSelect={selectContext}
                            onPickFiles={props.onPickImages}
                            onClose={closeContext}
                        />
                    </ComposerContextHost>
                </View>}

                </View>
                </Shaker>
                {props.belowComposer}
            </View>
        </View>
    );
}));
