import { describe, expect, it, vi } from 'vitest';

vi.mock('@/text', () => ({
    getCurrentLanguage: () => 'zh-Hans',
    t: (key: string) => {
        const labels: Record<string, string> = {
            'settings.general': '通用',
            'settings.machines': '设备',
            'settings.connectedAccounts': '已连接账户',
            'settings.account': '账户',
            'settings.appearance': '外观',
            'settings.language': '语言切换',
            'sessionHistory.archiveTitle': '已归档会话',
            'settings.voiceAssistant': '语音助手',
            'settings.codingAgents': '编程智能体',
            'settings.agentDefaults': '智能体默认设置',
            'delegation.settingsTitle': '委派角色',
            'steward.settingsTitle': '协作参谋',
            'steward.betaBadge': 'Beta',
            'settings.customInstructions': '自定义指令',
            'settingsSkills.title': 'Skills',
            'deviceEnvironment.title': '设备环境',
            'interactivePreviews.title': '临时交互预览',
            'settings.featuresTitle': '功能',
            'settings.developerTools': '开发者工具',
            'settings.about': '关于',
            'settingsAccount.profile': '个人资料',
        };
        return labels[key] ?? key;
    },
}));

import {
    getDesktopSettingsNavGroups,
    getSearchableDesktopSettingsItems,
    isDesktopSettingsRoute,
    isSettingsDetailChildRoute,
    resolveActiveSettingsSection,
    searchDesktopSettings,
} from './desktopSettingsNav.web';

describe('desktopSettingsNav', () => {
    it('classifies settings-family routes vs non-settings modals accurately', () => {
        expect(isDesktopSettingsRoute('settings/index')).toBe(true);
        expect(isDesktopSettingsRoute('settings/appearance')).toBe(true);
        expect(isDesktopSettingsRoute('settings/delegation-roles')).toBe(true);
        expect(isDesktopSettingsRoute('settings/steward')).toBe(true);
        expect(isDesktopSettingsRoute('dev/index')).toBe(true);
        expect(isDesktopSettingsRoute('dev/logs')).toBe(true);
        expect(isDesktopSettingsRoute('changelog')).toBe(true);
        expect(isDesktopSettingsRoute('machine/[id]')).toBe(true);

        expect(isDesktopSettingsRoute('accounts', [{ name: 'settings/account' }, { name: 'accounts' }])).toBe(true);
        expect(isDesktopSettingsRoute('accounts', [{ name: 'accounts' }])).toBe(false);

        expect(isDesktopSettingsRoute('session/[id]/message/[messageId]')).toBe(false);
        expect(isDesktopSettingsRoute('session/[id]/files')).toBe(false);
        expect(isDesktopSettingsRoute('session/search')).toBe(false);
        expect(isDesktopSettingsRoute('session/recent')).toBe(false);
    });

    it('maps every settings route and detail child route to its owning sidebar section', () => {
        expect(resolveActiveSettingsSection('settings/index')).toBe('appearance');
        expect(resolveActiveSettingsSection('settings/index', { section: 'connections' })).toBe('connections');
        expect(resolveActiveSettingsSection('settings/index', { section: 'machines' })).toBe('machines');
        expect(resolveActiveSettingsSection('settings/index', { section: 'about' })).toBe('about');
        expect(resolveActiveSettingsSection('settings/coding-agents')).toBe('coding-agents');
        expect(resolveActiveSettingsSection('settings/agents')).toBe('coding-agents');
        expect(resolveActiveSettingsSection('settings/skill')).toBe('skills');
        expect(resolveActiveSettingsSection('settings/voice/language')).toBe('voice');
        expect(resolveActiveSettingsSection('settings/connect/claude')).toBe('connections');
        expect(resolveActiveSettingsSection('machine/[id]')).toBe('machines');
        expect(resolveActiveSettingsSection('accounts')).toBe('account');
        expect(resolveActiveSettingsSection('changelog')).toBe('about');
        expect(resolveActiveSettingsSection('dev/expo-constants')).toBe('developer');
        expect(resolveActiveSettingsSection('settings/profile')).toBe('profile');

        expect(isSettingsDetailChildRoute('settings/skill')).toBe(true);
        expect(isSettingsDetailChildRoute('machine/[id]')).toBe(true);
        expect(isSettingsDetailChildRoute('dev/logs')).toBe(true);
        expect(isSettingsDetailChildRoute('dev/index')).toBe(false);
        expect(isSettingsDetailChildRoute('settings/appearance')).toBe(false);
    });

    it('gates developer tools by showDeveloper and keeps profile in the sidebar footer', () => {
        const standardGroups = getDesktopSettingsNavGroups(false);
        const standardIds = standardGroups.flatMap((group) => group.items.map((item) => item.id));
        expect(standardIds).not.toContain('developer');
        expect(standardIds).not.toContain('profile');
        expect(standardIds[0]).toBe('appearance');

        const devGroups = getDesktopSettingsNavGroups(true);
        const devIds = devGroups.flatMap((group) => group.items.map((item) => item.id));
        expect(devIds).toContain('developer');
    });

    it('searches bilingual titles and keywords and includes footer profile when matching', () => {
        const items = getSearchableDesktopSettingsItems(false);
        const themeMatches = searchDesktopSettings('皮肤', items, true);
        expect(themeMatches[0]?.item.id).toBe('appearance');

        const githubMatches = searchDesktopSettings('github', items, true);
        expect(githubMatches.map((m) => m.item.id)).toContain('connections');
        expect(githubMatches.map((m) => m.item.id)).toContain('about');

        const profileMatches = searchDesktopSettings('昵称', items, true);
        expect(profileMatches[0]?.item.id).toBe('profile');

        const defaultsMatches = searchDesktopSettings('默认', items, true);
        expect(defaultsMatches.map((m) => m.item.id)).toContain('coding-agents');

        expect(searchDesktopSettings('协作参谋', items, true)[0]?.item.id).toBe('steward');
        expect(searchDesktopSettings('advisor', items, true)[0]?.item.id).toBe('steward');
        expect(searchDesktopSettings('steward', items, true)[0]?.item.id).toBe('steward');
        expect(searchDesktopSettings('大总管', items, true)[0]?.item.id).toBe('steward');
        expect(searchDesktopSettings('自动推进', items, true)[0]?.item.id).toBe('steward');
        expect(searchDesktopSettings('auto-advance', items, true)[0]?.item.id).toBe('steward');

        expect(searchDesktopSettings('dev logs', items, true)).toHaveLength(0);
        const devItems = getSearchableDesktopSettingsItems(true);
        expect(searchDesktopSettings('dev logs', devItems, true)[0]?.item.id).toBe('developer');
    });
});
