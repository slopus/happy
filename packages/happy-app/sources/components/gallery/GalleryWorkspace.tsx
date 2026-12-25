import * as React from 'react';
import {
    ActivityIndicator,
    AppState,
    type AppStateStatus,
    BackHandler,
    KeyboardAvoidingView,
    Linking,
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
import {
    probeGalleryHealth,
    validateGalleryUrl,
    type GalleryHealthProbeResult,
    type GalleryUrlValidationResult,
} from './galleryUrl';

type ConnectionPhase = 'unset' | 'probing' | 'connected' | 'offline' | 'forced';
type ValidGalleryTarget = Extract<GalleryUrlValidationResult, { ok: true }>;
type GalleryHealthSuccess = Extract<GalleryHealthProbeResult, { ok: true }>;
type OfflineReason = 'unreachable' | 'http-error' | 'webview-error';

interface SaveProbeFailure {
    url: string;
    isTailscaleHost: boolean;
    reason: 'unreachable' | 'http-error';
}

const AUTO_RESUME_COOLDOWN_MS = 2_000;
const TAILSCALE_ANDROID_URL = 'tailscale://navigate';
const TAILSCALE_FALLBACK_URL = 'tailscale://';

function validationErrorMessage(reason: 'empty' | 'invalid' | 'insecure'): string {
    if (reason === 'empty') return t('gallery.errorEmpty');
    if (reason === 'insecure') return t('gallery.errorInsecure');
    return t('gallery.errorInvalid');
}

function probeFailureCopy(failure: SaveProbeFailure): { title: string; detail: string } {
    if (failure.reason === 'http-error') {
        return {
            title: t('gallery.probeFailHttpTitle'),
            detail: t('gallery.probeFailHttpDetail'),
        };
    }
    if (failure.isTailscaleHost) {
        return {
            title: t('gallery.probeFailTailscaleTitle'),
            detail: t('gallery.probeFailTailscaleDetail'),
        };
    }
    return {
        title: t('gallery.probeFailGenericTitle'),
        detail: t('gallery.probeFailGenericDetail'),
    };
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
    loading?: boolean;
    selected?: boolean;
    variant?: 'topbar' | 'primary' | 'secondary' | 'destructive' | 'ghost';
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
    loading = false,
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
    const isDisabled = disabled || loading;

    React.useEffect(() => {
        if (isDisabled) setHovered(false);
    }, [isDisabled]);

    const resolveColors = (pressed: boolean) => {
        const interactive = !isDisabled && (pressed || hovered);
        if (variant === 'primary') {
            const useDisabledSurface = disabled && !loading;
            return {
                backgroundColor: useDisabledSurface
                    ? theme.colors.button.primary.disabled
                    : interactive
                        ? theme.colors.fab.backgroundPressed
                        : theme.colors.button.primary.background,
                borderColor: useDisabledSurface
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
        if (variant === 'ghost') {
            return {
                backgroundColor: interactive ? theme.colors.surfacePressed : 'transparent',
                borderColor: 'transparent',
                textColor: interactive ? theme.colors.text : theme.colors.textSecondary,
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
                disabled: isDisabled,
                busy: loading || undefined,
                ...(expanded !== undefined ? { expanded } : {}),
                ...(selected ? { selected } : {}),
            }}
            {...(Platform.OS === 'web' && expanded !== undefined
                ? { 'aria-expanded': expanded, 'aria-haspopup': 'dialog' } as any
                : {})}
            disabled={isDisabled}
            onBlur={() => setFocused(false)}
            onFocus={(event: any) => {
                if (Platform.OS === 'web' && typeof event?.target?.matches === 'function') {
                    setFocused(event.target.matches(':focus-visible'));
                } else {
                    setFocused(true);
                }
            }}
            onHoverIn={Platform.OS === 'web' ? () => { if (!isDisabled) setHovered(true); } : undefined}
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
                        opacity: disabled ? 0.48 : loading ? 0.85 : 1,
                    },
                    webFocusOutline as any,
                ];
            }}
        >
            {({ pressed }) => {
                const colors = resolveColors(pressed);
                return (
                    <>
                        {loading ? (
                            <ActivityIndicator size="small" color={colors.textColor} />
                        ) : icon ? (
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

interface SubtleLinkProps {
    label: string;
    onPress: () => void;
    testID?: string;
    buttonRef?: React.RefObject<any>;
    expanded?: boolean;
}

const GallerySubtleLink = React.memo(function GallerySubtleLink({
    label,
    onPress,
    testID,
    buttonRef,
    expanded,
}: SubtleLinkProps) {
    const { theme } = useUnistyles();
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);

    const webFocusOutline = Platform.OS === 'web' && focused ? {
        outlineWidth: 2,
        outlineStyle: 'solid' as const,
        outlineOffset: 2,
        outlineColor: theme.colors.textLink,
    } : null;

    return (
        <Pressable
            ref={buttonRef}
            accessibilityLabel={label}
            accessibilityRole="button"
            accessibilityState={expanded !== undefined ? { expanded } : undefined}
            {...(Platform.OS === 'web' && expanded !== undefined
                ? { 'aria-expanded': expanded, 'aria-haspopup': 'dialog' } as any
                : {})}
            onBlur={() => setFocused(false)}
            onFocus={(event: any) => {
                if (Platform.OS === 'web' && typeof event?.target?.matches === 'function') {
                    setFocused(event.target.matches(':focus-visible'));
                } else {
                    setFocused(true);
                }
            }}
            onHoverIn={Platform.OS === 'web' ? () => setHovered(true) : undefined}
            onHoverOut={Platform.OS === 'web' ? () => setHovered(false) : undefined}
            onPress={onPress}
            testID={testID}
            style={({ pressed }) => [
                styles.subtleLinkButton,
                {
                    backgroundColor: (pressed || hovered) ? theme.colors.surfacePressed : 'transparent',
                    borderColor: focused && Platform.OS !== 'web' ? theme.colors.textLink : 'transparent',
                },
                webFocusOutline as any,
            ]}
        >
            {({ pressed }) => (
                <Text
                    style={[
                        styles.subtleLinkText,
                        { color: (pressed || hovered) ? theme.colors.text : theme.colors.textSecondary },
                    ]}
                >
                    {label}
                </Text>
            )}
        </Pressable>
    );
});

interface WarningBoxProps {
    title?: string;
    detail: string;
    testID?: string;
}

const GalleryWarningBox = React.memo(function GalleryWarningBox({
    title,
    detail,
    testID,
}: WarningBoxProps) {
    const { theme } = useUnistyles();
    return (
        <View
            style={[
                styles.warningBox,
                {
                    backgroundColor: theme.colors.box.warning.background,
                    borderColor: multiplyColorOpacity(theme.colors.box.warning.border, theme.dark ? 0.45 : 0.4),
                },
            ]}
            testID={testID}
        >
            {title ? (
                <View style={styles.warningTitleRow}>
                    <Ionicons
                        name="alert-circle-outline"
                        size={15}
                        color={theme.colors.markdown.alerts.warning.title}
                    />
                    <Text style={[styles.warningTitle, { color: theme.colors.markdown.alerts.warning.title }]}>
                        {title}
                    </Text>
                </View>
            ) : null}
            <Text style={[styles.warningDetail, { color: theme.colors.text }]}>
                {detail}
            </Text>
        </View>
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
    const [healthInfo, setHealthInfo] = React.useState<GalleryHealthSuccess | null>(null);
    const [offlineReason, setOfflineReason] = React.useState<OfflineReason | null>(null);
    const [loadErrorMessage, setLoadErrorMessage] = React.useState<string | null>(null);
    const [tailscaleLaunchNotice, setTailscaleLaunchNotice] = React.useState<string | null>(null);
    const [autoResuming, setAutoResuming] = React.useState(false);
    const [probeToken, setProbeToken] = React.useState(0);
    const [reloadKey, setReloadKey] = React.useState(0);

    // Setup form state (shown when unset)
    const [setupDraft, setSetupDraft] = React.useState('');
    const [setupError, setSetupError] = React.useState<string | null>(null);
    const [setupFocused, setSetupFocused] = React.useState(false);
    const [setupTesting, setSetupTesting] = React.useState(false);
    const [setupProbeFailure, setSetupProbeFailure] = React.useState<SaveProbeFailure | null>(null);

    // URL edit popover state (preserves unsaved draft across incidental outside-click dismiss)
    const [popoverOpen, setPopoverOpen] = React.useState(false);
    const [popoverDraft, setPopoverDraft] = React.useState('');
    const [popoverError, setPopoverError] = React.useState<string | null>(null);
    const [popoverFocused, setPopoverFocused] = React.useState(false);
    const [popoverTesting, setPopoverTesting] = React.useState(false);
    const [popoverProbeFailure, setPopoverProbeFailure] = React.useState<SaveProbeFailure | null>(null);
    const [topbarHeight, setTopbarHeight] = React.useState(44);
    const popoverDraftDirtyRef = React.useRef(false);

    const configTriggerRef = React.useRef<any>(null);
    const offlineEditTriggerRef = React.useRef<any>(null);
    const lastTriggerRef = React.useRef<React.RefObject<any>>(configTriggerRef);
    const popoverRef = React.useRef<View>(null);
    const iframeScrimRef = React.useRef<any>(null);
    const popoverInputRef = React.useRef<TextInput>(null);

    const probeNonceRef = React.useRef(0);
    const probeControllerRef = React.useRef<AbortController | null>(null);
    const activeTargetUrlRef = React.useRef<string | null>(activeTarget?.url ?? null);
    activeTargetUrlRef.current = activeTarget?.url ?? null;

    const setupProbeNonceRef = React.useRef(0);
    const setupProbeControllerRef = React.useRef<AbortController | null>(null);
    const setupTestingRef = React.useRef(false);
    const popoverProbeNonceRef = React.useRef(0);
    const popoverProbeControllerRef = React.useRef<AbortController | null>(null);
    const popoverTestingRef = React.useRef(false);
    const verifiedSaveRef = React.useRef<{ url: string; healthInfo: GalleryHealthSuccess } | null>(null);
    const savedBlindRef = React.useRef<{ url: string; reason: 'unreachable' | 'http-error' } | null>(null);
    const lastAutoProbeAtRef = React.useRef(0);

    const cancelMainProbe = React.useCallback(() => {
        probeNonceRef.current += 1;
        probeControllerRef.current?.abort();
        probeControllerRef.current = null;
    }, []);

    const cancelFormProbe = React.useCallback((source: 'setup' | 'popover', clearFailure: boolean) => {
        if (source === 'setup') {
            setupProbeNonceRef.current += 1;
            setupProbeControllerRef.current?.abort();
            setupProbeControllerRef.current = null;
            setupTestingRef.current = false;
            setSetupTesting(false);
            if (clearFailure) setSetupProbeFailure(null);
            return;
        }
        popoverProbeNonceRef.current += 1;
        popoverProbeControllerRef.current?.abort();
        popoverProbeControllerRef.current = null;
        popoverTestingRef.current = false;
        setPopoverTesting(false);
        if (clearFailure) setPopoverProbeFailure(null);
    }, []);

    // Cancel any in-flight form verification probes on unmount
    React.useEffect(() => {
        return () => {
            setupProbeNonceRef.current += 1;
            setupProbeControllerRef.current?.abort();
            setupProbeControllerRef.current = null;
            setupTestingRef.current = false;
            popoverProbeNonceRef.current += 1;
            popoverProbeControllerRef.current?.abort();
            popoverProbeControllerRef.current = null;
            popoverTestingRef.current = false;
        };
    }, []);

    // Abort any stale setup form probe once a saved URL becomes active (via popover or cross-device sync)
    React.useEffect(() => {
        if (activeTarget) {
            cancelFormProbe('setup', true);
        }
    }, [activeTarget, cancelFormProbe]);

    const closePopover = React.useCallback((options: { restoreFocus?: boolean; resetDraft?: boolean } = {}) => {
        cancelFormProbe('popover', Boolean(options.resetDraft));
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
    }, [activeTarget?.url, cancelFormProbe, savedGalleryUrl]);

    const openPopover = React.useCallback((source: 'topbar' | 'offline' = 'topbar') => {
        lastTriggerRef.current = source === 'offline' ? offlineEditTriggerRef : configTriggerRef;
        if (!popoverDraftDirtyRef.current) {
            setPopoverDraft(activeTarget?.url ?? savedGalleryUrl ?? '');
            setPopoverProbeFailure(null);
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

    // Close popover and cancel in-flight form probes cleanly when route loses focus
    React.useEffect(() => {
        if (isFocused) return;
        cancelFormProbe('setup', false);
        cancelFormProbe('popover', false);
        if (popoverOpen) {
            closePopover({ restoreFocus: false });
        }
    }, [isFocused, popoverOpen, cancelFormProbe, closePopover]);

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

    // Web Escape dismissal (respects IME composition and higher modals) + iframe focus-blur dismissal
    React.useEffect(() => {
        if (Platform.OS !== 'web' || !isFocused || !popoverOpen || typeof window === 'undefined') {
            return;
        }
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat) {
                return;
            }
            if (hasHigherModalOpen(popoverRef.current)) return;
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation?.();
            closePopover({ restoreFocus: true });
        };
        const onWindowBlur = () => {
            if (typeof document !== 'undefined' && document.activeElement?.tagName === 'IFRAME') {
                closePopover({ restoreFocus: false });
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        window.addEventListener('blur', onWindowBlur);
        return () => {
            window.removeEventListener('keydown', onKeyDown, true);
            window.removeEventListener('blur', onWindowBlur);
        };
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
            verifiedSaveRef.current = null;
            savedBlindRef.current = null;
            setPhase('unset');
            setHealthInfo(null);
            setOfflineReason(null);
            setLoadErrorMessage(null);
            setTailscaleLaunchNotice(null);
            setAutoResuming(false);
            return;
        }

        if (verifiedSaveRef.current && verifiedSaveRef.current.url === activeTarget.url) {
            const verifiedHealth = verifiedSaveRef.current.healthInfo;
            verifiedSaveRef.current = null;
            savedBlindRef.current = null;
            setHealthInfo(verifiedHealth);
            setOfflineReason(null);
            setLoadErrorMessage(null);
            setTailscaleLaunchNotice(null);
            setAutoResuming(false);
            setPhase('connected');
            return;
        }

        if (savedBlindRef.current && savedBlindRef.current.url === activeTarget.url) {
            const blindReason = savedBlindRef.current.reason;
            savedBlindRef.current = null;
            setHealthInfo(null);
            setOfflineReason(blindReason);
            setLoadErrorMessage(null);
            setTailscaleLaunchNotice(null);
            setAutoResuming(false);
            setPhase('offline');
            return;
        }

        verifiedSaveRef.current = null;
        savedBlindRef.current = null;
        probeControllerRef.current?.abort();
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        probeControllerRef.current = controller;
        setPhase('probing');
        setLoadErrorMessage(null);
        setTailscaleLaunchNotice(null);

        void probeGalleryHealth(activeTarget.healthBaseUrl, {
            signal: controller?.signal,
            isWeb: Platform.OS === 'web',
        }).then((result) => {
            if (nonce !== probeNonceRef.current) return;
            probeControllerRef.current = null;
            setAutoResuming(false);
            if (result.ok) {
                setHealthInfo(result);
                setOfflineReason(null);
                setTailscaleLaunchNotice(null);
                setPhase('connected');
            } else {
                setHealthInfo(null);
                setOfflineReason(result.reason);
                setPhase('offline');
            }
        });

        return () => {
            probeNonceRef.current += 1;
            controller?.abort();
            if (probeControllerRef.current === controller) {
                probeControllerRef.current = null;
            }
        };
    }, [activeTarget?.healthBaseUrl, activeTarget?.url, probeToken]);

    // Foreground-resume auto-reconnect (zero background polling; only while offline, focused, and popover closed)
    const canAutoResume = isFocused && phase === 'offline' && Boolean(activeTarget) && !popoverOpen;

    const triggerForegroundAutoProbe = React.useCallback(() => {
        const now = Date.now();
        if (now - lastAutoProbeAtRef.current < AUTO_RESUME_COOLDOWN_MS) {
            return;
        }
        lastAutoProbeAtRef.current = now;
        setTailscaleLaunchNotice(null);
        setAutoResuming(true);
        setProbeToken((token) => token + 1);
    }, []);

    React.useEffect(() => {
        if (!canAutoResume) return;

        if (Platform.OS !== 'web') {
            let previousState: AppStateStatus = AppState.currentState ?? 'active';
            const subscription = AppState.addEventListener('change', (nextState) => {
                const returnedFromBackground = previousState === 'background' || previousState === 'inactive';
                previousState = nextState;
                if (returnedFromBackground && nextState === 'active') {
                    triggerForegroundAutoProbe();
                }
            });
            return () => {
                subscription?.remove?.();
            };
        }

        if (typeof window === 'undefined' || typeof document === 'undefined') {
            return;
        }

        let wasHidden = document.visibilityState === 'hidden';
        let wasBlurred = typeof document.hasFocus === 'function' ? !document.hasFocus() : false;

        const onVisibilityChange = () => {
            if (document.visibilityState === 'hidden') {
                wasHidden = true;
                return;
            }
            if (document.visibilityState === 'visible' && wasHidden) {
                wasHidden = false;
                wasBlurred = false;
                triggerForegroundAutoProbe();
            }
        };

        const onWindowBlur = () => {
            wasBlurred = true;
        };

        const onWindowFocus = () => {
            if (wasBlurred && document.visibilityState !== 'hidden') {
                wasBlurred = false;
                wasHidden = false;
                triggerForegroundAutoProbe();
            }
        };

        const onWindowOnline = () => {
            if (document.visibilityState !== 'hidden') {
                triggerForegroundAutoProbe();
            }
        };

        document.addEventListener('visibilitychange', onVisibilityChange);
        window.addEventListener('blur', onWindowBlur);
        window.addEventListener('focus', onWindowFocus);
        window.addEventListener('online', onWindowOnline);
        return () => {
            document.removeEventListener('visibilitychange', onVisibilityChange);
            window.removeEventListener('blur', onWindowBlur);
            window.removeEventListener('focus', onWindowFocus);
            window.removeEventListener('online', onWindowOnline);
        };
    }, [canAutoResume, triggerForegroundAutoProbe]);

    const commitValidatedUrl = React.useCallback((
        target: ValidGalleryTarget,
        options: {
            source: 'setup' | 'popover';
            verifiedHealth?: GalleryHealthSuccess;
            blindReason?: 'unreachable' | 'http-error';
        },
    ) => {
        cancelFormProbe('setup', true);
        cancelFormProbe('popover', true);
        setSetupError(null);
        setPopoverError(null);
        setLoadErrorMessage(null);
        setTailscaleLaunchNotice(null);
        setAutoResuming(false);
        popoverDraftDirtyRef.current = false;
        setPopoverDraft(target.url);

        const sameUrl = activeTargetUrlRef.current === target.url;
        if (options.verifiedHealth) {
            verifiedSaveRef.current = sameUrl ? null : { url: target.url, healthInfo: options.verifiedHealth };
            savedBlindRef.current = null;
        } else if (options.blindReason) {
            verifiedSaveRef.current = null;
            savedBlindRef.current = sameUrl ? null : { url: target.url, reason: options.blindReason };
        } else {
            verifiedSaveRef.current = null;
            savedBlindRef.current = null;
        }

        setSavedGalleryUrl(target.url);
        if (options.source === 'popover') {
            closePopover({ restoreFocus: false });
        }

        if (sameUrl) {
            if (options.verifiedHealth) {
                cancelMainProbe();
                setHealthInfo(options.verifiedHealth);
                setOfflineReason(null);
                setPhase('connected');
                setReloadKey((key) => key + 1);
            } else if (options.blindReason) {
                cancelMainProbe();
                setHealthInfo(null);
                setOfflineReason(options.blindReason);
                setPhase('offline');
            } else {
                setProbeToken((token) => token + 1);
                setReloadKey((key) => key + 1);
            }
        }
    }, [cancelFormProbe, cancelMainProbe, closePopover, setSavedGalleryUrl]);

    const handleTestAndSaveUrl = React.useCallback(async (rawInput: string, source: 'setup' | 'popover') => {
        const testingRef = source === 'setup' ? setupTestingRef : popoverTestingRef;
        if (testingRef.current) return;

        const result = validateGalleryUrl(rawInput);
        if (!result.ok) {
            cancelFormProbe(source, true);
            const msg = validationErrorMessage(result.reason);
            if (source === 'setup') setSetupError(msg);
            else setPopoverError(msg);
            return;
        }

        testingRef.current = true;
        if (source === 'setup') {
            setSetupError(null);
            setSetupProbeFailure(null);
            setSetupTesting(true);
        } else {
            setPopoverError(null);
            setPopoverProbeFailure(null);
            setPopoverTesting(true);
        }

        const nonceRef = source === 'setup' ? setupProbeNonceRef : popoverProbeNonceRef;
        const controllerRef = source === 'setup' ? setupProbeControllerRef : popoverProbeControllerRef;
        const nonce = ++nonceRef.current;
        controllerRef.current?.abort();
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        controllerRef.current = controller;

        let probeResult: GalleryHealthProbeResult = { ok: false, reason: 'unreachable' };
        try {
            probeResult = await probeGalleryHealth(result.healthBaseUrl, {
                signal: controller?.signal,
                isWeb: Platform.OS === 'web',
            });
        } catch {
            probeResult = { ok: false, reason: 'unreachable' };
        } finally {
            if (nonce === nonceRef.current) {
                controllerRef.current = null;
                testingRef.current = false;
                if (source === 'setup') setSetupTesting(false);
                else setPopoverTesting(false);
            }
        }

        if (nonce !== nonceRef.current) return;

        if (probeResult.ok) {
            commitValidatedUrl(result, { source, verifiedHealth: probeResult });
            return;
        }

        const failure: SaveProbeFailure = {
            url: result.url,
            isTailscaleHost: result.isTailscaleHost,
            reason: probeResult.reason,
        };
        if (source === 'setup') setSetupProbeFailure(failure);
        else setPopoverProbeFailure(failure);
    }, [cancelFormProbe, commitValidatedUrl]);

    const handleSaveWithoutVerify = React.useCallback((rawInput: string, source: 'setup' | 'popover') => {
        const result = validateGalleryUrl(rawInput);
        if (!result.ok) {
            const msg = validationErrorMessage(result.reason);
            if (source === 'setup') setSetupError(msg);
            else setPopoverError(msg);
            return;
        }
        const failure = source === 'setup' ? setupProbeFailure : popoverProbeFailure;
        commitValidatedUrl(result, {
            source,
            blindReason: failure?.reason ?? 'unreachable',
        });
    }, [commitValidatedUrl, popoverProbeFailure, setupProbeFailure]);

    const handleClearUrl = React.useCallback(() => {
        cancelFormProbe('setup', true);
        cancelFormProbe('popover', true);
        verifiedSaveRef.current = null;
        savedBlindRef.current = null;
        popoverDraftDirtyRef.current = false;
        setSavedGalleryUrl(null);
        setSetupDraft('');
        setPopoverDraft('');
        setSetupError(null);
        setHealthInfo(null);
        setOfflineReason(null);
        setLoadErrorMessage(null);
        setTailscaleLaunchNotice(null);
        setAutoResuming(false);
        closePopover({ restoreFocus: false });
    }, [cancelFormProbe, closePopover, setSavedGalleryUrl]);

    const handleReload = React.useCallback(() => {
        if (!activeTarget) return;
        closePopover({ restoreFocus: false });
        setLoadErrorMessage(null);
        setTailscaleLaunchNotice(null);
        setAutoResuming(false);
        lastAutoProbeAtRef.current = Date.now();
        if (phase === 'forced') {
            setReloadKey((key) => key + 1);
            return;
        }
        setProbeToken((token) => token + 1);
        setReloadKey((key) => key + 1);
    }, [activeTarget, closePopover, phase]);

    const handleForceEmbed = React.useCallback(() => {
        if (!activeTarget) return;
        cancelMainProbe();
        setLoadErrorMessage(null);
        setTailscaleLaunchNotice(null);
        setAutoResuming(false);
        setPhase('forced');
        setReloadKey((key) => key + 1);
    }, [activeTarget, cancelMainProbe]);

    const handleFrameError = React.useCallback(() => {
        setLoadErrorMessage(t('gallery.webViewLoadError'));
        setOfflineReason('webview-error');
        setAutoResuming(false);
        setPhase('offline');
    }, []);

    const handleOpenTailscaleApp = React.useCallback(async () => {
        setTailscaleLaunchNotice(null);
        const candidates = Platform.OS === 'android'
            ? [TAILSCALE_ANDROID_URL, TAILSCALE_FALLBACK_URL]
            : [TAILSCALE_FALLBACK_URL];
        for (const candidateUrl of candidates) {
            try {
                await Linking.openURL(candidateUrl);
                return;
            } catch {
                // Try fallback scheme before showing unavailable guidance
            }
        }
        setTailscaleLaunchNotice(t('gallery.openTailscaleUnavailable'));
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
                label: autoResuming ? t('gallery.statusAutoReconnecting') : t('gallery.statusProbing'),
            };
        }
        if (phase === 'unset' && setupTesting) {
            return {
                color: theme.colors.status.connecting,
                label: t('gallery.statusTesting'),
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
    }, [autoResuming, phase, healthInfo?.assetCount, setupTesting, theme]);

    const statusPillBg = multiplyColorOpacity(statusPresentation.color, theme.dark ? 0.16 : 0.12);
    const statusPillBorder = multiplyColorOpacity(statusPresentation.color, theme.dark ? 0.36 : 0.28);

    const workspaceBackground = photoSkinActive
        ? (reducedTransparency ? theme.colors.desktopSkin.readingSolid : theme.colors.desktopSkin.readingWide)
        : theme.colors.groupped.background;

    const nativeBottomInset = Platform.OS === 'web' ? 0 : safeArea.bottom;
    const nativeHorizontalInsets = Platform.OS === 'web'
        ? undefined
        : { paddingLeft: Math.max(12, safeArea.left), paddingRight: Math.max(12, safeArea.right) };

    const popoverMaxHeight = Math.max(240, windowHeight - 120);
    const setupFailureText = setupProbeFailure ? probeFailureCopy(setupProbeFailure) : null;
    const popoverFailureText = popoverProbeFailure ? probeFailureCopy(popoverProbeFailure) : null;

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
                        if (popoverTesting || popoverProbeFailure) {
                            cancelFormProbe('popover', true);
                        }
                    }}
                    onFocus={() => setPopoverFocused(true)}
                    onSubmitEditing={() => void handleTestAndSaveUrl(popoverDraft, 'popover')}
                    placeholder={t('gallery.urlPlaceholder')}
                    placeholderTextColor={theme.colors.input.placeholder}
                    returnKeyType="go"
                    style={[
                        styles.urlInput,
                        {
                            backgroundColor: theme.colors.input.background,
                            borderColor: popoverError
                                ? theme.colors.textDestructive
                                : popoverProbeFailure
                                    ? theme.colors.box.warning.border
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
                ) : popoverFailureText ? (
                    <GalleryWarningBox
                        detail={popoverFailureText.detail}
                        testID="gallery-popover-probe-warning"
                        title={popoverFailureText.title}
                    />
                ) : (
                    <Text style={[styles.hintText, { color: theme.colors.textSecondary }]}>
                        {t('gallery.urlPrivacyHint')}
                    </Text>
                )}
                <View style={styles.popoverActions}>
                    <View style={styles.popoverActionsLeft}>
                        <GalleryActionButton
                            label={
                                popoverTesting
                                    ? t('gallery.testingConnection')
                                    : popoverProbeFailure
                                        ? t('gallery.retryTestAndSave')
                                        : t('gallery.testAndSave')
                            }
                            loading={popoverTesting}
                            onPress={() => void handleTestAndSaveUrl(popoverDraft, 'popover')}
                            testID="gallery-popover-save"
                            variant="primary"
                        />
                        {popoverProbeFailure && !popoverTesting ? (
                            <GalleryActionButton
                                label={t('gallery.saveWithoutVerify')}
                                onPress={() => handleSaveWithoutVerify(popoverDraft, 'popover')}
                                testID="gallery-popover-save-anyway"
                                variant="ghost"
                            />
                        ) : null}
                        <GalleryActionButton
                            label={t('common.cancel')}
                            onPress={() => closePopover({ restoreFocus: true, resetDraft: true })}
                            testID="gallery-popover-cancel"
                            variant="secondary"
                        />
                    </View>
                    {savedGalleryUrl ? (
                        <GalleryActionButton
                            disabled={popoverTesting}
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
    const showTailscaleGuidance = Boolean(activeTarget?.isTailscaleHost) && offlineReason !== 'http-error';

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
                                    if (setupTesting || setupProbeFailure) {
                                        cancelFormProbe('setup', true);
                                    }
                                }}
                                onFocus={() => setSetupFocused(true)}
                                onSubmitEditing={() => void handleTestAndSaveUrl(setupDraft, 'setup')}
                                placeholder={t('gallery.urlPlaceholder')}
                                placeholderTextColor={theme.colors.input.placeholder}
                                returnKeyType="go"
                                style={[
                                    styles.urlInput,
                                    {
                                        backgroundColor: theme.colors.input.background,
                                        borderColor: setupError
                                            ? theme.colors.textDestructive
                                            : setupProbeFailure
                                                ? theme.colors.box.warning.border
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
                            ) : setupFailureText ? (
                                <GalleryWarningBox
                                    detail={setupFailureText.detail}
                                    testID="gallery-setup-probe-warning"
                                    title={setupFailureText.title}
                                />
                            ) : (
                                <Text style={[styles.hintText, { color: theme.colors.textSecondary }]}>
                                    {t('gallery.urlPrivacyHint')}
                                </Text>
                            )}
                            <View style={styles.cardActionsRow}>
                                <GalleryActionButton
                                    label={
                                        setupTesting
                                            ? t('gallery.testingConnection')
                                            : setupProbeFailure
                                                ? t('gallery.retryTestAndSave')
                                                : t('gallery.testAndSave')
                                    }
                                    loading={setupTesting}
                                    onPress={() => void handleTestAndSaveUrl(setupDraft, 'setup')}
                                    testID="gallery-setup-save"
                                    variant="primary"
                                />
                                {setupProbeFailure && !setupTesting ? (
                                    <GalleryActionButton
                                        label={t('gallery.saveWithoutVerify')}
                                        onPress={() => handleSaveWithoutVerify(setupDraft, 'setup')}
                                        testID="gallery-setup-save-anyway"
                                        variant="ghost"
                                    />
                                ) : null}
                            </View>
                        </View>
                    </ScrollView>
                ) : phase === 'probing' ? (
                    <View style={styles.centeredBox} testID="gallery-probing-state">
                        <ActivityIndicator size="small" color={theme.colors.accent} />
                        <Text style={[styles.probingText, { color: theme.colors.textSecondary }]}>
                            {autoResuming ? t('gallery.autoResumingDescription') : t('gallery.statusProbing')}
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
                                    name={showTailscaleGuidance ? 'radio-outline' : 'cloud-offline-outline'}
                                    size={20}
                                    color={theme.colors.box.warning.text}
                                />
                                <Text style={[styles.cardTitle, { color: theme.colors.text }]}>
                                    {showTailscaleGuidance
                                        ? t('gallery.offlineTailscaleTitle')
                                        : t('gallery.offlineTitle')}
                                </Text>
                            </View>
                            <Text style={[styles.cardDesc, { color: theme.colors.textSecondary }]}>
                                {loadErrorMessage ?? (
                                    showTailscaleGuidance
                                        ? t('gallery.offlineTailscaleDescription')
                                        : offlineReason === 'http-error'
                                            ? t('gallery.offlineHttpErrorDescription')
                                            : t('gallery.offlineGenericDescription')
                                )}
                            </Text>

                            {showTailscaleGuidance ? (
                                <View
                                    style={[
                                        styles.checklistBox,
                                        {
                                            backgroundColor: theme.colors.input.background,
                                            borderColor: theme.colors.divider,
                                        },
                                    ]}
                                    testID="gallery-tailscale-checklist"
                                >
                                    <View style={styles.checklistRow}>
                                        <View style={[styles.stepBadge, { backgroundColor: theme.colors.surfaceHighest }]}>
                                            <Text style={[styles.stepBadgeText, { color: theme.colors.text }]}>
                                                1
                                            </Text>
                                        </View>
                                        <Text style={[styles.checklistText, { color: theme.colors.text }]}>
                                            {Platform.OS === 'web'
                                                ? t('gallery.offlineTailscaleStep1Web')
                                                : t('gallery.offlineTailscaleStep1Mobile')}
                                        </Text>
                                    </View>
                                    <View style={styles.checklistRow}>
                                        <View style={[styles.stepBadge, { backgroundColor: theme.colors.surfaceHighest }]}>
                                            <Text style={[styles.stepBadgeText, { color: theme.colors.text }]}>
                                                2
                                            </Text>
                                        </View>
                                        <View style={styles.checklistStep2Body}>
                                            <Text style={[styles.checklistText, { color: theme.colors.text }]}>
                                                {t('gallery.offlineTailscaleStep2')}
                                            </Text>
                                            <Text
                                                selectable
                                                style={[
                                                    styles.urlChipText,
                                                    {
                                                        backgroundColor: theme.colors.surface,
                                                        borderColor: theme.colors.divider,
                                                        color: theme.colors.text,
                                                    },
                                                ]}
                                            >
                                                {activeTarget.url}
                                            </Text>
                                        </View>
                                    </View>
                                </View>
                            ) : (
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
                            )}

                            {showTailscaleGuidance && tailscaleLaunchNotice ? (
                                <GalleryWarningBox
                                    detail={tailscaleLaunchNotice}
                                    testID="gallery-tailscale-launch-notice"
                                />
                            ) : null}

                            <View style={styles.cardActionsRow}>
                                {Platform.OS !== 'web' && showTailscaleGuidance ? (
                                    <GalleryActionButton
                                        icon="open-outline"
                                        label={t('gallery.openTailscale')}
                                        onPress={() => void handleOpenTailscaleApp()}
                                        testID="gallery-open-tailscale"
                                        variant="primary"
                                    />
                                ) : null}
                                <GalleryActionButton
                                    icon="refresh-outline"
                                    label={t('gallery.retryCheck')}
                                    onPress={handleReload}
                                    testID="gallery-offline-retry"
                                    variant={Platform.OS !== 'web' && showTailscaleGuidance ? 'secondary' : 'primary'}
                                />
                            </View>

                            {showTailscaleGuidance ? (
                                <Text
                                    style={[styles.autoResumeHint, { color: theme.colors.textSecondary }]}
                                    testID="gallery-auto-resume-hint"
                                >
                                    {Platform.OS === 'web'
                                        ? t('gallery.autoResumeHintWeb')
                                        : t('gallery.autoResumeHintMobile')}
                                </Text>
                            ) : null}

                            <View
                                style={[styles.secondaryLinksRow, { borderTopColor: theme.colors.divider }]}
                                testID="gallery-offline-secondary-links"
                            >
                                <GallerySubtleLink
                                    buttonRef={offlineEditTriggerRef}
                                    expanded={popoverOpen}
                                    label={t('gallery.editUrl')}
                                    onPress={() => togglePopover('offline')}
                                    testID="gallery-offline-edit-url"
                                />
                                <GallerySubtleLink
                                    label={t('gallery.openInNewWindowShort')}
                                    onPress={() => void openExternalUrl(activeTarget.url).catch(() => {})}
                                    testID="gallery-offline-open-external"
                                />
                                <GallerySubtleLink
                                    label={showTailscaleGuidance ? t('gallery.forceEmbedHint') : t('gallery.forceEmbed')}
                                    onPress={handleForceEmbed}
                                    testID="gallery-offline-force-embed"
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
        width: 380,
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
        maxWidth: 500,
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
        flex: 1,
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
    warningBox: {
        paddingHorizontal: theme.margins.md,
        paddingVertical: 10,
        borderRadius: theme.borderRadius.lg,
        borderWidth: 1,
        gap: 4,
    },
    warningTitleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    warningTitle: {
        flex: 1,
        fontSize: 12.5,
        ...Typography.default('semiBold'),
    },
    warningDetail: {
        fontSize: 12,
        lineHeight: 18,
        ...Typography.default(),
    },
    checklistBox: {
        paddingHorizontal: theme.margins.md,
        paddingVertical: 12,
        borderRadius: theme.borderRadius.lg,
        borderWidth: StyleSheet.hairlineWidth,
        gap: 10,
    },
    checklistRow: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 10,
    },
    stepBadge: {
        width: 20,
        height: 20,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        marginTop: 1,
        flexShrink: 0,
    },
    stepBadgeText: {
        fontSize: 11,
        ...Typography.default('semiBold'),
    },
    checklistText: {
        flex: 1,
        fontSize: 12.5,
        lineHeight: 19,
        ...Typography.default(),
    },
    checklistStep2Body: {
        flex: 1,
        minWidth: 0,
        gap: 6,
    },
    urlChipText: {
        alignSelf: 'flex-start',
        maxWidth: '100%',
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: theme.borderRadius.md,
        borderWidth: StyleSheet.hairlineWidth,
        fontSize: 11.5,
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
    autoResumeHint: {
        fontSize: 12,
        lineHeight: 17,
        ...Typography.default(),
    },
    secondaryLinksRow: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 6,
        paddingTop: 10,
        borderTopWidth: StyleSheet.hairlineWidth,
    },
    subtleLinkButton: {
        minHeight: 30,
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: theme.borderRadius.md,
        borderWidth: StyleSheet.hairlineWidth,
        justifyContent: 'center',
    },
    subtleLinkText: {
        fontSize: 12,
        ...Typography.default(),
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
