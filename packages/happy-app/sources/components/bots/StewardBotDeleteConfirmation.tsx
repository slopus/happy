import * as React from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { StewardBotSummary } from '@slopus/happy-wire';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Text } from '@/components/StyledText';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';

export interface StewardBotDeleteConfirmationProps {
  visible: boolean;
  bot: StewardBotSummary | null;
  threadCount: number;
  runningCount: number;
  busy?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export function StewardBotDeleteConfirmation({
  visible,
  bot,
  threadCount,
  runningCount,
  busy = false,
  error = null,
  onCancel,
  onConfirm,
}: StewardBotDeleteConfirmationProps) {
  const { theme } = useUnistyles();

  React.useEffect(() => {
    if (!visible || Platform.OS !== 'web' || typeof window === 'undefined')
      return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [busy, onCancel, visible]);

  if (!visible || !bot) return null;

  return (
    <Modal
      transparent
      animationType='fade'
      statusBarTranslucent
      navigationBarTranslucent
      visible
      onRequestClose={() => {
        if (!busy) onCancel();
      }}
    >
      <View style={styles.overlay} testID='steward-bot-delete-dialog'>
        <Pressable
          style={styles.backdrop}
          disabled={busy}
          accessibilityLabel={t('common.cancel')}
        />
        <View
          accessibilityRole='alert'
          style={[
            styles.card,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.divider,
            },
          ]}
        >
          <View style={styles.titleRow}>
            <View
              style={[
                styles.iconWrap,
                { backgroundColor: theme.colors.surfaceHigh },
              ]}
            >
              <Ionicons
                name='trash-outline'
                size={18}
                color={theme.colors.status.error}
              />
            </View>
            <Text style={[styles.title, { color: theme.colors.text }]}>
              {t('stewardBot.deleteBotTitle')}
            </Text>
          </View>
          <Text style={[styles.body, { color: theme.colors.textSecondary }]}>
            {t('stewardBot.deleteBotDescription', { name: bot.name })}
          </Text>
          <View
            style={[
              styles.summary,
              {
                backgroundColor: theme.colors.surfaceHigh,
                borderColor: theme.colors.divider,
              },
            ]}
          >
            <Text
              style={[
                styles.summaryText,
                { color: theme.colors.textSecondary },
              ]}
            >
              {t('stewardBot.deleteBotThreads', { count: threadCount })}
            </Text>
            <Text
              style={[
                styles.summaryText,
                { color: theme.colors.textSecondary },
              ]}
            >
              {t('stewardBot.deleteBotRunning', { count: runningCount })}
            </Text>
            <Text
              style={[
                styles.summaryHint,
                { color: theme.colors.textSecondary },
              ]}
            >
              {t('stewardBot.deleteBotHistoryHint')}
            </Text>
          </View>
          {error ? (
            <Text
              style={[styles.error, { color: theme.colors.textDestructive }]}
            >
              {error}
            </Text>
          ) : null}
          <View style={styles.actions}>
            <Pressable
              accessibilityRole='button'
              disabled={busy}
              onPress={onCancel}
              testID='steward-bot-delete-cancel'
              style={({ pressed }) => [
                styles.button,
                { borderColor: theme.colors.divider },
                pressed && { backgroundColor: theme.colors.surfacePressed },
                busy && styles.disabled,
              ]}
            >
              <Text style={[styles.buttonText, { color: theme.colors.text }]}>
                {t('common.cancel')}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole='button'
              disabled={busy}
              onPress={onConfirm}
              testID='steward-bot-delete-confirm'
              style={({ pressed }) => [
                styles.button,
                {
                  backgroundColor: theme.colors.status.error,
                  borderColor: theme.colors.status.error,
                },
                pressed && { opacity: 0.85 },
                busy && styles.disabled,
              ]}
            >
              {busy ? (
                <ActivityIndicator
                  color={theme.colors.activityBadge.notificationText}
                  size='small'
                />
              ) : (
                <Text
                  style={[
                    styles.buttonText,
                    { color: theme.colors.activityBadge.notificationText },
                  ]}
                >
                  {t('common.delete')}
                </Text>
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create((theme) => ({
  overlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    backgroundColor: theme.colors.modal.backdrop,
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    padding: 20,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 14,
    shadowColor: theme.colors.shadow.color,
    shadowOpacity: theme.colors.shadow.opacity,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 10,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconWrap: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 17, ...Typography.default('semiBold') },
  body: { fontSize: 14, lineHeight: 21 },
  summary: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 9,
    padding: 12,
    gap: 5,
  },
  summaryText: { fontSize: 13, lineHeight: 19 },
  summaryHint: { fontSize: 12, lineHeight: 18 },
  error: { fontSize: 13, lineHeight: 19 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  button: {
    minWidth: 96,
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { fontSize: 13, ...Typography.default('semiBold') },
  disabled: { opacity: 0.55 },
}));
