import { describe, expect, it, vi } from 'vitest';
import {
    inferMessageOptionResponses,
    messageOptionKey,
    withMessageOptionResponse,
    withStewardBotOnboardingReceipt,
} from './messageOptionResponses';
import { updateEncryptedSessionMetadata } from './sessionMetadata';
import type { Message } from './typesMessage';
import type { Metadata } from './storageTypes';
const mocks = vi.hoisted(() => ({ emit: vi.fn() }));
vi.mock('./apiSocket', () => ({ apiSocket: { emitWithAck: mocks.emit } }));
const question = (id: string, createdAt: number) => ({ id, createdAt, kind: 'agent-text', text: 'Choose\n<options><option>A</option></options>' }) as Message;
const answer = (id: string, createdAt: number, text: string) => ({ id, createdAt, kind: 'user-text', text }) as Message;
const receipt = { status: 'answered' as const, answer: 'A', updatedAt: 10 };
describe('message option response history', () => {
    it('infers composer replies from either history order and leaves the unanswered question active', () => {
        const messages = [question('latest', 9), answer('reply2', 8, 'custom reply'), question('q2', 7), answer('reply1', 5, 'A'), question('q1', 3)];
        for (const input of [messages, [...messages].reverse()]) {
            const responses = inferMessageOptionResponses(input);
            expect(responses.get('q1')).toMatchObject({ status: 'answered', answer: 'A' });
            expect(responses.get('q2')).toMatchObject({ status: 'answered', answer: 'custom reply' });
            expect(responses.has('latest')).toBe(false);
        }
    });
    it('uses stable wire/block identity when reducer IDs and streaming text change', () => {
        const first = { text: 'partial', createdAt: 1 };
        const replay = { text: 'final', createdAt: 2 };
        expect(messageOptionKey(first, 'wire', 'text:0')).toBe(messageOptionKey(replay, 'wire', 'text:0'));
        expect(messageOptionKey(first, 'wire', 'text:1')).not.toBe(messageOptionKey(first, 'wire', 'text:0'));
        expect(messageOptionKey(first)).toBe(messageOptionKey({ ...first }));
        expect(messageOptionKey(first)).not.toBe(messageOptionKey({ ...first, text: 'other' }));
    });
    it('preserves the first recorded decision and unrelated metadata through a CAS conflict', async () => {
        mocks.emit.mockReset();
        const initial = { path: '/fixture', host: 'synthetic' } as Metadata;
        const concurrent = { ...initial, name: 'new title', messageOptionResponses: { other: receipt } };
        mocks.emit.mockResolvedValueOnce({ result: 'version-mismatch', version: 2, metadata: JSON.stringify(concurrent) });
        mocks.emit.mockImplementationOnce(async (_event, payload) => ({ result: 'success', version: 3, metadata: payload.metadata }));
        const crypto = { encryptRaw: async (v: unknown) => JSON.stringify(v), decryptRaw: async (v: string) => JSON.parse(v) } as any;
        const result = await updateEncryptedSessionMetadata('s', initial, 1, crypto, value => withMessageOptionResponse(value, 'q', receipt));
        expect(result.metadata).toMatchObject({ name: 'new title', messageOptionResponses: { other: receipt, q: receipt } });
        expect(withMessageOptionResponse(result.metadata, 'q', { status: 'dismissed', updatedAt: 11 })).toBe(result.metadata);
    });

    it('infers responses for multi-select <options mode="multi"> blocks and preserves selectedAnswers', () => {
        const multiQuestion = {
            id: 'q-multi',
            createdAt: 10,
            kind: 'agent-text',
            text: '选择要清理的项目：\n<options mode="multi">\n<option checked>旧缓存</option>\n<option>运行镜像</option>\n</options>',
        } as Message;
        const reply = answer('r-multi', 12, '已确认勾选（1 项）：\n- 旧缓存');
        const responses = inferMessageOptionResponses([reply, multiQuestion]);
        expect(responses.get('q-multi')).toMatchObject({ status: 'answered', answer: '已确认勾选（1 项）：\n- 旧缓存' });

        const meta = withMessageOptionResponse({} as Metadata, 'k-multi', {
            status: 'answered',
            answer: '已确认勾选（1 项）：\n- 旧缓存',
            selectedAnswers: ['旧缓存'],
            updatedAt: 12,
        });
        expect(meta.messageOptionResponses?.['k-multi']?.selectedAnswers).toEqual(['旧缓存']);
    });

    it('records Steward Bot onboarding receipts idempotently without replaying same version', () => {
        const first = { botId: 'visual-creator', version: 1, status: 'triggered' as const, triggeredAt: 100 };
        const meta1 = withStewardBotOnboardingReceipt({} as Metadata, first);
        expect(meta1.stewardBotOnboarding).toEqual(first);

        // Same botId + version must return identical metadata reference (no-op CAS).
        const meta2 = withStewardBotOnboardingReceipt(meta1, { ...first, triggeredAt: 200 });
        expect(meta2).toBe(meta1);

        // Upgrading triggered -> completed is allowed, but completed cannot regress to triggered.
        const meta3 = withStewardBotOnboardingReceipt(meta1, { ...first, status: 'completed', triggeredAt: 300 });
        expect(meta3.stewardBotOnboarding?.status).toBe('completed');
        expect(withStewardBotOnboardingReceipt(meta3, { ...first, triggeredAt: 400 })).toBe(meta3);

        // Higher onboarding version cleanly replaces an older receipt.
        const meta4 = withStewardBotOnboardingReceipt(meta3, { ...first, version: 2, triggeredAt: 500 });
        expect(meta4.stewardBotOnboarding?.version).toBe(2);
    });

    it('omits selectedAnswers when >32 items are checked so MetadataSchema never fails on reload', () => {
        const manyItems = Array.from({ length: 40 }, (_, i) => `Item ${i + 1}`);
        const answerText = `Confirmed selection (40):\n${manyItems.map(item => `- ${item}`).join('\n')}`;
        const meta = withMessageOptionResponse({} as Metadata, 'k-big', {
            status: 'answered',
            answer: answerText,
            selectedAnswers: manyItems,
            updatedAt: 99,
        });
        expect(meta.messageOptionResponses?.['k-big']?.answer).toBe(answerText);
        expect(meta.messageOptionResponses?.['k-big']?.selectedAnswers).toBeUndefined();
    });
});
