import { describe, expect, it } from 'vitest';
import type { PrWatchSnapshot } from '@slopus/happy-wire';
import type { Message } from './typesMessage';
import {
    detectLatestPrFromMessages,
    extractGithubPrUrlsFromText,
    shouldSuggestPrWatch,
} from './prWatchDetect';

function makeAgentText(id: string, createdAt: number, text: string, isThinking = false): Message {
    return {
        kind: 'agent-text',
        id,
        localId: null,
        createdAt,
        text,
        ...(isThinking ? { isThinking: true } : {}),
    };
}

function makeToolCall(id: string, createdAt: number, result: unknown): Message {
    return {
        kind: 'tool-call',
        id,
        localId: null,
        createdAt,
        tool: {
            name: 'run_command',
            state: 'completed',
            input: { cmd: 'gh pr create' },
            createdAt,
            startedAt: createdAt,
            completedAt: createdAt + 10,
            description: null,
            result,
        },
        children: [],
    };
}

function makeWatch(overrides: Partial<PrWatchSnapshot> = {}): PrWatchSnapshot {
    return {
        sessionId: 's1',
        repo: 'wangjs-jacky/happy',
        prNumber: 1167,
        prUrl: 'https://github.com/wangjs-jacky/happy/pull/1167',
        title: 'feat: test',
        headSha: 'abc1234567890',
        baseRef: 'main',
        isDraft: false,
        mergeable: 'MERGEABLE',
        state: 'watching',
        watchMode: 'event-stream',
        checks: { total: 5, passed: 3, failed: 0, pending: 2, cancelled: 0 },
        failedChecks: [],
        fixRound: 0,
        maxFixRounds: 2,
        autoFixCi: true,
        updatedAt: 5000,
        ...overrides,
    };
}

describe('prWatchDetect', () => {
    it('extracts canonical PR URLs from markdown links, prose, and trailing punctuation', () => {
        const found = extractGithubPrUrlsFromText(
            '先看旧的 [PR #1163](https://github.com/wangjs-jacky/happy/pull/1163/checks)，最新是 https://github.com/wangjs-jacky/happy/pull/1167。',
        );
        expect(found.map(item => item.canonicalUrl)).toEqual([
            'https://github.com/wangjs-jacky/happy/pull/1163',
            'https://github.com/wangjs-jacky/happy/pull/1167',
        ]);
    });

    it('picks the newest PR URL across newest-first and oldest-first message lists and skips thinking blocks', () => {
        const oldestFirst: Message[] = [
            makeToolCall('t1', 100, { output: 'https://github.com/wangjs-jacky/happy/pull/1163\n' }),
            makeAgentText('a1', 200, 'PR 已创建：https://github.com/wangjs-jacky/happy/pull/1167'),
            makeAgentText('a2', 300, 'thinking about https://github.com/wangjs-jacky/happy/pull/9999', true),
        ];
        const newestFirst = [...oldestFirst].reverse();
        expect(detectLatestPrFromMessages(newestFirst)?.prNumber).toBe(1167);
        expect(detectLatestPrFromMessages(oldestFirst)?.prNumber).toBe(1167);
    });

    it('detects PR URL from tool output when assistant reply only mentions #number', () => {
        const newestFirst: Message[] = [
            makeAgentText('a2', 200, 'PR #1168 已建好，请查收。'),
            makeToolCall('t1', 100, { rawOutput: { output: 'Created PR:\nhttps://github.com/wangjs-jacky/happy/pull/1168\n' } }),
        ];
        expect(detectLatestPrFromMessages(newestFirst)?.canonicalUrl).toBe('https://github.com/wangjs-jacky/happy/pull/1168');
    });

    it('suggests watching only when no live PR watch is active and allows a new PR after an older one merges', () => {
        const pr1167 = extractGithubPrUrlsFromText('https://github.com/wangjs-jacky/happy/pull/1167')[0];
        const pr1168 = extractGithubPrUrlsFromText('https://github.com/wangjs-jacky/happy/pull/1168')[0];

        expect(shouldSuggestPrWatch(pr1167, null)).toEqual(pr1167);
        expect(shouldSuggestPrWatch(pr1167, null, ['https://github.com/WangJS-Jacky/HAPPY/pull/1167'])).toBeNull();
        expect(shouldSuggestPrWatch(pr1168, makeWatch({ state: 'watching' }))).toBeNull();
        expect(shouldSuggestPrWatch(pr1167, makeWatch({ state: 'merged', prNumber: 1167 }))).toBeNull();
        expect(shouldSuggestPrWatch(pr1168, makeWatch({ state: 'merged', prNumber: 1167 }))).toEqual(pr1168);
    });

    it('rejects partial PR numbers, skips Read/Grep file tool noise, and prefers tool result over tool input', () => {
        expect(extractGithubPrUrlsFromText('bad link https://github.com/wangjs-jacky/happy/pull/123abc')).toEqual([]);
        const readNoise: Message = {
            kind: 'tool-call',
            id: 'r1',
            localId: null,
            createdAt: 500,
            tool: {
                name: 'read_file',
                state: 'completed',
                input: { Path: '/repo/README.md' },
                createdAt: 500,
                startedAt: 500,
                completedAt: 501,
                description: null,
                result: 'Example PR: https://github.com/wangjs-jacky/happy/pull/999',
            },
            children: [],
        };
        expect(detectLatestPrFromMessages([readNoise])).toBeNull();

        const ghCall: Message = {
            kind: 'tool-call',
            id: 'g1',
            localId: null,
            createdAt: 600,
            tool: {
                name: 'run_command',
                state: 'completed',
                input: { cmd: 'gh pr create --body "supersedes https://github.com/wangjs-jacky/happy/pull/1160"' },
                createdAt: 600,
                startedAt: 600,
                completedAt: 601,
                description: null,
                result: { output: 'https://github.com/wangjs-jacky/happy/pull/1170\n' },
            },
            children: [],
        };
        expect(detectLatestPrFromMessages([ghCall])?.prNumber).toBe(1170);
    });
});
