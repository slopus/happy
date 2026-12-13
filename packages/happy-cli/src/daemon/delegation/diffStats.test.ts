import { describe, expect, it } from 'vitest';
import { isTestFilePath, parseGitNumstat } from './diffStats';

describe('delegation diff stats and anti-bloat guard', () => {
    it('classifies test vs implementation paths accurately', () => {
        expect(isTestFilePath('packages/happy-cli/src/daemon/service.test.ts')).toBe(true);
        expect(isTestFilePath('packages/happy-app/sources/__tests__/card.tsx')).toBe(true);
        expect(isTestFilePath('packages/happy-cli/src/daemon/service.ts')).toBe(false);
    });

    it('returns normal diff stats without bloatWarning for bounded changes', () => {
        const stats = parseGitNumstat([
            '120\t20\tpackages/happy-cli/src/daemon/service.ts',
            '140\t10\tpackages/happy-cli/src/daemon/service.test.ts',
        ].join('\n'));
        expect(stats).toEqual({
            filesChanged: 2,
            insertions: 260,
            deletions: 30,
            maxSingleFileNetGrowth: 130,
            testInsertions: 140,
            nonTestInsertions: 120,
        });
        expect(stats?.bloatWarning).toBeUndefined();
    });

    it('flags single-file growth exceeding 500 net lines', () => {
        const stats = parseGitNumstat('540\t10\tsrc/monolith.ts\n');
        expect(stats?.maxSingleFileNetGrowth).toBe(530);
        expect(stats?.bloatWarning).toMatch(/single file src\/monolith\.ts grew by \+530/);
    });

    it('flags disproportionate test bloat (>800 test lines and >3x code additions)', () => {
        const stats = parseGitNumstat([
            '100\t5\tsrc/feature.ts',
            '950\t0\tsrc/feature.test.ts',
        ].join('\n'));
        expect(stats?.bloatWarning).toMatch(/test additions \(\+950\) exceed 3x code additions \(\+100\)/);
    });

    it('flags consecutive round growth spike (>2x previous round and >400 lines)', () => {
        const stats = parseGitNumstat('260\t10\tsrc/a.ts\n240\t5\tsrc/b.ts\n', 180);
        expect(stats?.bloatWarning).toMatch(/additions spiked >2x/);
    });
});
