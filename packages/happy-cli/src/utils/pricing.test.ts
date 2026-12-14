import { describe, expect, it } from 'vitest';
import { calculateCost, PRICING } from './pricing';

const million = { input_tokens: 1_000_000, output_tokens: 1_000_000 };

describe('calculateCost', () => {
    it.each([
        ['claude-opus-5-5',   4,    20,   5,     0.40],
        ['claude-opus-5',     5,    25,   6.25,  0.50],
        ['claude-sonnet-5-5', 2,    10,   2.50,  0.20],
        ['claude-sonnet-5',   2,    10,   2.50,  0.20],
        ['claude-haiku-5-5',  0.10, 0.50, 0.125, 0.01],
        ['claude-fable-5-1', 10,    50,  12.50,  1],
        ['claude-opus-4-5',   5,    25,   6.25,  0.50],
        ['claude-opus-4-1',  15,    75,  18.75,  1.50],
        ['claude-opus-4-0',  15,    75,  18.75,  1.50],
        ['claude-opus-4',    15,    75,  18.75,  1.50],
        ['claude-sonnet-4-5', 3,    15,   3.75,  0.30],
        ['claude-sonnet-4-0', 3,    15,   3.75,  0.30],
        ['claude-sonnet-4',   3,    15,   3.75,  0.30],
        ['claude-haiku-4-5',  1,     5,   1.25,  0.10],
    ] as const)('prices %s with and without a release date', (model, input, output, cache_write, cache_read) => {
        expect(PRICING).toHaveProperty([model], { input, output, cache_write, cache_read });
        const expected = { input, output, total: input + output };
        expect(calculateCost(million, model)).toEqual(expected);
        expect(calculateCost(million, `${model}-20260514`)).toEqual(expected);
    });

    it.each([
        ['claude-4.5-opus', 5, 25],
        ['claude-4.1-opus', 15, 75],
        ['claude-4-opus', 15, 75],
        ['claude-4.5-sonnet', 3, 15],
        ['claude-4-sonnet', 3, 15],
        ['claude-4.5-haiku', 1, 5],
        ['claude-3-opus-20240229', 15, 75],
        ['claude-3-sonnet-20240229', 3, 15],
        ['claude-3-5-sonnet-20240620', 3, 15],
        ['claude-3-5-sonnet-20241022', 3, 15],
        ['claude-3-haiku-20240307', 0.25, 1.25],
        ['claude-3-5-haiku-20241022', 0.8, 4],
    ] as const)('preserves legacy pricing for %s', (model, input, output) => {
        expect(calculateCost(million, model)).toEqual({ input, output, total: input + output });
    });

    it.each([
        ['claude-opus-5[1m]', 5, 25],
        ['claude-opus-4.5-20251101', 5, 25],
        ['  CLAUDE-HAIKU-4.5  ', 1, 5],
        ['anthropic/claude-opus-5-5-20260514[1m]', 4, 20],
        ['us.anthropic.claude-haiku-4-5-20251001-v1:0', 1, 5],
        ['claude-fable-5-1@20260514', 10, 50],
    ] as const)('recognizes the model inside %s', (model, input, output) => {
        expect(calculateCost(million, model)).toEqual({ input, output, total: input + output });
    });

    it('includes cache writes and reads in input cost only', () => {
        const cost = calculateCost({
            input_tokens: 250_000,
            output_tokens: 100_000,
            cache_creation_input_tokens: 500_000,
            cache_read_input_tokens: 625_000,
        }, 'claude-opus-5-5');
        // $1 input + $2.50 written + $0.25 read, plus $2 output.
        expect(cost).toEqual({ input: 3.75, output: 2, total: 5.75 });
    });

    it.each([
        undefined, '', 'unknown', 'constructor', '__proto__',
        'claude-opus-14', 'anthropic/claude-opus-14.5[1m]', 'claude-opus-5-4-20260514',
        'claude-opus-5-preview', 'other-claude-opus-5', 'claude-opus-5-2026051',
        'claude-fable-5-20260115', 'claude-fable-5-2',
    ])('uses the Sonnet 3.5 default for %s', (model) => {
        expect(calculateCost(million, model)).toEqual({ input: 3, output: 15, total: 18 });
    });
});
