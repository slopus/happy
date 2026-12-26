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
import { GalleryFrame, type GalleryHostTheme } from './GalleryFrame';
import { GallerySkeleton } from './GallerySkeleton';
import {
    probeGalleryHealth,
    probeGalleryNetworkStatus,
    validateGalleryUrl,
    type GalleryHealthProbeResult,
    type GalleryNetworkStatus,
    type GalleryUrlValidationResult,
} from './galleryUrl';

type ConnectionPhase = 'unset' | 'probing' | 'connected' | 'offline' | 'forced';
type ValidGalleryTarget = Extract<GalleryUrlValidationResult, { ok: true }>;
type GalleryHealthSuccess = Extract<GalleryHealthProbeResult, { ok: true }>;
type OfflineReason = 'unreachable' | 'http-error' | 'auth-required' | 'webview-error';
type SetupChannelMode = 'cloudflare' | 'tailscale';

interface GalleryLiveStatus {
    renderMs: number | null;
    source: 'cache' | 'network';
    assetCount: number | null;
    styleCount: number | null;
    packCount: number | null;
    cachedThumbs: number;
    totalThumbs: number;
    cachedBytes: number;
    warming: boolean;
    syncMs: number | null;
    lastSyncAt: number | null;
}

interface SaveProbeFailure {
    url: string;
    isTailscaleHost: boolean;
    reason: 'unreachable' | 'http-error' | 'auth-required';
}

const AUTO_RESUME_COOLDOWN_MS = 2_000;
const TAILSCALE_ANDROID_URL = 'tailscale://navigate';
const TAILSCALE_FALLBACK_URL = 'tailscale://';

function formatByteSize(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${Math.round(bytes)} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function validationErrorMessage(reason: 'empty' | 'invalid' | 'insecure'): string {
    if (reason === 'empty') return t('gallery.errorEmpty');
    if (reason === 'insecure') return t('gallery.errorInsecure');
    return t('gallery.errorInvalid');
}

function probeFailureCopy(failure: SaveProbeFailure): { title: string; detail: string } {
    if (failure.reason === 'auth-required') {
        return {
            title: t('gallery.probeFailAuthTitle'),
            detail: t('gallery.probeFailAuthDetail'),
        };
    }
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
    const photoGlass = photoSkinActive && !reducedTransparency;
    const { width: windowWidth, height: windowHeight } = useWindowDimensions();

    const hostTheme = React.useMemo<GalleryHostTheme>(() => ({
        mode: theme.dark ? 'dark' : 'light',
        photoSkin: photoGlass,
        bg: photoSkinActive ? theme.colors.desktopSkin.readingSolid : theme.colors.groupped.background,
        railBg: photoGlass
            ? theme.colors.desktopSkin.sidebar
            : photoSkinActive
                ? theme.colors.desktopSkin.reducedSidebar
                : theme.colors.header.background,
        headerBg: photoGlass
            ? theme.colors.desktopSkin.sidebar
            : photoSkinActive
                ? theme.colors.desktopSkin.reducedSidebar
                : theme.colors.header.background,
        surface: photoGlass ? theme.colors.desktopSkin.readingCompact : theme.colors.surface,
        surface2: photoGlass
            ? multiplyColorOpacity(theme.colors.surfaceHigh, theme.dark ? 0.72 : 0.88)
            : theme.colors.surfaceHigh,
        border: photoGlass ? theme.colors.desktopSkin.border : theme.colors.divider,
        text: theme.colors.text,
        textMuted: theme.colors.textSecondary,
        textLow: multiplyColorOpacity(theme.colors.textSecondary, 0.9),
        accent: theme.colors.accent,
        accentContrast: theme.colors.button.primary.tint,
        accentSoft: multiplyColorOpacity(theme.colors.accent, theme.dark ? 0.18 : 0.13),
        coreAccent: theme.colors.markdown.alerts.warning.title,
        coreSoft: multiplyColorOpacity(theme.colors.markdown.alerts.warning.title, theme.dark ? 0.16 : 0.12),
        danger: theme.colors.textDestructive,
        checkerA: theme.colors.surfaceHigh,
        checkerB: theme.colors.surfaceHighest,
    }), [photoGlass, photoSkinActive, theme]);
    const hostThemeRef = React.useRef<GalleryHostTheme>(hostTheme);
    hostThemeRef.current = hostTheme;
    const lastSentThemeRef = React.useRef<{ frameWin: unknown; theme: GalleryHostTheme } | null>(null);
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
    const [setupMode, setSetupMode] = React.useState<SetupChannelMode>('cloudflare');
    const [setupModeHovered, setSetupModeHovered] = React.useState<SetupChannelMode | null>(null);
    const [setupModeFocused, setSetupModeFocused] = React.useState<SetupChannelMode | null>(null);
    const [setupDraft, setSetupDraft] = React.useState('');
    const [setupError, setSetupError] = React.useState<string | null>(null);
    const [setupFocused, setSetupFocused] = React.useState(false);
    const [setupTesting, setSetupTesting] = React.useState(false);
    const [setupProbeFailure, setSetupProbeFailure] = React.useState<SaveProbeFailure | null>(null);

    // Live cache telemetry (from gallery iframe postMessage) & on-demand network diagnostics
    const [liveStatus, setLiveStatus] = React.useState<GalleryLiveStatus | null>(null);
    const liveStatusRef = React.useRef<GalleryLiveStatus | null>(null);
    const [frameReady, setFrameReady] = React.useState(false);
    const [offlineCacheGracePending, setOfflineCacheGracePending] = React.useState(false);
    const offlineGraceTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    const [diagPopoverOpen, setDiagPopoverOpen] = React.useState(false);
    const [networkStatus, setNetworkStatus] = React.useState<GalleryNetworkStatus | null>(null);
    const [diagFailed, setDiagFailed] = React.useState(false);
    const [diagTesting, setDiagTesting] = React.useState(false);
    const [statusPillHovered, setStatusPillHovered] = React.useState(false);
    const [statusPillFocused, setStatusPillFocused] = React.useState(false);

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
    const statusPillTriggerRef = React.useRef<any>(null);
    const lastTriggerRef = React.useRef<React.RefObject<any>>(configTriggerRef);
    const popoverRef = React.useRef<View>(null);
    const diagPopoverRef = React.useRef<View>(null);
    const iframeRef = React.useRef<any>(null);
    const iframeScrimRef = React.useRef<any>(null);
    const popoverInputRef = React.useRef<TextInput>(null);

    const probeNonceRef = React.useRef(0);
    const probeControllerRef = React.useRef<AbortController | null>(null);
    const diagNonceRef = React.useRef(0);
    const diagControllerRef = React.useRef<AbortController | null>(null);
    const activeTargetUrlRef = React.useRef<string | null>(activeTarget?.url ?? null);
    activeTargetUrlRef.current = activeTarget?.url ?? null;

    const setupProbeNonceRef = React.useRef(0);
    const setupProbeControllerRef = React.useRef<AbortController | null>(null);
    const setupTestingRef = React.useRef(false);
    const popoverProbeNonceRef = React.useRef(0);
    const popoverProbeControllerRef = React.useRef<AbortController | null>(null);
    const popoverTestingRef = React.useRef(false);
    const verifiedSaveRef = React.useRef<{ url: string; healthInfo: GalleryHealthSuccess } | null>(null);
    const savedBlindRef = React.useRef<{ url: string; reason: 'unreachable' | 'http-error' | 'auth-required' } | null>(null);
    const lastProbedUrlRef = React.useRef<string | null>(null);
    const lastAutoProbeAtRef = React.useRef(0);

    const clearOfflineCacheGrace = React.useCallback(() => {
        if (offlineGraceTimerRef.current !== null) {
            clearTimeout(offlineGraceTimerRef.current);
            offlineGraceTimerRef.current = null;
        }
        setOfflineCacheGracePending(false);
    }, []);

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

    const cancelDiagProbe = React.useCallback(() => {
        diagNonceRef.current += 1;
        diagControllerRef.current?.abort();
        diagControllerRef.current = null;
        setDiagTesting(false);
    }, []);

    const sendGalleryCommand = React.useCallback((command: 'sync-now' | 'warm-cache' | 'clear-cache' | 'get-status') => {
        if (Platform.OS !== 'web' || !activeTarget) return;
        const win = iframeRef.current?.contentWindow;
        if (win && typeof win.postMessage === 'function') {
            try {
                win.postMessage({ type: 'paws-gallery:command', command }, activeTarget.origin);
            } catch {
                // Ignore cross-origin frame timing errors.
            }
        }
    }, [activeTarget]);

    const sendGalleryTheme = React.useCallback((payload: GalleryHostTheme, options: { force?: boolean } = {}) => {
        if (Platform.OS !== 'web' || !activeTarget) return;
        const win = iframeRef.current?.contentWindow;
        if (!win || typeof win.postMessage !== 'function') return;
        if (
            !options.force
            && lastSentThemeRef.current
            && lastSentThemeRef.current.frameWin === win
            && lastSentThemeRef.current.theme === payload
        ) {
            return;
        }
        try {
            win.postMessage({ type: 'paws-gallery:theme', theme: payload }, activeTarget.origin);
            lastSentThemeRef.current = { frameWin: win, theme: payload };
        } catch {
            // Ignore cross-origin frame timing errors.
        }
    }, [activeTarget]);

    const runNetworkDiagnostics = React.useCallback((target: ValidGalleryTarget | null) => {
        if (!target) return;
        const nonce = ++diagNonceRef.current;
        diagControllerRef.current?.abort();
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        diagControllerRef.current = controller;
        setDiagFailed(false);
        setDiagTesting(true);
        void probeGalleryNetworkStatus(target, {
            signal: controller?.signal,
            isWeb: Platform.OS === 'web',
        }).then((snapshot) => {
            if (nonce !== diagNonceRef.current) return;
            diagControllerRef.current = null;
            setDiagTesting(false);
            if (snapshot) {
                setNetworkStatus(snapshot);
                setDiagFailed(false);
            } else {
                setNetworkStatus(null);
                setDiagFailed(true);
            }
        });
    }, []);

    // Cancel any in-flight form or diagnostic probes on unmount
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
            diagNonceRef.current += 1;
            diagControllerRef.current?.abort();
            diagControllerRef.current = null;
            if (offlineGraceTimerRef.current !== null) {
                clearTimeout(offlineGraceTimerRef.current);
                offlineGraceTimerRef.current = null;
            }
        };
    }, []);

    // Listen to strict-origin postMessage cache/render telemetry from embedded gallery iframe (Web)
    React.useEffect(() => {
        if (Platform.OS !== 'web' || !activeTarget || typeof window === 'undefined') {
            return;
        }
        const onMessage = (event: MessageEvent) => {
            if (event.origin !== activeTarget.origin) return;
            const frameWin = iframeRef.current?.contentWindow;
            if (!frameWin || event.source !== frameWin) return;
            const data = event.data;
            if (!data || typeof data !== 'object' || data.type !== 'paws-gallery:status') return;
            if (data.authExpired === true) {
                cancelMainProbe();
                clearOfflineCacheGrace();
                liveStatusRef.current = null;
                setLiveStatus(null);
                setLoadErrorMessage(null);
                setOfflineReason('auth-required');
                setPhase('offline');
                return;
            }
            const nextStatus: GalleryLiveStatus = {
                renderMs: typeof data.renderMs === 'number' && Number.isFinite(data.renderMs) ? data.renderMs : null,
                source: data.source === 'cache' ? 'cache' : 'network',
                assetCount: typeof data.assetCount === 'number' && Number.isFinite(data.assetCount) ? data.assetCount : null,
                styleCount: typeof data.styleCount === 'number' && Number.isFinite(data.styleCount) ? data.styleCount : null,
                packCount: typeof data.packCount === 'number' && Number.isFinite(data.packCount) ? data.packCount : null,
                cachedThumbs: typeof data.cachedThumbs === 'number' && Number.isFinite(data.cachedThumbs) ? data.cachedThumbs : 0,
                totalThumbs: typeof data.totalThumbs === 'number' && Number.isFinite(data.totalThumbs) ? data.totalThumbs : 0,
                cachedBytes: typeof data.cachedBytes === 'number' && Number.isFinite(data.cachedBytes) ? data.cachedBytes : 0,
                warming: Boolean(data.warming),
                syncMs: typeof data.syncMs === 'number' && Number.isFinite(data.syncMs) ? data.syncMs : null,
                lastSyncAt: typeof data.lastSyncAt === 'number' && Number.isFinite(data.lastSyncAt) ? data.lastSyncAt : null,
            };
            clearOfflineCacheGrace();
            liveStatusRef.current = nextStatus;
            setLiveStatus(nextStatus);
            setFrameReady(true);
            sendGalleryTheme(hostThemeRef.current);
        };
        window.addEventListener('message', onMessage);
        return () => window.removeEventListener('message', onMessage);
    }, [activeTarget, cancelMainProbe, clearOfflineCacheGrace, sendGalleryTheme]);

    // Reset live telemetry & diagnostics when target URL changes
    React.useEffect(() => {
        liveStatusRef.current = null;
        lastSentThemeRef.current = null;
        setLiveStatus(null);
        setFrameReady(false);
        setNetworkStatus(null);
        setDiagFailed(false);
        clearOfflineCacheGrace();
        cancelDiagProbe();
    }, [activeTarget?.url, cancelDiagProbe, clearOfflineCacheGrace]);

    // Reset frameReady whenever reloadKey forces an iframe/WebView remount
    React.useEffect(() => {
        lastSentThemeRef.current = null;
        setFrameReady(false);
    }, [reloadKey]);

    // Warm up DNS + TLS early on Web via <link rel="preconnect"> (credentialed iframe + CORS health pools)
    React.useEffect(() => {
        if (
            Platform.OS !== 'web'
            || !activeTarget?.origin
            || typeof document === 'undefined'
            || typeof document.createElement !== 'function'
            || !document.head
            || typeof document.head.appendChild !== 'function'
        ) {
            return;
        }
        const navLink = document.createElement('link');
        navLink.rel = 'preconnect';
        navLink.href = activeTarget.origin;
        navLink.setAttribute?.('data-paws-gallery-preconnect', 'nav');
        document.head.appendChild(navLink);

        const corsLink = document.createElement('link');
        corsLink.rel = 'preconnect';
        corsLink.href = activeTarget.origin;
        corsLink.crossOrigin = 'anonymous';
        corsLink.setAttribute?.('data-paws-gallery-preconnect', 'cors');
        document.head.appendChild(corsLink);

        return () => {
            navLink.remove?.();
            corsLink.remove?.();
        };
    }, [activeTarget?.origin]);

    // Abort any stale setup form probe once a saved URL becomes active (via popover or cross-device sync)
    React.useEffect(() => {
        if (activeTarget) {
            cancelFormProbe('setup', true);
        }
    }, [activeTarget, cancelFormProbe]);

    const closeDiagPopover = React.useCallback((options: { restoreFocus?: boolean } = {}) => {
        cancelDiagProbe();
        setDiagPopoverOpen(false);
        if (options.restoreFocus && Platform.OS === 'web' && !hasHigherModalOpen(diagPopoverRef.current)) {
            const trigger = statusPillTriggerRef.current as { focus?: () => void; isConnected?: boolean } | null;
            if (trigger && trigger.isConnected !== false) {
                trigger.focus?.();
            }
        }
    }, [cancelDiagProbe]);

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
        cancelDiagProbe();
        setDiagPopoverOpen(false);
        lastTriggerRef.current = source === 'offline' ? offlineEditTriggerRef : configTriggerRef;
        if (!popoverDraftDirtyRef.current) {
            setPopoverDraft(activeTarget?.url ?? savedGalleryUrl ?? '');
            setPopoverProbeFailure(null);
        }
        setPopoverError(null);
        setPopoverOpen(true);
    }, [activeTarget?.url, cancelDiagProbe, savedGalleryUrl]);

    const togglePopover = React.useCallback((source: 'topbar' | 'offline' = 'topbar') => {
        if (popoverOpen) {
            closePopover({ restoreFocus: false });
        } else {
            openPopover(source);
        }
    }, [popoverOpen, closePopover, openPopover]);

    const toggleDiagPopover = React.useCallback(() => {
        if (!activeTarget) return;
        if (diagPopoverOpen) {
            closeDiagPopover({ restoreFocus: false });
            return;
        }
        if (popoverOpen) {
            closePopover({ restoreFocus: false });
        }
        setDiagPopoverOpen(true);
        sendGalleryCommand('get-status');
        runNetworkDiagnostics(activeTarget);
    }, [activeTarget, diagPopoverOpen, popoverOpen, closeDiagPopover, closePopover, sendGalleryCommand, runNetworkDiagnostics]);

    // Sync non-dirty draft when saved URL changes externally (e.g. synced from another device)
    React.useEffect(() => {
        if (!popoverDraftDirtyRef.current) {
            setPopoverDraft(activeTarget?.url ?? savedGalleryUrl ?? '');
        }
    }, [activeTarget?.url, savedGalleryUrl]);

    // Close popovers and cancel in-flight form probes cleanly when route loses focus
    React.useEffect(() => {
        if (isFocused) return;
        cancelFormProbe('setup', false);
        cancelFormProbe('popover', false);
        cancelDiagProbe();
        if (popoverOpen) {
            closePopover({ restoreFocus: false });
        }
        if (diagPopoverOpen) {
            closeDiagPopover({ restoreFocus: false });
        }
    }, [isFocused, popoverOpen, diagPopoverOpen, cancelFormProbe, cancelDiagProbe, closePopover, closeDiagPopover]);

    // Auto-focus URL input when popover opens
    React.useEffect(() => {
        if (!popoverOpen || !isFocused) return;
        const handle = setTimeout(() => {
            popoverInputRef.current?.focus?.();
        }, 0);
        return () => clearTimeout(handle);
    }, [popoverOpen, isFocused]);

    const anyPopoverOpen = popoverOpen || diagPopoverOpen;

    // Web external-click dismissal for non-modal popovers (parent document outside popovers, triggers & iframe scrim)
    useWebPopoverDismiss({
        enabled: isFocused && anyPopoverOpen,
        isInside: (target) => {
            const popoverNode = popoverRef.current as unknown as HTMLElement | null;
            const diagNode = diagPopoverRef.current as unknown as HTMLElement | null;
            const triggerNode = configTriggerRef.current as unknown as HTMLElement | null;
            const offlineTriggerNode = offlineEditTriggerRef.current as unknown as HTMLElement | null;
            const pillNode = statusPillTriggerRef.current as unknown as HTMLElement | null;
            const scrimNode = iframeScrimRef.current as unknown as HTMLElement | null;
            return Boolean(
                popoverNode?.contains?.(target)
                || diagNode?.contains?.(target)
                || triggerNode?.contains?.(target)
                || offlineTriggerNode?.contains?.(target)
                || pillNode?.contains?.(target)
                || scrimNode?.contains?.(target),
            );
        },
        onDismiss: () => {
            if (popoverOpen) closePopover({ restoreFocus: false });
            if (diagPopoverOpen) closeDiagPopover({ restoreFocus: false });
        },
    });

    // Web Escape dismissal (respects IME composition and higher modals) + iframe focus-blur dismissal
    React.useEffect(() => {
        if (Platform.OS !== 'web' || !isFocused || !anyPopoverOpen || typeof window === 'undefined') {
            return;
        }
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat) {
                return;
            }
            const activeNode = popoverOpen ? popoverRef.current : diagPopoverRef.current;
            if (hasHigherModalOpen(activeNode)) return;
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation?.();
            if (popoverOpen) closePopover({ restoreFocus: true });
            if (diagPopoverOpen) closeDiagPopover({ restoreFocus: true });
        };
        const onWindowBlur = () => {
            if (typeof document !== 'undefined' && document.activeElement?.tagName === 'IFRAME') {
                if (popoverOpen) closePopover({ restoreFocus: false });
                if (diagPopoverOpen) closeDiagPopover({ restoreFocus: false });
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        window.addEventListener('blur', onWindowBlur);
        return () => {
            window.removeEventListener('keydown', onKeyDown, true);
            window.removeEventListener('blur', onWindowBlur);
        };
    }, [isFocused, anyPopoverOpen, popoverOpen, diagPopoverOpen, closePopover, closeDiagPopover]);

    // Android hardware back closes open popover before leaving screen (only while focused)
    React.useEffect(() => {
        if (Platform.OS === 'web' || !isFocused || !anyPopoverOpen) return;
        const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
            if (popoverOpen) closePopover({ restoreFocus: false });
            if (diagPopoverOpen) closeDiagPopover({ restoreFocus: false });
            return true;
        });
        return () => subscription.remove();
    }, [isFocused, anyPopoverOpen, popoverOpen, diagPopoverOpen, closePopover, closeDiagPopover]);

    // Probe /health whenever the configured URL or retry token changes
    React.useEffect(() => {
        const nonce = ++probeNonceRef.current;
        if (!activeTarget) {
            verifiedSaveRef.current = null;
            savedBlindRef.current = null;
            lastProbedUrlRef.current = null;
            clearOfflineCacheGrace();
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
            lastProbedUrlRef.current = activeTarget.url;
            clearOfflineCacheGrace();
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
            lastProbedUrlRef.current = activeTarget.url;
            clearOfflineCacheGrace();
            setHealthInfo(null);
            setOfflineReason(blindReason);
            setLoadErrorMessage(null);
            setTailscaleLaunchNotice(null);
            setAutoResuming(false);
            setPhase('offline');
            return;
        }

        const targetChanged = lastProbedUrlRef.current !== activeTarget.url;
        lastProbedUrlRef.current = activeTarget.url;
        verifiedSaveRef.current = null;
        savedBlindRef.current = null;
        clearOfflineCacheGrace();
        probeControllerRef.current?.abort();
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        probeControllerRef.current = controller;
        if (targetChanged) {
            setHealthInfo(null);
        }
        setOfflineReason(null);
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
            setLoadErrorMessage(null);
            if (result.ok) {
                clearOfflineCacheGrace();
                setHealthInfo(result);
                setOfflineReason(null);
                setTailscaleLaunchNotice(null);
                setPhase('connected');
            } else {
                setHealthInfo(null);
                setOfflineReason(result.reason);
                setPhase('offline');
                if (
                    Platform.OS === 'web'
                    && result.reason !== 'auth-required'
                    && !liveStatusRef.current
                ) {
                    if (offlineGraceTimerRef.current !== null) {
                        clearTimeout(offlineGraceTimerRef.current);
                    }
                    setOfflineCacheGracePending(true);
                    offlineGraceTimerRef.current = setTimeout(() => {
                        offlineGraceTimerRef.current = null;
                        setOfflineCacheGracePending(false);
                    }, 900);
                } else {
                    clearOfflineCacheGrace();
                }
            }
        });

        return () => {
            probeNonceRef.current += 1;
            controller?.abort();
            if (probeControllerRef.current === controller) {
                probeControllerRef.current = null;
            }
        };
    }, [activeTarget?.healthBaseUrl, activeTarget?.url, clearOfflineCacheGrace, probeToken]);

    // Foreground-resume auto-reconnect (zero background polling; only while offline, focused, and popovers closed)
    const canAutoResume = isFocused && phase === 'offline' && Boolean(activeTarget) && !anyPopoverOpen;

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
            blindReason?: 'unreachable' | 'http-error' | 'auth-required';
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
            clearOfflineCacheGrace();
            liveStatusRef.current = null;
            setLiveStatus(null);
            if (options.verifiedHealth) {
                cancelMainProbe();
                setHealthInfo(options.verifiedHealth);
                setOfflineReason(null);
                setLoadErrorMessage(null);
                setPhase('connected');
                setReloadKey((key) => key + 1);
            } else if (options.blindReason) {
                cancelMainProbe();
                setHealthInfo(null);
                setOfflineReason(options.blindReason);
                setLoadErrorMessage(null);
                setPhase('offline');
            } else {
                setProbeToken((token) => token + 1);
                setReloadKey((key) => key + 1);
            }
        }
    }, [cancelFormProbe, cancelMainProbe, clearOfflineCacheGrace, closePopover, setSavedGalleryUrl]);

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
        cancelDiagProbe();
        clearOfflineCacheGrace();
        verifiedSaveRef.current = null;
        savedBlindRef.current = null;
        lastProbedUrlRef.current = null;
        popoverDraftDirtyRef.current = false;
        liveStatusRef.current = null;
        setSavedGalleryUrl(null);
        setSetupDraft('');
        setPopoverDraft('');
        setSetupError(null);
        setHealthInfo(null);
        setLiveStatus(null);
        setNetworkStatus(null);
        setDiagFailed(false);
        setOfflineReason(null);
        setLoadErrorMessage(null);
        setTailscaleLaunchNotice(null);
        setAutoResuming(false);
        setDiagPopoverOpen(false);
        closePopover({ restoreFocus: false });
    }, [cancelDiagProbe, cancelFormProbe, clearOfflineCacheGrace, closePopover, setSavedGalleryUrl]);

    const handleReload = React.useCallback(() => {
        if (!activeTarget) return;
        closePopover({ restoreFocus: false });
        cancelDiagProbe();
        clearOfflineCacheGrace();
        liveStatusRef.current = null;
        setLiveStatus(null);
        setFrameReady(false);
        setDiagPopoverOpen(false);
        setOfflineReason(null);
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
    }, [activeTarget, cancelDiagProbe, clearOfflineCacheGrace, closePopover, phase]);

    const handleForceEmbed = React.useCallback(() => {
        if (!activeTarget) return;
        cancelMainProbe();
        clearOfflineCacheGrace();
        liveStatusRef.current = null;
        setLiveStatus(null);
        setFrameReady(false);
        setOfflineReason(null);
        setLoadErrorMessage(null);
        setTailscaleLaunchNotice(null);
        setAutoResuming(false);
        setPhase('forced');
        setReloadKey((key) => key + 1);
    }, [activeTarget, cancelMainProbe, clearOfflineCacheGrace]);

    const handleFrameError = React.useCallback((statusCode?: number) => {
        cancelMainProbe();
        clearOfflineCacheGrace();
        liveStatusRef.current = null;
        setLiveStatus(null);
        setFrameReady(false);
        setAutoResuming(false);
        if (statusCode === 401 || statusCode === 403) {
            setLoadErrorMessage(null);
            setOfflineReason('auth-required');
        } else {
            setLoadErrorMessage(t('gallery.webViewLoadError'));
            setOfflineReason('webview-error');
        }
        setPhase('offline');
    }, [cancelMainProbe, clearOfflineCacheGrace]);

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
    const effectiveAssetCount = liveStatus?.assetCount ?? healthInfo?.assetCount;
    const hasOfflineCacheFallback = phase === 'offline'
        && Boolean(liveStatus)
        && offlineReason !== 'auth-required'
        && offlineReason !== 'webview-error';

    const statusPresentation = React.useMemo(() => {
        if (phase === 'connected' || (phase === 'probing' && liveStatus)) {
            if (
                liveStatus?.source === 'cache'
                && typeof liveStatus.renderMs === 'number'
                && typeof effectiveAssetCount === 'number'
            ) {
                return {
                    color: theme.colors.status.connected,
                    label: t('gallery.statusInstantCount', { ms: liveStatus.renderMs, count: effectiveAssetCount }),
                };
            }
            return {
                color: theme.colors.status.connected,
                label: typeof effectiveAssetCount === 'number'
                    ? t('gallery.statusConnectedCount', { count: effectiveAssetCount })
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
            if (offlineReason === 'auth-required') {
                return {
                    color: theme.colors.textDestructive,
                    label: t('gallery.statusAuthRequired'),
                };
            }
            if (hasOfflineCacheFallback && typeof effectiveAssetCount === 'number') {
                return {
                    color: theme.colors.box.warning.text,
                    label: t('gallery.statusOfflineCacheCount', { count: effectiveAssetCount }),
                };
            }
            return {
                color: theme.colors.box.warning.text,
                label: t('gallery.statusOffline'),
            };
        }
        return {
            color: theme.colors.status.disconnected,
            label: t('gallery.statusUnset'),
        };
    }, [autoResuming, effectiveAssetCount, hasOfflineCacheFallback, liveStatus, offlineReason, phase, setupTesting, theme]);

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

    const isAuthRequired = phase === 'offline' && offlineReason === 'auth-required';
    const showTailscaleGuidance = Boolean(activeTarget?.isTailscaleHost) && offlineReason !== 'http-error' && !isAuthRequired;
    const isEmbeddedPhase = Boolean(activeTarget) && (
        phase === 'connected'
        || phase === 'forced'
        || phase === 'probing'
        || hasOfflineCacheFallback
        || offlineCacheGracePending
    );

    const skeletonVisible = isEmbeddedPhase && !frameReady && !hasOfflineCacheFallback;
    const skeletonBackground = photoSkinActive
        ? theme.colors.desktopSkin.readingSolid
        : theme.colors.groupped.background;

    // Reset frameReady whenever leaving embedded view so offline -> auto-reconnect shows skeleton cleanly
    React.useEffect(() => {
        if (!isEmbeddedPhase) {
            lastSentThemeRef.current = null;
            setFrameReady(false);
        }
    }, [isEmbeddedPhase]);

    // Push live Paws theme / desktop skin updates into the embedded Web iframe without reloading
    React.useEffect(() => {
        if (Platform.OS !== 'web' || !isEmbeddedPhase || !frameReady) return;
        sendGalleryTheme(hostTheme);
    }, [frameReady, hostTheme, isEmbeddedPhase, sendGalleryTheme]);

    // Failsafe: never keep skeleton stuck if an external iframe omits onLoad/postMessage
    React.useEffect(() => {
        if (!skeletonVisible) return;
        const timer = setTimeout(() => {
            setFrameReady(true);
        }, 6000);
        return () => clearTimeout(timer);
    }, [skeletonVisible, activeTarget?.url, reloadKey]);

    const relayPeers = React.useMemo(
        () => (networkStatus?.tailscale.peers ?? []).filter((peer) => peer.online && peer.active && peer.connection === 'relay'),
        [networkStatus],
    );
    const directPeers = React.useMemo(
        () => (networkStatus?.tailscale.peers ?? []).filter((peer) => peer.online && peer.connection === 'direct'),
        [networkStatus],
    );
    const cacheTotal = liveStatus?.totalThumbs || effectiveAssetCount || 0;
    const cacheCount = liveStatus?.cachedThumbs ?? 0;
    const cacheRatio = cacheTotal > 0 ? Math.min(1, Math.max(0, cacheCount / cacheTotal)) : 0;

    const primaryChannel: 'cloudflare' | 'tailscale' | 'local' | 'public' = (() => {
        if (networkStatus?.via === 'cloudflare') return 'cloudflare';
        if (networkStatus?.via === 'tailscale') return 'tailscale';
        if (networkStatus?.via === 'local') return 'local';
        if (activeTarget?.isTailscaleHost) return 'tailscale';
        if (activeTarget?.hasAccessKeyPath) return 'cloudflare';
        return 'public';
    })();

    const diagHeaderBadge = (() => {
        if (hasOfflineCacheFallback) return t('gallery.diagCacheOfflineBadge');
        if (liveStatus?.source === 'cache') return t('gallery.diagCacheHitBadge');
        if (liveStatus?.source === 'network') return t('gallery.diagCacheNetworkBadge');
        if (Platform.OS !== 'web') return t('gallery.diagCacheWebViewBadge');
        return t('gallery.diagCacheStandbyBadge');
    })();

    const primaryChannelLabel = primaryChannel === 'cloudflare'
        ? t('gallery.diagCfLabel')
        : primaryChannel === 'tailscale'
            ? t('gallery.diagDirectLabel')
            : primaryChannel === 'local'
                ? t('gallery.diagLocalLabel')
                : t('gallery.diagPublicLabel');

    const primaryChannelAuthCopy = primaryChannel === 'cloudflare'
        ? (networkStatus?.cloudflare.authMode === 'token-cookie' || activeTarget?.hasAccessKeyPath
            ? t('gallery.diagCfNoLogin')
            : t('gallery.diagCfNoAuth'))
        : primaryChannel === 'tailscale'
            ? t('gallery.diagDirectAuthNote')
            : primaryChannel === 'local'
                ? t('gallery.diagLocalAuthNote')
                : t('gallery.diagCfNoAuth');

    const primaryChannelRtt = networkStatus?.rttMs ?? healthInfo?.rttMs ?? null;

    const diagPopoverOverlay = diagPopoverOpen && activeTarget ? (
        <View
            ref={diagPopoverRef}
            {...(Platform.OS === 'web'
                ? { role: 'dialog', 'aria-modal': false, 'aria-label': t('gallery.diagTitle') } as any
                : { accessibilityViewIsModal: false })}
            style={[
                styles.diagPopover,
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
            testID="gallery-diag-popover"
        >
            <ScrollView
                bounces={false}
                contentContainerStyle={styles.popoverScrollContent}
                keyboardShouldPersistTaps="handled"
            >
                <View style={styles.diagHeadRow}>
                    <Text style={[styles.diagTitle, { color: theme.colors.text }]}>
                        {t('gallery.diagTitle')}
                    </Text>
                    <View
                        style={[
                            styles.diagMiniPill,
                            {
                                backgroundColor: statusPillBg,
                                borderColor: statusPillBorder,
                            },
                        ]}
                    >
                        <Text style={[styles.diagMiniPillText, { color: theme.colors.text }]}>
                            {diagHeaderBadge}
                        </Text>
                    </View>
                </View>

                {isAuthRequired ? (
                    <GalleryWarningBox
                        detail={t('gallery.diagAuthAlertDetail')}
                        testID="gallery-diag-auth-alert"
                        title={t('gallery.diagAuthAlertTitle')}
                    />
                ) : hasOfflineCacheFallback ? (
                    <GalleryWarningBox
                        detail={t('gallery.diagOfflineCacheAlertDetail')}
                        testID="gallery-diag-offline-cache-alert"
                        title={t('gallery.diagOfflineCacheAlertTitle')}
                    />
                ) : relayPeers.length > 0 ? (
                    <GalleryWarningBox
                        detail={t('gallery.diagDerpAlertDetail')}
                        testID="gallery-diag-derp-alert"
                        title={t('gallery.diagDerpAlertTitle')}
                    />
                ) : null}

                <View
                    style={[
                        styles.diagSection,
                        {
                            backgroundColor: theme.colors.input.background,
                            borderColor: theme.colors.divider,
                        },
                    ]}
                    testID="gallery-diag-cache-section"
                >
                    <View style={styles.diagSectionHeader}>
                        <Text style={[styles.diagSectionTitle, { color: theme.colors.textSecondary }]}>
                            {t('gallery.diagCacheTitle')}
                        </Text>
                        {typeof liveStatus?.renderMs === 'number' ? (
                            <Text style={[styles.diagMetricValue, { color: theme.colors.text }]} testID="gallery-diag-render-ms">
                                {`${liveStatus.renderMs} ms`}
                            </Text>
                        ) : null}
                    </View>
                    {Platform.OS === 'web' && liveStatus && cacheTotal > 0 ? (
                        <>
                            <View style={[styles.diagBarTrack, { backgroundColor: theme.colors.divider }]}>
                                <View
                                    style={[
                                        styles.diagBarFill,
                                        {
                                            width: `${Math.round(cacheRatio * 100)}%`,
                                            backgroundColor: theme.colors.status.connected,
                                        },
                                    ]}
                                />
                            </View>
                            <Text style={[styles.diagDetailText, { color: theme.colors.textSecondary }]}>
                                {liveStatus.warming
                                    ? t('gallery.diagCacheWarming', { cached: cacheCount, total: cacheTotal })
                                    : t('gallery.diagCacheSummary', {
                                        cached: cacheCount,
                                        total: cacheTotal,
                                        size: formatByteSize(liveStatus.cachedBytes),
                                    })}
                            </Text>
                        </>
                    ) : networkStatus && networkStatus.cache.webpCount > 0 ? (
                        <Text style={[styles.diagDetailText, { color: theme.colors.textSecondary }]}>
                            {t('gallery.diagServerWebpReady', {
                                ready: networkStatus.cache.webpCount,
                                total: networkStatus.cache.assetCount || networkStatus.cache.webpCount,
                                size: formatByteSize(networkStatus.cache.webpBytes),
                            })}
                        </Text>
                    ) : (
                        <Text style={[styles.diagDetailText, { color: theme.colors.textSecondary }]}>
                            {t('gallery.diagCachePending')}
                        </Text>
                    )}
                    {Platform.OS === 'web' && isEmbeddedPhase ? (
                        <View style={styles.diagInlineActions}>
                            <GalleryActionButton
                                label={t('gallery.diagActionSync')}
                                onPress={() => sendGalleryCommand('sync-now')}
                                testID="gallery-diag-sync-button"
                                variant="secondary"
                            />
                            <GalleryActionButton
                                label={t('gallery.diagActionWarm')}
                                onPress={() => sendGalleryCommand('warm-cache')}
                                testID="gallery-diag-warm-button"
                                variant="ghost"
                            />
                        </View>
                    ) : null}
                </View>

                <View
                    style={[
                        styles.diagSection,
                        {
                            backgroundColor: theme.colors.input.background,
                            borderColor: theme.colors.divider,
                        },
                    ]}
                    testID="gallery-diag-channels-section"
                >
                    <Text style={[styles.diagSectionTitle, { color: theme.colors.textSecondary }]}>
                        {t('gallery.diagChannelsTitle')}
                    </Text>

                    <View style={styles.diagChannelRow}>
                        <View style={styles.diagChannelTextWrap}>
                            <Text style={[styles.diagChannelName, { color: theme.colors.text }]}>
                                {`${primaryChannelLabel} · ${activeTarget.safeDisplayUrl}`}
                            </Text>
                            <Text style={[styles.diagDetailText, { color: theme.colors.textSecondary }]}>
                                {primaryChannelAuthCopy}
                            </Text>
                            {typeof primaryChannelRtt === 'number' ? (
                                <Text style={[styles.diagDetailText, { color: theme.colors.textSecondary }]}>
                                    {primaryChannel === 'cloudflare' && networkStatus?.cfColo
                                        ? t('gallery.diagCfRtt', {
                                            rtt: primaryChannelRtt,
                                            colo: networkStatus.cfColo,
                                        })
                                        : primaryChannel === 'cloudflare'
                                            ? t('gallery.diagCfRttNoColo', { rtt: primaryChannelRtt })
                                            : t('gallery.diagDirectRtt', { rtt: primaryChannelRtt })}
                                </Text>
                            ) : null}
                        </View>
                    </View>

                    <View style={[styles.diagChannelRow, styles.diagChannelDivider, { borderTopColor: theme.colors.divider }]}>
                        <View style={styles.diagChannelTextWrap}>
                            <Text style={[styles.diagChannelName, { color: theme.colors.text }]}>
                                {t('gallery.diagTsLabel')}
                            </Text>
                            <Text style={[styles.diagDetailText, { color: theme.colors.textSecondary }]}>
                                {diagTesting && !networkStatus
                                    ? t('gallery.diagTsChecking')
                                    : diagFailed && !networkStatus
                                        ? t('gallery.diagProbeFailed')
                                        : networkStatus?.tailscale.available
                                            ? (networkStatus.tailscale.accountLabel
                                                ? t('gallery.diagTsLoggedIn', { account: networkStatus.tailscale.accountLabel })
                                                : t('gallery.diagTsRunning'))
                                            : t('gallery.diagTsUnavailable')}
                            </Text>
                            {relayPeers.map((peer, idx) => (
                                <Text
                                    key={`relay-${peer.hostName}-${idx}`}
                                    style={[styles.diagDetailText, { color: theme.colors.markdown.alerts.warning.title }]}
                                >
                                    {t('gallery.diagTsRelayPeer', { peer: peer.hostName, relay: peer.relay ?? 'derp' })}
                                </Text>
                            ))}
                            {directPeers.slice(0, 2).map((peer, idx) => (
                                <Text
                                    key={`direct-${peer.hostName}-${idx}`}
                                    style={[styles.diagDetailText, { color: theme.colors.markdown.alerts.tip.title }]}
                                >
                                    {t('gallery.diagTsDirectPeer', { peer: peer.hostName })}
                                </Text>
                            ))}
                        </View>
                    </View>

                    {activeTarget.hasAccessKeyPath ? (
                        <Text style={[styles.hintText, { color: theme.colors.textSecondary }]}>
                            {t('gallery.diagTokenHiddenHint')}
                        </Text>
                    ) : null}
                </View>

                <View style={styles.popoverActions}>
                    <View style={styles.popoverActionsLeft}>
                        <GalleryActionButton
                            icon="speedometer-outline"
                            label={diagTesting ? t('gallery.diagActionTesting') : t('gallery.diagActionRetest')}
                            loading={diagTesting}
                            onPress={() => {
                                runNetworkDiagnostics(activeTarget);
                                setProbeToken((token) => token + 1);
                            }}
                            testID="gallery-diag-retest-button"
                            variant="primary"
                        />
                        <GalleryActionButton
                            icon="link-outline"
                            label={t('gallery.diagActionConfig')}
                            onPress={() => openPopover('topbar')}
                            testID="gallery-diag-config-button"
                            variant="secondary"
                        />
                    </View>
                </View>
            </ScrollView>
        </View>
    ) : null;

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
                        backgroundColor: photoGlass
                            ? theme.colors.desktopSkin.sidebar
                            : photoSkinActive
                                ? theme.colors.desktopSkin.reducedSidebar
                                : theme.colors.header.background,
                        borderBottomColor: photoGlass ? theme.colors.desktopSkin.border : theme.colors.divider,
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
                    <Pressable
                        ref={statusPillTriggerRef}
                        accessibilityLabel={statusPresentation.label}
                        accessibilityRole="button"
                        accessibilityState={activeTarget ? { expanded: diagPopoverOpen } : { disabled: true }}
                        {...(Platform.OS === 'web' && activeTarget
                            ? { 'aria-expanded': diagPopoverOpen, 'aria-haspopup': 'dialog' } as any
                            : {})}
                        disabled={!activeTarget}
                        onBlur={() => setStatusPillFocused(false)}
                        onFocus={(event: any) => {
                            if (Platform.OS === 'web' && typeof event?.target?.matches === 'function') {
                                setStatusPillFocused(event.target.matches(':focus-visible'));
                            } else {
                                setStatusPillFocused(true);
                            }
                        }}
                        onHoverIn={Platform.OS === 'web' ? () => { if (activeTarget) setStatusPillHovered(true); } : undefined}
                        onHoverOut={Platform.OS === 'web' ? () => setStatusPillHovered(false) : undefined}
                        onPress={toggleDiagPopover}
                        style={({ pressed }) => [
                            styles.statusPill,
                            {
                                backgroundColor: activeTarget && (pressed || statusPillHovered || diagPopoverOpen)
                                    ? multiplyColorOpacity(statusPresentation.color, theme.dark ? 0.24 : 0.18)
                                    : statusPillBg,
                                borderColor: diagPopoverOpen ? theme.colors.accent : statusPillBorder,
                            },
                            Platform.OS === 'web' && statusPillFocused ? {
                                outlineWidth: 2,
                                outlineStyle: 'solid' as const,
                                outlineOffset: 2,
                                outlineColor: theme.colors.textLink,
                            } as any : null,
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
                        {activeTarget ? (
                            <Ionicons
                                name={diagPopoverOpen ? 'chevron-up' : 'chevron-down'}
                                size={12}
                                color={theme.colors.textSecondary}
                            />
                        ) : null}
                    </Pressable>
                    {showUrlInTopbar && activeTarget ? (
                        <Text
                            numberOfLines={1}
                            style={[styles.topbarUrl, { color: theme.colors.textSecondary }]}
                            testID="gallery-topbar-url"
                        >
                            {activeTarget.safeDisplayUrl}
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
            {Platform.OS !== 'web' && anyPopoverOpen ? (
                <Pressable
                    accessibilityElementsHidden
                    importantForAccessibility="no"
                    onPress={() => {
                        if (popoverOpen) closePopover({ restoreFocus: false });
                        if (diagPopoverOpen) closeDiagPopover({ restoreFocus: false });
                    }}
                    style={styles.nativePopoverBackdrop}
                    testID="gallery-native-popover-backdrop"
                />
            ) : null}

            {popoverOverlay}
            {diagPopoverOverlay}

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
                            <View style={styles.setupModeGrid} testID="gallery-setup-modes">
                                {(['cloudflare', 'tailscale'] as const).map((mode) => {
                                    const selected = setupMode === mode;
                                    const isCf = mode === 'cloudflare';
                                    return (
                                        <Pressable
                                            key={mode}
                                            accessibilityRole="button"
                                            accessibilityState={{ selected }}
                                            onBlur={() => setSetupModeFocused((cur) => (cur === mode ? null : cur))}
                                            onFocus={(event: any) => {
                                                if (Platform.OS === 'web' && typeof event?.target?.matches === 'function') {
                                                    setSetupModeFocused(event.target.matches(':focus-visible') ? mode : null);
                                                } else {
                                                    setSetupModeFocused(mode);
                                                }
                                            }}
                                            onHoverIn={Platform.OS === 'web' ? () => setSetupModeHovered(mode) : undefined}
                                            onHoverOut={Platform.OS === 'web' ? () => setSetupModeHovered((cur) => (cur === mode ? null : cur)) : undefined}
                                            onPress={() => setSetupMode(mode)}
                                            style={({ pressed }) => [
                                                styles.setupModeCard,
                                                {
                                                    backgroundColor: selected
                                                        ? theme.colors.surfaceSelected
                                                        : pressed
                                                            ? theme.colors.surfacePressed
                                                            : setupModeHovered === mode
                                                                ? theme.colors.surfaceHigh
                                                                : theme.colors.input.background,
                                                    borderColor: selected ? theme.colors.accent : theme.colors.divider,
                                                },
                                                Platform.OS === 'web' && setupModeFocused === mode ? {
                                                    outlineWidth: 2,
                                                    outlineStyle: 'solid' as const,
                                                    outlineOffset: 2,
                                                    outlineColor: theme.colors.textLink,
                                                } as any : null,
                                            ]}
                                            testID={`gallery-setup-mode-${mode}`}
                                        >
                                            <View style={styles.setupModeHeader}>
                                                <Text style={[styles.setupModeTitle, { color: theme.colors.text }]}>
                                                    {isCf ? t('gallery.setupModeCloudflareTitle') : t('gallery.setupModeTailscaleTitle')}
                                                </Text>
                                                <View
                                                    style={[
                                                        styles.diagMiniPill,
                                                        {
                                                            backgroundColor: isCf
                                                                ? multiplyColorOpacity(theme.colors.status.connected, theme.dark ? 0.16 : 0.12)
                                                                : theme.colors.surface,
                                                            borderColor: isCf
                                                                ? multiplyColorOpacity(theme.colors.status.connected, theme.dark ? 0.36 : 0.28)
                                                                : theme.colors.divider,
                                                        },
                                                    ]}
                                                >
                                                    <Text style={[styles.diagMiniPillText, { color: theme.colors.text }]}>
                                                        {isCf ? t('gallery.setupModeCloudflareBadge') : t('gallery.setupModeTailscaleBadge')}
                                                    </Text>
                                                </View>
                                            </View>
                                            <Text style={[styles.diagDetailText, { color: theme.colors.textSecondary }]}>
                                                {isCf ? t('gallery.setupModeCloudflareDesc') : t('gallery.setupModeTailscaleDesc')}
                                            </Text>
                                        </Pressable>
                                    );
                                })}
                            </View>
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
                                placeholder={
                                    setupMode === 'cloudflare'
                                        ? t('gallery.setupModeCloudflarePlaceholder')
                                        : t('gallery.setupModeTailscalePlaceholder')
                                }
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
                ) : isEmbeddedPhase ? (
                    <>
                        <GalleryFrame
                            dismissOverlayVisible={anyPopoverOpen}
                            dismissScrimRef={iframeScrimRef}
                            hostTheme={hostTheme}
                            iframeRef={iframeRef}
                            onDismissOverlay={() => {
                                if (popoverOpen) closePopover({ restoreFocus: false });
                                if (diagPopoverOpen) closeDiagPopover({ restoreFocus: false });
                            }}
                            onError={handleFrameError}
                            onLoadEnd={() => {
                                setFrameReady(true);
                                if (Platform.OS === 'web') {
                                    sendGalleryTheme(hostThemeRef.current, { force: true });
                                    sendGalleryCommand('get-status');
                                }
                            }}
                            origin={activeTarget.origin}
                            reloadKey={reloadKey}
                            title={healthInfo?.title ?? t('gallery.title')}
                            transparentBackground={photoGlass}
                            url={activeTarget.url}
                        />
                        <GallerySkeleton
                            backgroundColor={skeletonBackground}
                            visible={skeletonVisible}
                            windowWidth={windowWidth}
                        />
                    </>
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
                                    name={
                                        isAuthRequired
                                            ? 'lock-closed-outline'
                                            : showTailscaleGuidance
                                                ? 'radio-outline'
                                                : 'cloud-offline-outline'
                                    }
                                    size={20}
                                    color={isAuthRequired ? theme.colors.textDestructive : theme.colors.box.warning.text}
                                />
                                <Text style={[styles.cardTitle, { color: theme.colors.text }]}>
                                    {isAuthRequired
                                        ? t('gallery.offlineAuthTitle')
                                        : showTailscaleGuidance
                                            ? t('gallery.offlineTailscaleTitle')
                                            : t('gallery.offlineTitle')}
                                </Text>
                            </View>
                            <Text style={[styles.cardDesc, { color: theme.colors.textSecondary }]}>
                                {loadErrorMessage ?? (
                                    isAuthRequired
                                        ? t('gallery.offlineAuthDescription')
                                        : showTailscaleGuidance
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
                                                {activeTarget.safeDisplayUrl}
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
                                    {activeTarget.safeDisplayUrl}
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
    diagPopover: {
        position: 'absolute',
        left: theme.margins.md,
        width: 400,
        maxWidth: '92%',
        padding: theme.margins.lg,
        borderRadius: theme.borderRadius.xl,
        borderWidth: 1,
        shadowOffset: { width: 0, height: 10 },
        shadowRadius: 24,
        elevation: 8,
        zIndex: 40,
    },
    diagHeadRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: theme.margins.sm,
    },
    diagTitle: {
        fontSize: 13.5,
        flexShrink: 1,
        ...Typography.default('semiBold'),
    },
    diagMiniPill: {
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: 999,
        borderWidth: StyleSheet.hairlineWidth,
        flexShrink: 0,
    },
    diagMiniPillText: {
        fontSize: 11,
        ...Typography.default('semiBold'),
    },
    diagSection: {
        paddingHorizontal: theme.margins.md,
        paddingVertical: 10,
        borderRadius: theme.borderRadius.lg,
        borderWidth: StyleSheet.hairlineWidth,
        gap: 6,
    },
    diagSectionHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: theme.margins.sm,
    },
    diagSectionTitle: {
        fontSize: 11.5,
        flexShrink: 1,
        ...Typography.default('semiBold'),
    },
    diagMetricValue: {
        fontSize: 14,
        ...Typography.mono(),
    },
    diagBarTrack: {
        height: 6,
        borderRadius: 999,
        overflow: 'hidden',
    },
    diagBarFill: {
        height: '100%',
        borderRadius: 999,
    },
    diagDetailText: {
        fontSize: 11.5,
        lineHeight: 16.5,
        ...Typography.default(),
    },
    diagInlineActions: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 6,
        marginTop: 2,
    },
    diagChannelRow: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: theme.margins.sm,
        paddingTop: 2,
    },
    diagChannelDivider: {
        borderTopWidth: StyleSheet.hairlineWidth,
        paddingTop: 8,
        marginTop: 4,
    },
    diagChannelTextWrap: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
    diagChannelName: {
        fontSize: 12,
        ...Typography.default('semiBold'),
    },
    setupModeGrid: {
        gap: theme.margins.sm,
    },
    setupModeCard: {
        paddingHorizontal: theme.margins.md,
        paddingVertical: 10,
        borderRadius: theme.borderRadius.lg,
        borderWidth: 1,
        gap: 4,
    },
    setupModeHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: theme.margins.sm,
        flexWrap: 'wrap',
    },
    setupModeTitle: {
        fontSize: 13,
        ...Typography.default('semiBold'),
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
