import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@expo/vector-icons/Feather', () => ({ default: { name: 'Feather' } }));
vi.mock('@expo/vector-icons/Ionicons', () => ({ default: { name: 'Ionicons' } }));
vi.mock('@expo/vector-icons/Octicons', () => ({ default: { name: 'Octicons' } }));
vi.mock('@expo/vector-icons/createIconSet', () => ({ default: () => null }));

import * as vectorIconsBarrel from './vectorIconsBarrel';
import { loadChangelogData } from '@/changelog/parser';

const require = createRequire(import.meta.url);

describe('vectorIconsBarrel and Metro icon resolution', () => {
    it('exports only the active icon packs and createIconSet', () => {
        expect(Object.keys(vectorIconsBarrel).sort()).toEqual([
            'Feather',
            'Ionicons',
            'Octicons',
            'createIconSet',
        ]);
        expect(vectorIconsBarrel).not.toHaveProperty('MaterialCommunityIcons');
        expect(vectorIconsBarrel).not.toHaveProperty('MaterialIcons');
        expect(vectorIconsBarrel).not.toHaveProperty('FontAwesome');
        expect(vectorIconsBarrel).not.toHaveProperty('FontAwesome5');
        expect(vectorIconsBarrel).not.toHaveProperty('FontAwesome6');
    });

    it('redirects bare @expo/vector-icons to vectorIconsBarrel while leaving subpath imports untouched', () => {
        const metroConfigPath = path.resolve(__dirname, '../../metro.config.js');
        const config = require(metroConfigPath) as {
            resolver: {
                resolveRequest: (
                    context: { resolveRequest: (ctx: unknown, mod: string, platform: string) => { filePath: string; type: string } },
                    moduleName: string,
                    platform: string,
                ) => { filePath: string; type: string };
            };
        };
        const stubContext = {
            resolveRequest: (_ctx: unknown, mod: string) => ({
                filePath: mod,
                type: 'sourceFile',
            }),
        };

        for (const platform of ['web', 'android', 'ios']) {
            const barrelRes = config.resolver.resolveRequest(stubContext, '@expo/vector-icons', platform);
            expect(barrelRes.filePath.endsWith(path.join('sources', 'utils', 'vectorIconsBarrel.ts'))).toBe(true);

            const subpathRes = config.resolver.resolveRequest(stubContext, '@expo/vector-icons/Ionicons', platform);
            expect(subpathRes.filePath).toBe('@expo/vector-icons/Ionicons');
        }
    });

    it('lazy-loads changelog data on demand', async () => {
        const data = await loadChangelogData();
        expect(Array.isArray(data.entries)).toBe(true);
        expect(data.entries.length).toBeGreaterThan(0);
        expect(typeof data.latestTitle).toBe('string');
        expect(data.latestTitle.length).toBeGreaterThan(0);
    });
});
