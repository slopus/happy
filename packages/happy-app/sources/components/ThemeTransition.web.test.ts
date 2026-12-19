import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ View: 'View' }));

import { runThemeTransition, ThemeCaptureRoot } from './ThemeTransition.web';

describe('ThemeTransition.web', () => {
    it('invokes apply directly without snapshotting on web', async () => {
        const apply = vi.fn();
        await runThemeTransition(apply);
        expect(apply).toHaveBeenCalledTimes(1);
        expect(ThemeCaptureRoot).toBeDefined();
    });
});
