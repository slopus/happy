import { describe, expect, it } from 'vitest';
import type { Message } from '@/sync/typesMessage';
import {
    buildDirectMessageForkOptions,
    getAgentMessageForkTargets,
    getUserMessageForkRewindPointId,
    resolveCodexMessageForkRewindPointId,
    resolveInitialForkRewindPointId,
} from './messageForkPoint';

describe('getAgentMessageForkTargets', () => {
    it('cuts before the next question without copying that question or its old answer', () => {
        const messages = [
            { kind: 'agent-text', id: 'answer-2', localId: null, createdAt: 4, text: 'Discard answer' },
            { kind: 'user-text', id: 'question-2', localId: null, createdAt: 3, text: 'Discard question', codexItemId: 'item-2' },
            { kind: 'agent-text', id: 'answer-1', localId: null, createdAt: 2, text: 'Keep answer' },
            { kind: 'user-text', id: 'question-1', localId: null, createdAt: 1, text: 'Keep question', codexItemId: 'item-1' },
        ] as Message[];
        const target = getAgentMessageForkTargets(messages, { flavor: 'codex' }).get('answer-1')!;
        expect(target).toMatchObject({ messageId: 'answer-1', messageText: 'Discard question',
            rewindPointId: 'item-2', messageCreatedAt: 3, excludeSelectedPrompt: true });
        expect(buildDirectMessageForkOptions('codex', target)).toEqual({ cutBeforeItemId: 'item-2', forkedFromMessageId: 'answer-1' });
    });
    it('uses the next question boundary, retaining the owning turn only at the end', () => {
        const messages: Message[] = [
            {
                kind: 'agent-text',
                id: 'agent-new',
                localId: null,
                createdAt: 6,
                text: 'New response',
            },
            {
                kind: 'tool-call',
                id: 'tool-new',
                localId: null,
                createdAt: 5,
                tool: {
                    name: 'Bash',
                    state: 'completed',
                    input: {},
                    createdAt: 5,
                    startedAt: 5,
                    completedAt: 5,
                    description: null,
                },
                children: [],
            },
            {
                kind: 'user-text',
                id: 'user-new',
                localId: null,
                createdAt: 4,
                text: 'New prompt',
                codexItemId: 'codex-user-new',
            },
            {
                kind: 'agent-text',
                id: 'agent-old',
                localId: null,
                createdAt: 3,
                text: 'Old response',
            },
            {
                kind: 'agent-text',
                id: 'thinking-old',
                localId: null,
                createdAt: 2,
                text: 'Hidden reasoning',
                isThinking: true,
            },
            {
                kind: 'user-text',
                id: 'user-old',
                localId: null,
                createdAt: 1,
                text: 'Old prompt',
                codexItemId: 'codex-user-old',
            },
        ];

        const targets = getAgentMessageForkTargets(messages, { flavor: 'codex' });

        expect(targets.get('agent-new')).toEqual({
            messageId: 'agent-new',
            messageText: 'New prompt',
            messageCreatedAt: 4,
            rewindPointId: 'codex-user-new',
        });
        expect(targets.get('agent-old')).toEqual({
            messageId: 'agent-old',
            messageText: 'New prompt',
            messageCreatedAt: 4,
            rewindPointId: 'codex-user-new',
            excludeSelectedPrompt: true,
        });
        expect(targets.has('thinking-old')).toBe(false);
    });

    it('resolves a missing next-question id instead of falling back to the earlier turn', () => {
        const messages: Message[] = [
            { kind: 'user-text', id: 'next', localId: null, createdAt: 3, text: 'Next question' },
            { kind: 'agent-text', id: 'answer', localId: null, createdAt: 2, text: 'Answer' },
            { kind: 'user-text', id: 'first', localId: null, createdAt: 1, text: 'First question', codexItemId: 'first-item' },
        ];
        expect(getAgentMessageForkTargets(messages, { flavor: 'codex' }).has('answer')).toBe(false);
        expect(getAgentMessageForkTargets(messages, { flavor: 'codex', allowMissingRewindPoint: true }).get('answer'))
            .toEqual({ messageId: 'answer', messageText: 'Next question', messageCreatedAt: 3,
                rewindPointId: undefined, excludeSelectedPrompt: true });
    });

    it('does not offer a fork target for agent text before the first user prompt', () => {
        const messages: Message[] = [{
            kind: 'agent-text',
            id: 'agent-only',
            localId: null,
            createdAt: 1,
            text: 'Startup message',
        }];

        expect(getAgentMessageForkTargets(messages).size).toBe(0);
    });

    it('does not expose an ambiguous Claude response when the owning prompt has no uuid', () => {
        const messages: Message[] = [
            {
                kind: 'agent-text',
                id: 'agent-new',
                localId: null,
                createdAt: 4,
                text: 'New response',
            },
            {
                kind: 'user-text',
                id: 'user-new',
                localId: null,
                createdAt: 3,
                text: 'continue',
                claudeUuid: 'claude-user-new',
            },
            {
                kind: 'agent-text',
                id: 'agent-old',
                localId: null,
                createdAt: 2,
                text: 'Old response',
            },
            {
                kind: 'user-text',
                id: 'user-old',
                localId: null,
                createdAt: 1,
                text: 'continue',
            },
        ];

        const targets = getAgentMessageForkTargets(messages, { flavor: 'claude' });

        expect(targets.has('agent-old')).toBe(false);
        expect(targets.get('agent-new')?.rewindPointId).toBe('claude-user-new');
    });

    it('allows Codex live responses to fall back when the item id has not arrived yet', () => {
        const messages: Message[] = [
            {
                kind: 'agent-text',
                id: 'agent-live',
                localId: null,
                createdAt: 2,
                text: 'Live response',
            },
            {
                kind: 'user-text',
                id: 'user-live',
                localId: null,
                createdAt: 1,
                text: 'Live prompt',
            },
        ];

        expect(getAgentMessageForkTargets(messages, {
            flavor: 'codex',
            allowMissingRewindPoint: true,
        }).get('agent-live'))
            .toEqual({
                messageId: 'agent-live',
                messageText: 'Live prompt',
                messageCreatedAt: 1,
                rewindPointId: undefined,
            });
    });

    it('uses only the provider id for the active session flavor', () => {
        const message = {
            claudeUuid: 'claude-turn',
            codexItemId: 'codex-turn',
        };

        expect(getUserMessageForkRewindPointId(message, 'codex')).toBe('codex-turn');
        expect(getUserMessageForkRewindPointId(message, 'claude')).toBe('claude-turn');
        expect(getUserMessageForkRewindPointId({ claudeUuid: 'claude-only' }, 'codex')).toBeUndefined();
        expect(getUserMessageForkRewindPointId({ codexItemId: 'codex-only' }, 'claude')).toBeUndefined();
    });
});

describe('resolveCodexMessageForkRewindPointId', () => {
    const points = [
        { itemId: 'turn-1', text: 'continue', timestamp: 10_000 },
        { itemId: 'turn-2', text: 'continue', timestamp: 20_000 },
    ];

    it('uses an existing provider id without guessing', () => {
        expect(resolveCodexMessageForkRewindPointId(points, {
            messageText: 'continue',
            messageCreatedAt: 20_100,
            rewindPointId: 'turn-1',
        })).toBe('turn-1');
    });

    it('resolves repeated live prompt text to the clicked turn by timestamp', () => {
        expect(resolveCodexMessageForkRewindPointId(points, {
            messageText: ' continue ',
            messageCreatedAt: 19_900,
            rewindPointId: undefined,
        })).toBe('turn-2');
    });

    it('uses the nearest timestamp when Codex wrapped the visible prompt with an internal prefix', () => {
        expect(resolveCodexMessageForkRewindPointId([
            { itemId: 'turn-1', text: 'internal prompt\n\nFirst request', timestamp: 10_000 },
            { itemId: 'turn-2', text: 'internal prompt\n\nSecond request', timestamp: 20_000 },
        ], {
            messageText: 'Second request',
            messageCreatedAt: 20_100,
            rewindPointId: undefined,
        })).toBe('turn-2');
    });

    it('requires even a unique exact-text match to be within the freshness window', () => {
        expect(resolveCodexMessageForkRewindPointId([
            { itemId: 'stale-turn', text: 'unique prompt', timestamp: 10_000 },
        ], {
            messageText: 'unique prompt',
            messageCreatedAt: 900_000,
            rewindPointId: undefined,
        })).toBeNull();
    });

    it('does not guess a nearby historical turn when the current live turn is missing', () => {
        expect(resolveCodexMessageForkRewindPointId([
            { itemId: 'historical-turn', text: 'previous prompt', timestamp: 19_900 },
        ], {
            messageText: 'current prompt',
            messageCreatedAt: 20_000,
            rewindPointId: undefined,
        })).toBeNull();
    });

    it('refuses an ambiguous or stale timestamp instead of forking the wrong turn', () => {
        expect(resolveCodexMessageForkRewindPointId(points, {
            messageText: 'continue',
            messageCreatedAt: 15_000,
            rewindPointId: undefined,
        })).toBeNull();
        expect(resolveCodexMessageForkRewindPointId(points, {
            messageText: 'different prompt',
            messageCreatedAt: 900_000,
            rewindPointId: undefined,
        })).toBeNull();
    });

    it('does not treat an empty visible prompt as a wrapped match', () => {
        expect(resolveCodexMessageForkRewindPointId(points, {
            messageText: '   ',
            messageCreatedAt: 20_000,
            rewindPointId: undefined,
        })).toBeNull();
    });
});

describe('resolveInitialForkRewindPointId', () => {
    const repeatedPoints = [
        { id: 'new-point', text: 'continue' },
        { id: 'old-point', text: 'continue' },
    ];

    it('does not fall back to duplicate text when a provider id was supplied but is missing', () => {
        expect(resolveInitialForkRewindPointId(
            repeatedPoints,
            'missing-old-point',
            'continue',
            true,
        )).toBeNull();
    });

    it('only uses text fallback when the caller explicitly allows it without an id', () => {
        expect(resolveInitialForkRewindPointId(repeatedPoints, undefined, 'continue', false)).toBeNull();
        expect(resolveInitialForkRewindPointId(repeatedPoints, undefined, ' continue ', true)).toBe('new-point');
    });
});

describe('buildDirectMessageForkOptions', () => {
    it('forks a Codex agent response from its owning turn without another selection step', () => {
        expect(buildDirectMessageForkOptions('codex', {
            messageId: 'agent-turn-2',
            rewindPointId: 'codex-user-turn-2',
            retainSelectedTurn: true,
        })).toEqual({
            cutAfterItemId: 'codex-user-turn-2',
            forkedFromMessageId: 'agent-turn-2',
            retainSelectedTurn: true,
        });
    });

    it('does not guess a turn when the provider rewind id is unavailable', () => {
        expect(buildDirectMessageForkOptions('codex', {
            messageId: 'agent-turn-2',
            rewindPointId: undefined,
            retainSelectedTurn: true,
        })).toBeNull();
    });

    it('uses the owning Claude turn id directly', () => {
        expect(buildDirectMessageForkOptions('claude', {
            messageId: 'agent-turn-2',
            rewindPointId: 'claude-user-turn-2',
            retainSelectedTurn: true,
        })).toEqual({
            cutAfterUuid: 'claude-user-turn-2',
            forkedFromMessageId: 'agent-turn-2',
        });
    });
});

for (const flavor of ['gemini', 'antigravity'] as const) {
    it(`${flavor} response forks select the exact visible response without provider rewind ids`, () => {
        const messages = [
            { kind: 'agent-text', id: 'answer-later', localId: null, createdAt: 5, text: 'Later same-turn answer' },
            { kind: 'agent-text', id: 'answer-selected', localId: null, createdAt: 3, text: 'Selected answer' },
            { kind: 'agent-text', id: 'reasoning', localId: null, createdAt: 2, text: 'Private', isThinking: true },
            { kind: 'user-text', id: 'question', localId: null, createdAt: 1, text: 'Question' },
        ] as Message[];
        const targets = getAgentMessageForkTargets(messages, { flavor });
        expect(targets.get('answer-selected')).toEqual({ messageId: 'answer-selected', messageText: 'Question', messageCreatedAt: 1, rewindPointId: undefined });
        expect(targets.has('reasoning')).toBe(false);
        expect(buildDirectMessageForkOptions(flavor, { ...targets.get('answer-selected')!, retainSelectedTurn: true }))
            .toEqual({ cutAfterMessageId: 'answer-selected', forkedFromMessageId: 'answer-selected', retainSelectedTurn: true });
    });
    it(`${flavor} user forks use their own message id rather than another provider's id`, () => {
        expect(getUserMessageForkRewindPointId({ id: 'question', claudeUuid: 'wrong-claude', codexItemId: 'wrong-codex' }, flavor)).toBe('question');
        expect(buildDirectMessageForkOptions(flavor, { messageId: 'question', rewindPointId: 'question' }))
            .toEqual({ cutAfterMessageId: 'question', forkedFromMessageId: 'question', retainSelectedTurn: undefined });
    });
}

it('offers a portable response fork when its user prompt is outside the loaded history window', () => {
    expect(getAgentMessageForkTargets([{ kind: 'agent-text', id: 'paged-response', localId: null, createdAt: 10, text: 'Visible response' }], { flavor: 'antigravity' }).get('paged-response'))
        .toEqual({ messageId: 'paged-response', messageText: 'Visible response', messageCreatedAt: 10, rewindPointId: undefined });
});
