import { describe, expect, it } from 'vitest';
import {
    countBlockingFindings,
    countVerdictSeverities,
    evaluateTaskConvergence,
    parseReviewVerdict,
} from './verdict';

describe('delegation review verdict parsing and convergence', () => {
    it('extracts the last paws-verdict block and falls back safely on malformed input', () => {
        const text = [
            'Reviewed the changes.',
            '```paws-verdict',
            JSON.stringify({
                decision: 'request-changes',
                summary: 'One P1 remaining',
                checks: { build: 'pass', typecheck: 'pass', tests: 'pass', testSummary: '42/42 passed' },
                findings: [{ id: 'P1-1', severity: 'P1', title: 'Reconnect dedupe', impact: 'Duplicate card on flaky reconnect' }],
            }),
            '```',
        ].join('\n');

        const parsed = parseReviewVerdict(text);
        expect(parsed).toMatchObject({ decision: 'request-changes', summary: 'One P1 remaining' });
        expect(countVerdictSeverities(parsed)).toEqual({ p0: 0, p1: 1, p2: 0 });
        expect(countBlockingFindings(parsed, 'p0-p1-block')).toBe(1);
        expect(countBlockingFindings(parsed, 'p0-only')).toBe(0);
        expect(parseReviewVerdict('```paws-verdict\n{not-json}\n```')).toBeUndefined();
    });

    it('auto-approves P2-only reviewer requests without opening a decision gate', () => {
        const verdict = parseReviewVerdict([
            '```json',
            JSON.stringify({
                decision: 'request-changes',
                summary: 'Only minor style nits left',
                checks: { build: 'pass', tests: 'pass' },
                findings: [{ id: 'P2-1', severity: 'P2', title: 'Rename helper', impact: 'Minor readability preference' }],
            }),
            '```',
        ].join('\n'))!;

        const outcome = evaluateTaskConvergence({
            verdict,
            previousVerdicts: [],
            severityGate: 'p0-p1-block',
            versionCount: 2,
            effectiveMaxVersions: 3,
            now: 100,
            gateId: 'gate-unused',
        });

        expect(outcome.gate).toBeUndefined();
        expect(outcome.normalizedVerdict?.effectiveDecision).toBe('approve-with-notes');
        expect(outcome.normalizedVerdict?.p2OnlyAutoApproved).toBe(true);
    });

    it('opens a decision gate when blocking findings remain at the revision limit and recommends accept if checks pass with no P0', () => {
        const verdict = parseReviewVerdict([
            '```paws-verdict',
            JSON.stringify({
                decision: 'request-changes',
                summary: 'Disagreement on retry window',
                checks: { build: 'pass', typecheck: 'pass', tests: 'pass' },
                findings: [{ id: 'P1-1', severity: 'P1', title: 'Retry window', impact: 'Minor duplicate risk' }],
            }),
            '```',
        ].join('\n'))!;

        const outcome = evaluateTaskConvergence({
            verdict,
            previousVerdicts: [],
            severityGate: 'p0-p1-block',
            versionCount: 3,
            effectiveMaxVersions: 3,
            now: 200,
            gateId: 'gate-limit',
        });

        expect(outcome.gate).toMatchObject({
            gateId: 'gate-limit',
            reason: 'revision-limit-reached',
            recommendedAction: 'accept',
        });
        expect(outcome.gate?.blockingFindings).toHaveLength(1);
    });

    it('detects oscillation early when blocking count fails to decrease across consecutive rounds', () => {
        const round1 = parseReviewVerdict('```paws-verdict\n' + JSON.stringify({
            decision: 'request-changes',
            summary: '1 P1 left',
            checks: { tests: 'pass' },
            findings: [{ id: 'P1-1', severity: 'P1', title: 'Issue A', impact: 'Impact A' }],
        }) + '\n```')!;
        const round2 = parseReviewVerdict('```paws-verdict\n' + JSON.stringify({
            decision: 'request-changes',
            summary: 'Still 1 P1 left',
            checks: { tests: 'pass' },
            findings: [{ id: 'P1-2', severity: 'P1', title: 'Issue B', impact: 'Impact B' }],
        }) + '\n```')!;

        const outcome = evaluateTaskConvergence({
            verdict: round2,
            previousVerdicts: [round1],
            severityGate: 'p0-p1-block',
            versionCount: 2,
            effectiveMaxVersions: 4,
            now: 300,
            gateId: 'gate-osc',
        });

        expect(outcome.gate?.reason).toBe('oscillation-detected');
    });

    it('opens a bloat-warning gate when diffStats flags abnormal growth even if reviewer approved', () => {
        const outcome = evaluateTaskConvergence({
            previousVerdicts: [],
            severityGate: 'p0-p1-block',
            versionCount: 2,
            effectiveMaxVersions: 3,
            diffStats: {
                filesChanged: 2,
                insertions: 620,
                deletions: 10,
                maxSingleFileNetGrowth: 610,
                bloatWarning: 'single file src/core.ts grew by +610 net lines (>500)',
            },
            now: 400,
            gateId: 'gate-bloat',
        });

        expect(outcome.gate).toMatchObject({
            gateId: 'gate-bloat',
            reason: 'bloat-warning',
            recommendedAction: 'accept',
        });
    });

    it('never normalizes empty-findings request-changes into approve and opens worker-blocked gate', () => {
        const verdict = parseReviewVerdict('```paws-verdict\n' + JSON.stringify({
            decision: 'request-changes',
            summary: 'Missing details',
            checks: { build: 'pass', typecheck: 'pass', tests: 'pass' },
            findings: [],
        }) + '\n```')!;

        const outcome = evaluateTaskConvergence({
            verdict,
            previousVerdicts: [],
            severityGate: 'p0-p1-block',
            versionCount: 1,
            effectiveMaxVersions: 3,
            now: 500,
            gateId: 'gate-empty-rc',
        });

        expect(outcome.normalizedVerdict?.effectiveDecision).toBe('request-changes');
        expect(outcome.gate?.reason).toBe('worker-blocked');
    });

    it('blocks contradictory approve verdicts carrying P1 findings or failed checks', () => {
        const verdict = parseReviewVerdict('```paws-verdict\n' + JSON.stringify({
            decision: 'approve',
            summary: 'Looks okay despite failing test',
            checks: { build: 'pass', tests: 'fail' },
            findings: [{ id: 'P1-1', severity: 'P1', title: 'Auth bypass', impact: 'Unauthenticated call succeeds' }],
        }) + '\n```')!;

        const outcome = evaluateTaskConvergence({
            verdict,
            previousVerdicts: [],
            severityGate: 'p0-p1-block',
            versionCount: 1,
            effectiveMaxVersions: 3,
            now: 600,
            gateId: 'gate-contradict',
        });

        expect(outcome.normalizedVerdict?.effectiveDecision).toBe('request-changes');
        expect(outcome.gate?.reason).toBe('worker-blocked');
    });

    it('does not auto-approve skipped checks as full approve and detects oscillation beyond 10 blocking findings', () => {
        const skippedVerdict = parseReviewVerdict('```paws-verdict\n' + JSON.stringify({
            decision: 'request-changes',
            summary: 'Tests were skipped',
            checks: { build: 'pass', tests: 'skipped' },
            findings: [{ id: 'P2-1', severity: 'P2', title: 'Nit', impact: 'Style' }],
        }) + '\n```')!;
        const skippedOutcome = evaluateTaskConvergence({
            verdict: skippedVerdict,
            previousVerdicts: [],
            severityGate: 'p0-p1-block',
            versionCount: 3,
            effectiveMaxVersions: 3,
            now: 700,
            gateId: 'gate-skipped',
        });
        expect(skippedOutcome.normalizedVerdict?.effectiveDecision).toBe('request-changes');
        expect(skippedOutcome.normalizedVerdict?.p2OnlyAutoApproved).toBeUndefined();
        expect(skippedOutcome.gate?.reason).toBe('revision-limit-reached');

        const makeFindings = (n: number) => Array.from({ length: n }, (_, i) => ({
            id: `P1-${i + 1}`,
            severity: 'P1' as const,
            title: `Issue ${i + 1}`,
            impact: `Impact ${i + 1}`,
        }));
        const r1 = parseReviewVerdict('```paws-verdict\n' + JSON.stringify({
            decision: 'request-changes',
            summary: '12 P1 issues',
            findings: makeFindings(12),
        }) + '\n```')!;
        const r2 = parseReviewVerdict('```paws-verdict\n' + JSON.stringify({
            decision: 'request-changes',
            summary: 'Still 12 P1 issues',
            findings: makeFindings(12),
        }) + '\n```')!;
        const oscOutcome = evaluateTaskConvergence({
            verdict: r2,
            previousVerdicts: [r1],
            severityGate: 'p0-p1-block',
            versionCount: 2,
            effectiveMaxVersions: 4,
            now: 800,
            gateId: 'gate-osc-12',
        });
        expect(oscOutcome.gate?.reason).toBe('oscillation-detected');
        expect(oscOutcome.gate?.blockingFindings).toHaveLength(10);
    });
});
