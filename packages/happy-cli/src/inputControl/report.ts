/**
 * Tells the organization what its input control stopped in this session (aplus-dev-studio-desktop
 * specs/org-input-control R20·R21): the kinds found and how many, never the text, a found value or its masked form.
 *
 * An app checks before it sends, so what is refused here came another way: phone, messenger, automation, an earlier
 * app. It is sent in the background and nothing waits for it; a report that fails is lost, the refusal stands.
 */
import { INPUT_CONTROL_CATEGORIES, findInputControlMatches, type InputControlCategory } from '@slopus/happy-wire';
import { logger } from '@/ui/logger';
import { currentInputControlRule, inputControlRefusal } from './rule';

type BlockItem = { kind: InputControlCategory; count: number } | { kind: 'keyword'; keyword: string; count: number };
type ReportTarget = { url: string; bearer: string; machineId: string; companyId: string | null };
type Send = (url: string, init: RequestInit) => Promise<Response>;

let target: ReportTarget | null = null;

/**
 * Called with every mcp-config answer, beside the rule itself. On an organization's work PC the session's token is the
 * company account's, so the report carries the ticket naming the member (integrationPolicy/report); `controlScope`
 * names the conversation's organization.
 */
export function noteInputControlReportTarget(body: Record<string, unknown>, from: { configUrl: string; token: string; machineId: string }): void {
    if (body.inputControl === undefined) {
        target = null;
        return;
    }
    const companyId = (body.controlScope as { companyId?: unknown } | null | undefined)?.companyId;
    const ticket = body.integrationReportTicket;
    try {
        target = {
            url: new URL('/api/me/input-control-blocks', from.configUrl).toString(),
            bearer: typeof ticket === 'string' && ticket ? ticket : from.token,
            machineId: from.machineId,
            companyId: typeof companyId === 'string' && companyId ? companyId : null,
        };
    } catch {
        target = null;
    }
}

function summarize(text: string): BlockItem[] {
    const rule = currentInputControlRule();
    const groups = new Map<string, BlockItem>();
    for (const match of rule ? findInputControlMatches(text, rule) : []) {
        const key = match.kind === 'keyword' ? `keyword:${match.keyword}` : match.kind;
        const group = groups.get(key);
        if (group) group.count++;
        else groups.set(key, match.kind === 'keyword' ? { kind: 'keyword', keyword: match.keyword ?? '', count: 1 } : { kind: match.kind, count: 1 });
    }
    const order = (item: BlockItem) => item.kind === 'keyword' ? INPUT_CONTROL_CATEGORIES.length : INPUT_CONTROL_CATEGORIES.indexOf(item.kind);
    return [...groups.values()].sort((a, b) => order(a) - order(b));
}

/** Once for a message that was actually refused — not for a look at whether it would be (runClaude's title check, a deferred retry). */
export function reportInputControlBlock(text: string, send: Send = fetch): void {
    const report = target;
    const items = report ? summarize(text) : [];
    if (!report || !items.length) return;
    void send(report.url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${report.bearer}`, 'X-Aplus-Machine-Id': report.machineId, 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: report.companyId, source: 'pc', target: 'message', items }),
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
    }).then(
        (response) => { if (!response.ok) logger.debug(`[input-control] Block report refused: ${response.status}`); },
        () => { logger.debug('[input-control] Block report not sent'); },
    );
}

/** The refusal for text that ends here when it is refused (a steer, a side question, a Codex turn), reported as it is given. */
export function refuseInputControlled(text: string): string | null {
    const refusal = inputControlRefusal(text);
    if (refusal !== null) reportInputControlBlock(text);
    return refusal;
}

export function resetInputControlReportForTest(): void {
    target = null;
}
