import * as React from 'react';
import { ActivityIndicator, Platform, Pressable, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import {
    normalizeStewardBotSkillScope,
    resolveBotSkillSelection,
    type StewardBotSkillInfo,
    type StewardBotSkillScope,
    type StewardBotSkillScopeMode,
} from '@slopus/happy-wire';
import { Text } from '@/components/StyledText';
import { Typography } from '@/constants/Typography';
import { machineStewardBotSkillCatalog } from '@/sync/ops';
import { t } from '@/text';
import { multiplyColorOpacity } from '@/utils/colorOpacity';

export interface BotSkillScopeEditorProps {
    machineId: string | null;
    supportsSkillIsolation: boolean;
    value: StewardBotSkillScope;
    onChange: (next: StewardBotSkillScope) => void;
    disabled?: boolean;
    testIDPrefix?: string;
}

const MODE_OPTIONS: ReadonlyArray<{ mode: StewardBotSkillScopeMode; labelKey: 'stewardBot.skillScopeInherit' | 'stewardBot.skillScopeOnly' | 'stewardBot.skillScopeNone' }> = [
    { mode: 'inherit', labelKey: 'stewardBot.skillScopeInherit' },
    { mode: 'only', labelKey: 'stewardBot.skillScopeOnly' },
    { mode: 'none', labelKey: 'stewardBot.skillScopeNone' },
];

export const BotSkillScopeEditor = React.memo(function BotSkillScopeEditor({
    machineId,
    supportsSkillIsolation,
    value,
    onChange,
    disabled = false,
    testIDPrefix = 'steward-bot-skill-scope',
}: BotSkillScopeEditorProps) {
    const { theme } = useUnistyles();
    const styles = stylesheet;
    const normalized = React.useMemo(() => normalizeStewardBotSkillScope(value), [value]);

    const [catalog, setCatalog] = React.useState<StewardBotSkillInfo[]>([]);
    const [catalogLoaded, setCatalogLoaded] = React.useState(false);
    const [loading, setLoading] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);
    const [search, setSearch] = React.useState('');
    const [rulesExpanded, setRulesExpanded] = React.useState(false);

    const aliveRef = React.useRef(true);
    const reqSeqRef = React.useRef(0);
    const loadedMachineRef = React.useRef<string | null>(null);

    React.useEffect(() => {
        aliveRef.current = true;
        return () => {
            aliveRef.current = false;
        };
    }, []);

    // Synchronously invalidate in-flight loads and clear stale skills whenever machine or capability changes.
    React.useEffect(() => {
        reqSeqRef.current += 1;
        loadedMachineRef.current = null;
        setCatalog([]);
        setCatalogLoaded(false);
        setError(null);
        setLoading(false);
    }, [machineId, supportsSkillIsolation]);

    const loadCatalog = React.useCallback(async (force: boolean) => {
        if (!machineId || !supportsSkillIsolation) {
            reqSeqRef.current += 1;
            loadedMachineRef.current = null;
            setCatalog([]);
            setCatalogLoaded(false);
            setError(null);
            setLoading(false);
            return;
        }
        if (!force && loadedMachineRef.current === machineId && catalogLoaded) {
            return;
        }
        const seq = ++reqSeqRef.current;
        const targetMachineId = machineId;
        setLoading(true);
        setError(null);
        try {
            const res = await machineStewardBotSkillCatalog(targetMachineId, { refresh: force });
            if (!aliveRef.current || reqSeqRef.current !== seq) return;
            if (res.success) {
                loadedMachineRef.current = targetMachineId;
                setCatalog(res.skills);
                setCatalogLoaded(true);
            } else {
                setError(res.error);
            }
        } finally {
            if (aliveRef.current && reqSeqRef.current === seq) {
                setLoading(false);
            }
        }
    }, [catalogLoaded, machineId, supportsSkillIsolation]);

    React.useEffect(() => {
        if (normalized.mode !== 'only') return;
        if (!machineId || !supportsSkillIsolation) return;
        if (loadedMachineRef.current !== machineId) {
            void loadCatalog(false);
        }
    }, [loadCatalog, machineId, normalized.mode, supportsSkillIsolation]);

    const resolution = React.useMemo(
        () => resolveBotSkillSelection(normalized.allow, catalog),
        [catalog, normalized.allow],
    );

    const allowSet = React.useMemo(() => new Set(normalized.allow), [normalized.allow]);
    const autoAddedSet = React.useMemo(
        () => new Set(resolution.autoAdded.map((entry) => entry.name)),
        [resolution.autoAdded],
    );
    const catalogNameSet = React.useMemo(
        () => new Set(catalog.map((item) => item.name)),
        [catalog],
    );
    const missingSkills = React.useMemo(
        () => (catalogLoaded || !supportsSkillIsolation
            ? normalized.allow.filter((name) => !catalogNameSet.has(name))
            : []),
        [catalogLoaded, catalogNameSet, normalized.allow, supportsSkillIsolation],
    );

    const filteredSkills = React.useMemo(() => {
        const needle = search.trim().toLowerCase();
        const items = catalog.filter((item) => {
            if (!needle) return true;
            return item.name.toLowerCase().includes(needle)
                || item.description.toLowerCase().includes(needle);
        });
        // Keep selected and auto-added skills surfaced first for quick review.
        return items.sort((a, b) => {
            const rank = (name: string) => (allowSet.has(name) ? 0 : autoAddedSet.has(name) ? 1 : 2);
            const diff = rank(a.name) - rank(b.name);
            return diff !== 0 ? diff : a.name.localeCompare(b.name);
        });
    }, [allowSet, autoAddedSet, catalog, search]);

    const handleModeSelect = React.useCallback((mode: StewardBotSkillScopeMode) => {
        if (disabled || mode === normalized.mode) return;
        onChange({
            mode,
            allow: mode === 'only' ? normalized.allow : [],
        });
    }, [disabled, normalized.allow, normalized.mode, onChange]);

    const toggleSkill = React.useCallback((skillName: string) => {
        if (disabled) return;
        const exists = allowSet.has(skillName);
        const nextAllow = exists
            ? normalized.allow.filter((name) => name !== skillName)
            : [...normalized.allow, skillName];
        onChange({
            mode: 'only',
            allow: nextAllow,
        });
    }, [allowSet, disabled, normalized.allow, onChange]);

    const accentTintBg = multiplyColorOpacity(theme.colors.accent, 0.14);
    const accentTintBorder = multiplyColorOpacity(theme.colors.accent, 0.4);
    const warningTintBg = multiplyColorOpacity(theme.colors.box.warning.border, 0.14);

    return (
        <View style={styles.container} testID={testIDPrefix}>
            <View style={styles.headerRow}>
                <Text style={styles.label}>{t('stewardBot.skillScopeLabel')}</Text>
                {normalized.mode === 'only' && supportsSkillIsolation && machineId ? (
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('stewardBot.skillCatalogRefresh')}
                        disabled={disabled || loading}
                        onPress={() => { void loadCatalog(true); }}
                        testID={`${testIDPrefix}-refresh`}
                        style={({ pressed }) => [
                            styles.refreshBtn,
                            {
                                backgroundColor: pressed ? theme.colors.surfacePressed : 'transparent',
                                opacity: (disabled || loading) ? 0.5 : 1,
                            },
                        ]}
                    >
                        {loading ? (
                            <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                        ) : (
                            <Ionicons name="refresh-outline" size={14} color={theme.colors.textSecondary} />
                        )}
                        <Text style={styles.refreshText}>{t('stewardBot.skillCatalogRefresh')}</Text>
                    </Pressable>
                ) : null}
            </View>

            <View
                style={[
                    styles.segmentedRow,
                    {
                        backgroundColor: theme.colors.surfaceHigh,
                        borderColor: theme.colors.divider,
                    },
                ]}
            >
                {MODE_OPTIONS.map((opt) => {
                    const selected = normalized.mode === opt.mode;
                    return (
                        <Pressable
                            key={opt.mode}
                            accessibilityRole="button"
                            accessibilityState={{ selected, disabled }}
                            disabled={disabled}
                            onPress={() => handleModeSelect(opt.mode)}
                            testID={`${testIDPrefix}-mode-${opt.mode}`}
                            style={({ pressed }) => [
                                styles.segmentedBtn,
                                {
                                    backgroundColor: selected
                                        ? theme.colors.surface
                                        : pressed
                                            ? theme.colors.surfacePressed
                                            : 'transparent',
                                    borderColor: selected ? theme.colors.divider : 'transparent',
                                    opacity: disabled ? 0.5 : 1,
                                },
                            ]}
                        >
                            <Text
                                numberOfLines={1}
                                style={[
                                    styles.segmentedText,
                                    { color: selected ? theme.colors.text : theme.colors.textSecondary },
                                ]}
                            >
                                {t(opt.labelKey)}
                            </Text>
                        </Pressable>
                    );
                })}
            </View>

            {normalized.mode === 'inherit' ? (
                <Text style={styles.hintText}>{t('stewardBot.skillScopeInheritHint')}</Text>
            ) : null}

            {normalized.mode === 'none' ? (
                <Text style={styles.hintText}>{t('stewardBot.skillScopeNoneHint')}</Text>
            ) : null}

            {normalized.mode === 'only' ? (
                <View
                    style={[
                        styles.whitelistCard,
                        {
                            backgroundColor: theme.colors.surface,
                            borderColor: theme.colors.divider,
                        },
                    ]}
                    testID={`${testIDPrefix}-whitelist`}
                >
                    {!supportsSkillIsolation ? (
                        <Text style={styles.hintText} testID={`${testIDPrefix}-legacy-hint`}>
                            {t('stewardBot.skillCatalogRequiresUpdatedCli')}
                        </Text>
                    ) : null}

                    {supportsSkillIsolation ? (
                        <View
                            style={[
                                styles.searchRow,
                                {
                                    backgroundColor: theme.colors.input.background,
                                    borderColor: theme.colors.divider,
                                },
                            ]}
                        >
                            <Ionicons name="search-outline" size={14} color={theme.colors.textSecondary} />
                            <TextInput
                                editable={!disabled}
                                value={search}
                                onChangeText={setSearch}
                                placeholder={t('stewardBot.skillSearchPlaceholder')}
                                placeholderTextColor={theme.colors.input.placeholder}
                                testID={`${testIDPrefix}-search`}
                                style={[styles.searchInput, { color: theme.colors.input.text }]}
                            />
                            {search.length > 0 ? (
                                <Pressable
                                    accessibilityRole="button"
                                    onPress={() => setSearch('')}
                                    style={styles.clearBtn}
                                >
                                    <Ionicons name="close-circle" size={14} color={theme.colors.textSecondary} />
                                </Pressable>
                            ) : null}
                        </View>
                    ) : null}

                    {error ? (
                        <Text style={styles.errorText} testID={`${testIDPrefix}-error`}>
                            {error}
                        </Text>
                    ) : null}

                    {loading && catalog.length === 0 ? (
                        <View style={styles.loadingRow}>
                            <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                            <Text style={styles.hintText}>{t('stewardBot.skillCatalogLoading')}</Text>
                        </View>
                    ) : null}

                    {filteredSkills.length > 0 ? (
                        <View style={styles.chipGrid}>
                            {filteredSkills.slice(0, 60).map((skill) => {
                                const isExplicit = allowSet.has(skill.name);
                                const isAuto = !isExplicit && autoAddedSet.has(skill.name);
                                return (
                                    <Pressable
                                        key={skill.name}
                                        accessibilityRole="button"
                                        accessibilityState={{ selected: isExplicit || isAuto, disabled }}
                                        disabled={disabled}
                                        onPress={() => toggleSkill(skill.name)}
                                        testID={`${testIDPrefix}-chip-${skill.name}`}
                                        style={({ pressed }) => [
                                            styles.skillChip,
                                            {
                                                backgroundColor: isExplicit
                                                    ? theme.colors.surfaceSelected
                                                    : isAuto
                                                        ? accentTintBg
                                                        : pressed
                                                            ? theme.colors.surfacePressed
                                                            : theme.colors.surfaceHigh,
                                                borderColor: isExplicit
                                                    ? theme.colors.accent
                                                    : isAuto
                                                        ? accentTintBorder
                                                        : theme.colors.divider,
                                                opacity: disabled ? 0.5 : 1,
                                            },
                                        ]}
                                    >
                                        <Ionicons
                                            name={isExplicit ? 'checkmark-circle' : isAuto ? 'git-branch-outline' : 'add-circle-outline'}
                                            size={13}
                                            color={isExplicit || isAuto ? theme.colors.accent : theme.colors.textSecondary}
                                        />
                                        <Text
                                            numberOfLines={1}
                                            style={[
                                                styles.skillChipText,
                                                { color: isExplicit || isAuto ? theme.colors.text : theme.colors.textSecondary },
                                            ]}
                                        >
                                            {skill.name}
                                        </Text>
                                        {skill.hasGlobalPreRule ? (
                                            <Text style={[styles.opsTag, { color: theme.colors.accent }]}>OPS</Text>
                                        ) : null}
                                    </Pressable>
                                );
                            })}
                        </View>
                    ) : !loading && supportsSkillIsolation && !error ? (
                        <Text style={styles.hintText}>
                            {catalog.length === 0 ? t('stewardBot.skillCatalogEmpty') : t('stewardBot.skillSearchEmpty')}
                        </Text>
                    ) : null}

                    {filteredSkills.length > 60 ? (
                        <Text style={styles.hintText} testID={`${testIDPrefix}-more-hint`}>
                            {t('stewardBot.skillCatalogTruncatedHint', { shown: 60, total: filteredSkills.length })}
                        </Text>
                    ) : null}

                    {/* Saved allowlisted skills missing from current machine catalog (or legacy daemon) */}
                    {missingSkills.length > 0 ? (
                        <View style={styles.chipGrid}>
                            {missingSkills.map((missingName) => (
                                <Pressable
                                    key={missingName}
                                    accessibilityRole="button"
                                    disabled={disabled}
                                    onPress={() => toggleSkill(missingName)}
                                    testID={`${testIDPrefix}-missing-${missingName}`}
                                    style={[
                                        styles.skillChip,
                                        {
                                            backgroundColor: warningTintBg,
                                            borderColor: theme.colors.box.warning.border,
                                        },
                                    ]}
                                >
                                    <Ionicons name="alert-circle-outline" size={13} color={theme.colors.box.warning.border} />
                                    <Text numberOfLines={1} style={[styles.skillChipText, { color: theme.colors.text }]}>
                                        {missingName}
                                    </Text>
                                    <Ionicons name="close" size={12} color={theme.colors.textSecondary} />
                                </Pressable>
                            ))}
                        </View>
                    ) : null}

                    {/* Resolved dependency & OPS governance preview */}
                    <View
                        style={[
                            styles.resolutionBox,
                            {
                                backgroundColor: theme.colors.surfaceHigh,
                                borderColor: theme.colors.divider,
                            },
                        ]}
                        testID={`${testIDPrefix}-resolution`}
                    >
                        <Text style={[styles.resolutionTitle, { color: theme.colors.text }]}>
                            {resolution.effectiveSkills.length > 0
                                ? t('stewardBot.skillEffectiveSummary', {
                                    total: resolution.effectiveSkills.length,
                                    selected: resolution.selectedSkills.length,
                                    auto: resolution.autoAdded.length,
                                })
                                : t('stewardBot.skillWhitelistEmptyHint')}
                        </Text>

                        {resolution.autoAdded.length > 0 ? (
                            <Text style={styles.hintText} testID={`${testIDPrefix}-auto-added`}>
                                {t('stewardBot.skillAutoDepsSummary', {
                                    skills: resolution.autoAdded.map((dep) => `${dep.name} (← ${dep.by})`).join(', '),
                                })}
                            </Text>
                        ) : null}

                        {resolution.autoRules.length > 0 ? (
                            <View style={styles.preRulesWrap}>
                                <Pressable
                                    accessibilityRole="button"
                                    onPress={() => setRulesExpanded((prev) => !prev)}
                                    testID={`${testIDPrefix}-toggle-rules`}
                                    style={styles.preRulesToggle}
                                >
                                    <Ionicons
                                        name={rulesExpanded ? 'chevron-down' : 'chevron-forward'}
                                        size={13}
                                        color={theme.colors.accent}
                                    />
                                    <Text style={[styles.preRulesToggleText, { color: theme.colors.accent }]}>
                                        {t('stewardBot.skillPreRulesSummary', { count: resolution.autoRules.length })}
                                    </Text>
                                </Pressable>
                                {rulesExpanded ? (
                                    <View style={styles.preRulesList} testID={`${testIDPrefix}-rules-list`}>
                                        {resolution.autoRules.map((item) => (
                                            <View
                                                key={item.skillName}
                                                style={[
                                                    styles.preRuleItem,
                                                    {
                                                        backgroundColor: theme.colors.surface,
                                                        borderColor: theme.colors.divider,
                                                    },
                                                ]}
                                            >
                                                <Text style={[styles.preRuleSkill, { color: theme.colors.text }]}>
                                                    {item.skillName}
                                                </Text>
                                                <Text style={styles.preRulePreview}>{item.preview}</Text>
                                            </View>
                                        ))}
                                    </View>
                                ) : null}
                            </View>
                        ) : null}
                    </View>
                </View>
            ) : null}
        </View>
    );
});

const stylesheet = StyleSheet.create((theme) => ({
    container: {
        gap: 6,
    },
    headerRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    label: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    refreshBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 6,
    },
    refreshText: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    segmentedRow: {
        flexDirection: 'row',
        padding: 3,
        borderRadius: 9,
        borderWidth: StyleSheet.hairlineWidth,
        gap: 3,
    },
    segmentedBtn: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 6,
        paddingHorizontal: 6,
        borderRadius: 7,
        borderWidth: StyleSheet.hairlineWidth,
    },
    segmentedText: {
        fontSize: 11.5,
        ...Typography.default('semiBold'),
    },
    hintText: {
        fontSize: 11.5,
        lineHeight: 16,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    errorText: {
        fontSize: 11.5,
        lineHeight: 16,
        color: theme.colors.textDestructive,
        ...Typography.default(),
    },
    whitelistCard: {
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        padding: 10,
        gap: 8,
    },
    searchRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 8,
        paddingVertical: 5,
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
    },
    searchInput: {
        flex: 1,
        minWidth: 0,
        fontSize: 12,
        paddingVertical: 0,
        ...(Platform.OS === 'web' ? ({ outlineStyle: 'none', outlineWidth: 0 } as any) : {}),
        ...Typography.default(),
    },
    clearBtn: {
        padding: 2,
    },
    loadingRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingVertical: 6,
    },
    chipGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 6,
    },
    skillChip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 8,
        paddingVertical: 5,
        borderRadius: 999,
        borderWidth: StyleSheet.hairlineWidth,
        maxWidth: '100%',
    },
    skillChipText: {
        fontSize: 11.5,
        ...Typography.mono(),
    },
    opsTag: {
        fontSize: 9.5,
        ...Typography.default('semiBold'),
    },
    resolutionBox: {
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
        padding: 8,
        gap: 4,
    },
    resolutionTitle: {
        fontSize: 11.5,
        ...Typography.default('semiBold'),
    },
    preRulesWrap: {
        marginTop: 2,
        gap: 6,
    },
    preRulesToggle: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        alignSelf: 'flex-start',
    },
    preRulesToggleText: {
        fontSize: 11.5,
        ...Typography.default('semiBold'),
    },
    preRulesList: {
        gap: 6,
    },
    preRuleItem: {
        borderRadius: 6,
        borderWidth: StyleSheet.hairlineWidth,
        padding: 7,
        gap: 3,
    },
    preRuleSkill: {
        fontSize: 11,
        ...Typography.mono(),
    },
    preRulePreview: {
        fontSize: 11,
        lineHeight: 15,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
}));
