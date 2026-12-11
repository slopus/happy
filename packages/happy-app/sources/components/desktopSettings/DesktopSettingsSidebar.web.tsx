import * as React from 'react';
import { Image, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Typography } from '@/constants/Typography';
import { useWebPopoverDismiss } from '@/hooks/useWebPopoverDismiss';
import { t } from '@/text';
import {
    getDesktopSettingsItemById,
    getDesktopSettingsNavGroups,
    getSearchableDesktopSettingsItems,
    isZhLocale,
    searchDesktopSettings,
    type DesktopSettingsNavItem,
    type DesktopSettingsSectionId,
} from './desktopSettingsNav.web';
import { useDesktopSettingsSidebarData } from './DesktopSettingsSidebarData.web';

export type DesktopSettingsSidebarProps = {
    activeSection: DesktopSettingsSectionId;
    onSelectSection: (item: DesktopSettingsNavItem) => void;
    compact?: boolean;
};

function getInitials(name: string | null): string {
    if (!name) return '';
    const trimmed = name.trim();
    if (!trimmed) return '';
    return trimmed.slice(0, 1).toUpperCase();
}

function shouldShowFocusRing(event: any): boolean {
    const target = event?.target;
    if (Platform?.OS === 'web' && typeof target?.matches === 'function') {
        return target.matches(':focus-visible');
    }
    return true;
}

/**
 * Prevents settings keyboard listeners from stealing Escape or search shortcuts
 * when another dialog/confirm/picker is mounted above the settings modal.
 */
export function isEventOwnedBySettingsModal(
    sidebarNode: unknown,
    target: EventTarget | null,
    doc: Document | undefined = typeof document === 'undefined' ? undefined : document,
): boolean {
    if (!doc) return true;
    const element = sidebarNode as { closest?: (selector: string) => Element | null } | null;
    const modalRoot = typeof element?.closest === 'function'
        ? element.closest('[data-testid="desktop-modal-root"]')
        : null;
    if (!modalRoot) return true;

    if (
        typeof Node !== 'undefined'
        && target instanceof Node
        && target !== doc.body
        && target !== doc.documentElement
        && !modalRoot.contains(target)
    ) {
        return false;
    }

    if (typeof doc.querySelectorAll === 'function' && typeof modalRoot.compareDocumentPosition === 'function') {
        const followingBit = typeof Node !== 'undefined' ? Node.DOCUMENT_POSITION_FOLLOWING : 4;
        const overlays = doc.querySelectorAll('[aria-modal="true"], [role="dialog"]');
        for (const overlay of Array.from(overlays)) {
            if (modalRoot.contains(overlay) || overlay.contains(modalRoot)) continue;
            if ((modalRoot.compareDocumentPosition(overlay) & followingBit) !== 0) {
                return false;
            }
        }
    }

    return true;
}

export const DesktopSettingsSidebar = React.memo(function DesktopSettingsSidebar({
    activeSection,
    onSelectSection,
    compact = false,
}: DesktopSettingsSidebarProps) {
    const { theme } = useUnistyles();
    const {
        showDeveloper,
        onlineMachineCount,
        profileDisplayName,
        profileAvatarUrl,
    } = useDesktopSettingsSidebarData();
    const isZh = isZhLocale();
    const [query, setQuery] = React.useState('');
    const [compactSearchOpen, setCompactSearchOpen] = React.useState(false);
    const [searchFocused, setSearchFocused] = React.useState(false);
    const [activeResultIndex, setActiveResultIndex] = React.useState(0);
    const sidebarRef = React.useRef<any>(null);
    const searchInputRef = React.useRef<any>(null);

    React.useEffect(() => {
        if (!compact && compactSearchOpen) {
            setCompactSearchOpen(false);
        }
    }, [compact, compactSearchOpen]);

    const navGroups = React.useMemo(() => getDesktopSettingsNavGroups(showDeveloper), [showDeveloper]);
    const searchableItems = React.useMemo(() => getSearchableDesktopSettingsItems(showDeveloper), [showDeveloper]);
    const results = React.useMemo(
        () => searchDesktopSettings(query, searchableItems, isZh),
        [query, searchableItems, isZh],
    );
    const isSearching = query.trim().length > 0;
    const expanded = !compact || compactSearchOpen;
    const clampedResultIndex = results.length > 0 ? Math.min(activeResultIndex, results.length - 1) : 0;

    const clearSearch = React.useCallback(() => {
        setQuery('');
        setActiveResultIndex(0);
    }, []);

    const dismissCompactOverlay = React.useCallback(() => {
        clearSearch();
        setCompactSearchOpen(false);
    }, [clearSearch]);

    useWebPopoverDismiss({
        enabled: compact && compactSearchOpen,
        isInside: (target) => {
            const container = sidebarRef.current as { contains?: (node: Node) => boolean } | null;
            return Boolean(container?.contains?.(target));
        },
        onDismiss: dismissCompactOverlay,
    });

    const selectItem = React.useCallback((item: DesktopSettingsNavItem) => {
        clearSearch();
        setCompactSearchOpen(false);
        onSelectSection(item);
    }, [clearSearch, onSelectSection]);

    const escapeStateRef = React.useRef({ isSearching, compact, compactSearchOpen, swallowNextKeyUp: false });
    escapeStateRef.current.isSearching = isSearching;
    escapeStateRef.current.compact = compact;
    escapeStateRef.current.compactSearchOpen = compactSearchOpen;

    // Capture Escape keydown, key-repeat, and matching keyup before React Native Web Modal's
    // document keyup listener dismisses the settings dialog, while respecting higher-layer modals.
    React.useEffect(() => {
        if (Platform.OS !== 'web' || typeof window === 'undefined') return;
        const handleEscapeKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || event.isComposing) return;
            if (!isEventOwnedBySettingsModal(sidebarRef.current, event.target)) return;
            const current = escapeStateRef.current;
            if (event.repeat && current.swallowNextKeyUp) {
                event.preventDefault();
                event.stopPropagation();
                event.stopImmediatePropagation();
                return;
            }
            const searchVisible = (!current.compact || current.compactSearchOpen) && current.isSearching;
            if (!searchVisible && !(current.compact && current.compactSearchOpen)) return;
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            current.swallowNextKeyUp = true;
            if (searchVisible) {
                clearSearch();
            } else {
                setCompactSearchOpen(false);
            }
        };
        const handleEscapeKeyUp = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            if (!escapeStateRef.current.swallowNextKeyUp) return;
            escapeStateRef.current.swallowNextKeyUp = false;
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
        };
        window.addEventListener('keydown', handleEscapeKeyDown, true);
        window.addEventListener('keyup', handleEscapeKeyUp, true);
        return () => {
            window.removeEventListener('keydown', handleEscapeKeyDown, true);
            window.removeEventListener('keyup', handleEscapeKeyUp, true);
        };
    }, [clearSearch]);

    // Mirror T3 Code's `/` and Cmd/Ctrl+F search focus shortcuts inside the settings modal.
    React.useEffect(() => {
        if (Platform.OS !== 'web' || typeof window === 'undefined') return;
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.defaultPrevented || event.isComposing) return;
            const isFind = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f';
            const isSlash = event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey;
            if (!isFind && !isSlash) return;
            if (!isEventOwnedBySettingsModal(sidebarRef.current, event.target)) return;
            const target = event.target;
            if (
                isSlash
                && target instanceof HTMLElement
                && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
            ) {
                return;
            }
            event.preventDefault();
            if (escapeStateRef.current.compact) {
                setCompactSearchOpen(true);
            }
            requestAnimationFrame(() => {
                searchInputRef.current?.focus?.();
                searchInputRef.current?.select?.();
            });
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, []);

    const handleSearchKeyDown = React.useCallback((event: any) => {
        if (event?.defaultPrevented) return;
        const key = event?.nativeEvent?.key ?? event?.key;
        if (key === 'Escape' && isSearching) {
            event.preventDefault?.();
            event.stopPropagation?.();
            clearSearch();
            return;
        }
        if (key === 'Escape' && compact && compactSearchOpen) {
            event.preventDefault?.();
            event.stopPropagation?.();
            setCompactSearchOpen(false);
            return;
        }
        if (!isSearching || results.length === 0) return;
        if (key === 'ArrowDown') {
            event.preventDefault?.();
            setActiveResultIndex((prev) => (prev + 1) % results.length);
            return;
        }
        if (key === 'ArrowUp') {
            event.preventDefault?.();
            setActiveResultIndex((prev) => (prev - 1 + results.length) % results.length);
            return;
        }
        if (key === 'Enter') {
            event.preventDefault?.();
            const chosen = results[clampedResultIndex];
            if (chosen) selectItem(chosen.item);
        }
    }, [clampedResultIndex, clearSearch, compact, compactSearchOpen, isSearching, results, selectItem]);

    const profileItem = React.useMemo(() => getDesktopSettingsItemById('profile'), []);
    const profileActive = activeSection === 'profile';

    const textColor = theme.colors.text ?? theme.colors.header.tint;
    const secondaryColor = theme.colors.textSecondary ?? theme.colors.header.tint;
    const accentColor = theme.colors.accent ?? theme.colors.header.tint;
    const linkColor = theme.colors.textLink ?? theme.colors.header.tint;
    const inputPlaceholder = theme.colors.input?.placeholder ?? secondaryColor;
    const connectedColor = theme.colors.status?.connected ?? accentColor;

    const ScrollContainer = ScrollView ?? View;
    const InputComponent = TextInput;

    const sidebarBody = (
        <View
            ref={sidebarRef}
            accessibilityRole={'navigation' as any}
            accessibilityLabel={t('settings.title')}
            testID="desktop-settings-sidebar"
            style={[
                styles.sidebar,
                compact && !compactSearchOpen && styles.sidebarCompact,
                compact && compactSearchOpen && styles.sidebarCompactOverlay,
            ]}
        >
            <View style={[styles.searchSection, !expanded && styles.searchSectionCompact]}>
                {expanded && InputComponent ? (
                    <View
                        style={[
                            styles.searchBox,
                            searchFocused && { borderColor: linkColor },
                        ]}
                    >
                        <Ionicons name="search-outline" size={15} color={secondaryColor} />
                        <InputComponent
                            ref={searchInputRef}
                            value={query}
                            onChangeText={(next: string) => {
                                setQuery(next);
                                setActiveResultIndex(0);
                            }}
                            onFocus={() => setSearchFocused(true)}
                            onBlur={() => setSearchFocused(false)}
                            placeholder={isZh ? '搜索设置' : 'Search settings'}
                            placeholderTextColor={inputPlaceholder}
                            accessibilityLabel={isZh ? '搜索设置' : 'Search settings'}
                            testID="desktop-settings-search-input"
                            style={[
                                styles.searchInput,
                                Platform?.OS === 'web' && ({ outlineStyle: 'none', outlineWidth: 0 } as any),
                            ]}
                            {...({ onKeyDown: handleSearchKeyDown } as any)}
                        />
                        {isSearching ? (
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={isZh ? '清除搜索' : 'Clear search'}
                                onPress={() => {
                                    clearSearch();
                                    searchInputRef.current?.focus?.();
                                }}
                                style={({ pressed }) => [styles.clearButton, pressed && styles.navHover]}
                                testID="desktop-settings-search-clear"
                            >
                                <Ionicons name="close" size={14} color={secondaryColor} />
                            </Pressable>
                        ) : (
                            <View style={styles.kbdBadge} accessible={false}>
                                <Text style={styles.kbdText}>/</Text>
                            </View>
                        )}
                    </View>
                ) : (
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={isZh ? '搜索设置' : 'Search settings'}
                        onPress={() => {
                            setCompactSearchOpen(true);
                            if (typeof requestAnimationFrame === 'function') {
                                requestAnimationFrame(() => searchInputRef.current?.focus?.());
                            }
                        }}
                        style={({ pressed }) => [styles.compactSearchButton, pressed && styles.navHover]}
                        testID="desktop-settings-compact-search"
                    >
                        <Ionicons name="search-outline" size={17} color={secondaryColor} />
                    </Pressable>
                )}
            </View>

            <ScrollContainer
                style={styles.scroll}
                contentContainerStyle={[styles.scrollContent, !expanded && styles.scrollContentCompact]}
                showsVerticalScrollIndicator={false}
            >
                {expanded && isSearching ? (
                    results.length === 0 ? (
                        <Text style={styles.emptySearch} testID="desktop-settings-search-empty">
                            {isZh ? '未找到相关设置' : 'No settings found'}
                        </Text>
                    ) : (
                        <View style={styles.searchResults} testID="desktop-settings-search-results">
                            {results.map((result, index) => {
                                const highlighted = index === clampedResultIndex;
                                return (
                                    <NavRow
                                        key={result.item.id}
                                        testID={`desktop-settings-search-result-${result.item.id}`}
                                        icon={result.item.icon}
                                        label={result.label}
                                        subtitle={result.groupLabel}
                                        active={highlighted}
                                        compact={false}
                                        accentColor={accentColor}
                                        textColor={textColor}
                                        secondaryColor={secondaryColor}
                                        focusColor={linkColor}
                                        onHover={() => setActiveResultIndex(index)}
                                        onPress={() => selectItem(result.item)}
                                    />
                                );
                            })}
                        </View>
                    )
                ) : (
                    <View style={styles.groups}>
                        {navGroups.map((group) => (
                            <View
                                key={group.id}
                                style={[styles.group, !expanded && styles.groupCompact]}
                            >
                                {expanded && !group.headingHidden ? (
                                    <Text style={styles.groupHeading} numberOfLines={1}>
                                        {group.getHeading(isZh)}
                                    </Text>
                                ) : null}
                                <View style={styles.groupItems}>
                                    {group.items.map((item) => {
                                        const active = activeSection === item.id;
                                        const label = item.getLabel(isZh);
                                        const badge = item.id === 'machines' && onlineMachineCount > 0 ? onlineMachineCount : undefined;
                                        return (
                                            <NavRow
                                                key={item.id}
                                                testID={`desktop-settings-nav-${item.id}`}
                                                icon={item.icon}
                                                label={label}
                                                active={active}
                                                compact={!expanded}
                                                badge={badge}
                                                badgeDotColor={connectedColor}
                                                accentColor={accentColor}
                                                textColor={textColor}
                                                secondaryColor={secondaryColor}
                                                focusColor={linkColor}
                                                onPress={() => selectItem(item)}
                                            />
                                        );
                                    })}
                                </View>
                            </View>
                        ))}
                    </View>
                )}
            </ScrollContainer>

            <View style={[styles.footer, !expanded && styles.footerCompact]}>
                <ProfileFooterButton
                    active={profileActive}
                    compact={!expanded}
                    displayName={profileDisplayName}
                    avatarUrl={profileAvatarUrl}
                    profileLabel={profileItem.getLabel(isZh)}
                    accentColor={accentColor}
                    textColor={textColor}
                    secondaryColor={secondaryColor}
                    focusColor={linkColor}
                    onPress={() => selectItem(profileItem)}
                />
            </View>
        </View>
    );

    if (compact) {
        // Reserve the 56px in-flow rail slot so expanding the overlay does not shift the right pane.
        return <View style={styles.compactSlot}>{sidebarBody}</View>;
    }
    return sidebarBody;
});

const NavRow = React.memo(function NavRow({
    testID,
    icon,
    label,
    subtitle,
    active,
    compact,
    badge,
    badgeDotColor,
    accentColor,
    textColor,
    secondaryColor,
    focusColor,
    onHover,
    onPress,
}: {
    testID: string;
    icon: DesktopSettingsNavItem['icon'];
    label: string;
    subtitle?: string;
    active: boolean;
    compact: boolean;
    badge?: number;
    badgeDotColor?: string;
    accentColor: string;
    textColor: string;
    secondaryColor: string;
    focusColor: string;
    onHover?: () => void;
    onPress: () => void;
}) {
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    const webTitle = Platform?.OS === 'web' && compact ? ({ title: label } as any) : {};

    return (
        <Pressable
            {...webTitle}
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected: active }}
            onPress={onPress}
            onHoverIn={Platform?.OS === 'web' ? () => {
                setHovered(true);
                onHover?.();
            } : undefined}
            onHoverOut={Platform?.OS === 'web' ? () => setHovered(false) : undefined}
            onFocus={(event: any) => setFocused(shouldShowFocusRing(event))}
            onBlur={() => setFocused(false)}
            style={({ pressed }) => [
                styles.navRow,
                compact && styles.navRowCompact,
                subtitle && styles.navRowMultiline,
                !active && (hovered || pressed) && styles.navHover,
                active && styles.navActive,
                focused && { borderColor: focusColor },
                Platform?.OS === 'web' && ({ outlineStyle: 'none', outlineWidth: 0 } as any),
            ]}
        >
            {active && !compact ? <View style={[styles.activeIndicator, { backgroundColor: accentColor }]} /> : null}
            <Ionicons
                name={icon}
                size={17}
                color={active ? accentColor : secondaryColor}
            />
            {!compact ? (
                <View style={styles.navCopy}>
                    <Text
                        numberOfLines={1}
                        style={[
                            styles.navLabel,
                            { color: textColor },
                            active && styles.navLabelActive,
                        ]}
                    >
                        {label}
                    </Text>
                    {subtitle ? (
                        <Text numberOfLines={1} style={styles.navSubtitle}>
                            {subtitle}
                        </Text>
                    ) : null}
                </View>
            ) : null}
            {!compact && badge !== undefined ? (
                <View style={styles.countBadge}>
                    <View style={[styles.countDot, { backgroundColor: badgeDotColor ?? accentColor }]} />
                    <Text style={styles.countText}>{badge}</Text>
                </View>
            ) : null}
        </Pressable>
    );
});

const ProfileFooterButton = React.memo(function ProfileFooterButton({
    active,
    compact,
    displayName,
    avatarUrl,
    profileLabel,
    accentColor,
    textColor,
    secondaryColor,
    focusColor,
    onPress,
}: {
    active: boolean;
    compact: boolean;
    displayName: string | null;
    avatarUrl: string | null;
    profileLabel: string;
    accentColor: string;
    textColor: string;
    secondaryColor: string;
    focusColor: string;
    onPress: () => void;
}) {
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    const initials = getInitials(displayName);
    const webTitle = Platform?.OS === 'web' && compact ? ({ title: displayName ?? profileLabel } as any) : {};

    return (
        <Pressable
            {...webTitle}
            testID="desktop-settings-nav-profile"
            accessibilityRole="button"
            accessibilityLabel={displayName ? `${displayName} · ${profileLabel}` : profileLabel}
            accessibilityState={{ selected: active }}
            onPress={onPress}
            onHoverIn={Platform?.OS === 'web' ? () => setHovered(true) : undefined}
            onHoverOut={Platform?.OS === 'web' ? () => setHovered(false) : undefined}
            onFocus={(event: any) => setFocused(shouldShowFocusRing(event))}
            onBlur={() => setFocused(false)}
            style={({ pressed }) => [
                styles.footerButton,
                compact && styles.footerButtonCompact,
                !active && (hovered || pressed) && styles.navHover,
                active && styles.navActive,
                focused && { borderColor: focusColor },
                Platform?.OS === 'web' && ({ outlineStyle: 'none', outlineWidth: 0 } as any),
            ]}
        >
            <View style={styles.avatarCircle}>
                {avatarUrl && Image ? (
                    <Image source={{ uri: avatarUrl }} style={styles.avatarImage} />
                ) : initials ? (
                    <Text style={[styles.avatarInitial, { color: active ? accentColor : textColor }]}>
                        {initials}
                    </Text>
                ) : (
                    <Ionicons name="person-outline" size={15} color={active ? accentColor : secondaryColor} />
                )}
            </View>
            {!compact ? (
                <View style={styles.footerCopy}>
                    <Text numberOfLines={1} style={[styles.footerName, { color: textColor }]}>
                        {displayName || profileLabel}
                    </Text>
                    {displayName ? (
                        <Text numberOfLines={1} style={styles.footerSubtitle}>
                            {profileLabel}
                        </Text>
                    ) : null}
                </View>
            ) : null}
        </Pressable>
    );
});

const styles = StyleSheet.create((theme) => ({
    compactSlot: {
        width: 56,
        flexShrink: 0,
        position: 'relative',
        zIndex: 20,
        minHeight: 0,
    },
    sidebar: {
        width: 236,
        flexShrink: 0,
        backgroundColor: theme.colors.surface,
        borderRightWidth: StyleSheet.hairlineWidth,
        borderRightColor: theme.colors.divider,
        flexDirection: 'column',
        minHeight: 0,
    },
    sidebarCompact: {
        width: 56,
        flex: 1,
    },
    sidebarCompactOverlay: {
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: 0,
        zIndex: 20,
        width: 252,
        boxShadow: `8px 0 24px ${theme.colors.shadow.color}`,
    },
    searchSection: {
        paddingHorizontal: 10,
        paddingTop: 12,
        paddingBottom: 8,
    },
    searchSectionCompact: {
        alignItems: 'center',
        paddingHorizontal: 8,
    },
    searchBox: {
        height: 34,
        borderRadius: 8,
        paddingHorizontal: 9,
        gap: 7,
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: theme.colors.input?.background ?? theme.colors.surfacePressed,
        borderWidth: 1,
        borderColor: theme.colors.divider,
    },
    searchInput: {
        flex: 1,
        minWidth: 0,
        fontSize: 13,
        lineHeight: 18,
        paddingVertical: 0,
        color: theme.colors.input?.text ?? theme.colors.text ?? theme.colors.header.tint,
        ...Typography.default('regular'),
    },
    clearButton: {
        width: 20,
        height: 20,
        borderRadius: 5,
        alignItems: 'center',
        justifyContent: 'center',
    },
    kbdBadge: {
        minWidth: 20,
        height: 20,
        paddingHorizontal: 5,
        borderRadius: 5,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.colors.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
    },
    kbdText: {
        fontSize: 11,
        lineHeight: 14,
        color: theme.colors.textSecondary ?? theme.colors.header.tint,
        ...Typography.default('semiBold'),
    },
    compactSearchButton: {
        width: 36,
        height: 34,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
    scroll: {
        flex: 1,
        minHeight: 0,
    },
    scrollContent: {
        paddingHorizontal: 8,
        paddingTop: 4,
        paddingBottom: 14,
    },
    scrollContentCompact: {
        paddingHorizontal: 6,
    },
    groups: {
        gap: 10,
    },
    group: {
        gap: 1,
    },
    groupCompact: {
        alignItems: 'center',
        paddingTop: 8,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.divider,
    },
    groupHeading: {
        paddingHorizontal: 11,
        paddingTop: 2,
        paddingBottom: 2,
        fontSize: 11,
        lineHeight: 15,
        letterSpacing: 0.3,
        color: theme.colors.textSecondary ?? theme.colors.header.tint,
        ...Typography.default('semiBold'),
    },
    groupItems: {
        gap: 1,
    },
    searchResults: {
        gap: 2,
    },
    emptySearch: {
        paddingHorizontal: 12,
        paddingVertical: 24,
        textAlign: 'center',
        fontSize: 12,
        lineHeight: 18,
        color: theme.colors.textSecondary ?? theme.colors.header.tint,
        ...Typography.default('regular'),
    },
    navRow: {
        position: 'relative',
        minHeight: 31,
        paddingLeft: 11,
        paddingRight: 10,
        paddingVertical: 4,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: 'transparent',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 9,
    },
    navRowCompact: {
        width: 40,
        height: 36,
        paddingLeft: 0,
        paddingRight: 0,
        justifyContent: 'center',
    },
    navRowMultiline: {
        minHeight: 44,
        alignItems: 'center',
    },
    navHover: {
        backgroundColor: theme.colors.surfacePressed,
    },
    navActive: {
        backgroundColor: theme.colors.surfaceSelected ?? theme.colors.surfacePressed,
    },
    activeIndicator: {
        position: 'absolute',
        left: 2,
        top: 6,
        bottom: 6,
        width: 3,
        borderRadius: 2,
    },
    navCopy: {
        flex: 1,
        minWidth: 0,
    },
    navLabel: {
        fontSize: 13.5,
        lineHeight: 19,
        ...Typography.default('regular'),
    },
    navLabelActive: {
        ...Typography.default('semiBold'),
    },
    navSubtitle: {
        fontSize: 11,
        lineHeight: 15,
        color: theme.colors.textSecondary ?? theme.colors.header.tint,
        ...Typography.default('regular'),
    },
    countBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 6,
        height: 18,
        borderRadius: 9,
        backgroundColor: theme.colors.surfaceHigh ?? theme.colors.surfacePressed,
    },
    countDot: {
        width: 6,
        height: 6,
        borderRadius: 3,
    },
    countText: {
        fontSize: 11,
        lineHeight: 14,
        color: theme.colors.textSecondary ?? theme.colors.header.tint,
        ...Typography.default('semiBold'),
    },
    footer: {
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.divider,
        padding: 8,
    },
    footerCompact: {
        alignItems: 'center',
        paddingHorizontal: 6,
    },
    footerButton: {
        minHeight: 42,
        paddingHorizontal: 8,
        paddingVertical: 6,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: 'transparent',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 9,
    },
    footerButtonCompact: {
        width: 40,
        height: 40,
        minHeight: 40,
        paddingHorizontal: 0,
        justifyContent: 'center',
    },
    avatarCircle: {
        width: 28,
        height: 28,
        borderRadius: 14,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        backgroundColor: theme.colors.surfaceHigh ?? theme.colors.surfacePressed,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
    },
    avatarImage: {
        width: 28,
        height: 28,
    },
    avatarInitial: {
        fontSize: 12,
        lineHeight: 16,
        ...Typography.default('semiBold'),
    },
    footerCopy: {
        flex: 1,
        minWidth: 0,
    },
    footerName: {
        fontSize: 13,
        lineHeight: 17,
        ...Typography.default('semiBold'),
    },
    footerSubtitle: {
        fontSize: 11,
        lineHeight: 15,
        color: theme.colors.textSecondary ?? theme.colors.header.tint,
        ...Typography.default('regular'),
    },
}));
