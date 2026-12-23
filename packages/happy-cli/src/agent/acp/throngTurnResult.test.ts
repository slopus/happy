import { describe, expect, it } from 'vitest';
import { throngTurnResult } from './throngTurnResult';

const verdict = (outcome: string, evidence: string, proofStatus: string) => ({
  _meta: {
    throng: {
      verdict: {
        schema: 'throng.verdict/1',
        outcome,
        evidence,
        applied: outcome === 'verified_change',
        exit_code: outcome === 'verified_change' ? 0 : 3,
        gates: [{ name: 'proof', status: proofStatus }],
        proof: { kept: ['first', 'second'], candidate_failures: proofStatus === 'fail' ? ['first'] : [] },
      },
    },
  },
});

describe('Throng ACP turn result', () => {
  it('reports verified proof and its retained test count', () => {
    expect(throngTurnResult(verdict('verified_change', 'proof', 'pass'))).toEqual({
      status: 'completed',
      message: 'Throng verified the change: proof passed (2 retained tests).',
    });
  });

  it('does not mark failed or missing evidence complete', () => {
    expect(throngTurnResult(verdict('not_verified', 'none', 'fail')).status).toBe('failed');
    expect(throngTurnResult({}).status).toBe('failed');
  });
});
