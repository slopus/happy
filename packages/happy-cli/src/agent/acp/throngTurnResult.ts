import { readThrongAcpVerification } from '@mattbusel/throng-acp-host';

export function throngTurnResult(response: unknown): { status: 'completed' | 'failed'; message?: string } {
  const meta = response && typeof response === 'object' && '_meta' in response
    ? response._meta
    : undefined;
  const verification = readThrongAcpVerification(meta);
  if (!verification) {
    return { status: 'failed', message: 'Throng did not return a valid verification verdict.' };
  }
  if (verification.outcome === 'verified_change') {
    const evidence = verification.evidence === 'proof'
      ? `proof passed (${verification.keptTests} retained tests)`
      : 'existing tests passed';
    return { status: 'completed', message: `Throng verified the change: ${evidence}.` };
  }
  if (verification.outcome === 'not_verified' || verification.outcome === 'unchecked_change' || verification.outcome === 'error') {
    return { status: 'failed', message: `Throng did not verify the change (${verification.outcome.replaceAll('_', ' ')}).` };
  }
  if (verification.outcome === 'no_change') {
    return { status: 'completed', message: 'Throng made no change.' };
  }
  return { status: 'completed' };
}
