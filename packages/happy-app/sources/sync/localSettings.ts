import * as z from 'zod';
import { MIN_READING_WIDTH } from '@/utils/desktopReadingLayout';
import { isHealthCheckinSession } from '@/utils/healthLog';
import { AgentLauncherListSchema } from './settings';
import {
    DESKTOP_LEFT_PANEL_DEFAULT_WIDTH,
    DESKTOP_RIGHT_PANEL_DEFAULT_WIDTH,
} from '@/utils/desktopNavigationLayout';
import {
    buildRelationshipAdvisorConversationTitle,
    limitRelationshipAdvisorConversations,
    MAX_RELATIONSHIP_ADVISOR_CONVERSATIONS,
    MAX_RELATIONSHIP_ADVISOR_MESSAGES,
} from '@/components/relationship-advisor/relationshipAdvisorHistoryModel';
import {
    emptySidebarOrganization,
    SidebarOrganizationSchema,
} from './sidebarOrganization';
import { THEME_PACK_IDS, type ThemePackId } from '@/themePacksData';
import { DESKTOP_SKIN_IDS } from '@/desktopSkin';

//
// Schema
//

const RelationshipAdvisorMessageSchema = z.object({
    id: z.string().min(1).max(100),
    role: z.enum(['user', 'assistant']),
    text: z.string().max(12_000),
    createdAt: z.number().finite(),
    imageCount: z.number().int().min(0).max(4),
    imageKeys: z.array(z.string().regex(/^[A-Za-z0-9_-]{1,100}\.(?:jpg|png|webp)$/)).max(4).optional(),
});

const RelationshipAdvisorConversationSchema = z.object({
    id: z.string().min(1).max(100),
    title: z.string().max(120),
    createdAt: z.number().finite(),
    updatedAt: z.number().finite(),
    messages: z.array(RelationshipAdvisorMessageSchema).max(MAX_RELATIONSHIP_ADVISOR_MESSAGES),
});

const ThemePackSchema = z.enum(THEME_PACK_IDS as [ThemePackId, ...ThemePackId[]]);

const WebSoundChoiceSchema = z.enum(['off', 'approval', 'complete', 'error', 'start', 'submit']);
export const WebSoundSettingsSchema = z.object({
    enabled: z.boolean(),
    volume: z.number().min(0).max(1),
    scope: z.enum(['all', 'current', 'pinned']),
    muteViewedSession: z.boolean(),
    sounds: z.object({
        completed: WebSoundChoiceSchema,
        failed: WebSoundChoiceSchema,
        permission: WebSoundChoiceSchema,
        question: WebSoundChoiceSchema,
        started: WebSoundChoiceSchema,
    }),
});

export const webSoundSettingsDefaults: z.infer<typeof WebSoundSettingsSchema> = {
    enabled: false,
    volume: 0.3,
    scope: 'all',
    muteViewedSession: false,
    sounds: { completed: 'complete', failed: 'error', permission: 'approval', question: 'approval', started: 'off' },
};

export const MAX_DESKTOP_SESSION_RIGHT_PANEL_EXPANDED = 200;

export function normalizeDesktopSessionRightPanelExpanded(ids: readonly string[]): string[] {
    const seen = new Set<string>();
    const deduped: string[] = [];
    for (let i = ids.length - 1; i >= 0; i -= 1) {
        const id = ids[i];
        if (typeof id !== 'string' || id.length === 0 || id.length > 128 || seen.has(id)) continue;
        seen.add(id);
        deduped.push(id);
    }
    deduped.reverse();
    return deduped.slice(-MAX_DESKTOP_SESSION_RIGHT_PANEL_EXPANDED);
}

export function isDesktopSessionRightPanelCollapsed(
    expandedIds: readonly string[] | null | undefined,
    sessionRootId: string | null | undefined,
): boolean {
    if (!sessionRootId || !Array.isArray(expandedIds)) return true;
    return !expandedIds.includes(sessionRootId);
}

export function updateDesktopSessionRightPanelExpanded(
    expandedIds: readonly string[] | null | undefined,
    sessionRootId: string,
    collapsed: boolean,
): string[] {
    const current = Array.isArray(expandedIds) ? expandedIds : [];
    if (!sessionRootId || sessionRootId.length > 128) return current;
    if (collapsed) {
        if (!current.includes(sessionRootId)) return current;
        return current.filter((id) => id !== sessionRootId);
    }
    if (
        current.length > 0
        && current.length <= MAX_DESKTOP_SESSION_RIGHT_PANEL_EXPANDED
        && current[current.length - 1] === sessionRootId
        && current.indexOf(sessionRootId) === current.length - 1
    ) {
        return current;
    }
    return normalizeDesktopSessionRightPanelExpanded([
        ...current.filter((id) => id !== sessionRootId),
        sessionRootId,
    ]);
}

export const LocalSettingsSchema = z.object({
    sessionDiscussionModes: z.record(z.string(), z.boolean()).catch({}).describe("Device-local discussion mode by session"),
    // Developer settings (device-specific)
    debugMode: z.boolean().describe('Enable debug logging'),
    devModeEnabled: z.boolean().describe('Enable developer menu in settings'),
    voiceUpsellOverride: z.enum(['control', 'show-paywall-before-first-voice-chat', 'voice-onboarding-and-upsell']).nullable().describe('Developer-only local override for the voice-upsell PostHog flag'),
    themePreference: z.enum(['light', 'dark', 'adaptive']).describe('Theme preference: light, dark, or adaptive (follows system)'),
    themePack: z.enum(['caramel', 'gingham', 'terminal', 'acorn', 'sage', 'sakura', 'grape']).describe('Color theme pack (brand accent variant)'),
    desktopSkinId: z.enum(DESKTOP_SKIN_IDS).catch('default').describe('PC Web-only visual skin; does not replace the saved color theme'),
    desktopReadingWidth: z.number().int().min(MIN_READING_WIDTH).catch(960).describe('Preferred DreamSkin session body width in CSS pixels'),
    lastPublicShareThemePack: ThemePackSchema.catch('caramel').describe('Last color theme selected for a new public share'),
    mascot: z.enum(['hoodie', 'explorer', 'astro', 'barista', 'ninja', 'scientist', 'florist']).describe('Mascot character shown on the empty home screen and settings header'),
    markdownCopyV2: z.boolean().describe('Replace native paragraph selection with long-press modal for full markdown copy'),
    consoleLoggingEnabled: z.boolean().describe('Enable console output in production builds'),
    verboseLogging: z.boolean().describe('Log all network requests and responses'),
    desktopLeftSidebarCollapsed: z.boolean().describe('Collapse the desktop session sidebar'),
    desktopRightPanelCollapsed: z.boolean().describe('Collapse the desktop capability panel on non-session routes'),
    desktopSessionRightPanelExpanded: z.array(z.unknown())
        .transform((items): string[] => normalizeDesktopSessionRightPanelExpanded(
            items.filter((item): item is string => typeof item === 'string'),
        ))
        .catch([])
        .describe('Device-local session root IDs whose desktop right panel is remembered as expanded'),
    desktopLeftSidebarWidth: z.number().finite().describe('Preferred width of the desktop session sidebar'),
    desktopRightPanelWidth: z.number().finite().describe('Preferred width of the desktop capability panel'),
    sessionListLayout: z.enum(['projects', 'time']).describe('Preferred session sidebar grouping'),
    desktopSidebarMode: z.enum(['projects', 'lists', 'timeline', 'archive']).describe('Desktop session sidebar primary mode'),
    desktopSidebarListMode: z.enum(['projects', 'lists', 'timeline']).describe('Last desktop session-list view'),
    desktopProjectLocation: z.string().max(65536).nullable().catch(null).describe('Last visited project workspace route on this account and device'),
    sidebarUnassignedExpanded: z.boolean().describe('Whether the device-local Unassigned session list is expanded'),
    sidebarGroupExpansion: z.record(z.string(), z.boolean()).describe('Device-local expansion overrides for sidebar groups'),
    tagDetailsHideArchived: z.boolean().describe('Hide archived sessions in desktop Tag detail dialogs'),
    sidebarOrganization: SidebarOrganizationSchema.describe('Legacy device-local session Lists and Tags, retained for account-sync migration'),
    // 「Agent 空间模式」：进入某个「我的 Agent」后，左侧侧栏收敛为该 Agent 的专属工作台
    // （仅本空间会话 + 预设快捷指令 + 退出空间）。存 agent id；null 为全局视图。刻意放设备本地、
    // 不随账号同步（同 agents），避免被同步 churn 冲掉。
    agentSpaceId: z.string().nullable().describe('当前进入的「我的 Agent」空间（agent id），null 为全局视图'),
    hapticFeedbackEnabled: z.boolean().describe('Enable haptic (vibration) feedback for interactions'),
    webCompletionNotificationsEnabled: z.boolean().catch(true).describe('Browser-only task completion system notifications'),
    webSound: WebSoundSettingsSchema.catch(webSoundSettingsDefaults).describe('Browser-only session sound alerts'),
    // CLI version acknowledgments - keyed by machineId
    acknowledgedCliVersions: z.record(z.string(), z.string()).describe('Acknowledged CLI versions per machine'),
    // 「我的 Agent」启动预设。**刻意放在设备本地、不随账号同步**：账号设置是「单一加密 blob +
    // 乐观锁 + POST 整包覆盖、后写赢」，App 各种 churn 写入会把 agents 一起带上，某次本地为空即把
    // 服务器覆盖空，导致新建 Agent 退出重进就丢。放本地后任何同步/WS 回包都碰不到它，彻底解决。
    agents: AgentLauncherListSchema.describe('设备本地「我的 Agent」启动预设（不随账号同步）'),
    relationshipAdvisorConversations: z.array(RelationshipAdvisorConversationSchema)
        .max(MAX_RELATIONSHIP_ADVISOR_CONVERSATIONS)
        .describe('设备本地狗头军师会话历史'),
    relationshipAdvisorMessages: z.array(RelationshipAdvisorMessageSchema)
        .max(MAX_RELATIONSHIP_ADVISOR_MESSAGES)
        .describe('旧版设备本地狗头军师单对话，仅用于迁移'),
    healthSleepStructureView: z.enum(['bar', 'donut']).describe('健康打卡睡眠结构可视化：堆叠条/甜甜圈'),
    healthSleepTrendMetric: z.enum(['duration', 'score']).describe('健康打卡本周趋势指标：时长/评分'),
    healthActiveDomain: z.enum(['sleep', 'exercise', 'diet']).describe('健康打卡面板当前域：睡眠/运动/饮食'),
    usagePercentageDisplay: z.enum(['used', 'remaining']).catch('used').describe('Agent quota display mode: used vs remaining percentage'),
    usageRosterMode: z.enum(['detailed', 'compact']).catch('compact').describe('Agent usage roster layout: detailed vs compact'),
});

//
// NOTE: Local settings are device-specific and should NOT be synced.
// These are preferences that make sense to be different on each device.
//

const LocalSettingsSchemaPartial = LocalSettingsSchema.passthrough().partial();

export type LocalSettings = z.infer<typeof LocalSettingsSchema>;

//
// Defaults
//

export const localSettingsDefaults: LocalSettings = {
    sessionDiscussionModes: {},
    debugMode: false,
    devModeEnabled: false,
    voiceUpsellOverride: null,
    themePreference: 'adaptive',
    themePack: 'caramel',
    desktopSkinId: 'default',
    desktopReadingWidth: 960,
    lastPublicShareThemePack: 'caramel',
    mascot: 'hoodie',
    markdownCopyV2: false,
    consoleLoggingEnabled: false,
    verboseLogging: false,
    desktopLeftSidebarCollapsed: false,
    desktopRightPanelCollapsed: true,
    desktopSessionRightPanelExpanded: [],
    desktopLeftSidebarWidth: DESKTOP_LEFT_PANEL_DEFAULT_WIDTH,
    desktopRightPanelWidth: DESKTOP_RIGHT_PANEL_DEFAULT_WIDTH,
    sessionListLayout: 'projects',
    desktopSidebarMode: 'projects',
    desktopSidebarListMode: 'projects',
    desktopProjectLocation: null,
    sidebarUnassignedExpanded: false,
    sidebarGroupExpansion: {},
    tagDetailsHideArchived: false,
    sidebarOrganization: {
        lists: [],
        tags: [],
        sessions: {},
    },
    agentSpaceId: null,
    hapticFeedbackEnabled: true,
    webCompletionNotificationsEnabled: true,
    webSound: webSoundSettingsDefaults,
    acknowledgedCliVersions: {},
    agents: [],
    relationshipAdvisorConversations: [],
    relationshipAdvisorMessages: [],
    healthSleepStructureView: 'bar',
    healthSleepTrendMetric: 'duration',
    healthActiveDomain: 'sleep',
    usagePercentageDisplay: 'used',
    usageRosterMode: 'compact',
};
Object.freeze(localSettingsDefaults);

//
// Parsing
//

function removeDeprecatedLocalSettings(settings: unknown): unknown {
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
        return settings;
    }

    const {
        askApi: _askApi,
        commandPaletteEnabled: _commandPaletteEnabled,
        commandPaletteShortcutMigrated: _commandPaletteShortcutMigrated,
        ...remainingSettings
    } = settings as Record<string, unknown>;

    return remainingSettings;
}

function migrateLegacyAgentSpaceTypes(settings: unknown): unknown {
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
        return settings;
    }

    const agents = (settings as { agents?: unknown }).agents;
    if (!Array.isArray(agents)) {
        return settings;
    }

    let changed = false;
    const migratedAgents = agents.map((agent) => {
        if (!agent || typeof agent !== 'object' || Array.isArray(agent) || Object.prototype.hasOwnProperty.call(agent, 'spaceType')) {
            return agent;
        }

        changed = true;
        const path = typeof (agent as { path?: unknown }).path === 'string'
            ? (agent as { path: string }).path
            : undefined;
        return {
            ...agent,
            spaceType: isHealthCheckinSession(path) ? 'health' : 'default',
        };
    });

    return changed ? { ...settings, agents: migratedAgents } : settings;
}

function migrateLegacyRelationshipAdvisorMessages(settings: unknown): unknown {
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return settings;

    const value = settings as {
        relationshipAdvisorConversations?: unknown;
        relationshipAdvisorMessages?: unknown;
    };
    if (Array.isArray(value.relationshipAdvisorConversations)
        || !Array.isArray(value.relationshipAdvisorMessages)
        || value.relationshipAdvisorMessages.length === 0) {
        return settings;
    }

    const parsedMessages = z.array(RelationshipAdvisorMessageSchema)
        .max(MAX_RELATIONSHIP_ADVISOR_MESSAGES)
        .safeParse(value.relationshipAdvisorMessages);
    if (!parsedMessages.success || parsedMessages.data.length === 0) return settings;

    const createdAt = parsedMessages.data[0]?.createdAt ?? Date.now();
    const updatedAt = parsedMessages.data.at(-1)?.createdAt ?? createdAt;
    return {
        ...settings,
        relationshipAdvisorConversations: [{
            id: 'legacy-relationship-advisor',
            title: buildRelationshipAdvisorConversationTitle(parsedMessages.data),
            createdAt,
            updatedAt,
            messages: parsedMessages.data,
        }],
        relationshipAdvisorMessages: [],
    };
}

function migrateLegacyDesktopSidebarMode(settings: unknown): unknown {
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return settings;

    const value = settings as Record<string, unknown>;
    if (value.desktopSidebarMode !== 'history') return settings;

    return { ...value, desktopSidebarMode: 'archive' };
}

export function localSettingsParse(settings: unknown): LocalSettings {
    const parsed = LocalSettingsSchemaPartial.safeParse(
        removeDeprecatedLocalSettings(
            migrateLegacyDesktopSidebarMode(
                migrateLegacyRelationshipAdvisorMessages(migrateLegacyAgentSpaceTypes(settings)),
            ),
        ),
    );
    if (!parsed.success) {
        return { ...localSettingsDefaults };
    }
    // The schema passes unknown settings through, including the retired desktop preference.
    delete parsed.data.zenMode;
    return {
        ...localSettingsDefaults,
        ...parsed.data,
        desktopSidebarMode: parsed.data.desktopSidebarMode
            ?? (parsed.data.sessionListLayout === 'time' ? 'timeline' : localSettingsDefaults.desktopSidebarMode),
        desktopSidebarListMode: parsed.data.desktopSidebarListMode
            ?? (parsed.data.desktopSidebarMode === 'projects'
                || parsed.data.desktopSidebarMode === 'lists'
                || parsed.data.desktopSidebarMode === 'timeline'
                ? parsed.data.desktopSidebarMode
                : parsed.data.sessionListLayout === 'time'
                    ? 'timeline'
                    : localSettingsDefaults.desktopSidebarListMode),
        sidebarGroupExpansion: parsed.data.sidebarGroupExpansion
            ?? (parsed.data.sidebarUnassignedExpanded
                ? { 'lists:unassigned': true }
                : localSettingsDefaults.sidebarGroupExpansion),
        relationshipAdvisorConversations: limitRelationshipAdvisorConversations(
            parsed.data.relationshipAdvisorConversations ?? localSettingsDefaults.relationshipAdvisorConversations,
        ),
    };
}

//
// Applying changes
//

export function applyLocalSettings(settings: LocalSettings, delta: Partial<LocalSettings>): LocalSettings {
    return { ...localSettingsDefaults, ...settings, ...delta };
}
