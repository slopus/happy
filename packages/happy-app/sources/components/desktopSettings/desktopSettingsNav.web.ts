import type { ComponentProps } from 'react';
import type { Ionicons } from '@expo/vector-icons';
import { getCurrentLanguage, t } from '@/text';

export type DesktopSettingsInlineSection = 'connections' | 'machines' | 'about';

export type DesktopSettingsSectionId =
    | 'appearance'
    | 'language'
    | 'sound'
    | 'archive'
    | 'voice'
    | 'coding-agents'
    | 'agents'
    | 'delegation-roles'
    | 'steward'
    | 'custom-instructions'
    | 'skills'
    | 'device-environment'
    | 'machines'
    | 'account'
    | 'authorized-apps'
    | 'temporary-previews'
    | 'connections'
    | 'features'
    | 'developer'
    | 'about'
    | 'profile';

export type DesktopSettingsGroupId =
    | 'preferences'
    | 'agents'
    | 'devices'
    | 'connections'
    | 'more'
    | 'account';

export type DesktopSettingsNavItem = {
    readonly id: DesktopSettingsSectionId;
    readonly groupId: DesktopSettingsGroupId;
    readonly routeName: string;
    readonly routeParams?: Readonly<Record<string, string>>;
    readonly icon: ComponentProps<typeof Ionicons>['name'];
    readonly getLabel: (isZh: boolean) => string;
    readonly keywords: readonly string[];
    readonly developerOnly?: boolean;
    readonly footerOnly?: boolean;
};

export type DesktopSettingsNavGroup = {
    readonly id: DesktopSettingsGroupId;
    readonly getHeading: (isZh: boolean) => string;
    readonly headingHidden?: boolean;
    readonly items: readonly DesktopSettingsNavItem[];
};

export type DesktopSettingsSearchResult = {
    readonly item: DesktopSettingsNavItem;
    readonly label: string;
    readonly groupLabel: string;
};

export function isZhLocale(): boolean {
    try {
        return getCurrentLanguage().startsWith('zh');
    } catch {
        return false;
    }
}

function getGroupHeading(groupId: DesktopSettingsGroupId, isZh: boolean): string {
    switch (groupId) {
        case 'preferences':
            return t('settings.general');
        case 'agents':
            return isZh ? '智能体' : 'Agents';
        case 'devices':
            return t('settings.machines');
        case 'connections':
            return t('settings.connectedAccounts');
        case 'more':
            return isZh ? '更多' : 'More';
        case 'account':
            return t('settings.account');
    }
}

export const ALL_DESKTOP_SETTINGS_ITEMS: readonly DesktopSettingsNavItem[] = [
    {
        id: 'appearance',
        groupId: 'preferences',
        routeName: 'settings/appearance',
        icon: 'contrast-outline',
        getLabel: () => t('settings.appearance'),
        keywords: ['theme', 'dark', 'light', 'adaptive', 'color', 'skin', 'mascot', 'diff', 'avatar', '主题', '外观', '深色', '浅色', '自适应', '皮肤', '配色', '吉祥物', '显示'],
    },
    {
        id: 'language',
        groupId: 'preferences',
        routeName: 'settings/language',
        icon: 'language-outline',
        getLabel: () => t('settings.language'),
        keywords: ['language', 'locale', 'chinese', 'english', 'i18n', '语言', '中文', '英文', '切换语言'],
    },
    {
        id: 'sound',
        groupId: 'preferences',
        routeName: 'settings/sound',
        icon: 'volume-medium-outline',
        getLabel: (isZh) => (isZh ? '声音与通知' : 'Sound & notifications'),
        keywords: ['sound', 'audio', 'notification', 'alert', 'volume', 'bell', '声音', '音效', '通知', '提醒', '音量', '浏览器通知'],
    },
    {
        id: 'archive',
        groupId: 'preferences',
        routeName: 'settings/archive',
        icon: 'archive-outline',
        getLabel: () => t('sessionHistory.archiveTitle'),
        keywords: ['archive', 'archived', 'history', 'sessions', '归档', '已归档会话', '历史会话'],
    },
    {
        id: 'voice',
        groupId: 'preferences',
        routeName: 'settings/voice',
        icon: 'mic-outline',
        getLabel: () => t('settings.voiceAssistant'),
        keywords: [
            'voice', 'speech', 'microphone', 'dictation', 'asr', 'volcengine', 'doubao', 'seedasr',
            '语音', '语音助手', '语音输入', '听写', '麦克风', '火山引擎', '豆包', '快捷键',
        ],
    },
    {
        id: 'coding-agents',
        groupId: 'agents',
        routeName: 'settings/coding-agents',
        icon: 'code-slash-outline',
        getLabel: () => t('settings.codingAgents'),
        keywords: ['coding', 'agents', 'claude', 'codex', 'opencode', 'gemini', 'cli', '编程', '智能体', '助手'],
    },
    {
        id: 'agents',
        groupId: 'agents',
        routeName: 'settings/agents',
        icon: 'options-outline',
        getLabel: () => t('settings.agentDefaults'),
        keywords: ['defaults', 'model', 'effort', 'permission', 'mode', '默认', '模型', '权限', '思考强度', '智能体默认'],
    },
    {
        id: 'delegation-roles',
        groupId: 'agents',
        routeName: 'settings/delegation-roles',
        icon: 'git-branch-outline',
        getLabel: () => t('delegation.settingsTitle'),
        keywords: ['delegation', 'roles', 'subagent', 'delegate', 'role', '委派', '角色', '子代理'],
    },
    {
        id: 'steward',
        groupId: 'agents',
        routeName: 'settings/steward',
        icon: 'sparkles-outline',
        getLabel: () => `${t('steward.settingsTitle')} (${t('steward.betaBadge')})`,
        keywords: ['steward', 'copilot', 'advisor', 'memory', 'preference', '大总管', '轻建议', '决策记忆', '偏好', '统计'],
    },
    {
        id: 'custom-instructions',
        groupId: 'agents',
        routeName: 'settings/custom-instructions',
        icon: 'document-text-outline',
        getLabel: () => t('settings.customInstructions'),
        keywords: ['custom', 'instructions', 'prompt', 'system prompt', '自定义', '指令', '提示词'],
    },
    {
        id: 'skills',
        groupId: 'agents',
        routeName: 'settings/skills',
        icon: 'cube-outline',
        getLabel: () => t('settingsSkills.title'),
        keywords: ['skills', 'skill', 'plugin', '技能'],
    },
    {
        id: 'device-environment',
        groupId: 'devices',
        routeName: 'settings/device-environment',
        icon: 'desktop-outline',
        getLabel: () => t('deviceEnvironment.title'),
        keywords: ['environment', 'device', 'tools', 'cli', 'update', 'codex', '环境', '设备环境', '开发工具', '升级'],
    },
    {
        id: 'machines',
        groupId: 'devices',
        routeName: 'settings/index',
        routeParams: { section: 'machines' },
        icon: 'laptop-outline',
        getLabel: () => t('settings.machines'),
        keywords: ['machines', 'devices', 'mac', 'host', 'daemon', 'online', 'offline', '设备', '电脑', '机器', '在线', '离线'],
    },
    {
        id: 'account',
        groupId: 'connections',
        routeName: 'settings/account',
        icon: 'key-outline',
        getLabel: () => t('settings.account'),
        keywords: ['account', 'secret', 'backup', 'key', 'logout', 'sign out', 'push', 'token', 'accounts', '账户', '账号', '密钥', '备份', '退出', '推送', '多账户'],
    },
    {
        id: 'authorized-apps',
        groupId: 'connections',
        routeName: 'settings/authorized-apps',
        icon: 'shield-checkmark-outline',
        getLabel: () => t('appAuthorization.listTitle'),
        keywords: ['authorized', 'apps', 'grants', 'permissions', 'oauth', '授权', '已授权应用', '权限'],
    },
    {
        id: 'temporary-previews',
        groupId: 'connections',
        routeName: 'settings/temporary-previews',
        icon: 'cloud-upload-outline',
        getLabel: () => t('interactivePreviews.title'),
        keywords: ['preview', 'cloudflare', 'tunnel', 'pages', 'temporary', '预览', '临时交互预览', '隧道'],
    },
    {
        id: 'connections',
        groupId: 'connections',
        routeName: 'settings/index',
        routeParams: { section: 'connections' },
        icon: 'link-outline',
        getLabel: (isZh) => (isZh ? '第三方连接' : 'Connected services'),
        keywords: ['connected', 'services', 'claude', 'anthropic', 'github', 'oauth', 'connect', '连接', '第三方', '已连接账户'],
    },
    {
        id: 'features',
        groupId: 'more',
        routeName: 'settings/features',
        icon: 'flask-outline',
        getLabel: () => t('settings.featuresTitle'),
        keywords: ['features', 'experiments', 'labs', 'privacy', 'analytics', 'thinking', 'fork', '功能', '实验', '隐私', '思考模式'],
    },
    {
        id: 'developer',
        groupId: 'more',
        routeName: 'dev/index',
        icon: 'construct-outline',
        getLabel: () => t('settings.developerTools'),
        keywords: ['developer', 'dev', 'debug', 'logs', 'ota', 'constants', '开发', '开发者', '调试', '日志'],
        developerOnly: true,
    },
    {
        id: 'about',
        groupId: 'more',
        routeName: 'settings/index',
        routeParams: { section: 'about' },
        icon: 'information-circle-outline',
        getLabel: () => t('settings.about'),
        keywords: ['about', 'version', 'changelog', 'whats new', 'github', 'issue', 'privacy', 'terms', '关于', '版本', '更新日志', '隐私政策', '服务条款', '报告问题'],
    },
    {
        id: 'profile',
        groupId: 'account',
        routeName: 'settings/profile',
        icon: 'person-outline',
        getLabel: () => t('settingsAccount.profile'),
        keywords: ['profile', 'name', 'avatar', 'display name', '个人资料', '头像', '昵称', '名字'],
        footerOnly: true,
    },
];

const GROUP_ORDER: ReadonlyArray<{ id: DesktopSettingsGroupId; headingHidden?: boolean }> = [
    { id: 'preferences', headingHidden: true },
    { id: 'agents' },
    { id: 'devices' },
    { id: 'connections' },
    { id: 'more' },
];

export function getDesktopSettingsNavGroups(showDeveloper: boolean): DesktopSettingsNavGroup[] {
    return GROUP_ORDER.map(({ id, headingHidden }) => ({
        id,
        headingHidden,
        getHeading: (isZh: boolean) => getGroupHeading(id, isZh),
        items: ALL_DESKTOP_SETTINGS_ITEMS.filter(
            (item) => item.groupId === id && !item.footerOnly && (!item.developerOnly || showDeveloper),
        ),
    })).filter((group) => group.items.length > 0);
}

export function getSearchableDesktopSettingsItems(showDeveloper: boolean): DesktopSettingsNavItem[] {
    return ALL_DESKTOP_SETTINGS_ITEMS.filter((item) => !item.developerOnly || showDeveloper);
}

export function getDesktopSettingsItemById(id: DesktopSettingsSectionId): DesktopSettingsNavItem {
    return ALL_DESKTOP_SETTINGS_ITEMS.find((item) => item.id === id) ?? ALL_DESKTOP_SETTINGS_ITEMS[0];
}

export function isInlineSettingsSection(value: unknown): value is DesktopSettingsInlineSection {
    return value === 'connections' || value === 'machines' || value === 'about';
}

export function isDesktopSettingsRoute(
    routeName: string,
    modalRoutes?: readonly { name: string }[],
): boolean {
    if (
        routeName === 'settings/index'
        || routeName.startsWith('settings/')
        || routeName === 'dev/index'
        || routeName.startsWith('dev/')
        || routeName === 'changelog'
        || routeName === 'machine/[id]'
    ) {
        return true;
    }
    if (routeName === 'accounts') {
        return Boolean(modalRoutes?.some((route) => route.name === 'settings/index' || route.name.startsWith('settings/')));
    }
    return false;
}

export function resolveActiveSettingsSection(
    routeName: string,
    params?: Record<string, unknown>,
): DesktopSettingsSectionId {
    if (routeName === 'settings/index') {
        const section = params?.section;
        if (isInlineSettingsSection(section)) return section;
        return 'appearance';
    }
    if (routeName === 'settings/appearance') return 'appearance';
    if (routeName === 'settings/language') return 'language';
    if (routeName === 'settings/sound') return 'sound';
    if (routeName === 'settings/archive') return 'archive';
    if (routeName === 'settings/voice' || routeName === 'settings/voice/language') return 'voice';
    if (routeName === 'settings/coding-agents') return 'coding-agents';
    if (routeName === 'settings/agents') return 'agents';
    if (routeName === 'settings/delegation-roles') return 'delegation-roles';
    if (routeName === 'settings/steward') return 'steward';
    if (routeName === 'settings/custom-instructions') return 'custom-instructions';
    if (routeName === 'settings/skills' || routeName === 'settings/skill') return 'skills';
    if (routeName === 'settings/device-environment') return 'device-environment';
    if (routeName === 'machine/[id]') return 'machines';
    if (routeName === 'settings/profile') return 'profile';
    if (routeName === 'settings/account' || routeName === 'accounts') return 'account';
    if (routeName === 'settings/authorized-apps') return 'authorized-apps';
    if (routeName === 'settings/temporary-previews') return 'temporary-previews';
    if (routeName === 'settings/connect/claude') return 'connections';
    if (routeName === 'settings/features') return 'features';
    if (routeName === 'dev/index' || routeName.startsWith('dev/')) return 'developer';
    if (routeName === 'changelog') return 'about';
    return 'appearance';
}

export function isSettingsDetailChildRoute(routeName: string): boolean {
    return (
        routeName === 'settings/skill'
        || routeName === 'settings/voice/language'
        || routeName === 'settings/connect/claude'
        || routeName === 'machine/[id]'
        || routeName === 'accounts'
        || routeName === 'changelog'
        || (routeName.startsWith('dev/') && routeName !== 'dev/index')
    );
}

export function searchDesktopSettings(
    query: string,
    items: readonly DesktopSettingsNavItem[],
    isZh: boolean,
): DesktopSettingsSearchResult[] {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return [];

    const scored: Array<{ score: number; result: DesktopSettingsSearchResult }> = [];
    for (const item of items) {
        const label = item.getLabel(isZh);
        const groupLabel = getGroupHeading(item.groupId, isZh);
        const lowerLabel = label.toLowerCase();
        const haystack = [lowerLabel, groupLabel.toLowerCase(), ...item.keywords.map((k) => k.toLowerCase())].join(' ');
        if (!tokens.every((token) => haystack.includes(token))) {
            continue;
        }
        let score = 1;
        if (lowerLabel.startsWith(tokens[0])) {
            score = 3;
        } else if (tokens.every((token) => lowerLabel.includes(token))) {
            score = 2;
        }
        scored.push({ score, result: { item, label, groupLabel } });
    }
    scored.sort((left, right) => right.score - left.score);
    return scored.map((entry) => entry.result);
}
