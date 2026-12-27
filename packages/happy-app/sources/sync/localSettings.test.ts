import { describe, it, expect } from 'vitest';
import {
    isDesktopSessionRightPanelCollapsed,
    localSettingsDefaults,
    localSettingsParse,
    MAX_DESKTOP_SESSION_RIGHT_PANEL_EXPANDED,
    updateDesktopSessionRightPanelExpanded,
} from './localSettings';

it('keeps the desktop skin independent of the saved color pack and light preference', () => {
    expect(localSettingsDefaults.desktopSkinId).toBe('default');
    expect(localSettingsParse({ desktopSkinId: 'dreamskin', themePack: 'gingham', themePreference: 'light' })).toMatchObject({
        desktopSkinId: 'dreamskin', themePack: 'gingham', themePreference: 'light',
    });
    expect(localSettingsParse({ desktopSkinId: 'warmNight', themePack: 'gingham', themePreference: 'light' })).toMatchObject({
        desktopSkinId: 'warmNight', themePack: 'gingham', themePreference: 'light',
    });
    for (const skin of ['wukong', 'firefly', 'evaWarm', 'meadowSky']) {
        expect(localSettingsParse({ desktopSkinId: skin }).desktopSkinId).toBe(skin);
    }
    expect(localSettingsParse({ desktopSkinId: 'unknown' }).desktopSkinId).toBe('default');
});

it('keeps a device-local reading width within the supported range', () => {
    expect(localSettingsParse({}).desktopReadingWidth).toBe(960);
    expect(localSettingsParse({ desktopReadingWidth: 1120 }).desktopReadingWidth).toBe(1120);
    expect(localSettingsParse({ desktopReadingWidth: 1920 }).desktopReadingWidth).toBe(1920);
    expect(localSettingsParse({ desktopReadingWidth: 500 }).desktopReadingWidth).toBe(960);
    expect(localSettingsParse({ desktopReadingWidth: 'wide' }).desktopReadingWidth).toBe(960);
});

it('defaults browser completion notifications on without overriding saved opt-outs or sound preferences', () => {
    const webSound = { ...localSettingsDefaults.webSound, enabled: true, volume: 0.55 };
    expect(localSettingsParse({ webSound })).toMatchObject({ webSound, webCompletionNotificationsEnabled: true });
    expect(localSettingsParse({ webCompletionNotificationsEnabled: true }).webCompletionNotificationsEnabled).toBe(true);
    expect(localSettingsParse({ webCompletionNotificationsEnabled: 'invalid' }).webCompletionNotificationsEnabled).toBe(true);
    expect(localSettingsDefaults.webCompletionNotificationsEnabled).toBe(true);
    expect(localSettingsParse({ webCompletionNotificationsEnabled: false }).webCompletionNotificationsEnabled).toBe(false);
});

describe('local web sound preferences', () => {
    it('keeps sound off for existing installations until the user enables it', () => {
        expect(localSettingsParse({}).webSound).toEqual(localSettingsDefaults.webSound);
        expect(localSettingsDefaults.webSound.enabled).toBe(false);
    });

    it('restores a selected scope, volume and event sound', () => {
        const webSound = {
            ...localSettingsDefaults.webSound,
            volume: 0.55,
            scope: 'pinned' as const,
            sounds: { ...localSettingsDefaults.webSound.sounds, question: 'off' as const },
        };
        expect(localSettingsParse({ webSound }).webSound).toEqual(webSound);
    });

    it('discards malformed sound settings safely', () => {
        expect(localSettingsParse({ webSound: { enabled: true, volume: 9 } }).webSound)
            .toEqual(localSettingsDefaults.webSound);
    });
});

it('preserves local advisor image keys across persistence and accepts legacy image counts', () => {
    const messages = [
        { id: 'new', role: 'user', text: '', imageCount: 1, imageKeys: ['image-1.jpg'], createdAt: 1 },
        { id: 'old', role: 'user', text: '', imageCount: 1, createdAt: 2 },
    ];
    expect(localSettingsParse({ relationshipAdvisorConversations: [{
        id: 'test', title: 'test', createdAt: 1, updatedAt: 2, messages,
    }] }).relationshipAdvisorConversations[0].messages).toEqual(messages);
});

describe('localSettings public share theme memory', () => {
    it('defaults new public shares to caramel without changing the app theme', () => {
        expect(localSettingsDefaults.lastPublicShareThemePack).toBe('caramel');
        expect(localSettingsParse({ themePack: 'grape' })).toMatchObject({
            themePack: 'grape',
            lastPublicShareThemePack: 'caramel',
        });
    });

    it('restores each existing theme pack as the next-share default', () => {
        const themePacks = ['caramel', 'gingham', 'terminal', 'acorn', 'sage', 'sakura', 'grape'] as const;

        for (const lastPublicShareThemePack of themePacks) {
            expect(localSettingsParse({ lastPublicShareThemePack }).lastPublicShareThemePack)
                .toBe(lastPublicShareThemePack);
        }
        expect(localSettingsParse({
            themePreference: 'dark',
            lastPublicShareThemePack: 'share-only-blue',
        })).toMatchObject({
            themePreference: 'dark',
            lastPublicShareThemePack: 'caramel',
        });
    });
});

describe('localSettings web command palette', () => {
    it('drops removed command palette flags from stale local settings', () => {
        const parsed = localSettingsParse({
            commandPaletteEnabled: false,
            commandPaletteShortcutMigrated: true,
        });

        expect(parsed).not.toHaveProperty('commandPaletteEnabled');
        expect(parsed).not.toHaveProperty('commandPaletteShortcutMigrated');
    });
});

describe('localSettings hapticFeedbackEnabled', () => {
    it('defaults to true', () => {
        expect(localSettingsDefaults.hapticFeedbackEnabled).toBe(true);
    });

    it('falls back to default when absent in stored data', () => {
        const parsed = localSettingsParse({ themePreference: 'dark' });
        expect(parsed.hapticFeedbackEnabled).toBe(true);
    });

    it('respects a stored false value', () => {
        const parsed = localSettingsParse({ hapticFeedbackEnabled: false });
        expect(parsed.hapticFeedbackEnabled).toBe(false);
    });
});

describe('localSettings desktop workspace panels', () => {
    it('opens the session sidebar and keeps the capability panel collapsed by default', () => {
        expect(localSettingsDefaults.desktopLeftSidebarCollapsed).toBe(false);
        expect(localSettingsDefaults.desktopRightPanelCollapsed).toBe(true);
        expect(localSettingsDefaults.desktopLeftSidebarWidth).toBe(360);
        expect(localSettingsDefaults.desktopRightPanelWidth).toBe(320);
    });

    it('preserves independent collapse preferences when older data only has Zen mode', () => {
        const parsed = localSettingsParse({ zenMode: true });

        expect(parsed).not.toHaveProperty('zenMode');
        expect(parsed.desktopLeftSidebarCollapsed).toBe(false);
        expect(parsed.desktopRightPanelCollapsed).toBe(true);
        expect(parsed.desktopLeftSidebarWidth).toBe(360);
        expect(parsed.desktopRightPanelWidth).toBe(320);
    });

    it('restores independently stored panel preferences', () => {
        const parsed = localSettingsParse({
            zenMode: true,
            desktopLeftSidebarCollapsed: true,
            desktopRightPanelCollapsed: false,
            desktopLeftSidebarWidth: 412,
            desktopRightPanelWidth: 388,
        });

        expect(parsed.desktopLeftSidebarCollapsed).toBe(true);
        expect(parsed.desktopRightPanelCollapsed).toBe(false);
        expect(parsed.desktopLeftSidebarWidth).toBe(412);
        expect(parsed.desktopRightPanelWidth).toBe(388);
    });

    it('defaults per-session right-panel memory to collapsed and bounds stored expanded session IDs', () => {
        expect(localSettingsDefaults.desktopSessionRightPanelExpanded).toEqual([]);
        expect(localSettingsParse({}).desktopSessionRightPanelExpanded).toEqual([]);
        expect(localSettingsParse({ desktopSessionRightPanelExpanded: 'corrupt' }).desktopSessionRightPanelExpanded).toEqual([]);

        const parsed = localSettingsParse({
            desktopSessionRightPanelExpanded: ['s1', '', 42, 's2', 's1', 'x'.repeat(129), 's3'],
        });
        expect(parsed.desktopSessionRightPanelExpanded).toEqual(['s2', 's1', 's3']);

        const overflow = Array.from({ length: MAX_DESKTOP_SESSION_RIGHT_PANEL_EXPANDED + 15 }, (_, idx) => `s-${idx}`);
        const bounded = localSettingsParse({ desktopSessionRightPanelExpanded: overflow }).desktopSessionRightPanelExpanded;
        expect(bounded).toHaveLength(MAX_DESKTOP_SESSION_RIGHT_PANEL_EXPANDED);
        expect(bounded[0]).toBe('s-15');
        expect(bounded[bounded.length - 1]).toBe(`s-${MAX_DESKTOP_SESSION_RIGHT_PANEL_EXPANDED + 14}`);
    });

    it('tracks per-session right-panel collapse transitions independently with no-op reference stability', () => {
        expect(isDesktopSessionRightPanelCollapsed([], 's1')).toBe(true);
        expect(isDesktopSessionRightPanelCollapsed(undefined, 's1')).toBe(true);
        expect(isDesktopSessionRightPanelCollapsed(['s1'], 's1')).toBe(false);
        expect(isDesktopSessionRightPanelCollapsed(['s1'], 's2')).toBe(true);

        const initial: string[] = [];
        expect(updateDesktopSessionRightPanelExpanded(initial, 's1', true)).toBe(initial);

        const expandedS1 = updateDesktopSessionRightPanelExpanded(initial, 's1', false);
        expect(expandedS1).toEqual(['s1']);
        expect(updateDesktopSessionRightPanelExpanded(expandedS1, 's1', false)).toBe(expandedS1);

        const expandedBoth = updateDesktopSessionRightPanelExpanded(expandedS1, 's2', false);
        expect(expandedBoth).toEqual(['s1', 's2']);

        const bumpedS1 = updateDesktopSessionRightPanelExpanded(expandedBoth, 's1', false);
        expect(bumpedS1).toEqual(['s2', 's1']);

        const collapsedS1 = updateDesktopSessionRightPanelExpanded(bumpedS1, 's1', true);
        expect(collapsedS1).toEqual(['s2']);
        expect(isDesktopSessionRightPanelCollapsed(collapsedS1, 's1')).toBe(true);
        expect(isDesktopSessionRightPanelCollapsed(collapsedS1, 's2')).toBe(false);
    });
});

describe('localSettings session list layout', () => {
    it('defaults older installs to project grouping and restores the time layout', () => {
        expect(localSettingsDefaults.sessionListLayout).toBe('projects');
        expect(localSettingsParse({}).sessionListLayout).toBe('projects');
        expect(localSettingsParse({ sessionListLayout: 'time' }).sessionListLayout).toBe('time');
        expect(localSettingsParse({ sessionListLayout: 'time' }).desktopSidebarMode).toBe('timeline');
    });
});

describe('localSettings desktop Lists and Tags', () => {
    it('shows archived Tag sessions by default and restores the independent hidden preference', () => {
        expect(localSettingsDefaults.tagDetailsHideArchived).toBe(false);
        expect(localSettingsParse({}).tagDetailsHideArchived).toBe(false);
        expect(localSettingsParse({ tagDetailsHideArchived: true }).tagDetailsHideArchived).toBe(true);
    });

    it('keeps Projects as the default desktop sidebar mode', () => {
        expect(localSettingsDefaults.desktopSidebarMode).toBe('projects');
        expect(localSettingsDefaults.desktopSidebarListMode).toBe('projects');
        expect(localSettingsParse({}).desktopSidebarMode).toBe('projects');
        expect(localSettingsParse({ desktopSidebarMode: 'lists' }).desktopSidebarMode).toBe('lists');
        expect(localSettingsParse({ desktopSidebarMode: 'timeline' }).desktopSidebarMode).toBe('timeline');
        expect(localSettingsParse({ desktopSidebarMode: 'archive' }).desktopSidebarMode).toBe('archive');
    });

    it('defaults sidebar groups to their current behavior and migrates the legacy Unassigned preference', () => {
        expect(localSettingsDefaults.sidebarUnassignedExpanded).toBe(false);
        expect(localSettingsDefaults.sidebarGroupExpansion).toEqual({});
        expect(localSettingsParse({}).sidebarUnassignedExpanded).toBe(false);
        expect(localSettingsParse({ sidebarUnassignedExpanded: true })).toMatchObject({
            sidebarUnassignedExpanded: true,
            sidebarGroupExpansion: { 'lists:unassigned': true },
        });
        expect(localSettingsParse({
            sidebarUnassignedExpanded: true,
            sidebarGroupExpansion: { 'lists:unassigned': false, 'projects:mac--%2Frepo': false },
        }).sidebarGroupExpansion).toEqual({
            'lists:unassigned': false,
            'projects:mac--%2Frepo': false,
        });
    });

    it('migrates the removed History surface to Archive while preserving the last session-list view', () => {
        expect(localSettingsParse({
            desktopSidebarMode: 'history',
            sessionListLayout: 'time',
        })).toMatchObject({
            desktopSidebarMode: 'archive',
            desktopSidebarListMode: 'timeline',
        });
    });

    it('persists one List and multiple Tags for a session', () => {
        const sidebarOrganization = {
            lists: [{
                id: 'happy', name: 'Happy', kind: 'workspace' as const, color: 'blue' as const,
                machineId: 'mac-mini', path: '~/happy', defaultAgent: 'codex' as const, createdAt: 1,
            }],
            tags: [
                { id: 'product', name: 'product', color: 'green' as const, createdAt: 1 },
                { id: 'code', name: 'code', color: 'purple' as const, createdAt: 2 },
            ],
            sessions: { 'session-1': { listId: 'happy', tagIds: ['product', 'code'] } },
        };

        expect(localSettingsParse({ sidebarOrganization }).sidebarOrganization).toEqual(sidebarOrganization);
    });

    it('converts legacy Agent Lists without reviving their launch presets', () => {
        const parsed = localSettingsParse({
            sidebarOrganization: {
                lists: [{
                    id: 'advisor', name: 'Advisor', kind: 'agent', color: 'pink', prompt: 'legacy prompt', createdAt: 1,
                    machineId: 'must-not-survive', path: '/must-not-survive',
                }],
                tags: [],
                sessions: {},
            },
        });

        expect(parsed.sidebarOrganization.lists[0]).toEqual({
            id: 'advisor', name: 'Advisor', kind: 'workspace', color: 'pink', createdAt: 1,
            machineId: null, path: null, defaultAgent: null,
        });
    });

    it('drops only invalid organization data instead of resetting unrelated local settings', () => {
        const parsed = localSettingsParse({
            themePreference: 'dark',
            sidebarOrganization: {
                lists: [{ id: 'bad', name: 'x'.repeat(81), kind: 'agent', color: 'pink', createdAt: 1 }],
                tags: [],
                sessions: {},
            },
        });

        expect(parsed.themePreference).toBe('dark');
        expect(parsed.sidebarOrganization).toEqual({ lists: [], tags: [], sessions: {} });
    });
});


describe('localSettings relationship advisor history', () => {
    it('migrates the old single transcript into one named conversation', () => {
        expect(localSettingsParse({}).relationshipAdvisorConversations).toEqual([]);
        const messages = [{
            id: 'message-1',
            role: 'user' as const,
            text: '右侧蓝色气泡是我',
            createdAt: 1_786_400_000_000,
            imageCount: 1,
        }];

        const parsed = localSettingsParse({ relationshipAdvisorMessages: messages });
        expect(parsed.relationshipAdvisorMessages).toEqual([]);
        expect(parsed.relationshipAdvisorConversations).toEqual([{
            id: 'legacy-relationship-advisor',
            title: '右侧蓝色气泡是我',
            createdAt: 1_786_400_000_000,
            updatedAt: 1_786_400_000_000,
            messages,
        }]);
    });

    it('preserves an existing multi-conversation history without reimporting legacy messages', () => {
        const conversations = [{
            id: 'conversation-1',
            title: '她只回了哈哈',
            createdAt: 10,
            updatedAt: 20,
            messages: [],
        }];

        expect(localSettingsParse({
            relationshipAdvisorConversations: conversations,
            relationshipAdvisorMessages: [{
                id: 'legacy-message',
                role: 'user',
                text: '旧记录',
                createdAt: 1,
                imageCount: 0,
            }],
        }).relationshipAdvisorConversations).toEqual(conversations);
    });

    it('keeps an untranslated empty title for legacy transcripts without a user message', () => {
        const messages = [{
            id: 'message-1',
            role: 'assistant' as const,
            text: '先说说情况',
            createdAt: 1_786_400_000_000,
            imageCount: 0,
        }];

        expect(localSettingsParse({ relationshipAdvisorMessages: messages }).relationshipAdvisorConversations).toEqual([{
            id: 'legacy-relationship-advisor',
            title: '',
            createdAt: 1_786_400_000_000,
            updatedAt: 1_786_400_000_000,
            messages,
        }]);
    });
});


it('adds project location memory to existing settings and rejects malformed saved values', () => {
    expect(localSettingsParse({}).desktopProjectLocation).toBeNull();
    expect(localSettingsParse({ desktopProjectLocation: ['wrong'], themePack: 'gingham' })).toMatchObject({ desktopProjectLocation: null, themePack: 'gingham' });
});

it('drops retired Ask credentials without resetting other local settings', () => {
    const parsed = localSettingsParse({ themePreference: 'dark', askApi: { apiKey: 'retired-test-key' } });
    expect(parsed.themePreference).toBe('dark');
    expect(parsed).not.toHaveProperty('askApi');
});
