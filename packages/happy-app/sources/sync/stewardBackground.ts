import type { DecryptedMessage } from './storageTypes';
import { createReducer, reducer } from './reducer/reducer';
import { normalizeRawMessage, type NormalizedMessage } from './typesRaw';
import { messageOptionKey } from './messageOptionResponses';
import { buildConversationSummary } from './stewardTurn';

/** Replay only the detached page. Require positive ownership even for AGY/Claude
 * text blocks that don't have a rendered streamKey. Never use a previous answer
 * for an empty turn or a partial page that raced the terminal event. */
export function backgroundSummary(rows: DecryptedMessage[], turnId: string, useWireIds: boolean) {
    const normalized: NormalizedMessage[] = [];
    const sources = new Map<string, { wire: string; turn?: string }>();
    let terminal = false;
    for (const row of rows) {
        const raw = row.content;
        const envelope = raw?.role === 'session' ? raw.content?.data
            : raw?.content?.type === 'session' ? raw.content.data : undefined;
        if (!envelope?.subagent && envelope?.ev?.t === 'turn-end') {
            terminal = envelope.turn === turnId && envelope.ev.status === 'completed';
        }
        const msg = normalizeRawMessage(row.id, row.localId, row.createdAt, raw);
        if (!msg) continue;
        normalized.push(msg);
        sources.set(msg.id, { wire: row.id, turn: envelope?.turn });
    }
    if (!terminal) return null;
    const state = createReducer();
    const projected = reducer(state, normalized, null).messages.sort((a, b) => b.createdAt - a.createdAt);
    let belongs = false;
    const summary = buildConversationSummary(projected, msg => {
        const realId = state.messages.get(msg.id)?.realID;
        const source = realId ? sources.get(realId) : null;
        belongs = source?.turn === turnId;
        const wire = useWireIds ? source?.wire : realId;
        // Session envelopes contain exactly one text block.
        const optionKey = messageOptionKey(msg, wire, 'text:0');
        return { stableTurnId: wire ? wire + ':text:0' : optionKey, optionKey };
    });
    return belongs ? summary : null;
}
