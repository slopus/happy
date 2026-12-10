import * as React from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { FrozenAttachmentDescriptor, FrozenAttachmentReader } from '@/sync/frozenContextAttachments';
import type { MediaPlaybackSource } from '@/sync/mediaPlaybackSourceTypes';
import { imageViewer, useImageViewerStore } from '@/sync/imageViewer';
import { openDocumentAttachment } from '@/sync/openDocumentAttachment';
import { storage } from '@/sync/storage';
import { subscribeAttachmentCache } from '@/sync/attachmentCacheContext';
import { MediaAttachmentPlayer } from './tools/views/MediaAttachmentPlayer';
import { t } from '@/text';
import { useDesktopReadingWidth } from './DesktopReadingWidth';

/** Original history attachments stay visible without becoming live tool calls. */
export function FrozenAttachmentList({ reader, messageId, presentation = 'all' }: {
    reader: FrozenAttachmentReader;
    messageId: string;
    presentation?: 'all' | 'attachments' | 'tool-payloads';
}) {
    const readingWidth = useDesktopReadingWidth();
    const attachments = reader.list(messageId).filter(attachment => presentation === 'all'
        || (presentation === 'tool-payloads' ? Boolean(attachment.toolPayload) : !attachment.toolPayload));
    if (!attachments.length) return null;
    return <View style={[styles.list, { maxWidth: readingWidth }]}>{attachments.map(attachment =>
        <FrozenAttachmentRow key={attachment.id} reader={reader} attachment={attachment} />)}</View>;
}
function FrozenAttachmentRow({ reader, attachment }: { reader: FrozenAttachmentReader; attachment: FrozenAttachmentDescriptor }) {
    const { theme } = useUnistyles();
    const [loading, setLoading] = React.useState(false);
    const [error, setError] = React.useState(false);
    const [source, setSource] = React.useState<MediaPlaybackSource | null>(null);
    const currentSource = React.useRef<MediaPlaybackSource | null>(null);
    const request = React.useRef(0);
    const active = React.useRef(true);
    const viewer = React.useRef<{ id: number; unsubscribe: () => void } | null>(null);
    const release = React.useCallback(() => {
        const prior = currentSource.current; currentSource.current = null;
        if (viewer.current) {
            const owned = viewer.current; viewer.current = null; owned.unsubscribe();
            if (useImageViewerStore.getState().visible && useImageViewerStore.getState().openId === owned.id) imageViewer.close();
        }
        if (prior) void prior.release?.();
    }, []);
    React.useEffect(() => {
        active.current = true;
        const invalidate = () => {
            if (reader.isCurrent()) return;
            request.current++; release(); setSource(null); setLoading(false); setError(true);
        };
        const offStore = storage.subscribe(invalidate), offCache = subscribeAttachmentCache(invalidate);
        return () => { active.current = false; request.current++; offStore(); offCache(); release(); };
    }, [reader, release]);
    const open = async () => {
        if (loading || !reader.isCurrent()) return;
        const token = ++request.current;
        setLoading(true); setError(false);
        let resolved: MediaPlaybackSource | undefined;
        try {
            release(); setSource(null);
            resolved = await reader.resolve(attachment.id);
            if (!active.current || token !== request.current || !reader.isCurrent() || resolved.isCurrent?.() === false) {
                await resolved.release?.(); return;
            }
            currentSource.current = resolved;
            if (attachment.kind === 'image') {
                imageViewer.open({ uri: resolved.uri, filename: attachment.name });
                const id = useImageViewerStore.getState().openId;
                const unsubscribe = useImageViewerStore.subscribe(state => {
                    if (state.visible && state.openId === id) return;
                    const owned = viewer.current;
                    if (owned?.id !== id) return;
                    viewer.current = null; owned.unsubscribe();
                    if (currentSource.current === resolved) { currentSource.current = null; void resolved?.release?.(); }
                });
                viewer.current = { id, unsubscribe };
            } else if (attachment.kind === 'audio' || attachment.kind === 'video') {
                setSource(resolved);
            } else {
                await openDocumentAttachment(resolved.uri, attachment.name, attachment.mimeType ?? 'application/octet-stream');
                if (currentSource.current === resolved) { currentSource.current = null; await resolved.release?.(); }
            }
        } catch {
            if (currentSource.current === resolved) release();
            else if (resolved) void resolved.release?.();
            if (active.current && token === request.current) setError(true);
        } finally { if (active.current && token === request.current) setLoading(false); }
    };
    return <View style={styles.attachment}>
        <Pressable testID={`frozen-attachment-${attachment.id}`} accessibilityRole="button"
            accessibilityLabel={t('imageUpload.documentOpen', { name: attachment.name })}
            accessibilityState={{ disabled: loading, busy: loading }} disabled={loading}
            onPress={() => { void open(); }} style={({ pressed }) => [styles.row, {
                borderColor: theme.colors.divider, backgroundColor: pressed ? theme.colors.surfacePressed : theme.colors.surface,
            }]}>
            <Ionicons name={attachment.kind === 'image' ? 'image-outline' : attachment.kind === 'file' ? 'document-text-outline' : 'play-circle-outline'} size={22} color={theme.colors.textSecondary} />
            <View style={styles.details}>
                <Text numberOfLines={2} style={[styles.name, { color: theme.colors.text }]}>{attachment.name}</Text>
                <Text style={[styles.size, { color: theme.colors.textSecondary }]}>{attachment.size < 1024 * 1024
                    ? `${Math.ceil(attachment.size / 1024)} KB` : `${(attachment.size / (1024 * 1024)).toFixed(1)} MB`}</Text>
            </View>
            {loading ? <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                : <Ionicons name="open-outline" size={18} color={theme.colors.textSecondary} />}
        </Pressable>
        {error && <Text style={[styles.error, { color: theme.colors.textDestructive }]}>{t('sessionShare.attachmentUnavailable')}</Text>}
        {source && (attachment.kind === 'audio' || attachment.kind === 'video') && <MediaAttachmentPlayer
            uri={source.uri} headers={source.headers} title={attachment.name} kind={attachment.kind}
            mimeType={attachment.mimeType ?? (attachment.kind === 'video' ? 'video/mp4' : 'audio/mpeg')}
            isSourceCurrent={source.isCurrent} refreshSource={source.refreshSource} reuseKey={source.reuseKey} testID={`frozen-media-${attachment.id}`} autoPlay />}
    </View>;
}
const styles = StyleSheet.create(() => ({
    list: { gap: 8, width: '100%', alignSelf: 'center', paddingHorizontal: 16, marginBottom: 12 },
    attachment: { gap: 6 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderWidth: 1, borderRadius: 8 },
    details: { flex: 1, minWidth: 0 },
    name: { fontSize: 13 }, size: { fontSize: 12, marginTop: 3 }, error: { fontSize: 12 },
}));
