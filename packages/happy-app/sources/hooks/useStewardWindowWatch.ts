import * as React from 'react';
import type { StewardPeerSessionDigest, StewardPeerSessionStatus } from '@slopus/happy-wire';
import { readSessionSnooze, sessionWakeTime } from '@/sync/sessionSnooze';
import { storage } from '@/sync/storage';
import type { Session } from '@/sync/storageTypes';
import { isSessionArchived } from '@/utils/sessionLifecycle';
import { getSessionName, resolveSessionState } from '@/utils/sessionUtils';

const EMPTY_SESSIONS: Record<string, Session> = {};
const EMPTY_UNREAD: ReadonlySet<string> = new Set<string>();

export const URGENT_WATCH_DELAY_MS = 30_000;
export const COMPLETED_WATCH_DELAY_MS = 120_000;
export const MAX_WATCH_AGE_MS = 24 * 60 * 60_000;
const MAX_ACK_KEYS = 200;

export type StewardWindowWatchReason = 'permission' | 'decision_gate' | 'completed_unread' | 'failed';

export interface StewardWindowWatchItem {
    sessionId: string;
    eventKey: string;
    title: string;
    reason: StewardWindowWatchReason;
    urgent: boolean;
    sinceMs: number;
    ageMinutes: number;
    sameProject: boolean;
}

export interface StewardWindowWatchEvaluation {
    ready: StewardWindowWatchItem[];
    nextWakeAtMs: number | null;
}

function normalizePath(path?: string | null): string {
    return (path ?? '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
}

/**
 * Extract ONLY a safe directory basename from a project path for L2 cross-window
 * LLM metadata. Never reads message-derived fallback titles or transcripts.
 */
function extractSafeProjectName(path?: string | null): string | undefined {
    const normalized = normalizePath(path);
    if (!normalized) return undefined;
    const segments = normalized.split('/').filter(Boolean);
    const leaf = segments[segments.length - 1]?.replace(/[\x00-\x1f\s]+/g, ' ').trim();
    if (!leaf) return undefined;
    return leaf.length <= 40 ? leaf : `${leaf.slice(0, 39)}…`;
}

function isSameProject(session: Session, normalizedCurrentPath: string): boolean {
    if (!normalizedCurrentPath) return false;
    const p = normalizePath(session.metadata?.path);
    return Boolean(p && (p === normalizedCurrentPath || p.startsWith(`${normalizedCurrentPath}/`) || normalizedCurrentPath.startsWith(`${p}/`)));
}

function isEligiblePeerSession(session: Session, excludeIds: ReadonlySet<string>): boolean {
    if (excludeIds.has(session.id)) return false;
    if (isSessionArchived(session) || Boolean(session.metadata?.conversationDeletePlan)) return false;
    if (session.metadata?.delegatedTask) return false;
    return true;
}

/**
 * Local UI display title only (shown exclusively in the user's own local L1 capsule,
 * matching the session sidebar — NEVER sent to another window's LLM judge).
 */
function formatLocalWatchTitle(session: Session, maxLen = 48): string {
    const raw = (session.metadata?.summary?.text || session.metadata?.name || getSessionName(session)).replace(/\s+/g, ' ').trim();
    if (raw.length <= maxLen) return raw || session.id.slice(0, 8);
    return `${raw.slice(0, maxLen - 1)}…`;
}

interface WatchEventCandidate {
    reason: StewardWindowWatchReason;
    urgent: boolean;
    priority: number;
    eventKey: string;
    sinceMs: number;
}

function resolveNonPermissionState(session: Session) {
    if (!session.agentState?.requests) return resolveSessionState(session);
    return resolveSessionState({
        ...session,
        agentState: { ...session.agentState, requests: undefined },
    });
}

function collectSessionWatchCandidates(
    session: Session,
    isUnread: boolean,
    nowMs: number,
): { candidates: WatchEventCandidate[]; snoozeWakeAtMs: number | null } {
    const snooze = readSessionSnooze(session.metadata);
    const wakeAt = snooze ? sessionWakeTime(snooze, session) : null;
    const isActivelySnoozed = Boolean(snooze && (wakeAt === null || wakeAt > nowMs));
    let snoozeWakeAtMs: number | null = null;
    const noteSnoozeWake = () => {
        if (isActivelySnoozed && wakeAt !== null && (snoozeWakeAtMs === null || wakeAt < snoozeWakeAtMs)) {
            snoozeWakeAtMs = wakeAt;
        }
    };

    const candidates: WatchEventCandidate[] = [];

    // 1. Evaluate each pending permission request independently so acking one never masks another.
    const requests = session.agentState?.requests;
    if (requests && typeof requests === 'object') {
        for (const [reqId, req] of Object.entries(requests)) {
            if (isActivelySnoozed && snooze?.questions?.includes(reqId)) {
                noteSnoozeWake();
                continue;
            }
            const sinceMs = typeof req?.createdAt === 'number' && Number.isFinite(req.createdAt) && req.createdAt > 0
                ? req.createdAt
                : (session.updatedAt || session.activeAt);
            candidates.push({
                reason: 'permission',
                urgent: true,
                priority: 0,
                eventKey: `${session.id}:permission:${reqId.slice(0, 64)}`,
                sinceMs,
            });
        }
    }

    // 2. Evaluate each awaiting delegation Decision Gate independently using gateId & task.updatedAt.
    const govTasks = session.metadata?.delegationGovernanceV1?.tasks;
    if (Array.isArray(govTasks)) {
        for (const task of govTasks) {
            if (!task.awaitingDecision) continue;
            const gateToken = (task.gateId || `${task.taskId}:v${task.version}`).slice(0, 80);
            const sinceMs = typeof task.updatedAt === 'number' && Number.isFinite(task.updatedAt) && task.updatedAt > 0
                ? task.updatedAt
                : (session.updatedAt || session.activeAt);
            candidates.push({
                reason: 'decision_gate',
                urgent: true,
                priority: 1,
                eventKey: `${session.id}:decision_gate:${gateToken}`,
                sinceMs,
            });
        }
    }

    // 3. Evaluate terminal failed / completed unread strictly via resolveSessionState
    // so cancelled, queued, running, waiting_review, waiting_delegation, and idle sessions
    // are never misreported as completed.
    const nonPerm = resolveNonPermissionState(session);
    const turn = session.agentState?.turnStatus;
    if (nonPerm.state === 'failed' && isUnread) {
        const sinceMs = turn?.updatedAt || session.updatedAt || session.activeAt;
        if (!isActivelySnoozed || (snooze && sinceMs > snooze.at)) {
            const token = turn?.turnId || String(sinceMs);
            candidates.push({
                reason: 'failed',
                urgent: false,
                priority: 2,
                eventKey: `${session.id}:failed:${token}`,
                sinceMs,
            });
        } else {
            noteSnoozeWake();
        }
    } else if (nonPerm.state === 'completed' && isUnread) {
        if (isActivelySnoozed) {
            noteSnoozeWake();
        } else {
            const sinceMs = turn?.updatedAt || session.lastMessageAt || session.updatedAt || session.activeAt;
            const token = turn?.turnId || String(sinceMs);
            candidates.push({
                reason: 'completed_unread',
                urgent: false,
                priority: 3,
                eventKey: `${session.id}:completed_unread:${token}`,
                sinceMs,
            });
        }
    }

    return { candidates, snoozeWakeAtMs };
}

/**
 * Pure event-driven evaluation of other sessions needing user attention.
 * Never reads message transcripts; returns ready alerts plus the single earliest
 * future due timestamp so callers can arm one setTimeout instead of polling.
 */
export function evaluateStewardWindowWatch(params: {
    sessions: Record<string, Session>;
    unreadSessionIds: ReadonlySet<string>;
    excludeSessionIds: ReadonlySet<string>;
    currentProjectPath?: string | null;
    acknowledgedEventKeys: ReadonlySet<string>;
    nowMs: number;
}): StewardWindowWatchEvaluation {
    const { sessions, unreadSessionIds, excludeSessionIds, acknowledgedEventKeys, nowMs } = params;
    const normalizedCurrent = normalizePath(params.currentProjectPath);
    const ready: StewardWindowWatchItem[] = [];
    let nextWakeAtMs: number | null = null;

    const noteNextWake = (dueAt: number) => {
        if (nextWakeAtMs === null || dueAt < nextWakeAtMs) {
            nextWakeAtMs = dueAt;
        }
    };

    for (const session of Object.values(sessions)) {
        if (!isEligiblePeerSession(session, excludeSessionIds)) continue;
        const isUnread = unreadSessionIds.has(session.id);
        const { candidates, snoozeWakeAtMs } = collectSessionWatchCandidates(session, isUnread, nowMs);
        if (snoozeWakeAtMs !== null) {
            noteNextWake(snoozeWakeAtMs);
        }

        let bestReady: { candidate: WatchEventCandidate; elapsedMs: number } | null = null;
        for (const candidate of candidates) {
            if (!Number.isFinite(candidate.sinceMs) || candidate.sinceMs <= 0) continue;
            if (acknowledgedEventKeys.has(candidate.eventKey)) continue;
            const elapsedMs = nowMs - candidate.sinceMs;
            if (elapsedMs > MAX_WATCH_AGE_MS) continue;

            const requiredDelayMs = candidate.urgent ? URGENT_WATCH_DELAY_MS : COMPLETED_WATCH_DELAY_MS;
            if (elapsedMs < requiredDelayMs) {
                noteNextWake(candidate.sinceMs + requiredDelayMs);
                continue;
            }
            if (
                !bestReady
                || candidate.priority < bestReady.candidate.priority
                || (candidate.priority === bestReady.candidate.priority && candidate.sinceMs > bestReady.candidate.sinceMs)
            ) {
                bestReady = { candidate, elapsedMs };
            }
        }

        if (bestReady) {
            ready.push({
                sessionId: session.id,
                eventKey: bestReady.candidate.eventKey,
                title: formatLocalWatchTitle(session),
                reason: bestReady.candidate.reason,
                urgent: bestReady.candidate.urgent,
                sinceMs: bestReady.candidate.sinceMs,
                ageMinutes: Math.max(0, Math.floor(bestReady.elapsedMs / 60_000)),
                sameProject: isSameProject(session, normalizedCurrent),
            });
        }
    }

    ready.sort((a, b) => {
        if (a.urgent !== b.urgent) return a.urgent ? -1 : 1;
        if (a.sameProject !== b.sameProject) return a.sameProject ? -1 : 1;
        return b.sinceMs - a.sinceMs;
    });

    return {
        ready: ready.slice(0, 5),
        nextWakeAtMs,
    };
}

/**
 * Layer-2 compact read-only peer metadata radar (<= 5 entries) passed into Steward judge requests.
 * Emits ONLY ephemeral opaque labels ("peer-1"...) and optional safe project basenames —
 * NEVER real session IDs, message-derived fallback titles, or chat transcripts.
 */
export function buildPeerSessionDigests(params: {
    sessions: Record<string, Session>;
    unreadSessionIds: ReadonlySet<string>;
    excludeSessionIds: ReadonlySet<string>;
    currentProjectPath?: string | null;
    nowMs?: number;
}): StewardPeerSessionDigest[] {
    const nowMs = params.nowMs ?? Date.now();
    const normalizedCurrent = normalizePath(params.currentProjectPath);
    const items: Array<{
        project?: string;
        sameProject: boolean;
        status: StewardPeerSessionStatus;
        ageMinutes: number;
        rank: number;
        recentAt: number;
    }> = [];

    for (const session of Object.values(params.sessions)) {
        if (!isEligiblePeerSession(session, params.excludeSessionIds)) continue;
        const snooze = readSessionSnooze(session.metadata);
        const wakeAt = snooze ? sessionWakeTime(snooze, session) : null;
        const isActivelySnoozed = Boolean(snooze && (wakeAt === null || wakeAt > nowMs));

        const resolved = resolveSessionState(session);
        const hasAwaitingGate = Boolean(session.metadata?.delegationGovernanceV1?.tasks?.some(t => t.awaitingDecision));
        const turn = session.agentState?.turnStatus;
        const isUnread = params.unreadSessionIds.has(session.id);
        const sameProject = isSameProject(session, normalizedCurrent);

        let status: StewardPeerSessionStatus = 'idle';
        let rank = 5;
        if (resolved.state === 'permission_required') {
            const hasUnSnoozedPerm = !isActivelySnoozed
                || Object.keys(session.agentState?.requests ?? {}).some(id => !snooze?.questions?.includes(id));
            if (hasUnSnoozedPerm) {
                status = 'awaiting_permission';
                rank = 0;
            } else if (!sameProject) {
                continue;
            }
        } else if (resolved.state === 'delegation_input' || hasAwaitingGate) {
            status = 'awaiting_gate';
            rank = 0;
        } else if (resolved.state === 'failed' && isUnread) {
            const failAt = turn?.updatedAt || session.updatedAt || session.activeAt;
            if (!isActivelySnoozed || (snooze && failAt > snooze.at)) {
                status = 'failed';
                rank = 1;
            } else if (!sameProject) {
                continue;
            }
        } else if (resolved.state === 'running' || resolved.state === 'waiting_review' || resolved.state === 'waiting_delegation') {
            status = 'running';
            rank = sameProject ? 1 : 3;
        } else if (resolved.state === 'completed' && isUnread && !isActivelySnoozed) {
            status = 'completed_unread';
            rank = 2;
        } else if (!sameProject) {
            continue;
        }

        const recentAt = (status === 'completed_unread' || status === 'failed')
            ? (turn?.updatedAt || session.lastMessageAt || session.updatedAt || 0)
            : Math.max(turn?.updatedAt ?? 0, session.lastMessageAt ?? 0, session.updatedAt ?? 0);
        if (!recentAt || nowMs - recentAt > MAX_WATCH_AGE_MS) continue;

        const project = extractSafeProjectName(session.metadata?.path);
        items.push({
            ...(project ? { project } : {}),
            sameProject,
            status,
            ageMinutes: Math.max(0, Math.min(10080, Math.floor((nowMs - recentAt) / 60_000))),
            rank,
            recentAt,
        });
    }

    items.sort((a, b) => {
        if (a.rank !== b.rank) return a.rank - b.rank;
        if (a.sameProject !== b.sameProject) return a.sameProject ? -1 : 1;
        return b.recentAt - a.recentAt;
    });

    return items.slice(0, 5).map(({ project, sameProject, status, ageMinutes }, index) => ({
        label: `peer-${index + 1}`,
        ...(project ? { project } : {}),
        sameProject,
        status,
        ageMinutes,
    }));
}

const acknowledgedKeys = new Set<string>();
const ackListeners = new Set<() => void>();
let ackVersion = 0;

function emitAckChange(): void {
    ackVersion += 1;
    ackListeners.forEach(listener => listener());
}

function addAcknowledgedKey(eventKey: string): boolean {
    if (acknowledgedKeys.has(eventKey)) return false;
    acknowledgedKeys.add(eventKey);
    while (acknowledgedKeys.size > MAX_ACK_KEYS) {
        const oldest = acknowledgedKeys.values().next().value;
        if (!oldest) break;
        acknowledgedKeys.delete(oldest);
    }
    return true;
}

function subscribeAck(listener: () => void): () => void {
    ackListeners.add(listener);
    return () => { ackListeners.delete(listener); };
}

export function resetStewardWindowWatchForTest(): void {
    acknowledgedKeys.clear();
    emitAckChange();
}

export function useStewardWindowWatch(params: {
    enabled: boolean;
    currentSessionId: string;
    conversationSessionIds?: readonly string[];
    currentProjectPath?: string | null;
}): {
    alerts: StewardWindowWatchItem[];
    acknowledge: (eventKey: string) => void;
    acknowledgeSession: (sessionId: string) => void;
} {
    const { enabled, currentSessionId, conversationSessionIds, currentProjectPath } = params;
    const [storeTick, setStoreTick] = React.useState(0);
    const ackTick = React.useSyncExternalStore(subscribeAck, () => ackVersion, () => 0);
    const [wakeTick, setWakeTick] = React.useState(0);
    const renderedStoreRef = React.useRef<{ sessions: unknown; unread: unknown }>({ sessions: null, unread: null });

    const excludeSessionIds = React.useMemo(() => {
        const set = new Set<string>([currentSessionId]);
        for (const id of conversationSessionIds ?? []) set.add(id);
        return set;
    }, [currentSessionId, conversationSessionIds]);

    const evaluation = React.useMemo(() => {
        if (!enabled) return { ready: [], nextWakeAtMs: null };
        void storeTick;
        void ackTick;
        void wakeTick;
        const state = storage.getState?.();
        const sessions = state?.sessions ?? EMPTY_SESSIONS;
        const unreadSessionIds = state?.unreadSessionIds ?? EMPTY_UNREAD;
        renderedStoreRef.current = { sessions, unread: unreadSessionIds };
        return evaluateStewardWindowWatch({
            sessions,
            unreadSessionIds,
            excludeSessionIds,
            currentProjectPath,
            acknowledgedEventKeys: acknowledgedKeys,
            nowMs: Date.now(),
        });
    }, [enabled, storeTick, excludeSessionIds, currentProjectPath, ackTick, wakeTick]);

    React.useEffect(() => {
        if (!enabled || typeof storage.subscribe !== 'function') return;
        const readSnapshot = () => {
            const st = storage.getState?.();
            return { sessions: st?.sessions ?? EMPTY_SESSIONS, unread: st?.unreadSessionIds ?? EMPTY_UNREAD };
        };
        // Close any render-to-subscribe mutation gap while remaining safe if a test mock
        // returns fresh object literals on every getState() call.
        const firstRead = storage.getState?.();
        const secondRead = storage.getState?.();
        const hasStableStore = firstRead !== undefined && firstRead === secondRead;
        let last = readSnapshot();
        if (
            hasStableStore
            && (last.sessions !== renderedStoreRef.current.sessions || last.unread !== renderedStoreRef.current.unread)
        ) {
            setStoreTick(v => v + 1);
        }
        return storage.subscribe(() => {
            const next = readSnapshot();
            if (next.sessions !== last.sessions || next.unread !== last.unread) {
                last = next;
                setStoreTick(v => v + 1);
            }
        });
    }, [enabled]);

    // Single event-driven wake timer for the earliest maturing alert (no interval polling).
    React.useEffect(() => {
        if (!enabled || evaluation.nextWakeAtMs === null) return;
        const delayMs = Math.max(50, evaluation.nextWakeAtMs - Date.now() + 50);
        const timer = setTimeout(() => setWakeTick(v => v + 1), delayMs);
        return () => clearTimeout(timer);
    }, [enabled, evaluation.nextWakeAtMs]);

    const acknowledge = React.useCallback((eventKey: string) => {
        if (addAcknowledgedKey(eventKey)) emitAckChange();
    }, []);

    const acknowledgeSession = React.useCallback((sessionId: string) => {
        let changed = false;
        for (const item of evaluation.ready) {
            if (item.sessionId === sessionId && addAcknowledgedKey(item.eventKey)) {
                changed = true;
            }
        }
        if (changed) emitAckChange();
    }, [evaluation.ready]);

    return {
        alerts: evaluation.ready,
        acknowledge,
        acknowledgeSession,
    };
}
