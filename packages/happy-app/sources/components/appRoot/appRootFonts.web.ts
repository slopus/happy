import * as Fonts from 'expo-font';
import { Fredoka_600SemiBold, Fredoka_700Bold } from '@expo-google-fonts/fredoka';
import Feather from '@expo/vector-icons/Feather';
import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import Octicons from '@expo/vector-icons/Octicons';
import { Platform } from 'react-native';
import { AsyncLock } from '@/utils/lock';
import { markSessionCriticalPathAppStage } from '@/sync/sessionCriticalPathProbeBridge';
import SpaceMono from '@/assets/fonts/SpaceMono-Regular.ttf';
import IBMPlexSansRegular from '@/assets/fonts/IBMPlexSans-Regular.ttf';
import IBMPlexSansItalic from '@/assets/fonts/IBMPlexSans-Italic.ttf';
import IBMPlexSansSemiBold from '@/assets/fonts/IBMPlexSans-SemiBold.ttf';
import BricolageGrotesqueBold from '@/assets/fonts/BricolageGrotesque-Bold.ttf';
import { appRootMonoFonts } from './appRootMonoFonts';

const lock = new AsyncLock();
let loaded = false;

// Omit dev-only icon packs (FontAwesome, FontAwesome5, MaterialIcons) on Web
// so cold boot skips ~872 KB of unused .ttf font downloads.
const vectorIconFonts = {
    ...Feather.font,
    ...Ionicons.font,
    ...MaterialCommunityIcons.font,
    ...Octicons.font,
};

export async function loadAppRootFonts(): Promise<void> {
    await lock.inLock(async () => {
        if (loaded) return;
        loaded = true;
        const isTauri = Platform.OS === 'web'
            && typeof window !== 'undefined'
            && (window as any).__TAURI_INTERNALS__ !== undefined;
        const fonts = {
            SpaceMono,
            'IBMPlexSans-Regular': IBMPlexSansRegular,
            'IBMPlexSans-Italic': IBMPlexSansItalic,
            'IBMPlexSans-SemiBold': IBMPlexSansSemiBold,
            ...appRootMonoFonts,
            'BricolageGrotesque-Bold': BricolageGrotesqueBold,
            'Fredoka-SemiBold': Fredoka_600SemiBold,
            'Fredoka-Bold': Fredoka_700Bold,
            ...vectorIconFonts,
        };

        if (!isTauri) {
            await Fonts.loadAsync(fonts);
            markSessionCriticalPathAppStage('web.fonts.critical_ready');
            return;
        }
        void Fonts.loadAsync(fonts)
            .then(() => markSessionCriticalPathAppStage('web.fonts.critical_ready'))
            .catch(() => undefined);
    });
}
