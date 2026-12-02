import { describe, expect, it } from 'vitest';
import { getMotionWorkspaceLayout } from './motionWorkspaceLayout';

describe('film workspace allocation', () => {
    it('gives the film the main space while keeping a readable companion conversation', () => {
        expect(getMotionWorkspaceLayout(1560, 430)).toEqual({ chatWidth: 430, chatMaximumWidth: 614, chatCollapsed: false });
        expect(getMotionWorkspaceLayout(1040, 2000)).toEqual({ chatWidth: 390, chatMaximumWidth: 390, chatCollapsed: false });
        expect(getMotionWorkspaceLayout(1240, 1200)).toEqual({ chatWidth: 486, chatMaximumWidth: 486, chatCollapsed: false });
    });
    it('starts the film at full width when a split cannot fit and permits explicitly restoring the conversation', () => {
        expect(getMotionWorkspaceLayout(900, 430)).toEqual({ chatWidth: 310, chatMaximumWidth: 310, chatCollapsed: true });
        expect(getMotionWorkspaceLayout(900, 430, false).chatCollapsed).toBe(false);
        expect(getMotionWorkspaceLayout(1560, 430, true).chatCollapsed).toBe(true);
    });
});
