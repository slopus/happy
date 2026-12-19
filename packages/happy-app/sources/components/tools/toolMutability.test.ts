import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
    ActivityIndicator: 'ActivityIndicator',
    Platform: { OS: 'web' },
    StyleSheet: { create: (styles: unknown) => styles },
    Text: 'Text',
    View: 'View',
}));
vi.mock('@expo/vector-icons', () => ({
    Ionicons: 'Ionicons',
    Octicons: 'Octicons',
}));
vi.mock('react-native-unistyles', () => ({
    StyleSheet: { create: (fn: unknown) => (typeof fn === 'function' ? fn({ colors: {} }) : fn) },
    useUnistyles: () => ({ theme: { colors: {} } }),
}));
vi.mock('@/text', () => ({ t: (key: string) => key }));

import { knownTools, isMutableTool as reexportedIsMutableTool } from './knownTools';
import { isMutableTool } from './toolMutability';

describe('toolMutability', () => {
    it('matches every knownTools entry mutability flag exactly', () => {
        const entries = Object.entries(knownTools);
        expect(entries.length).toBeGreaterThan(25);

        for (const [toolName, definition] of entries) {
            const expectedMutable =
                'isMutable' in definition && (definition as { isMutable?: boolean }).isMutable === true;
            expect(isMutableTool(toolName), `mismatch for tool "${toolName}"`).toBe(expectedMutable);
            expect(reexportedIsMutableTool(toolName)).toBe(expectedMutable);
        }
    });

    it('defaults unknown tools to mutable (true) for safety', () => {
        expect(isMutableTool('SomeBrandNewMcpTool')).toBe(true);
        expect(isMutableTool('')).toBe(true);
    });
});
