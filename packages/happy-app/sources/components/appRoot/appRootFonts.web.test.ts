import { afterEach, describe, expect, it, vi } from 'vitest';

const loadedFontMaps: Array<Record<string, unknown>> = [];

vi.mock('expo-font', () => ({
    loadAsync: vi.fn(async (fonts: Record<string, unknown>) => {
        loadedFontMaps.push(fonts);
    }),
}));
vi.mock('@expo-google-fonts/fredoka', () => ({
    Fredoka_600SemiBold: 'fredoka-semibold',
    Fredoka_700Bold: 'fredoka-bold',
}));
vi.mock('@expo/vector-icons/Feather', () => ({ default: { font: { feather: 'feather-ttf' } } }));
vi.mock('@expo/vector-icons/Ionicons', () => ({ default: { font: { ionicons: 'ionicons-ttf' } } }));
vi.mock('@expo/vector-icons/MaterialCommunityIcons', () => ({ default: { font: { 'material-community': 'mci-ttf' } } }));
vi.mock('@expo/vector-icons/Octicons', () => ({ default: { font: { octicons: 'octicons-ttf' } } }));
vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('@/assets/fonts/SpaceMono-Regular.ttf', () => ({ default: 'space-mono' }));
vi.mock('@/assets/fonts/IBMPlexSans-Regular.ttf', () => ({ default: 'plex-sans' }));
vi.mock('@/assets/fonts/IBMPlexSans-Italic.ttf', () => ({ default: 'plex-sans-italic' }));
vi.mock('@/assets/fonts/IBMPlexSans-SemiBold.ttf', () => ({ default: 'plex-sans-semibold' }));
vi.mock('@/assets/fonts/BricolageGrotesque-Bold.ttf', () => ({ default: 'bricolage-bold' }));
vi.mock('./appRootMonoFonts', () => ({
    appRootMonoFonts: {
        'MapleMonoNL-Regular': 'maple-regular',
        'MapleMonoNL-Italic': 'maple-italic',
        'MapleMonoNL-SemiBold': 'maple-semibold',
    },
}));

import { loadAppRootFonts } from './appRootFonts.web';

describe('appRootFonts.web', () => {
    afterEach(() => {
        loadedFontMaps.length = 0;
    });

    it('loads only active icon families and omits dev-only FontAwesome and MaterialIcons font keys', async () => {
        await loadAppRootFonts();
        expect(loadedFontMaps).toHaveLength(1);
        const loadedKeys = Object.keys(loadedFontMaps[0]).sort();
        expect(loadedKeys).toEqual([
            'BricolageGrotesque-Bold',
            'Fredoka-Bold',
            'Fredoka-SemiBold',
            'IBMPlexSans-Italic',
            'IBMPlexSans-Regular',
            'IBMPlexSans-SemiBold',
            'MapleMonoNL-Italic',
            'MapleMonoNL-Regular',
            'MapleMonoNL-SemiBold',
            'SpaceMono',
            'feather',
            'ionicons',
            'material-community',
            'octicons',
        ]);
        for (const omittedKey of [
            'FontAwesome',
            'FontAwesome5Free-Regular',
            'FontAwesome5Free-Solid',
            'FontAwesome5Brands-Regular',
            'material',
            'MaterialIcons',
        ]) {
            expect(loadedFontMaps[0]).not.toHaveProperty(omittedKey);
        }
    });
});
