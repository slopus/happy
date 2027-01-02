import { describe, expect, it } from 'vitest';
import { isToolCallEnvelope } from './runAcp';

describe('isToolCallEnvelope', () => {
  it('matches tool call start and end only', () => {
    const env = (t: string) => ({ ev: { t } }) as unknown as Parameters<typeof isToolCallEnvelope>[0];
    expect(isToolCallEnvelope(env('tool-call-start'))).toBe(true);
    expect(isToolCallEnvelope(env('tool-call-end'))).toBe(true);
    expect(isToolCallEnvelope(env('text'))).toBe(false);
    expect(isToolCallEnvelope(env('turn-end'))).toBe(false);
  });
});
