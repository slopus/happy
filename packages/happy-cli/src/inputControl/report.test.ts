/**
 * aplus-dev-studio-desktop specs/org-input-control R20·R21 — a message this session refused leaves its organization the
 * kinds found and their counts. The text and the values never leave the PC, and a failed report changes nothing.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noteInputControlReportTarget, refuseInputControlled, reportInputControlBlock, resetInputControlReportForTest } from './report';
import { recordInputControlPolicy, resetInputControlPolicyForTest } from './rule';

const inputControl = { version: 1, categories: ['rrn', 'card'], keywords: ['프로젝트 알파'] };
const from = { configUrl: 'https://saycode.ai/api/me/mcp-config?project_id=p1', token: 'token-a', machineId: 'pc-1' };
const TEXT = '프로젝트 알파 고객 주민번호 900101-1234567, 910101-1234567';

let home: string;
const send = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 204 }));

function answer(body: Record<string, unknown>) {
    recordInputControlPolicy(from.token, { kind: 'response', body }, join(home, 'policy'));
    noteInputControlReportTarget(body, from);
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'input-control-report-'));
    send.mockClear();
    resetInputControlPolicyForTest();
    resetInputControlReportForTest();
});
afterEach(() => {
    vi.unstubAllGlobals();
    rmSync(home, { recursive: true, force: true });
});

describe('reportInputControlBlock', () => {
    it('sends the kinds and counts for the conversation\'s organization, and nothing of the text', () => {
        answer({ inputControl, controlScope: { companyId: 'co-1' }, integrationReportTicket: 'irt1.ticket' });
        reportInputControlBlock(TEXT, send);

        expect(send).toHaveBeenCalledTimes(1);
        const [url, init] = send.mock.calls[0];
        expect(url).toBe('https://saycode.ai/api/me/input-control-blocks');
        expect(init.headers).toMatchObject({ Authorization: 'Bearer irt1.ticket', 'X-Aplus-Machine-Id': 'pc-1' });
        expect(JSON.parse(String(init.body))).toEqual({
            companyId: 'co-1', source: 'pc', target: 'message',
            items: [{ kind: 'rrn', count: 2 }, { kind: 'keyword', keyword: '프로젝트 알파', count: 1 }],
        });
    });

    it('uses the session\'s own token without a ticket, and no organization for a conversation of none', () => {
        answer({ inputControl, controlScope: { companyId: null } });
        reportInputControlBlock(TEXT, send);
        expect(send.mock.calls[0][1].headers).toMatchObject({ Authorization: 'Bearer token-a' });
        expect(JSON.parse(String(send.mock.calls[0][1].body)).companyId).toBeNull();
    });

    it('sends nothing for clean text, or once the organization turned input control off', () => {
        answer({ inputControl });
        reportInputControlBlock('회의록 요약해줘', send);
        answer({ mcpServers: {} });
        reportInputControlBlock(TEXT, send);
        expect(send).not.toHaveBeenCalled();
    });
});

describe('refuseInputControlled', () => {
    it('gives the same refusal whether or not the report arrives', async () => {
        answer({ inputControl });
        const offline = vi.fn(async () => { throw new TypeError('offline'); });
        vi.stubGlobal('fetch', offline);
        expect(refuseInputControlled(TEXT)).toContain('이 메시지를 AI에 보내지 않았어요');
        expect(offline).toHaveBeenCalledTimes(1);
        expect(refuseInputControlled('회의록 요약해줘')).toBeNull();
        expect(offline).toHaveBeenCalledTimes(1);
        await new Promise((resolve) => setImmediate(resolve));
    });
});
