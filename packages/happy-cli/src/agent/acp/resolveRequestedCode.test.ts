import { describe, expect, it } from 'vitest';
import { resolveRequestedCode } from './runAcp';

const options = [
  { code: 'gemini-4-neon', value: 'Gemini 4 Neon' },
  { code: 'gemini-4-carbon', value: 'Gemini 4 Carbon' },
  { code: 'gemini-pro-orchestrator', value: 'Orchestrator (Carbon)' },
];

describe('resolveRequestedCode', () => {
  it('matches by code or name', () => {
    expect(resolveRequestedCode(options, 'gemini-4-carbon')).toBe('gemini-4-carbon');
    expect(resolveRequestedCode(options, 'Gemini 4 Carbon')).toBe('gemini-4-carbon');
  });

  it('matches app labels that carry the effort', () => {
    expect(resolveRequestedCode(options, 'Gemini 4 Carbon (Medium)')).toBe('gemini-4-carbon');
    expect(resolveRequestedCode(options, 'Gemini 4 Neon (High)')).toBe('gemini-4-neon');
  });

  it('keeps a parenthesis that is part of the name', () => {
    expect(resolveRequestedCode(options, 'Orchestrator (Carbon)')).toBe('gemini-pro-orchestrator');
    expect(resolveRequestedCode(options, 'Gemini 4 Argon (Medium)')).toBeNull();
  });
});
