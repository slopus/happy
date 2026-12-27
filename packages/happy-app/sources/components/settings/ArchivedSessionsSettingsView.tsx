import * as React from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { NoProjectIcon } from '@/components/NoProjectIcon';
import { SessionHistoryList } from '@/components/SessionHistoryList';
import { SettingsScopeBar } from '@/components/settings/SettingsScopeBar';
import { SettingsSelect, type SettingsSelectOption } from '@/components/settings/SettingsSelect';
import {
    ARCHIVE_FILTER_ALL,
    ARCHIVE_FILTER_NO_PROJECT,
    buildArchiveFilterFacets,
    filterArchivedSessions,
} from '@/components/settings/archiveFilterModel';
import { Typography } from '@/constants/Typography';
import { bulkDeleteSessions, bulkRestoreSessions } from '@/hooks/bulkSessionActions';
import { useConversationSessions } from '@/hooks/useConversationSessions';
import { Modal } from '@/modal';
import { useAllMachines } from '@/sync/storage';
import { sync } from '@/sync/sync';
import { getCurrentLanguage, t } from '@/text';
import { isSessionArchived } from '@/utils/sessionLifecycle';

function isZhLocaleSafe(): boolean {
    try {
        return getCurrentLanguage().startsWith('zh');
    } catch {
        return false;
    }
}

export const ArchivedSessionsSettingsView = React.memo(function ArchivedSessionsSettingsView() {
    const { theme } = useUnistyles();
    const isZh = isZhLocaleSafe();
    const tr = React.useCallback((zh: string, en: string) => (isZh ? zh : en), [isZh]);

    const allSessions = useConversationSessions();
    const machines = useAllMachines({ includeOffline: true });

    const [projectFilter, setProjectFilter] = React.useState<string>(ARCHIVE_FILTER_ALL);
    const [machineFilter, setMachineFilter] = React.useState<string>(ARCHIVE_FILTER_ALL);
    const [selectionMode, setSelectionMode] = React.useState(false);
    const [selectedIds, setSelectedIds] = React.useState<Set<string>>(() => new Set());
    const [busyAction, setBusyAction] = React.useState<'restore' | 'delete' | null>(null);

    const archivedSessions = React.useMemo(
        () => (allSessions ?? []).filter(isSessionArchived),
        [allSessions],
    );

    const facets = React.useMemo(
        () => buildArchiveFilterFacets(archivedSessions, machines),
        [archivedSessions, machines],
    );

    const filteredSessions = React.useMemo(
        () => filterArchivedSessions(archivedSessions, { project: projectFilter, machine: machineFilter }, machines),
        [archivedSessions, machines, machineFilter, projectFilter],
    );

    const visibleSessionIds = React.useMemo(
        () => new Set(filteredSessions.map((session) => session.id)),
        [filteredSessions],
    );

    // Prune hidden selections whenever the active filter or underlying archive list changes.
    React.useEffect(() => {
        setSelectedIds((prev) => {
            if (prev.size === 0) return prev;
            let changed = false;
            const next = new Set<string>();
            for (const id of prev) {
                if (visibleSessionIds.has(id)) {
                    next.add(id);
                } else {
                    changed = true;
                }
            }
            return changed ? next : prev;
        });
    }, [visibleSessionIds]);

    React.useEffect(() => {
        if (filteredSessions.length === 0 && selectionMode) {
            setSelectionMode(false);
        }
    }, [filteredSessions.length, selectionMode]);

    const projectOptions = React.useMemo<SettingsSelectOption<string>[]>(() => {
        const items: SettingsSelectOption<string>[] = [
            {
                value: ARCHIVE_FILTER_ALL,
                label: tr('所有项目', 'All projects'),
                meta: archivedSessions.length > 0 ? String(archivedSessions.length) : undefined,
                testID: 'archive-project-option-all',
            },
            ...facets.projects.map((project) => ({
                value: project.value,
                label: project.name,
                description: project.displayPath !== project.name ? project.displayPath : undefined,
                meta: String(project.count),
                icon: (
                    <View style={[styles.monogramBadge, { backgroundColor: theme.colors.surfaceHigh ?? theme.colors.surfacePressed }]}>
                        <Text style={[styles.monogramText, { color: theme.colors.textSecondary }]}>
                            {project.monogram}
                        </Text>
                    </View>
                ),
                testID: `archive-project-option-${project.name}`,
            })),
        ];
        if (facets.noProjectCount > 0 || projectFilter === ARCHIVE_FILTER_NO_PROJECT) {
            items.push({
                value: ARCHIVE_FILTER_NO_PROJECT,
                label: t('directoryPicker.noProject'),
                meta: facets.noProjectCount > 0 ? String(facets.noProjectCount) : undefined,
                icon: <NoProjectIcon size={14} color={theme.colors.textSecondary} />,
                testID: 'archive-project-option-none',
            });
        }
        return items;
    }, [archivedSessions.length, facets.noProjectCount, facets.projects, projectFilter, theme.colors, tr]);

    const machineOptions = React.useMemo<SettingsSelectOption<string>[]>(() => [
        {
            value: ARCHIVE_FILTER_ALL,
            label: tr('所有设备', 'All machines'),
            testID: 'archive-machine-option-all',
        },
        ...facets.machines.map((machine) => ({
            value: machine.value,
            label: machine.name,
            meta: machine.count > 0 ? String(machine.count) : undefined,
            description: machine.online ? t('codingAgents.online') : t('codingAgents.offline'),
            testID: `archive-machine-option-${machine.value}`,
        })),
    ], [facets.machines, tr]);

    const handleStartSelection = React.useCallback((sessionId: string) => {
        setSelectionMode(true);
        setSelectedIds(new Set([sessionId]));
    }, []);

    const handleToggleSelection = React.useCallback((sessionId: string) => {
        setSelectedIds((prev) => {
            const next = new Set(prev);
            if (next.has(sessionId)) next.delete(sessionId);
            else next.add(sessionId);
            return next;
        });
    }, []);

    const toggleSelectAll = React.useCallback(() => {
        setSelectedIds((prev) => {
            if (prev.size === filteredSessions.length) {
                return new Set();
            }
            return new Set(filteredSessions.map((session) => session.id));
        });
    }, [filteredSessions]);

    const exitSelectionMode = React.useCallback(() => {
        setSelectionMode(false);
        setSelectedIds(new Set());
    }, []);

    const selectedSessions = React.useMemo(
        () => filteredSessions.filter((session) => selectedIds.has(session.id)),
        [filteredSessions, selectedIds],
    );

    const handleBulkRestore = React.useCallback(async () => {
        if (busyAction || selectedSessions.length === 0) return;
        setBusyAction('restore');
        try {
            await bulkRestoreSessions(selectedSessions);
            await sync.refreshSessions();
            exitSelectionMode();
        } catch (error) {
            Modal.alert(
                t('common.error'),
                error instanceof Error ? error.message : tr('恢复已归档会话失败', 'Failed to restore archived sessions'),
            );
        } finally {
            setBusyAction(null);
        }
    }, [busyAction, exitSelectionMode, selectedSessions, tr]);

    const handleBulkDelete = React.useCallback(async () => {
        if (busyAction || selectedSessions.length === 0) return;
        const confirmed = await Modal.confirm(
            tr('删除已选归档会话', 'Delete selected archived sessions'),
            tr(
                `确定永久删除已选中的 ${selectedSessions.length} 个归档会话？此操作不可撤销。`,
                `Permanently delete ${selectedSessions.length} selected archived session(s)? This cannot be undone.`,
            ),
            {
                confirmText: t('common.delete'),
                cancelText: t('common.cancel'),
                destructive: true,
            },
        );
        if (!confirmed) return;
        setBusyAction('delete');
        try {
            await bulkDeleteSessions(selectedSessions);
            await sync.refreshSessions();
            exitSelectionMode();
        } catch (error) {
            Modal.alert(
                t('common.error'),
                error instanceof Error ? error.message : tr('删除已归档会话失败', 'Failed to delete archived sessions'),
            );
        } finally {
            setBusyAction(null);
        }
    }, [busyAction, exitSelectionMode, selectedSessions, tr]);

    const hasActiveFilter = projectFilter !== ARCHIVE_FILTER_ALL || machineFilter !== ARCHIVE_FILTER_ALL;
    const allFilteredSelected = filteredSessions.length > 0 && selectedIds.size === filteredSessions.length;

    const resetFilters = React.useCallback(() => {
        setProjectFilter(ARCHIVE_FILTER_ALL);
        setMachineFilter(ARCHIVE_FILTER_ALL);
    }, []);

    const filteredEmptyFallback = archivedSessions.length > 0 && hasActiveFilter ? (
        <View style={styles.filteredEmptyWrap} testID="archive-filtered-empty">
            <View style={[styles.filteredEmptyCard, { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider }]}>
                <Ionicons name="archive-outline" size={24} color={theme.colors.textSecondary} />
                <Text style={[styles.filteredEmptyTitle, { color: theme.colors.text }]}>
                    {tr('当前筛选条件下没有已归档会话', 'No archived sessions match this filter')}
                </Text>
                <Pressable
                    testID="archive-reset-filters"
                    accessibilityRole="button"
                    accessibilityLabel={tr('重置筛选', 'Reset filters')}
                    onPress={resetFilters}
                    style={({ pressed }) => [
                        styles.actionButton,
                        { borderColor: theme.colors.divider, backgroundColor: theme.colors.surface },
                        pressed && { backgroundColor: theme.colors.surfacePressed },
                    ]}
                >
                    <Text style={[styles.actionText, { color: theme.colors.textLink }]}>
                        {tr('重置筛选', 'Reset filters')}
                    </Text>
                </Pressable>
            </View>
        </View>
    ) : undefined;

    return (
        <View style={[styles.root, { backgroundColor: theme.colors.groupped.background }]} testID="archive-settings-view">
            <SettingsScopeBar
                testID="archive-scope-bar"
                maxWidth={960}
                items={[
                    {
                        key: 'project',
                        label: tr('设置应用于', 'Scope'),
                        control: (
                            <SettingsSelect
                                testID="archive-project-select"
                                accessibilityLabel={tr('按项目筛选归档', 'Filter archive by project')}
                                title={tr('按项目筛选', 'Filter by project')}
                                size="compact"
                                align="left"
                                searchable={projectOptions.length > 6}
                                value={projectFilter}
                                options={projectOptions}
                                onChange={setProjectFilter}
                            />
                        ),
                    },
                    ...(machineOptions.length > 1 ? [{
                        key: 'machine',
                        label: tr('位于', 'On'),
                        control: (
                            <SettingsSelect
                                testID="archive-machine-select"
                                accessibilityLabel={tr('按设备筛选归档', 'Filter archive by machine')}
                                title={tr('按设备筛选', 'Filter by machine')}
                                size="compact"
                                align="left"
                                value={machineFilter}
                                options={machineOptions}
                                triggerIcon={<Ionicons name="laptop-outline" size={14} color={theme.colors.textSecondary} />}
                                onChange={setMachineFilter}
                            />
                        ),
                    }] : []),
                ]}
                actions={filteredSessions.length > 0 ? (
                    selectionMode ? (
                        <View style={styles.selectionToolbar} testID="archive-selection-toolbar">
                            <Pressable
                                testID="archive-select-all"
                                accessibilityRole="button"
                                disabled={busyAction !== null}
                                onPress={toggleSelectAll}
                                style={({ pressed }) => [
                                    styles.actionButton,
                                    { borderColor: theme.colors.divider, backgroundColor: theme.colors.surface },
                                    pressed && { backgroundColor: theme.colors.surfacePressed },
                                ]}
                            >
                                <Text style={[styles.actionText, { color: theme.colors.text }]}>
                                    {allFilteredSelected ? tr('取消全选', 'Clear all') : tr('全选', 'Select all')}
                                </Text>
                            </Pressable>

                            <Pressable
                                testID="archive-bulk-restore"
                                accessibilityRole="button"
                                accessibilityLabel={tr('恢复已选会话', 'Restore selected sessions')}
                                disabled={busyAction !== null || selectedSessions.length === 0}
                                onPress={() => void handleBulkRestore()}
                                style={({ pressed }) => [
                                    styles.actionButton,
                                    { borderColor: theme.colors.divider, backgroundColor: theme.colors.surface },
                                    pressed && { backgroundColor: theme.colors.surfacePressed },
                                    (busyAction !== null || selectedSessions.length === 0) && styles.disabled,
                                ]}
                            >
                                {busyAction === 'restore' ? (
                                    <ActivityIndicator size="small" color={theme.colors.textLink} />
                                ) : (
                                    <Ionicons name="arrow-undo-outline" size={14} color={theme.colors.textLink} />
                                )}
                                <Text style={[styles.actionText, { color: theme.colors.textLink }]}>
                                    {tr('恢复', 'Restore')}{selectedSessions.length > 0 ? ` (${selectedSessions.length})` : ''}
                                </Text>
                            </Pressable>

                            <Pressable
                                testID="archive-bulk-delete"
                                accessibilityRole="button"
                                accessibilityLabel={tr('删除已选会话', 'Delete selected sessions')}
                                disabled={busyAction !== null || selectedSessions.length === 0}
                                onPress={() => void handleBulkDelete()}
                                style={({ pressed }) => [
                                    styles.actionButton,
                                    { borderColor: theme.colors.divider, backgroundColor: theme.colors.surface },
                                    pressed && { backgroundColor: theme.colors.surfacePressed },
                                    (busyAction !== null || selectedSessions.length === 0) && styles.disabled,
                                ]}
                            >
                                {busyAction === 'delete' ? (
                                    <ActivityIndicator size="small" color={theme.colors.textDestructive} />
                                ) : (
                                    <Ionicons name="trash-outline" size={14} color={theme.colors.textDestructive} />
                                )}
                                <Text style={[styles.actionText, { color: theme.colors.textDestructive }]}>
                                    {t('common.delete')}{selectedSessions.length > 0 ? ` (${selectedSessions.length})` : ''}
                                </Text>
                            </Pressable>

                            <Pressable
                                testID="archive-selection-done"
                                accessibilityRole="button"
                                disabled={busyAction !== null}
                                onPress={exitSelectionMode}
                                style={({ pressed }) => [
                                    styles.actionButton,
                                    { borderColor: theme.colors.divider, backgroundColor: theme.colors.surfaceSelected },
                                    pressed && { backgroundColor: theme.colors.surfacePressed },
                                ]}
                            >
                                <Text style={[styles.actionText, { color: theme.colors.text }]}>
                                    {tr('完成', 'Done')}
                                </Text>
                            </Pressable>
                        </View>
                    ) : (
                        <Pressable
                            testID="archive-selection-toggle"
                            accessibilityRole="button"
                            accessibilityLabel={tr('批量选择已归档会话', 'Select archived sessions')}
                            onPress={() => setSelectionMode(true)}
                            style={({ pressed }) => [
                                styles.actionButton,
                                { borderColor: theme.colors.divider, backgroundColor: theme.colors.surface },
                                pressed && { backgroundColor: theme.colors.surfacePressed },
                            ]}
                        >
                            <Ionicons name="checkmark-circle-outline" size={14} color={theme.colors.textSecondary} />
                            <Text style={[styles.actionText, { color: theme.colors.text }]}>
                                {tr('选择', 'Select')}
                            </Text>
                        </Pressable>
                    )
                ) : null}
            />

            <View style={styles.listHost}>
                <SessionHistoryList
                    variant="page"
                    sessionsOverride={filteredSessions}
                    emptyFallback={filteredEmptyFallback}
                    selectionMode={selectionMode}
                    selectedIds={selectedIds}
                    onStartSelection={handleStartSelection}
                    onToggleSelection={handleToggleSelection}
                />
            </View>
        </View>
    );
});

const styles = StyleSheet.create(() => ({
    root: {
        flex: 1,
        minHeight: 0,
    },
    listHost: {
        flex: 1,
        minHeight: 0,
    },
    monogramBadge: {
        width: 20,
        height: 20,
        borderRadius: 5,
        alignItems: 'center',
        justifyContent: 'center',
    },
    monogramText: {
        ...Typography.default('semiBold'),
        fontSize: 10,
        lineHeight: 12,
    },
    selectionToolbar: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 6,
    },
    actionButton: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        minHeight: 30,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 8,
        borderWidth: 1,
    },
    actionText: {
        ...Typography.default('regular'),
        fontSize: 12.5,
        lineHeight: 16,
    },
    filteredEmptyWrap: {
        paddingHorizontal: 16,
        paddingTop: 20,
    },
    filteredEmptyCard: {
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
        paddingHorizontal: 24,
        paddingVertical: 28,
        borderRadius: 14,
        borderWidth: 1,
    },
    filteredEmptyTitle: {
        ...Typography.default('semiBold'),
        fontSize: 14.5,
        lineHeight: 20,
        textAlign: 'center',
    },
    disabled: {
        opacity: 0.45,
    },
}));
