import { Platform } from 'react-native';
import type { StewardAdviseRequest } from '@slopus/happy-wire';
import { accountStorageId, assertAccountRuntime, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { MMKV } from '@/persistence/deviceStorage';
import { getCurrentLanguage } from '@/text';
import { isArchivedLifecycleState } from '@/utils/sessionLifecycle';
import { adviseSteward, cancelStewardAdvise, fetchStewardState, isMachineStewardSupported } from './apiSteward';
import { applyStewardRecordUpdate, applyStewardSnapshot, getStewardMachineCache } from './stewardStore';
import { isConversationSessionCurrent } from './conversationSession';
import { storage } from './storage';
import { messageStagingQueue } from './messageStagingQueueRuntime';
import { sync } from './sync';
import { backgroundSummary } from './stewardBackground';
import type { ConversationStewardSummary } from './stewardTurn';
import { buildPeerSessionDigests } from '@/hooks/useStewardWindowWatch';

type Input = Pick<StewardAdviseRequest, 'availableAgents' | 'preferredModels' | 'currentAgent'
    | 'canOpenSideChat' | 'projectPath' | 'contextUsagePercent' | 'hasDraft' | 'peerSessions'>;
type Turn = { turnId?: string; updatedAt: number; status: string };
type Pending = { runningId?: string; previousTail: string | null; previousCompletion?: number };
const markers = new MMKV({ id: accountStorageId('steward-pending') });
const watchLifetime = 24 * 60 * 60 * 1000;

type Watch = {
    pending?: Pending;
    recover?: boolean;
    request?: { id: string; tail: string; controller: AbortController };
    stop?: () => void;
};

// A watch belongs to an execution, not to any particular navigation instance.
// Only retain identifiers and bounded request settings, never a composer, transcript or draft.
const watches = new Map<string, Watch>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());
export function subscribeStewardChecks(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

export function stewardExecution(machineId: string, sessionId: string) {
    const account = getRuntimeAccountSelection();
    const key = JSON.stringify([account?.key, account?.generation, machineId, sessionId]);
    const current = () => {
        try { assertAccountRuntime(); } catch { return false; }
        const active = getRuntimeAccountSelection();
        return account?.key === active?.key && account?.generation === active?.generation;
    };
    // Only a positively observed running turn survives a reload. No replay
    // from a cached transcript, draft or a previous account generation.
    const markerKey = encodeURIComponent(key);
    function remember(pending: Pending) {
        if (!pending.runningId) return;
        const value = JSON.stringify({ ...pending, expires: Date.now() + watchLifetime });
        try { markers.set(markerKey, value); } catch { /* memory-only recovery */ }
    }
    function restore(): Pending | undefined {
        try {
            const raw = markers.getString(markerKey);
            if (!raw) return;
            const saved = JSON.parse(raw);
            if (typeof saved?.runningId === 'string' && saved.runningId && saved.expires > Date.now()
                && (saved.previousTail === null || typeof saved.previousTail === 'string')) {
                return { runningId: saved.runningId, previousTail: saved.previousTail };
            }
            markers.delete(markerKey);
        } catch { /* malformed or unavailable local state is not an invitation to replay */ }
    }
    function ensure() {
        let watch = watches.get(key);
        if (!watch) {
            watch = {};
            watches.set(key, watch);
        }
        return watch;
    }
    function clear() {
        const watch = watches.get(key);
        if (!watch) return;
        if (current()) {
            try {
                if (markers.contains(markerKey)) markers.delete(markerKey);
            } catch { /* daemon also deduplicates terminal judgments */ }
        }
        watches.delete(key);
        watch.stop?.();
        if (watch.request) {
            watch.request.controller.abort();
            if (current()) void cancelStewardAdvise(machineId, { requestId: watch.request.id }).catch(() => undefined);
            emit();
        }
    }
    function arm(turn: Turn | null | undefined, tail: string | null) {
        if (!machineId || !current()) return;
        const runningId = turn?.status === 'running' ? turn.turnId : undefined;
        const existing = watches.get(key);
        if (existing?.pending && !existing.request && existing.pending.runningId === runningId) return;
        clear();
        const pending = { runningId, previousTail: tail,
            previousCompletion: turn?.status === 'completed' ? turn.updatedAt : undefined };
        ensure().pending = pending;
        remember(pending);
    }
    function defer() {
        const watch = watches.get(key);
        if (watch?.pending) watch.recover = true;
    }
    function missed(turn: Turn | null | undefined, summary: ConversationStewardSummary) {
        const watch = watches.get(key);
        const pending = watch?.recover ? watch.pending : undefined;
        if (!pending || !summary.latestStableTurnId || !current()) return false;
        if (turn && (turn.status !== 'completed' || turn.updatedAt === pending.previousCompletion)) return false;
        const owner = summary.latestAssistantStreamTurnId;
        if (owner && turn?.turnId && owner !== turn.turnId) return false;
        if (pending.runningId && pending.runningId !== turn?.turnId && !owner) return false;
        return pending.previousTail !== summary.latestStableTurnId
            || !!(owner && owner === turn?.turnId && owner === pending.runningId);
    }
    function submit(input: Input, summary: ConversationStewardSummary) {
        if (!current() || !summary.latestStableTurnId || !summary.recentMessages.length) return;
        const turnId = summary.latestStableTurnId.slice(0, 160);
        if (watches.get(key)?.request?.tail === turnId) return;
        const cache = getStewardMachineCache(machineId);
        if (cache?.snapshot.config.enabled === false || cache?.sessionMutedById[sessionId]
            || cache?.sessionLogsById[sessionId]?.some(l => l.turnId === turnId && l.outcome !== 'cancelled')) {
            clear();
            return;
        }
        if (watches.get(key)?.request) clear();
        const watch = ensure();
        const requestId = 'stw-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
        watch.recover = false;
        const controller = new AbortController();
        watch.request = { id: requestId, tail: turnId, controller };
        emit();
        const { peerSessions, ...baseInput } = input;
        void adviseSteward(machineId, {
            ...baseInput,
            ...(cache?.snapshot.modelRouting ? { modelRouting: true as const } : {}),
            ...(cache?.snapshot.stewardV2 ? { stewardV2: true as const } : {}),
            ...(cache?.snapshot.stewardV2 && peerSessions?.length ? { peerSessions } : {}),
            signal: controller.signal, requestId, sessionId, turnId, language: getCurrentLanguage().slice(0, 32),
            turnCount: Math.min(10000, summary.turnCount),
            lastAssistantChars: Math.min(500000, summary.latestAssistantText.length),
            recentMessages: summary.recentMessages,
            ...(summary.latestOptions.length ? { options: summary.latestOptions } : {}),
            ...(summary.latestOptionGroups.length ? { optionGroups: summary.latestOptionGroups } : {}),
        }).then(result => {
            if (watches.get(key) !== watch || !current()) return;
            watch.pending = undefined;
            if (result.state) {
                applyStewardSnapshot(machineId, result.state, sessionId);
            } else if (result.record?.sessionId === sessionId) {
                const applied = applyStewardRecordUpdate(machineId, result.record, result.stats, undefined, result.revision);
                // Another execution may have advanced the machine revision while
                // this was in flight. Reconcile without accepting the stale result.
                if (!applied && !getStewardMachineCache(machineId)?.sessionLogsById[sessionId]?.some(l => l.id === result.record?.id)) {
                    void fetchStewardState(machineId, sessionId).then(snapshot => {
                        if (current()) applyStewardSnapshot(machineId, snapshot, sessionId);
                    }).catch(() => undefined);
                }
            }
        }).catch(() => {
            // A later verified visit may recover a missed turn. No timed retries.
            watch.recover = true;
        }).finally(() => {
            if (watches.get(key) !== watch) return;
            watch.request = undefined;
            if (!watch.pending) clear();
            emit();
        });
    }
    function attach() {
        if (!current()) return;
        if (!watches.has(key)) {
            const pending = restore();
            if (pending) ensure().pending = pending;
        }
        const watch = watches.get(key);
        watch?.stop?.();
        defer();
        if (watch) watch.stop = undefined;
    }
    function detach(input: Input) {
        const watch = watches.get(key);
        if (!watch || watch.stop) return;
        defer();
        let reading = false;
        let lastRead = '';
        const hasQueuedInput = () => {
            const { messages, barriers } = messageStagingQueue.getSnapshot();
            return barriers[sessionId] || messages.some(message => message.sessionId === sessionId)
                || sync.hasPendingOutboxMessagesForSession(sessionId);
        };
        const observe = () => {
            const state = storage.getState();
            const session = state.sessions[sessionId];
            if (!current() || !session || session.metadata?.machineId !== machineId
                || isArchivedLifecycleState(session.metadata.lifecycleState)) return clear();
            const turn = session.agentState?.turnStatus;
            if (turn?.status === 'failed' || turn?.status === 'cancelled') return clear();
            if (state.socketStatus !== 'connected') {
                lastRead = '';
                return;
            }
            if (watch.request) {
                if (turn?.status === 'running' || session.hasPendingLocalMessages) clear();
                return;
            }
            if (turn?.status === 'running' && watch.pending) {
                if (watch.pending.runningId !== turn.turnId) {
                    watch.pending.runningId = turn.turnId;
                    remember(watch.pending);
                }
                return;
            }
            if (!watch.pending || reading || !turn?.turnId || turn.status !== 'completed'
                || turn.updatedAt === watch.pending.previousCompletion
                || !isMachineStewardSupported(machineId)
                || session.thinking || session.hasPendingLocalMessages || session.agentState?.queuedMessages
                || Object.keys(session.agentState?.requests ?? {}).length
                || hasQueuedInput()) return;
            const readKey = JSON.stringify([turn.turnId, turn.updatedAt, session.seq]);
            if (readKey === lastRead) return;
            if (!isConversationSessionCurrent(state.sessions, sessionId)) return clear();
            lastRead = readKey;
            reading = true;
            const id = turn.turnId;
            const owner = watch.stop;
            void sync.readStewardTail(sessionId).then(rows => {
                const live = storage.getState().sessions[sessionId];
                if (watches.get(key) !== watch || watch.stop !== owner || watch.request || !current()
                    || storage.getState().socketStatus !== 'connected' || !isMachineStewardSupported(machineId)
                    || !live || live.agentState?.turnStatus?.status !== 'completed'
                    || live.agentState.turnStatus.turnId !== id || live.thinking || live.hasPendingLocalMessages
                    || live.agentState.queuedMessages || Object.keys(live.agentState.requests ?? {}).length
                    || live.metadata?.machineId !== machineId || !isConversationSessionCurrent(storage.getState().sessions, sessionId)
                    || hasQueuedInput() || (rows.at(-1)?.seq ?? -1) < live.seq) return;
                const summary = backgroundSummary(rows, id, Platform.OS === 'web' || !!sync.getLocalHistoryScope());
                if (summary) {
                    const liveState = storage.getState();
                    const freshPeers = buildPeerSessionDigests({
                        sessions: liveState.sessions ?? {},
                        machines: liveState.machines ?? {},
                        unreadSessionIds: liveState.unreadSessionIds ?? new Set<string>(),
                        excludeSessionIds: new Set([sessionId]),
                        currentProjectPath: live.metadata?.path ?? input.projectPath,
                    });
                    submit({
                        ...input,
                        hasDraft: input.hasDraft || !!live.draft?.trim(),
                        peerSessions: freshPeers.length ? freshPeers : undefined,
                    }, summary);
                }
            }).catch(() => undefined).finally(() => {
                reading = false;
                // Handle a terminal row that arrived during the single detached read.
                if (owner && watch.stop === owner && watches.get(key) === watch && storage.getState().sessions[sessionId]?.seq !== session.seq) observe();
            });
        };
        const unsubscribe = storage.subscribe((state, previous) => {
            if (previous.sessions[sessionId] === state.sessions[sessionId] && previous.socketStatus === state.socketStatus
                && previous.machines[machineId] === state.machines[machineId]) return;
            observe();
        });
        const unsubscribeStaging = messageStagingQueue.subscribe(observe);
        const expiry = setTimeout(clear, watchLifetime);
        watch.stop = () => { unsubscribe(); unsubscribeStaging(); clearTimeout(expiry); };
        observe();
    }
    return { arm, clear, attach, detach, defer, missed, submit, checking: () => !!watches.get(key)?.request };
}
