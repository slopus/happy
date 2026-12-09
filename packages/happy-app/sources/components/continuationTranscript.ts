import { groupMessagesForDisplay, type DisplayItem } from '@/hooks/useGroupedMessages';
import type { Metadata } from '@/sync/storageTypes';
import type { Message } from '@/sync/typesMessage';
import { getBrowserStepRuns, hideLinkedBrowserSteps } from './rightPanel/browserStepRunsModel';
import type { TranscriptReadingAdapter } from './transcriptReading';
import type { FrozenAttachmentReader } from '@/sync/frozenContextAttachments';

export type ContinuationSection = { id: string; metadata: Metadata | null; messages: Message[]; reading?: TranscriptReadingAdapter; attachments?: FrozenAttachmentReader };
export type ContextHandoffEndpoint = { label: string; agent?: string | null };
export type ScopedTranscriptItem = DisplayItem & {
    source?: { sessionId: string; metadata: Metadata | null; readOnly: boolean; reading?: TranscriptReadingAdapter; attachments?: FrozenAttachmentReader; browserRuns?: ReturnType<typeof getBrowserStepRuns> };
    continuationBoundary?: boolean;
    continuationWaiting?: boolean;
    handoffEndpoints?: { from: ContextHandoffEndpoint; to: ContextHandoffEndpoint };
};

/** Newest-first, keeping provider identities and grouping inside each session. */
export function composeContinuationItems(sections: ContinuationSection[], currentId: string,
    groupTools: boolean, currentTurnActive: boolean): ScopedTranscriptItem[] {
    return sections.flatMap(section => {
        const browserRuns = getBrowserStepRuns(section.messages);
        const source = { sessionId: section.id, metadata: section.metadata, readOnly: section.id !== currentId, reading: section.reading, attachments: section.attachments, browserRuns };
        const messages = hideLinkedBrowserSteps(section.messages, browserRuns);
        let displayed = groupMessagesForDisplay(messages, groupTools, { currentTurnActive: !source.readOnly && currentTurnActive });
        if (section.attachments) {
            const members = (item: DisplayItem) => item.type === 'message' ? [item.message] : item.messages;
            const represented = new Set(displayed.flatMap(members).map(message => message.id));
            // Empty historical text is normally invisible. Its manifest-owned
            // attachments still need a row, with the original identity/order.
            const missing = messages.filter(message => !represented.has(message.id) && section.attachments!.list(message.id).length > 0);
            if (missing.length) {
                const positions = new Map(messages.map((message, index) => [message.id, index]));
                const position = (item: DisplayItem) => Math.max(...members(item).map(message => positions.get(message.id) ?? -1));
                displayed = [...displayed, ...missing.map(message => ({ type: 'message' as const, id: message.id, message }))]
                    .sort((left, right) => position(left) - position(right));
            }
        }
        const items: ScopedTranscriptItem[] = displayed.map(item => ({
            ...item, id: JSON.stringify([section.id, item.id]), source,
        }));
        if (section.metadata?.continuationOfSessionId) {
            const id = JSON.stringify([section.id, 'continuation-boundary']);
            const previous = sections.find(previous => previous.id === section.metadata?.continuationOfSessionId);
            const endpoint = (metadata: Metadata | null | undefined): ContextHandoffEndpoint => {
                const code = metadata?.currentModelCode;
                return {
                    label: metadata?.models?.find(model => model.code === code)?.value.trim() || code || metadata?.flavor || '—',
                    agent: metadata?.flavor,
                };
            };
            items.push({ type: 'message', id, source, continuationBoundary: true, continuationWaiting: section.messages.length === 0,
                ...(section.metadata.conversationRootSessionId ? { handoffEndpoints: { from: endpoint(previous?.metadata), to: endpoint(section.metadata) } } : {}),
                message: { kind: 'agent-text', id, localId: null, createdAt: 0, text: '' } });
        }
        return items;
    });
}

/** Never join a newer section across an unloaded tail of an older session. */
export function visibleContinuationIds(ids: string[], windows: Record<string, { hasMoreNewer?: boolean } | undefined>): string[] {
    let start = 0;
    ids.forEach((id, index) => { if (windows[id]?.hasMoreNewer) start = index; });
    return ids.slice(start);
}
