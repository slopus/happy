import * as React from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { Platform, Pressable, Text, View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { DesktopSkinPicker } from '@/components/DesktopSkinPicker';
import { ItemGroup } from '@/components/ItemGroup';
import { ItemList } from '@/components/ItemList';
import { MASCOT_IDS, getMascotImage, getMascotName, getMascotTheme } from '@/components/mascots';
import { SettingsRow } from '@/components/settings/SettingsRow';
import { SettingsSelect, type SettingsSelectOption } from '@/components/settings/SettingsSelect';
import { Switch } from '@/components/Switch';
import { runThemeTransition } from '@/components/ThemeTransition';
import { Typography } from '@/constants/Typography';
import { useLocalSettingMutable, useSettingMutable } from '@/sync/storage';
import { t } from '@/text';
import { ACCENTS } from '@/themePacks';
import { applyTheme } from '@/unistyles';
import { useIsTablet } from '@/utils/responsive';

type KnownAvatarStyle = 'pixelated' | 'gradient' | 'brutalist';
type ThemePreferenceOption = 'adaptive' | 'light' | 'dark';
type DiffStyleOption = 'unified' | 'split';

const isKnownAvatarStyle = (style: string): style is KnownAvatarStyle => {
    return style === 'pixelated' || style === 'gradient' || style === 'brutalist';
};

export default function AppearanceSettingsScreen() {
    const { theme } = useUnistyles();
    const isTablet = useIsTablet();
    const [viewInline, setViewInline] = useSettingMutable('viewInline');
    const [expandTodos, setExpandTodos] = useSettingMutable('expandTodos');
    const [showLineNumbers, setShowLineNumbers] = useSettingMutable('showLineNumbers');
    const [showLineNumbersInToolViews, setShowLineNumbersInToolViews] = useSettingMutable('showLineNumbersInToolViews');
    const [wrapLinesInDiffs, setWrapLinesInDiffs] = useSettingMutable('wrapLinesInDiffs');
    const [diffStyle, setDiffStyle] = useSettingMutable('diffStyle');
    const [alwaysShowContextSize, setAlwaysShowContextSize] = useSettingMutable('alwaysShowContextSize');
    const [avatarStyle, setAvatarStyle] = useSettingMutable('avatarStyle');
    const [showFlavorIcons, setShowFlavorIcons] = useSettingMutable('showFlavorIcons');
    const [themePreference, setThemePreference] = useLocalSettingMutable('themePreference');
    const [themePack, setThemePack] = useLocalSettingMutable('themePack');
    const [desktopSkinId, setDesktopSkinId] = useLocalSettingMutable('desktopSkinId');
    const [mascot, setMascot] = useLocalSettingMutable('mascot');
    const [hapticFeedbackEnabled, setHapticFeedbackEnabled] = useLocalSettingMutable('hapticFeedbackEnabled');

    const displayStyle: KnownAvatarStyle = isKnownAvatarStyle(avatarStyle) ? avatarStyle : 'gradient';
    const currentDiffStyle: DiffStyleOption = diffStyle === 'split' ? 'split' : 'unified';

    const themeOptions = React.useMemo<SettingsSelectOption<ThemePreferenceOption>[]>(() => [
        {
            value: 'adaptive',
            label: t('settingsAppearance.themeOptions.adaptive'),
            description: t('settingsAppearance.themeDescriptions.adaptive'),
        },
        {
            value: 'light',
            label: t('settingsAppearance.themeOptions.light'),
            description: t('settingsAppearance.themeDescriptions.light'),
        },
        {
            value: 'dark',
            label: t('settingsAppearance.themeOptions.dark'),
            description: t('settingsAppearance.themeDescriptions.dark'),
        },
    ], []);

    const diffStyleOptions = React.useMemo<SettingsSelectOption<DiffStyleOption>[]>(() => [
        { value: 'unified', label: t('settingsAppearance.diffStyleOptions.unified') },
        { value: 'split', label: t('settingsAppearance.diffStyleOptions.split') },
    ], []);

    const avatarStyleOptions = React.useMemo<SettingsSelectOption<KnownAvatarStyle>[]>(() => [
        { value: 'pixelated', label: t('settingsAppearance.avatarOptions.pixelated') },
        { value: 'gradient', label: t('settingsAppearance.avatarOptions.gradient') },
        { value: 'brutalist', label: t('settingsAppearance.avatarOptions.brutalist') },
    ], []);

    const themeSubtitle = themePreference === 'adaptive'
        ? t('settingsAppearance.themeDescriptions.adaptive')
        : themePreference === 'light'
            ? t('settingsAppearance.themeDescriptions.light')
            : t('settingsAppearance.themeDescriptions.dark');

    return (
        <ItemList style={{ paddingTop: 0 }}>
            {/* Theme Settings */}
            <ItemGroup title={t('settingsAppearance.theme')} footer={t('settingsAppearance.themeDescription')}>
                <SettingsRow
                    title={t('settings.appearance')}
                    subtitle={themeSubtitle}
                    control={
                        <SettingsSelect
                            testID="appearance-theme-preference"
                            accessibilityLabel={t('settings.appearance')}
                            title={t('settings.appearance')}
                            value={themePreference}
                            options={themeOptions}
                            align="right"
                            menuMinWidth={240}
                            onChange={(nextTheme) => {
                                runThemeTransition(() => {
                                    setThemePreference(nextTheme);
                                    applyTheme(themePack, nextTheme);
                                });
                            }}
                        />
                    }
                />
                {/* 主题配色包选择器 — 一排色板，点选即切换 */}
                <View style={styles.swatchRow}>
                    {ACCENTS.map((acc) => {
                        const selected = acc.id === themePack;
                        return (
                            <Pressable
                                key={acc.id}
                                testID={`appearance-theme-pack-${acc.id}`}
                                style={styles.swatchItem}
                                onPress={() => runThemeTransition(() => {
                                    setThemePack(acc.id as typeof themePack);
                                    applyTheme(acc.id as typeof themePack, themePreference);
                                })}
                            >
                                <View style={[
                                    styles.swatchCircle,
                                    { backgroundColor: acc.swatch.primary },
                                    selected && { borderColor: theme.colors.text, borderWidth: 3 },
                                ]}>
                                    {selected && <Ionicons name="checkmark" size={18} color={acc.light.onPrimary} />}
                                </View>
                                <Text style={[styles.swatchLabel, { color: selected ? theme.colors.text : theme.colors.textSecondary }]}>
                                    {acc.id.charAt(0).toUpperCase() + acc.id.slice(1)}
                                </Text>
                            </Pressable>
                        );
                    })}
                </View>
            </ItemGroup>

            {Platform.OS === 'web' && isTablet && (
                <ItemGroup title={t('settingsAppearance.desktopSkinTitle')} footer={t('settingsAppearance.desktopSkinDescription')}>
                    <DesktopSkinPicker
                        value={desktopSkinId}
                        onChange={(next) => runThemeTransition(() => {
                            setDesktopSkinId(next);
                            applyTheme(themePack, themePreference);
                        })}
                    />
                </ItemGroup>
            )}

            {/* 吉祥物选择器 — 一排土拨鼠形象，点选即切换，空状态页/设置头部实时跟随 */}
            <ItemGroup title={t('settingsAppearance.mascot')} footer={t('settingsAppearance.mascotDescription')}>
                <View style={styles.mascotRow}>
                    {MASCOT_IDS.map((id) => {
                        const selected = id === mascot;
                        return (
                            <Pressable
                                key={id}
                                style={styles.mascotItem}
                                onPress={() => runThemeTransition(() => {
                                    setMascot(id);
                                    const pack = getMascotTheme(id);
                                    setThemePack(pack as typeof themePack);
                                    applyTheme(pack as typeof themePack, themePreference);
                                })}
                            >
                                <View style={[
                                    styles.mascotCard,
                                    { backgroundColor: theme.colors.surfaceHigh },
                                    selected && { borderColor: theme.colors.text, borderWidth: 2 },
                                ]}>
                                    <Image
                                        source={getMascotImage(id)}
                                        style={{ width: 56, height: 56 }}
                                        contentFit="contain"
                                    />
                                    {selected && (
                                        <View style={[styles.mascotCheck, { backgroundColor: theme.colors.text }]}>
                                            <Ionicons name="checkmark" size={12} color={theme.colors.surface} />
                                        </View>
                                    )}
                                </View>
                                <Text
                                    numberOfLines={1}
                                    style={[styles.mascotLabel, { color: selected ? theme.colors.text : theme.colors.textSecondary }]}
                                >
                                    {getMascotName(id)}
                                </Text>
                            </Pressable>
                        );
                    })}
                </View>
            </ItemGroup>

            {/* Display Settings */}
            <ItemGroup title={t('settingsAppearance.display')} footer={t('settingsAppearance.displayDescription')}>
                <SettingsRow
                    title={t('settingsAppearance.inlineToolCalls')}
                    subtitle={t('settingsAppearance.inlineToolCallsDescription')}
                    control={
                        <Switch
                            accessibilityLabel={t('settingsAppearance.inlineToolCalls')}
                            value={viewInline}
                            onValueChange={setViewInline}
                        />
                    }
                />
                <SettingsRow
                    title={t('settingsAppearance.expandTodoLists')}
                    subtitle={t('settingsAppearance.expandTodoListsDescription')}
                    control={
                        <Switch
                            accessibilityLabel={t('settingsAppearance.expandTodoLists')}
                            value={expandTodos}
                            onValueChange={setExpandTodos}
                        />
                    }
                />
                <SettingsRow
                    title={t('settingsAppearance.hapticFeedback')}
                    subtitle={t('settingsAppearance.hapticFeedbackDescription')}
                    control={
                        <Switch
                            accessibilityLabel={t('settingsAppearance.hapticFeedback')}
                            value={hapticFeedbackEnabled}
                            onValueChange={setHapticFeedbackEnabled}
                        />
                    }
                />
                <SettingsRow
                    title={t('settingsAppearance.showLineNumbersInDiffs')}
                    subtitle={t('settingsAppearance.showLineNumbersInDiffsDescription')}
                    control={
                        <Switch
                            accessibilityLabel={t('settingsAppearance.showLineNumbersInDiffs')}
                            value={showLineNumbers}
                            onValueChange={setShowLineNumbers}
                        />
                    }
                />
                <SettingsRow
                    title={t('settingsAppearance.showLineNumbersInToolViews')}
                    subtitle={t('settingsAppearance.showLineNumbersInToolViewsDescription')}
                    control={
                        <Switch
                            accessibilityLabel={t('settingsAppearance.showLineNumbersInToolViews')}
                            value={showLineNumbersInToolViews}
                            onValueChange={setShowLineNumbersInToolViews}
                        />
                    }
                />
                <SettingsRow
                    title={t('settingsAppearance.wrapLinesInDiffs')}
                    subtitle={t('settingsAppearance.wrapLinesInDiffsDescription')}
                    control={
                        <Switch
                            accessibilityLabel={t('settingsAppearance.wrapLinesInDiffs')}
                            value={wrapLinesInDiffs}
                            onValueChange={setWrapLinesInDiffs}
                        />
                    }
                />
                <SettingsRow
                    title={t('settingsAppearance.diffStyle')}
                    subtitle={t('settingsAppearance.diffStyleDescription')}
                    control={
                        <SettingsSelect
                            testID="appearance-diff-style"
                            accessibilityLabel={t('settingsAppearance.diffStyle')}
                            title={t('settingsAppearance.diffStyle')}
                            value={currentDiffStyle}
                            options={diffStyleOptions}
                            align="right"
                            menuMinWidth={180}
                            onChange={(nextStyle) => setDiffStyle(nextStyle)}
                        />
                    }
                />
                <SettingsRow
                    title={t('settingsAppearance.alwaysShowContextSize')}
                    subtitle={t('settingsAppearance.alwaysShowContextSizeDescription')}
                    control={
                        <Switch
                            accessibilityLabel={t('settingsAppearance.alwaysShowContextSize')}
                            value={alwaysShowContextSize}
                            onValueChange={setAlwaysShowContextSize}
                        />
                    }
                />
                <SettingsRow
                    title={t('settingsAppearance.avatarStyle')}
                    subtitle={t('settingsAppearance.avatarStyleDescription')}
                    control={
                        <SettingsSelect
                            testID="appearance-avatar-style"
                            accessibilityLabel={t('settingsAppearance.avatarStyle')}
                            title={t('settingsAppearance.avatarStyle')}
                            value={displayStyle}
                            options={avatarStyleOptions}
                            align="right"
                            menuMinWidth={180}
                            onChange={(nextStyle) => setAvatarStyle(nextStyle)}
                        />
                    }
                />
                <SettingsRow
                    title={t('settingsAppearance.showFlavorIcons')}
                    subtitle={t('settingsAppearance.showFlavorIconsDescription')}
                    control={
                        <Switch
                            accessibilityLabel={t('settingsAppearance.showFlavorIcons')}
                            value={showFlavorIcons}
                            onValueChange={setShowFlavorIcons}
                        />
                    }
                />
            </ItemGroup>
        </ItemList>
    );
}

const styles = StyleSheet.create((theme) => ({
    swatchRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 16,
        paddingHorizontal: 18,
        paddingVertical: 16,
        backgroundColor: theme.colors.surface,
    },
    swatchItem: {
        alignItems: 'center',
        width: 56,
    },
    swatchCircle: {
        width: 44,
        height: 44,
        borderRadius: 22,
        alignItems: 'center',
        justifyContent: 'center',
        borderColor: 'transparent',
        borderWidth: 0,
    },
    swatchLabel: {
        ...Typography.default(),
        fontSize: 11,
        marginTop: 6,
    },
    mascotRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 14,
        paddingHorizontal: 18,
        paddingVertical: 16,
        backgroundColor: theme.colors.surface,
    },
    mascotItem: {
        alignItems: 'center',
        width: 72,
    },
    mascotCard: {
        width: 68,
        height: 68,
        borderRadius: 16,
        alignItems: 'center',
        justifyContent: 'center',
        borderColor: 'transparent',
        borderWidth: 0,
    },
    mascotCheck: {
        position: 'absolute',
        top: -4,
        right: -4,
        width: 20,
        height: 20,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    mascotLabel: {
        ...Typography.default(),
        fontSize: 11,
        marginTop: 6,
        textAlign: 'center',
    },
}));
