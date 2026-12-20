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
const PAWS_VERDICT_FENCE = /```paws-verdict\s*([\s\S]*?)```/gi;
const JSON_FENCE = /```json\s*([\s\S]*?)```/gi;

export interface VerdictSeverityCounts {
    p0: number;
    p1: number;
    p2: number;
}

function tryParseVerdictJson(raw: string): ReviewVerdict | undefined {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > MAX_VERDICT_SCAN_CHARS) return undefined;
    let parsed: unknown;
    try {
        parsed = JSON.parse(trimmed);
    } catch {
        return undefined;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    const candidate = parsed as Record<string, unknown>;
    if (typeof candidate.decision !== 'string' || typeof candidate.summary !== 'string') return undefined;
    const normalized = {
        ...candidate,
        findings: Array.isArray(candidate.findings) ? candidate.findings : [],
    };
    const result = ReviewVerdictSchema.safeParse(normalized);
    return result.success ? result.data : undefined;
}

/**
 * Extract the last structured ReviewVerdict block from worker output.
 * Prefers ```paws-verdict fences and falls back to ```json blocks carrying a valid verdict shape.
 */
export function parseReviewVerdict(text: string | undefined): ReviewVerdict | undefined {
    if (!text) return undefined;
    const tail = text.length > MAX_VERDICT_SCAN_CHARS ? text.slice(-MAX_VERDICT_SCAN_CHARS) : text;

    const pawsMatches = [...tail.matchAll(PAWS_VERDICT_FENCE)];
    for (let index = pawsMatches.length - 1; index >= 0; index -= 1) {
        const parsed = tryParseVerdictJson(pawsMatches[index][1] ?? '');
        if (parsed) return parsed;
    }

    const jsonMatches = [...tail.matchAll(JSON_FENCE)];
    for (let index = jsonMatches.length - 1; index >= 0; index -= 1) {
        const parsed = tryParseVerdictJson(jsonMatches[index][1] ?? '');
        if (parsed) return parsed;
    }

    return undefined;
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
                ...input.verdict,
                effectiveDecision,
                ...(p2OnlyAutoApproved ? { p2OnlyAutoApproved: true } : {}),
            };
        } else if (checksSkipped && !checksFailed && blockingCount === 0 && (input.verdict.decision === 'approve' || input.verdict.decision === 'approve-with-notes')) {
            normalizedVerdict = {
                ...input.verdict,
                effectiveDecision: 'approve-with-notes',
            };
        } else {
            normalizedVerdict = {
                ...input.verdict,
                effectiveDecision: input.verdict.decision === 'blocked' ? 'blocked' : 'request-changes',
            };
        }
    }

    let reason: DecisionGateReason | undefined;
    let overrideSummary = normalizedVerdict?.summary;
    if (normalizedVerdict?.decision === 'blocked') {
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
