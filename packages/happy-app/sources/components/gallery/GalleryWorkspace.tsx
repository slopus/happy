import * as React from 'react';
import {
    ActivityIndicator,
    BackHandler,
    KeyboardAvoidingView,
    Platform,
    Pressable,
    ScrollView,
    Text,
    TextInput,
    View,
    useWindowDimensions,
} from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Typography } from '@/constants/Typography';
import { useReducedTransparency } from '@/hooks/useReducedTransparency';
import { useWebPopoverDismiss } from '@/hooks/useWebPopoverDismiss';
import { useLocalSetting, useSettingMutable } from '@/sync/storage';
import { t } from '@/text';
import { multiplyColorOpacity } from '@/utils/colorOpacity';
import { openExternalUrl } from '@/utils/openExternalUrl';
import { useIsTablet } from '@/utils/responsive';
import { GalleryFrame } from './GalleryFrame';
import { probeGalleryHealth, validateGalleryUrl, type GalleryHealthProbeResult } from './galleryUrl';

type ConnectionPhase = 'unset' | 'probing' | 'connected' | 'offline' | 'forced';

function validationErrorMessage(reason: 'empty' | 'invalid' | 'insecure'): string {
    if (reason === 'empty') return t('gallery.errorEmpty');
    if (reason === 'insecure') return t('gallery.errorInsecure');
    return t('gallery.errorInvalid');
}

function hasHigherModalOpen(popoverNode: unknown): boolean {
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') {
        return false;
    }
    const popover = popoverNode as Element | null;
    const modals = document.querySelectorAll('[aria-modal="true"], [data-testid="desktop-modal-root"]');
    for (const modal of Array.from(modals)) {
        if (popover && (modal === popover || popover.contains(modal) || modal.contains(popover))) {
            continue;
        }
        return true;
    }
    return false;
}

interface ActionButtonProps {
    icon?: React.ComponentProps<typeof Ionicons>['name'];
    label: string;
    onPress: () => void;
    disabled?: boolean;
    selected?: boolean;
    variant?: 'topbar' | 'primary' | 'secondary' | 'destructive';
    testID?: string;
    buttonRef?: React.RefObject<any>;
    expanded?: boolean;
    accessibilityLabel?: string;
    compactIconOnly?: boolean;
}

const GalleryActionButton = React.memo(function GalleryActionButton({
    icon,
    label,
    onPress,
    disabled = false,
    selected = false,
    variant = 'topbar',
    testID,
    buttonRef,
    expanded,
    accessibilityLabel,
    compactIconOnly = false,
}: ActionButtonProps) {
    const { theme } = useUnistyles();
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);

    React.useEffect(() => {
        if (disabled) setHovered(false);
    }, [disabled]);

    const resolveColors = (pressed: boolean) => {
        const interactive = !disabled && (pressed || hovered);
        if (variant === 'primary') {
            return {
                backgroundColor: disabled
                    ? theme.colors.button.primary.disabled
                    : interactive
                        ? theme.colors.fab.backgroundPressed
                        : theme.colors.button.primary.background,
                borderColor: disabled
                    ? theme.colors.button.primary.disabled
                    : theme.colors.button.primary.background,
                textColor: theme.colors.button.primary.tint,
            };
        }
        if (variant === 'destructive') {
            return {
                backgroundColor: interactive
                    ? multiplyColorOpacity(theme.colors.textDestructive, theme.dark ? 0.16 : 0.1)
                    : 'transparent',
                borderColor: multiplyColorOpacity(theme.colors.textDestructive, theme.dark ? 0.42 : 0.34),
                textColor: theme.colors.textDestructive,
            };
        }
        const activeSurface = selected
            ? theme.colors.surfaceSelected
            : interactive
                ? theme.colors.surfacePressed
                : theme.colors.surface;
        return {
            backgroundColor: activeSurface,
            borderColor: selected ? theme.colors.accent : theme.colors.divider,
            textColor: theme.colors.text,
        };
    };

    const isTopbar = variant === 'topbar';
    const webFocusOutline = Platform.OS === 'web' && focused ? {
        outlineWidth: 2,
        outlineStyle: 'solid' as const,
        outlineOffset: 2,
        outlineColor: theme.colors.textLink,
    } : null;

    return (
        <Pressable
            ref={buttonRef}
            accessibilityLabel={accessibilityLabel ?? label}
            accessibilityRole="button"
            accessibilityState={{
                disabled,
                ...(expanded !== undefined ? { expanded } : {}),
                ...(selected ? { selected } : {}),
            }}
            {...(Platform.OS === 'web' && expanded !== undefined
                ? { 'aria-expanded': expanded, 'aria-haspopup': 'dialog' } as any
                : {})}
            disabled={disabled}
            onBlur={() => setFocused(false)}
            onFocus={(event: any) => {
                if (Platform.OS === 'web' && typeof event?.target?.matches === 'function') {
                    setFocused(event.target.matches(':focus-visible'));
                } else {
                    setFocused(true);
                }
            }}
            onHoverIn={Platform.OS === 'web' ? () => { if (!disabled) setHovered(true); } : undefined}
            onHoverOut={Platform.OS === 'web' ? () => setHovered(false) : undefined}
            onPress={onPress}
            testID={testID}
            style={({ pressed }) => {
                const colors = resolveColors(pressed);
                return [
                    isTopbar ? styles.topbarButton : styles.cardButton,
                    compactIconOnly && styles.topbarIconOnlyButton,
                    {
                        backgroundColor: colors.backgroundColor,
                        borderColor: focused && Platform.OS !== 'web' ? theme.colors.textLink : colors.borderColor,
                        opacity: disabled ? 0.48 : 1,
                    },
                    webFocusOutline as any,
                ];
            }}
        >
            {({ pressed }) => {
                const colors = resolveColors(pressed);
                return (
                    <>
                        {icon ? (
                            <Ionicons
                                name={icon}
                                size={isTopbar ? 15 : 16}
                                color={colors.textColor}
                            />
                        ) : null}
                        {!compactIconOnly ? (
                            <Text
                                numberOfLines={1}
                                style={[
                                    isTopbar ? styles.topbarButtonText : styles.cardButtonText,
                                    { color: colors.textColor },
                                ]}
                            >
                                {label}
                            </Text>
                        ) : null}
                    </>
                );
            }}
        </Pressable>
    );
});

export const GalleryWorkspace = React.memo(function GalleryWorkspace() {
    const { theme } = useUnistyles();
    const isFocused = useIsFocused();
    const safeArea = useSafeAreaInsets();
    const isTablet = useIsTablet();
    const isDesktopWeb = Platform.OS === 'web' && isTablet;
    const desktopSkinId = useLocalSetting('desktopSkinId');
    const reducedTransparency = useReducedTransparency();
    const photoSkinActive = isDesktopWeb && desktopSkinId !== 'default';
    const { width: windowWidth, height: windowHeight } = useWindowDimensions();
    const compactActions = windowWidth < 560;
    const showUrlInTopbar = windowWidth >= 760;

    const [savedGalleryUrl, setSavedGalleryUrl] = useSettingMutable('galleryUrl');
    const validatedSaved = React.useMemo(() => validateGalleryUrl(savedGalleryUrl), [savedGalleryUrl]);
    const activeTarget = validatedSaved.ok ? validatedSaved : null;

    const [phase, setPhase] = React.useState<ConnectionPhase>(() => (activeTarget ? 'probing' : 'unset'));
    const [healthInfo, setHealthInfo] = React.useState<Extract<GalleryHealthProbeResult, { ok: true }> | null>(null);
    const [loadErrorMessage, setLoadErrorMessage] = React.useState<string | null>(null);
    const [probeToken, setProbeToken] = React.useState(0);
    const [reloadKey, setReloadKey] = React.useState(0);

    // Setup form state (shown when unset)
    const [setupDraft, setSetupDraft] = React.useState('');
    const [setupError, setSetupError] = React.useState<string | null>(null);
    const [setupFocused, setSetupFocused] = React.useState(false);

    // URL edit popover state (preserves unsaved draft across incidental outside-click dismiss)
    const [popoverOpen, setPopoverOpen] = React.useState(false);
    const [popoverDraft, setPopoverDraft] = React.useState('');
    const [popoverError, setPopoverError] = React.useState<string | null>(null);
    const [popoverFocused, setPopoverFocused] = React.useState(false);
    const [topbarHeight, setTopbarHeight] = React.useState(44);
    const popoverDraftDirtyRef = React.useRef(false);

    const configTriggerRef = React.useRef<any>(null);
    const offlineEditTriggerRef = React.useRef<any>(null);
    const lastTriggerRef = React.useRef<React.RefObject<any>>(configTriggerRef);
    const popoverRef = React.useRef<View>(null);
    const iframeScrimRef = React.useRef<any>(null);
    const popoverInputRef = React.useRef<TextInput>(null);
    const probeNonceRef = React.useRef(0);

    const closePopover = React.useCallback((options: { restoreFocus?: boolean; resetDraft?: boolean } = {}) => {
        setPopoverOpen(false);
        setPopoverError(null);
        if (options.resetDraft) {
            popoverDraftDirtyRef.current = false;
            setPopoverDraft(activeTarget?.url ?? savedGalleryUrl ?? '');
        }
        if (options.restoreFocus && Platform.OS === 'web' && !hasHigherModalOpen(popoverRef.current)) {
            const trigger = lastTriggerRef.current?.current as { focus?: () => void; isConnected?: boolean } | null;
            if (trigger && trigger.isConnected !== false) {
                trigger.focus?.();
            }
        }
    }, [activeTarget?.url, savedGalleryUrl]);

    const openPopover = React.useCallback((source: 'topbar' | 'offline' = 'topbar') => {
        lastTriggerRef.current = source === 'offline' ? offlineEditTriggerRef : configTriggerRef;
        if (!popoverDraftDirtyRef.current) {
            setPopoverDraft(activeTarget?.url ?? savedGalleryUrl ?? '');
        }
        setPopoverError(null);
        setPopoverOpen(true);
    }, [activeTarget?.url, savedGalleryUrl]);

    const togglePopover = React.useCallback((source: 'topbar' | 'offline' = 'topbar') => {
        if (popoverOpen) {
            closePopover({ restoreFocus: false });
        } else {
            openPopover(source);
        }
    }, [popoverOpen, closePopover, openPopover]);

    // Sync non-dirty draft when saved URL changes externally (e.g. synced from another device)
    React.useEffect(() => {
        if (!popoverDraftDirtyRef.current) {
            setPopoverDraft(activeTarget?.url ?? savedGalleryUrl ?? '');
        }
    }, [activeTarget?.url, savedGalleryUrl]);

    // Close popover cleanly when route loses focus (prevents background Escape/BackHandler leaks)
    React.useEffect(() => {
        if (!isFocused && popoverOpen) {
            closePopover({ restoreFocus: false });
        }
    }, [isFocused, popoverOpen, closePopover]);

    // Auto-focus URL input when popover opens
    React.useEffect(() => {
        if (!popoverOpen || !isFocused) return;
        const handle = setTimeout(() => {
            popoverInputRef.current?.focus?.();
        }, 0);
        return () => clearTimeout(handle);
    }, [popoverOpen, isFocused]);

    // Web external-click dismissal for non-modal popover (parent document outside popover, triggers & iframe scrim)
    useWebPopoverDismiss({
        enabled: isFocused && popoverOpen,
        isInside: (target) => {
            const popoverNode = popoverRef.current as unknown as HTMLElement | null;
            const triggerNode = configTriggerRef.current as unknown as HTMLElement | null;
            const offlineTriggerNode = offlineEditTriggerRef.current as unknown as HTMLElement | null;
            const scrimNode = iframeScrimRef.current as unknown as HTMLElement | null;
            return Boolean(
                popoverNode?.contains?.(target)
                || triggerNode?.contains?.(target)
                || offlineTriggerNode?.contains?.(target)
                || scrimNode?.contains?.(target),
            );
        },
        onDismiss: () => closePopover({ restoreFocus: false }),
    });

    // Dismiss popover if keyboard focus moves into the cross-origin iframe
    React.useEffect(() => {
        if (Platform.OS !== 'web' || !isFocused || !popoverOpen || typeof window === 'undefined') return;
        const handleWindowBlur = () => {
            if (typeof document !== 'undefined' && document.activeElement?.tagName === 'IFRAME') {
                closePopover({ restoreFocus: false });
            }
        };
        window.addEventListener('blur', handleWindowBlur);
        return () => window.removeEventListener('blur', handleWindowBlur);
    }, [isFocused, popoverOpen, closePopover]);

    // Web Escape handling (respects higher modals, IME composition, repeat keys, and restores focus)
    React.useEffect(() => {
        if (Platform.OS !== 'web' || !isFocused || !popoverOpen || typeof window === 'undefined') return;
        const handleKeyDown = (event: KeyboardEvent) => {
            if (
                event.key !== 'Escape'
                || event.defaultPrevented
                || event.isComposing
                || event.keyCode === 229
                || event.repeat
            ) {
                return;
            }
            if (hasHigherModalOpen(popoverRef.current)) return;
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation?.();
            closePopover({ restoreFocus: true });
        };
        window.addEventListener('keydown', handleKeyDown, true);
        return () => window.removeEventListener('keydown', handleKeyDown, true);
    }, [isFocused, popoverOpen, closePopover]);

    // Android hardware back closes open URL popover before leaving screen (only while focused)
    React.useEffect(() => {
        if (Platform.OS === 'web' || !isFocused || !popoverOpen) return;
        const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
            closePopover({ restoreFocus: false });
            return true;
        });
        return () => subscription.remove();
    }, [isFocused, popoverOpen, closePopover]);

    // Probe /health whenever the configured URL or retry token changes
    React.useEffect(() => {
        const nonce = ++probeNonceRef.current;
        if (!activeTarget) {
            setPhase('unset');
            setHealthInfo(null);
            setLoadErrorMessage(null);
            return;
        }

        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        setPhase('probing');
        setLoadErrorMessage(null);

        void probeGalleryHealth(activeTarget.healthBaseUrl, {
            signal: controller?.signal,
            isWeb: Platform.OS === 'web',
        }).then((result) => {
            if (nonce !== probeNonceRef.current) return;
            if (result.ok) {
                setHealthInfo(result);
                setPhase('connected');
            } else {
                setHealthInfo(null);
                setPhase('offline');
            }
        });

        return () => {
            probeNonceRef.current += 1;
            controller?.abort();
        };
    }, [activeTarget?.healthBaseUrl, activeTarget?.url, probeToken]);

    const handleSaveUrl = React.useCallback((rawInput: string, source: 'setup' | 'popover') => {
        const result = validateGalleryUrl(rawInput);
        if (!result.ok) {
            const msg = validationErrorMessage(result.reason);
            if (source === 'setup') setSetupError(msg);
            else setPopoverError(msg);
            return;
        }
        setSetupError(null);
        setPopoverError(null);
        setLoadErrorMessage(null);
        popoverDraftDirtyRef.current = false;
        setPopoverDraft(result.url);
        const sameUrl = activeTarget?.url === result.url;
        setSavedGalleryUrl(result.url);
        if (source === 'popover') {
            closePopover({ restoreFocus: false });
        }
        if (sameUrl) {
            setProbeToken((token) => token + 1);
            setReloadKey((key) => key + 1);
        }
    }, [activeTarget?.url, closePopover, setSavedGalleryUrl]);

    const handleClearUrl = React.useCallback(() => {
        popoverDraftDirtyRef.current = false;
        setSavedGalleryUrl(null);
        setSetupDraft('');
        setPopoverDraft('');
        setSetupError(null);
        setHealthInfo(null);
        setLoadErrorMessage(null);
        closePopover({ restoreFocus: false });
    }, [closePopover, setSavedGalleryUrl]);

    const handleReload = React.useCallback(() => {
        if (!activeTarget) return;
        closePopover({ restoreFocus: false });
        setLoadErrorMessage(null);
        if (phase === 'forced') {
            setReloadKey((key) => key + 1);
            return;
        }
        setProbeToken((token) => token + 1);
        setReloadKey((key) => key + 1);
    }, [activeTarget, closePopover, phase]);

    const handleForceEmbed = React.useCallback(() => {
        if (!activeTarget) return;
        setLoadErrorMessage(null);
        setPhase('forced');
        setReloadKey((key) => key + 1);
    }, [activeTarget]);

    const handleFrameError = React.useCallback(() => {
        setLoadErrorMessage(t('gallery.webViewLoadError'));
        setPhase('offline');
    }, []);

    // Derive status presentation strictly from semantic theme tokens
    const statusPresentation = React.useMemo(() => {
        if (phase === 'connected') {
            return {
                color: theme.colors.status.connected,
                label: typeof healthInfo?.assetCount === 'number'
                    ? t('gallery.statusConnectedCount', { count: healthInfo.assetCount })
                    : t('gallery.statusConnected'),
            };
        }
        if (phase === 'probing') {
            return {
                color: theme.colors.status.connecting,
                label: t('gallery.statusProbing'),
            };
        }
        if (phase === 'forced') {
            return {
                color: theme.colors.accent,
                label: t('gallery.statusForced'),
            };
        }
        if (phase === 'offline') {
            return {
                color: theme.colors.box.warning.text,
                label: t('gallery.statusOffline'),
            };
        }
        return {
            color: theme.colors.status.disconnected,
            label: t('gallery.statusUnset'),
        };
    }, [phase, healthInfo?.assetCount, theme]);

    const statusPillBg = multiplyColorOpacity(statusPresentation.color, theme.dark ? 0.16 : 0.12);
    const statusPillBorder = multiplyColorOpacity(statusPresentation.color, theme.dark ? 0.36 : 0.28);

    const workspaceBackground = photoSkinActive
        ? (reducedTransparency ? theme.colors.desktopSkin.readingSolid : theme.colors.desktopSkin.readingWide)
        : theme.colors.groupped.background;

    const nativeBottomInset = Platform.OS === 'web' ? 0 : safeArea.bottom;
    const nativeHorizontalInsets = Platform.OS === 'web'
        ? undefined
        : { paddingLeft: Math.max(12, safeArea.left), paddingRight: Math.max(12, safeArea.right) };

    const popoverMaxHeight = Math.max(220, windowHeight - 120);

    const popoverOverlay = popoverOpen ? (
        <View
            ref={popoverRef}
            {...(Platform.OS === 'web'
                ? { role: 'dialog', 'aria-modal': false, 'aria-label': t('gallery.urlLabel') } as any
                : { accessibilityViewIsModal: false })}
            style={[
                styles.popover,
                windowWidth < 480 && styles.popoverNarrow,
                {
                    top: topbarHeight + 6,
                    maxHeight: popoverMaxHeight,
                    backgroundColor: theme.colors.surface,
                    borderColor: theme.colors.modal.border,
                    shadowColor: theme.colors.shadow.color,
                    shadowOpacity: Math.max(0.18, theme.colors.shadow.opacity),
                },
            ]}
            testID="gallery-url-popover"
        >
            <ScrollView
                bounces={false}
                contentContainerStyle={styles.popoverScrollContent}
                keyboardShouldPersistTaps="handled"
            >
                <Text style={[styles.fieldLabel, { color: theme.colors.text }]}>
                    {t('gallery.urlLabel')}
                </Text>
                <TextInput
                    ref={popoverInputRef}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                    onBlur={() => setPopoverFocused(false)}
                    onChangeText={(val) => {
                        popoverDraftDirtyRef.current = true;
                        setPopoverDraft(val);
                        if (popoverError) setPopoverError(null);
                    }}
                    onFocus={() => setPopoverFocused(true)}
                    onSubmitEditing={() => handleSaveUrl(popoverDraft, 'popover')}
                    placeholder={t('gallery.urlPlaceholder')}
                    placeholderTextColor={theme.colors.input.placeholder}
                    returnKeyType="go"
                    style={[
                        styles.urlInput,
                        {
                            backgroundColor: theme.colors.input.background,
                            borderColor: popoverError
                                ? theme.colors.textDestructive
                                : popoverFocused
                                    ? theme.colors.textLink
                                    : theme.colors.divider,
                            color: theme.colors.input.text,
                        },
                    ]}
                    testID="gallery-popover-url-input"
                    value={popoverDraft}
                />
                {popoverError ? (
                    <Text
                        style={[styles.errorText, { color: theme.colors.textDestructive }]}
                        testID="gallery-popover-url-error"
                    >
                        {popoverError}
                    </Text>
                ) : (
                    <Text style={[styles.hintText, { color: theme.colors.textSecondary }]}>
                        {t('gallery.urlPrivacyHint')}
                    </Text>
                )}
                <View style={styles.popoverActions}>
                    <View style={styles.popoverActionsLeft}>
                        <GalleryActionButton
                            label={t('gallery.saveAndConnect')}
                            onPress={() => handleSaveUrl(popoverDraft, 'popover')}
                            testID="gallery-popover-save"
                            variant="primary"
                        />
                        <GalleryActionButton
                            label={t('common.cancel')}
                            onPress={() => closePopover({ restoreFocus: true, resetDraft: true })}
                            testID="gallery-popover-cancel"
                            variant="secondary"
                        />
                    </View>
                    {savedGalleryUrl ? (
                        <GalleryActionButton
                            label={t('gallery.clearUrl')}
                            onPress={handleClearUrl}
                            testID="gallery-popover-clear"
                            variant="destructive"
                        />
                    ) : null}
                </View>
            </ScrollView>
        </View>
    ) : null;

    const isEmbeddedPhase = Boolean(activeTarget) && (phase === 'connected' || phase === 'forced');

    return (
        <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={[styles.root, { backgroundColor: workspaceBackground, paddingBottom: nativeBottomInset }]}
            testID="gallery-workspace"
        >
            {/* Compact Host Bar */}
            <View
                onLayout={(event) => {
                    const nextHeight = Math.round(event.nativeEvent.layout.height);
                    if (nextHeight > 0 && nextHeight !== topbarHeight) setTopbarHeight(nextHeight);
                }}
                style={[
                    styles.topbar,
                    nativeHorizontalInsets,
                    {
                        backgroundColor: theme.colors.header.background,
                        borderBottomColor: theme.colors.divider,
                    },
                ]}
                testID="gallery-topbar"
            >
                <View style={styles.topbarLeft}>
                    {isDesktopWeb ? (
                        <Text
                            numberOfLines={1}
                            style={[styles.topbarTitle, { color: theme.colors.header.tint }]}
                        >
                            {t('gallery.title')}
                        </Text>
                    ) : null}
                    <View
                        style={[
                            styles.statusPill,
                            {
                                backgroundColor: statusPillBg,
                                borderColor: statusPillBorder,
                            },
                        ]}
                        testID="gallery-status-pill"
                    >
                        <View
                            style={[styles.statusDot, { backgroundColor: statusPresentation.color }]}
                        />
                        <Text
                            numberOfLines={1}
                            style={[styles.statusText, { color: theme.colors.text }]}
                            testID="gallery-status-text"
                        >
                            {statusPresentation.label}
                        </Text>
                    </View>
                    {showUrlInTopbar && activeTarget ? (
                        <Text
                            numberOfLines={1}
                            style={[styles.topbarUrl, { color: theme.colors.textSecondary }]}
                            testID="gallery-topbar-url"
                        >
                            {activeTarget.url}
                        </Text>
                    ) : null}
                </View>

                <View style={styles.topbarActions}>
                    <GalleryActionButton
                        compactIconOnly={compactActions}
                        disabled={!activeTarget}
                        icon="refresh-outline"
                        label={t('gallery.reload')}
                        onPress={handleReload}
                        testID="gallery-reload-button"
                    />
                    <GalleryActionButton
                        compactIconOnly={compactActions}
                        disabled={!activeTarget}
                        icon="open-outline"
                        label={t('gallery.openExternal')}
                        onPress={() => {
                            if (activeTarget) void openExternalUrl(activeTarget.url).catch(() => {});
                        }}
                        testID="gallery-open-external-button"
                    />
                    <GalleryActionButton
                        buttonRef={configTriggerRef}
                        compactIconOnly={compactActions}
                        expanded={popoverOpen}
                        icon="link-outline"
                        label={t('gallery.configureUrl')}
                        onPress={() => togglePopover('topbar')}
                        selected={popoverOpen}
                        testID="gallery-config-button"
                    />
                </View>
            </View>

            {/* Native-only full-root backdrop (covers both topbar blank space and content) */}
            {Platform.OS !== 'web' && popoverOpen ? (
                <Pressable
                    accessibilityElementsHidden
                    importantForAccessibility="no"
                    onPress={() => closePopover({ restoreFocus: false })}
                    style={styles.nativePopoverBackdrop}
                    testID="gallery-native-popover-backdrop"
                />
            ) : null}

            {popoverOverlay}

            {/* Main Content Stage */}
            <View style={styles.stage}>

                {!activeTarget || phase === 'unset' ? (
                    <ScrollView
                        contentContainerStyle={styles.centeredScroll}
                        keyboardShouldPersistTaps="handled"
                    >
                        <View
                            style={[
                                styles.stateCard,
                                {
                                    backgroundColor: theme.colors.surface,
                                    borderColor: theme.colors.divider,
                                },
                            ]}
                            testID="gallery-setup-card"
                        >
                            <View style={styles.cardTitleRow}>
                                <Ionicons name="images-outline" size={20} color={theme.colors.accent} />
                                <Text style={[styles.cardTitle, { color: theme.colors.text }]}>
                                    {t('gallery.setupTitle')}
                                </Text>
                            </View>
                            <Text style={[styles.cardDesc, { color: theme.colors.textSecondary }]}>
                                {t('gallery.setupDescription')}
                            </Text>
                            <Text style={[styles.fieldLabel, { color: theme.colors.text }]}>
                                {t('gallery.urlLabel')}
                            </Text>
                            <TextInput
                                autoCapitalize="none"
                                autoCorrect={false}
                                keyboardType="url"
                                onBlur={() => setSetupFocused(false)}
                                onChangeText={(val) => {
                                    setSetupDraft(val);
                                    if (setupError) setSetupError(null);
                                }}
                                onFocus={() => setSetupFocused(true)}
                                onSubmitEditing={() => handleSaveUrl(setupDraft, 'setup')}
                                placeholder={t('gallery.urlPlaceholder')}
                                placeholderTextColor={theme.colors.input.placeholder}
                                returnKeyType="go"
                                style={[
                                    styles.urlInput,
                                    {
                                        backgroundColor: theme.colors.input.background,
                                        borderColor: setupError
                                            ? theme.colors.textDestructive
                                            : setupFocused
                                                ? theme.colors.textLink
                                                : theme.colors.divider,
                                        color: theme.colors.input.text,
                                    },
                                ]}
                                testID="gallery-setup-url-input"
                                value={setupDraft}
                            />
                            {setupError ? (
                                <Text
                                    style={[styles.errorText, { color: theme.colors.textDestructive }]}
                                    testID="gallery-setup-url-error"
                                >
                                    {setupError}
                                </Text>
                            ) : (
                                <Text style={[styles.hintText, { color: theme.colors.textSecondary }]}>
                                    {t('gallery.urlPrivacyHint')}
                                </Text>
                            )}
                            <View style={styles.cardActionsRow}>
                                <GalleryActionButton
                                    label={t('gallery.saveAndOpen')}
                                    onPress={() => handleSaveUrl(setupDraft, 'setup')}
                                    testID="gallery-setup-save"
                                    variant="primary"
                                />
                            </View>
                        </View>
                    </ScrollView>
                ) : phase === 'probing' ? (
                    <View style={styles.centeredBox} testID="gallery-probing-state">
                        <ActivityIndicator size="small" color={theme.colors.accent} />
                        <Text style={[styles.probingText, { color: theme.colors.textSecondary }]}>
                            {t('gallery.statusProbing')}
                        </Text>
                        <Text
                            numberOfLines={1}
                            style={[styles.probingUrl, { color: theme.colors.textSecondary }]}
                        >
                            {activeTarget.displayHost}
                        </Text>
                    </View>
                ) : phase === 'offline' ? (
                    <ScrollView
                        contentContainerStyle={styles.centeredScroll}
                        keyboardShouldPersistTaps="handled"
                    >
                        <View
                            style={[
                                styles.stateCard,
                                {
                                    backgroundColor: theme.colors.surface,
                                    borderColor: theme.colors.divider,
                                },
                            ]}
                            testID="gallery-offline-card"
                        >
                            <View style={styles.cardTitleRow}>
                                <Ionicons
                                    name="cloud-offline-outline"
                                    size={20}
                                    color={theme.colors.box.warning.text}
                                />
                                <Text style={[styles.cardTitle, { color: theme.colors.text }]}>
                                    {t('gallery.offlineTitle')}
                                </Text>
                            </View>
                            <Text style={[styles.cardDesc, { color: theme.colors.textSecondary }]}>
                                {loadErrorMessage ?? t('gallery.offlineDescription')}
                            </Text>
                            <Text
                                selectable
                                style={[
                                    styles.offlineUrlBox,
                                    {
                                        backgroundColor: theme.colors.input.background,
                                        borderColor: theme.colors.divider,
                                        color: theme.colors.text,
                                    },
                                ]}
                            >
                                {activeTarget.url}
                            </Text>
                            <View style={styles.cardActionsRow}>
                                <GalleryActionButton
                                    icon="refresh-outline"
                                    label={t('gallery.retry')}
                                    onPress={handleReload}
                                    testID="gallery-offline-retry"
                                    variant="primary"
                                />
                                <GalleryActionButton
                                    icon="open-outline"
                                    label={t('gallery.openInNewWindow')}
                                    onPress={() => void openExternalUrl(activeTarget.url).catch(() => {})}
                                    testID="gallery-offline-open-external"
                                    variant="secondary"
                                />
                                <GalleryActionButton
                                    label={t('gallery.forceEmbed')}
                                    onPress={handleForceEmbed}
                                    testID="gallery-offline-force-embed"
                                    variant="secondary"
                                />
                                <GalleryActionButton
                                    buttonRef={offlineEditTriggerRef}
                                    expanded={popoverOpen}
                                    icon="link-outline"
                                    label={t('gallery.editUrl')}
                                    onPress={() => togglePopover('offline')}
                                    testID="gallery-offline-edit-url"
                                    variant="secondary"
                                />
                            </View>
                        </View>
                    </ScrollView>
                ) : isEmbeddedPhase ? (
                    <GalleryFrame
                        dismissOverlayVisible={popoverOpen}
                        dismissScrimRef={iframeScrimRef}
                        onDismissOverlay={() => closePopover({ restoreFocus: false })}
                        onError={handleFrameError}
                        origin={activeTarget.origin}
                        reloadKey={reloadKey}
                        title={healthInfo?.title ?? t('gallery.title')}
                        url={activeTarget.url}
                    />
                ) : null}
            </View>
        </KeyboardAvoidingView>
    );
});

const styles = StyleSheet.create((theme) => ({
    root: {
        flex: 1,
        minHeight: 0,
        position: 'relative',
    },
    topbar: {
        minHeight: 44,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: theme.margins.md,
        paddingVertical: 6,
        borderBottomWidth: StyleSheet.hairlineWidth,
        gap: theme.margins.sm,
        zIndex: 30,
    },
    topbarLeft: {
        flex: 1,
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.margins.sm,
    },
    topbarTitle: {
        fontSize: 14,
        flexShrink: 0,
        ...Typography.default('semiBold'),
    },
    statusPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 9,
        paddingVertical: 3,
        borderRadius: 999,
        borderWidth: StyleSheet.hairlineWidth,
        flexShrink: 1,
        minWidth: 0,
    },
    statusDot: {
        width: 7,
        height: 7,
        borderRadius: 999,
        flexShrink: 0,
    },
    statusText: {
        fontSize: 12,
        flexShrink: 1,
        ...Typography.default('semiBold'),
    },
    topbarUrl: {
        flex: 1,
        minWidth: 0,
        fontSize: 11.5,
        ...Typography.mono(),
    },
    topbarActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        flexShrink: 0,
    },
    topbarButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 5,
        minHeight: 30,
        paddingHorizontal: 10,
        borderRadius: theme.borderRadius.md,
        borderWidth: StyleSheet.hairlineWidth,
    },
    topbarIconOnlyButton: {
        minWidth: 34,
        minHeight: 34,
        paddingHorizontal: 0,
    },
    topbarButtonText: {
        fontSize: 12,
        ...Typography.default('semiBold'),
    },
    stage: {
        flex: 1,
        minHeight: 0,
        position: 'relative',
        zIndex: 1,
    },
    nativePopoverBackdrop: {
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 35,
    },
    popover: {
        position: 'absolute',
        top: 50,
        right: theme.margins.md,
        width: 360,
        maxWidth: '92%',
        padding: theme.margins.lg,
        borderRadius: theme.borderRadius.xl,
        borderWidth: 1,
        shadowOffset: { width: 0, height: 10 },
        shadowRadius: 24,
        elevation: 8,
        zIndex: 40,
    },
    popoverScrollContent: {
        gap: theme.margins.sm,
    },
    popoverNarrow: {
        left: theme.margins.md,
        right: theme.margins.md,
        width: undefined,
        maxWidth: undefined,
    },
    popoverActions: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: theme.margins.sm,
        marginTop: 4,
    },
    popoverActionsLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.margins.sm,
        flexWrap: 'wrap',
    },
    centeredScroll: {
        flexGrow: 1,
        justifyContent: 'center',
        alignItems: 'center',
        padding: theme.margins.xl,
    },
    centeredBox: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: theme.margins.sm,
        padding: theme.margins.xl,
    },
    probingText: {
        fontSize: 13,
        ...Typography.default('semiBold'),
    },
    probingUrl: {
        fontSize: 12,
        ...Typography.mono(),
    },
    stateCard: {
        width: '100%',
        maxWidth: 480,
        padding: theme.margins.xl,
        borderRadius: theme.borderRadius.xl,
        borderWidth: 1,
        gap: theme.margins.md,
    },
    cardTitleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.margins.sm,
    },
    cardTitle: {
        fontSize: 16,
        ...Typography.default('semiBold'),
    },
    cardDesc: {
        fontSize: 13,
        lineHeight: 19,
        ...Typography.default(),
    },
    fieldLabel: {
        fontSize: 12.5,
        ...Typography.default('semiBold'),
    },
    urlInput: {
        minHeight: 38,
        paddingHorizontal: theme.margins.md,
        paddingVertical: 8,
        borderRadius: theme.borderRadius.lg,
        borderWidth: 1,
        fontSize: 12.5,
        ...Typography.mono(),
    },
    offlineUrlBox: {
        paddingHorizontal: theme.margins.md,
        paddingVertical: 8,
        borderRadius: theme.borderRadius.md,
        borderWidth: StyleSheet.hairlineWidth,
        fontSize: 12,
        ...Typography.mono(),
    },
    hintText: {
        fontSize: 11.5,
        lineHeight: 17,
        ...Typography.default(),
    },
    errorText: {
        fontSize: 12,
        lineHeight: 17,
        ...Typography.default('semiBold'),
    },
    cardActionsRow: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: theme.margins.sm,
        marginTop: 2,
    },
    cardButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        minHeight: 36,
        paddingHorizontal: 14,
        borderRadius: theme.borderRadius.md,
        borderWidth: StyleSheet.hairlineWidth,
    },
    cardButtonText: {
        fontSize: 13,
        ...Typography.default('semiBold'),
    },
}));
