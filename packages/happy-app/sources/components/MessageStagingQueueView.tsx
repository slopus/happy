import { canSteerProjectedStagedMessage } from '@/sync/conversationStagingProjection';
import { parseComposerDraft, composerReferenceDisplay } from '@/sync/composerReferences';
import * as React from 'react';
import { View, Text, Pressable, ScrollView, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { t } from '@/text';
import { SubmittedAttachmentPreview } from './SubmittedAttachmentPreview';
import { availableStagedAttachments, expiredStagedAttachments, canSendStagedMessageNow, type StagedMessage, type StagingSnapshot, type StagingSession } from '@/sync/messageStagingQueue';

export function MessageStagingQueueView(props: {
    messages: StagingSnapshot['messages'];
    session: StagingSession;
    executionSessionId?: string;
    hint?: string;
    submissionSending?: boolean;
    onSteer: (id: string) => void;
    onRemove: (id: string) => void;
    onEdit: (message: StagedMessage) => void;
}) {
    const { theme } = useUnistyles();
    if (!props.messages.length) return null;
    const busy = props.session.connected && (props.session.state === 'running' || props.session.state === 'permission_required');
    const unavailableReason = !props.session.supportsSteer
        ? (props.session.steerCapableAgent === false ? t('messageQueue.steerUnsupportedByAgent') : t('messageQueue.steerUnavailable'))
        : props.session.steerBlockedByPermission
            ? t('messageQueue.steerBlockedByPermission')
            : null;
    const unavailableHint = !props.session.connected ? t('messageQueue.waitingForConnection')
        : busy && unavailableReason ? unavailableReason : t('messageQueue.steerHint');
    const sendNowLabel = busy ? t('messageQueue.steerDuringTurn') : t('messageQueue.steer');
    const sending = props.submissionSending || props.messages.some(m => m.status === 'sending' && !m.manualRecovery);
    const canSteer = (message: StagedMessage) => !sending
        && (props.executionSessionId === undefined || canSteerProjectedStagedMessage(message, props.executionSessionId))
        && canSendStagedMessageNow(message, props.session);
    return <View style={styles.container} testID="message-staging-queue">
        <Text style={styles.heading}>{t('messageQueue.title')} · {props.messages.length}</Text>
        <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
            {props.messages.map(message => <View key={message.id} style={styles.row} testID={`queued-message-${message.id}`}>
                <View style={styles.content}>
                    <Text numberOfLines={2} style={styles.text}>{(() => {
                        const raw = message.displayText ?? message.draftText ?? message.text;
                        const base = message.literalDraft
                            ? (message.composerReferences?.length
                                ? composerReferenceDisplay(raw, [...message.composerReferences])
                                : raw)
                            : (() => {
                                const draft = parseComposerDraft(raw);
                                return composerReferenceDisplay(draft.text, draft.references);
                            })();
                        const pillTitles = message.bringBackSnippets?.map(snippet => `📎 ${snippet.sourceTitle}`).join(' · ');
                        return [pillTitles, base].filter(Boolean).join(' ') || t('messageQueue.attachments');
                    })()}</Text>
                    {!!availableStagedAttachments(message).length && <SubmittedAttachmentPreview images={availableStagedAttachments(message)} testID={`queued-attachments-${message.id}`} />}
                    {message.status === 'failed' && (!message.attachmentsExpired || message.deliveryUncertain) && <Text style={styles.secondary}>{t('messageQueue.failed')}</Text>}
                    {message.attachmentsExpired && <Text style={styles.secondary}>{t('messageQueue.attachmentsExpired')}{'\n'}{expiredStagedAttachments(message).map(attachment => attachment.name).join('、')}</Text>}
                </View>
                {message.status === 'sending' ? <ActivityIndicator accessibilityLabel={t('messageQueue.sending')} color={theme.colors.textSecondary} /> : <>
                    <Pressable accessibilityRole="button" accessibilityLabel={sendNowLabel} accessibilityHint={unavailableHint}
                        disabled={!canSteer(message)} onPress={() => { if (canSteer(message)) props.onSteer(message.id); }}
                        style={({ pressed }) => [styles.action, pressed && styles.pressed, !canSteer(message) && styles.disabled]}>
                        <Ionicons name="return-down-forward-outline" size={18} color={theme.colors.textSecondary} />
                        <Text style={styles.secondary}>{sendNowLabel}</Text>
                    </Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel={t('messageQueue.edit')} onPress={() => props.onEdit(message)} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
                        <Ionicons name="create-outline" size={18} color={theme.colors.textSecondary} />
                    </Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel={t('common.delete')} onPress={() => props.onRemove(message.id)} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
                        <Ionicons name="trash-outline" size={18} color={theme.colors.textSecondary} />
                    </Pressable>
                </>}
            </View>)}
        </ScrollView>
        {busy && unavailableReason && <Text style={styles.hint}>{unavailableReason}</Text>}
        <Text style={styles.hint}>{props.hint ?? t(props.session.connected ? 'messageQueue.hint' : 'messageQueue.waitingForConnection')}</Text>
    </View>;
}

const styles = StyleSheet.create(theme => ({
    container: { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider, borderWidth: 1, borderRadius: 16, padding: 8, marginBottom: 4 },
    heading: { color: theme.colors.textSecondary, fontSize: 12, paddingHorizontal: 8, paddingBottom: 4 },
    list: { maxHeight: 180 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingVertical: 2 },
    content: { flex: 1, minWidth: 0, paddingHorizontal: 8 },
    text: { color: theme.colors.text, fontSize: 14 },
    secondary: { color: theme.colors.textSecondary, fontSize: 12 },
    hint: { color: theme.colors.textSecondary, fontSize: 11, paddingHorizontal: 8, paddingTop: 4 },
    action: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, minHeight: 44, minWidth: 44, paddingHorizontal: 6, borderRadius: 8, backgroundColor: theme.colors.surface },
    pressed: { backgroundColor: theme.colors.surfacePressed },
    disabled: { opacity: 0.4 },
}));
