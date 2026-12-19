import { describe, expect, it } from 'vitest';

import { getSessionForkSource } from './sessionFork';

describe('getSessionForkSource', () => {
    it('returns a Claude fork source when the session has a Claude session id', () => {
        expect(getSessionForkSource({
            id: 'happy-claude',
            metadata: {
                flavor: 'claude',
                machineId: 'machine-1',
                path: '/tmp/project',
                claudeSessionId: '93a9705e-bc6a-406d-8dce-8acc014dedbd',
            },
        } as any)).toEqual({
            kind: 'claude',
            sessionId: 'happy-claude',
            machineId: 'machine-1',
            directory: '/tmp/project',
            claudeSessionId: '93a9705e-bc6a-406d-8dce-8acc014dedbd',
        });
    });

    it('returns a Codex fork source when the session has a Codex thread id', () => {
        expect(getSessionForkSource({
            id: 'happy-codex',
            metadata: {
                flavor: 'codex',
                machineId: 'machine-1',
                path: '/tmp/project',
                codexThreadId: '019ccca5-726b-7c61-b914-16de27dfab6e',
            },
        } as any)).toEqual({
            kind: 'codex',
            sessionId: 'happy-codex',
            machineId: 'machine-1',
            directory: '/tmp/project',
            codexThreadId: '019ccca5-726b-7c61-b914-16de27dfab6e',
        });
    });

    it('returns null when required fork metadata is missing', () => {
        expect(getSessionForkSource({
            id: 'missing',
            metadata: {
                flavor: 'codex',
                machineId: 'machine-1',
                path: '/tmp/project',
            },
        } as any)).toBeNull();
    });

    it('does not reinterpret another Agent flavor as Claude continuation', () => {
        expect(getSessionForkSource({
            id: 'happy-opencode',
            metadata: {
                flavor: 'opencode',
                machineId: 'machine-1',
                path: '/tmp/project',
                claudeSessionId: '93a9705e-bc6a-406d-8dce-8acc014dedbd',
            },
        } as any)).toBeNull();
    });

    it('disables native Codex fork for Steward Bot sessions to prevent private memory leakage', () => {
        expect(getSessionForkSource({
            id: 'bot-codex',
            metadata: {
                flavor: 'codex',
                machineId: 'machine-1',
                path: '/tmp/project',
                codexThreadId: 'thread-bot',
                goalBoard: { featurePath: '/goals/project', stewardBot: true },
            },
        } as any)).toBeNull();
    });
});

for (const flavor of ['gemini', 'antigravity']) {
    it(`offers an independent portable fork for ${flavor} without a Claude or Codex id`, () => {
        expect(getSessionForkSource({ id: 'source', metadata: { flavor, machineId: 'machine', path: '/project' } } as any))
            .toEqual({ kind: flavor, sessionId: 'source', machineId: 'machine', directory: '/project' });
        expect(getSessionForkSource({ id: 'source', metadata: { flavor, path: '/project' } } as any)).toBeNull();
    });
}
