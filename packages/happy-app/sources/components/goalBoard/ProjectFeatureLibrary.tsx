import * as React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { GoalBoardCatalogEntry } from '@slopus/happy-wire';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';
import { GoalBoardButton as Button } from './GoalBoardButton';
import { ProjectFeatureGallery } from './ProjectGallery';
import { ProjectSavedItems } from './ProjectSavedItems';
import { useLibraryItems } from '@/hooks/useLibraryItems';

export function ProjectFeatureLibrary({ machineId, entries, projectPath, query, onSelect, compactList = false }: { machineId: string; entries: GoalBoardCatalogEntry[]; projectPath: string; query: string; onSelect: (entry: GoalBoardCatalogEntry) => void; compactList?: boolean }) {
    const { theme } = useUnistyles();
    const library = useLibraryItems(machineId);
    const [deleted, setDeleted] = React.useState(false);
    const matching = entries.filter(entry => (entry.title + (entry.summary ?? '')).toLowerCase().includes(query.trim().toLowerCase()));
    const visible = matching.filter(entry => (library.stateOf({ kind: 'feature', projectPath: entry.featurePath })?.state === 'deleted') === deleted);
    return <View style={{ gap: 16 }} testID="project-feature-library">
        <View style={{ flexDirection: 'row', gap: 8 }}><Button variant="chip" selected={!deleted} label={t('projectGoals.subprojects')} onPress={() => setDeleted(false)}><Text style={{ color: theme.colors.text }}>{t('projectGoals.subprojects')}</Text></Button><Button variant="chip" selected={deleted} label={t('projectGoals.deletedProjects')} onPress={() => setDeleted(true)} testID="feature-filter-deleted"><Text style={{ color: theme.colors.text }}>{t('projectGoals.deletedProjects')}</Text></Button></View>
        {deleted ? <ProjectSavedItems items={visible.map(entry => ({ ...library.stateOf({ kind: 'feature', projectPath: entry.featurePath })!, title: entry.title }))} library={library} onOpen={() => {}} />
            : compactList ? <View style={styles.compactList} testID="project-feature-compact-list">
                {visible.map(entry => {
                    const title = entry.featurePath === projectPath ? t('projectGoals.tasks') : entry.title;
                    return <Pressable
                        key={entry.featurePath}
                        accessibilityRole="button"
                        accessibilityLabel={title}
                        onPress={() => onSelect(entry)}
                        style={({ pressed }) => [
                            styles.compactRow,
                            { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider },
                            pressed && { backgroundColor: theme.colors.surfacePressed },
                        ]}
                    >
                        <Ionicons name="folder-outline" size={18} color={theme.colors.textLink} />
                        <View style={styles.compactMain}>
                            <Text numberOfLines={2} style={styles.compactTitle}>{title}</Text>
                            {!!entry.summary && <Text numberOfLines={1} style={styles.compactSummary}>{entry.summary}</Text>}
                        </View>
                        <Ionicons name="chevron-forward" size={16} color={theme.colors.textSecondary} />
                    </Pressable>;
                })}
            </View> : <ProjectFeatureGallery entries={visible} projectPath={projectPath} onSelect={onSelect} library={library} />}
        {!visible.length && <Text style={{ padding: 16, color: theme.colors.textSecondary }}>{t('projectGoals.noMatchingItems')}</Text>}
    </View>;
}

const styles = StyleSheet.create(theme => ({
    compactList: { gap: 8 },
    compactRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingHorizontal: 12,
        paddingVertical: 11,
        borderRadius: 12,
        borderWidth: StyleSheet.hairlineWidth,
    },
    compactMain: { flex: 1, minWidth: 0, gap: 2 },
    compactTitle: { fontSize: 14, lineHeight: 19, color: theme.colors.text, ...Typography.default('semiBold') },
    compactSummary: { fontSize: 12, lineHeight: 17, color: theme.colors.textSecondary, ...Typography.default() },
}));
