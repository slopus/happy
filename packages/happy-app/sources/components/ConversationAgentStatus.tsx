import * as React from 'react';
import { Pressable, Text, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Typography } from '@/constants/Typography';
import { Modal } from '@/modal';
import { useSession } from '@/sync/storage';
import { recoverConversationSwitch } from '@/sync/conversationSwitch';
import { getConversationSwitchActivity, subscribeConversationSwitchActivity } from '@/sync/conversationSwitchActivity';
import { getConversationSubmissions, subscribeConversationSubmissions } from '@/sync/conversationSubmissionRuntime';
import { getPendingPortableFork, subscribePendingPortableForks } from '@/sync/portableForkRuntime';
import { t } from '@/text';
import { CodingAgentIcon } from './codingAgents/CodingAgentIcon';
import { useDesktopReadingWidth } from './DesktopReadingWidth';

const agentNames: Record<string, string> = {
    codex: 'Codex', claude: 'Claude Code', antigravity: 'Antigravity', gemini: 'Gemini', opencode: 'OpenCode', openclaw: 'OpenClaw',
};

/** Presentation only: the existing reservation and recovery API retain sending authority. */
export function ConversationAgentStatus({ sessionId }: { sessionId: string }) {
    const session = useSession(sessionId);
    const rootId = session?.metadata?.conversationRootSessionId ?? sessionId;
    const root = useSession(rootId);
    const pending = root?.metadata?.conversationSwitch;
    const sourceId = pending?.sourceSessionId ?? sessionId;
    const candidate = useSession(pending?.targetSessionId ?? '');
    const localActivity = React.useSyncExternalStore(subscribeConversationSwitchActivity,
        () => getConversationSwitchActivity(rootId, sourceId), () => null);
    const pendingPortableFork = React.useSyncExternalStore(subscribePendingPortableForks,
        () => getPendingPortableFork(sessionId), () => null);
    const jobs = React.useSyncExternalStore(subscribeConversationSubmissions, getConversationSubmissions, getConversationSubmissions);
    const job = jobs.find(job => !job.settled && job.rootId === rootId && job.sourceId === sourceId
        && (!pending || job.id === pending.id));
    // Another client can replace a request before an old local receipt settles.
    // Its presentation ownership must not name or lock that replacement request.
    const activity = localActivity && (!pending || (localActivity.requestId
        ? localActivity.requestId === pending.id
        : !jobs.some(other => !other.settled && other.rootId === rootId && other.sourceId === sourceId && other.id !== pending.id)))
        ? localActivity : null;
    const [recovering, setRecovering] = React.useState(false);
    const recoveringRef = React.useRef(false);
    const readingWidth = useDesktopReadingWidth();
    const unknown = job?.status === 'unknown';
    const hasConversationSwitch = Boolean((pending || activity) && (pending || !root?.metadata?.conversationActiveSessionId
        || root.metadata.conversationActiveSessionId === sessionId));
    const canRetry = hasConversationSwitch
        ? !!pending && (!activity || unknown)
        : pendingPortableFork?.status === 'failed';
    const retry = async () => {
        if (recoveringRef.current || !canRetry) return;
        recoveringRef.current = true;
        setRecovering(true);
        try {
            if (hasConversationSwitch) await recoverConversationSwitch(rootId);
            else await pendingPortableFork?.retry();
        }
        catch (error) { Modal.alert(t('common.error'), error instanceof Error ? error.message : t('common.retry')); }
        finally { recoveringRef.current = false; setRecovering(false); }
    };
    if (!hasConversationSwitch && !pendingPortableFork) return null;

    const flavor = hasConversationSwitch
        ? (candidate?.metadata?.flavor ?? job?.args.agent ?? activity?.agent)
        : pendingPortableFork!.agent;
    const agent = flavor === 'gpt' || flavor === 'openai' ? 'codex' : flavor;
    const agentName = agent ? agentNames[agent] ?? 'Agent' : 'Agent';
    // Missing local ownership after a reload does not prove the other client's
    // daemon work failed. Only an observed failed receipt says recovery is needed.
    const label = hasConversationSwitch
        ? t(job?.status === 'failed' && !recovering ? 'session.agentStartNeedsRecovery'
            : unknown || recovering || !activity ? 'session.agentStartConfirming' : 'session.agentStarting', { agent: agentName })
        : t(pendingPortableFork!.status === 'failed' && !recovering
            ? 'session.agentStartNeedsRecovery' : 'session.agentStarting', { agent: agentName });
    const busy = hasConversationSwitch ? (!!activity || recovering) : (pendingPortableFork!.status === 'preparing' || recovering);
    return <View testID="conversation-agent-starting-status" accessibilityLiveRegion="polite"
        style={[styles.container, { maxWidth: readingWidth }]}>
        <View style={styles.row}>
            {agent && agentNames[agent] ? <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <CodingAgentIcon agent={agent} size={20} />
            </View> : null}
            <Text style={styles.label} accessibilityState={{ busy }}>{label}</Text>
            {canRetry && <Pressable accessibilityRole="button" accessibilityLabel={t('common.retry')}
                accessibilityState={{ disabled: recovering, busy: recovering }} disabled={recovering} onPress={retry}
                style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [styles.retry,
                    (pressed || hovered) && styles.retryPressed]}>
                <Text style={styles.retryLabel}>{t('common.retry')}</Text>
            </Pressable>}
        </View>
    </View>;
}

const styles = StyleSheet.create(theme => ({
    container: { width: '100%', alignSelf: 'center', paddingHorizontal: 20, paddingVertical: 14 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 28 },
    label: { ...Typography.default(), color: theme.colors.textSecondary, fontSize: 14, lineHeight: 22, flex: 1, minWidth: 0 },
    retry: { paddingHorizontal: 10, minHeight: 44, justifyContent: 'center', borderRadius: 8, backgroundColor: theme.colors.surface },
    retryPressed: { backgroundColor: theme.colors.surfacePressed },
    retryLabel: { ...Typography.default(), color: theme.colors.textLink, fontSize: 13 },
}));
