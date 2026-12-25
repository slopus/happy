import * as React from 'react';
import { Modal, Platform, Pressable, Text, View, useWindowDimensions } from 'react-native';
import { useNavigationBuilder, createNavigatorFactory, type ParamListBase, type StackActionHelpers, type StackNavigationState, type StackRouterOptions } from '@react-navigation/native';
import { NativeStackView, type NativeStackNavigationOptions, type NativeStackNavigationEventMap, type NativeStackNavigatorProps } from '@react-navigation/native-stack';
import { withLayoutContext } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { runRoleFlowNavigationBack, runRoleFlowNavigationClose } from '@/navigation/roleFlowNavigation';
import { registerDesktopModalNavigation } from '@/navigation/desktopModalNavigation';
import { createDesktopModalRouter, getDesktopModalStart } from '@/navigation/desktopModalRouter';
import { DesktopModalSceneContext } from './DesktopModalScene';
import { DesktopWorkspaceLayoutIsolation } from '@/hooks/useDesktopWorkspaceLayout';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';
import { BotsActivity } from './bots/BotsActivity';
import { WEB_TABLET_MIN_WIDTH } from '@/utils/desktopNavigationLayout';
import { ToolDetailContentSizeContext } from './tools/ToolDetailLayout';
import {
    getDesktopSettingsItemById,
    isDesktopSettingsRoute,
    isSettingsDetailChildRoute,
    resolveActiveSettingsSection,
    type DesktopSettingsNavItem,
} from './desktopSettings/desktopSettingsNav.web';
import { DesktopSettingsSidebar } from './desktopSettings/DesktopSettingsSidebar.web';
import { DesktopSettingsBreadcrumb } from './desktopSettings/DesktopSettingsBreadcrumb.web';

const SETTINGS_COMPACT_SIDEBAR_BREAKPOINT = 880;

// NativeStackView on Web mounts even display:none routes. Keep browser history
// intact, but don't keep rendering every prior visit to a plain rail destination.
const railPages = new Set(['index', 'scheduled-tasks', 'bots', 'projects', 'gallery']);
function desktopPresentationState(state: StackNavigationState<ParamListBase>) {
    if (state.index !== state.routes.length - 1) return state;
    const seen = new Set<string>();
    const hidden = new Set<string>();
    for (let i = state.index; i >= 0; i--) {
        const route = state.routes[i];
        if (!railPages.has(route.name) || (route.params && Object.keys(route.params).length)) continue;
        if (seen.has(route.name)) hidden.add(route.key);
        seen.add(route.name);
    }
    if (!hidden.size) return state;
    const routes = state.routes.filter(route => !hidden.has(route.key));
    return { ...state, routes, index: routes.length - 1 };
}

const HeaderIconButton = React.memo(function HeaderIconButton({
    accessibilityLabel,
    onPress,
    icon,
    iconSize,
    tintColor,
    testID,
    transparent = false,
}: {
    accessibilityLabel: string;
    onPress: () => void;
    icon: React.ComponentProps<typeof Ionicons>['name'];
    iconSize: number;
    tintColor: string;
    testID: string;
    transparent?: boolean;
}) {
    const { theme } = useUnistyles();
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    const focusColor = theme.colors.textLink ?? theme.colors.header.tint;

    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            onPress={onPress}
            onHoverIn={Platform?.OS === 'web' ? () => setHovered(true) : undefined}
            onHoverOut={Platform?.OS === 'web' ? () => setHovered(false) : undefined}
            onFocus={(event: any) => {
                const target = event?.target;
                if (Platform?.OS === 'web' && typeof target?.matches === 'function') {
                    setFocused(target.matches(':focus-visible'));
                    return;
                }
                setFocused(true);
            }}
            onBlur={() => setFocused(false)}
            style={({ pressed }) => [
                styles.button,
                transparent && styles.transparentButton,
                (hovered || pressed) && styles.pressed,
                focused && { borderColor: focusColor },
                Platform?.OS === 'web' && ({ outlineStyle: 'none', outlineWidth: 0 } as any),
            ]}
            testID={testID}
        >
            <Ionicons name={icon} size={iconSize} color={tintColor} />
        </Pressable>
    );
});

export function focusDesktopModalInitialTarget(
    panel: HTMLElement | null,
    activeElement: Element | null = typeof document === 'undefined' ? null : document.activeElement,
) {
    if (!panel || (activeElement && panel.contains(activeElement))) return;
    panel.querySelector<HTMLElement>('[data-testid="desktop-modal-close"]')?.focus();
}

/** A real Expo-compatible stack, rendered in one desktop dialog after a modal entry. */
export function DesktopStackNavigator({ children, initialRouteName, screenOptions, screenListeners, ...rest }: NativeStackNavigatorProps) {
    const { width } = useWindowDimensions();
    const desktopToolDetails = React.useRef(width >= WEB_TABLET_MIN_WIDTH);
    desktopToolDetails.current = width >= WEB_TABLET_MIN_WIDTH;
    const router = React.useCallback((options: StackRouterOptions) => createDesktopModalRouter(options, () => desktopToolDetails.current), []);
    const { state, descriptors, navigation, describe, NavigationContent } = useNavigationBuilder<
        StackNavigationState<ParamListBase>, StackRouterOptions, StackActionHelpers<ParamListBase>, NativeStackNavigationOptions, NativeStackNavigationEventMap
    >(router, { children, initialRouteName, screenOptions, screenListeners, id: rest.id });
    const { theme } = useUnistyles();
    const start = getDesktopModalStart(state);
    const visible = start >= 0;
    const current = descriptors[state.routes[state.index].key];
    const toolDetails = current.route.name === 'session/[id]/message/[messageId]';
    const roleSettings = current.route.name === 'settings/delegation-roles';
    const modalRoutes = visible ? state.routes.slice(start) : [];
    const settingsModal = visible && isDesktopSettingsRoute(current.route.name, modalRoutes);
    const currentParams = (current.route.params ?? undefined) as Record<string, unknown> | undefined;
    const activeSettingsSection = settingsModal
        ? resolveActiveSettingsSection(current.route.name, currentParams)
        : 'appearance';
    const [toolSize, setToolSize] = React.useState({ key: '', height: 0 });
    const currentKey = React.useRef(current.route.key);
    currentKey.current = current.route.key;
    const recordToolSize = React.useCallback((key: string, height: number) => {
        if (key !== currentKey.current || !Number.isFinite(height) || height <= 0) return;
        const rounded = Math.ceil(height);
        setToolSize(previous => previous.key === key && previous.height === rounded ? previous : { key, height: rounded });
    }, []);
    const toolPanelHeight = toolSize.key === current.route.key ? Math.max(240, Math.min(640, toolSize.height + 58)) : 640;
    const panelRef = React.useRef<any>(null);
    const close = React.useCallback(() => { if (!runRoleFlowNavigationClose()) navigation.dispatch({ type: 'CLOSE_DESKTOP_MODAL', target: state.key }); }, [navigation, state.key]);
    const selectSettingsSection = React.useCallback((item: DesktopSettingsNavItem) => {
        if (state.index === start && activeSettingsSection === item.id) {
            return;
        }
        // Respect any active unsaved-draft / busy guard in DelegationRoleManager before leaving the section.
        if (runRoleFlowNavigationClose()) {
            return;
        }
        navigation.dispatch({
            type: 'RESET',
            payload: {
                index: 0,
                routes: [{
                    name: item.routeName,
                    ...(item.routeParams ? { params: { ...item.routeParams } } : {}),
                }],
            },
            target: state.key,
        } as any);
    }, [activeSettingsSection, navigation, start, state.index, state.key]);
    const navigateToParentSettingsSection = React.useCallback(() => {
        if (state.index > start) {
            const previousRoute = state.routes[state.index - 1];
            const previousSection = previousRoute
                ? resolveActiveSettingsSection(previousRoute.name, previousRoute.params as Record<string, unknown> | undefined)
                : null;
            if (previousRoute && !isSettingsDetailChildRoute(previousRoute.name) && previousSection === activeSettingsSection) {
                navigation.goBack();
                return;
            }
        }
        selectSettingsSection(getDesktopSettingsItemById(activeSettingsSection));
    }, [activeSettingsSection, navigation, selectSettingsSection, start, state.index, state.routes]);
    React.useEffect(() => {
        if (visible) {
            return registerDesktopModalNavigation({
                back: () => {
                    if (runRoleFlowNavigationBack()) return;
                    if (settingsModal && state.index === start && roleSettings) {
                        navigation.dispatch({
                            type: 'RESET',
                            payload: { index: 0, routes: [{ name: 'settings/index' }] },
                            target: state.key,
                        } as any);
                        return;
                    }
                    navigation.goBack();
                },
                close,
            });
        }
    }, [visible, navigation, close, roleSettings, settingsModal, start, state.index, state.key]);
    const backgroundState = React.useMemo(() => {
        const background = start >= 0 ? { ...state, preloadedRoutes: [], routes: state.routes.slice(0, start), index: start - 1 } : state;
        return width >= WEB_TABLET_MIN_WIDTH ? desktopPresentationState(background) : background;
    }, [state, start, width]);
    const modalState = visible ? { ...state, preloadedRoutes: [], routes: modalRoutes, index: state.index - start } : state;
    const modalDescriptors = React.useMemo(() => Object.fromEntries(Object.entries(descriptors).map(([key, descriptor]) => [key, {
        ...descriptor, options: { ...descriptor.options, headerShown: false },
        render: descriptor.route.name === 'session/[id]/message/[messageId]' ? () => (
            <ToolDetailContentSizeContext.Provider value={key === current.route.key ? height => recordToolSize(key, height) : null}>
                {descriptor.render()}
            </ToolDetailContentSizeContext.Provider>
        ) : descriptor.render,
    }])), [descriptors, current.route.key, recordToolSize]);
    // Keep one renderer outside the route stack. Navigating home or to a session can
    // remove a Bots route; that must not tear down its authenticated React runtime.
    const botsRenderer = React.useRef<(() => React.ReactNode) | null>(null);
    const botsRoute = state.routes.find(route => route.name === 'bots');
    if (!botsRenderer.current && botsRoute) botsRenderer.current = descriptors[botsRoute.key].render;
    const botsActive = backgroundState.routes[backgroundState.index]?.name === 'bots';
    const backgroundDescriptors = React.useMemo(() => Object.fromEntries(Object.entries(descriptors).map(([key, descriptor]) => [key,
        descriptor.route.name === 'bots' ? { ...descriptor, render: () => <React.Fragment /> } : descriptor,
    ])), [descriptors]);
    const fallbackTitle = t(toolDetails ? 'common.message' : 'settings.title');
    const title = current.options.headerTitle || current.options.title || fallbackTitle;
    const settingsRootRoute = modalRoutes.find(route => route.name === 'settings/index');
    const settingsRootHeaderTitle = settingsRootRoute ? descriptors[settingsRootRoute.key]?.options.headerTitle : undefined;
    const settingsRootLabel = typeof settingsRootHeaderTitle === 'string' && settingsRootHeaderTitle.trim().length > 0
        ? settingsRootHeaderTitle
        : t('settings.title');

    React.useEffect(() => {
        if (!visible || typeof document === 'undefined') return;
        const previous = document.activeElement as HTMLElement | null;
        const frame = requestAnimationFrame(() => focusDesktopModalInitialTarget(panelRef.current));
        return () => { cancelAnimationFrame(frame); if (previous?.isConnected) previous.focus(); };
    }, [visible]);

    return <NavigationContent>
        <NativeStackView {...rest} state={backgroundState} descriptors={backgroundDescriptors} navigation={navigation} describe={describe} />
        {botsRenderer.current && <View testID="persistent-bots-workspace" style={[StyleSheet.absoluteFill, { display: botsActive ? 'flex' : 'none' }]}>
            <BotsActivity.Provider value={botsActive}>{botsRenderer.current()}</BotsActivity.Provider>
        </View>}
        <Modal transparent visible={visible} animationType="fade" onRequestClose={close} accessibilityLabel={typeof title === 'string' ? title : fallbackTitle}>
            <View style={styles.overlay} testID="desktop-modal-root" {...({ onKeyDown: (event: any) => {
                if (event.nativeEvent.key === 'Escape') {
                    event.preventDefault(); event.stopPropagation(); close();
                }
            } } as any)}>
                <View accessible={false} style={[StyleSheet.absoluteFill, { backgroundColor: theme.colors.modal.backdrop }]} onStartShouldSetResponder={() => true} onResponderRelease={close} testID="desktop-modal-backdrop" />
                <View
                    ref={panelRef}
                    style={[
                        styles.panel,
                        toolDetails && styles.toolPanel,
                        toolDetails && { maxHeight: toolPanelHeight },
                        settingsModal && styles.settingsPanel,
                    ]}
                    testID="desktop-modal-panel"
                >
                    {settingsModal ? (
                        <View style={styles.settingsSplit} testID="desktop-settings-split">
                            <DesktopSettingsSidebar
                                activeSection={activeSettingsSection}
                                onSelectSection={selectSettingsSection}
                                compact={width < SETTINGS_COMPACT_SIDEBAR_BREAKPOINT}
                            />
                            <View style={styles.settingsContentColumn}>
                                {!roleSettings && (
                                    <View style={styles.settingsHeader}>
                                        {state.index > start ? (
                                            <HeaderIconButton
                                                accessibilityLabel={t('common.back')}
                                                onPress={() => navigation.goBack()}
                                                icon="chevron-back"
                                                iconSize={19}
                                                tintColor={theme.colors.header.tint}
                                                testID="desktop-modal-back"
                                                transparent
                                            />
                                        ) : null}
                                        <DesktopSettingsBreadcrumb
                                            rootLabel={settingsRootLabel}
                                            activeSection={activeSettingsSection}
                                            routeName={current.route.name}
                                            routeTitle={current.options.headerTitle || current.options.title}
                                            canGoBack={state.index > start}
                                            onBackToSection={navigateToParentSettingsSection}
                                        />
                                        {current.options.headerRight?.({ canGoBack: state.index > start, tintColor: theme.colors.header.tint })}
                                        <HeaderIconButton
                                            accessibilityLabel={t('sidebarLists.close')}
                                            onPress={close}
                                            icon="close"
                                            iconSize={20}
                                            tintColor={theme.colors.header.tint}
                                            testID="desktop-modal-close"
                                            transparent
                                        />
                                    </View>
                                )}
                                <View style={styles.settingsBody}>
                                    <DesktopModalSceneContext.Provider value={true}>
                                        <DesktopWorkspaceLayoutIsolation>
                                            <NativeStackView {...rest} state={modalState} descriptors={modalDescriptors} navigation={navigation} describe={describe} />
                                        </DesktopWorkspaceLayoutIsolation>
                                    </DesktopModalSceneContext.Provider>
                                </View>
                            </View>
                        </View>
                    ) : (
                        <>
                            {!roleSettings && <View style={styles.header}>
                                {state.index > start ? (
                                    <HeaderIconButton
                                        accessibilityLabel={t('common.back')}
                                        onPress={() => navigation.goBack()}
                                        icon="chevron-back"
                                        iconSize={22}
                                        tintColor={theme.colors.header.tint}
                                        testID="desktop-modal-back"
                                    />
                                ) : <View style={styles.spacer} />}
                                <View style={styles.title}>{typeof title === 'function' ? title({ children: fallbackTitle, tintColor: theme.colors.header.tint }) : <Text style={styles.titleText} numberOfLines={1}>{title}</Text>}</View>
                                {!toolDetails && current.options.headerRight?.({ canGoBack: state.index > start, tintColor: theme.colors.header.tint })}
                                <HeaderIconButton
                                    accessibilityLabel={t('sidebarLists.close')}
                                    onPress={close}
                                    icon="close"
                                    iconSize={22}
                                    tintColor={theme.colors.header.tint}
                                    testID="desktop-modal-close"
                                />
                            </View>}
                            {visible && <DesktopModalSceneContext.Provider value={true}><DesktopWorkspaceLayoutIsolation>
                                <NativeStackView {...rest} state={modalState} descriptors={modalDescriptors} navigation={navigation} describe={describe} />
                            </DesktopWorkspaceLayoutIsolation></DesktopModalSceneContext.Provider>}
                        </>
                    )}
                </View>
            </View>
        </Modal>
    </NavigationContent>;
}

const Navigator = createNavigatorFactory(DesktopStackNavigator)().Navigator;
export const DesktopAppStack = withLayoutContext<NativeStackNavigationOptions, typeof Navigator, StackNavigationState<ParamListBase>, NativeStackNavigationEventMap>(Navigator);

const styles = StyleSheet.create(theme => ({
    overlay: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
    panel: { flex: 1, width: '100%', maxWidth: 1040, maxHeight: 900, borderRadius: 12, overflow: 'hidden', backgroundColor: theme.colors.surface, borderColor: theme.colors.divider, borderWidth: StyleSheet.hairlineWidth, boxShadow: `0 16px 44px ${theme.colors.shadow.color}` },
    settingsPanel: { maxWidth: 1120, maxHeight: 860, borderRadius: 16 },
    toolPanel: { maxWidth: 800, maxHeight: 640 },
    settingsSplit: { position: 'relative', flex: 1, minHeight: 0, flexDirection: 'row' },
    settingsContentColumn: { flex: 1, minWidth: 0, minHeight: 0, flexDirection: 'column' },
    settingsHeader: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 18, paddingRight: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.colors.divider, backgroundColor: theme.colors.header.background },
    settingsBody: { flex: 1, minHeight: 0 },
    header: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.colors.divider, backgroundColor: theme.colors.header.background },
    button: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 8, borderWidth: 1, borderColor: 'transparent', backgroundColor: theme.colors.surface },
    transparentButton: { backgroundColor: 'transparent' },
    pressed: { backgroundColor: theme.colors.surfacePressed },
    spacer: { width: 34 },
    title: { flex: 1, minWidth: 0 },
    titleText: { color: theme.colors.header.tint, fontSize: 17, ...Typography.default('semiBold') },
}));
