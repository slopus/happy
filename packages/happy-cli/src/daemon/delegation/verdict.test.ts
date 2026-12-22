import { describe, expect, it } from 'vitest';
import {
    countBlockingFindings,
    countVerdictSeverities,
    evaluateTaskConvergence,
    parseReviewVerdict,
    parseReviewVerdictResult,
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

    it('normalizes real-world LLM paws-verdict shapes (missing id/impact, file+line+description, checks synonyms, extra metadata) while failing closed on malformed findings', () => {
        // Real Codex output shape observed in live walkthrough: file/line/description without id/impact
        const realCodexText = [
            '只读审查完成。',
            '```paws-verdict json',
            JSON.stringify({
                decision: 'APPROVE-WITH-NOTES',
                summary: '乘除法改动未见阻塞问题',
                reviewer: 'codex',
                checks: { build: 'passed', typecheck: 'pass', tests: 'skip', lint: 'pass' },
                findings: [
                    {
                        severity: 'p2',
                        file: 'calc.js',
                        line: 9,
                        title: '补充 divide 的除零异常说明',
                        description: '建议用 JSDoc @throws 标明除数为 0 时抛出 RangeError。',
                        suggestion: 'Add @throws {RangeError}',
                    },
                ],
            }),
            '```',
        ].join('\n');

        const parsed = parseReviewVerdict(realCodexText);
        expect(parsed).toEqual({
            decision: 'approve-with-notes',
            summary: '乘除法改动未见阻塞问题',
            checks: { build: 'pass', typecheck: 'pass', tests: 'skipped' },
            findings: [
                {
                    id: 'P2-1',
                    severity: 'P2',
                    title: '补充 divide 的除零异常说明',
                    impact: '建议用 JSDoc @throws 标明除数为 0 时抛出 RangeError。',
                    evidence: 'calc.js:9',
                    suggestedFix: 'Add @throws {RangeError}',
                },
            ],
        });
        expect(countVerdictSeverities(parsed)).toEqual({ p0: 0, p1: 0, p2: 1 });

        // Security invariant: malformed finding or invalid severity MUST fail closed (never silently drop a P0/P1 finding)
        expect(parseReviewVerdict('```paws-verdict\n' + JSON.stringify({
            decision: 'approve',
            summary: 'ok',
            findings: [{ severity: 'CRITICAL', title: 'SQLi', description: 'Bad' }],
        }) + '\n```')).toBeUndefined();

        // Security invariant: non-array findings MUST fail closed (never silently coerce to [])
        expect(parseReviewVerdict('```paws-verdict\n' + JSON.stringify({
            decision: 'approve',
            summary: 'ok',
            findings: '1 P0 bug',
        }) + '\n```')).toBeUndefined();

        // Security invariant: unrecognized check status MUST fail closed (never silently drop a broken check)
        expect(parseReviewVerdict('```paws-verdict\n' + JSON.stringify({
            decision: 'approve',
            summary: 'ok',
            checks: { tests: 'error' },
            findings: [],
        }) + '\n```')).toBeUndefined();

        // Security invariant: extra failing check key (e.g. lint: 'fail') MUST fail closed instead of being stripped
        expect(parseReviewVerdict('```paws-verdict\n' + JSON.stringify({
            decision: 'approve',
            summary: 'ok',
            checks: { tests: 'pass', lint: 'fail' },
            findings: [],
        }) + '\n```')).toBeUndefined();

        // Security invariant: worker JSON cannot spoof system-computed effectiveDecision / p2OnlyAutoApproved
        const spoofed = parseReviewVerdict('```paws-verdict\n' + JSON.stringify({
            decision: 'request_changes',
            summary: 'Blocking issue found',
            effectiveDecision: 'approve',
            p2OnlyAutoApproved: true,
            findings: [{ severity: 'P1', title: 'Auth leak', description: 'Token printed to stdout' }],
        }) + '\n```');
        expect(spoofed).toBeDefined();
        expect(spoofed?.decision).toBe('request-changes');
        expect(spoofed?.effectiveDecision).toBeUndefined();
        expect(spoofed?.p2OnlyAutoApproved).toBeUndefined();
        const spoofedOutcome = evaluateTaskConvergence({
            verdict: spoofed,
            previousVerdicts: [],
            severityGate: 'p0-p1-block',
            versionCount: 1,
            effectiveMaxVersions: 3,
            now: 900,
            gateId: 'gate-spoof',
        });
        expect(spoofedOutcome.normalizedVerdict?.effectiveDecision).toBe('request-changes');
        expect(spoofedOutcome.normalizedVerdict?.p2OnlyAutoApproved).toBeUndefined();

        // Generic ```json fallback requires explicit findings/issues array to avoid matching unrelated JSON blocks
        expect(parseReviewVerdict('```json\n' + JSON.stringify({
            decision: 'approve',
            summary: 'Not a review verdict block',
        }) + '\n```')).toBeUndefined();

        // Explicit ```paws-verdict allows omitted findings only when sibling issues is also absent
        expect(parseReviewVerdict('```paws-verdict\n' + JSON.stringify({
            decision: 'approve',
            summary: 'Clean approval without findings array',
        }) + '\n```')).toEqual({
            decision: 'approve',
            summary: 'Clean approval without findings array',
            findings: [],
        });

        // Fail closed if findings: [] coexists with non-empty sibling issues
        expect(parseReviewVerdict('```paws-verdict\n' + JSON.stringify({
            decision: 'approve',
            summary: 'Conflicting findings and issues',
            findings: [],
            issues: [{ severity: 'P0', title: 'RCE', description: 'Shell injection' }],
        }) + '\n```')).toBeUndefined();
    });

    it('enforces P1 security invariants: no multi-fence resurrection, anchored O(N) fence extraction, strict top-level/checks allowlists, and malformed-verdict gate', () => {
        // P1-1: Malformed final paws-verdict MUST NOT resurrect an earlier approve block in paws-verdict or json
        const earlierApproveThenMalformed = [
            '```json',
            JSON.stringify({ decision: 'approve', summary: 'Earlier json approve', findings: [] }),
            '```',
            '```paws-verdict',
            JSON.stringify({ decision: 'approve', summary: 'Earlier draft approve', findings: [] }),
            '```',
            '```paws-verdict',
            JSON.stringify({
                decision: 'request-changes',
                summary: 'Real final verdict with unmapped severity',
                findings: [{ severity: 'CRITICAL', title: 'RCE', description: 'Shell injection' }],
            }),
            '```',
        ].join('\n');
        expect(parseReviewVerdict(earlierApproveThenMalformed)).toBeUndefined();
        expect(parseReviewVerdictResult(earlierApproveThenMalformed)).toMatchObject({ status: 'malformed' });

        // P1-2: Inline mentions do not swallow real verdict; backticks inside JSON strings do not truncate; CRLF works
        const trickyMarkdown = [
            'Please verify the ```paws-verdict parser and ```json handling before merging.',
            '```paws-verdict',
            JSON.stringify({
                decision: 'request changes',
                summary: 'Found inline fence bug',
                checks: { build: 'passed', tests: 'passed' },
                findings: [
                    {
                        severity: 'P1',
                        file: 'verdict.ts',
                        lines: [16, 17],
                        title: 'Fence regex breaks on embedded ``` snippets',
                        description: 'Lazy match stops at ``` inside evidence strings.',
                        evidence: 'See ```ts\nconst x = 1;\n``` in sample output',
                    },
                ],
            }),
            '```',
        ].join('\r\n');
        const trickyParsed = parseReviewVerdict(trickyMarkdown);
        expect(trickyParsed).toEqual({
            decision: 'request-changes',
            summary: 'Found inline fence bug',
            checks: { build: 'pass', tests: 'pass' },
            findings: [
                {
                    id: 'P1-1',
                    severity: 'P1',
                    title: 'Fence regex breaks on embedded ``` snippets',
                    impact: 'Lazy match stops at ``` inside evidence strings.',
                    evidence: 'verdict.ts:16-17 — See ```ts\nconst x = 1;\n``` in sample output',
                },
            ],
        });

        // P1-2: Unclosed paws-verdict with 65 KiB of whitespace runs in linear O(N) time and fails closed as malformed
        const unclosedHuge = '```paws-verdict\n' + ' \n'.repeat(32_000);
        const startMs = Date.now();
        const unclosedResult = parseReviewVerdictResult(unclosedHuge);
        expect(Date.now() - startMs).toBeLessThan(200);
        expect(unclosedResult).toEqual({ status: 'malformed', reason: 'unclosed paws-verdict fence' });

        // P1-3: Unknown top-level keys holding findings/checks/booleans fail closed
        for (const payload of [
            { decision: 'approve', summary: 'ok', blockingFindings: [{ severity: 'P0', title: 'Bug', description: 'Bad' }] },
            { decision: 'approve', summary: 'ok', check: { tests: 'fail' }, findings: [] },
            { decision: 'approve', summary: 'ok', approved: false, findings: [] },
            { decision: 'approve', summary: 'ok', reviewer: { nested: true }, findings: [] },
        ]) {
            expect(parseReviewVerdictResult('```paws-verdict\n' + JSON.stringify(payload) + '\n```')).toMatchObject({ status: 'malformed' });
        }

        // P1-4: Extra skipped check, __proto__ payload, non-string testSummary, and empty check status all fail closed
        const protoPayload = '{"decision":"approve","summary":"ok","checks":{"tests":"pass","__proto__":{"lint":"fail"}},"findings":[]}';
        expect(parseReviewVerdictResult('```paws-verdict\n' + protoPayload + '\n```')).toMatchObject({ status: 'malformed' });

        for (const badChecks of [
            { build: 'pass', tests: 'pass', e2e: 'skipped' },
            { build: 'pass', testSummary: { passed: 10, failed: 2 } },
            { build: '   ', tests: 'pass' },
            { tests: '' },
        ]) {
            expect(parseReviewVerdictResult('```paws-verdict\n' + JSON.stringify({
                decision: 'approve',
                summary: 'ok',
                checks: badChecks,
                findings: [],
            }) + '\n```')).toMatchObject({ status: 'malformed' });
        }

        // P2-4: Extra-only passing checks omit empty checks object instead of emitting checks: {}
        expect(parseReviewVerdict('```paws-verdict\n' + JSON.stringify({
            decision: 'approve',
            summary: 'Lint passed',
            checks: { lint: 'pass' },
            findings: [],
        }) + '\n```')).toEqual({
            decision: 'approve',
            summary: 'Lint passed',
            findings: [],
        });

        // P1-5: Malformed explicit paws-verdict opens a worker-blocked Decision Gate in evaluateTaskConvergence
        const malformedOutcome = evaluateTaskConvergence({
            malformedVerdictReason: 'extra check "lint" did not pass',
            previousVerdicts: [],
            severityGate: 'p0-p1-block',
            versionCount: 1,
            effectiveMaxVersions: 3,
            now: 950,
            gateId: 'gate-malformed',
        });
        expect(malformedOutcome.normalizedVerdict).toBeUndefined();
        expect(malformedOutcome.gate).toMatchObject({
            gateId: 'gate-malformed',
            reason: 'worker-blocked',
            recommendedAction: 'grant-revision',
        });
        expect(malformedOutcome.gate?.headline).toContain('Malformed paws-verdict block');

        // P2-5: Direct evaluateTaskConvergence call strips spoofed effectiveDecision / p2OnlyAutoApproved even on raw input
        const directSpoofOutcome = evaluateTaskConvergence({
            verdict: {
                decision: 'request-changes',
                effectiveDecision: 'approve',
                p2OnlyAutoApproved: true,
                summary: 'Real P1',
                findings: [{ id: 'P1-1', severity: 'P1', title: 'Leak', impact: 'Secret leaked' }],
            },
            previousVerdicts: [],
            severityGate: 'p0-p1-block',
            versionCount: 1,
            effectiveMaxVersions: 3,
            now: 960,
            gateId: 'gate-direct-spoof',
        });
        expect(directSpoofOutcome.normalizedVerdict?.effectiveDecision).toBe('request-changes');
        expect(directSpoofOutcome.normalizedVerdict?.p2OnlyAutoApproved).toBeUndefined();
    });

    it('handles P2 normalization details: issues alias, single-field fallbacks, collision-free IDs, boundary-aware file+line evidence, and surrogate-safe clipping', () => {
        const longPrefixWithEmoji = 'a'.repeat(199) + '🚨tail';
        const parsed = parseReviewVerdict('```paws-verdict\n' + JSON.stringify({
            decision: 'approve with notes',
            summary: 'Minor observations',
            issues: [
                {
                    finding_id: 'P2-1',
                    severity: 'P2',
                    summary: 'Single summary field works for both title and impact',
                    file: 'calc.js:9',
                    line: 9,
                    builder_position: 'Will follow up',
                },
                {
                    severity: 'P2',
                    details: 'Details-only finding gets collision-free P2-2',
                    file: 'calc.js',
                    line: '',
                    lines: 1,
                    evidence: 'calc.js:10 — unrelated line should not suppress line one',
                },
                {
                    severity: 'P2',
                    reason: longPrefixWithEmoji,
                },
            ],
        }) + '\n```');

        expect(parsed).toEqual({
            decision: 'approve-with-notes',
            summary: 'Minor observations',
            findings: [
                {
                    id: 'P2-1',
                    severity: 'P2',
                    title: 'Single summary field works for both title and impact',
                    impact: 'Single summary field works for both title and impact',
                    evidence: 'calc.js:9',
                    builderPosition: 'Will follow up',
                },
                {
                    id: 'P2-2',
                    severity: 'P2',
                    title: 'Details-only finding gets collision-free P2-2',
                    impact: 'Details-only finding gets collision-free P2-2',
                    evidence: 'calc.js:1 — calc.js:10 — unrelated line should not suppress line one',
                },
                {
                    id: 'P2-3',
                    severity: 'P2',
                    title: 'a'.repeat(199),
                    impact: longPrefixWithEmoji,
                },
            ],
        });
        // Verify surrogate-safe clipping never ends on a lone high surrogate (0xD800-0xDBFF)
        const clippedTitle = parsed!.findings[2].title;
        const lastCharCode = clippedTitle.charCodeAt(clippedTitle.length - 1);
        expect(lastCharCode < 0xD800 || lastCharCode > 0xDBFF).toBe(true);
    });
});
