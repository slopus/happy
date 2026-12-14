import * as React from 'react';
import { Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Typography } from '@/constants/Typography';

export type PanelTab = {
    key: string;
    label: string;
    icon: keyof typeof Ionicons.glyphMap;
    badge?: number | string;
    badgeActive?: boolean;
};

/** Shared panel navigation, including keyboard selection and focus on Web. */
export function PanelTabs({ activeTab, tabs, onTabChange, testIDPrefix, idPrefix, touchTarget = false, scrollable = false }: {
    activeTab: string; tabs: readonly PanelTab[]; onTabChange: (key: string) => void; testIDPrefix: string; idPrefix?: string; touchTarget?: boolean; scrollable?: boolean;
}) {
    const { theme } = useUnistyles();
    const refs = React.useRef(new Map<string, View>());
    const [hoveredKey, setHoveredKey] = React.useState<string | null>(null);
    const [focusedKey, setFocusedKey] = React.useState<string | null>(null);
    const tabItems = tabs.map((tab, index) => {
        const selected = tab.key === activeTab;
        const showBadge = tab.badge !== undefined && tab.badge !== 0 && tab.badge !== '';
        const accessibleLabel = showBadge ? `${tab.label} (${tab.badge})` : tab.label;
        return <Pressable key={tab.key} ref={(node) => { if (node) refs.current.set(tab.key, node); else refs.current.delete(tab.key); }}
            accessibilityRole="tab" accessibilityLabel={accessibleLabel} accessibilityState={{ selected }}
            nativeID={`${idPrefix ?? testIDPrefix}-${tab.key}-tab`} testID={`${testIDPrefix}-${tab.key}-tab`}
            onPress={() => onTabChange(tab.key)}
            onHoverIn={() => setHoveredKey(tab.key)} onHoverOut={() => setHoveredKey(null)}
            onFocus={() => setFocusedKey(tab.key)} onBlur={() => setFocusedKey(null)}
            {...(Platform.OS === 'web' ? {
                tabIndex: selected ? 0 : -1,
                'aria-selected': selected,
                dataSet: { happyMotion: 'desktop-tab', happyMotionState: selected ? 'selected' : 'idle' },
                onKeyDown: (event: { key: string; preventDefault: () => void }) => {
                    const nextIndex = event.key === 'ArrowRight' ? (index + 1) % tabs.length
                        : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length
                            : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null;
                    if (nextIndex === null) return;
                    event.preventDefault();
                    onTabChange(tabs[nextIndex].key);
                    refs.current.get(tabs[nextIndex].key)?.focus();
                },
            } : {})}
            style={({ pressed }) => [
                styles.tab,
                scrollable && styles.scrollableTab,
                touchTarget && styles.touchTab,
                selected ? styles.selected : (pressed || hoveredKey === tab.key) ? styles.pressed : null,
                focusedKey === tab.key && styles.focused,
            ]}>
            <Ionicons name={tab.icon} size={scrollable ? 13 : 15} color={selected ? theme.colors.text : theme.colors.textSecondary} />
            <Text numberOfLines={1} style={[styles.text, scrollable && styles.scrollableText, selected && styles.selectedText]}>{tab.label}</Text>
            {showBadge ? (
                <View
                    style={[styles.badge, selected && styles.badgeSelected]}
                    testID={`${testIDPrefix}-${tab.key}-badge`}
                >
                    {tab.badgeActive ? <View style={styles.badgeActiveDot} /> : null}
                    <Text style={[styles.badgeText, tab.badgeActive && styles.badgeTextActive]}>{tab.badge}</Text>
                </View>
            ) : null}
        </Pressable>;
    });
    if (scrollable) {
        return <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.scrollHost}
            contentContainerStyle={styles.scrollContent}
        >
            <View accessibilityRole="tablist" style={styles.scrollableTabs}>
                {tabItems}
            </View>
        </ScrollView>;
    }
    return <View accessibilityRole="tablist" style={styles.tabs}>
        {tabItems}
    </View>;
}
const styles = StyleSheet.create((theme) => ({
    scrollHost: { flex: 1, minWidth: 0 },
    scrollContent: { alignItems: 'center' },
    scrollableTabs: { flexDirection: 'row', alignItems: 'center', gap: 3 },
    tabs: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 4 },
    tab: { minWidth: 0, flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 9, paddingVertical: 7, borderRadius: 9, borderWidth: 1, borderColor: 'transparent', backgroundColor: theme.colors.surface },
    scrollableTab: { flexShrink: 0, gap: 4, paddingHorizontal: 7, paddingVertical: 5, borderRadius: 8 },
    selected: { backgroundColor: theme.colors.surfaceSelected },
    touchTab: { minWidth: 44, minHeight: 44, flex: 1, justifyContent: 'center' },
    pressed: { backgroundColor: theme.colors.surfacePressed },
    focused: { borderColor: theme.colors.textLink },
    text: { minWidth: 0, flexShrink: 1, fontSize: 12, color: theme.colors.textSecondary, ...Typography.default('semiBold') },
    scrollableText: { flexShrink: 0 },
    selectedText: { color: theme.colors.text },
    badge: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 5, paddingVertical: 1, borderRadius: 999, backgroundColor: theme.colors.surfaceSelected },
    badgeSelected: { backgroundColor: theme.colors.surface },
    badgeActiveDot: { width: 5, height: 5, borderRadius: 999, backgroundColor: theme.colors.accent },
    badgeText: { fontSize: 11, lineHeight: 14, color: theme.colors.textLink, ...Typography.default('semiBold') },
    badgeTextActive: { color: theme.colors.accent },
}));
