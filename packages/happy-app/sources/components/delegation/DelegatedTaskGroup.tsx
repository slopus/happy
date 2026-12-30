import * as React from 'react';
import { Pressable, Text, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { useShallow } from 'zustand/react/shallow';
import type { DelegatedTaskSummary, DelegationTaskGovernanceSummary, StewardBotMascot } from '@slopus/happy-wire';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';
import { storage, useSession } from '@/sync/storage';
import { useCachedStewardBots } from '../bots/stewardBotsListStore';
import { useDesktopReadingWidth } from '../DesktopReadingWidth';
import { subagentSplitKey, useSubagentInspector } from '../subagent/SubagentInspectorContext';
import { SubagentActivityGroup } from '../subagent/SubagentActivityGroup';
import { delegatedActivity } from './delegatedActivity';

const EMPTY_BOT_AVATARS: Record<string, StewardBotMascot> = {};

/** Task summaries are supplied by the owning transcript row, rather than a
 * session-wide footer. Keep the existing card and inspector interaction. */
export const DelegatedTaskGroup = React.memo(function DelegatedTaskGroup({ sessionId, tasks: anchoredTasks }: {
    sessionId: string;
    tasks?: DelegatedTaskSummary[];
}) {
    const session = useSession(sessionId);
    const inspector = useSubagentInspector();
    const readingWidth = useDesktopReadingWidth();
    const tasks = anchoredTasks ?? session?.metadata?.delegationV2?.tasks ?? session?.metadata?.delegatedTasks;
    const governanceByTaskId = React.useMemo(() => {
        const map = new Map<string, DelegationTaskGovernanceSummary>();
        for (const item of session?.metadata?.delegationGovernanceV1?.tasks ?? []) {
            if (item.parentSessionId === sessionId) map.set(item.taskId, item);
        }
        return map;
    }, [session?.metadata?.delegationGovernanceV1?.tasks, sessionId]);
    const ownTasks = React.useMemo(() => (tasks ?? []).filter(task => task.parentSessionId === sessionId), [tasks, sessionId]);
    const childBotAvatarsByTaskId = storage(useShallow(state => {
        if (!ownTasks.length) return EMPTY_BOT_AVATARS;
        let map: Record<string, StewardBotMascot> | null = null;
        for (const task of ownTasks) {
            const child = task.childSessionId ? state.sessions?.[task.childSessionId] : undefined;
            const stewardBot = child?.metadata?.stewardBot;
            if (stewardBot) {
                map ??= {};
                map[task.id] = stewardBot.mascot ?? stewardBot.avatar ?? 'steward';
            }
        }
        return map ?? EMPTY_BOT_AVATARS;
    }));
    const accountScope = storage(state => state.profile?.id ?? '');
    const needsBotCacheFallback = React.useMemo(
        () => ownTasks.some(task => Boolean(task.botId) && !childBotAvatarsByTaskId[task.id]),
        [ownTasks, childBotAvatarsByTaskId],
    );
    const cachedBots = useCachedStewardBots(accountScope, session?.metadata?.machineId, needsBotCacheFallback);
    const botAvatarsByTaskId = React.useMemo(() => {
        if (!needsBotCacheFallback || !cachedBots.length) return childBotAvatarsByTaskId;
        const merged: Record<string, StewardBotMascot> = { ...childBotAvatarsByTaskId };
        for (const task of ownTasks) {
            if (!task.botId || merged[task.id]) continue;
            const matchedBot = cachedBots.find(item => item.botId === task.botId);
            if (matchedBot) {
                merged[task.id] = matchedBot.mascot ?? matchedBot.avatar ?? 'steward';
            }
        }
        return merged;
    }, [cachedBots, childBotAvatarsByTaskId, needsBotCacheFallback, ownTasks]);
    const activities = React.useMemo(() => ownTasks
        .map((task, index) => delegatedActivity(task, index, governanceByTaskId.get(task.id), botAvatarsByTaskId[task.id])), [ownTasks, governanceByTaskId, botAvatarsByTaskId]);
    const activeGates = React.useMemo(() => ownTasks
        .map(task => ({ task, governance: governanceByTaskId.get(task.id) }))
        .filter((entry): entry is { task: DelegatedTaskSummary; governance: DelegationTaskGovernanceSummary } =>
            Boolean(entry.governance?.awaitingDecision)), [ownTasks, governanceByTaskId]);
    const openIds = React.useMemo(() => {
        if (!inspector?.openSplitKeys?.size) return undefined;
        const set = new Set<string>();
        for (const activity of activities) {
            if (inspector.openSplitKeys.has(subagentSplitKey('delegated-task', activity.id))) {
                set.add(activity.id);
            }
        }
        return set.size > 0 ? set : undefined;
    }, [activities, inspector?.openSplitKeys]);
    const focusedSplitId = React.useMemo(() => {
        if (!inspector?.focusedSplitKey) return null;
        const match = activities.find(activity => subagentSplitKey('delegated-task', activity.id) === inspector.focusedSplitKey);
        return match?.id ?? null;
    }, [activities, inspector?.focusedSplitKey]);
    const handleTileAll = React.useMemo(() => (
        inspector?.openAll
            ? () => inspector.openAll!(activities.map(activity => ({
                kind: 'delegated-task' as const,
                id: activity.id,
                parentSessionId: sessionId,
                title: activity.title,
                status: activity.status,
                provider: activity.provider,
            })))
            : undefined
    ), [activities, inspector, sessionId]);
    if (!activities.length || !inspector) return null;
    return <View style={{ width: '100%', maxWidth: readingWidth, alignSelf: 'center', paddingHorizontal: 16, marginVertical: 10 }} testID="delegated-task-group">
        <SubagentActivityGroup activities={activities}
            selectedId={inspector.selection?.kind === 'delegated-task' ? inspector.selection.id : null}
            openIds={openIds}
            focusedId={focusedSplitId}
            onTileAll={handleTileAll}
            onOpen={activity => inspector.open({ kind: 'delegated-task', id: activity.id, parentSessionId: sessionId,
                title: activity.title, status: activity.status, provider: activity.provider })} />
        {activeGates.map(({ task, governance }) => {
            const activity = activities.find(item => item.id === task.id);
            return (
                <View key={`gate-${task.id}`} style={styles.gateBanner} testID={`delegation-gate-banner-${task.id}`}>
                    <View style={styles.gateCopy}>
                        <Text style={styles.gateTitle} numberOfLines={1}>
                            {`${t('delegation.decisionGateTitle')} · v${governance.version}/${governance.maxVersions}`}
                        </Text>
                        {governance.gateHeadline ? (
                            <Text style={styles.gateHeadline} numberOfLines={2}>{governance.gateHeadline}</Text>
                        ) : null}
                    </View>
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('delegation.reviewAndDecide')}
                        testID={`delegation-gate-open-${task.id}`}
                        onPress={() => inspector.open({
                            kind: 'delegated-task',
                            id: task.id,
                            parentSessionId: sessionId,
                            title: task.title,
                            status: activity?.status ?? 'completed',
                        })}
                        style={({ pressed }) => [styles.gateButton, pressed && styles.gateButtonPressed]}
                    >
                        <Text style={styles.gateButtonText}>{t('delegation.reviewAndDecide')}</Text>
                    </Pressable>
                </View>
            );
        })}
    </View>;
});

const styles = StyleSheet.create(theme => ({
    gateBanner: {
        marginTop: 6,
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.colors.box?.warning?.border ?? theme.colors.divider,
        backgroundColor: theme.colors.box?.warning?.background ?? theme.colors.surfaceHigh,
        paddingHorizontal: 12,
        paddingVertical: 10,
    },
    gateCopy: { flex: 1, minWidth: 180, gap: 3 },
    gateTitle: {
        fontSize: 12,
        lineHeight: 17,
        color: theme.colors.box?.warning?.text ?? theme.colors.text,
        ...Typography.default('semiBold'),
    },
    gateHeadline: { fontSize: 12, lineHeight: 18, color: theme.colors.text, ...Typography.default() },
    gateButton: {
        minHeight: 32,
        borderRadius: 7,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surface,
        paddingHorizontal: 10,
        paddingVertical: 6,
        justifyContent: 'center',
    },
    gateButtonPressed: { backgroundColor: theme.colors.surfacePressed },
    gateButtonText: { fontSize: 12, lineHeight: 17, color: theme.colors.text, ...Typography.default('semiBold') },
}));
