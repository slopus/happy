import * as React from 'react';
import {
    ActivityIndicator,
    Modal as RNModal,
    Platform,
    Pressable,
    ScrollView,
    Text,
    TextInput,
    View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type {
    GoalArchiveEntry,
    GoalAssociationTarget,
    GoalProject,
    GoalTask,
    GoalTrashEntry,
} from '@slopus/happy-wire';
import { Typography } from '@/constants/Typography';
import { multiplyColorOpacity } from '@/utils/colorOpacity';
import {
    buildLibraryProjectMatches,
    normalizeArchivePath,
    treeWorkspaceCopy,
    type WorkspaceLibraryTab,
} from './projectTreeWorkspaceModel';

function kindIcon(kind: 'project' | 'feature' | 'task'): React.ComponentProps<typeof Ionicons>['name'] {
    if (kind === 'project') return 'briefcase-outline';
    if (kind === 'feature') return 'folder-outline';
    return 'checkmark-circle-outline';
}

function kindLabel(
    kind: 'project' | 'feature' | 'task',
    copy: ReturnType<typeof treeWorkspaceCopy>,
): string {
    if (kind === 'project') return copy.kindProject;
    if (kind === 'feature') return copy.kindFeature;
    return copy.kindTask;
}

export type MobileProjectLibraryModalProps = {
    visible: boolean;
    initialTab?: WorkspaceLibraryTab;
    onClose: () => void;
    projects: GoalProject[];
    boards?: Record<string, { snapshot: { tasks: GoalTask[] } }>;
    availableScopePaths?: ReadonlySet<string>;
    activeProjectPaths: ReadonlySet<string>;
    goalTreeProjectPaths?: ReadonlySet<string>;
    archived: GoalArchiveEntry[];
    trashed: GoalTrashEntry[];
    loadingArchiveState?: boolean;
    error?: string | null;
    busy?: boolean;
    onToggleProjectVisibility: (project: GoalProject, currentlyInWorkspace: boolean) => void;
    onToggleProjectGoalTree?: (project: GoalProject, currentlyShown: boolean) => void;
    onSelectProject: (project: GoalProject) => void;
    onSelectGoalTarget?: (target: { projectPath: string; featurePath: string; taskId?: string }) => void;
    onSearchCatalog?: (query: string) => Promise<GoalAssociationTarget[]>;
    onCreateProject: () => void;
    onRestoreArchive: (entry: GoalArchiveEntry) => void;
    onRestoreTrash: (entry: GoalTrashEntry) => void;
    onRequestPurgeTrash: (entry: GoalTrashEntry) => void;
    onRequestEmptyTrash: () => void;
    createDisabled: boolean;
    readOnly: boolean;
    offline: boolean;
    bottomInset?: number;
};

/**
 * Mobile counterpart to PC ProjectWorkspaceLibraryModal.
 * Zero cover images; exact same 4-tab Active Workspace / Project Library / Archive / Trash model.
 */
export function MobileProjectLibraryModal({
    visible,
    initialTab = 'all',
    onClose,
    projects,
    boards,
    availableScopePaths,
    activeProjectPaths,
    goalTreeProjectPaths,
    archived,
    trashed,
    loadingArchiveState,
    error,
    busy,
    onToggleProjectVisibility,
    onToggleProjectGoalTree,
    onSelectProject,
    onSelectGoalTarget,
    onSearchCatalog,
    onCreateProject,
    onRestoreArchive,
    onRestoreTrash,
    onRequestPurgeTrash,
    onRequestEmptyTrash,
    createDisabled,
    readOnly,
    offline,
    bottomInset = 0,
}: MobileProjectLibraryModalProps) {
    const { theme } = useUnistyles();
    const copy = treeWorkspaceCopy();
    const [tab, setTab] = React.useState<WorkspaceLibraryTab>(initialTab);
    const [query, setQuery] = React.useState('');
    const [searchFocused, setSearchFocused] = React.useState(false);
    const [catalogHits, setCatalogHits] = React.useState<GoalAssociationTarget[]>([]);
    const [searchingCatalog, setSearchingCatalog] = React.useState(false);
    const searchSeqRef = React.useRef(0);

    React.useEffect(() => {
        if (visible) {
            setTab(initialTab);
            setQuery('');
            setSearchFocused(false);
            setCatalogHits([]);
            setSearchingCatalog(false);
        }
    }, [visible, initialTab]);

    const trimmedQuery = query.trim();
    const q = trimmedQuery.toLowerCase();

    const prevSearchCatalogRef = React.useRef(onSearchCatalog);
    React.useEffect(() => {
        const catalogChanged = prevSearchCatalogRef.current !== onSearchCatalog;
        prevSearchCatalogRef.current = onSearchCatalog;
        const seq = ++searchSeqRef.current;
        if (!visible || !trimmedQuery || (tab !== 'all' && tab !== 'hidden') || !onSearchCatalog || offline) {
            setCatalogHits([]);
            setSearchingCatalog(false);
            return;
        }
        if (catalogChanged) {
            setCatalogHits([]);
        }
        setSearchingCatalog(true);
        let active = true;
        const timer = setTimeout(() => {
            void onSearchCatalog(trimmedQuery)
                .then(items => {
                    if (!active || searchSeqRef.current !== seq) return;
                    setCatalogHits(items);
                })
                .catch(() => {
                    if (!active || searchSeqRef.current !== seq) return;
                    setCatalogHits([]);
                })
                .finally(() => {
                    if (active && searchSeqRef.current === seq) {
                        setSearchingCatalog(false);
                    }
                });
        }, 150);
        return () => {
            active = false;
            clearTimeout(timer);
        };
    }, [visible, trimmedQuery, tab, offline, onSearchCatalog]);

    const hiddenProjects = React.useMemo(
        () => projects.filter(p => !activeProjectPaths.has(normalizeArchivePath(p.projectPath))),
        [projects, activeProjectPaths],
    );

    const matchedProjects = React.useMemo(
        () => buildLibraryProjectMatches({
            projects: tab === 'hidden' ? hiddenProjects : projects,
            query: trimmedQuery,
            catalogTargets: catalogHits,
            boards,
            availableScopePaths,
        }),
        [tab, hiddenProjects, projects, trimmedQuery, catalogHits, boards, availableScopePaths],
    );

    const filteredArchived = React.useMemo(
        () => archived.filter(
            item => !q || `${item.id} ${item.title} ${item.parentTitle ?? ''} ${item.originalPath}`.toLowerCase().includes(q),
        ),
        [archived, q],
    );

    const filteredTrashed = React.useMemo(
        () => trashed.filter(
            item => !q || `${item.id} ${item.title} ${item.parentTitle ?? ''} ${item.originalPath}`.toLowerCase().includes(q),
        ),
        [trashed, q],
    );

    const explanation = tab === 'all'
        ? copy.libraryExplainAll
        : tab === 'hidden'
            ? copy.libraryExplainHidden
            : tab === 'archived'
                ? copy.libraryExplainArchived
                : '';

    const handleClose = React.useCallback(() => {
        if (busy) return;
        onClose();
    }, [busy, onClose]);

    if (!visible) return null;

    return (
        <RNModal
            transparent
            visible={visible}
            animationType={Platform.OS === 'web' ? 'none' : 'slide'}
            onRequestClose={handleClose}
        >
            <View style={[styles.backdrop, { backgroundColor: theme.colors.modal.backdrop }]}>
                <Pressable
                    style={StyleSheet.absoluteFill}
                    accessibilityRole="button"
                    accessibilityLabel={copy.cancel}
                    onPress={handleClose}
                />
                <View
                    testID="mobile-workspace-library-modal"
                    accessibilityViewIsModal
                    style={[
                        styles.sheet,
                        {
                            backgroundColor: theme.colors.surface,
                            borderColor: theme.colors.divider,
                            paddingBottom: Math.max(12, bottomInset),
                        },
                    ]}
                >
                    <View style={[styles.header, { borderBottomColor: theme.colors.divider }]}>
                        <Text style={styles.title}>{copy.libraryModalTitle}</Text>
                        <Pressable
                            testID="mobile-library-close"
                            accessibilityRole="button"
                            accessibilityLabel={copy.done}
                            disabled={busy}
                            onPress={handleClose}
                            style={({ pressed }) => [
                                styles.closeBtn,
                                pressed && !busy && { backgroundColor: theme.colors.surfacePressed },
                                busy && styles.disabled,
                            ]}
                        >
                            <Ionicons name="close" size={20} color={theme.colors.textSecondary} />
                        </Pressable>
                    </View>

                    <View style={styles.body}>
                        <View
                            style={[styles.tabs, { backgroundColor: theme.colors.surfaceHigh }]}
                            testID="mobile-library-tabs"
                        >
                            {([
                                ['all', copy.libraryTabAll, null],
                                ['hidden', copy.libraryTabHidden, hiddenProjects.length],
                                ['archived', copy.libraryTabArchived, archived.length],
                                ['trash', copy.libraryTabTrash, trashed.length],
                            ] as const).map(([key, label, count]) => {
                                const selected = tab === key;
                                return (
                                    <Pressable
                                        key={key}
                                        testID={`mobile-library-tab-${key}`}
                                        accessibilityRole="tab"
                                        accessibilityState={{ selected }}
                                        onPress={() => setTab(key)}
                                        style={({ pressed }) => [
                                            styles.tabBtn,
                                            selected && { backgroundColor: theme.colors.surface },
                                            !selected && pressed && { backgroundColor: theme.colors.surfacePressed },
                                        ]}
                                    >
                                        <Text
                                            numberOfLines={1}
                                            style={[
                                                styles.tabText,
                                                { color: selected ? theme.colors.textLink : theme.colors.textSecondary },
                                                selected && styles.tabTextActive,
                                            ]}
                                        >
                                            {count === null ? label : `${label} ${count}`}
                                        </Text>
                                    </Pressable>
                                );
                            })}
                        </View>

                        <View
                            style={[
                                styles.searchWrap,
                                {
                                    borderColor: searchFocused ? theme.colors.textLink : theme.colors.divider,
                                    backgroundColor: theme.colors.input.background,
                                },
                            ]}
                        >
                            <Ionicons name="search-outline" size={16} color={theme.colors.textSecondary} />
                            <TextInput
                                testID="mobile-library-search"
                                value={query}
                                onChangeText={setQuery}
                                onFocus={() => setSearchFocused(true)}
                                onBlur={() => setSearchFocused(false)}
                                placeholder={copy.librarySearch}
                                placeholderTextColor={theme.colors.input.placeholder}
                                accessibilityLabel={copy.librarySearch}
                                style={[styles.searchInput, { color: theme.colors.input.text }]}
                            />
                            {searchingCatalog && (
                                <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                            )}
                            {!!query && (
                                <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel={copy.clearSearch}
                                    onPress={() => setQuery('')}
                                    style={styles.clearBtn}
                                >
                                    <Ionicons name="close" size={16} color={theme.colors.textSecondary} />
                                </Pressable>
                            )}
                        </View>

                        {!!explanation && (
                            <Text style={styles.explanation}>{explanation}</Text>
                        )}
                        {!!error && (
                            <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text>
                        )}

                        <ScrollView
                            style={styles.list}
                            contentContainerStyle={styles.listContent}
                            keyboardShouldPersistTaps="handled"
                            testID="mobile-library-list"
                        >
                            {(tab === 'all' || tab === 'hidden') && (
                                matchedProjects.length === 0 ? (
                                    <View style={styles.emptyBlock}>
                                        {searchingCatalog ? (
                                            <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                                        ) : (
                                            <Text style={styles.mutedText}>
                                                {q ? copy.emptyFilter : tab === 'hidden' ? copy.libraryEmptyHidden : copy.libraryEmptyAll}
                                            </Text>
                                        )}
                                    </View>
                                ) : matchedProjects.map(({ project, subMatches }) => {
                                    const normPath = normalizeArchivePath(project.projectPath);
                                    const inWorkspace = activeProjectPaths.has(normPath);
                                    const goalTreeShown = !!goalTreeProjectPaths?.has(normPath);
                                    return (
                                        <View
                                            key={project.projectPath}
                                            testID={`mobile-library-item-${project.projectPath}`}
                                            style={[
                                                styles.recordCard,
                                                {
                                                    backgroundColor: theme.colors.surface,
                                                    borderColor: theme.colors.divider,
                                                },
                                            ]}
                                        >
                                            <View style={styles.recordRow}>
                                                <Ionicons
                                                    name={goalTreeShown ? 'git-branch-outline' : 'briefcase-outline'}
                                                    size={18}
                                                    color={theme.colors.textLink}
                                                />
                                                <Pressable
                                                    accessibilityRole="button"
                                                    accessibilityLabel={project.title}
                                                    onPress={() => {
                                                        onSelectProject(project);
                                                        onClose();
                                                    }}
                                                    style={styles.recordMain}
                                                >
                                                    <Text numberOfLines={2} style={styles.recordTitle}>{project.title}</Text>
                                                    <Text numberOfLines={1} style={styles.recordSub}>
                                                        {[
                                                            copy.kindProject,
                                                            inWorkspace ? copy.libraryInWorkspace : copy.libraryRemovedFromWorkspace,
                                                            inWorkspace && goalTreeShown ? copy.goalConfiguredTag : '',
                                                            subMatches.length > 0 ? copy.subMatchesCount(subMatches.length) : '',
                                                        ].filter(Boolean).join(' · ')}
                                                    </Text>
                                                </Pressable>
                                            </View>

                                            <View style={styles.recordActions}>
                                                {inWorkspace && !readOnly && onToggleProjectGoalTree && (
                                                    <Pressable
                                                        testID={`mobile-library-goal-tree-${project.projectPath}`}
                                                        accessibilityRole="button"
                                                        accessibilityLabel={goalTreeShown ? copy.goalTasksToggleOff : copy.goalTasksToggleOn}
                                                        accessibilityState={{ selected: goalTreeShown }}
                                                        onPress={() => onToggleProjectGoalTree(project, goalTreeShown)}
                                                        style={({ pressed }) => [
                                                            styles.actionChip,
                                                            goalTreeShown
                                                                ? { backgroundColor: theme.colors.surfaceSelected, borderColor: theme.colors.textLink }
                                                                : { backgroundColor: theme.colors.surfaceHigh, borderColor: theme.colors.divider },
                                                            pressed && { opacity: 0.84 },
                                                        ]}
                                                    >
                                                        <Ionicons
                                                            name="git-branch-outline"
                                                            size={13}
                                                            color={goalTreeShown ? theme.colors.textLink : theme.colors.textSecondary}
                                                        />
                                                        <Text
                                                            style={[
                                                                styles.actionChipText,
                                                                { color: goalTreeShown ? theme.colors.textLink : theme.colors.textSecondary },
                                                            ]}
                                                        >
                                                            {copy.showGoalTasksShort}
                                                        </Text>
                                                    </Pressable>
                                                )}
                                                <Pressable
                                                    testID={`mobile-library-pin-${project.projectPath}`}
                                                    accessibilityRole="button"
                                                    accessibilityLabel={inWorkspace ? copy.unpinFromWorkspace : copy.pinToWorkspace}
                                                    onPress={() => onToggleProjectVisibility(project, inWorkspace)}
                                                    style={({ pressed }) => [
                                                        styles.actionChip,
                                                        inWorkspace
                                                            ? { backgroundColor: theme.colors.surfaceHigh, borderColor: theme.colors.divider }
                                                            : { backgroundColor: theme.colors.surfaceSelected, borderColor: 'transparent' },
                                                        pressed && { opacity: 0.84 },
                                                    ]}
                                                >
                                                    <Text
                                                        style={[
                                                            styles.actionChipText,
                                                            { color: inWorkspace ? theme.colors.text : theme.colors.textLink },
                                                        ]}
                                                    >
                                                        {inWorkspace ? copy.unpinFromWorkspace : copy.pinToWorkspace}
                                                    </Text>
                                                </Pressable>
                                            </View>

                                            {subMatches.length > 0 && (
                                                <View style={[styles.subMatchesList, { borderTopColor: theme.colors.divider }]}>
                                                    {subMatches.map(sub => {
                                                        const isTask = sub.kind === 'task';
                                                        const accent = isTask ? theme.colors.textLink : theme.colors.success;
                                                        return (
                                                            <Pressable
                                                                key={sub.id}
                                                                testID={`mobile-library-submatch-${sub.id}`}
                                                                accessibilityRole="button"
                                                                accessibilityLabel={`${isTask ? copy.kindTask : copy.kindFeature} · ${sub.label}`}
                                                                onPress={() => {
                                                                    if (onSelectGoalTarget) {
                                                                        onSelectGoalTarget({
                                                                            projectPath: sub.projectPath,
                                                                            featurePath: sub.featurePath,
                                                                            taskId: sub.taskId,
                                                                        });
                                                                    } else {
                                                                        onSelectProject(project);
                                                                    }
                                                                    onClose();
                                                                }}
                                                                style={({ pressed }) => [
                                                                    styles.subMatchRow,
                                                                    pressed && { backgroundColor: theme.colors.surfacePressed },
                                                                ]}
                                                            >
                                                                <View style={[styles.subMatchBadge, { backgroundColor: multiplyColorOpacity(accent, 0.14) }]}>
                                                                    <Text style={[styles.subMatchBadgeText, { color: accent }]}>
                                                                        {isTask ? copy.kindTask : copy.kindFeature}
                                                                    </Text>
                                                                </View>
                                                                <Text numberOfLines={1} style={styles.subMatchLabel}>{sub.label}</Text>
                                                                <Text style={[styles.subMatchJump, { color: theme.colors.textLink }]}>
                                                                    {copy.jumpDirect} →
                                                                </Text>
                                                            </Pressable>
                                                        );
                                                    })}
                                                </View>
                                            )}
                                        </View>
                                    );
                                })
                            )}

                            {tab === 'archived' && (
                                loadingArchiveState && filteredArchived.length === 0 ? (
                                    <View style={styles.emptyBlock}>
                                        <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                                    </View>
                                ) : filteredArchived.length === 0 ? (
                                    <View style={styles.emptyBlock}>
                                        <Text style={styles.mutedText}>{q ? copy.emptyFilter : copy.libraryEmptyArchived}</Text>
                                    </View>
                                ) : filteredArchived.map(entry => (
                                    <View
                                        key={entry.id}
                                        testID={`mobile-library-archived-${entry.id}`}
                                        style={[styles.recordCard, { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider }]}
                                    >
                                        <View style={styles.recordRow}>
                                            <Ionicons name={kindIcon(entry.kind)} size={18} color={theme.colors.textLink} />
                                            <View style={styles.recordMain}>
                                                <Text numberOfLines={2} style={styles.recordTitle}>{entry.title}</Text>
                                                <Text numberOfLines={1} style={styles.recordSub}>
                                                    {`${kindLabel(entry.kind, copy)} · ${entry.parentTitle || copy.topLevelProject}`}
                                                </Text>
                                            </View>
                                            {!readOnly && (
                                                <Pressable
                                                    testID={`mobile-library-restore-archive-${entry.id}`}
                                                    accessibilityRole="button"
                                                    accessibilityLabel={`${copy.restore} · ${entry.title}`}
                                                    disabled={busy || offline}
                                                    onPress={() => onRestoreArchive(entry)}
                                                    style={({ pressed }) => [
                                                        styles.actionChip,
                                                        { backgroundColor: theme.colors.surfaceSelected, borderColor: 'transparent' },
                                                        pressed && { opacity: 0.84 },
                                                        (busy || offline) && styles.disabled,
                                                    ]}
                                                >
                                                    <Text style={[styles.actionChipText, { color: theme.colors.textLink }]}>{copy.restore}</Text>
                                                </Pressable>
                                            )}
                                        </View>
                                    </View>
                                ))
                            )}

                            {tab === 'trash' && (
                                loadingArchiveState && filteredTrashed.length === 0 ? (
                                    <View style={styles.emptyBlock}>
                                        <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                                    </View>
                                ) : filteredTrashed.length === 0 ? (
                                    <View style={styles.emptyBlock}>
                                        <Text style={styles.mutedText}>{q ? copy.emptyFilter : copy.libraryEmptyTrash}</Text>
                                    </View>
                                ) : filteredTrashed.map(entry => (
                                    <View
                                        key={entry.id}
                                        testID={`mobile-library-trash-${entry.id}`}
                                        style={[styles.recordCard, { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider }]}
                                    >
                                        <View style={styles.recordRow}>
                                            <Ionicons name={kindIcon(entry.kind)} size={18} color={theme.colors.textLink} />
                                            <View style={styles.recordMain}>
                                                <Text numberOfLines={2} style={styles.recordTitle}>{entry.title}</Text>
                                                <Text numberOfLines={1} style={styles.recordSub}>
                                                    {`${kindLabel(entry.kind, copy)} · ${entry.parentTitle || copy.topLevelProject}`}
                                                </Text>
                                            </View>
                                        </View>
                                        {!readOnly && (
                                            <View style={styles.recordActions}>
                                                <Pressable
                                                    testID={`mobile-library-restore-trash-${entry.id}`}
                                                    accessibilityRole="button"
                                                    accessibilityLabel={`${copy.restore} · ${entry.title}`}
                                                    disabled={busy || offline}
                                                    onPress={() => onRestoreTrash(entry)}
                                                    style={({ pressed }) => [
                                                        styles.actionChip,
                                                        { backgroundColor: theme.colors.surfaceSelected, borderColor: 'transparent' },
                                                        pressed && { opacity: 0.84 },
                                                        (busy || offline) && styles.disabled,
                                                    ]}
                                                >
                                                    <Text style={[styles.actionChipText, { color: theme.colors.textLink }]}>{copy.restore}</Text>
                                                </Pressable>
                                                <Pressable
                                                    testID={`mobile-library-purge-trash-${entry.id}`}
                                                    accessibilityRole="button"
                                                    accessibilityLabel={`${copy.purgeConfirm} · ${entry.title}`}
                                                    disabled={busy || offline}
                                                    onPress={() => onRequestPurgeTrash(entry)}
                                                    style={({ pressed }) => [
                                                        styles.actionChip,
                                                        { backgroundColor: theme.colors.box.error.background, borderColor: 'transparent' },
                                                        pressed && { opacity: 0.84 },
                                                        (busy || offline) && styles.disabled,
                                                    ]}
                                                >
                                                    <Text style={[styles.actionChipText, { color: theme.colors.textDestructive }]}>
                                                        {copy.purgeConfirm}
                                                    </Text>
                                                </Pressable>
                                            </View>
                                        )}
                                    </View>
                                ))
                            )}
                        </ScrollView>
                    </View>

                    <View style={[styles.footer, { borderTopColor: theme.colors.divider }]}>
                        {tab === 'trash' ? (
                            trashed.length > 0 && !readOnly && !offline ? (
                                <Pressable
                                    testID="mobile-library-empty-trash"
                                    accessibilityRole="button"
                                    accessibilityLabel={copy.emptyTrash}
                                    disabled={busy}
                                    onPress={onRequestEmptyTrash}
                                    style={({ pressed }) => [
                                        styles.secondaryBtn,
                                        { backgroundColor: theme.colors.box.error.background, borderColor: 'transparent' },
                                        pressed && { opacity: 0.84 },
                                        busy && styles.disabled,
                                    ]}
                                >
                                    <Ionicons name="trash-outline" size={15} color={theme.colors.textDestructive} />
                                    <Text style={[styles.secondaryBtnText, { color: theme.colors.textDestructive }]}>
                                        {copy.emptyTrash}
                                    </Text>
                                </Pressable>
                            ) : <View />
                        ) : (
                            <Pressable
                                testID="mobile-library-create-project"
                                accessibilityRole="button"
                                accessibilityLabel={copy.createProject}
                                disabled={createDisabled}
                                onPress={() => {
                                    onClose();
                                    onCreateProject();
                                }}
                                style={({ pressed }) => [
                                    styles.secondaryBtn,
                                    { backgroundColor: theme.colors.surfaceHigh, borderColor: theme.colors.divider },
                                    pressed && !createDisabled && { backgroundColor: theme.colors.surfacePressed },
                                    createDisabled && styles.disabled,
                                ]}
                            >
                                <Ionicons name="add" size={16} color={theme.colors.text} />
                                <Text style={[styles.secondaryBtnText, { color: theme.colors.text }]}>{copy.createProject}</Text>
                            </Pressable>
                        )}
                        <Pressable
                            testID="mobile-library-done"
                            accessibilityRole="button"
                            accessibilityLabel={copy.done}
                            disabled={busy}
                            onPress={handleClose}
                            style={({ pressed }) => [
                                styles.primaryBtn,
                                { backgroundColor: theme.colors.button.primary.background },
                                pressed && !busy && { opacity: 0.88 },
                                busy && styles.disabled,
                            ]}
                        >
                            <Text style={[styles.primaryBtnText, { color: theme.colors.button.primary.tint }]}>
                                {copy.done}
                            </Text>
                        </Pressable>
                    </View>
                </View>
            </View>
        </RNModal>
    );
}

const styles = StyleSheet.create(theme => ({
    backdrop: {
        flex: 1,
        justifyContent: 'flex-end',
    },
    sheet: {
        height: '88%',
        borderTopLeftRadius: 18,
        borderTopRightRadius: 18,
        borderTopWidth: StyleSheet.hairlineWidth,
        overflow: 'hidden',
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderBottomWidth: StyleSheet.hairlineWidth,
    },
    title: {
        fontSize: 16,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    closeBtn: {
        width: 36,
        height: 36,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    body: {
        flex: 1,
        paddingHorizontal: 14,
        paddingTop: 12,
        gap: 10,
    },
    tabs: {
        flexDirection: 'row',
        padding: 3,
        borderRadius: 11,
        gap: 3,
    },
    tabBtn: {
        flex: 1,
        minHeight: 34,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 4,
    },
    tabText: {
        fontSize: 12,
        ...Typography.default(),
    },
    tabTextActive: {
        ...Typography.default('semiBold'),
    },
    searchWrap: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        height: 40,
        paddingHorizontal: 11,
        borderRadius: 10,
        borderWidth: 1,
    },
    searchInput: {
        flex: 1,
        minWidth: 0,
        fontSize: 13.5,
        paddingVertical: 0,
        ...Typography.default(),
    },
    clearBtn: {
        width: 28,
        height: 28,
        borderRadius: 14,
        alignItems: 'center',
        justifyContent: 'center',
    },
    explanation: {
        fontSize: 12,
        lineHeight: 17,
        color: theme.colors.textSecondary,
        paddingHorizontal: 2,
        ...Typography.default(),
    },
    errorText: {
        fontSize: 12,
        lineHeight: 17,
        color: theme.colors.textDestructive,
        paddingHorizontal: 2,
        ...Typography.default(),
    },
    list: {
        flex: 1,
    },
    listContent: {
        gap: 8,
        paddingBottom: 12,
    },
    emptyBlock: {
        paddingVertical: 36,
        alignItems: 'center',
        justifyContent: 'center',
    },
    mutedText: {
        fontSize: 13,
        color: theme.colors.textSecondary,
        textAlign: 'center',
        ...Typography.default(),
    },
    recordCard: {
        borderRadius: 12,
        borderWidth: StyleSheet.hairlineWidth,
        padding: 11,
        gap: 9,
    },
    recordRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
    },
    recordMain: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
    recordTitle: {
        fontSize: 14,
        lineHeight: 19,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    recordSub: {
        fontSize: 12,
        lineHeight: 16,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    recordActions: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-end',
        flexWrap: 'wrap',
        gap: 8,
    },
    actionChip: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 4,
        minHeight: 32,
        paddingHorizontal: 11,
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
    },
    actionChipText: {
        fontSize: 12,
        ...Typography.default('semiBold'),
    },
    subMatchesList: {
        borderTopWidth: StyleSheet.hairlineWidth,
        paddingTop: 6,
        gap: 4,
    },
    subMatchRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        minHeight: 34,
        paddingHorizontal: 6,
        borderRadius: 8,
    },
    subMatchBadge: {
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 5,
    },
    subMatchBadgeText: {
        fontSize: 10.5,
        ...Typography.default('semiBold'),
    },
    subMatchLabel: {
        flex: 1,
        minWidth: 0,
        fontSize: 12.5,
        color: theme.colors.text,
        ...Typography.default(),
    },
    subMatchJump: {
        fontSize: 11.5,
        ...Typography.default('semiBold'),
    },
    footer: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 14,
        paddingTop: 10,
        borderTopWidth: StyleSheet.hairlineWidth,
        gap: 10,
    },
    secondaryBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 5,
        minHeight: 38,
        paddingHorizontal: 13,
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
    },
    secondaryBtnText: {
        fontSize: 13,
        ...Typography.default('semiBold'),
    },
    primaryBtn: {
        minHeight: 38,
        paddingHorizontal: 18,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    primaryBtnText: {
        fontSize: 13,
        ...Typography.default('semiBold'),
    },
    disabled: {
        opacity: 0.45,
    },
}));
