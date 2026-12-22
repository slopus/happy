import { randomUUID } from 'node:crypto';
import {
    DELEGATION_ABSOLUTE_MAX_VERSIONS,
    ReviewVerdictSchema,
    type DecisionGateAction,
    type DecisionGateReason,
    type DelegatedDecisionGate,
    type DelegatedDiffStats,
    type DelegationSeverityGate,
    type ReviewVerdict,
    type ReviewVerdictChecks,
    type ReviewVerdictFinding,
} from '@slopus/happy-wire';

const MAX_VERDICT_SCAN_CHARS = 65_536;
const FENCE_OPEN_RE = /^[ ]{0,3}(`{3,})[ \t]*([^\r\n]*?)[ \t]*$/;
const FENCE_CLOSE_RE = /^[ ]{0,3}(`{3,})[ \t]*$/;

export interface VerdictSeverityCounts {
    p0: number;
    p1: number;
    p2: number;
}

export type ParseReviewVerdictResult =
    | { status: 'valid'; verdict: ReviewVerdict }
    | { status: 'malformed'; reason: string }
    | { status: 'none' };

type ParseVerdictJsonOutcome =
    | { ok: true; verdict: ReviewVerdict }
    | { ok: false; reason: string; verdictAttempt: boolean };

function clipText(value: string, maxLength: number): string {
    const trimmed = value.trim();
    if (!trimmed) return '';
    if (trimmed.length <= maxLength) return trimmed;
    let end = maxLength;
    const lastCode = trimmed.charCodeAt(end - 1);
    if (lastCode >= 0xD800 && lastCode <= 0xDBFF) {
        end -= 1;
    }
    return trimmed.slice(0, end).trim();
}

function pickFirstText(record: Record<string, unknown>, keys: readonly string[], maxLength: number): string | undefined {
    for (const key of keys) {
        const value = record[key];
        if (typeof value === 'string') {
            const clipped = clipText(value, maxLength);
            if (clipped) return clipped;
        }
    }
    return undefined;
}

function normalizeCheckStatus(raw: unknown): 'pass' | 'fail' | 'skipped' | 'invalid' {
    if (typeof raw !== 'string') return 'invalid';
    const normalized = raw.trim().toLowerCase();
    if (normalized === 'pass' || normalized === 'passed') return 'pass';
    if (normalized === 'fail' || normalized === 'failed') return 'fail';
    if (normalized === 'skipped' || normalized === 'skip') return 'skipped';
    return 'invalid';
}

const KNOWN_CHECK_STATUS_KEYS = new Set(['build', 'typecheck', 'tests']);
const KNOWN_CHECK_SUMMARY_KEYS = new Set(['testSummary', 'test_summary', 'summary']);

function normalizeVerdictChecks(raw: unknown): { ok: true; checks?: ReviewVerdictChecks } | { ok: false; reason: string } {
    if (raw === undefined || raw === null) return { ok: true };
    if (typeof raw !== 'object' || Array.isArray(raw)) {
        return { ok: false, reason: 'checks must be an object' };
    }
    const rec = raw as Record<string, unknown>;
    const out: ReviewVerdictChecks = {};

    for (const [key, value] of Object.entries(rec)) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
            return { ok: false, reason: `forbidden checks key "${key}"` };
        }
        if (value === undefined || value === null) continue;

        if (KNOWN_CHECK_STATUS_KEYS.has(key)) {
            const status = normalizeCheckStatus(value);
            if (status === 'invalid') {
                return { ok: false, reason: `invalid status for checks.${key}` };
            }
            if (key === 'build') out.build = status;
            else if (key === 'typecheck') out.typecheck = status;
            else if (key === 'tests') out.tests = status;
            continue;
        }

        if (KNOWN_CHECK_SUMMARY_KEYS.has(key)) {
            if (typeof value !== 'string') {
                return { ok: false, reason: `checks.${key} must be a string` };
            }
            continue;
        }

        // Extra check keys (e.g. lint/security/e2e) may only be dropped when they explicitly pass;
        // skipped, failed, empty, or unknown extra checks fail closed so convergence gates are never bypassed.
        if (normalizeCheckStatus(value) !== 'pass') {
            return { ok: false, reason: `extra check "${key}" did not pass` };
        }
    }

    const testSummary = pickFirstText(rec, ['testSummary', 'test_summary', 'summary'], 200);
    if (testSummary) out.testSummary = testSummary;

    return Object.keys(out).length > 0 ? { ok: true, checks: out } : { ok: true };
}

function normalizeLineText(record: Record<string, unknown>): string | undefined {
    for (const candidate of [record.line, record.lines]) {
        if (typeof candidate === 'number' && Number.isFinite(candidate) && Math.trunc(candidate) > 0) {
            return String(Math.trunc(candidate));
        }
        if (typeof candidate === 'string') {
            const clipped = clipText(candidate, 40);
            if (clipped) return clipped;
        }
        if (Array.isArray(candidate) && candidate.length > 0) {
            const nums = candidate
                .filter((item): item is number => typeof item === 'number' && Number.isFinite(item) && Math.trunc(item) > 0)
                .map(item => Math.trunc(item));
            if (nums.length === candidate.length) {
                const formatted = nums.length === 2 ? `${nums[0]}-${nums[1]}` : nums.join(',');
                return clipText(formatted, 40) || undefined;
            }
        }
    }
    return undefined;
}

function evidenceContainsLocation(evidence: string, fileLoc: string): boolean {
    const escaped = fileLoc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const boundaryRe = new RegExp(`(?:^|[^0-9A-Za-z_./-])${escaped}(?![0-9A-Za-z_-])`);
    return boundaryRe.test(evidence);
}

function normalizeVerdictFinding(
    raw: unknown,
    usedIds: Set<string>,
    seqBySeverity: Record<ReviewVerdictFinding['severity'], number>,
): ReviewVerdictFinding | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const rec = raw as Record<string, unknown>;
    const severityRaw = typeof rec.severity === 'string' ? rec.severity.trim().toUpperCase() : '';
    if (severityRaw !== 'P0' && severityRaw !== 'P1' && severityRaw !== 'P2') return undefined;
    const severity = severityRaw as ReviewVerdictFinding['severity'];

    let id = pickFirstText(rec, ['id', 'findingId', 'finding_id'], 64);
    if (!id) {
        let candidateId: string;
        do {
            seqBySeverity[severity] += 1;
            candidateId = `${severity}-${seqBySeverity[severity]}`;
        } while (usedIds.has(candidateId));
        id = candidateId;
        usedIds.add(id);
    }

    const title = pickFirstText(
        rec,
        ['title', 'summary', 'heading', 'name', 'description', 'message', 'detail', 'details', 'reason', 'impact'],
        200,
    );
    const impact = pickFirstText(
        rec,
        ['impact', 'description', 'detail', 'details', 'message', 'reason', 'summary', 'heading', 'name', 'title'],
        600,
    ) ?? title;
    if (!title || !impact) return undefined;

    const file = pickFirstText(rec, ['file', 'path'], 300);
    const lineText = normalizeLineText(rec);
    const fileLoc = file
        ? (lineText && !file.endsWith(`:${lineText}`) ? `${file}:${lineText}` : file)
        : undefined;
    const explicitEvidence = pickFirstText(rec, ['evidence', 'location'], 600);
    const combinedEvidence = fileLoc && explicitEvidence
        ? (evidenceContainsLocation(explicitEvidence, fileLoc) ? explicitEvidence : `${fileLoc} — ${explicitEvidence}`)
        : (explicitEvidence ?? fileLoc);
    const evidence = combinedEvidence ? (clipText(combinedEvidence, 600) || undefined) : undefined;

    const suggestedFix = pickFirstText(rec, ['suggestedFix', 'suggested_fix', 'suggestion', 'fix', 'recommendation'], 600);
    const builderPosition = pickFirstText(rec, ['builderPosition', 'builder_position'], 600);

    return {
        id,
        severity,
        title,
        impact,
        ...(evidence ? { evidence } : {}),
        ...(suggestedFix ? { suggestedFix } : {}),
        ...(builderPosition ? { builderPosition } : {}),
    };
}

const KNOWN_TOP_LEVEL_KEYS = new Set([
    'decision',
    'summary',
    'findings',
    'issues',
    'checks',
    // Untrusted system-computed fields are explicitly ignored (recomputed by evaluateTaskConvergence).
    'effectiveDecision',
    'p2OnlyAutoApproved',
]);

const BENIGN_TOP_LEVEL_METADATA_KEYS = new Set([
    'reviewer',
    'model',
    'agent',
    'round',
    'version',
    'timestamp',
    'schemaVersion',
    'schema_version',
]);

function tryParseVerdictJson(raw: string, options: { allowOmittedFindings: boolean }): ParseVerdictJsonOutcome {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > MAX_VERDICT_SCAN_CHARS) {
        return { ok: false, reason: 'empty or oversized verdict payload', verdictAttempt: false };
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(trimmed);
    } catch {
        return { ok: false, reason: 'invalid JSON syntax', verdictAttempt: false };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, reason: 'verdict JSON must be an object', verdictAttempt: false };
    }
    const candidate = parsed as Record<string, unknown>;
    const verdictAttempt = typeof candidate.decision === 'string' && typeof candidate.summary === 'string';
    if (!verdictAttempt) {
        return { ok: false, reason: 'missing decision or summary string', verdictAttempt: false };
    }

    for (const [key, value] of Object.entries(candidate)) {
        if (KNOWN_TOP_LEVEL_KEYS.has(key)) continue;
        if (
            BENIGN_TOP_LEVEL_METADATA_KEYS.has(key)
            && (value === null || value === undefined || typeof value === 'string' || typeof value === 'number')
        ) {
            continue;
        }
        return { ok: false, reason: `unexpected top-level key "${key}"`, verdictAttempt: true };
    }

    if (
        candidate.findings !== undefined
        && candidate.issues !== undefined
        && candidate.issues !== null
        && (!Array.isArray(candidate.issues) || candidate.issues.length > 0)
    ) {
        // Fail closed rather than silently discarding findings placed under a sibling `issues` key.
        return { ok: false, reason: 'conflicting findings and issues fields', verdictAttempt: true };
    }

    const rawFindings = candidate.findings !== undefined ? candidate.findings : candidate.issues;
    let findings: ReviewVerdictFinding[];
    if (rawFindings === undefined || rawFindings === null) {
        if (!options.allowOmittedFindings) {
            return { ok: false, reason: 'missing findings array in generic json block', verdictAttempt: false };
        }
        findings = [];
    } else if (!Array.isArray(rawFindings)) {
        return { ok: false, reason: 'findings must be an array', verdictAttempt: true };
    } else {
        const usedIds = new Set<string>();
        for (const item of rawFindings) {
            if (item && typeof item === 'object' && !Array.isArray(item)) {
                const explicitId = pickFirstText(item as Record<string, unknown>, ['id', 'findingId', 'finding_id'], 64);
                if (explicitId) usedIds.add(explicitId);
            }
        }
        const seqBySeverity: Record<ReviewVerdictFinding['severity'], number> = { P0: 0, P1: 0, P2: 0 };
        findings = [];
        for (let index = 0; index < rawFindings.length; index += 1) {
            // Fail closed on any unparseable finding; never silently drop a malformed P0/P1 entry.
            const normalizedFinding = normalizeVerdictFinding(rawFindings[index], usedIds, seqBySeverity);
            if (!normalizedFinding) {
                return { ok: false, reason: `malformed finding at index ${index}`, verdictAttempt: true };
            }
            findings.push(normalizedFinding);
        }
    }

    const checksResult = normalizeVerdictChecks(candidate.checks);
    if (!checksResult.ok) {
        return { ok: false, reason: checksResult.reason, verdictAttempt: true };
    }

    // Intentionally omit untrusted `effectiveDecision` and `p2OnlyAutoApproved` from worker JSON;
    // convergence authority lives solely in `evaluateTaskConvergence`.
    const normalized: Record<string, unknown> = {
        decision: (candidate.decision as string).trim().toLowerCase().replace(/[\s_]+/g, '-'),
        summary: clipText(candidate.summary as string, 1500),
        findings,
    };
    if (checksResult.checks !== undefined) normalized.checks = checksResult.checks;

    const result = ReviewVerdictSchema.safeParse(normalized);
    if (!result.success) {
        return { ok: false, reason: 'verdict schema validation failed', verdictAttempt: true };
    }
    return { ok: true, verdict: result.data };
}

function extractFencedBlocks(tail: string): {
    pawsBlocks: string[];
    jsonBlocks: string[];
    unclosedPawsFence: boolean;
} {
    const pawsBlocks: string[] = [];
    const jsonBlocks: string[] = [];
    let openFence: { kind: 'paws' | 'json'; tickLen: number; lines: string[] } | null = null;

    for (const line of tail.split(/\r?\n/)) {
        if (openFence) {
            const closeMatch = FENCE_CLOSE_RE.exec(line);
            if (closeMatch && closeMatch[1].length >= openFence.tickLen) {
                const body = openFence.lines.join('\n');
                if (openFence.kind === 'paws') pawsBlocks.push(body);
                else jsonBlocks.push(body);
                openFence = null;
            } else {
                openFence.lines.push(line);
            }
            continue;
        }

        const openMatch = FENCE_OPEN_RE.exec(line);
        if (!openMatch) continue;
        const info = openMatch[2].toLowerCase().replace(/[ \t]+/g, ' ');
        if (info === 'paws-verdict' || info === 'paws-verdict json') {
            openFence = { kind: 'paws', tickLen: openMatch[1].length, lines: [] };
        } else if (info === 'json') {
            openFence = { kind: 'json', tickLen: openMatch[1].length, lines: [] };
        }
    }

    return {
        pawsBlocks,
        jsonBlocks,
        unclosedPawsFence: openFence?.kind === 'paws',
    };
}

/**
 * Extract the final structured ReviewVerdict block with explicit malformed-verdict classification.
 * When any ```paws-verdict fence is present, only the final block is evaluated and malformed/unclosed
 * blocks fail closed without falling back to earlier blocks or generic ```json fences.
 */
export function parseReviewVerdictResult(text: string | undefined): ParseReviewVerdictResult {
    if (!text) return { status: 'none' };
    const tail = text.length > MAX_VERDICT_SCAN_CHARS ? text.slice(-MAX_VERDICT_SCAN_CHARS) : text;
    const { pawsBlocks, jsonBlocks, unclosedPawsFence } = extractFencedBlocks(tail);

    if (unclosedPawsFence) {
        return { status: 'malformed', reason: 'unclosed paws-verdict fence' };
    }

    if (pawsBlocks.length > 0) {
        const outcome = tryParseVerdictJson(pawsBlocks[pawsBlocks.length - 1] ?? '', { allowOmittedFindings: true });
        return outcome.ok
            ? { status: 'valid', verdict: outcome.verdict }
            : { status: 'malformed', reason: outcome.reason };
    }

    for (let index = jsonBlocks.length - 1; index >= 0; index -= 1) {
        const outcome = tryParseVerdictJson(jsonBlocks[index] ?? '', { allowOmittedFindings: false });
        if (outcome.ok) return { status: 'valid', verdict: outcome.verdict };
        // If a ```json block clearly attempted a review verdict shape and failed validation,
        // stop instead of resurrecting an earlier ```json block.
        if (outcome.verdictAttempt) return { status: 'none' };
    }

    return { status: 'none' };
}

/**
 * Extract the last structured ReviewVerdict block from worker output.
 * Prefers ```paws-verdict fences and falls back to ```json blocks carrying a valid verdict shape.
 */
export function parseReviewVerdict(text: string | undefined): ReviewVerdict | undefined {
    const result = parseReviewVerdictResult(text);
    return result.status === 'valid' ? result.verdict : undefined;
}

export function countVerdictSeverities(verdict: ReviewVerdict | undefined): VerdictSeverityCounts {
    const counts: VerdictSeverityCounts = { p0: 0, p1: 0, p2: 0 };
    if (!verdict) return counts;
    for (const finding of verdict.findings) {
        if (finding.severity === 'P0') counts.p0 += 1;
        else if (finding.severity === 'P1') counts.p1 += 1;
        else counts.p2 += 1;
    }
    return counts;
}

export function isFindingBlocking(finding: ReviewVerdictFinding, severityGate: DelegationSeverityGate): boolean {
    if (severityGate === 'advisory-only') return false;
    if (severityGate === 'p0-only') return finding.severity === 'P0';
    return finding.severity === 'P0' || finding.severity === 'P1';
}

export function countBlockingFindings(verdict: ReviewVerdict | undefined, severityGate: DelegationSeverityGate): number {
    if (!verdict) return 0;
    return verdict.findings.filter(finding => isFindingBlocking(finding, severityGate)).length;
}

export function hasFailedChecks(checks: ReviewVerdictChecks | undefined): boolean {
    return checks?.build === 'fail' || checks?.typecheck === 'fail' || checks?.tests === 'fail';
}

export function hasSkippedChecks(checks: ReviewVerdictChecks | undefined): boolean {
    return checks?.build === 'skipped' || checks?.typecheck === 'skipped' || checks?.tests === 'skipped';
}

function chooseRecommendedAction(options: {
    counts: VerdictSeverityCounts;
    checksFailed: boolean;
    versionCount: number;
    reason: DecisionGateReason;
}): DecisionGateAction {
    if (options.reason === 'worker-blocked') {
        return options.versionCount < DELEGATION_ABSOLUTE_MAX_VERSIONS ? 'grant-revision' : 'cancel';
    }
    if (!options.checksFailed && options.counts.p0 === 0) {
        return 'accept';
    }
    return options.versionCount < DELEGATION_ABSOLUTE_MAX_VERSIONS ? 'grant-revision' : 'cancel';
}

function buildGateHeadline(options: {
    reason: DecisionGateReason;
    counts: VerdictSeverityCounts;
    checksFailed: boolean;
    versionCount: number;
    effectiveMaxVersions: number;
    diffStats?: DelegatedDiffStats;
    verdictSummary?: string;
}): string {
    const issueBits: string[] = [];
    if (options.counts.p0 > 0) issueBits.push(`${options.counts.p0} P0`);
    if (options.counts.p1 > 0) issueBits.push(`${options.counts.p1} P1`);
    if (options.checksFailed) issueBits.push('checks failed');
    const issueLabel = issueBits.length > 0 ? issueBits.join(', ') : 'unresolved feedback';

    switch (options.reason) {
        case 'bloat-warning':
            return `Code growth alert: ${options.diffStats?.bloatWarning ?? 'diff grew abnormally'}`.slice(0, 400);
        case 'oscillation-detected':
            return `Convergence stalled across consecutive rounds (${issueLabel}) at v${options.versionCount}/${options.effectiveMaxVersions}.`.slice(0, 400);
        case 'worker-blocked':
            return `Worker reported blocked: ${options.verdictSummary || issueLabel}`.slice(0, 400);
        case 'revision-limit-reached':
            return `Revision budget reached (v${options.versionCount}/${options.effectiveMaxVersions}) with ${issueLabel}.`.slice(0, 400);
    }
}

export function evaluateTaskConvergence(input: {
    verdict?: ReviewVerdict;
    malformedVerdictReason?: string;
    previousVerdicts: ReviewVerdict[];
    severityGate: DelegationSeverityGate;
    versionCount: number;
    effectiveMaxVersions: number;
    diffStats?: DelegatedDiffStats;
    now?: number;
    gateId?: string;
}): {
    normalizedVerdict?: ReviewVerdict;
    gate?: DelegatedDecisionGate;
} {
    const counts = countVerdictSeverities(input.verdict);
    const checksFailed = hasFailedChecks(input.verdict?.checks);
    const checksSkipped = hasSkippedChecks(input.verdict?.checks);
    const allBlockingFindings = (input.verdict?.findings ?? [])
        .filter(finding => isFindingBlocking(finding, input.severityGate))
        .sort((a, b) => (a.severity === 'P0' ? 0 : 1) - (b.severity === 'P0' ? 0 : 1));
    const blockingCount = allBlockingFindings.length;
    const blockingFindings = allBlockingFindings.slice(0, 10);
    const advisoryFindings = (input.verdict?.findings ?? [])
        .filter(finding => !isFindingBlocking(finding, input.severityGate))
        .slice(0, 20);
    const emptyRequestChanges = Boolean(
        input.verdict
        && input.verdict.decision === 'request-changes'
        && input.verdict.findings.length === 0,
    );
    const contradictoryApprove = Boolean(
        input.verdict
        && (input.verdict.decision === 'approve' || input.verdict.decision === 'approve-with-notes')
        && (blockingCount > 0 || checksFailed),
    );
    const skippedBlocksAutoApprove = Boolean(
        input.verdict
        && checksSkipped
        && input.verdict.decision === 'request-changes',
    );

    let normalizedVerdict: ReviewVerdict | undefined;
    if (input.verdict) {
        const { p2OnlyAutoApproved: _untrustedAutoApproved, effectiveDecision: _untrustedDecision, ...baseVerdict } = input.verdict;
        if (
            !checksFailed
            && !checksSkipped
            && !emptyRequestChanges
            && blockingCount === 0
            && input.verdict.decision !== 'blocked'
        ) {
            const effectiveDecision = advisoryFindings.length > 0 ? 'approve-with-notes' : 'approve';
            const p2OnlyAutoApproved = input.verdict.decision === 'request-changes' && advisoryFindings.length > 0;
            normalizedVerdict = {
                ...baseVerdict,
                effectiveDecision,
                ...(p2OnlyAutoApproved ? { p2OnlyAutoApproved: true } : {}),
            };
        } else if (checksSkipped && !checksFailed && blockingCount === 0 && (input.verdict.decision === 'approve' || input.verdict.decision === 'approve-with-notes')) {
            normalizedVerdict = {
                ...baseVerdict,
                effectiveDecision: 'approve-with-notes',
            };
        } else {
            normalizedVerdict = {
                ...baseVerdict,
                effectiveDecision: input.verdict.decision === 'blocked' ? 'blocked' : 'request-changes',
            };
        }
    }

    let reason: DecisionGateReason | undefined;
    let overrideSummary = normalizedVerdict?.summary;
    if (!normalizedVerdict && input.malformedVerdictReason) {
        reason = 'worker-blocked';
        overrideSummary = `Malformed paws-verdict block (${input.malformedVerdictReason})`;
    } else if (normalizedVerdict?.decision === 'blocked') {
        reason = 'worker-blocked';
    } else if (emptyRequestChanges) {
        reason = 'worker-blocked';
        overrideSummary = normalizedVerdict?.summary
            ? `Reviewer requested changes without findings: ${normalizedVerdict.summary}`
            : 'Reviewer requested changes without providing findings';
    } else if (input.diffStats?.bloatWarning) {
        reason = 'bloat-warning';
    } else if ((blockingCount > 0 || checksFailed || skippedBlocksAutoApprove) && input.versionCount >= input.effectiveMaxVersions) {
        reason = 'revision-limit-reached';
    } else if (blockingCount > 0 && input.previousVerdicts.length > 0) {
        const previous = input.previousVerdicts.at(-1);
        const prevBlocking = countBlockingFindings(previous, input.severityGate);
        if (prevBlocking > 0 && blockingCount >= prevBlocking) {
            reason = 'oscillation-detected';
        }
    }
    if (!reason && contradictoryApprove) {
        reason = 'worker-blocked';
        overrideSummary = normalizedVerdict?.summary
            ? `Contradictory approve verdict with blocking issues or failed checks: ${normalizedVerdict.summary}`
            : 'Contradictory approve verdict with blocking issues or failed checks';
    }

    if (!reason) {
        return { normalizedVerdict };
    }

    const recommendedAction = chooseRecommendedAction({
        counts,
        checksFailed,
        versionCount: input.versionCount,
        reason,
    });
    const gate: DelegatedDecisionGate = {
        gateId: input.gateId ?? `gate-${randomUUID()}`,
        reason,
        headline: buildGateHeadline({
            reason,
            counts,
            checksFailed,
            versionCount: input.versionCount,
            effectiveMaxVersions: input.effectiveMaxVersions,
            diffStats: input.diffStats,
            verdictSummary: overrideSummary,
        }),
        ...(normalizedVerdict?.checks ? { checks: normalizedVerdict.checks } : {}),
        ...(input.diffStats ? { diffStats: input.diffStats } : {}),
        blockingFindings,
        ...(advisoryFindings.length > 0 ? { advisoryFindings } : {}),
        recommendedAction,
        createdAt: input.now ?? Date.now(),
    };

    return { normalizedVerdict, gate };
}

export function buildBudgetExhaustedGate(input: {
    versionCount: number;
    effectiveMaxVersions: number;
    verdict?: ReviewVerdict;
    diffStats?: DelegatedDiffStats;
    severityGate: DelegationSeverityGate;
    now?: number;
    gateId?: string;
}): DelegatedDecisionGate {
    const counts = countVerdictSeverities(input.verdict);
    const checksFailed = hasFailedChecks(input.verdict?.checks);
    const blockingFindings = (input.verdict?.findings ?? [])
        .filter(finding => isFindingBlocking(finding, input.severityGate))
        .slice(0, 10);
    const advisoryFindings = (input.verdict?.findings ?? [])
        .filter(finding => !isFindingBlocking(finding, input.severityGate))
        .slice(0, 20);
    const recommendedAction = chooseRecommendedAction({
        counts,
        checksFailed,
        versionCount: input.versionCount,
        reason: 'revision-limit-reached',
    });
    return {
        gateId: input.gateId ?? `gate-${randomUUID()}`,
        reason: 'revision-limit-reached',
        headline: `Revision budget exhausted (v${input.versionCount}/${input.effectiveMaxVersions}). Review current output or grant +1 revision.`,
        ...(input.verdict?.checks ? { checks: input.verdict.checks } : {}),
        ...(input.diffStats ? { diffStats: input.diffStats } : {}),
        blockingFindings,
        ...(advisoryFindings.length > 0 ? { advisoryFindings } : {}),
        recommendedAction,
        createdAt: input.now ?? Date.now(),
    };
}
