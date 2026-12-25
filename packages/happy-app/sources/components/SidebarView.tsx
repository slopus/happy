import { useWebPopoverDismiss } from '@/hooks/useWebPopoverDismiss';
import { GlobalSessionRailEntry } from './sessionActivity/GlobalSessionMonitor';
import { useDesktopWorkspacePathname } from '@/hooks/useDesktopWorkspacePathname';
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Text, View, Pressable, ScrollView, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useNavigation } from 'expo-router';
import { DrawerActions } from '@react-navigation/native';
import { VoiceAssistantStatusBar } from './VoiceAssistantStatusBar';
import { useRealtimeStatus, useProfile, useLocalSetting, useLocalSettingMutable } from '@/sync/storage';
import { useReducedTransparency } from '@/hooks/useReducedTransparency';
import { useDesktopWorkspaceLayout } from '@/hooks/useDesktopWorkspaceLayout';
import { getDisplayName } from '@/sync/profile';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { t } from '@/text';
import { Ionicons } from '@expo/vector-icons';
import { Typography } from '@/constants/Typography';
import { useDrawerHaptics } from './useDrawerHaptics';
import { SidebarAccountMenu } from './SidebarAccountMenu';
import { SidebarHelpMenu } from './SidebarHelpMenu';
import { SystemHealthRailEntry, type HealthPopoverCloseReason } from './systemHealth/SystemHealthMonitor';
import { SidebarUsageProvider, SidebarUsageStrip, type UsagePopoverCloseReason } from './usage/SidebarUsageStrip';
import { UsageDialog } from './usage/UsageDialog';
import type { UsagePanelTab } from './usage/UsagePanel';
import type { AgentUsageProviderId } from './usage/agentUsageModel';
import { useCommandPaletteLauncher } from './CommandPalette/CommandPaletteProvider';
import { useDesktopSettingsModal } from './DesktopSettingsModal';
import { DesktopSidebarHeader, DesktopSidebarSessionsNavigation } from './DesktopSidebarSessionsNavigation';
import { PluginMarketplaceModal } from './plugins/PluginMarketplaceModal';
import { PluginLeftSidebarSlot } from './plugins/PluginLeftSidebarSlot';
import { usePluginSurfaceViews } from './plugins/usePluginSurfaceViews';
import { resolvePluginText } from './plugins/pluginText';
import { DESKTOP_PRIMARY_NAVIGATION_WIDTH } from '@/utils/desktopNavigationLayout';
import { useIsLandscape } from '@/utils/responsive';
import { restoreProjectLocation } from '@/utils/projectReturnLocation';

const stylesheet = StyleSheet.create((theme) => ({
    container: {
        flex: 1,
        borderStyle: 'solid',
        backgroundColor: theme.colors.groupped.background,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
    },
    containerDesktop: {
        borderWidth: 0,
        flexDirection: 'row',
    },
    desktopPrimaryColumn: {
        backgroundColor: theme.colors.header.background,
        borderRightColor: theme.colors.divider,
        borderRightWidth: StyleSheet.hairlineWidth,
        overflow: 'visible',
        width: DESKTOP_PRIMARY_NAVIGATION_WIDTH,
        zIndex: 100,
    },
    desktopSecondaryColumn: {
        backgroundColor: theme.colors.groupped.background,
        flex: 1,
        minWidth: 0,
    },
    desktopPrimarySpacer: {
        flex: 1,
    },
    mobilePrimaryColumn: {
        width: 56,
        paddingBottom: 4,
    },
    mobileRailScroll: { flex: 1, minHeight: 0 },
    desktopRailScroll: { flex: 1, minHeight: 0 },
    mobileRailButton: { width: 48, minHeight: 56, height: undefined, gap: 4, paddingVertical: 6 },
    mobileRailLabel: {
        color: theme.colors.textSecondary,
        fontSize: 10,
        textAlign: 'center',
        width: 48,
        ...Typography.default(),
    },
    mobileHeader: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        minHeight: 52, paddingHorizontal: 8,
    },
    mobileLandscapeHeader: { minHeight: 48 },
    mobileHeaderTitle: { flex: 1, fontSize: 17, color: theme.colors.text, ...Typography.default('semiBold') },
    mobileHeaderButton: { minWidth: 44, minHeight: 44, flexShrink: 0, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
    mobileContent: { flex: 1, minHeight: 0 },
    hiddenContent: { display: 'none' },
    desktopRail: {
        alignItems: 'center',
        gap: 4,
        paddingTop: 4,
        zIndex: 30,
    },
    desktopRailDivider: {
        backgroundColor: theme.colors.divider,
        height: StyleSheet.hairlineWidth,
        marginVertical: 3,
        width: 32,
    },
    desktopRailItem: {
        position: 'relative',
        zIndex: 30,
    },
    desktopRailButton: {
        alignItems: 'center',
        borderRadius: 10,
        height: 44,
        justifyContent: 'center',
        width: 44,
    },
    desktopRailButtonActive: {
        backgroundColor: theme.colors.surfacePressed,
    },
    desktopRailButtonSelected: {
        backgroundColor: theme.colors.surfaceSelected,
    },
    newSessionIcon: {
        color: theme.colors.status.connected,
    },
    newSessionGlyph: {
        alignItems: 'center',
        backgroundColor: theme.colors.status.connected,
        borderRadius: 5,
        height: 22,
        justifyContent: 'center',
        width: 22,
    },
    desktopRailTooltip: {
        alignItems: 'center',
        backgroundColor: theme.colors.text,
        borderRadius: 8,
        flexDirection: 'row',
        left: 52,
        minHeight: 30,
        minWidth: 92,
        paddingHorizontal: 10,
        position: 'absolute',
        top: 7,
        zIndex: 1500,
    },
    desktopRailTooltipText: {
        ...Typography.default('semiBold'),
        color: theme.colors.surface,
        flexShrink: 0,
        fontSize: 12,
    },
    messagesRow: {
        flexDirection: 'row',
        alignItems: 'center',
        marginHorizontal: 16,
        marginTop: 8,
        marginBottom: 2,
        paddingVertical: 11,
        paddingHorizontal: 14,
        borderRadius: 10,
        backgroundColor: theme.colors.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        gap: 10,
    },
    messagesRowDesktop: {
        marginHorizontal: 10,
        marginTop: 3,
        marginBottom: 1,
        paddingVertical: 7,
        paddingHorizontal: 10,
    },
    messagesText: {
        flex: 1,
        fontSize: 14,
        fontWeight: '500',
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    newSessionButton: {
        flexDirection: 'row',
        alignItems: 'center',
        marginHorizontal: 16,
        marginTop: 8,
        marginBottom: 4,
        paddingVertical: 10,
        paddingHorizontal: 14,
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
        gap: 8,
    },
    newSessionButtonLandscape: {
        marginHorizontal: 4,
        marginTop: 0,
        marginBottom: 0,
        minHeight: 44,
        paddingHorizontal: 10,
        paddingVertical: 6,
        minWidth: 64,
        flexShrink: 1,
    },
    newSessionButtonPressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    navigationRowSelected: {
        backgroundColor: theme.colors.surfaceSelected,
    },
    newSessionButtonDesktop: {
        marginHorizontal: 10,
        marginTop: 3,
        marginBottom: 1,
        paddingVertical: 7,
        paddingHorizontal: 10,
    },
    newSessionText: {
        fontSize: 14,
        fontWeight: '500',
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    navigationCardPressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    pluginsButton: {
        alignItems: 'center',
        backgroundColor: theme.colors.surface,
        borderColor: theme.colors.divider,
        borderRadius: 12,
        borderWidth: StyleSheet.hairlineWidth,
        flexDirection: 'row',
        gap: 8,
        marginBottom: 6,
        marginHorizontal: 16,
        paddingHorizontal: 14,
        paddingVertical: 10,
    },
    pluginsButtonDesktop: {
        borderRadius: 10,
        marginBottom: 1,
        marginHorizontal: 10,
        marginTop: 3,
        paddingHorizontal: 10,
        paddingVertical: 7,
    },
    pluginsText: {
        ...Typography.default('semiBold'),
        color: theme.colors.text,
        flex: 1,
        fontSize: 14,
    },
    pluginsChevron: {
        color: theme.colors.textSecondary,
    },
    footerMenuDismissLayer: {
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 10,
    },
    footerMenuSlot: {
        zIndex: 20,
    },
    footerMenusDesktop: {
        flexDirection: 'row',
        alignItems: 'stretch',
    },
    footerMenusRail: {
        alignItems: 'center',
        flexDirection: 'column',
    },
    accountMenuSlot: {
        flex: 1,
        minWidth: 0,
    },
    railCountBadge: {
        position: 'absolute', top: -3, minWidth: 22, height: 17, paddingHorizontal: 3,
        borderRadius: 9, borderWidth: 1, alignItems: 'center', justifyContent: 'center',
    },
    railCountText: { ...Typography.default('semiBold'), fontSize: 10, lineHeight: 13, fontVariant: ['tabular-nums'] },
    railBadge: { backgroundColor: theme.colors.textLink, color: theme.colors.surface },
    primaryNavigation: {
        paddingTop: 2,
    },
    secondaryNavigation: {
        marginTop: 5,
    },
    secondaryNavigationDivider: {
        height: StyleSheet.hairlineWidth,
        marginHorizontal: 10,
        marginBottom: 3,
        backgroundColor: theme.colors.divider,
    },
}));

interface SidebarViewProps {
    onCloseDrawer?: () => void;
    closeDrawerOnNavigate?: boolean;
    desktopDensity?: boolean;
    desktopPrimaryNavigation?: boolean;
    desktopSecondaryVisible?: boolean;
    desktopSecondaryWidth?: number;
}

type FooterMenu = 'account' | 'help' | 'usage' | 'health' | null;

function NewSessionGlyph() {
    return (
        <View style={stylesheet.newSessionGlyph} testID="sidebar-new-session-glyph">
            <Ionicons
                color="#FFFFFF"
                dataSet={{ iconName: 'add' }}
                name="add"
                size={20}
                testID="sidebar-new-session-icon"
            />
        </View>
    );
}

function DesktopRailItem({
    icon,
    iconColor,
    label,
    shortLabel,
    onPress,
    selected = false,
    testID,
    showLabel = false,
    badge,
    notificationCount = 0,
    runningCount = 0,
}: {
    icon: React.ComponentProps<typeof Ionicons>['name'];
    iconColor?: string;
    label: string;
    shortLabel?: string;
    onPress: () => void;
    selected?: boolean;
    testID: string;
    showLabel?: boolean;
    badge?: string;
    notificationCount?: number;
    runningCount?: number;
}) {
    const styles = stylesheet;
    const { theme } = useUnistyles();
    const [active, setActive] = React.useState(false);
    const [tooltipAnchor, setTooltipAnchor] = React.useState<{ left: number; top: number } | null>(null);
    React.useEffect(() => {
        if (!active || Platform.OS !== 'web' || typeof window === 'undefined') return;
        const dismiss = () => setActive(false);
        window.addEventListener('scroll', dismiss, true);
        window.addEventListener('resize', dismiss);
        return () => {
            window.removeEventListener('scroll', dismiss, true);
            window.removeEventListener('resize', dismiss);
        };
    }, [active]);
    const itemKey = testID.replace('sidebar-', '').replace('-button', '');
    const showTooltip = (event?: any) => {
        const rect = event?.currentTarget?.getBoundingClientRect?.();
        if (rect) setTooltipAnchor({ left: rect.right + 8, top: rect.top + 7 });
        setActive(true);
    };
    const tooltip = active && !showLabel ? (
        <View
            pointerEvents="none"
            style={[styles.desktopRailTooltip, tooltipAnchor && Platform.OS === 'web' && { position: 'fixed', ...tooltipAnchor } as any]}
            testID={`desktop-navigation-rail-tooltip-${itemKey}`}
        >
            <Text numberOfLines={1} style={styles.desktopRailTooltipText}>{label}</Text>
        </View>
    ) : null;

    return (
        <View style={styles.desktopRailItem}>
            <Pressable
                accessibilityLabel={label}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                aria-pressed={selected}
                onBlur={() => setActive(false)}
                onFocus={showTooltip}
                onHoverIn={showTooltip}
                onHoverOut={() => setActive(false)}
                onPress={onPress}
                style={({ pressed }) => [
                    styles.desktopRailButton,
                    showLabel && styles.mobileRailButton,
                    selected && styles.desktopRailButtonSelected,
                    (active || pressed) && styles.desktopRailButtonActive,
                ]}
                testID={testID}
            >
                {testID === 'sidebar-new-session-button' ? (
                    <NewSessionGlyph />
                ) : (
                    <Ionicons
                        color={iconColor ?? (selected ? stylesheet.newSessionText.color : stylesheet.pluginsChevron.color)}
                        name={icon}
                        size={21}
                    />
                )}
                {runningCount > 0 && <View pointerEvents="none" testID={`${testID}-running-count`} style={[styles.railCountBadge, { left: showLabel ? -2 : -7, borderBottomRightRadius: 3, backgroundColor: theme.colors.activityBadge.runningBackground, borderColor: theme.colors.surface }]}>
                    <Text style={[styles.railCountText, { color: theme.colors.activityBadge.runningText }]}>{runningCount > 99 ? '99+' : runningCount}</Text>
                </View>}
                {notificationCount > 0 && <View pointerEvents="none" testID={`${testID}-notification-count`} style={[styles.railCountBadge, { right: showLabel ? -2 : -7, borderBottomLeftRadius: 3, backgroundColor: theme.colors.activityBadge.notificationBackground, borderColor: theme.colors.surface }]}>
                    <Text style={[styles.railCountText, { color: theme.colors.activityBadge.notificationText }]}>{notificationCount > 99 ? '99+' : notificationCount}</Text>
                </View>}
                {badge && !showLabel && <Text testID={`${testID}-badge`} style={{ position: 'absolute', right: -2, bottom: 0, fontSize: 9, lineHeight: 13, paddingHorizontal: 3, borderRadius: 4, backgroundColor: stylesheet.railBadge.backgroundColor, color: stylesheet.railBadge.color }}>{badge}</Text>}
                {showLabel ? <Text numberOfLines={2} style={styles.mobileRailLabel}>{shortLabel ?? label}</Text> : null}
            </Pressable>
            {tooltip && tooltipAnchor && Platform.OS === 'web' && typeof document !== 'undefined' ? createPortal(tooltip, document.body) : tooltip}
        </View>
    );
}

function DesktopPluginRailItems({ onNavigate, showLabels = false, selectedPath }: { onNavigate: (path: string) => void; showLabels?: boolean; selectedPath?: string | null }) {
    const views = usePluginSurfaceViews('left-sidebar');
    const pathname = useDesktopWorkspacePathname();

    return views.map((view) => view.path ? (
        <DesktopRailItem
            showLabel={showLabels}
            icon={view.icon as React.ComponentProps<typeof Ionicons>['name']}
            key={`${view.pluginId}:${view.viewId}`}
            label={showLabels && view.pluginId === 'relationship-advisor' ? t('relationshipAdvisor.title') : resolvePluginText(view.contribution.title)}
            onPress={() => onNavigate(view.path!)}
            selected={(selectedPath === undefined ? pathname : selectedPath) === view.path}
            testID={`sidebar-plugin-${view.pluginId}-button`}
        />
    ) : null);
}

// Drawer status changes at the start of the animation. Only the haptic
// feedback needs that subscription, not the whole navigation tree.
function DrawerHaptics() {
    useDrawerHaptics();
    return null;
}

export const SidebarView = React.memo(({
    onCloseDrawer,
    closeDrawerOnNavigate = true,
    desktopDensity = false,
    desktopPrimaryNavigation = false,
    desktopSecondaryVisible = true,
    desktopSecondaryWidth,
}: SidebarViewProps) => {
    const styles = stylesheet;
    const { theme } = useUnistyles();
    const safeArea = useSafeAreaInsets();
    const router = useRouter();
    const pathname = useDesktopWorkspacePathname();
    const mobileNavigation = !desktopDensity;
    const isLandscape = useIsLandscape();
    const compactLandscape = mobileNavigation && Platform.OS !== 'web' && isLandscape;
    const { leftVisible, leftPinned, toggleLeftSidebar } = useDesktopWorkspaceLayout();
    const railNavigation = desktopPrimaryNavigation || mobileNavigation;
    const [mobilePanel, setMobilePanel] = React.useState<'sessions' | 'advisor'>(pathname === '/relationship-advisor' ? 'advisor' : 'sessions');
    React.useEffect(() => {
        setMobilePanel(pathname === '/relationship-advisor' ? 'advisor' : 'sessions');
    }, [pathname]);
    const botsActive = pathname === '/bots' || pathname.startsWith('/bots/');
    const scheduledTasksActive = pathname === '/scheduled-tasks';
    const galleryActive = pathname === '/gallery';
    const hasOwnSidebar = pathname === '/projects' || botsActive || scheduledTasksActive || galleryActive;
    const advisorSidebarActive = railNavigation && (mobileNavigation ? mobilePanel === 'advisor' : pathname === '/relationship-advisor');
    const navigation = useNavigation();
    const realtimeStatus = useRealtimeStatus();
    const profile = useProfile();
    const [desktopSidebarMode, setDesktopSidebarMode] = useLocalSettingMutable('desktopSidebarMode');
    React.useEffect(() => {
        if (desktopPrimaryNavigation && desktopSidebarMode === 'archive') setDesktopSidebarMode('projects');
    }, [desktopPrimaryNavigation, desktopSidebarMode, setDesktopSidebarMode]);
    const desktopSkinId = useLocalSetting('desktopSkinId');
    const dreamskin = Platform.OS === 'web' && desktopDensity && desktopSkinId !== 'default';
    const reducedTransparency = useReducedTransparency();
    const [desktopSidebarListMode, setDesktopSidebarListMode] = useLocalSettingMutable('desktopSidebarListMode');
    const desktopProjectLocation = useLocalSetting('desktopProjectLocation');
    const [pluginMarketplaceOpen, setPluginMarketplaceOpen] = React.useState(false);
    const [initialPluginId, setInitialPluginId] = React.useState<string | null>(null);
    const [footerMenu, setFooterMenu] = React.useState<FooterMenu>(null);
    const footerMenuRef = React.useRef<View>(null);
    const usageTriggerRef = React.useRef<any>(null);
    const usagePopoverRef = React.useRef<any>(null);
    const healthTriggerRef = React.useRef<any>(null);
    const healthPopoverRef = React.useRef<any>(null);
    const footerDismissedOutside = React.useRef(false);
    const usageCloseReasonRef = React.useRef<UsagePopoverCloseReason>('trigger');
    const healthCloseReasonRef = React.useRef<HealthPopoverCloseReason>('trigger');
    const prevPathnameRef = React.useRef(pathname);
    const [usageDialogState, setUsageDialogState] = React.useState<{
        open: boolean;
        initialTab: UsagePanelTab;
        initialProvider?: AgentUsageProviderId | null;
    }>({ open: false, initialTab: 'overview', initialProvider: null });
    useWebPopoverDismiss({
        enabled: footerMenu !== null,
        onDismiss: () => {
            footerDismissedOutside.current = true;
            usageCloseReasonRef.current = 'outside';
            healthCloseReasonRef.current = 'outside';
            setFooterMenu(null);
        },
        isInside: target => {
            if (footerMenu === 'usage') {
                return (
                    !!(usageTriggerRef.current as unknown as HTMLElement | null)?.contains(target)
                    || !!(usagePopoverRef.current as unknown as HTMLElement | null)?.contains(target)
                );
            }
            if (footerMenu === 'health') {
                return (
                    !!(healthTriggerRef.current as unknown as HTMLElement | null)?.contains(target)
                    || !!(healthPopoverRef.current as unknown as HTMLElement | null)?.contains(target)
                );
            }
            return !!(footerMenuRef.current as unknown as HTMLElement | null)?.contains(target);
        },
    });
    const commandPaletteLauncher = useCommandPaletteLauncher();
    const { isDesktop, openSettings, openRoute } = useDesktopSettingsModal();
    const displayName = getDisplayName(profile) ?? t('settings.title');

    React.useEffect(() => {
        if (!desktopDensity) {
            usageCloseReasonRef.current = 'programmatic';
            healthCloseReasonRef.current = 'programmatic';
            setFooterMenu((current) => current === 'help' || current === 'usage' || current === 'health' ? null : current);
        }
    }, [desktopDensity]);

    React.useEffect(() => {
        if (prevPathnameRef.current !== pathname) {
            prevPathnameRef.current = pathname;
            setFooterMenu((current) => {
                if (current === 'usage') {
                    usageCloseReasonRef.current = 'programmatic';
                    return null;
                }
                if (current === 'health') {
                    healthCloseReasonRef.current = 'programmatic';
                    return null;
                }
                return current;
            });
        }
    }, [pathname]);

    const closeDrawer = React.useCallback(() => {
        if (!closeDrawerOnNavigate) {
            return;
        }
        if (onCloseDrawer) onCloseDrawer();
        else navigation.dispatch(DrawerActions.closeDrawer());
    }, [closeDrawerOnNavigate, navigation, onCloseDrawer]);

    // Navigate, closing the drawer first. On phone the drawer is a `front` overlay
    // that would otherwise stay open on top of the pushed screen; on desktop the
    // drawer is permanent, so SidebarNavigator disables the close action.
    const go = React.useCallback((path: string) => {
        closeDrawer();
        router.navigate(path as any);
    }, [closeDrawer, router]);

    const openDesktopSessionLists = () => {
        setDesktopSidebarMode(desktopSidebarListMode);
        if (desktopPrimaryNavigation && hasOwnSidebar) {
            go('/');
            return;
        }
        if (desktopPrimaryNavigation && !leftPinned) toggleLeftSidebar();
        if (mobileNavigation) setMobilePanel('sessions');
        else if (pathname === '/projects' || advisorSidebarActive) go('/');
    };


    const openMobileArchive = () => {
        setDesktopSidebarMode('archive');
        setMobilePanel('sessions');
    };

    const openSettingsFromSidebar = React.useCallback(() => {
        if (isDesktop) {
            openSettings();
            return;
        }
        go('/settings');
    }, [go, isDesktop, openSettings]);

    const openAccountManagement = React.useCallback((add = false) => {
        if (isDesktop) {
            openRoute('/accounts', add ? { add: '1' } : undefined);
            return;
        }
        go(add ? '/accounts?add=1' : '/accounts');
    }, [go, isDesktop, openRoute]);

    const openSessionSearch = React.useCallback(() => {
        if (commandPaletteLauncher?.isAvailable) {
            closeDrawer();
            commandPaletteLauncher.open();
            return;
        }
        go('/session/search');
    }, [closeDrawer, commandPaletteLauncher, go]);

    const openDeviceEnvironmentFromSidebar = React.useCallback(() => {
        if (isDesktop) {
            openRoute('/settings/device-environment');
            return;
        }
        go('/settings/device-environment');
    }, [go, isDesktop, openRoute]);

    const setAccountMenuOpen = React.useCallback((open: boolean) => {
        footerDismissedOutside.current = false;
        if (open) {
            usageCloseReasonRef.current = 'handoff';
            healthCloseReasonRef.current = 'handoff';
        }
        setFooterMenu(open ? 'account' : null);
    }, []);

    const setHelpMenuOpen = React.useCallback((open: boolean) => {
        footerDismissedOutside.current = false;
        if (open) {
            usageCloseReasonRef.current = 'handoff';
            healthCloseReasonRef.current = 'handoff';
        }
        setFooterMenu(open ? 'help' : null);
    }, []);

    const setUsageMenuOpen = React.useCallback((open: boolean, reason?: UsagePopoverCloseReason) => {
        if (open) {
            footerDismissedOutside.current = false;
            usageCloseReasonRef.current = 'trigger';
            healthCloseReasonRef.current = 'handoff';
            setFooterMenu('usage');
            return;
        }
        const closeReason = reason ?? 'trigger';
        usageCloseReasonRef.current = closeReason;
        footerDismissedOutside.current = closeReason === 'outside';
        setFooterMenu((current) => (current === 'usage' ? null : current));
    }, []);

    const setHealthMenuOpen = React.useCallback((open: boolean, reason?: HealthPopoverCloseReason) => {
        if (open) {
            footerDismissedOutside.current = false;
            usageCloseReasonRef.current = 'handoff';
            healthCloseReasonRef.current = 'trigger';
            setFooterMenu('health');
            return;
        }
        const closeReason = reason ?? 'trigger';
        healthCloseReasonRef.current = closeReason;
        footerDismissedOutside.current = closeReason === 'outside';
        setFooterMenu((current) => (current === 'health' ? null : current));
    }, []);

    const openMachineFromHealth = React.useCallback((machineId: string) => {
        healthCloseReasonRef.current = 'handoff';
        if (isDesktop) {
            openRoute('/machine/[id]', { id: machineId });
            return;
        }
        go(`/machine/${encodeURIComponent(machineId)}`);
    }, [go, isDesktop, openRoute]);

    const openUsageDialogFromStrip = React.useCallback((options: {
        initialTab: UsagePanelTab;
        initialProvider?: AgentUsageProviderId | null;
    }) => {
        usageCloseReasonRef.current = 'handoff';
        healthCloseReasonRef.current = 'handoff';
        setFooterMenu(null);
        setUsageDialogState({
            open: true,
            initialTab: options.initialTab,
            initialProvider: options.initialProvider ?? null,
        });
    }, []);

    const usageRestoreFocusOnClose = !footerDismissedOutside.current
        && !usageDialogState.open
        && !pluginMarketplaceOpen
        && footerMenu !== 'account'
        && footerMenu !== 'help'
        && footerMenu !== 'health'
        && (usageCloseReasonRef.current === 'escape' || usageCloseReasonRef.current === 'trigger');

    const healthRestoreFocusOnClose = !footerDismissedOutside.current
        && !usageDialogState.open
        && !pluginMarketplaceOpen
        && footerMenu !== 'account'
        && footerMenu !== 'help'
        && footerMenu !== 'usage'
        && (healthCloseReasonRef.current === 'escape' || healthCloseReasonRef.current === 'trigger');

    const openPluginMarketplace = React.useCallback(() => {
        setInitialPluginId(null);
        setPluginMarketplaceOpen(true);
    }, []);

    const closePluginMarketplace = React.useCallback(() => {
        setPluginMarketplaceOpen(false);
        setInitialPluginId(null);
    }, []);

    const primaryNavigation = (
        <View style={styles.primaryNavigation} testID="sidebar-primary-navigation">
                <Pressable
                    onPress={() => go('/new')}
                    testID="sidebar-new-session-button"
                    style={({ pressed }) => [
                        styles.newSessionButton,
                        desktopDensity && styles.newSessionButtonDesktop,
                        pressed && styles.newSessionButtonPressed,
                    ]}
                >
                    <NewSessionGlyph />
                    <Text style={styles.newSessionText}>{t('sidebar.newSession')}</Text>
                </Pressable>

                <Pressable
                    onPress={openSessionSearch}
                    testID="sidebar-command-palette-button"
                    style={({ pressed }) => [
                        styles.newSessionButton,
                        desktopDensity && styles.newSessionButtonDesktop,
                        pressed && styles.newSessionButtonPressed,
                    ]}
                >
                    <Ionicons name="search-outline" size={16} color={stylesheet.newSessionText.color} />
                    <Text style={styles.newSessionText}>{t('sidebar.searchSessions')}</Text>
                </Pressable>

                <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: galleryActive }}
                    onPress={() => go('/gallery')}
                    testID="sidebar-gallery-button"
                    style={({ pressed }) => [
                        styles.newSessionButton,
                        desktopDensity && styles.newSessionButtonDesktop,
                        galleryActive && styles.navigationRowSelected,
                        pressed && styles.newSessionButtonPressed,
                    ]}
                >
                    <Ionicons name="images-outline" size={16} color={stylesheet.newSessionText.color} />
                    <Text style={styles.newSessionText}>{t('gallery.title')}</Text>
                </Pressable>

                <Pressable
                    accessibilityRole="button"
                    onPress={openPluginMarketplace}
                    testID="sidebar-plugins-button"
                    style={({ pressed }) => [
                        styles.pluginsButton,
                        desktopDensity && styles.pluginsButtonDesktop,
                        pressed && styles.navigationCardPressed,
                    ]}
                >
                    <Ionicons name="extension-puzzle-outline" size={16} color={stylesheet.pluginsText.color} />
                    <Text style={styles.pluginsText}>{t('relationshipAdvisorPlugin.marketTitle')}</Text>
                    <Ionicons name="chevron-forward" size={15} color={stylesheet.pluginsChevron.color} />
                </Pressable>
        </View>
    );

    const archiveNavigation = (
        <View style={styles.secondaryNavigation} testID="sidebar-secondary-navigation">
            <View style={styles.secondaryNavigationDivider} testID="sidebar-secondary-navigation-divider" />
            <Pressable accessibilityRole="button" onPress={() => go('/session/recent')}
                style={({ pressed }) => [styles.newSessionButton, desktopDensity && styles.newSessionButtonDesktop, pressed && styles.newSessionButtonPressed]}
                testID="sidebar-archive-button">
                <Ionicons name="archive-outline" size={16} color={stylesheet.newSessionText.color} />
                <Text style={styles.newSessionText}>{t('sessionHistory.archiveTitle')}</Text>
            </Pressable>
        </View>
    );

    const desktopNavigationRail = (
        <View style={styles.desktopRail} testID="desktop-navigation-rail">
            {desktopPrimaryNavigation && <DesktopRailItem
                icon="home-outline"
                label={t('common.home')}
                onPress={openDesktopSessionLists}
                selected={!hasOwnSidebar && !advisorSidebarActive && desktopSidebarMode !== 'archive'}
                testID="sidebar-session-list-button"
            />}
            <DesktopRailItem
                icon="hardware-chip-outline"
                label={t('bots.title')}
                onPress={() => go('/bots')}
                selected={botsActive}
                testID="sidebar-bots-button"
                showLabel={mobileNavigation}
            />
            <DesktopRailItem icon="time-outline" label={t('scheduledTasks.title')} onPress={() => go('/scheduled-tasks')}
                selected={scheduledTasksActive} testID="sidebar-scheduled-tasks-button" showLabel={mobileNavigation} />
            {!desktopPrimaryNavigation && <DesktopRailItem
                icon="add"
                iconColor={stylesheet.newSessionIcon.color}
                label={t('sidebar.newSession')}
                onPress={() => go('/new')}
                testID="sidebar-new-session-button"
            />}
            {!desktopPrimaryNavigation && <DesktopRailItem
                icon="search-outline"
                label={t('sidebar.searchSessions')}
                onPress={openSessionSearch}
                testID="sidebar-command-palette-button"
            />}
            <View style={styles.desktopRailDivider} />
            {railNavigation && <DesktopRailItem
                icon="folder-open-outline"
                label={t('projectGoals.allProjects')}
                onPress={() => {
                    if (desktopPrimaryNavigation && pathname === '/projects') return;
                    go(desktopPrimaryNavigation ? restoreProjectLocation(desktopProjectLocation) : '/projects');
                }}
                selected={pathname === '/projects'}
                testID="sidebar-project-goals-button"
            />}
            <DesktopRailItem
                icon="images-outline"
                label={t('gallery.title')}
                onPress={() => go('/gallery')}
                selected={galleryActive}
                testID="sidebar-gallery-button"
                showLabel={mobileNavigation}
            />
            <DesktopRailItem
                icon="extension-puzzle-outline"
                label={t('relationshipAdvisorPlugin.marketTitle')}
                onPress={openPluginMarketplace}
                testID="sidebar-plugins-button"
            />
            {(desktopPrimaryNavigation || mobileNavigation) && (
                <GlobalSessionRailEntry
                    onBeforeOpen={mobileNavigation ? closeDrawer : undefined}
                    render={props => (
                        <DesktopRailItem
                            {...props}
                            icon="chatbubbles-outline"
                            showLabel={mobileNavigation}
                            testID="sidebar-global-sessions-button"
                        />
                    )}
                />
            )}
            <DesktopPluginRailItems selectedPath={mobileNavigation ? (advisorSidebarActive ? '/relationship-advisor' : null) : undefined} onNavigate={(path) => {
                if (mobileNavigation && path === '/relationship-advisor') {
                    setMobilePanel('advisor');
                    return;
                }
                go(path);
            }} />
            {!desktopPrimaryNavigation && <DesktopRailItem
                icon="albums-outline"
                label={t('sidebar.listsTab')}
                onPress={openDesktopSessionLists}
                selected={(pathname !== '/projects' || leftVisible) && !advisorSidebarActive && desktopSidebarMode !== 'archive'}
                testID="sidebar-session-list-button"
            />}
            {mobileNavigation && <DesktopRailItem
                icon="file-tray-stacked-outline"
                label={t('sessionHistory.archiveTitle')}
                onPress={openMobileArchive}
                selected={!advisorSidebarActive && desktopSidebarMode === 'archive'}
                testID="sidebar-archive-button"
            />}
        </View>
    );

    const pluginNavigation = (
        <PluginLeftSidebarSlot desktopDensity={desktopDensity} onNavigate={go} />
    );

    const voiceStatus = realtimeStatus !== 'disconnected'
        ? <VoiceAssistantStatusBar variant="sidebar" />
        : null;

    const footerNavigation = (
        <View
                ref={footerMenuRef}
                style={[
                    styles.footerMenuSlot,
                    desktopDensity && styles.footerMenusDesktop,
                    railNavigation && styles.footerMenusRail,
                    { paddingBottom: compactLandscape ? 0 : safeArea.bottom },
                ]}
                testID={desktopDensity ? 'sidebar-footer-menus' : undefined}
            >
                {desktopDensity && desktopPrimaryNavigation ? (
                    <SystemHealthRailEntry
                        open={footerMenu === 'health'}
                        onOpenChange={setHealthMenuOpen}
                        onOpenMachine={openMachineFromHealth}
                        triggerRef={healthTriggerRef}
                        popoverRef={healthPopoverRef}
                        restoreFocusOnClose={healthRestoreFocusOnClose}
                    />
                ) : null}
                {desktopDensity && desktopPrimaryNavigation && !desktopSecondaryVisible ? (
                    <SidebarUsageStrip
                        railMode
                        open={footerMenu === 'usage'}
                        onOpenChange={setUsageMenuOpen}
                        onOpenUsageDialog={openUsageDialogFromStrip}
                        onManageAccounts={openDeviceEnvironmentFromSidebar}
                        restoreFocusOnClose={usageRestoreFocusOnClose}
                        triggerRef={usageTriggerRef}
                        popoverRef={usagePopoverRef}
                    />
                ) : null}
                {desktopDensity ? (
                    <View style={styles.accountMenuSlot} testID="sidebar-account-menu-slot">
                        <SidebarAccountMenu
                            desktopDensity
                            railMode={desktopPrimaryNavigation}
                            displayName={displayName}
                            onNavigate={go}
                            onOpenAccounts={openAccountManagement}
                            onOpenDeviceEnvironment={openDeviceEnvironmentFromSidebar}
                            onOpenSettings={openSettingsFromSidebar}
                            onOpenChange={setAccountMenuOpen}
                            open={footerMenu === 'account'}
                            profile={profile}
                            restoreFocusOnClose={!footerDismissedOutside.current && footerMenu !== 'help' && footerMenu !== 'usage' && footerMenu !== 'health'}
                        />
                    </View>
                ) : (
                    <SidebarAccountMenu
                        desktopDensity={desktopDensity}
                        railMode={mobileNavigation}
                        mobileRail={mobileNavigation}
                        displayName={displayName}
                        onNavigate={go}
                        onOpenAccounts={openAccountManagement}
                        onOpenDeviceEnvironment={openDeviceEnvironmentFromSidebar}
                        onOpenSettings={openSettingsFromSidebar}
                        onOpenChange={setAccountMenuOpen}
                        open={footerMenu === 'account'}
                        profile={profile}
                        restoreFocusOnClose={!footerDismissedOutside.current}
                    />
                )}
                {desktopDensity ? (
                    <SidebarHelpMenu
                        railMode={desktopPrimaryNavigation}
                        onOpenChange={setHelpMenuOpen}
                        open={footerMenu === 'help'}
                        restoreFocusOnClose={!footerDismissedOutside.current && footerMenu !== 'account' && footerMenu !== 'usage' && footerMenu !== 'health'}
                    />
                ) : null}
        </View>
    );

    const overlays = (
        <>
            <PluginMarketplaceModal
                initialPluginId={initialPluginId}
                onClose={closePluginMarketplace}
                visible={pluginMarketplaceOpen}
            />
            {usageDialogState.open ? (
                <UsageDialog
                    open
                    initialTab={usageDialogState.initialTab}
                    initialProvider={usageDialogState.initialProvider}
                    onClose={() => setUsageDialogState((prev) => ({ ...prev, open: false }))}
                    onNavigateManageAccounts={openDeviceEnvironmentFromSidebar}
                    returnFocusRef={usageTriggerRef}
                />
            ) : null}
        </>
    );

    const mobileNewSession = (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('sidebar.newSession')}
            onPress={() => go('/new')}
            style={({ pressed }) => [styles.newSessionButton, compactLandscape && styles.newSessionButtonLandscape, pressed && styles.newSessionButtonPressed]}
            testID="mobile-sidebar-new-session"
        >
            <NewSessionGlyph /><Text numberOfLines={compactLandscape ? 1 : undefined} style={[styles.newSessionText, compactLandscape && { flexShrink: 1 }]}>{t('sidebar.newSession')}</Text>
        </Pressable>
    );

    return (
        <SidebarUsageProvider
            enabled={desktopDensity}
            popoverOpen={footerMenu === 'usage'}
            railMode={desktopPrimaryNavigation && !desktopSecondaryVisible}
            onOpenChange={setUsageMenuOpen}
            onOpenUsageDialog={openUsageDialogFromStrip}
            onManageAccounts={openDeviceEnvironmentFromSidebar}
            restoreFocusOnClose={usageRestoreFocusOnClose}
            triggerRef={usageTriggerRef}
            popoverRef={usagePopoverRef}
        >
        <View
            style={[
                styles.container,
                { backgroundColor: theme.colors.groupped.background, borderColor: theme.colors.divider },
                (desktopDensity || railNavigation) && styles.containerDesktop,
                dreamskin && desktopDensity && { backgroundColor: reducedTransparency ? theme.colors.desktopSkin.reducedFrame : theme.colors.desktopSkin.frame, borderColor: theme.colors.desktopSkin.border },
                { paddingTop: safeArea.top + (desktopDensity || compactLandscape ? 4 : 12), paddingBottom: compactLandscape ? safeArea.bottom : 0 },
            ]}
            testID={desktopDensity ? 'sidebar-desktop-density' : 'sidebar-mobile-rail-layout'}
        >
            <DrawerHaptics />
            {footerMenu !== null && !(Platform.OS === 'web' && (footerMenu === 'usage' || footerMenu === 'health')) ? (
                <Pressable
                    accessibilityElementsHidden
                    importantForAccessibility="no"
                    onPress={() => setFooterMenu(null)}
                    style={styles.footerMenuDismissLayer}
                    testID="sidebar-footer-menu-dismiss-layer"
                />
            ) : null}

            {railNavigation ? (
                <>
                    <View style={[
                        styles.desktopPrimaryColumn,
                        mobileNavigation && styles.mobilePrimaryColumn,
                        // The permanent drawer stays mounted across appearance changes.
                        // Bind its surfaces to the live theme just like the adjacent workspace.
                        { backgroundColor: mobileNavigation ? theme.colors.groupped.background : theme.colors.header.background, borderRightColor: theme.colors.divider },
                    ]} testID={mobileNavigation ? 'mobile-primary-navigation-column' : 'desktop-primary-navigation-column'}>
                        {mobileNavigation ? (
                            <ScrollView style={styles.mobileRailScroll} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 8 }}>
                                {desktopNavigationRail}
                            </ScrollView>
                        ) : <ScrollView style={styles.desktopRailScroll} showsVerticalScrollIndicator={false}>{desktopNavigationRail}</ScrollView>}
                        {footerNavigation}
                    </View>
                    <View
                        style={[styles.desktopSecondaryColumn, { backgroundColor: theme.colors.groupped.background }, dreamskin && desktopDensity && { backgroundColor: reducedTransparency || pathname === '/projects' ? theme.colors.desktopSkin.reducedSidebar : theme.colors.desktopSkin.sidebar }, desktopPrimaryNavigation && {
                            position: 'absolute', left: DESKTOP_PRIMARY_NAVIGATION_WIDTH,
                            top: 0, bottom: 0, width: desktopSecondaryWidth,
                            pointerEvents: desktopSecondaryVisible ? 'auto' : 'none',
                        }]}
                        {...(desktopPrimaryNavigation ? { dataSet: {
                            happyMotion: 'desktop-sidebar',
                            sidebarVisible: String(desktopSecondaryVisible),
                        } } : {})}
                        aria-hidden={desktopPrimaryNavigation && !desktopSecondaryVisible}
                        {...(desktopPrimaryNavigation && !desktopSecondaryVisible ? { inert: true } as any : {})}
                        testID="desktop-secondary-navigation-column"
                    >
                        {desktopPrimaryNavigation && pathname === '/projects' && desktopSecondaryVisible && desktopSidebarMode === 'archive' && <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 46, paddingLeft: 16, paddingRight: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.divider }} testID="project-global-sidebar-header">
                            <Text style={{ flex: 1, color: theme.colors.text, fontSize: 13, ...Typography.default('semiBold') }}>{t('sessionHistory.archiveTitle')}</Text>
                            <Pressable accessibilityRole="button" accessibilityLabel={t('sidebarLists.close')} onPress={toggleLeftSidebar} style={({ pressed }) => ({ padding: 9, borderRadius: 8, backgroundColor: pressed ? theme.colors.surfacePressed : 'transparent' })} testID="project-global-sidebar-close"><Ionicons name="close-outline" size={18} color={theme.colors.textSecondary} /></Pressable>
                        </View>}
                        {mobileNavigation ? (
                            <>
                                <View style={[styles.mobileHeader, compactLandscape && styles.mobileLandscapeHeader]} testID="mobile-sidebar-header">
                                    {advisorSidebarActive ? (
                                        <Pressable accessibilityRole="button" accessibilityLabel={t('common.back')} onPress={() => setMobilePanel('sessions')} style={styles.mobileHeaderButton} testID="mobile-sidebar-back-to-sessions">
                                            <Ionicons name="chevron-back" size={20} color={styles.mobileHeaderTitle.color} />
                                        </Pressable>
                                    ) : null}
                                    <Text style={styles.mobileHeaderTitle} numberOfLines={1}>
                                        {advisorSidebarActive
                                            ? t('relationshipAdvisor.title')
                                            : desktopSidebarMode === 'archive'
                                                ? t('sessionHistory.archiveTitle')
                                                : t('tabs.sessions')}
                                    </Text>
                                    {compactLandscape && !advisorSidebarActive && mobileNewSession}
                                    <Pressable accessibilityRole="button" accessibilityLabel={t('sidebarLists.close')} onPress={closeDrawer} style={styles.mobileHeaderButton} testID="mobile-sidebar-close">
                                        <Ionicons name="close" size={20} color={styles.mobileHeaderTitle.color} />
                                    </Pressable>
                                </View>
                                {!advisorSidebarActive && !compactLandscape && mobileNewSession}
                                <View style={[styles.mobileContent, advisorSidebarActive && styles.hiddenContent]} accessibilityElementsHidden={advisorSidebarActive} importantForAccessibility={advisorSidebarActive ? 'no-hide-descendants' : 'auto'}>

                                    <DesktopSidebarSessionsNavigation />
                                </View>
                                {advisorSidebarActive ? <PluginLeftSidebarSlot desktopDensity fillAvailableSpace onNavigate={go} /> : null}
                            </>
                        ) : advisorSidebarActive ? (
                            <>
                                {desktopPrimaryNavigation && <DesktopSidebarHeader mode="archive" onModeChange={value => { setDesktopSidebarListMode(value); setDesktopSidebarMode(value); }} onNewSession={() => go('/new')} onSearch={openSessionSearch} onSelectView={() => go('/')} />}
                                <PluginLeftSidebarSlot desktopDensity={desktopDensity} fillAvailableSpace onNavigate={go} />
                            </>
                        ) : (
                            <DesktopSidebarSessionsNavigation transparentSidebar={dreamskin} desktopHeader={desktopPrimaryNavigation} onNewSession={() => go('/new')} onSearch={openSessionSearch} />
                        )}
                        {desktopDensity && desktopPrimaryNavigation && desktopSecondaryVisible ? (
                            <SidebarUsageStrip
                                open={footerMenu === 'usage'}
                                onOpenChange={setUsageMenuOpen}
                                onOpenUsageDialog={openUsageDialogFromStrip}
                                onManageAccounts={openDeviceEnvironmentFromSidebar}
                                restoreFocusOnClose={usageRestoreFocusOnClose}
                                triggerRef={usageTriggerRef}
                                popoverRef={usagePopoverRef}
                            />
                        ) : null}
                    </View>
                </>
            ) : (
                <>
                    {primaryNavigation}
                    {archiveNavigation}
                    {pluginNavigation}
                    {voiceStatus}
                    <DesktopSidebarSessionsNavigation />
                    {desktopDensity ? (
                        <SidebarUsageStrip
                            open={footerMenu === 'usage'}
                            onOpenChange={setUsageMenuOpen}
                            onOpenUsageDialog={openUsageDialogFromStrip}
                            onManageAccounts={openDeviceEnvironmentFromSidebar}
                            restoreFocusOnClose={usageRestoreFocusOnClose}
                            triggerRef={usageTriggerRef}
                            popoverRef={usagePopoverRef}
                        />
                    ) : null}
                    {footerNavigation}
                </>
            )}
            {overlays}
        </View>
        </SidebarUsageProvider>
    );
});
