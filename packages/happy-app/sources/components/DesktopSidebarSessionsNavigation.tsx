import { useSidebarReadingOrder } from './sidebarReadingOrder';
import { supportedCodingAgentIds } from '@slopus/happy-wire';
import { useWebPopoverDismiss } from '@/hooks/useWebPopoverDismiss';
import * as React from 'react';
import {
    AccessibilityInfo,
    FlatList,
    Platform,
    Pressable,
    ScrollView,
    TextInput,
    View,
    findNodeHandle,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { usePathname, useRouter } from 'expo-router';
import { mq, StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Text } from '@/components/StyledText';
import { Typography } from '@/constants/Typography';
import { useNewSessionDraft } from '@/hooks/useNewSessionDraft';
import { useVisibleSessionListViewData } from '@/hooks/useVisibleSessionListViewData';
import { Modal } from '@/modal';
import {
    useAllMachines,
    useLocalSettingMutable,
    useLocalSettingUpdater,
    useSessionListViewData,
    useSetting,
    useSettingUpdater,
    type SessionRowData,
} from '@/sync/storage';
import type { NewSessionAgentType } from '@/sync/persistence';
import { t } from '@/text';
import { SessionSnoozeReminder, SessionSnoozeSection, useSessionSnoozeGroups } from './SessionSnoozeSection';
import { MainView } from './MainView';
import { SidebarScrollProvider, useSidebarScrollState } from './SidebarScrollState';
import { DesktopDialogFrame } from './DesktopDialogFrame';
import { DesktopShortcutTooltip } from './DesktopShortcutTooltip';
import {
    DesktopTagActionsPopover,
    DesktopTagDetailDialog,
    type DesktopTagActionsAnchor,
} from './DesktopTagDialog';
import { PathPickerContent, PickerContent, type PickerItem } from './SessionConfigPanel';
import { SessionOrganizerDialog } from './SessionOrganizerDialog';
import {
    registerSidebarDraggable,
    registerSidebarDropTarget,
    type SidebarDragData,
    type SidebarDropPosition,
} from './sidebarDrag';
import {
    buildSidebarSessionIndex,
    buildSidebarTagSessionGroups,
    createSidebarOrganizationId,
    normalizeSidebarTagName,
    moveSidebarSessionToList,
    organizeSessionWithCreatedTags,
    reorderSidebarList,
    removeSidebarList,
    removeSidebarTag,
    SIDEBAR_LIST_COLORS,
    SIDEBAR_LIST_MAX_COUNT,
    SIDEBAR_LIST_NAME_MAX_LENGTH,
    SIDEBAR_TAG_MAX_COUNT,
    type SidebarList,
    type SidebarListColor,
    type SidebarOrganization,
    type SidebarTag,
} from '@/sync/sidebarOrganization';
import { isMachineOnline } from '@/utils/machineUtils';
import { formatPathRelativeToHome } from '@/utils/sessionUtils';
import { isScratchSessionPath } from '@/utils/scratchWorkspace';
import { CompactSessionRow } from './ActiveSessionsGroupCompact';
import { useSessionManagementPreferences } from '@/hooks/useSessionManagementPreferences';
import { SessionHistoryList } from './SessionHistoryList';
import { SessionListRecovery } from './SessionListRecovery';
import { SidebarBotsSection } from './bots/SidebarBotsSection';
import { isSidebarGroupExpanded, setSidebarGroupExpanded } from '@/utils/sidebarGroupExpansion';

const AGENT_TYPES = supportedCodingAgentIds satisfies readonly NewSessionAgentType[];
const AGENT_LABEL_KEYS = {
    codex: 'agentInput.agent.codex',
    claude: 'agentInput.agent.claude',
    opencode: 'agentInput.agent.opencode',
    antigravity: 'agentInput.agent.antigravity',
    gemini: 'agentInput.agent.gemini',
    openclaw: 'agentInput.agent.openclaw',
} as const;
const COLOR_LABEL_KEYS: Record<SidebarListColor, 'sidebarLists.colors.blue' | 'sidebarLists.colors.green' | 'sidebarLists.colors.purple' | 'sidebarLists.colors.orange' | 'sidebarLists.colors.pink'> = {
    blue: 'sidebarLists.colors.blue',
    green: 'sidebarLists.colors.green',
    purple: 'sidebarLists.colors.purple',
    orange: 'sidebarLists.colors.orange',
    pink: 'sidebarLists.colors.pink',
};

function getListColors(colors: any): Record<SidebarListColor, string> {
    return {
        blue: colors.textLink,
        green: colors.success,
        purple: colors.particle.accent,
        orange: colors.accent,
        pink: colors.deleteAction,
    };
}

const stylesheet = StyleSheet.create((theme) => ({
    container: { flex: 1, minHeight: 0 },
    desktopHeader: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, minHeight: 50, gap: 4, position: 'relative', zIndex: 30 },
    desktopHeaderTabs: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    desktopBrand: { color: theme.colors.text, fontSize: 17, flex: 1, ...Typography.default('semiBold') },
    desktopHeaderIcon: { alignItems: 'center', justifyContent: 'center', borderRadius: 7, width: 32, height: 32 },
    desktopHeaderSelected: { backgroundColor: theme.colors.surfaceSelected },
    desktopHeaderPressed: { backgroundColor: theme.colors.surfacePressed },
    desktopNewSession: { flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 38, borderRadius: 8, marginHorizontal: 10, paddingHorizontal: 10 },
    desktopNewSessionText: { color: theme.colors.text, fontSize: 13, ...Typography.default('semiBold') },
    tabs: {
        flexDirection: 'row',
        minHeight: 44,
        marginHorizontal: 10,
        marginTop: 1,
        position: 'relative',
    },
    tabTrack: {
        backgroundColor: theme.colors.surfaceHigh,
        borderRadius: 7,
        bottom: 7,
        left: 0,
        position: 'absolute',
        right: 0,
        top: 7,
    },
    tab: {
        alignItems: 'center',
        flex: 1,
        justifyContent: 'center',
        minHeight: 44,
    },
    tabVisual: {
        alignItems: 'center',
        borderRadius: 6,
        height: 30,
        justifyContent: 'center',
        width: '100%',
    },
    tabSelected: { backgroundColor: theme.colors.surface },
    tabPressed: { backgroundColor: theme.colors.surfacePressed },
    tabText: { color: theme.colors.textSecondary, fontSize: 13, ...Typography.default('semiBold') },
    tabTextSelected: { color: theme.colors.text },
    listsScroll: { flex: 1, minHeight: 0 },
    listsContent: { paddingBottom: 24, paddingTop: 10 },
    sectionHeader: {
        alignItems: 'center',
        flexDirection: 'row',
        minHeight: {
            [mq.only.width(0, 768)]: 44,
            [mq.only.width(768)]: 32,
        },
        paddingLeft: 16,
        paddingRight: 10,
    },
    sectionTitle: { color: theme.colors.groupped.sectionTitle, flex: 1, fontSize: 13, ...Typography.default('semiBold') },
    iconButton: {
        alignItems: 'center',
        borderRadius: 7,
        height: {
            [mq.only.width(0, 768)]: 44,
            [mq.only.width(768)]: 28,
        },
        justifyContent: 'center',
        width: {
            [mq.only.width(0, 768)]: 44,
            [mq.only.width(768)]: 28,
        },
    },
    iconButtonPressed: { backgroundColor: theme.colors.surfacePressed },
    listBlock: { marginBottom: 2, position: 'relative' },
    listRow: {
        alignItems: 'center',
        flexDirection: 'row',
        gap: 8,
        minHeight: 46,
        paddingHorizontal: 10,
    },
    listRowMain: {
        alignItems: 'center',
        alignSelf: 'stretch',
        flex: 1,
        flexDirection: 'row',
        gap: 8,
        minWidth: 0,
    },
    listRowPressed: { backgroundColor: theme.colors.surfacePressed },
    listDropTarget: {
        backgroundColor: theme.colors.surfaceSelected,
        borderColor: theme.colors.textLink,
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
    },
    listDropIndicator: {
        backgroundColor: theme.colors.textLink,
        borderRadius: 2,
        height: 2,
        left: 12,
        pointerEvents: 'none',
        position: 'absolute',
        right: 12,
        zIndex: 2,
    },
    listDropIndicatorBefore: { top: -2 },
    listDropIndicatorAfter: { bottom: -2 },
    listGlyph: { alignItems: 'center', borderRadius: 7, height: 30, justifyContent: 'center', width: 30 },
    listCopy: { flex: 1, minWidth: 0 },
    listName: { color: theme.colors.text, fontSize: 14, ...Typography.default('semiBold') },
    listMeta: { color: theme.colors.textSecondary, fontSize: 11, marginTop: 1, ...Typography.default() },
    count: { color: theme.colors.textSecondary, fontSize: 12, ...Typography.default() },
    sessionRowDragging: { backgroundColor: theme.colors.surfacePressed, opacity: 0.52, transform: [{ scale: 0.99 }] },
    sessionRowNested: {
        borderLeftColor: theme.colors.divider,
        borderLeftWidth: StyleSheet.hairlineWidth,
        marginLeft: 30,
        paddingLeft: 10,
    },
    newSessionRow: {
        alignItems: 'center',
        borderLeftColor: theme.colors.divider,
        borderLeftWidth: StyleSheet.hairlineWidth,
        flexDirection: 'row',
        gap: 8,
        marginLeft: 30,
        marginRight: 8,
        minHeight: 44,
        paddingHorizontal: 10,
    },
    newSessionText: { color: theme.colors.textSecondary, flex: 1, fontSize: 12, ...Typography.default('semiBold') },
    tagSection: { marginTop: 10 },
    tags: { gap: 2, paddingHorizontal: 8 },
    tagRow: {
        alignItems: 'center',
        borderRadius: 8,
        flexDirection: 'row',
        minHeight: 40,
        paddingHorizontal: 4,
    },
    tagRowSelected: { backgroundColor: theme.colors.surfaceSelected },
    tagRowMain: { alignItems: 'center', alignSelf: 'stretch', flex: 1, flexDirection: 'row', gap: 9, minWidth: 0, paddingHorizontal: 7 },
    tagRowPressed: { backgroundColor: theme.colors.surfacePressed },
    tagText: { color: theme.colors.text, flex: 1, fontSize: 13, ...Typography.default('semiBold') },
    tagDot: { borderRadius: 3, height: 6, width: 6 },
    tagCount: { color: theme.colors.textSecondary, fontSize: 12, minWidth: 20, textAlign: 'right', ...Typography.default() },
    empty: { color: theme.colors.textSecondary, fontSize: 12, paddingHorizontal: 16, paddingVertical: 12, ...Typography.default() },
    modalRoot: { alignItems: 'center', flex: 1, justifyContent: 'center', padding: 20 },
    modalBackdrop: { backgroundColor: theme.colors.shadow.color, bottom: 0, left: 0, opacity: 0.28, position: 'absolute', right: 0, top: 0 },
    dialog: {
        backgroundColor: theme.colors.surface,
        borderColor: theme.colors.divider,
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
        maxHeight: '86%',
        maxWidth: 520,
        overflow: 'hidden',
        shadowColor: theme.colors.shadow.color,
        shadowOffset: { width: 0, height: 10 },
        shadowOpacity: theme.colors.shadow.opacity,
        shadowRadius: 24,
        width: '100%',
    },
    dialogHeader: { alignItems: 'center', borderBottomColor: theme.colors.divider, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', minHeight: 54, paddingHorizontal: 16 },
    dialogTitle: { color: theme.colors.text, flex: 1, fontSize: 17, ...Typography.default('semiBold') },
    dialogBody: { padding: 16 },
    field: { gap: 7, marginBottom: 16 },
    fieldLabel: { color: theme.colors.textSecondary, fontSize: 12, ...Typography.default('semiBold') },
    input: {
        backgroundColor: theme.colors.surfaceHigh,
        borderColor: theme.colors.divider,
        borderRadius: 7,
        borderWidth: StyleSheet.hairlineWidth,
        color: theme.colors.text,
        fontSize: 14,
        minHeight: {
            [mq.only.width(0, 768)]: 44,
            [mq.only.width(768)]: 40,
        },
        paddingHorizontal: 11,
        paddingVertical: 8,
    },
    multilineInput: { minHeight: 88, textAlignVertical: 'top' },
    editorSettingTrigger: {
        alignItems: 'center',
        backgroundColor: theme.colors.surface,
        borderRadius: 7,
        flexDirection: 'row',
        gap: 10,
        minHeight: {
            [mq.only.width(0, 768)]: 44,
            [mq.only.width(768)]: 42,
        },
        paddingHorizontal: 12,
    },
    editorSettingTriggerPressed: { backgroundColor: theme.colors.surfacePressed },
    editorSettingTriggerExpanded: { backgroundColor: theme.colors.surfaceSelected },
    editorSettingTriggerDisabled: { opacity: 0.5 },
    editorSettingValue: { color: theme.colors.text, flex: 1, fontSize: 13, ...Typography.default(), textAlign: 'right' },
    editorSettingChoices: { paddingTop: 8 },
    choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
    choice: {
        alignItems: 'center',
        borderColor: theme.colors.divider,
        borderRadius: 7,
        borderWidth: StyleSheet.hairlineWidth,
        flexDirection: 'row',
        gap: 6,
        minHeight: {
            [mq.only.width(0, 768)]: 44,
            [mq.only.width(768)]: 34,
        },
        paddingHorizontal: 10,
    },
    choiceSelected: { backgroundColor: theme.colors.surfaceSelected },
    choiceText: { color: theme.colors.text, fontSize: 12, ...Typography.default() },
    dialogFooter: { borderTopColor: theme.colors.divider, borderTopWidth: StyleSheet.hairlineWidth, flexDirection: 'row', gap: 8, justifyContent: 'flex-end', padding: 12 },
    button: {
        alignItems: 'center',
        borderRadius: 7,
        justifyContent: 'center',
        minHeight: {
            [mq.only.width(0, 768)]: 44,
            [mq.only.width(768)]: 36,
        },
        minWidth: 76,
        paddingHorizontal: 14,
    },
    secondaryButton: { backgroundColor: theme.colors.surfaceHigh },
    destructiveButton: { marginRight: 'auto' },
    destructiveButtonText: { color: theme.colors.deleteAction, fontSize: 13, ...Typography.default('semiBold') },
    primaryButton: { backgroundColor: theme.colors.button.primary.background },
    buttonDisabled: { opacity: 0.45 },
    secondaryButtonText: { color: theme.colors.text, fontSize: 13, ...Typography.default('semiBold') },
    primaryButtonText: { color: theme.colors.button.primary.tint, fontSize: 13, ...Typography.default('semiBold') },
    colorChoice: {
        alignItems: 'center',
        height: {
            [mq.only.width(0, 768)]: 44,
            [mq.only.width(768)]: 28,
        },
        justifyContent: 'center',
        width: {
            [mq.only.width(0, 768)]: 44,
            [mq.only.width(768)]: 28,
        },
    },
    colorSwatch: { borderRadius: 10, height: 20, width: 20 },
    colorChoiceSelected: { borderColor: theme.colors.text, borderWidth: 2 },
    assignmentRow: {
        alignItems: 'center',
        flexDirection: 'row',
        gap: 9,
        minHeight: {
            [mq.only.width(0, 768)]: 44,
            [mq.only.width(768)]: 40,
        },
    },
    check: { alignItems: 'center', borderColor: theme.colors.divider, borderRadius: 5, borderWidth: 1, height: 20, justifyContent: 'center', width: 20 },
    checkSelected: { backgroundColor: theme.colors.accent, borderColor: theme.colors.accent },
    assignmentLabel: { color: theme.colors.text, flex: 1, fontSize: 13, ...Typography.default() },
}));

type DesktopSidebarHeaderProps = {
    onNewSession?: () => void;
    onSearch?: () => void;
    onSelectView?: () => void;
    mode?: 'projects' | 'lists' | 'timeline' | 'archive';
    onModeChange?: (mode: 'projects' | 'lists' | 'timeline') => void;
};

/** A single set of desktop actions stays available across all sidebar surfaces. */
export const DesktopSidebarHeader = React.memo(function DesktopSidebarHeader({ onNewSession, onSearch, onSelectView, mode: controlledMode, onModeChange }: DesktopSidebarHeaderProps) {
    const [storedMode, setMode] = useLocalSettingMutable('desktopSidebarMode');
    const mode = controlledMode ?? storedMode;
    const [, setListMode] = useLocalSettingMutable('desktopSidebarListMode');
    const [tooltip, setTooltip] = React.useState<'lists' | 'timeline' | 'search' | null>(null);
    const [newSessionHovered, setNewSessionHovered] = React.useState(false);
    const styles = stylesheet;

    const selectView = (value: 'lists' | 'timeline') => {
        const next = mode === value ? 'projects' : value;
        if (onModeChange) onModeChange(next);
        else { setListMode(next); setMode(next); }
        setTooltip(null);
        onSelectView?.();
    };

    return <>
        <View style={styles.desktopHeader}>
            <Text style={styles.desktopBrand}>Paws</Text>
            <View style={styles.desktopHeaderTabs}>
                {(['lists', 'timeline'] as const).map(value => {
                    const selected = mode === value;
                    const label = t(value === 'lists' ? 'sidebar.listsTab' : 'sidebar.timelineTab');
                    return <View key={value}>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={label}
                            accessibilityState={{ selected }}
                            aria-pressed={selected}
                            onHoverIn={() => setTooltip(value)}
                            onHoverOut={() => setTooltip(null)}
                            onFocus={() => setTooltip(value)}
                            onBlur={() => setTooltip(null)}
                            onPress={() => selectView(value)}
                            testID={`desktop-sidebar-tab-${value}`}
                            style={({ pressed }) => [styles.desktopHeaderIcon, selected && styles.desktopHeaderSelected, pressed && styles.desktopHeaderPressed]}
                        ><Feather name={value === 'lists' ? 'list' : 'bell'} size={17} color={selected ? styles.tabTextSelected.color : styles.tabText.color} /></Pressable>
                        <DesktopShortcutTooltip align="right" label={label} testID={`desktop-sidebar-header-tooltip-${value}`} visible={tooltip === value} />
                    </View>;
                })}
                <View>
                    <Pressable accessibilityRole="button" accessibilityLabel={t('sidebar.searchSessions')} onHoverIn={() => setTooltip('search')} onHoverOut={() => setTooltip(null)} onFocus={() => setTooltip('search')} onBlur={() => setTooltip(null)} onPress={() => { setTooltip(null); onSearch?.(); }} testID="desktop-sidebar-header-search" style={({ pressed }) => [styles.desktopHeaderIcon, pressed && styles.desktopHeaderPressed]}><Feather name="search" size={17} color={styles.tabText.color} /></Pressable>
                    <DesktopShortcutTooltip align="right" label={t('sidebar.searchSessions')} testID="desktop-sidebar-header-tooltip-search" visible={tooltip === 'search'} />
                </View>
            </View>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={t('sidebar.newSession')} onHoverIn={() => setNewSessionHovered(true)} onHoverOut={() => setNewSessionHovered(false)} onPress={onNewSession} testID="desktop-sidebar-header-new-session" style={({ pressed }) => [styles.desktopNewSession, (pressed || newSessionHovered) && styles.desktopHeaderPressed]}><Feather name="edit" size={17} color={styles.tabTextSelected.color} /><Text style={styles.desktopNewSessionText}>{t('sidebar.newSession')}</Text></Pressable>

    </>;
});

export const DesktopSidebarSessionsNavigation = React.memo(({ transparentSidebar = false, desktopHeader = false, onNewSession, onSearch }: { transparentSidebar?: boolean; desktopHeader?: boolean; onNewSession?: () => void; onSearch?: () => void }) => {
    return <SidebarScrollProvider><SidebarSessionsNavigationContent transparentSidebar={transparentSidebar} desktopHeader={desktopHeader} onNewSession={onNewSession} onSearch={onSearch} /></SidebarScrollProvider>;
});

function SidebarSessionsNavigationContent({ transparentSidebar, desktopHeader, onNewSession, onSearch }: { transparentSidebar: boolean; desktopHeader: boolean; onNewSession?: () => void; onSearch?: () => void }) {
    const [mode, setMode] = useLocalSettingMutable('desktopSidebarMode');
    const [, setListMode] = useLocalSettingMutable('desktopSidebarListMode');
    const styles = stylesheet;

    const selectListMode = React.useCallback((value: 'projects' | 'lists' | 'timeline') => {
        setListMode(value);
        setMode(value);
    }, [setListMode, setMode]);

    return (
        <View style={styles.container} testID="desktop-sidebar-session-navigation">
            {desktopHeader ? (
                <DesktopSidebarHeader mode={mode} onModeChange={selectListMode} onNewSession={onNewSession} onSearch={onSearch} />
            ) : mode !== 'archive' ? (
                <View accessibilityRole="tablist" style={styles.tabs}>
                    <View pointerEvents="none" style={styles.tabTrack} />
                    {(['projects', 'lists', 'timeline'] as const).map((value) => {
                        const selected = mode === value;
                        return (
                            <Pressable
                                aria-selected={selected}
                                accessibilityRole="tab"
                                accessibilityState={{ selected }}
                                key={value}
                                onPress={() => selectListMode(value)}
                                style={styles.tab}
                                testID={`desktop-sidebar-tab-${value}`}
                            >
                                {({ pressed }) => (
                                    <View style={[styles.tabVisual, selected && styles.tabSelected, pressed && styles.tabPressed]} testID={`desktop-sidebar-tab-${value}-visual`}>
                                        <Text style={[styles.tabText, selected && styles.tabTextSelected]}>
                                            {value === 'projects'
                                                ? t('sidebar.projectsTab')
                                                : value === 'lists'
                                                    ? t('sidebar.listsTab')
                                                    : t('sidebar.timelineTab')}
                                        </Text>
                                    </View>
                                )}
                            </Pressable>
                        );
                    })}
                </View>
            ) : null}
            {mode !== 'archive' ? <SessionListRecovery /> : null}
            {mode !== 'archive' ? <SidebarBotsSection transparentSidebar={transparentSidebar} /> : null}
            {mode === 'archive'
                ? <SessionHistoryList variant="sidebar" />
                : mode === 'lists'
                ? <SidebarListsView />
                : <MainView desktopSections={desktopHeader} sessionListLayout={mode === 'timeline' ? 'time' : 'projects'} variant="sidebar" transparentSidebar={transparentSidebar} />}
        </View>
    );
}

type SidebarVirtualRow =
    | { key: string; type: 'later'; count: number }
    | { key: string; type: 'due'; session: SessionRowData }
    | { key: string; type: 'section'; section: 'lists' | 'tags' }
    | { key: string; type: 'list'; list: SidebarList }
    | { key: string; type: 'unassigned' }
    | { key: string; type: 'new-session'; list: SidebarList }
    | { key: string; type: 'session'; session: SessionRowData; nested: boolean }
    | { key: string; type: 'empty'; label: string; nested: boolean }
    | { key: string; type: 'tags' };

function WebDropTarget({ active, children, draggableEntity, draggableId, dropPosition, onDragEnd, onDragStart, onDrop, onTargetChange, onTargetLeave, style, targetId, testID }: {
    active: boolean;
    children: React.ReactNode;
    draggableEntity?: SidebarDragData['entity'];
    draggableId?: string;
    dropPosition: SidebarDropPosition | null;
    onDragEnd?: () => void;
    onDragStart?: (data: SidebarDragData) => void;
    onDrop: (targetId: string, data: SidebarDragData, position: SidebarDropPosition | null) => void;
    onTargetChange: (targetId: string, data: SidebarDragData, position: SidebarDropPosition | null) => void;
    onTargetLeave: (targetId: string) => void;
    style?: React.ComponentProps<typeof View>['style'];
    targetId: string;
    testID: string;
}) {
    const ref = React.useRef<View>(null);

    React.useEffect(() => {
        if (Platform.OS !== 'web') return;
        const element = ref.current as unknown as HTMLElement | null;
        if (!element) return;
        const cleanups = [registerSidebarDropTarget({
            element,
            onDrop: (data, position) => onDrop(targetId, data, position),
            onTargetChange: (data, position) => onTargetChange(targetId, data, position),
            onTargetLeave: () => onTargetLeave(targetId),
            targetId,
        })];
        if (draggableEntity && draggableId) {
            cleanups.push(registerSidebarDraggable({
                data: { entity: draggableEntity, id: draggableId, type: 'paws-sidebar-drag' },
                element,
                onDragStart: (data) => onDragStart?.(data),
                onDrop: () => onDragEnd?.(),
            }));
        }
        return () => cleanups.forEach((cleanup) => cleanup());
    }, [draggableEntity, draggableId, onDragEnd, onDragStart, onDrop, onTargetChange, onTargetLeave, targetId]);

    return (
        <View ref={ref} style={[style, active && stylesheet.listDropTarget]} testID={testID}>
            {children}
            {dropPosition ? (
                <View
                    style={[stylesheet.listDropIndicator, dropPosition === 'before' ? stylesheet.listDropIndicatorBefore : stylesheet.listDropIndicatorAfter]}
                    testID={`sidebar-list-drop-indicator-${dropPosition}`}
                />
            ) : null}
        </View>
    );
}

function SidebarListsView() {
    const styles = stylesheet;
    const { theme } = useUnistyles();
    const router = useRouter();
    const listColors = getListColors(theme.colors);
    const pathname = usePathname();
    const data = useVisibleSessionListViewData();
    const tagData = useSessionListViewData();
    const organization = useSetting('sidebarOrganization');
    const updateOrganization = useSettingUpdater('sidebarOrganization');
    const [sidebarGroupExpansion] = useLocalSettingMutable('sidebarGroupExpansion');
    const updateSidebarGroupExpansion = useLocalSettingUpdater('sidebarGroupExpansion');
    const [tagDetailsHideArchived, setTagDetailsHideArchived] = useLocalSettingMutable('tagDetailsHideArchived');
    const [selectedTagId, setSelectedTagId] = React.useState<string | null>(null);
    const [tagActionsAnchor, setTagActionsAnchor] = React.useState<DesktopTagActionsAnchor | null>(null);
    const [editorVisible, setEditorVisible] = React.useState(false);
    const [editingList, setEditingList] = React.useState<SidebarList | null>(null);
    const [organizingSession, setOrganizingSession] = React.useState<SessionRowData | null>(null);
    const [draggedSessionId, setDraggedSessionId] = React.useState<string | null>(null);
    const [draggedListId, setDraggedListId] = React.useState<string | null>(null);
    const [dropFeedback, setDropFeedback] = React.useState<{
        entity: SidebarDragData['entity'];
        listId: string;
        position: SidebarDropPosition | null;
    } | null>(null);
    const selectedSessionId = pathname.startsWith('/session/') ? pathname.split('/')[2] : null;
    const allSessions = React.useMemo(() => {
        if (!data) return [];
        const byId = new Map<string, SessionRowData>();
        data.forEach((item) => {
            if (item.type === 'active-sessions') item.sessions.forEach((session) => byId.set(session.id, session));
            if (item.type === 'session') byId.set(item.session.id, item.session);
        });
        return Array.from(byId.values());
    }, [data]);
    const { sessions, later, due, expanded, toggle } = useSessionSnoozeGroups(allSessions);
    const tagSessions = React.useMemo(() => {
        if (!tagData) return [];
        const byId = new Map<string, SessionRowData>();
        tagData.forEach((item) => {
            if (item.type === 'active-sessions') item.sessions.forEach((session) => byId.set(session.id, session));
            if (item.type === 'session') byId.set(item.session.id, item.session);
        });
        return Array.from(byId.values());
    }, [tagData]);
    const sessionIndex = React.useMemo(
        () => buildSidebarSessionIndex(sessions, organization.sessions),
        [organization.sessions, sessions],
    );
    const tagAssociationCounts = React.useMemo(() => {
        const counts = new Map<string, number>();
        Object.values(organization.sessions).forEach((assignment) => {
            assignment.tagIds.forEach((tagId) => counts.set(tagId, (counts.get(tagId) ?? 0) + 1));
        });
        return counts;
    }, [organization.sessions]);
    const selectedTag = React.useMemo(
        () => organization.tags.find((tag) => tag.id === selectedTagId) ?? null,
        [organization.tags, selectedTagId],
    );
    const selectedTagGroups = React.useMemo(
        () => selectedTagId ? buildSidebarTagSessionGroups(tagSessions, organization, selectedTagId) : [],
        [organization, selectedTagId, tagSessions],
    );
    const tagActionsTag = React.useMemo(
        () => organization.tags.find((tag) => tag.id === tagActionsAnchor?.tagId) ?? null,
        [organization.tags, tagActionsAnchor?.tagId],
    );
    const selectedListId = React.useMemo(() => {
        if (!selectedSessionId) return null;
        return organization.sessions[selectedSessionId]?.listId ?? 'unassigned';
    }, [organization.sessions, selectedSessionId]);

    React.useEffect(() => {
        if (!selectedListId || selectedListId === 'unassigned') return;
        updateSidebarGroupExpansion((current) => setSidebarGroupExpanded(
            current,
            'lists',
            selectedListId,
            true,
            false,
        ));
    }, [selectedListId, updateSidebarGroupExpansion]);

    const toggleExpanded = React.useCallback((id: string) => {
        updateSidebarGroupExpansion((current) => {
            const expanded = isSidebarGroupExpanded(current, 'lists', id, false);
            return setSidebarGroupExpanded(current, 'lists', id, !expanded, false);
        });
    }, [updateSidebarGroupExpansion]);

    const addTag = React.useCallback(async () => {
        if (organization.tags.length >= SIDEBAR_TAG_MAX_COUNT) return;
        const name = normalizeSidebarTagName((await Modal.prompt(t('sidebarLists.newTag'), undefined, {
            placeholder: t('sidebarLists.tagNamePlaceholder'),
            cancelText: t('common.cancel'),
            confirmText: t('common.create'),
        })) ?? '');
        if (!name) return;
        updateOrganization((current) => {
            if (current.tags.length >= SIDEBAR_TAG_MAX_COUNT || current.tags.some((tag) => tag.name.toLocaleLowerCase() === name.toLocaleLowerCase())) return current;
            return {
                ...current,
                tags: [...current.tags, {
                    id: createSidebarOrganizationId('tag'),
                    name,
                    color: SIDEBAR_LIST_COLORS[current.tags.length % SIDEBAR_LIST_COLORS.length],
                    createdAt: Date.now(),
                }],
            };
        });
    }, [organization.tags.length, updateOrganization]);

    const createSession = React.useCallback((list: SidebarList) => {
        if (list.defaultAgent === 'personal') { router.navigate('/bots'); return; }
        const draft = useNewSessionDraft.getState();
        if (list.machineId) draft.setMachineId(list.machineId);
        if (list.path) draft.setPath(list.path);
        if (list.defaultAgent) draft.setAgentType(list.defaultAgent);
        router.navigate({ pathname: '/new', params: { sidebarListId: list.id } });
    }, [router]);

    const openCreate = React.useCallback(() => {
        setEditingList(null);
        setEditorVisible(true);
    }, []);
    const openEdit = React.useCallback((list: SidebarList) => {
        setEditingList(list);
        setEditorVisible(true);
    }, []);
    const closeEditor = React.useCallback(() => setEditorVisible(false), []);
    const openOrganizer = React.useCallback((session: SessionRowData) => setOrganizingSession(session), []);
    const startSessionDrag = React.useCallback((data: SidebarDragData) => {
        setDraggedSessionId(data.id);
    }, []);
    const startListDrag = React.useCallback((data: SidebarDragData) => {
        setDraggedListId(data.id);
    }, []);
    const finishSidebarDrag = React.useCallback(() => {
        setDraggedSessionId(null);
        setDraggedListId(null);
        setDropFeedback(null);
    }, []);
    const changeDropTarget = React.useCallback((listId: string, data: SidebarDragData, position: SidebarDropPosition | null) => {
        setDropFeedback({ entity: data.entity, listId, position });
    }, []);
    const leaveDropTarget = React.useCallback((listId: string) => {
        setDropFeedback((current) => current?.listId === listId ? null : current);
    }, []);
    const dropOntoList = React.useCallback((listId: string, data: SidebarDragData, position: SidebarDropPosition | null) => {
        if (data.entity === 'list') {
            if (position) updateOrganization((current) => reorderSidebarList(current, data.id, listId, position));
            finishSidebarDrag();
            return;
        }
        const nextListId = listId === 'unassigned' ? null : listId;
        updateOrganization((current) => moveSidebarSessionToList(current, data.id, nextListId));
        updateSidebarGroupExpansion((current) => setSidebarGroupExpanded(
            current,
            'lists',
            listId,
            true,
            false,
        ));
        finishSidebarDrag();
    }, [finishSidebarDrag, updateOrganization, updateSidebarGroupExpansion]);
    const deleteList = React.useCallback(async (list: SidebarList) => {
        const confirmed = await Modal.confirm(
            t('sidebarLists.deleteList'),
            t('sidebarLists.deleteListConfirm', { name: list.name }),
            { cancelText: t('common.cancel'), confirmText: t('common.delete'), destructive: true },
        );
        if (!confirmed) return;
        updateOrganization((current) => removeSidebarList(current, list.id));
    }, [updateOrganization]);
    const deleteTag = React.useCallback(async (tag: SidebarTag) => {
        const confirmed = await Modal.confirm(
            t('sidebarLists.deleteTag'),
            t('sidebarLists.deleteTagConfirm', { name: tag.name }),
            { cancelText: t('common.cancel'), confirmText: t('common.delete'), destructive: true },
        );
        if (!confirmed) return;
        updateOrganization((current) => removeSidebarTag(current, tag.id));
        setTagActionsAnchor(null);
        setSelectedTagId((current) => current === tag.id ? null : current);
    }, [updateOrganization]);
    const openTagActions = React.useCallback((tagId: string, event: any) => {
        const nativeEvent = event?.nativeEvent ?? {};
        const triggerBounds = typeof event?.currentTarget?.getBoundingClientRect === 'function'
            ? event.currentTarget.getBoundingClientRect()
            : null;
        setTagActionsAnchor({
            tagId,
            x: triggerBounds?.right ?? nativeEvent.pageX ?? nativeEvent.clientX ?? 0,
            y: triggerBounds?.bottom ?? nativeEvent.pageY ?? nativeEvent.clientY ?? 0,
        });
    }, []);

    const rows = React.useMemo<SidebarVirtualRow[]>(() => {
        const next: SidebarVirtualRow[] = [];
        due.forEach(session => next.push({ key: `due-${session.id}`, type: 'due', session }));
        if (later.length) {
            next.push({ key: 'later', type: 'later', count: later.length });
            if (expanded) later.forEach(session => next.push({ key: `later-${session.id}`, type: 'session', session, nested: false }));
        }
        next.push({ key: 'lists-section', type: 'section', section: 'lists' });
        for (const list of organization.lists) {
            next.push({ key: `list-${list.id}`, type: 'list', list });
            if (!isSidebarGroupExpanded(sidebarGroupExpansion, 'lists', list.id, false)) continue;
            next.push({ key: `new-session-${list.id}`, type: 'new-session', list });
            const listSessions = sessionIndex.byListId.get(list.id) ?? [];
            if (listSessions.length > 0) {
                listSessions.forEach((session) => next.push({ key: `list-${list.id}-${session.id}`, type: 'session', session, nested: true }));
            } else {
                next.push({ key: `empty-${list.id}`, type: 'empty', label: t('sidebarLists.emptyList'), nested: true });
            }
        }
        next.push({ key: 'unassigned', type: 'unassigned' });
        if (isSidebarGroupExpanded(sidebarGroupExpansion, 'lists', 'unassigned', false)) {
            sessionIndex.unassigned.forEach((session) => next.push({ key: `unassigned-${session.id}`, type: 'session', session, nested: true }));
        }
        next.push({ key: 'tags-section', type: 'section', section: 'tags' });
        next.push({ key: 'tags', type: 'tags' });
        return next;
    }, [due, later, expanded, organization.lists, sessionIndex, sidebarGroupExpansion]);

    const { ordered: readingRows, onReadingChange } = useSidebarReadingOrder(rows, 'lists', organization);
    const scrollState = useSidebarScrollState<SidebarVirtualRow>('lists', onReadingChange);
    const renderRow = React.useCallback(({ item }: { item: SidebarVirtualRow }) => {
        if (item.type === 'due') return <SessionSnoozeReminder session={item.session} selected={item.session.id === selectedSessionId} />;
        if (item.type === 'later') return <SessionSnoozeSection count={item.count} expanded={expanded} toggle={toggle} />;
        if (item.type === 'section') {
            const isLists = item.section === 'lists';
            return (
                <View
                    style={[styles.sectionHeader, !isLists && styles.tagSection]}
                >
                    <Text style={styles.sectionTitle}>
                        {isLists ? t('sidebarLists.lists') : t('sidebarLists.tags')}
                    </Text>
                    <Pressable
                        accessibilityLabel={isLists ? t('sidebarLists.newList') : t('sidebarLists.newTag')}
                        accessibilityState={{ disabled: isLists ? organization.lists.length >= SIDEBAR_LIST_MAX_COUNT : organization.tags.length >= SIDEBAR_TAG_MAX_COUNT }}
                        disabled={isLists ? organization.lists.length >= SIDEBAR_LIST_MAX_COUNT : organization.tags.length >= SIDEBAR_TAG_MAX_COUNT}
                        onPress={isLists ? openCreate : addTag}
                        style={({ pressed }) => [styles.iconButton, pressed && styles.iconButtonPressed]}
                        testID={isLists ? 'sidebar-create-list-button' : 'sidebar-create-tag-button'}
                    >
                        <Feather color={theme.colors.textSecondary} name="plus" size={17} />
                    </Pressable>
                </View>
            );
        }
        if (item.type === 'list') {
            const { list } = item;
            const isExpanded = isSidebarGroupExpanded(sidebarGroupExpansion, 'lists', list.id, false);
            const meta = [list.machineId, list.path].filter(Boolean).join(' · ') || t('sidebarLists.noPreset');
            return (
                <WebDropTarget
                    active={dropFeedback?.entity === 'session' && dropFeedback.listId === list.id}
                    draggableEntity="list"
                    draggableId={list.id}
                    dropPosition={dropFeedback?.entity === 'list' && dropFeedback.listId === list.id ? dropFeedback.position : null}
                    onDragEnd={finishSidebarDrag}
                    onDragStart={startListDrag}
                    onDrop={dropOntoList}
                    onTargetChange={changeDropTarget}
                    onTargetLeave={leaveDropTarget}
                    style={[styles.listBlock, draggedListId === list.id && styles.sessionRowDragging]}
                    targetId={list.id}
                    testID={`sidebar-drop-list-${list.id}`}
                >
                    <View style={styles.listRow}>
                        <Pressable accessibilityRole="button" accessibilityState={{ expanded: isExpanded }} onPress={() => toggleExpanded(list.id)} style={({ pressed }) => [styles.listRowMain, pressed && styles.listRowPressed]} testID={`sidebar-list-${list.id}`}>
                            <Feather color={theme.colors.textSecondary} name={isExpanded ? 'chevron-down' : 'chevron-right'} size={15} />
                            <View style={[styles.listGlyph, { backgroundColor: theme.colors.surfaceHigh }]}>
                                <Feather color={listColors[list.color]} name="folder" size={16} />
                            </View>
                            <View style={styles.listCopy}>
                                <Text numberOfLines={1} style={styles.listName}>{list.name}</Text>
                                <Text numberOfLines={1} style={styles.listMeta}>{meta}</Text>
                            </View>
                        </Pressable>
                        <Text style={styles.count}>{sessionIndex.byListId.get(list.id)?.length ?? 0}</Text>
                        <Pressable accessibilityLabel={`${t('sidebarLists.editList')} ${list.name}`} accessibilityRole="button" onPress={() => openEdit(list)} style={({ pressed }) => [styles.iconButton, pressed && styles.iconButtonPressed]} testID={`sidebar-edit-list-${list.id}`}>
                            <Feather color={theme.colors.textSecondary} name="edit-2" size={14} />
                        </Pressable>
                    </View>
                </WebDropTarget>
            );
        }
        if (item.type === 'unassigned') {
            const isExpanded = isSidebarGroupExpanded(sidebarGroupExpansion, 'lists', 'unassigned', false);
            return (
                <WebDropTarget
                    active={dropFeedback?.entity === 'session' && dropFeedback.listId === 'unassigned'}
                    dropPosition={null}
                    onDrop={dropOntoList}
                    onTargetChange={changeDropTarget}
                    onTargetLeave={leaveDropTarget}
                    targetId="unassigned"
                    testID="sidebar-drop-list-unassigned"
                >
                    <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ expanded: isExpanded }}
                        onPress={() => toggleExpanded('unassigned')}
                        style={({ pressed }) => [styles.listRow, pressed && styles.listRowPressed]}
                        testID="sidebar-list-unassigned"
                    >
                        <Feather color={theme.colors.textSecondary} name={isExpanded ? 'chevron-down' : 'chevron-right'} size={15} />
                        <View style={[styles.listGlyph, { backgroundColor: theme.colors.surfaceHigh }]}><Feather color={theme.colors.textSecondary} name="inbox" size={16} /></View>
                        <View style={styles.listCopy}><Text style={styles.listName}>{t('sidebarLists.unassigned')}</Text><Text style={styles.listMeta}>{t('sidebarLists.unassignedDescription')}</Text></View>
                        <Text style={styles.count}>{sessionIndex.unassigned.length}</Text>
                    </Pressable>
                </WebDropTarget>
            );
        }
        if (item.type === 'new-session') {
            return (
                <Pressable accessibilityLabel={t('sidebarLists.newSessionInList')} onPress={() => createSession(item.list)} style={({ pressed }) => [styles.newSessionRow, pressed && styles.listRowPressed]} testID={`sidebar-new-session-${item.list.id}`}>
                    <Feather color={theme.colors.textSecondary} name="plus" size={15} />
                    <Text style={styles.newSessionText}>{t('sidebarLists.newSessionInList')}</Text>
                </Pressable>
            );
        }
        if (item.type === 'session') {
            return <OrganizedSessionRow dragging={draggedSessionId === item.session.id} nested={item.nested} onDragEnd={finishSidebarDrag} onDragStart={startSessionDrag} onOrganize={openOrganizer} selected={selectedSessionId === item.session.id} session={item.session} />;
        }
        if (item.type === 'empty') {
            return <Text style={[styles.empty, item.nested && styles.sessionRowNested]}>{item.label}</Text>;
        }
        return (
            <View style={styles.tags}>
                {organization.tags.map((tag) => {
                    const selected = tag.id === selectedTagId;
                    const count = tagAssociationCounts.get(tag.id) ?? 0;
                    return (
                        <View key={tag.id} style={[styles.tagRow, selected && styles.tagRowSelected]} testID={`sidebar-tag-row-${tag.id}`}>
                            <Pressable
                                aria-selected={selected}
                                accessibilityRole="button"
                                accessibilityState={{ selected }}
                                onPress={() => { setTagActionsAnchor(null); setSelectedTagId(tag.id); }}
                                style={({ pressed }) => [styles.tagRowMain, pressed && styles.tagRowPressed]}
                                testID={`sidebar-tag-${tag.id}`}
                            >
                                <Feather color={theme.colors.textSecondary} name="tag" size={15} />
                                <Text numberOfLines={1} style={styles.tagText}>{tag.name}</Text>
                            </Pressable>
                            <View style={[styles.tagDot, { backgroundColor: listColors[tag.color] }]} />
                            <Text style={styles.tagCount} testID={`sidebar-tag-count-${tag.id}`}>{count}</Text>
                            <Pressable
                                accessibilityLabel={`${t('sidebarLists.tagActions')} ${tag.name}`}
                                accessibilityRole="button"
                                onPress={(event) => openTagActions(tag.id, event)}
                                style={({ pressed }) => [styles.iconButton, pressed && styles.iconButtonPressed]}
                                testID={`sidebar-tag-menu-${tag.id}`}
                            >
                                <Feather color={theme.colors.textSecondary} name="more-horizontal" size={16} />
                            </Pressable>
                        </View>
                    );
                })}
                {organization.tags.length === 0 ? <Text style={styles.empty}>{t('sidebarLists.noTags')}</Text> : null}
            </View>
        );
    }, [expanded, toggle, addTag, changeDropTarget, createSession, deleteList, draggedListId, draggedSessionId, dropFeedback, dropOntoList, finishSidebarDrag, leaveDropTarget, listColors, openCreate, openEdit, openOrganizer, openTagActions, organization.lists.length, organization.sessions, organization.tags, selectedSessionId, selectedTagId, sessionIndex, sidebarGroupExpansion, startListDrag, startSessionDrag, styles, tagAssociationCounts, theme.colors]);

    return (
        <View style={styles.container} testID="sidebar-lists-view">
            <FlatList
                {...scrollState}
                contentContainerStyle={styles.listsContent}
                data={readingRows}
                initialNumToRender={18}
                keyExtractor={(item) => item.key}
                keyboardShouldPersistTaps="handled"
                maxToRenderPerBatch={12}
                removeClippedSubviews={Platform.OS !== 'web'}
                renderItem={renderRow}
                style={styles.listsScroll}
                windowSize={7}
            />
            <ListEditorDialog
                list={editingList}
                onClose={closeEditor}
                onDelete={(listId) => updateOrganization((current) => removeSidebarList(current, listId))}
                onSave={(list) => updateOrganization((current) => ({
                    ...current,
                    lists: editingList
                        ? current.lists.map((item) => item.id === list.id ? list : item)
                        : [...current.lists, list],
                }))}
                organization={organization}
                sessions={sessions}
                visible={editorVisible}
            />
            {organizingSession ? (
                <SessionOrganizerDialog
                    assignment={organization.sessions[organizingSession.id] ?? { listId: null, tagIds: [] }}
                    onClose={() => setOrganizingSession(null)}
                    onSave={(assignment, createdTags) => updateOrganization((current) => organizeSessionWithCreatedTags(current, organizingSession.id, assignment, createdTags))}
                    organization={organization}
                    sessionName={organizingSession.name}
                    visible
                />
            ) : null}
            <DesktopTagActionsPopover
                anchor={tagActionsAnchor}
                onClose={() => setTagActionsAnchor(null)}
                onDelete={(tag) => {
                    setTagActionsAnchor(null);
                    void deleteTag(tag);
                }}
                tag={tagActionsTag}
            />
            <DesktopTagDetailDialog
                groups={selectedTagGroups}
                hideArchived={tagDetailsHideArchived}
                listColors={listColors}
                onClose={() => setSelectedTagId(null)}
                onDelete={(tag) => void deleteTag(tag)}
                onHideArchivedChange={setTagDetailsHideArchived}
                selectedSessionId={selectedSessionId}
                sessionCount={selectedTagId ? tagAssociationCounts.get(selectedTagId) ?? 0 : 0}
                tag={selectedTag}
            />
        </View>
    );
}

const OrganizedSessionRow = React.memo(function OrganizedSessionRow({ dragging, nested, onDragEnd, onDragStart, onOrganize, selected, session }: { dragging: boolean; nested: boolean; onDragEnd: () => void; onDragStart: (data: SidebarDragData) => void; onOrganize: (session: SessionRowData) => void; selected: boolean; session: SessionRowData }) {
    const styles = stylesheet;
    const ref = React.useRef<View>(null);

    React.useEffect(() => {
        if (Platform.OS !== 'web') return;
        const element = ref.current as unknown as HTMLElement | null;
        if (!element) return;
        return registerSidebarDraggable({
            data: { entity: 'session', id: session.id, type: 'paws-sidebar-drag' },
            element,
            onDragStart,
            onDrop: onDragEnd,
        });
    }, [onDragEnd, onDragStart, session.id]);

    return (
        <View
            ref={ref}
            style={dragging && styles.sessionRowDragging}
            testID={`sidebar-drag-session-${session.id}`}
        >
            <CompactSessionRow
                nested={nested}
                onOrganize={() => onOrganize(session)}
                selected={selected}
                session={session}
                testID={`organized-session-${session.id}`}
            />
        </View>
    );
});

function ListEditorDialog({ list, onClose, onDelete, onSave, organization, sessions, visible }: {
    list: SidebarList | null;
    onClose: () => void;
    onDelete: (listId: string) => void;
    onSave: (list: SidebarList) => void;
    organization: SidebarOrganization;
    sessions: readonly SessionRowData[];
    visible: boolean;
}) {
    const styles = stylesheet;
    const { theme } = useUnistyles();
    const listColors = getListColors(theme.colors);
    const machines = useAllMachines({ includeOffline: true });
    const [name, setName] = React.useState('');
    const [color, setColor] = React.useState<SidebarListColor>('blue');
    const [machineId, setMachineId] = React.useState<string | null>(null);
    const [path, setPath] = React.useState('');
    const [defaultAgent, setDefaultAgent] = React.useState<NewSessionAgentType | null>(null);
    const [openSetting, setOpenSetting] = React.useState<'machine' | 'directory' | 'agent' | null>(null);
    const machineTriggerRef = React.useRef<View>(null);
    const directoryTriggerRef = React.useRef<View>(null);
    const agentTriggerRef = React.useRef<View>(null);
    const settingPanelRef = React.useRef<View>(null);
    useWebPopoverDismiss({
        enabled: visible && openSetting !== null,
        onDismiss: () => setOpenSetting(null),
        isInside: target => [settingPanelRef, machineTriggerRef, directoryTriggerRef, agentTriggerRef]
            .some(ref => !!(ref.current as unknown as HTMLElement | null)?.contains(target)),
    });
    const selectedMachine = React.useMemo(
        () => machines.find((machine) => machine.id === machineId) ?? null,
        [machineId, machines],
    );
    const machineItems = React.useMemo<PickerItem[]>(() => machines.map((machine) => ({
        key: machine.id,
        label: machine.metadata?.displayName || machine.metadata?.host || machine.id,
        subtitle: isMachineOnline(machine) ? t('status.online') : t('agents.machineOffline'),
    })), [machines]);
    const pathItems = React.useMemo<PickerItem[]>(() => {
        if (!machineId) return [];
        const paths = new Set<string>();
        sessions.forEach((session) => {
            if (session.machineId === machineId && session.path) {
                if (isScratchSessionPath(session.path, {
                    happyHomeDir: session.happyHomeDir ?? selectedMachine?.metadata?.happyHomeDir,
                    homeDir: session.homeDir ?? selectedMachine?.metadata?.homeDir,
                })) {
                    return;
                }
                paths.add(session.path);
            }
        });
        return Array.from(paths).sort().map((value) => ({
            key: value,
            label: formatPathRelativeToHome(value, selectedMachine?.metadata?.homeDir),
        }));
    }, [machineId, selectedMachine, sessions]);
    const duplicate = organization.lists.some((item) => item.id !== list?.id && item.name.toLocaleLowerCase() === name.trim().toLocaleLowerCase());
    const canSave = name.trim().length > 0 && !duplicate && (list !== null || organization.lists.length < SIDEBAR_LIST_MAX_COUNT);
    const machineLabel = selectedMachine?.metadata?.displayName || selectedMachine?.metadata?.host || machineId || t('sidebarLists.noPreset');
    const directoryLabel = path ? formatPathRelativeToHome(path, selectedMachine?.metadata?.homeDir) : t('sidebarLists.noPreset');
    const agentLabel = defaultAgent ? t(AGENT_LABEL_KEYS[defaultAgent]) : t('sidebarLists.noPreset');
    const focusTrigger = (setting: 'machine' | 'directory' | 'agent') => {
        if (typeof requestAnimationFrame !== 'function') return;
        requestAnimationFrame(() => {
            const target = setting === 'machine' ? machineTriggerRef.current : setting === 'directory' ? directoryTriggerRef.current : agentTriggerRef.current;
            if (!target) return;
            if (Platform.OS === 'web') {
                (target as unknown as HTMLElement).focus?.();
            } else {
                const handle = findNodeHandle(target);
                if (handle) AccessibilityInfo.setAccessibilityFocus(handle);
            }
        });
    };

    React.useEffect(() => {
        if (!visible) return;
        setName(list?.name ?? '');
        setColor(list?.color ?? 'blue');
        setMachineId(list?.machineId ?? null);
        setPath(list?.path ?? '');
        setDefaultAgent(list?.defaultAgent === 'personal' ? null : list?.defaultAgent ?? null);
        setOpenSetting(null);
    }, [list, visible]);

    const save = () => {
        if (!canSave) return;
        onSave({
            ...list,
            id: list?.id ?? createSidebarOrganizationId('list'),
            name: name.trim(),
            kind: 'workspace',
            color,
            machineId,
            path: machineId && path.trim() ? path.trim() : null,
            defaultAgent,
            createdAt: list?.createdAt ?? Date.now(),
        });
        onClose();
    };
    const deleteList = async () => {
        if (!list) return;
        const confirmed = await Modal.confirm(
            t('sidebarLists.deleteList'),
            t('sidebarLists.deleteListConfirm', { name: list.name }),
            { cancelText: t('common.cancel'), confirmText: t('common.delete'), destructive: true },
        );
        if (!confirmed) return;
        onDelete(list.id);
        onClose();
    };

    return (
        <DesktopDialogFrame onClose={onClose} title={list ? t('sidebarLists.editList') : t('sidebarLists.newList')} visible={visible}>
            <ScrollView contentContainerStyle={styles.dialogBody}>
                <View style={styles.field}>
                    <Text style={styles.fieldLabel}>{t('sidebarLists.listName')}</Text>
                    <TextInput autoFocus maxLength={SIDEBAR_LIST_NAME_MAX_LENGTH} onChangeText={setName} placeholder={t('sidebarLists.listNamePlaceholder')} placeholderTextColor={stylesheet.fieldLabel.color} style={styles.input} testID="sidebar-list-name-input" value={name} />
                    {duplicate ? <Text style={styles.fieldLabel}>{t('sidebarLists.duplicateListName')}</Text> : null}
                </View>
                <View style={styles.field}>
                    <Text style={styles.fieldLabel}>{t('sidebarLists.color')}</Text>
                    <View accessibilityLabel={t('sidebarLists.color')} accessibilityRole="radiogroup" style={styles.choices}>{SIDEBAR_LIST_COLORS.map((value) => <Pressable aria-checked={color === value} accessibilityLabel={t(COLOR_LABEL_KEYS[value])} accessibilityRole="radio" accessibilityState={{ checked: color === value }} key={value} onPress={() => setColor(value)} style={styles.colorChoice} testID={`sidebar-list-color-${value}`}><View style={[styles.colorSwatch, { backgroundColor: listColors[value] }, color === value && styles.colorChoiceSelected]} /></Pressable>)}</View>
                </View>
                <View style={styles.field}>
                    <Text style={styles.fieldLabel}>{t('sidebarLists.defaultMachine')}</Text>
                    <Pressable
                        accessibilityLabel={`${t('sidebarLists.defaultMachine')}: ${machineLabel}`}
                        accessibilityRole="button"
                        accessibilityState={{ expanded: openSetting === 'machine' }}
                        onPress={() => setOpenSetting(openSetting === 'machine' ? null : 'machine')}
                        ref={machineTriggerRef}
                        style={({ pressed }) => [styles.editorSettingTrigger, openSetting === 'machine' && styles.editorSettingTriggerExpanded, pressed && styles.editorSettingTriggerPressed]}
                        testID="sidebar-list-machine-trigger"
                    >
                        <Feather color={theme.colors.textSecondary} name="monitor" size={16} />
                        <Text numberOfLines={1} style={styles.editorSettingValue}>{machineLabel}</Text>
                        <Feather color={theme.colors.textSecondary} name={openSetting === 'machine' ? 'chevron-up' : 'chevron-down'} size={16} />
                    </Pressable>
                    {openSetting === 'machine' ? (
                        <View ref={settingPanelRef} testID="sidebar-list-machine-picker">
                            <PickerContent
                                embedded
                                fixedItems={[{ key: '__none__', label: t('sidebarLists.noPreset') }]}
                                items={machineItems}
                                onSelect={(key) => {
                                    const nextMachineId = key === '__none__' ? null : key;
                                    if (nextMachineId !== machineId) setPath('');
                                    setMachineId(nextMachineId);
                                    setOpenSetting(nextMachineId ? 'directory' : null);
                                    focusTrigger(nextMachineId ? 'directory' : 'machine');
                                }}
                                searchPlaceholder={t('sidebarLists.defaultMachine')}
                                selectedKey={machineId ?? '__none__'}
                                title={t('sidebarLists.defaultMachine')}
                            />
                        </View>
                    ) : null}
                </View>
                <View style={styles.field}>
                    <Text style={styles.fieldLabel}>{t('sidebarLists.defaultDirectory')}</Text>
                    <Pressable
                        accessibilityLabel={`${t('sidebarLists.defaultDirectory')}: ${directoryLabel}`}
                        accessibilityRole="button"
                        accessibilityState={{ disabled: !machineId, expanded: openSetting === 'directory' }}
                        disabled={!machineId}
                        onPress={() => setOpenSetting(openSetting === 'directory' ? null : 'directory')}
                        ref={directoryTriggerRef}
                        style={({ pressed }) => [styles.editorSettingTrigger, !machineId && styles.editorSettingTriggerDisabled, openSetting === 'directory' && styles.editorSettingTriggerExpanded, pressed && styles.editorSettingTriggerPressed]}
                        testID="sidebar-list-directory-trigger"
                    >
                        <Feather color={theme.colors.textSecondary} name="folder" size={16} />
                        <Text numberOfLines={1} style={styles.editorSettingValue}>{directoryLabel}</Text>
                        <Feather color={theme.colors.textSecondary} name={openSetting === 'directory' ? 'chevron-up' : 'chevron-down'} size={16} />
                    </Pressable>
                    {openSetting === 'directory' ? (
                        <View ref={settingPanelRef} style={styles.editorSettingChoices} testID="sidebar-list-directory-picker">
                            <Choice label={t('sidebarLists.noPreset')} onPress={() => { setPath(''); setOpenSetting(null); focusTrigger('directory'); }} selected={path.trim().length === 0} testID="sidebar-list-directory-none" />
                            <PathPickerContent
                                embedded
                                emptyRecentLabel={t('agents.folderNoRecent')}
                                homeDir={selectedMachine?.metadata?.homeDir}
                                inputPlaceholder={t('sidebarLists.directoryPlaceholder')}
                                items={pathItems}
                                machineId={machineId}
                                machineOnline={selectedMachine ? isMachineOnline(selectedMachine) : false}
                                manualInput={false}
                                onChangeValue={(value) => { setPath(value); setOpenSetting(null); focusTrigger('directory'); }}
                                recentLabel={t('agents.folderRecent')}
                                title={t('sidebarLists.defaultDirectory')}
                                value={path}
                            />
                        </View>
                    ) : null}
                </View>
                <View style={styles.field}>
                    <Text style={styles.fieldLabel}>{t('sidebarLists.defaultAgent')}</Text>
                    <Pressable
                        accessibilityLabel={`${t('sidebarLists.defaultAgent')}: ${agentLabel}`}
                        accessibilityRole="button"
                        accessibilityState={{ expanded: openSetting === 'agent' }}
                        onPress={() => setOpenSetting(openSetting === 'agent' ? null : 'agent')}
                        ref={agentTriggerRef}
                        style={({ pressed }) => [styles.editorSettingTrigger, openSetting === 'agent' && styles.editorSettingTriggerExpanded, pressed && styles.editorSettingTriggerPressed]}
                        testID="sidebar-list-agent-trigger"
                    >
                        <Feather color={theme.colors.textSecondary} name="cpu" size={16} />
                        <Text numberOfLines={1} style={styles.editorSettingValue}>{agentLabel}</Text>
                        <Feather color={theme.colors.textSecondary} name={openSetting === 'agent' ? 'chevron-up' : 'chevron-down'} size={16} />
                    </Pressable>
                    {openSetting === 'agent' ? (
                        <View ref={settingPanelRef} accessibilityLabel={t('sidebarLists.defaultAgent')} accessibilityRole="radiogroup" style={[styles.choices, styles.editorSettingChoices]} testID="sidebar-list-agent-choices">
                            <Choice label={t('sidebarLists.noPreset')} onPress={() => { setDefaultAgent(null); setOpenSetting(null); focusTrigger('agent'); }} selected={defaultAgent === null} />
                            {AGENT_TYPES.map((agent) => <Choice key={agent} label={t(AGENT_LABEL_KEYS[agent])} onPress={() => { setDefaultAgent(agent); setOpenSetting(null); focusTrigger('agent'); }} selected={defaultAgent === agent} />)}
                        </View>
                    ) : null}
                </View>
            </ScrollView>
            <View style={styles.dialogFooter}>
                {list ? <Pressable onPress={() => void deleteList()} style={[styles.button, styles.destructiveButton]} testID="sidebar-delete-list"><Text style={styles.destructiveButtonText}>{t('common.delete')}</Text></Pressable> : null}
                <Pressable onPress={onClose} style={[styles.button, styles.secondaryButton]} testID="sidebar-create-list-cancel"><Text style={styles.secondaryButtonText}>{t('common.cancel')}</Text></Pressable>
                <Pressable disabled={!canSave} onPress={save} style={[styles.button, styles.primaryButton, !canSave && styles.buttonDisabled]} testID={list ? 'sidebar-edit-list-submit' : 'sidebar-create-list-submit'}><Text style={styles.primaryButtonText}>{list ? t('common.save') : t('common.create')}</Text></Pressable>
            </View>
        </DesktopDialogFrame>
    );
}

function Choice({ disabled = false, label, onPress, selected, testID }: { disabled?: boolean; label: string; onPress: () => void; selected: boolean; testID?: string }) {
    const styles = stylesheet;
    const { theme } = useUnistyles();
    return <Pressable aria-checked={selected} accessibilityLabel={label} accessibilityRole="radio" accessibilityState={{ checked: selected, disabled }} disabled={disabled} onPress={onPress} style={[styles.choice, selected && styles.choiceSelected]} testID={testID}><Feather color={selected ? theme.colors.accent : theme.colors.textSecondary} name={selected ? 'check-circle' : 'circle'} size={14} /><Text style={styles.choiceText}>{label}</Text></Pressable>;
}
