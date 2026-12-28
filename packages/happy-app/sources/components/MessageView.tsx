import * as React from "react";
import { TranscriptReadOnlyContext, TranscriptRestrictedContentContext, TranscriptMessageOptionsContext } from "./TranscriptReadOnlyContext";
import { StewardOptionRecommendationContext } from "./steward/StewardOptionContext";
import { ActivityIndicator, Image, View, Text, Pressable, Platform, TextInput } from "react-native";
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { isSilentNoopScheduledReply } from '@slopus/happy-wire';
import { AsyncQuestionCard } from "./AsyncQuestionCard";
import { BotMilestoneBubble, SilentNoopScheduledPill } from "./bots/BotMilestoneBubble";
import { MarkdownView } from "./markdown/MarkdownView";
import { parseStructuredSummary } from "./markdown/parseStructuredSummary";
import { StructuredSummaryView } from "./StructuredSummaryView";
import { AnnotatableMessage } from "./annotations/MessageAnnotations";
import { t } from '@/text';
import { Modal } from '@/modal';
import { Message, UserTextMessage, AgentTextMessage, ToolCallMessage, ModeSwitchMessage } from "@/sync/typesMessage";
import { Metadata } from "@/sync/storageTypes";
import { ToolView } from "./tools/ToolView";
import { sync } from '@/sync/sync';
import { Option } from './markdown/MarkdownView';
import { layout } from "./layout";
import { useDesktopReadingWidth } from './DesktopReadingWidth';
import { parseLocalCommandMessage, isUserSlashCommandEcho } from './parseLocalCommandMessage';
import { ConversationActivityStrip } from './ConversationActivityStrip';
import { getSkillNamesFromTool } from '@/utils/conversationActivity';
import { getSkillDocumentName } from '@/utils/toolIdentity';
import { getSkillCommandNames } from '@/utils/skillCommandReads';
import { getMessageExecutionModeLabel } from '@/utils/messageExecutionMode';
import { DesktopShortcutTooltip } from './DesktopShortcutTooltip';
import { getUserMessageForkRewindPointId, type MessageForkTarget } from '@/utils/messageForkPoint';
import { MAX_SELECTED_OPTION_ANSWERS, messageOptionKey, type MessageOptionResponse } from '@/sync/messageOptionResponses';
import { isArchivedLifecycleState } from '@/utils/sessionLifecycle';
import { getUserMessageDisplayText } from './messageDisplayText';
import { ThinkingReplyActions } from './thinking/ThinkingMode';
import { AnnotationReviewMessage } from './annotations/AnnotationReviewMessage';
import { parseLegacyAnnotationReview } from './annotations/parseLegacyAnnotationReview';
import type { ReplyAgentRelay } from '@/utils/replyAgentRelay';
import { ReplyAgentRelayActions } from './ReplyAgentRelayActions';
import { useSideChatMessageContext } from './sideChat/SideChatMessageContext';


export const MessageView = React.memo((props: {
  message: Message;
  turnAvatar?: { id: string; imageUrl: string | null; thumbhash?: string | null };
  metadata: Metadata | null;
  sessionId?: string;
  optionResponse?: MessageOptionResponse;
  optionsInactive?: boolean;
  getMessageById?: (id: string) => Message | null;
  /**
   * Long-press handler for user-text bubbles. Wired by ChatList from
   * the active session screen and used by the fork-from-message flow.
   */
  onForkFromMessage?: (
    messageId: string,
    rewindPointId: string | undefined,
    messageText: string,
    retainSelectedTurn?: boolean,
    messageCreatedAt?: number,
    excludeSelectedPrompt?: boolean,
  ) => void;
  forkingFromMessageId?: string | null;
  agentForkTarget?: MessageForkTarget;
  showAgentMessageActions?: boolean;
  replyAgentRelay?: ReplyAgentRelay;
  showUserMessageActions?: boolean;
  canEditUserMessage?: boolean;
  onEditUserMessage?: (messageId: string, messageText: string) => Promise<void> | void;
}) => {
  const options = React.useContext(TranscriptMessageOptionsContext);
  const [avatarImageFailed, setAvatarImageFailed] = React.useState(false);
  const { theme } = useUnistyles();
  const readingWidth = useDesktopReadingWidth();
  React.useEffect(() => setAvatarImageFailed(false), [props.turnAvatar?.imageUrl]);
  return (
    <View
      style={[styles.messageContainer, props.turnAvatar && styles.turnMessageContainer, props.turnAvatar && { maxWidth: readingWidth }]}
      renderToHardwareTextureAndroid={Platform.OS !== 'web'}
    >
      {props.turnAvatar && (
        <View style={[styles.turnAvatar, props.message.kind === 'user-text' ? styles.userTurnAvatarPosition : styles.pawsTurnAvatarPosition]} testID={`dreamskin-turn-avatar-${props.message.id}`}>
          {props.message.kind === 'user-text' ? (
            <View style={[styles.userTurnAvatar, styles.userTurnAvatarFallback]}>
              <Text style={styles.userTurnAvatarInitial}>{props.turnAvatar.id.slice(0, 1).toUpperCase()}</Text>
              {props.turnAvatar.imageUrl && !avatarImageFailed && (
                <Image
                  source={{ uri: props.turnAvatar.imageUrl }}
                  onError={() => setAvatarImageFailed(true)}
                  style={[styles.userTurnAvatar, { position: 'absolute', inset: 0 } as any]}
                />
              )}
            </View>
          ) : (
            <View style={styles.pawsTurnAvatar}>
              <Ionicons name="sparkles" size={16} color={theme.colors.accent} />
            </View>
          )}
        </View>
      )}
      <View
        style={[
          styles.messageContent,
          { maxWidth: readingWidth },
          Platform.OS === 'web' && props.message.kind === 'agent-text' && styles.agentMessageContent,
        ]}
      >
        <RenderBlock
          message={props.message}
          metadata={props.metadata}
          sessionId={props.sessionId}
          optionResponse={props.optionResponse ?? options.responses.get(props.message.id)}
          optionsInactive={props.optionsInactive || options.inactive}
          getMessageById={props.getMessageById}
          onForkFromMessage={props.onForkFromMessage}
          forkingFromMessageId={props.forkingFromMessageId}
          agentForkTarget={props.agentForkTarget}
          showAgentMessageActions={props.showAgentMessageActions}
          replyAgentRelay={props.replyAgentRelay}
          showUserMessageActions={props.showUserMessageActions}
          canEditUserMessage={props.canEditUserMessage}
          onEditUserMessage={props.onEditUserMessage}
        />
      </View>
    </View>
  );
});

// RenderBlock function that dispatches to the correct component based on message kind
function RenderBlock(props: {
  message: Message;
  metadata: Metadata | null;
  sessionId?: string;
  optionResponse?: MessageOptionResponse;
  optionsInactive?: boolean;
  getMessageById?: (id: string) => Message | null;
  onForkFromMessage?: (
    messageId: string,
    rewindPointId: string | undefined,
    messageText: string,
    retainSelectedTurn?: boolean,
    messageCreatedAt?: number,
    excludeSelectedPrompt?: boolean,
  ) => void;
  forkingFromMessageId?: string | null;
  agentForkTarget?: MessageForkTarget;
  showAgentMessageActions?: boolean;
  replyAgentRelay?: ReplyAgentRelay;
  showUserMessageActions?: boolean;
  canEditUserMessage?: boolean;
  onEditUserMessage?: (messageId: string, messageText: string) => Promise<void> | void;
}): React.ReactElement {
  switch (props.message.kind) {
    case 'user-text':
      return (
        <UserTextBlock
          message={props.message}
          metadata={props.metadata}
          sessionId={props.sessionId}
          onForkFromUserMessage={props.onForkFromMessage}
          showUserMessageActions={props.showUserMessageActions}
          canEditUserMessage={props.canEditUserMessage}
          onEditUserMessage={props.onEditUserMessage}
        />
      );

    case 'agent-text':
      return (
        <AgentTextBlock
          message={props.message}
          metadata={props.metadata}
          sessionId={props.sessionId}
          optionResponse={props.optionResponse}
          optionsInactive={props.optionsInactive}
          forkTarget={props.agentForkTarget}
          onForkFromMessage={props.onForkFromMessage}
          forkingFromMessageId={props.forkingFromMessageId}
          showActions={props.showAgentMessageActions}
          replyAgentRelay={props.replyAgentRelay}
        />
      );

    case 'tool-call':
      return <ToolCallBlock
        message={props.message}
        metadata={props.metadata}
        sessionId={props.sessionId}
        getMessageById={props.getMessageById}
      />;

    case 'agent-event':
      return <AgentEventBlock message={props.message} metadata={props.metadata} />;


    default:
      // Exhaustive check - TypeScript will error if we miss a case
      const _exhaustive: never = props.message;
      throw new Error(`Unknown message kind: ${_exhaustive}`);
  }
}

function UserTextBlock(props: {
  message: UserTextMessage;
  metadata: Metadata | null;
  sessionId?: string;
  onForkFromUserMessage?: (
    messageId: string,
    rewindPointId: string | undefined,
    messageText: string,
    retainSelectedTurn?: boolean,
    messageCreatedAt?: number,
    excludeSelectedPrompt?: boolean,
  ) => void;
  showUserMessageActions?: boolean;
  canEditUserMessage?: boolean;
  onEditUserMessage?: (messageId: string, messageText: string) => Promise<void> | void;
}) {
  const { theme } = useUnistyles();
  const readOnly = React.useContext(TranscriptReadOnlyContext);
  const restrictedContent = React.useContext(TranscriptRestrictedContentContext);
  const [isEditing, setIsEditing] = React.useState(false);
  const [editText, setEditText] = React.useState('');
  const [isSendingEdit, setIsSendingEdit] = React.useState(false);
  const sendingEditRef = React.useRef(false);
  const [isCopied, setIsCopied] = React.useState(false);
  const copyFeedbackTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleOptionPress = React.useCallback(async (option: Option) => {
    if (readOnly || !props.sessionId) throw new Error('Read-only transcript');
    await sync.sendMessage(props.sessionId, option.title, { source: 'option', optionResponseKey: option.responseKey });
  }, [props.sessionId, readOnly]);

  const rewindPointId = getUserMessageForkRewindPointId(
    props.message,
    props.metadata?.flavor === 'gemini' || props.metadata?.flavor === 'antigravity' || props.metadata?.flavor === 'codex' ? props.metadata.flavor : 'claude',
  );
  const canFork = !readOnly && Boolean(props.onForkFromUserMessage) && Boolean(rewindPointId);
  const modeLabel = getMessageExecutionModeLabel(props.message.meta, props.metadata?.flavor, t);
  const visibleText = getUserMessageDisplayText(props.message.displayText || props.message.text);
  const annotationReview = React.useMemo(() => Platform.OS === 'web'
    ? props.message.meta?.annotationReview ?? parseLegacyAnnotationReview(visibleText)
    : null, [props.message.meta?.annotationReview, visibleText]);
  const handleLongPress = React.useCallback(() => {
    if (!readOnly && props.onForkFromUserMessage) {
      props.onForkFromUserMessage(props.message.id, rewindPointId, visibleText, undefined, props.message.createdAt);
    }
  }, [props.message.createdAt, props.message.id, props.onForkFromUserMessage, rewindPointId, visibleText, readOnly]);
  const showActions = props.showUserMessageActions;
  const canEdit = !readOnly && showActions && props.canEditUserMessage && Boolean(props.onEditUserMessage);
  const startEditing = React.useCallback(() => {
    if (!canEdit) return;
    setEditText(visibleText);
    setIsEditing(true);
  }, [visibleText, canEdit]);
  const cancelEditing = React.useCallback(() => {
    setEditText('');
    setIsEditing(false);
  }, []);
  const copyMessage = React.useCallback(async () => {
    try {
      await Clipboard.setStringAsync(visibleText);
      setIsCopied(true);
      if (copyFeedbackTimerRef.current) {
        clearTimeout(copyFeedbackTimerRef.current);
      }
      copyFeedbackTimerRef.current = setTimeout(() => {
        setIsCopied(false);
        copyFeedbackTimerRef.current = null;
      }, 1800);
    } catch {
      setIsCopied(false);
    }
  }, [visibleText]);
  React.useEffect(() => () => {
    if (copyFeedbackTimerRef.current) {
      clearTimeout(copyFeedbackTimerRef.current);
    }
  }, []);
  const sendEditedMessage = React.useCallback(async () => {
    const trimmed = editText.trim();
    if (!canEdit || !trimmed || !props.onEditUserMessage || sendingEditRef.current) return;

    sendingEditRef.current = true;
    setIsSendingEdit(true);
    try {
      await props.onEditUserMessage(props.message.localId ?? props.message.id, trimmed);
      setIsEditing(false);
    } catch (error) {
      Modal.alert(t('common.error'), error instanceof Error && error.message.trim() ? error.message : t('errors.unknownError'));
    } finally {
      sendingEditRef.current = false;
      setIsSendingEdit(false);
    }
  }, [canEdit, editText, props.message.id, props.message.localId, props.onEditUserMessage]);

  // Claude Agent SDK emits synthetic user messages wrapped in tags like
  // <local-command-caveat>…</local-command-caveat> and
  // <command-message>…</command-message><command-name>/foo</command-name>
  // whenever a slash command runs. The plain MarkdownView renders these as
  // literal text, which looks broken. Collapse them into chips or hide
  // them entirely depending on what kind of wrapper this is.
  // The user's own slash-command input is shown optimistically (carries a
  // localId); the SDK then injects the canonical wrapper chip. Hide the raw
  // echo so we don't render the command twice. Gated to Claude flavor only:
  // Codex/Gemini don't reliably emit the <command-*> wrapper, so hiding the
  // echo there would drop the command with nothing to replace it. (Absent
  // flavor == Claude, matching the convention used elsewhere.)
  const isClaudeFlavor = !props.metadata?.flavor || props.metadata.flavor === 'claude';
  if (!visibleText.trim()) {
    return null;
  }
  if (isClaudeFlavor && isUserSlashCommandEcho(visibleText, props.message.localId != null)) {
    return null;
  }

  const parsed = parseLocalCommandMessage(visibleText);
  if (parsed.kind === 'caveat') {
    return null;
  }
  if (parsed.kind === 'command-run') {
    return (
      <View style={styles.userMessageContainer}>
        <View style={[styles.commandChip, modeLabel && styles.userContentWithModeMeta]}>
          <Text style={styles.commandChipText}>/{parsed.commandName}</Text>
        </View>
        <UserMessageModeLabel messageId={props.message.id} label={modeLabel} />
      </View>
    );
  }

  if (isEditing && !readOnly) {
    const canSend = canEdit && editText.trim().length > 0 && !isSendingEdit;
    return (
      <View testID={`message-user-${props.message.id}`} style={styles.userMessageContainer}>
        <View style={styles.userMessageEditor}>
          <TextInput
            testID={`message-user-edit-input-${props.message.id}`}
            accessibilityLabel={t('message.editInput')}
            autoFocus
            editable={!isSendingEdit}
            multiline
            onChangeText={setEditText}
            placeholderTextColor={theme.colors.input.placeholder}
            selectionColor={theme.colors.textLink}
            style={styles.userMessageEditorInput}
            value={editText}
          />
          <View style={styles.userMessageEditorActions}>
            <Pressable
              testID={`message-user-edit-cancel-${props.message.id}`}
              accessibilityLabel={t('common.cancel')}
              accessibilityRole="button"
              disabled={isSendingEdit}
              onPress={cancelEditing}
              style={({ pressed }) => [styles.userMessageEditorButton, pressed && styles.userMessageActionPressed]}
            >
              <Text style={styles.userMessageEditorCancelText}>{t('common.cancel')}</Text>
            </Pressable>
            <Pressable
              testID={`message-user-edit-send-${props.message.id}`}
              accessibilityLabel={t('message.sendEdit')}
              accessibilityRole="button"
              disabled={!canSend}
              onPress={() => { void sendEditedMessage(); }}
              style={({ pressed }) => [
                styles.userMessageEditorButton,
                styles.userMessageEditorSendButton,
                !canSend && styles.userMessageEditorSendButtonDisabled,
                pressed && canSend && styles.userMessageActionPressed,
              ]}
            >
              <Text style={styles.userMessageEditorSendText}>{t('message.sendEdit')}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View testID={`message-user-${props.message.id}`} style={styles.userMessageContainer}>
      <Pressable
        onLongPress={canFork ? handleLongPress : undefined}
        delayLongPress={400}
        style={[
          styles.userMessageBubble,
          (modeLabel || showActions) && styles.userContentWithModeMeta,
        ]}
      >
        {annotationReview
          ? <AnnotationReviewMessage key={props.message.id} review={annotationReview} />
          : <MarkdownView readOnly={restrictedContent} optionKey={messageOptionKey(props.message, props.message.localId)} markdown={parsed.text} onOptionPress={!readOnly && props.sessionId ? handleOptionPress : undefined} sessionId={props.sessionId} typography="chatMono" />}
      </Pressable>
      {showActions && (
        <View style={[styles.userMessageActions, modeLabel && styles.userMessageActionsWithMode]}>
          <Pressable
            testID={`message-user-copy-${props.message.id}`}
            accessibilityLabel={isCopied ? t('common.copied') : t('common.copy')}
            accessibilityRole="button"
            hitSlop={6}
            onPress={() => { void copyMessage(); }}
            style={({ pressed }) => [
              styles.userMessageAction,
              isCopied && styles.userMessageCopyActionCopied,
              pressed && styles.userMessageActionPressed,
            ]}
          >
            <Ionicons
              name={isCopied ? 'checkmark' : 'copy-outline'}
              size={16}
              color={isCopied ? theme.colors.success : theme.colors.textSecondary}
            />
            {isCopied && (
              <Text
                testID={`message-user-copy-feedback-${props.message.id}`}
                accessibilityLiveRegion="polite"
                style={styles.userMessageCopyFeedbackText}
              >
                {t('common.copied')}
              </Text>
            )}
          </Pressable>
          {canEdit && (
            <Pressable
              testID={`message-user-edit-${props.message.id}`}
              accessibilityLabel={t('message.editInput')}
              accessibilityRole="button"
              hitSlop={6}
              onPress={startEditing}
              style={({ pressed }) => [styles.userMessageAction, pressed && styles.userMessageActionPressed]}
            >
              <Ionicons name="pencil-outline" size={16} color={theme.colors.textSecondary} />
            </Pressable>
          )}
        </View>
      )}
      <UserMessageModeLabel messageId={props.message.id} label={modeLabel} />
    </View>
  );
}

function UserMessageModeLabel(props: { messageId: string; label: string | null }) {
  if (!props.label) {
    return null;
  }

  return (
    <Text testID={`message-user-mode-${props.messageId}`} style={styles.userMessageModeText} numberOfLines={1}>
      {props.label}
    </Text>
  );
}

function AgentTextBlock(props: {
  message: AgentTextMessage;
  metadata: Metadata | null;
  sessionId?: string;
  optionResponse?: MessageOptionResponse;
  optionsInactive?: boolean;
  forkTarget?: MessageForkTarget;
  onForkFromMessage?: (
    messageId: string,
    rewindPointId: string | undefined,
    messageText: string,
    retainSelectedTurn?: boolean,
    messageCreatedAt?: number,
    excludeSelectedPrompt?: boolean,
  ) => void;
  forkingFromMessageId?: string | null;
  showActions?: boolean;
  replyAgentRelay?: ReplyAgentRelay;
}) {
  const { theme } = useUnistyles();
  const readOnly = React.useContext(TranscriptReadOnlyContext);
  const restrictedContent = React.useContext(TranscriptRestrictedContentContext);
  const stewardOptionRec = React.useContext(StewardOptionRecommendationContext);
  const replyWireId = props.sessionId ? sync.getMessageWireId?.(props.sessionId, props.message.id) : null;
  const replyBlockKey = props.sessionId ? sync.getMessageWireBlockKey?.(props.sessionId, props.message.id) : null;
  const optionKey = messageOptionKey(props.message, replyWireId, replyBlockKey);
  const messageStableTurnId = replyWireId ? `${replyWireId}:${replyBlockKey ?? 'text:0'}` : optionKey;
  const matchedOptionRecommendation = !readOnly && !restrictedContent && !props.optionsInactive
    && stewardOptionRec?.stableTurnId === messageStableTurnId
    ? stewardOptionRec.recommendation
    : null;
  const sideChatMessage = useSideChatMessageContext();
  const [isHovered, setIsHovered] = React.useState(false);
  const [isActionFocused, setIsActionFocused] = React.useState(false);
  const [hoveredAction, setHoveredAction] = React.useState<'copy' | 'fork' | 'bringBack' | null>(null);
  const [isCopied, setIsCopied] = React.useState(false);
  const [isBroughtBack, setIsBroughtBack] = React.useState(false);
  const copyFeedbackTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const bringBackTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const isArchivedSession = isArchivedLifecycleState(props.metadata?.lifecycleState);
  const effectiveOptionsInactive = Boolean(props.optionsInactive || readOnly || isArchivedSession);
  const handleOptionPress = React.useCallback(async (option: Option) => {
    if (effectiveOptionsInactive || props.optionResponse || !props.sessionId) return;
    await sync.sendMessage(props.sessionId, option.title, { source: 'option', optionResponseKey: option.responseKey });
    // Once the server accepts the answer, auxiliary writes must never
    // delay the card or turn delivery into a retryable error.
    if (option.responseKey) {
      const selectedAnswers = option.selectedItems && option.selectedItems.length > 0 && option.selectedItems.length <= MAX_SELECTED_OPTION_ANSWERS
        ? option.selectedItems
        : undefined;
      void sync.recordMessageOptionResponse(props.sessionId, option.responseKey, {
        status: 'answered',
        answer: option.title,
        ...(selectedAnswers ? { selectedAnswers } : {}),
        updatedAt: Date.now(),
      }).catch(() => {});
    }
    if (stewardOptionRec?.stableTurnId === messageStableTurnId) {
      try {
        stewardOptionRec.onOptionAnswered?.({
          answer: option.title,
          responseKey: option.responseKey,
          optionIndex: option.optionIndex,
        });
      } catch {
        // Recommendation feedback is independent of message delivery.
      }
    }
  }, [props.sessionId, effectiveOptionsInactive, props.optionResponse, stewardOptionRec, messageStableTurnId]);
  const handleOptionDismiss = React.useCallback(async (key: string) => {
    if (effectiveOptionsInactive || !props.sessionId) throw new Error('Read-only transcript');
    await sync.recordMessageOptionResponse(props.sessionId, key, { status: 'dismissed', updatedAt: Date.now() });
  }, [props.sessionId, effectiveOptionsInactive]);
  const copyMessage = React.useCallback(async () => {
    try {
      await Clipboard.setStringAsync(props.message.text);
      setIsCopied(true);
      if (copyFeedbackTimerRef.current) clearTimeout(copyFeedbackTimerRef.current);
      copyFeedbackTimerRef.current = setTimeout(() => {
        setIsCopied(false);
        copyFeedbackTimerRef.current = null;
      }, 1800);
    } catch {
      setIsCopied(false);
    }
  }, [props.message.text]);
  React.useEffect(() => () => {
    if (copyFeedbackTimerRef.current) clearTimeout(copyFeedbackTimerRef.current);
    if (bringBackTimerRef.current) clearTimeout(bringBackTimerRef.current);
  }, []);

  const structuredSummary = React.useMemo(() => parseStructuredSummary(props.message.text), [props.message.text]);
  const replyReferenceId = replyWireId
    ? `${replyWireId}${replyBlockKey ? '#' + replyBlockKey : ''}`
    : props.message.localId ?? props.message.id;
  const renderMarkdown = (markdown: string, viewOnly = false) => (
    <MarkdownView readOnly={restrictedContent || viewOnly} optionKey={optionKey} optionResponses={props.metadata?.messageOptionResponses} optionResponse={props.optionResponse} optionRecommendation={viewOnly ? null : matchedOptionRecommendation} optionsInactive={viewOnly || effectiveOptionsInactive} onOptionDismiss={viewOnly ? undefined : handleOptionDismiss} markdown={markdown} onOptionPress={!viewOnly && !readOnly && props.sessionId ? handleOptionPress : undefined} sessionId={props.sessionId} typography="chatMono" />
  );

  // Hide thinking messages
  if (props.message.isThinking) {
    return null;
  }

  const botMilestone = props.message.meta?.botMilestone;
  const isSilentNoop = !botMilestone && !props.message.asyncQuestion && isSilentNoopScheduledReply(props.message.text);
  const relay = !readOnly && !restrictedContent && !props.optionsInactive && !botMilestone && !isSilentNoop && props.replyAgentRelay?.messageId === props.message.id
    ? props.replyAgentRelay : undefined;
  const canBringBack = Platform.OS === 'web' && !readOnly && !restrictedContent && !botMilestone && !isSilentNoop && Boolean(sideChatMessage && props.message.text.trim());
  const showActions = !isSilentNoop && ((Platform.OS === 'web' && props.showActions) || Boolean(relay) || canBringBack);
  const canFork = !readOnly && !botMilestone && !isSilentNoop && Boolean(props.forkTarget && props.onForkFromMessage);
  const isForkingThisMessage = Boolean(
    props.forkTarget && props.forkingFromMessageId === props.forkTarget.messageId,
  );
  const actionsVisible = Boolean(showActions && (relay || isHovered || isActionFocused || isCopied || isBroughtBack || isForkingThisMessage));
  const handleBringBack = () => {
    if (!canBringBack || !sideChatMessage) return;
    sideChatMessage.onBringSingleMessage(props.message);
    setIsBroughtBack(true);
    if (bringBackTimerRef.current) clearTimeout(bringBackTimerRef.current);
    bringBackTimerRef.current = setTimeout(() => {
      setIsBroughtBack(false);
      bringBackTimerRef.current = null;
    }, 1800);
  };
  const handleFork = () => {
    if (readOnly || !props.forkTarget || !props.onForkFromMessage || isForkingThisMessage) return;
    props.onForkFromMessage(
      props.forkTarget.messageId,
      props.forkTarget.rewindPointId,
      props.forkTarget.messageText,
      !props.forkTarget.excludeSelectedPrompt,
      props.forkTarget.messageCreatedAt,
      props.forkTarget.excludeSelectedPrompt,
    );
  };

  return (
    <View
      testID={`message-agent-${props.message.id}`}
      style={[styles.agentMessageContainer, showActions && styles.agentMessageContainerWithActions]}
      {...(Platform.OS === 'web' ? ({
        onMouseEnter: () => setIsHovered(true),
        onMouseLeave: () => setIsHovered(false),
      } as any) : {})}
    >
      {botMilestone ? (
        <BotMilestoneBubble milestone={botMilestone} />
      ) : isSilentNoop ? (
        <SilentNoopScheduledPill text={props.message.text} />
      ) : props.message.asyncQuestion && !restrictedContent ? <AsyncQuestionCard
        key={props.message.asyncQuestion.id}
        itemId={props.message.asyncQuestion.id}
        questions={props.message.asyncQuestion.questions}
        response={props.metadata?.codexAsyncQuestionResponses?.[props.message.asyncQuestion.id]}
        readOnly={readOnly || !props.sessionId}
        supported={props.metadata?.capabilities?.codexAsyncQuestions === true}
        onAction={async action => {
          if (readOnly || !props.sessionId) throw new Error('Read-only transcript');
          const { sessionRespondAsyncQuestion } = await import('@/sync/ops');
          return sessionRespondAsyncQuestion(props.sessionId, action);
        }}
      /> : <AnnotatableMessage sessionId={props.sessionId} messageId={props.message.id} enabled={!readOnly && !restrictedContent}>
        {structuredSummary
          ? <StructuredSummaryView key={props.message.id} sections={structuredSummary} renderMarkdown={text => renderMarkdown(text, true)} onCopy={copyMessage} copied={isCopied} />
          : renderMarkdown(props.message.text)}
      </AnnotatableMessage>}
      {!readOnly && !restrictedContent && !props.optionsInactive && props.sessionId && !props.message.asyncQuestion && !botMilestone && !isSilentNoop && (
        <ThinkingReplyActions sessionId={props.sessionId}
          messageId={replyReferenceId}
          text={props.message.text} />
      )}
      {showActions && (
        <View
          testID={`message-agent-actions-${props.message.id}`}
          pointerEvents={actionsVisible ? 'auto' : 'none'}
          style={[styles.agentMessageActions, actionsVisible && styles.agentMessageActionsVisible]}
        >
          <View style={styles.agentMessageActionSlot}>
            <Pressable
              testID={`message-agent-copy-${props.message.id}`}
              accessibilityLabel={isCopied ? t('common.copied') : t('common.copy')}
              accessibilityLiveRegion="polite"
              accessibilityRole="button"
              hitSlop={6}
              onBlur={() => { setIsActionFocused(false); setHoveredAction(null); }}
              onFocus={() => { setIsActionFocused(true); setHoveredAction('copy'); }}
              onHoverIn={() => setHoveredAction('copy')}
              onHoverOut={() => setHoveredAction(null)}
              onPress={() => { void copyMessage(); }}
              style={({ pressed }) => [
                styles.agentMessageAction,
                hoveredAction === 'copy' && styles.agentMessageActionHovered,
                pressed && styles.agentMessageActionPressed,
              ]}
            >
              <Ionicons
                name={isCopied ? 'checkmark' : 'copy-outline'}
                size={16}
                color={isCopied ? theme.colors.success : theme.colors.textSecondary}
              />
            </Pressable>
            <DesktopShortcutTooltip
              align="center"
              compact
              label={isCopied ? t('common.copied') : t('common.copy')}
              placement="above"
              testID={`message-agent-copy-tooltip-${props.message.id}`}
              visible={actionsVisible && hoveredAction === 'copy'}
            />
          </View>
          {relay && <ReplyAgentRelayActions relay={relay} />}
          {canBringBack && (
            <View style={styles.agentMessageActionSlot}>
              <Pressable
                testID={`message-agent-bring-back-${props.message.id}`}
                accessibilityLabel={t('sideChat.bringSingleBack')}
                accessibilityRole="button"
                hitSlop={6}
                onBlur={() => { setIsActionFocused(false); setHoveredAction(null); }}
                onFocus={() => { setIsActionFocused(true); setHoveredAction('bringBack'); }}
                onHoverIn={() => setHoveredAction('bringBack')}
                onHoverOut={() => setHoveredAction(null)}
                onPress={handleBringBack}
                style={({ pressed }) => [
                  styles.agentMessageAction,
                  hoveredAction === 'bringBack' && styles.agentMessageActionHovered,
                  pressed && styles.agentMessageActionPressed,
                ]}
              >
                <Ionicons
                  name={isBroughtBack ? 'checkmark' : 'return-up-back-outline'}
                  size={16}
                  color={isBroughtBack ? theme.colors.success : theme.colors.textSecondary}
                />
              </Pressable>
              <DesktopShortcutTooltip
                align="center"
                compact
                label={t('sideChat.bringSingleBack')}
                placement="above"
                testID={`message-agent-bring-back-tooltip-${props.message.id}`}
                visible={actionsVisible && hoveredAction === 'bringBack'}
              />
            </View>
          )}
          {canFork && (
            <View style={styles.agentMessageActionSlot}>
              <Pressable
                testID={`message-agent-fork-${props.message.id}`}
                accessibilityLabel={isForkingThisMessage ? t('common.loading') : t('session.forkFromHere')}
                accessibilityRole="button"
                accessibilityState={{
                  busy: isForkingThisMessage,
                  disabled: isForkingThisMessage,
                }}
                disabled={isForkingThisMessage}
                hitSlop={6}
                onBlur={() => { setIsActionFocused(false); setHoveredAction(null); }}
                onFocus={() => { setIsActionFocused(true); setHoveredAction('fork'); }}
                onHoverIn={() => setHoveredAction('fork')}
                onHoverOut={() => setHoveredAction(null)}
                onPress={handleFork}
                style={({ pressed }) => [
                  styles.agentMessageAction,
                  hoveredAction === 'fork' && styles.agentMessageActionHovered,
                  pressed && styles.agentMessageActionPressed,
                ]}
              >
                {isForkingThisMessage ? (
                  <ActivityIndicator
                    color={theme.colors.textSecondary}
                    size="small"
                    testID={`message-agent-fork-loading-${props.message.id}`}
                  />
                ) : (
                  <Ionicons name="git-branch-outline" size={16} color={theme.colors.textSecondary} />
                )}
              </Pressable>
              <DesktopShortcutTooltip
                align="center"
                compact
                label={t('session.forkFromHere')}
                placement="above"
                testID={`message-agent-fork-tooltip-${props.message.id}`}
                visible={actionsVisible && hoveredAction === 'fork'}
              />
            </View>
          )}
        </View>
      )}
    </View>
  );
}

function AgentEventBlock(props: {
  message: ModeSwitchMessage;
  metadata: Metadata | null;
}) {
  const { event } = props.message;
  if (event.type === 'subagent-status') {
    return <ConversationActivityStrip messages={[props.message]} />;
  }
  if (event.type === 'switch') {
    return (
      <View style={styles.agentEventContainer}>
        <Text style={styles.agentEventText}>{t('message.switchedToMode', { mode: event.mode })}</Text>
      </View>
    );
  }
  if (event.type === 'message') {
    return (
      <View style={styles.agentEventContainer}>
        <Text style={styles.agentEventText}>{event.message}</Text>
      </View>
    );
  }
  if (event.type === 'limit-reached') {
    const formatTime = (timestamp: number): string => {
      try {
        const date = new Date(timestamp * 1000); // Convert from Unix timestamp
        return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      } catch {
        return t('message.unknownTime');
      }
    };

    return (
      <View style={styles.agentEventContainer}>
        <Text style={styles.agentEventText}>
          {t('message.usageLimitUntil', { time: formatTime(event.endsAt) })}
        </Text>
      </View>
    );
  }
  return (
    <View style={styles.agentEventContainer}>
      <Text style={styles.agentEventText}>{t('message.unknownEvent')}</Text>
    </View>
  );
}

function ToolCallBlock(props: {
  message: ToolCallMessage;
  metadata: Metadata | null;
  sessionId?: string;
  optionResponse?: MessageOptionResponse;
  optionsInactive?: boolean;
  getMessageById?: (id: string) => Message | null;
}) {
  if (!props.message.tool) {
    return null;
  }
  const isSupplementalRead = getSkillDocumentName(props.message.tool) !== null || getSkillCommandNames(props.message.tool).length > 0;
  const showSkillActivity = (isSupplementalRead || getSkillNamesFromTool(props.message.tool).length > 0)
    && props.message.tool.permission?.status !== 'pending';
  if (showSkillActivity && !isSupplementalRead) {
    return <ConversationActivityStrip messages={[props.message]} />;
  }
  return (
    <>
      {showSkillActivity && isSupplementalRead && <ConversationActivityStrip messages={[props.message]} />}
      <View style={styles.toolContainer}>
        <ToolView
          tool={props.message.tool}
          metadata={props.metadata}
          messages={props.message.children}
          sessionId={props.sessionId}
          messageId={props.message.id}
        />
      </View>
    </>
  );
}

const styles = StyleSheet.create((theme) => ({
  messageContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
  },
  turnMessageContainer: {
    alignSelf: 'center',
    maxWidth: layout.maxWidth,
    position: 'relative',
    width: '100%',
  },
  turnAvatar: {
    position: 'absolute',
    top: 2,
    zIndex: 2,
  },
  pawsTurnAvatarPosition: {
    left: -36,
  },
  userTurnAvatarPosition: {
    right: -36,
  },
  pawsTurnAvatar: {
    alignItems: 'center',
    backgroundColor: theme.colors.surfaceHigh,
    borderRadius: 15,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  userTurnAvatar: {
    borderRadius: 14,
    height: 28,
    width: 28,
  },
  userTurnAvatarFallback: {
    alignItems: 'center',
    backgroundColor: theme.colors.surfaceHighest,
    justifyContent: 'center',
  },
  userTurnAvatarInitial: {
    color: theme.colors.text,
    fontSize: 12,
    fontWeight: '600',
  },
  messageContent: {
    flexDirection: 'column',
    flexGrow: 1,
    flexBasis: 0,
    minWidth: 0,
    maxWidth: layout.maxWidth,
    overflow: 'hidden',
  },
  agentMessageContent: {
    overflow: 'visible',
    zIndex: 1,
  },
  userMessageContainer: {
    maxWidth: '100%',
    flexDirection: 'column',
    alignItems: 'flex-end',
    justifyContent: 'flex-end',
    paddingHorizontal: 16,
  },
  userMessageBubble: {
    alignSelf: 'stretch',
    backgroundColor: theme.colors.userMessageBackground,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 12,
    marginBottom: 12,
    maxWidth: '100%',
  },
  userContentWithModeMeta: {
    marginBottom: 4,
  },
  userMessageActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    marginBottom: 12,
    paddingHorizontal: 2,
  },
  userMessageActionsWithMode: {
    marginBottom: 2,
  },
  userMessageAction: {
    width: Platform.OS === 'web' ? 28 : 48,
    height: Platform.OS === 'web' ? 28 : 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
  },
  userMessageCopyActionCopied: {
    width: 'auto',
    minWidth: Platform.OS === 'web' ? 28 : 48,
    gap: 4,
    paddingHorizontal: 7,
  },
  userMessageCopyFeedbackText: {
    color: theme.colors.success,
    fontSize: 12,
    fontWeight: '600',
  },
  userMessageActionPressed: {
    opacity: 0.58,
    backgroundColor: theme.colors.surfacePressed,
  },
  userMessageEditor: {
    width: Platform.OS === 'web' ? '88%' : '100%',
    minWidth: Platform.OS === 'web' ? 320 : 0,
    maxWidth: 900,
    minHeight: 156,
    marginBottom: 12,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 12,
    borderRadius: 20,
    backgroundColor: theme.colors.userMessageBackground,
  },
  userMessageEditorInput: {
    flex: 1,
    minHeight: 88,
    padding: 0,
    color: theme.colors.input.text,
    fontSize: 16,
    lineHeight: 23,
    textAlignVertical: 'top',
    outlineStyle: 'none',
  } as any,
  userMessageEditorActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
  },
  userMessageEditorButton: {
    minWidth: 64,
    height: Platform.OS === 'web' ? 40 : 48,
    paddingHorizontal: 14,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.divider,
  },
  userMessageEditorCancelText: {
    color: theme.colors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  userMessageEditorSendButton: {
    borderColor: theme.colors.text,
    backgroundColor: theme.colors.text,
  },
  userMessageEditorSendButtonDisabled: {
    opacity: 0.45,
  },
  userMessageEditorSendText: {
    color: theme.colors.surface,
    fontSize: 15,
    fontWeight: '600',
  },
  userMessageModeText: {
    color: theme.colors.textSecondary,
    fontSize: 11,
    marginBottom: 12,
    paddingHorizontal: 4,
  },
  commandChip: {
    backgroundColor: theme.colors.userMessageBackground,
    paddingHorizontal: 10,
    paddingVertical: 2,
    borderRadius: 10,
    marginBottom: 12,
    maxWidth: '100%',
    opacity: 0.65,
  },
  commandChipText: {
    color: theme.colors.input.text,
    fontSize: 13,
    fontFamily: 'monospace',
  },
  agentMessageContainer: {
    position: 'relative',
    marginHorizontal: 16,
    marginBottom: 12,
    borderRadius: 16,
    maxWidth: '100%',
  },
  agentMessageContainerWithActions: {
    paddingBottom: Platform.OS === 'web' ? 30 : 46,
  },
  agentMessageActions: {
    position: 'absolute',
    left: 0,
    bottom: 0,
    zIndex: 30,
    height: Platform.OS === 'web' ? 28 : 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    marginTop: 2,
    opacity: 0,
  },
  agentMessageActionsVisible: {
    opacity: 1,
  },
  agentMessageActionSlot: {
    position: 'relative',
    width: Platform.OS === 'web' ? 28 : 44,
    height: Platform.OS === 'web' ? 28 : 44,
    zIndex: 20,
  },
  agentMessageAction: {
    width: Platform.OS === 'web' ? 28 : 44,
    height: Platform.OS === 'web' ? 28 : 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
  },
  agentMessageActionHovered: {
    backgroundColor: theme.colors.surfacePressed,
  },
  agentMessageActionPressed: {
    backgroundColor: theme.colors.surfacePressed,
  },
  agentEventContainer: {
    marginHorizontal: 8,
    alignItems: 'center',
    paddingVertical: 8,
  },
  agentEventText: {
    color: theme.colors.agentEventText,
    fontSize: 14,
  },
  toolContainer: {
    marginHorizontal: 8,
    maxWidth: '100%',
    overflow: 'hidden',
  },
  debugText: {
    color: theme.colors.agentEventText,
    fontSize: 12,
  },
}));
