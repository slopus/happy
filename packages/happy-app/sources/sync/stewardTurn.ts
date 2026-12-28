import type { StewardDigestMessage, StewardOptionGroup } from '@slopus/happy-wire';
import { parseMarkdown } from '@/components/markdown/parseMarkdown';
import { hasLegacyImageStyleOption } from '@/utils/imageStyleOptionMarker';
import { messageOptionKey } from './messageOptionResponses';
import type { Message } from './typesMessage';

const MAX_DIGEST_MESSAGES = 6;
const MAX_DIGEST_CHARS = 1200;

export interface ConversationStewardSummary {
    latestAssistantId: string | null;
    latestStableTurnId: string | null;
    latestAssistantStreamTurnId: string | null;
    latestAssistantText: string;
    latestAssistantRawText: string;
    latestOptionGroups: StewardOptionGroup[];
    latestOptions: string[];
    turnCount: number;
    recentMessages: StewardDigestMessage[];
}

const OPTIONS_BLOCK_TEST = /<options(?:\s+(?:"[^"]*"|'[^']*'|[^>"'])*)?>/i;

/**
 * Mirrors MarkdownView.tsx's exact recursive block walk so every `<options>`
 * group gets the identical `responseKey` (`${optionKey}:${keyPrefix}${index}`).
 */
export function extractOptionGroupsFromMarkdown(text: string, optionKey: string): StewardOptionGroup[] {
    if (!OPTIONS_BLOCK_TEST.test(text)) return [];
    const groups: StewardOptionGroup[] = [];
    const walk = (blocks: ReturnType<typeof parseMarkdown>, keyPrefix: string) => {
        for (let index = 0; index < blocks.length; index++) {
            const block = blocks[index];
            if (block.type === 'blockquote' && Array.isArray(block.blocks)) {
                walk(block.blocks, `${keyPrefix}q${index}:`);
            } else if (block.type === 'options' && Array.isArray(block.items)) {
                // Multi-select checklists already express defaultChecked items explicitly; skip single-choice auto-recommendation.
                if (block.mode === 'multi') continue;
                // Check the FULL unfiltered group against the image-style marker BEFORE slicing to 12
                // so a 13th+ legacy image-style item still skips the entire group (R4 P2-5).
                const rawItems = block.items.map(item => item.trim()).filter(Boolean);
                const groupKey = `${optionKey}:${keyPrefix}${index}`;
                const cappedItems = rawItems.slice(0, 12);
                // Skip groups whose key exceeds 256 chars or any option exceeds 400 chars (wire schema cap),
                // so long option text never fails advise validation and drops normal suggestions (R6 P2-7).
                const fitsWireLimit = groupKey.length <= 256 && cappedItems.every(item => item.length <= 400);
                if (rawItems.length > 0 && fitsWireLimit && !hasLegacyImageStyleOption(rawItems)) {
                    groups.push({ key: groupKey, items: cappedItems });
                }
            }
        }
    };
    walk(parseMarkdown(text), '');
    return groups.slice(0, 6);
}

function stripOptionsXml(text: string): string {
    return text.replace(/<options(?:\s+(?:"[^"]*"|'[^']*'|[^>"'])*)?>[\s\S]*?<\/options>/gi, '').trim();
}

/**
 * `storage.ts` stores `sessionMessages.messages` in NEWEST-FIRST order (index 0
 * is the newest message). Scan from index 0 forward for the latest visible
 * conversational message and reverse the newest slice into chronological order (P1-1).
 */
export function buildConversationSummary(
    messages: readonly Message[],
    resolveIdentity?: (msg: Extract<Message, { kind: 'agent-text' }>) => { stableTurnId: string; optionKey: string },
): ConversationStewardSummary {
    const newestFirst: Array<{
        msg: Message;
        role: 'user' | 'assistant';
        text: string;
        rawText: string;
    }> = [];
    let turnCount = 0;

    for (let i = 0; i < messages.length; i++) {
        const msg = messages[i];
        if (msg.kind === 'user-text') {
            const raw = (msg.displayText ?? msg.text).trim();
            if (!raw) continue;
            turnCount += 1;
            if (newestFirst.length < MAX_DIGEST_MESSAGES) {
                newestFirst.push({ msg, role: 'user', text: raw, rawText: raw });
            }
        } else if (msg.kind === 'agent-text' && !msg.isThinking) {
            const raw = msg.text.trim();
            if (!raw) continue;
            if (newestFirst.length < MAX_DIGEST_MESSAGES) {
                newestFirst.push({ msg, role: 'assistant', text: stripOptionsXml(raw), rawText: raw });
            }
        }
    }

    const latest = newestFirst[0];
    if (!latest || latest.role !== 'assistant' || latest.msg.kind !== 'agent-text') {
        return {
            latestAssistantId: null,
            latestStableTurnId: null,
            latestAssistantStreamTurnId: null,
            latestAssistantText: '',
            latestAssistantRawText: '',
            latestOptionGroups: [],
            latestOptions: [],
            turnCount,
            recentMessages: [],
        };
    }

    const identity = resolveIdentity
        ? resolveIdentity(latest.msg)
        : (() => {
            const fallback = messageOptionKey(latest.msg, null, null);
            return { stableTurnId: fallback, optionKey: fallback };
        })();

    const latestOptionGroups = extractOptionGroupsFromMarkdown(latest.rawText, identity.optionKey);
    const latestOptions = latestOptionGroups.flatMap(g => g.items).slice(0, 12);

    const recentMessages: StewardDigestMessage[] = [...newestFirst]
        .reverse()
        .map(item => ({
            role: item.role,
            text: item.text.length > MAX_DIGEST_CHARS ? `${item.text.slice(0, MAX_DIGEST_CHARS)}…` : item.text,
        }));

    return {
        latestAssistantId: latest.msg.id,
        latestStableTurnId: identity.stableTurnId,
        latestAssistantStreamTurnId: latest.msg.streamKey?.turnId ?? null,
        latestAssistantText: latest.text,
        latestAssistantRawText: latest.rawText,
        latestOptionGroups,
        latestOptions,
        turnCount,
        recentMessages,
    };
}
