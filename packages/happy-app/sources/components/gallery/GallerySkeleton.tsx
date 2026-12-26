import * as React from 'react';
import { AccessibilityInfo, Animated, Platform, View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { multiplyColorOpacity } from '@/utils/colorOpacity';

export interface GallerySkeletonProps {
    visible: boolean;
    windowWidth: number;
    backgroundColor?: string;
}

const FADE_OUT_MS = 180;
const PULSE_HALF_MS = 720;

export const GallerySkeleton = React.memo(function GallerySkeleton({
    visible,
    windowWidth,
    backgroundColor,
}: GallerySkeletonProps) {
    const { theme } = useUnistyles();
    const [mounted, setMounted] = React.useState(visible);
    const [measuredWidth, setMeasuredWidth] = React.useState<number | null>(null);
    const [reduceMotion, setReduceMotion] = React.useState(false);

    const fadeAnim = React.useRef(new Animated.Value(visible ? 1 : 0)).current;
    const pulseAnim = React.useRef(new Animated.Value(0.65)).current;

    React.useEffect(() => {
        let cancelled = false;
        if (typeof AccessibilityInfo?.isReduceMotionEnabled === 'function') {
            void AccessibilityInfo.isReduceMotionEnabled()
                .then((enabled) => {
                    if (!cancelled) setReduceMotion(Boolean(enabled));
                })
                .catch(() => {});
        }
        const sub = typeof AccessibilityInfo?.addEventListener === 'function'
            ? AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
                setReduceMotion(Boolean(enabled));
            })
            : null;
        return () => {
            cancelled = true;
            sub?.remove?.();
        };
    }, []);

    React.useEffect(() => {
        if (visible) {
            setMounted(true);
            fadeAnim.stopAnimation();
            fadeAnim.setValue(1);
            return;
        }
        if (!mounted) return;
        if (reduceMotion) {
            fadeAnim.setValue(0);
            setMounted(false);
            return;
        }
        const anim = Animated.timing(fadeAnim, {
            toValue: 0,
            duration: FADE_OUT_MS,
            useNativeDriver: Platform.OS !== 'web',
        });
        anim.start(({ finished }) => {
            if (finished) setMounted(false);
        });
        return () => anim.stop();
    }, [fadeAnim, mounted, reduceMotion, visible]);

    React.useEffect(() => {
        if (!mounted || !visible || reduceMotion) {
            pulseAnim.stopAnimation();
            pulseAnim.setValue(0.72);
            return;
        }
        const loop = Animated.loop(
            Animated.sequence([
                Animated.timing(pulseAnim, {
                    toValue: 1,
                    duration: PULSE_HALF_MS,
                    useNativeDriver: Platform.OS !== 'web',
                }),
                Animated.timing(pulseAnim, {
                    toValue: 0.45,
                    duration: PULSE_HALF_MS,
                    useNativeDriver: Platform.OS !== 'web',
                }),
            ]),
        );
        loop.start();
        return () => loop.stop();
    }, [mounted, pulseAnim, reduceMotion, visible]);

    if (!mounted && !visible) return null;

    const effectiveWidth = measuredWidth && measuredWidth > 0 ? measuredWidth : windowWidth;
    const showSidebar = effectiveWidth >= 820;
    const contentWidth = showSidebar ? effectiveWidth - 224 : effectiveWidth;
    const columns = contentWidth >= 860 ? 3 : contentWidth >= 540 ? 2 : 1;
    const cardCount = columns === 3 ? 6 : columns === 2 ? 4 : 3;

    const shellBg = backgroundColor ?? theme.colors.groupped.background;
    const cardBg = theme.colors.surface;
    const borderCol = theme.colors.divider;
    const boneStrong = multiplyColorOpacity(theme.colors.text, theme.dark ? 0.11 : 0.08);
    const boneSoft = multiplyColorOpacity(theme.colors.text, theme.dark ? 0.07 : 0.05);
    const accentBone = multiplyColorOpacity(theme.colors.accent, theme.dark ? 0.22 : 0.16);

    return (
        <Animated.View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            onLayout={(event) => {
                const nextWidth = Math.round(event.nativeEvent.layout.width);
                if (nextWidth > 0 && nextWidth !== measuredWidth) {
                    setMeasuredWidth(nextWidth);
                }
            }}
            style={[
                styles.overlay,
                {
                    backgroundColor: shellBg,
                    opacity: visible ? 1 : fadeAnim,
                    pointerEvents: visible ? 'auto' : 'none',
                },
            ]}
            testID="gallery-skeleton-overlay"
        >
            {showSidebar ? (
                <View
                    style={[
                        styles.sidebar,
                        {
                            backgroundColor: cardBg,
                            borderRightColor: borderCol,
                        },
                    ]}
                    testID="gallery-skeleton-sidebar"
                >
                    <View style={styles.brandRow}>
                        <Animated.View style={[styles.brandIcon, { backgroundColor: accentBone, opacity: pulseAnim }]} />
                        <Animated.View style={[styles.line, styles.w60, { backgroundColor: boneStrong, opacity: pulseAnim }]} />
                    </View>
                    <View style={styles.navGroup}>
                        <Animated.View style={[styles.navItem, { backgroundColor: accentBone, opacity: pulseAnim }]} />
                        <Animated.View style={[styles.navItem, { backgroundColor: boneSoft, opacity: pulseAnim }]} />
                    </View>
                    <View style={styles.navGroup}>
                        <Animated.View style={[styles.navItem, { backgroundColor: boneSoft, opacity: pulseAnim }]} />
                        <Animated.View style={[styles.navItem, { backgroundColor: boneSoft, opacity: pulseAnim }]} />
                        <Animated.View style={[styles.navItem, { backgroundColor: boneSoft, opacity: pulseAnim }]} />
                        <Animated.View style={[styles.navItem, { backgroundColor: boneSoft, opacity: pulseAnim }]} />
                    </View>
                </View>
            ) : null}

            <View style={styles.main}>
                <View style={[styles.headerRow, { borderBottomColor: borderCol }]}>
                    <View style={styles.headerLeft}>
                        <Animated.View style={[styles.titleBone, { backgroundColor: boneStrong, opacity: pulseAnim }]} />
                        <Animated.View style={[styles.line, styles.w40, { backgroundColor: boneSoft, opacity: pulseAnim }]} />
                    </View>
                    {contentWidth >= 460 ? (
                        <Animated.View style={[styles.searchBone, { backgroundColor: boneSoft, borderColor: borderCol, opacity: pulseAnim }]} />
                    ) : null}
                </View>

                <View style={styles.content}>
                    <Animated.View style={[styles.line, styles.introBone, { backgroundColor: boneSoft, opacity: pulseAnim }]} />
                    <View style={styles.grid} testID="gallery-skeleton-grid">
                        {Array.from({ length: cardCount }, (_, idx) => (
                            <View
                                key={`skel-card-${idx}`}
                                style={[
                                    styles.card,
                                    {
                                        backgroundColor: cardBg,
                                        borderColor: borderCol,
                                        width: columns === 3 ? '31.8%' : columns === 2 ? '48.6%' : '100%',
                                    },
                                ]}
                            >
                                <View style={styles.mosaic}>
                                    <Animated.View style={[styles.mosaicMain, { backgroundColor: boneStrong, opacity: pulseAnim }]} />
                                    <View style={styles.mosaicSide}>
                                        <Animated.View style={[styles.mosaicSub, { backgroundColor: boneSoft, opacity: pulseAnim }]} />
                                        <Animated.View style={[styles.mosaicSub, { backgroundColor: boneSoft, opacity: pulseAnim }]} />
                                    </View>
                                </View>
                                <View style={styles.cardBody}>
                                    <Animated.View style={[styles.line, styles.w60, { backgroundColor: boneStrong, opacity: pulseAnim }]} />
                                    <Animated.View style={[styles.line, styles.w90, { backgroundColor: boneSoft, opacity: pulseAnim }]} />
                                    <View style={styles.pillRow}>
                                        <Animated.View style={[styles.pillBone, { backgroundColor: boneSoft, opacity: pulseAnim }]} />
                                        <Animated.View style={[styles.pillBone, { backgroundColor: boneSoft, opacity: pulseAnim }]} />
                                    </View>
                                </View>
                            </View>
                        ))}
                    </View>
                </View>
            </View>
        </Animated.View>
    );
});

const styles = StyleSheet.create((theme) => ({
    overlay: {
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 5,
        flexDirection: 'row',
        overflow: 'hidden',
    },
    sidebar: {
        width: 224,
        paddingHorizontal: 14,
        paddingVertical: 16,
        borderRightWidth: StyleSheet.hairlineWidth,
        gap: 18,
    },
    brandRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingHorizontal: 6,
    },
    brandIcon: {
        width: 26,
        height: 26,
        borderRadius: theme.borderRadius.md,
    },
    navGroup: {
        gap: 8,
    },
    navItem: {
        height: 32,
        borderRadius: theme.borderRadius.md,
    },
    main: {
        flex: 1,
        minWidth: 0,
    },
    headerRow: {
        height: 54,
        paddingHorizontal: theme.margins.xl,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        borderBottomWidth: StyleSheet.hairlineWidth,
        gap: theme.margins.md,
    },
    headerLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        flex: 1,
    },
    titleBone: {
        width: 72,
        height: 20,
        borderRadius: 6,
    },
    searchBone: {
        width: 220,
        height: 32,
        borderRadius: 999,
        borderWidth: StyleSheet.hairlineWidth,
    },
    content: {
        flex: 1,
        padding: theme.margins.xl,
        gap: theme.margins.lg,
    },
    introBone: {
        width: '48%',
        maxWidth: 360,
    },
    grid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 14,
    },
    card: {
        borderRadius: theme.borderRadius.xl,
        borderWidth: StyleSheet.hairlineWidth,
        overflow: 'hidden',
    },
    mosaic: {
        height: 176,
        flexDirection: 'row',
        gap: 2,
    },
    mosaicMain: {
        flex: 1.55,
    },
    mosaicSide: {
        flex: 1,
        gap: 2,
    },
    mosaicSub: {
        flex: 1,
    },
    cardBody: {
        padding: 13,
        gap: 9,
    },
    line: {
        height: 11,
        borderRadius: 6,
    },
    w40: { width: '40%' },
    w60: { width: '60%' },
    w90: { width: '90%' },
    pillRow: {
        flexDirection: 'row',
        gap: 6,
        marginTop: 2,
    },
    pillBone: {
        width: 64,
        height: 18,
        borderRadius: 999,
    },
}));
