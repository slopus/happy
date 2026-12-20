import * as React from 'react';
import {
  ActivityIndicator,
  Linking,
  Modal as RNModal,
  Platform,
  Pressable,
  View,
} from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Ionicons } from '@expo/vector-icons';
import {
  HTML_RENDER_COLUMN_WIDTH,
  htmlRenderEventSchema,
  htmlRenderFrameHeight,
  type HtmlRenderEvent,
} from '@slopus/happy-wire';
import { Text } from '@/components/StyledText';
import { t } from '@/text';
import { Modal } from '@/modal';
import { openSessionImageViewer } from '@/sync/openSessionImageViewer';
import { parseMcpAppExternalUrl } from '@/components/tools/mcpApps/linkPolicy';
import type { ToolViewProps } from '../_all';
import { HtmlRenderFrame } from './HtmlRenderFrame';
import { useHtmlRenderDocument } from './useHtmlRenderDocument';
import { useHtmlRenderTheme } from './useHtmlRenderTheme';

const MOBILE_INLINE_MAX_HEIGHT = 900;
const MAX_REMEMBERED_HEIGHTS = 200;
const rememberedHeights = new Map<string, number>();

function rememberHeight(id: string, height: number) {
  rememberedHeights.delete(id);
  rememberedHeights.set(id, height);
  if (rememberedHeights.size > MAX_REMEMBERED_HEIGHTS) {
    const oldest = rememberedHeights.keys().next().value;
    if (oldest !== undefined) rememberedHeights.delete(oldest);
  }
}

function openExternalSafely(rawUrl: string) {
  const isDev = typeof __DEV__ !== 'undefined' && __DEV__;
  const parsed = parseMcpAppExternalUrl(rawUrl, { development: isDev });
  if (!parsed.ok) return;
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.open(parsed.url, '_blank', 'noopener,noreferrer');
  } else {
    void Linking.openURL(parsed.url).catch(() => {});
  }
}

export const HtmlRenderCard = React.memo<ToolViewProps>(function HtmlRenderCard({ tool, sessionId }) {
  const parsed = React.useMemo(() => htmlRenderEventSchema.safeParse(tool.input), [tool.input]);
  if (!parsed.success) return null;
  return <HtmlRenderCardBody event={parsed.data} sessionId={sessionId} />;
});

const HtmlRenderCardBody = React.memo(function HtmlRenderCardBody({
  event,
  sessionId,
}: {
  event: HtmlRenderEvent;
  sessionId?: string;
}) {
  const { theme } = useUnistyles();
  const renderTheme = useHtmlRenderTheme();
  const [retryNonce, setRetryNonce] = React.useState(0);
  const [frameFailed, setFrameFailed] = React.useState(false);
  const [fullscreen, setFullscreen] = React.useState(false);
  const [hovered, setHovered] = React.useState(false);
  const [containerWidth, setContainerWidth] = React.useState(HTML_RENDER_COLUMN_WIDTH);
  const [measuredHeight, setMeasuredHeight] = React.useState<number | undefined>(() =>
    rememberedHeights.get(event.id),
  );
  const fullscreenTriggerRef = React.useRef<View>(null);
  const fullscreenCloseRef = React.useRef<View>(null);
  const wasFullscreenRef = React.useRef(false);

  const doc = useHtmlRenderDocument(sessionId, event.ref, event.encrypted !== false, retryNonce, event.size);

  const rawFrameHeight = htmlRenderFrameHeight(event, containerWidth, measuredHeight);
  const isMobileClipped = Platform.OS !== 'web' && rawFrameHeight > MOBILE_INLINE_MAX_HEIGHT;
  const inlineHeight = isMobileClipped ? MOBILE_INLINE_MAX_HEIGHT : rawFrameHeight;

  const handleContentHeight = React.useCallback(
    (nextHeight: number) => {
      rememberHeight(event.id, nextHeight);
      setMeasuredHeight(nextHeight);
    },
    [event.id],
  );

  const handleOpenLink = React.useCallback((url: string) => {
    const isDev = typeof __DEV__ !== 'undefined' && __DEV__;
    const parsed = parseMcpAppExternalUrl(url, { development: isDev });
    if (!parsed.ok) return;
    void Modal.confirm(
      t('htmlRender.openExternalTitle'),
      parsed.url,
      {
        confirmText: t('htmlRender.openExternalConfirm'),
        cancelText: t('htmlRender.openExternalCancel'),
      },
    ).then((approved) => {
      if (approved) openExternalSafely(parsed.url);
    });
  }, []);

  const handleOpenImage = React.useCallback(
    (payload: {
      src: string;
      name: string;
      images: ReadonlyArray<{ readonly src: string; readonly name: string }>;
      index: number;
    }) => {
      openSessionImageViewer(
        payload.images.map((item) => ({ uri: item.src, name: item.name })),
        payload.index,
      );
    },
    [],
  );

  const handleRetry = React.useCallback(() => {
    setFrameFailed(false);
    setRetryNonce((value) => value + 1);
  }, []);

  React.useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    if (fullscreen) {
      wasFullscreenRef.current = true;
      const focusTimer = requestAnimationFrame(() => {
        (fullscreenCloseRef.current as unknown as { focus?: () => void } | null)?.focus?.();
      });
      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape') setFullscreen(false);
      };
      window.addEventListener('keydown', onKeyDown);
      return () => {
        cancelAnimationFrame(focusTimer);
        window.removeEventListener('keydown', onKeyDown);
      };
    }
    if (wasFullscreenRef.current) {
      wasFullscreenRef.current = false;
      (fullscreenTriggerRef.current as unknown as { focus?: () => void } | null)?.focus?.();
    }
    return undefined;
  }, [fullscreen]);

  const showFloatingActions = Platform.OS !== 'web' || hovered;

  return (
    <View
      testID="html-render-card"
      style={styles.root}
      onLayout={(e) => {
        const nextWidth = Math.round(e.nativeEvent.layout.width);
        if (nextWidth > 0 && Math.abs(nextWidth - containerWidth) > 4) {
          setContainerWidth(nextWidth);
        }
      }}
      {...(Platform.OS === 'web'
        ? ({
            onMouseEnter: () => setHovered(true),
            onMouseLeave: () => setHovered(false),
          } as any)
        : {})}
    >
      {doc.status === 'loading' ? (
        <View
          style={[
            styles.stateBox,
            {
              height: Math.min(inlineHeight, 240),
              borderColor: theme.colors.divider,
              backgroundColor: theme.colors.surfaceHigh,
            },
          ]}
        >
          <ActivityIndicator size="small" color={theme.colors.textSecondary} />
          <Text style={[styles.stateText, { color: theme.colors.textSecondary }]} numberOfLines={1}>
            {t('htmlRender.loading')}
          </Text>
        </View>
      ) : doc.status === 'error' || frameFailed ? (
        <View
          style={[
            styles.stateBox,
            {
              borderColor: theme.colors.divider,
              backgroundColor: theme.colors.surfaceHigh,
            },
          ]}
        >
          <Ionicons name="alert-circle-outline" size={20} color={theme.colors.textDestructive} />
          <Text style={[styles.stateText, { color: theme.colors.text }]} numberOfLines={2}>
            {t('htmlRender.loadFailed', { title: event.title })}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('htmlRender.retry')}
            onPress={handleRetry}
            style={({ pressed }) => [
              styles.actionPill,
              {
                borderColor: theme.colors.divider,
                backgroundColor: pressed ? theme.colors.surfacePressed : theme.colors.surface,
              },
            ]}
          >
            <Ionicons name="refresh-outline" size={14} color={theme.colors.text} />
            <Text style={[styles.actionLabel, { color: theme.colors.text }]}>{t('htmlRender.retry')}</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.frameWrap}>
          <HtmlRenderFrame
            html={doc.html}
            title={event.title}
            theme={renderTheme}
            height={inlineHeight}
            onContentHeight={handleContentHeight}
            onOpenLink={handleOpenLink}
            onOpenImage={handleOpenImage}
            onLoadError={() => setFrameFailed(true)}
          />

          <View
            pointerEvents="box-none"
            style={[
              styles.floatingBar,
              Platform.OS === 'web' && !showFloatingActions ? styles.floatingBarHidden : null,
            ]}
          >
            <Pressable
              ref={fullscreenTriggerRef}
              testID="html-render-fullscreen-button"
              accessibilityRole="button"
              accessibilityLabel={t('htmlRender.fullscreen')}
              onPress={() => setFullscreen(true)}
              style={({ pressed }) => [
                styles.iconButton,
                {
                  borderColor: theme.colors.divider,
                  backgroundColor: pressed ? theme.colors.surfacePressed : theme.colors.surface,
                },
              ]}
            >
              <Ionicons name="expand-outline" size={15} color={theme.colors.text} />
            </Pressable>
          </View>

          {isMobileClipped ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('htmlRender.scrollHint')}
              onPress={() => setFullscreen(true)}
              style={({ pressed }) => [
                styles.clippedFooter,
                {
                  borderColor: theme.colors.divider,
                  backgroundColor: pressed ? theme.colors.surfacePressed : theme.colors.surfaceHigh,
                },
              ]}
            >
              <Ionicons name="expand-outline" size={14} color={theme.colors.textLink} />
              <Text style={[styles.clippedLabel, { color: theme.colors.textLink }]}>
                {t('htmlRender.scrollHint')}
              </Text>
            </Pressable>
          ) : null}

          {fullscreen ? (
            <RNModal
              visible
              animationType="fade"
              transparent={Platform.OS === 'web'}
              onRequestClose={() => setFullscreen(false)}
            >
              <View
                style={[
                  styles.modalBackdrop,
                  {
                    backgroundColor:
                      Platform.OS === 'web' ? theme.colors.modal.backdrop : theme.colors.surface,
                  },
                ]}
              >
                <View
                  accessibilityViewIsModal
                  {...(Platform.OS === 'web'
                    ? ({ role: 'dialog', 'aria-modal': true, 'aria-label': event.title } as any)
                    : {})}
                  style={[
                    styles.modalSheet,
                    {
                      backgroundColor: theme.colors.surface,
                      borderColor: theme.colors.modal.border,
                    },
                  ]}
                >
                  <View style={[styles.modalHeader, { borderBottomColor: theme.colors.divider }]}>
                    <Text style={[styles.modalTitle, { color: theme.colors.text }]} numberOfLines={1}>
                      {event.title}
                    </Text>
                    <Pressable
                      ref={fullscreenCloseRef}
                      testID="html-render-fullscreen-close"
                      accessibilityRole="button"
                      accessibilityLabel={t('htmlRender.closeFullscreen')}
                      onPress={() => setFullscreen(false)}
                      style={({ pressed }) => [
                        styles.iconButton,
                        {
                          borderColor: theme.colors.divider,
                          backgroundColor: pressed ? theme.colors.surfacePressed : theme.colors.surfaceHigh,
                        },
                      ]}
                    >
                      <Ionicons name="close" size={16} color={theme.colors.text} />
                    </Pressable>
                  </View>
                  <View style={styles.modalBody}>
                    <HtmlRenderFrame
                      html={doc.html}
                      title={event.title}
                      theme={renderTheme}
                      height={inlineHeight}
                      fullscreen
                      onOpenLink={handleOpenLink}
                      onOpenImage={handleOpenImage}
                    />
                  </View>
                </View>
              </View>
            </RNModal>
          ) : null}
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create((theme) => ({
  root: {
    width: '100%',
    backgroundColor: 'transparent',
  },
  frameWrap: {
    position: 'relative',
    width: '100%',
  },
  floatingBar: {
    position: 'absolute',
    top: 8,
    right: 8,
    flexDirection: 'row',
    gap: 6,
    zIndex: 10,
  },
  floatingBarHidden: {
    opacity: 0.2,
  },
  iconButton: {
    width: 30,
    height: 30,
    borderRadius: theme.borderRadius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stateBox: {
    width: '100%',
    minHeight: 88,
    paddingHorizontal: theme.margins.lg,
    paddingVertical: theme.margins.md,
    borderRadius: theme.borderRadius.xl,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.margins.sm,
  },
  stateText: {
    fontSize: 13,
    flexShrink: 1,
  },
  actionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: theme.borderRadius.md,
    borderWidth: 1,
  },
  actionLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  clippedFooter: {
    marginTop: 6,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: theme.borderRadius.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  clippedLabel: {
    fontSize: 13,
    fontWeight: '500',
  },
  modalBackdrop: {
    flex: 1,
    padding: Platform.OS === 'web' ? 24 : 0,
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalSheet: {
    flex: 1,
    width: '100%',
    maxWidth: Platform.OS === 'web' ? 1200 : undefined,
    borderRadius: Platform.OS === 'web' ? theme.borderRadius.xxl : 0,
    borderWidth: Platform.OS === 'web' ? 1 : 0,
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.margins.lg,
    paddingVertical: theme.margins.md,
    borderBottomWidth: 1,
    gap: theme.margins.sm,
  },
  modalTitle: {
    fontSize: 15,
    fontWeight: '600',
    flex: 1,
  },
  modalBody: {
    flex: 1,
    width: '100%',
    padding: Platform.OS === 'web' ? theme.margins.md : theme.margins.sm,
  },
}));
