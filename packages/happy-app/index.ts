import './sources/polyfills/screenOrientation';
import { bootstrapPublicStorage, bootstrapStorage } from './sources/persistence/bootstrapStorage';
import { isPublicSessionShareBrowserPath } from './sources/utils/publicSessionShareRouting';

// The public viewer must not evaluate authenticated MMKV-backed theme state.
if (isPublicSessionShareBrowserPath()) {
    bootstrapPublicStorage(() => {
        require('./sources/publicUnistyles');
        require('expo-router/entry');
    });
} else {
    bootstrapStorage(() => {
        require('./sources/unistyles');
        require('expo-router/entry');
    });
}
