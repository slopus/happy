import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
    (globalThis as { __DEV__?: boolean }).__DEV__ = false;
});
const persistedValues = vi.hoisted(() => new Map<string, unknown>());
vi.mock('react-native-mmkv', () => ({ MMKV: class {
    getString(key: string) { return persistedValues.get(key); }
    getNumber(key: string) { return persistedValues.get(key); }
    getBoolean(key: string) { return persistedValues.get(key); }
    set(key: string, value: unknown) { persistedValues.set(key, value); }
    delete(key: string) { persistedValues.delete(key); }
} }));

vi.mock('react-native', () => ({
    Platform: { OS: 'web' },
}));

vi.mock('expo-modules-core', () => ({
    Platform: { OS: 'web' },
    requireNativeModule: () => ({}),
    requireOptionalNativeModule: () => ({}),
}));

vi.mock('expo-constants', () => ({
    default: { expoConfig: { extra: {} } },
}));

vi.mock('expo', () => ({}));

vi.mock('expo-secure-store', () => ({
    getItemAsync: vi.fn(),
    setItemAsync: vi.fn(),
    deleteItemAsync: vi.fn(),
}));

vi.mock('./sync', () => ({
    sync: {},
}));

vi.mock('@/modal', () => ({
    Modal: {},
}));

vi.mock('@/realtime/RealtimeSession', () => ({
    getCurrentRealtimeSessionId: () => null,
    getVoiceSession: () => null,
}));

vi.mock('@/components/tools/knownTools', () => ({
    isMutableTool: () => false,
}));

import { selectAllSessions, storage } from './storage';
import { normalizeRawMessage } from './typesRaw';

function makeSession(id: string, overrides: Record<string, unknown> = {}) {
    return {
        id,
        seq: 1,
        createdAt: 100,
        updatedAt: 200,
        active: true,
        activeAt: 200,
        metadata: { path: '/repo', host: 'mac', flavor: 'codex' },
        metadataVersion: 1,
        agentState: null,
        agentStateVersion: 0,
        thinking: false,
        thinkingAt: 0,
        ...overrides,
    };
}

describe('storage main-thread reference stability', () => {
    beforeEach(() => {
        persistedValues.clear();
        storage.setState({
            sessions: {},
            sessionsData: null,
            sessionListViewData: null,
            sessionMessages: {},
            isDataReady: false,
        });
    });

    it('keeps state.sessions reference unchanged in applyMessages when latestUsage, todos, mode, and thinking do not change', () => {
        storage.getState().applySessions([makeSession('s1')]);
        storage.getState().applyReady();

        // First message establishes latestUsage on reducerState and copies it to Session.
        const firstMsg = normalizeRawMessage('m1', null, 1000, {
            role: 'agent',
            content: {
                type: 'output',
                data: {
                    type: 'assistant',
                    uuid: 'u1',
                    message: {
                        role: 'assistant',
                        model: 'claude-sonnet-4-5',
                        content: [{ type: 'text', text: 'First answer' }],
                        usage: {
                            input_tokens: 100,
                            output_tokens: 20,
                            cache_creation_input_tokens: 0,
                            cache_read_input_tokens: 50,
                        },
                    },
                },
            },
        });
        expect(firstMsg).toBeTruthy();
        storage.getState().applyMessages('s1', [firstMsg!]);
        expect(storage.getState().sessions.s1.latestUsage?.inputTokens).toBe(100);

        const sessionsRefAfterUsage = storage.getState().sessions;
        const allSessionsBefore = selectAllSessions(storage.getState());

        // Subsequent message without usage/todos/plan/thinking changes must NOT clone state.sessions.
        const secondMsg = normalizeRawMessage('m2', null, 1010, {
            role: 'user',
            content: { type: 'text', text: 'Follow-up prompt' },
        });
        expect(secondMsg).toBeTruthy();
        storage.getState().applyMessages('s1', [secondMsg!]);

        expect(storage.getState().sessions).toBe(sessionsRefAfterUsage);
        expect(selectAllSessions(storage.getState())).toBe(allSessionsBefore);

        // When usage actually changes, state.sessions updates cleanly.
        const thirdMsg = normalizeRawMessage('m3', null, 1020, {
            role: 'agent',
            content: {
                type: 'output',
                data: {
                    type: 'assistant',
                    uuid: 'u3',
                    message: {
                        role: 'assistant',
                        model: 'claude-sonnet-4-5',
                        content: [{ type: 'text', text: 'Second answer' }],
                        usage: {
                            input_tokens: 180,
                            output_tokens: 45,
                            cache_creation_input_tokens: 0,
                            cache_read_input_tokens: 60,
                        },
                    },
                },
            },
        });
        expect(thirdMsg).toBeTruthy();
        storage.getState().applyMessages('s1', [thirdMsg!]);
        expect(storage.getState().sessions).not.toBe(sessionsRefAfterUsage);
        expect(storage.getState().sessions.s1.latestUsage?.inputTokens).toBe(180);
    });

    it('keeps state.sessionMessages reference unchanged in applySessions when no session is removed and agentStateVersion does not advance', () => {
        storage.getState().applySessions([makeSession('s1')]);
        const msg = normalizeRawMessage('m1', null, 1000, {
            role: 'user',
            content: { type: 'text', text: 'Hello' },
        });
        storage.getState().applyMessages('s1', [msg!]);

        const messagesRefBefore = storage.getState().sessionMessages;
        storage.getState().applySessions([makeSession('s1', { seq: 2, updatedAt: 250, activeAt: 250 })]);
        expect(storage.getState().sessionMessages).toBe(messagesRefBefore);

        // Advancing agentStateVersion with an agentState payload clones and updates sessionMessages.
        storage.getState().applySessions([makeSession('s1', {
            seq: 3,
            updatedAt: 300,
            agentState: { controlledByUser: false },
            agentStateVersion: 1,
        })]);
        expect(storage.getState().sessionMessages).not.toBe(messagesRefBefore);
    });

    it('memoizes selectAllSessions per state.sessions reference and preserves sort order', () => {
        storage.getState().applySessions([
            makeSession('older', { updatedAt: 100 }),
            makeSession('newer', { updatedAt: 300 }),
        ]);
        storage.getState().applyReady();

        const first = selectAllSessions(storage.getState());
        expect(first.map(s => s.id)).toEqual(['newer', 'older']);

        // Unrelated store updates keep state.sessions identical, returning the exact cached array.
        storage.getState().setRealtimeStatus('connected');
        const second = selectAllSessions(storage.getState());
        expect(second).toBe(first);

        // Updating sessions recomputes and updates sort order.
        storage.getState().applySessions([makeSession('older', { updatedAt: 500 })]);
        const third = selectAllSessions(storage.getState());
        expect(third).not.toBe(first);
        expect(third.map(s => s.id)).toEqual(['older', 'newer']);
    });
});
