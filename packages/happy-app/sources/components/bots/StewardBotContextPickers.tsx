import * as React from 'react';
import {
    ActivityIndicator,
    Modal,
    Pressable,
    ScrollView,
    TextInput,
    View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import {
    STEWARD_BOT_MAX_ATTACHED_SESSIONS,
    type GoalProject,
    type StewardBotAttachedSession,
    type StewardBotGoalProjectRef,
} from '@slopus/happy-wire';
import { Text } from '@/components/StyledText';
import { Typography } from '@/constants/Typography';
import { loadGoalProjects } from '@/sync/projectGoals';
import { storage } from '@/sync/storage';
import { t } from '@/text';
import { collectAttachableOrdinarySessions, pathBasename } from './stewardBotUtils';

export interface GoalProjectPickerModalProps {
    visible: boolean;
    machineId: string | null;
    currentProject: StewardBotGoalProjectRef | null;
    onSelect: (project: StewardBotGoalProjectRef | null) => void;
    onClose: () => void;
}

export const GoalProjectPickerModal = React.memo(function GoalProjectPickerModal({
    visible,
    machineId,
    currentProject,
    onSelect,
    onClose,
}: GoalProjectPickerModalProps) {
    const { theme } = useUnistyles();
    const styles = stylesheet;
    const [projects, setProjects] = React.useState<GoalProject[]>([]);
    const [loading, setLoading] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);
    const [query, setQuery] = React.useState('');

    React.useEffect(() => {
        if (!visible) return;
        setQuery('');
        if (!machineId) {
            setProjects([]);
            setError(null);
            return;
        }
        let cancelled = false;
        setLoading(true);
        setError(null);
        void loadGoalProjects(machineId)
            .then(rows => {
                if (!cancelled) setProjects(rows);
            })
            .catch(err => {
                if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load Goal First projects');
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [visible, machineId]);

    const filtered = React.useMemo(() => {
        const needle = query.trim().toLowerCase();
        if (!needle) return projects;
        return projects.filter(p =>
            p.title.toLowerCase().includes(needle)
            || p.projectPath.toLowerCase().includes(needle)
            || (p.engineeringPath ?? '').toLowerCase().includes(needle)
        );
    }, [projects, query]);

    if (!visible) return null;

    return (
        <Modal
            transparent
            animationType="fade"
            visible={visible}
            onRequestClose={onClose}
        >
            <View style={[styles.backdrop, { backgroundColor: theme.colors.modal.backdrop }]}>
                <Pressable style={styles.backdropDismiss} onPress={onClose} />
                <View
                    style={[
                        styles.sheet,
                        {
                            backgroundColor: theme.colors.surface,
                            borderColor: theme.colors.divider,
                        },
                    ]}
                    testID="steward-bot-project-picker-modal"
                >
                    <View style={[styles.header, { borderBottomColor: theme.colors.divider }]}>
                        <Text style={styles.title}>{t('stewardBot.pickerProjectTitle')}</Text>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('stewardBot.pickerCancel')}
                            onPress={onClose}
                            style={({ pressed }) => [styles.closeBtn, pressed && { backgroundColor: theme.colors.surfacePressed }]}
                        >
                            <Ionicons name="close" size={18} color={theme.colors.textSecondary} />
                        </Pressable>
                    </View>

                    <View style={styles.searchWrap}>
                        <Ionicons name="search-outline" size={15} color={theme.colors.textSecondary} />
                        <TextInput
                            value={query}
                            onChangeText={setQuery}
                            placeholder={t('stewardBot.pickerProjectSearchPlaceholder')}
                            placeholderTextColor={theme.colors.input.placeholder}
                            style={[styles.searchInput, { color: theme.colors.input.text }]}
                            testID="steward-bot-project-search"
                        />
                    </View>

                    <ScrollView style={styles.list} contentContainerStyle={styles.listContent} keyboardShouldPersistTaps="handled">
                        {currentProject ? (
                            <Pressable
                                accessibilityRole="button"
                                onPress={() => {
                                    onSelect(null);
                                    onClose();
                                }}
                                testID="steward-bot-project-option-none"
                                style={({ pressed }) => [
                                    styles.item,
                                    {
                                        backgroundColor: pressed ? theme.colors.surfacePressed : theme.colors.surfaceHigh,
                                        borderColor: theme.colors.divider,
                                    },
                                ]}
                            >
                                <Ionicons name="close-circle-outline" size={18} color={theme.colors.textSecondary} />
                                <View style={styles.itemMeta}>
                                    <Text style={styles.itemTitle}>{t('stewardBot.pickerProjectNone')}</Text>
                                </View>
                            </Pressable>
                        ) : null}

                        {loading ? (
                            <View style={styles.centerBox}>
                                <ActivityIndicator size="small" color={theme.colors.accent} />
                                <Text style={styles.hintText}>{t('stewardBot.pickerLoading')}</Text>
                            </View>
                        ) : error ? (
                            <View style={styles.centerBox}>
                                <Text style={styles.errorText}>{error}</Text>
                            </View>
                        ) : filtered.length === 0 ? (
                            <View style={styles.centerBox}>
                                <Text style={styles.hintText}>{t('stewardBot.pickerProjectEmpty')}</Text>
                            </View>
                        ) : (
                            filtered.map(project => {
                                const selected = currentProject?.projectPath === project.projectPath;
                                return (
                                    <Pressable
                                        key={project.projectPath}
                                        accessibilityRole="button"
                                        accessibilityState={{ selected }}
                                        onPress={() => {
                                            onSelect({
                                                projectPath: project.projectPath,
                                                title: project.title,
                                                ...(project.engineeringPath ? { engineeringPath: project.engineeringPath } : {}),
                                            });
                                            onClose();
                                        }}
                                        testID={`steward-bot-project-option-${pathBasename(project.projectPath)}`}
                                        style={({ pressed }) => [
                                            styles.item,
                                            {
                                                backgroundColor: selected
                                                    ? theme.colors.surfaceSelected
                                                    : pressed
                                                        ? theme.colors.surfacePressed
                                                        : theme.colors.surfaceHigh,
                                                borderColor: selected ? theme.colors.textLink : theme.colors.divider,
                                            },
                                        ]}
                                    >
                                        <Ionicons
                                            name={selected ? 'checkmark-circle' : 'folder-outline'}
                                            size={18}
                                            color={selected ? theme.colors.textLink : theme.colors.accent}
                                        />
                                        <View style={styles.itemMeta}>
                                            <View style={styles.itemTitleRow}>
                                                <Text numberOfLines={1} style={styles.itemTitle}>{project.title}</Text>
                                                {project.features.length > 0 ? (
                                                    <Text style={styles.countTag}>
                                                        {t('stewardBot.pickerProjectFeaturesCount', { count: project.features.length })}
                                                    </Text>
                                                ) : null}
                                            </View>
                                            {project.engineeringPath ? (
                                                <Text numberOfLines={1} style={styles.monoSub}>{project.engineeringPath}</Text>
                                            ) : (
                                                <Text numberOfLines={1} style={styles.monoSub}>{project.projectPath}</Text>
                                            )}
                                        </View>
                                    </Pressable>
                                );
                            })
                        )}
                    </ScrollView>
                </View>
            </View>
        </Modal>
    );
});

export interface AttachSessionsPickerModalProps {
    visible: boolean;
    currentSessionId: string;
    machineId: string | null;
    selectedSessions: readonly StewardBotAttachedSession[];
    onConfirm: (next: StewardBotAttachedSession[]) => void;
    onClose: () => void;
}

export const AttachSessionsPickerModal = React.memo(function AttachSessionsPickerModal({
    visible,
    currentSessionId,
    machineId,
    selectedSessions,
    onConfirm,
    onClose,
}: AttachSessionsPickerModalProps) {
    const { theme } = useUnistyles();
    const styles = stylesheet;
    const allSessions = storage(state => state.sessions);
    const [query, setQuery] = React.useState('');
    const [draftMap, setDraftMap] = React.useState<Map<string, StewardBotAttachedSession>>(new Map());

    React.useEffect(() => {
        if (!visible) return;
        setQuery('');
        const next = new Map<string, StewardBotAttachedSession>();
        for (const item of selectedSessions) {
            next.set(item.sessionId, item);
        }
        setDraftMap(next);
    }, [visible, selectedSessions]);

    const candidates = React.useMemo(
        () => collectAttachableOrdinarySessions(allSessions, currentSessionId, machineId),
        [allSessions, currentSessionId, machineId],
    );

    const filtered = React.useMemo(() => {
        const needle = query.trim().toLowerCase();
        if (!needle) return candidates;
        return candidates.filter(session => {
            const title = (session.metadata?.summary?.text || session.metadata?.name || session.id).toLowerCase();
            const path = (session.metadata?.path || '').toLowerCase();
            return title.includes(needle) || path.includes(needle);
        });
    }, [candidates, query]);

    const toggleSession = React.useCallback((sessionId: string, title: string) => {
        setDraftMap(prev => {
            const next = new Map(prev);
            if (next.has(sessionId)) {
                next.delete(sessionId);
            } else if (next.size < STEWARD_BOT_MAX_ATTACHED_SESSIONS) {
                next.set(sessionId, { sessionId, title });
            }
            return next;
        });
    }, []);

    if (!visible) return null;

    return (
        <Modal
            transparent
            animationType="fade"
            visible={visible}
            onRequestClose={onClose}
        >
            <View style={[styles.backdrop, { backgroundColor: theme.colors.modal.backdrop }]}>
                <Pressable style={styles.backdropDismiss} onPress={onClose} />
                <View
                    style={[
                        styles.sheet,
                        {
                            backgroundColor: theme.colors.surface,
                            borderColor: theme.colors.divider,
                        },
                    ]}
                    testID="steward-bot-sessions-picker-modal"
                >
                    <View style={[styles.header, { borderBottomColor: theme.colors.divider }]}>
                        <Text style={styles.title}>{t('stewardBot.pickerSessionsTitle')}</Text>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('stewardBot.pickerCancel')}
                            onPress={onClose}
                            style={({ pressed }) => [styles.closeBtn, pressed && { backgroundColor: theme.colors.surfacePressed }]}
                        >
                            <Ionicons name="close" size={18} color={theme.colors.textSecondary} />
                        </Pressable>
                    </View>

                    <View style={styles.searchWrap}>
                        <Ionicons name="search-outline" size={15} color={theme.colors.textSecondary} />
                        <TextInput
                            value={query}
                            onChangeText={setQuery}
                            placeholder={t('stewardBot.pickerSessionsSearchPlaceholder')}
                            placeholderTextColor={theme.colors.input.placeholder}
                            style={[styles.searchInput, { color: theme.colors.input.text }]}
                            testID="steward-bot-sessions-search"
                        />
                    </View>

                    <ScrollView style={styles.list} contentContainerStyle={styles.listContent} keyboardShouldPersistTaps="handled">
                        {filtered.length === 0 ? (
                            <View style={styles.centerBox}>
                                <Text style={styles.hintText}>{t('stewardBot.pickerSessionsEmpty')}</Text>
                            </View>
                        ) : (
                            filtered.map(session => {
                                const title = session.metadata?.summary?.text?.trim()
                                    || session.metadata?.name?.trim()
                                    || session.id.slice(0, 8);
                                const selected = draftMap.has(session.id);
                                return (
                                    <Pressable
                                        key={session.id}
                                        accessibilityRole="checkbox"
                                        accessibilityState={{ checked: selected }}
                                        onPress={() => toggleSession(session.id, title)}
                                        testID={`steward-bot-session-option-${session.id}`}
                                        style={({ pressed }) => [
                                            styles.item,
                                            {
                                                backgroundColor: selected
                                                    ? theme.colors.surfaceSelected
                                                    : pressed
                                                        ? theme.colors.surfacePressed
                                                        : theme.colors.surfaceHigh,
                                                borderColor: selected ? theme.colors.textLink : theme.colors.divider,
                                            },
                                        ]}
                                    >
                                        <Ionicons
                                            name={selected ? 'checkbox' : 'square-outline'}
                                            size={18}
                                            color={selected ? theme.colors.textLink : theme.colors.textSecondary}
                                        />
                                        <View style={styles.itemMeta}>
                                            <Text numberOfLines={1} style={styles.itemTitle}>{title}</Text>
                                            <Text numberOfLines={1} style={styles.monoSub}>
                                                {pathBasename(session.metadata?.path) || session.id.slice(0, 8)}
                                            </Text>
                                        </View>
                                    </Pressable>
                                );
                            })
                        )}
                    </ScrollView>

                    <View style={[styles.footer, { borderTopColor: theme.colors.divider }]}>
                        <Pressable
                            accessibilityRole="button"
                            onPress={onClose}
                            style={({ pressed }) => [
                                styles.footerBtn,
                                {
                                    backgroundColor: pressed ? theme.colors.surfacePressed : theme.colors.surfaceHigh,
                                    borderColor: theme.colors.divider,
                                },
                            ]}
                        >
                            <Text style={styles.footerSecondaryText}>{t('stewardBot.pickerCancel')}</Text>
                        </Pressable>
                        <Pressable
                            accessibilityRole="button"
                            onPress={() => {
                                onConfirm(Array.from(draftMap.values()));
                                onClose();
                            }}
                            testID="steward-bot-sessions-confirm"
                            style={({ pressed }) => [
                                styles.footerBtn,
                                {
                                    backgroundColor: theme.colors.button.primary.background,
                                    borderColor: theme.colors.button.primary.background,
                                    opacity: pressed ? 0.85 : 1,
                                },
                            ]}
                        >
                            <Text style={[styles.footerPrimaryText, { color: theme.colors.button.primary.tint }]}>
                                {t('stewardBot.pickerSessionsConfirm', { count: draftMap.size })}
                            </Text>
                        </Pressable>
                    </View>
                </View>
            </View>
        </Modal>
    );
});

const stylesheet = StyleSheet.create((theme) => ({
    backdrop: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
    },
    backdropDismiss: {
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
    },
    sheet: {
        width: '100%',
        maxWidth: 460,
        maxHeight: '80%',
        borderRadius: 14,
        borderWidth: StyleSheet.hairlineWidth,
        overflow: 'hidden',
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 14,
        paddingVertical: 11,
        borderBottomWidth: StyleSheet.hairlineWidth,
    },
    title: {
        fontSize: 15,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    closeBtn: {
        width: 28,
        height: 28,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
    searchWrap: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        marginHorizontal: 12,
        marginTop: 10,
        marginBottom: 6,
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: 9,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.input.background,
    },
    searchInput: {
        flex: 1,
        fontSize: 13,
        padding: 0,
        ...Typography.default(),
    },
    list: {
        maxHeight: 360,
    },
    listContent: {
        padding: 12,
        gap: 8,
    },
    item: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingHorizontal: 11,
        paddingVertical: 10,
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
    },
    itemMeta: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
    itemTitleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    itemTitle: {
        flex: 1,
        fontSize: 13.5,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    countTag: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    monoSub: {
        fontSize: 11.5,
        color: theme.colors.textSecondary,
        ...Typography.mono(),
    },
    centerBox: {
        paddingVertical: 26,
        alignItems: 'center',
        gap: 8,
    },
    hintText: {
        fontSize: 12.5,
        color: theme.colors.textSecondary,
        textAlign: 'center',
        ...Typography.default(),
    },
    errorText: {
        fontSize: 12.5,
        color: theme.colors.textDestructive,
        textAlign: 'center',
        ...Typography.default(),
    },
    footer: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-end',
        gap: 8,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderTopWidth: StyleSheet.hairlineWidth,
    },
    footerBtn: {
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: 9,
        borderWidth: StyleSheet.hairlineWidth,
    },
    footerSecondaryText: {
        fontSize: 13,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    footerPrimaryText: {
        fontSize: 13,
        ...Typography.default('semiBold'),
    },
}));
