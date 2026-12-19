import * as React from 'react';
import { ActivityIndicator, Platform, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { useSettingsRouter } from '@/components/DesktopSettingsNavigation';
import { Item } from '@/components/Item';
import { ItemGroup } from '@/components/ItemGroup';
import { ItemList } from '@/components/ItemList';
import { layout } from '@/components/layout';
import { SettingsScopeBar } from '@/components/settings/SettingsScopeBar';
import { SettingsSelect, type SettingsSelectOption } from '@/components/settings/SettingsSelect';
import { scanSkills, type SkillEntry } from '@/sync/skills';
import { useAllMachines } from '@/sync/storage';
import { t } from '@/text';

export default React.memo(function SkillsScreen() {
    const { theme } = useUnistyles();
    const styles = stylesheet;
    const router = useSettingsRouter();
    const machines = useAllMachines();

    const [selectedMachineId, setSelectedMachineId] = React.useState<string | null>(null);

    React.useEffect(() => {
        if (machines.length === 0) {
            if (selectedMachineId !== null) setSelectedMachineId(null);
            return;
        }
        const stillValid = selectedMachineId && machines.some((m) => m.id === selectedMachineId);
        if (!stillValid) {
            setSelectedMachineId(machines[0].id);
        }
    }, [machines, selectedMachineId]);

    const [skills, setSkills] = React.useState<SkillEntry[]>([]);
    const [loading, setLoading] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);
    const [query, setQuery] = React.useState('');
    const [reloadToken, setReloadToken] = React.useState(0);

    React.useEffect(() => {
        if (!selectedMachineId) {
            setSkills([]);
            setLoading(false);
            setError(null);
            return;
        }
        let cancelled = false;
        setLoading(true);
        setError(null);
        (async () => {
            try {
                const result = await scanSkills(selectedMachineId);
                if (cancelled) return;
                setSkills(result);
            } catch (e) {
                if (cancelled) return;
                setError(e instanceof Error ? e.message : t('settingsSkills.scanFailed'));
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [selectedMachineId, reloadToken]);

    const filtered = React.useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return skills;
        return skills.filter((s) => {
            if (s.name.toLowerCase().includes(q)) return true;
            return s.triggers.some((trigger) => trigger.toLowerCase().includes(q));
        });
    }, [skills, query]);

    const personal = React.useMemo(() => filtered.filter((s) => s.source === 'personal'), [filtered]);
    const plugin = React.useMemo(() => filtered.filter((s) => s.source === 'plugin'), [filtered]);

    const machineOptions = React.useMemo<SettingsSelectOption<string>[]>(
        () => machines.map((m) => ({
            value: m.id,
            label: m.metadata?.displayName || m.metadata?.host || m.id,
            testID: `skills-machine-option-${m.id}`,
        })),
        [machines],
    );

    const openSkill = React.useCallback((skill: SkillEntry) => {
        router.push({
            pathname: '/settings/skill',
            params: { path: skill.path, machineId: selectedMachineId!, name: skill.name },
        } as any);
    }, [router, selectedMachineId]);

    const renderSkill = React.useCallback((skill: SkillEntry) => (
        <Item
            key={skill.path}
            title={skill.name}
            subtitle={skill.triggers.join(' · ') || skill.description}
            subtitleLines={2}
            onPress={() => openSkill(skill)}
        />
    ), [openSkill]);

    if (machines.length === 0) {
        return (
            <ItemList>
                <ItemGroup>
                    <Item
                        title={t('settingsSkills.noMachines')}
                        icon={<Ionicons name="desktop-outline" size={24} color={theme.colors.textSecondary} />}
                        showChevron={false}
                    />
                </ItemGroup>
            </ItemList>
        );
    }

    return (
        <ItemList style={{ paddingTop: 0 }}>
            {/* Compact scope bar machine switcher (replaces stacked machine radio group) */}
            {machines.length > 1 && (
                <SettingsScopeBar
                    testID="skills-scope-bar"
                    items={[{
                        key: 'machine',
                        label: t('settingsSkills.machine'),
                        control: (
                            <SettingsSelect
                                testID="skills-machine-select"
                                accessibilityLabel={t('settingsSkills.machine')}
                                title={t('settingsSkills.machine')}
                                size="compact"
                                align="left"
                                value={selectedMachineId}
                                options={machineOptions}
                                triggerIcon={<Ionicons name="laptop-outline" size={14} color={theme.colors.textSecondary} />}
                                onChange={(nextMachineId) => setSelectedMachineId(nextMachineId)}
                            />
                        ),
                    }]}
                />
            )}

            {/* Search */}
            <View style={styles.searchContainer}>
                <View style={styles.searchBox}>
                    <Ionicons name="search" size={18} color={theme.colors.textSecondary} style={{ marginRight: 8 }} />
                    <TextInput
                        style={[
                            styles.searchInput,
                            Platform.OS === 'web' && ({ outlineStyle: 'none', outlineWidth: 0 } as any),
                        ]}
                        value={query}
                        onChangeText={setQuery}
                        accessibilityLabel={t('settingsSkills.searchPlaceholder')}
                        placeholder={t('settingsSkills.searchPlaceholder')}
                        placeholderTextColor={theme.colors.input.placeholder}
                        autoCapitalize="none"
                        autoCorrect={false}
                    />
                </View>
            </View>

            {loading && (
                <View style={styles.centered}>
                    <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                </View>
            )}

            {!loading && error && (
                <ItemGroup title={t('common.error')} footer={error}>
                    <Item
                        title={t('settingsSkills.scanFailed')}
                        subtitle={error}
                        subtitleLines={3}
                        icon={<Ionicons name="alert-circle-outline" size={24} color={theme.colors.textDestructive ?? theme.colors.textSecondary} />}
                        showChevron={false}
                    />
                    <Item
                        title={t('common.retry')}
                        icon={<Ionicons name="refresh" size={24} color={theme.colors.button.primary.background} />}
                        onPress={() => setReloadToken((token) => token + 1)}
                        showChevron={false}
                    />
                </ItemGroup>
            )}

            {!loading && !error && (
                <>
                    {personal.length === 0 && plugin.length === 0 && (
                        <ItemGroup>
                            <Item
                                title={query.trim() ? t('settingsSkills.noMatches') : t('settingsSkills.empty')}
                                icon={<Ionicons name="cube-outline" size={24} color={theme.colors.textSecondary} />}
                                showChevron={false}
                            />
                        </ItemGroup>
                    )}

                    {personal.length > 0 && (
                        <ItemGroup title={t('settingsSkills.personalGroup')}>
                            {personal.map(renderSkill)}
                        </ItemGroup>
                    )}

                    {plugin.length > 0 && (
                        <ItemGroup title={t('settingsSkills.pluginGroup')}>
                            {plugin.map(renderSkill)}
                        </ItemGroup>
                    )}
                </>
            )}
        </ItemList>
    );
});

const stylesheet = StyleSheet.create((theme) => ({
    searchContainer: {
        width: '100%',
        maxWidth: layout.maxWidth,
        alignSelf: 'center',
        paddingHorizontal: 16,
        paddingTop: 12,
        paddingBottom: 4,
    },
    searchBox: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: theme.colors.surface,
        borderRadius: 10,
        paddingHorizontal: 12,
        paddingVertical: 9,
        borderWidth: 1,
        borderColor: theme.colors.divider,
    },
    searchInput: {
        flex: 1,
        fontSize: 14.5,
        color: theme.colors.text,
    } as any,
    centered: {
        paddingVertical: 32,
        alignItems: 'center',
        justifyContent: 'center',
    },
}));
