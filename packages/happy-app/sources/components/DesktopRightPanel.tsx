import * as React from 'react';
import { createPortal } from 'react-dom';
import { Platform, Pressable, Text, View } from 'react-native';
import { Feather, Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { PanelTabs, type PanelTab } from './PanelTabs';
import { Typography } from '@/constants/Typography';
import { DesktopPanelResizeHandle } from './DesktopPanelResizeHandle';
import { DesktopShortcutTooltip } from './DesktopShortcutTooltip';
import { useDesktopWorkspaceLayout } from '@/hooks/useDesktopWorkspaceLayout';
import { getDesktopPanelShortcutPresentation } from '@/utils/desktopNavigationLayout';
import { t } from '@/text';

export type DesktopRightPanelTab = PanelTab;

/** Shared desktop pane shell for the workspace tabs and their detail views. */
export const DesktopRightPanelFrame = React.memo(function DesktopRightPanelFrame({
    children,
    disableResize = false,
    panelLabel,
    surfaceColor,
    testID = 'desktop-right-panel',
}: {
    children: React.ReactNode;
    /** Hide and disable the inner resize handle (e.g. when Side Chat is maximized) (V2R1-P2-5). */
    disableResize?: boolean;
    panelLabel: string;
    /** The parent owns the photo-skin tint; inner surfaces stay transparent. */
    surfaceColor?: string;
    testID?: string;
}) {
    const { enabled: resizable } = useDesktopWorkspaceLayout();

    return (
        <View
            style={[styles.container, resizable && styles.containerResizable, surfaceColor && { backgroundColor: surfaceColor }]}
            testID={testID}
        >
            {resizable && !disableResize && (
                <DesktopPanelResizeHandle
                    accessibilityLabel={t('desktopWorkspace.resizePanel', { panel: panelLabel })}
                    offset={0}
                    side="right"
                />
            )}
            {children}
        </View>
    );
});

export const DesktopRightPanel = React.memo(function DesktopRightPanel({
    activeTab,
    children,
    collapseAccessibilityLabel,
    collapseLabel,
    disableResize = false,
    onCollapse,
    onTabChange,
    showCollapseButton = true,
    surfaceColor,
    tabs,
}: {
    activeTab: string;
    children: React.ReactNode;
    collapseAccessibilityLabel: string;
    collapseLabel: string;
    disableResize?: boolean;
    onCollapse: () => void;
    onTabChange: (key: string) => void;
    showCollapseButton?: boolean;
    /** The parent owns the photo-skin tint; inner surfaces stay transparent. */
    surfaceColor?: string;
    tabs: readonly DesktopRightPanelTab[];
}) {
    const { theme } = useUnistyles();
    const [tooltipVisible, setTooltipVisible] = React.useState(false);
    const shortcuts = getDesktopPanelShortcutPresentation();
    const activePanelLabel = tabs.find((tab) => tab.key === activeTab)?.label ?? tabs[0]?.label ?? 'Panel';

    return (
        <DesktopRightPanelFrame disableResize={disableResize} panelLabel={activePanelLabel} surfaceColor={surfaceColor}>
            <View style={[styles.header, surfaceColor && { backgroundColor: 'transparent' }]}>
                <PanelTabs activeTab={activeTab} tabs={tabs} onTabChange={onTabChange} testIDPrefix="desktop-right-panel" />
                {showCollapseButton ? <View style={styles.collapseButtonWrapper}>
                    <Pressable
                        accessibilityHint={`${collapseAccessibilityLabel} (${shortcuts.rightLabel})`}
                        accessibilityLabel={collapseAccessibilityLabel}
                        accessibilityRole="button"
                        {...({
                            'aria-keyshortcuts': shortcuts.rightAria,
                        } as any)}
                        hitSlop={8}
                        onBlur={() => setTooltipVisible(false)}
                        onFocus={() => setTooltipVisible(true)}
                        onHoverIn={() => setTooltipVisible(true)}
                        onHoverOut={() => setTooltipVisible(false)}
                        onPress={onCollapse}
                        style={({ pressed }) => [styles.collapseButton, pressed && styles.pressed]}
                        testID="desktop-right-panel-collapse-button"
                    >
                        <Text style={styles.collapseText}>{collapseLabel}</Text>
                        <Ionicons name="chevron-forward" size={19} color={theme.colors.textSecondary} />
                    </Pressable>
                    <DesktopShortcutTooltip
                        align="right"
                        label={collapseAccessibilityLabel}
                        shortcut={shortcuts.rightLabel}
                        testID="desktop-right-panel-collapse-tooltip"
                        visible={tooltipVisible}
                    />
                </View> : null}
            </View>
            <View style={styles.content}>
                {children}
            </View>
        </DesktopRightPanelFrame>
    );
});

export const DesktopRightPanelToggleButton = React.memo(function DesktopRightPanelToggleButton({
    expanded,
    label,
    onPress,
    globalPlacement = false,
}: {
    expanded: boolean;
    label: string;
    onPress: () => void;
    globalPlacement?: boolean;
}) {
    const { theme } = useUnistyles();
    const [tooltipVisible, setTooltipVisible] = React.useState(false);
    const [portalTarget, setPortalTarget] = React.useState<HTMLElement | null>(null);
    const shortcuts = getDesktopPanelShortcutPresentation();
    React.useEffect(() => {
        if (globalPlacement && Platform.OS === 'web' && typeof document !== 'undefined') {
            setPortalTarget(document.getElementById('desktop-global-navigation-right-slot'));
        }
    }, [globalPlacement]);

    const toggle = (
        <View style={styles.toggleButtonWrapper}>
            <Pressable
                accessibilityHint={`${label} (${shortcuts.rightLabel})`}
                accessibilityLabel={label}
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                aria-expanded={expanded}
                {...({
                    'aria-keyshortcuts': shortcuts.rightAria,
                } as any)}
                hitSlop={8}
                onBlur={() => setTooltipVisible(false)}
                onFocus={() => setTooltipVisible(true)}
                onHoverIn={() => setTooltipVisible(true)}
                onHoverOut={() => setTooltipVisible(false)}
                onPress={onPress}
                style={({ pressed }) => [
                    styles.toggleButton,
                    expanded && styles.toggleButtonExpanded,
                    pressed && styles.pressed,
                ]}
                testID="desktop-right-panel-toggle-button"
            >
                {globalPlacement
                    ? <Feather name="sidebar" size={18} color={theme.colors.header.tint} style={{ transform: [{ scaleX: -1 }] }} />
                    : <Ionicons name="reader-outline" size={19} color={theme.colors.header.tint} />}
            </Pressable>
            <DesktopShortcutTooltip
                align="right"
                label={label}
                shortcut={shortcuts.rightLabel}
                testID="desktop-right-panel-toggle-tooltip"
                visible={tooltipVisible}
            />
        </View>
    );
    if (globalPlacement && Platform.OS === 'web' && typeof document !== 'undefined') {
        return portalTarget ? createPortal(toggle, portalTarget) : null;
    }
    return toggle;
});

const styles = StyleSheet.create((theme) => ({
    container: {
        flex: 1,
        minHeight: 0,
        position: 'relative',
        backgroundColor: theme.colors.groupped.background,
        borderLeftWidth: StyleSheet.hairlineWidth,
        borderLeftColor: theme.colors.divider,
    },
    containerResizable: {
        ...(Platform.OS === 'web' ? { borderRadius: 20, overflow: 'hidden' as const, backgroundColor: theme.colors.surface } : {}),
        borderLeftWidth: 0,
    },
    header: {
        minHeight: 48,
        paddingHorizontal: 8,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
    },
    collapseButton: {
        minWidth: 52,
        height: 30,
        paddingLeft: 7,
        paddingRight: 4,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 1,
        borderRadius: 8,
    },
    collapseButtonWrapper: {
        position: 'relative',
    },
    collapseText: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    content: {
        flex: 1,
        minHeight: 0,
    },
    toggleButton: {
        width: 40,
        height: 40,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 10,
    },
    toggleButtonExpanded: {
        backgroundColor: theme.colors.surfacePressed,
    },
    toggleButtonWrapper: {
        position: 'relative',
        width: 40,
        height: 40,
    },
    pressed: {
        opacity: 0.7,
    },
}));
