import { createHash } from 'node:crypto';
import { batchSummaryFromSessionId, batchSummaryRequestId, taskDoneMailId } from '@/delegation/taskDoneMail';
import { deliverGuardedMail } from './guardedDelivery';
import {
    BotMilestoneMetaSchema,
    SESSION_MAIL_MAX_AUTO_HOPS,
    SessionMailActivityRequestSchema,
    SessionMailKeepOpenRequestSchema,
    SessionMailListRequestSchema,
    SessionMailMetaSchema,
    SessionMailReportDoneRequestSchema,
    SessionMailReportMilestoneRequestSchema,
    SessionMailSendRequestSchema,
    type BotMilestoneMeta,
    type DelegatedTask,
    type DelegatedTaskStatus,
    type LinkedSessionEntry,
    type LinkedSessionRelation,
    type LinkedSessionStatus,
    type ListLinkedSessionsResponse,
    type SessionMailActivityRequest,
    type SessionMailKeepOpenRequest,
    type SessionMailKeepOpenResponse,
    type SessionMailKind,
    type SessionMailListRequest,
    type SessionMailMeta,
    type SessionMailReportDoneRequest,
    type SessionMailReportMilestoneRequest,
    type SessionMailSendRequest,
    type SessionMailSendResponse,
} from '@slopus/happy-wire';
import type { AgentState, Metadata } from '@/api/types';
import { encodeBase64, encrypt } from '@/api/encryption';
import type { TrackedSession } from '@/daemon/types';
import {
    createSessionMailboxStore,
    doneMailKey,
    sessionMailInputHash,
    type StoredMailboxState,
    type StoredSessionLink,
    type StoredSessionMailRecord,
} from './store';
import { createIdleSleepManager, type IdleSleepManager } from './idleSleep';
import { logger } from '@/ui/logger';

export const AUTO_FALLBACK_TEXT_LIMIT = 16_000;

export interface SessionMailboxSessionInfo {
    sessionId: string;
    title?: string;
    agent?: string;
    parentSessionId?: string;
    taskId?: string;
    application?: boolean;
    sandbox?: boolean;
    status: LinkedSessionStatus;
    deliverable: boolean;
}

export interface SessionMailboxDependencies {
    inspectSession(sessionId: string): Promise<SessionMailboxSessionInfo | null>;
    deliverMessage(input: {
        toSessionId: string;
        localId: string;
        text: string;
        displayText: string;
        sessionMail: SessionMailMeta;
    }): Promise<void>;
    deliverMilestoneMessage?(input: {
        toSessionId: string;
        localId: string;
        text: string;
        milestone: BotMilestoneMeta;
    }): Promise<void>;
    resolveChildTask?(childSessionId: string): {
        taskId: string;
        version: number;
        parentSessionId: string;
        title?: string;
        agent?: string;
    } | undefined;
    listDelegationLinks?(): Array<{
        childSessionId: string;
        parentSessionId: string;
        taskId: string;
        title?: string;
        agent?: string;
    }>;
    resolveBlindBatchMembership?(sessionId: string): {
        batchId: string;
        slotId?: string;
        role: 'reviewer' | 'judge';
        parentSessionId: string;
    } | undefined;
}

export interface RegisterSessionLinkInput {
    childSessionId: string;
    parentSessionId: string;
    source: 'delegation' | 'independent';
    taskId?: string;
    title?: string;
    agent?: string;
}

export interface TaskSettledMailInput {
    task: DelegatedTask;
    version: number;
    status: DelegatedTaskStatus;
    childSessionId?: string;
    resultText?: string;
    truncated?: boolean;
    error?: string;
}

function escapeXmlAttr(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/[\r\n]+/g, ' ');
}

function sanitizeEnvelopeText(value: string): string {
    return value.replace(/<(\/?\s*paws-session-mail\b)/gi, '&lt;$1');
}

function deterministicMailId(fromSessionId: string, requestId: string): string {
    return `mail_${createHash('sha256').update(JSON.stringify([fromSessionId, requestId])).digest('hex').slice(0, 24)}`;
}

export function formatSessionMailDisplayText(mail: SessionMailMeta, body: string): string {
    const senderLabel = [mail.fromAgent, mail.fromTitle].filter(Boolean).join(' · ') || mail.fromSessionId;
    return `[来自 ${senderLabel}] ${mail.subject}\n\n${body}`;
}

export function formatBotMilestoneFallbackText(milestone: BotMilestoneMeta): string {
    const prefix = milestone.status === 'done' ? '✓' : milestone.status === 'blocked' ? '!' : '·';
    const base = `**${prefix} ${milestone.stage}** — ${milestone.summary}`;
    return milestone.details ? `${base}\n\n${milestone.details}` : base;
}

export function formatSessionMailEnvelope(mail: SessionMailMeta, body: string): string {
    const attrs: string[] = [
        `mailId="${escapeXmlAttr(mail.mailId)}"`,
        `kind="${escapeXmlAttr(mail.kind)}"`,
        `fromSessionId="${escapeXmlAttr(mail.fromSessionId)}"`,
    ];
    if (mail.fromTitle) attrs.push(`fromTitle="${escapeXmlAttr(mail.fromTitle)}"`);
    if (mail.fromAgent) attrs.push(`fromAgent="${escapeXmlAttr(mail.fromAgent)}"`);
    if (mail.taskId) attrs.push(`taskId="${escapeXmlAttr(mail.taskId)}"`);
    if (mail.replyToMailId) attrs.push(`replyToMailId="${escapeXmlAttr(mail.replyToMailId)}"`);
    if (mail.autoFallback) attrs.push('autoFallback="true"');
    attrs.push(`hopCount="${mail.hopCount}"`);

    return [
        `<paws-session-mail ${attrs.join(' ')}>`,
        `Subject: ${sanitizeEnvelopeText(mail.subject)}`,
        '',
        sanitizeEnvelopeText(body),
        '</paws-session-mail>',
        '',
        `[System note: This is an automated inter-session message from a linked Paws session, NOT a direct message from the human user. If kind is "task_done" or "reply", summarize or act on it for the human user directly — do NOT send a courtesy reply back to the sender unless you have concrete follow-up work. If kind is "message" or "question" and a response is needed, use send_session_message with kind="reply" and replyToMailId="${mail.mailId}".]`,
    ].join('\n');
}

function clampSubject(value: string): string {
    const trimmed = value.replace(/[\r\n]+/g, ' ').trim();
    return (trimmed || 'Session update').slice(0, 200);
}

function formatAutoFallbackBody(input: TaskSettledMailInput): string {
    const notice = `\n\n[结果已截断，请调用 read_delegated_task(taskId="${input.task.id}") 查看完整结果。]`;
    const rawText = input.resultText?.trim() ?? '';
    if (rawText) {
        if (rawText.length > AUTO_FALLBACK_TEXT_LIMIT || input.truncated) {
            const maxBodyChars = Math.max(0, AUTO_FALLBACK_TEXT_LIMIT - notice.length);
            return rawText.slice(0, maxBodyChars) + notice;
        }
        return rawText;
    }
    if (input.error?.trim()) {
        return `任务未返回文本结果。状态：${input.status}。错误：${input.error.trim()}`.slice(0, AUTO_FALLBACK_TEXT_LIMIT);
    }
    return `任务已结束（状态：${input.status}），未附带文本摘要。可调用 read_delegated_task(taskId="${input.task.id}") 查看详情。`;
}

function formatAutoFallbackSubject(task: DelegatedTask, status: DelegatedTaskStatus): string {
    const prefix = status === 'completed'
        ? '任务已完成：'
        : status === 'failed'
            ? '任务执行失败：'
            : '任务已中断：';
    return clampSubject(`${prefix}${task.title}`);
}

export function createSessionMailboxService(options: {
    directory: string;
    deps: SessionMailboxDependencies;
    idleSleep?: IdleSleepManager;
    maxAutoHops?: number;
}) {
    const { deps } = options;
    const maxAutoHops = options.maxAutoHops ?? SESSION_MAIL_MAX_AUTO_HOPS;
    const store = createSessionMailboxStore(options.directory);
    let state: StoredMailboxState = store.load();
    const ownsIdleSleep = !options.idleSleep;
    const idleSleep = options.idleSleep ?? createIdleSleepManager({
        initialKeepOpen: state.keepOpenSessionIds,
    });
    for (const sessionId of state.keepOpenSessionIds) {
        idleSleep.setKeepOpen(sessionId, true);
    }

    const mailsById = new Map<string, StoredSessionMailRecord>();
    const mailsByRequestKey = new Map<string, StoredSessionMailRecord>();
    const linksByChild = new Map<string, StoredSessionLink>();
    const sessionHopContext = new Map<string, { hopCount: number; lastMailId?: string; updatedAt: number }>();
    const humanResetAt = new Map<string, number>();

    const rebuildIndexes = () => {
        mailsById.clear();
        mailsByRequestKey.clear();
        linksByChild.clear();
        humanResetAt.clear();
        sessionHopContext.clear();

        for (const [sessionId, timestamp] of Object.entries(state.humanResetAtBySession ?? {})) {
            humanResetAt.set(sessionId, timestamp);
        }
        for (const link of state.links) {
            linksByChild.set(link.childSessionId, link);
        }
        for (const record of state.mails) {
            mailsById.set(record.mailId, record);
            mailsByRequestKey.set(JSON.stringify([record.fromSessionId, record.requestId]), record);
            if (!record.delivered) continue;
            const resetAt = humanResetAt.get(record.toSessionId) ?? 0;
            if (record.createdAt > resetAt) {
                const previous = sessionHopContext.get(record.toSessionId);
                sessionHopContext.set(record.toSessionId, {
                    hopCount: Math.max(previous?.hopCount ?? 0, record.hopCount),
                    lastMailId: record.mailId,
                    updatedAt: Math.max(previous?.updatedAt ?? 0, record.createdAt),
                });
            }
        }
    };
    rebuildIndexes();

    let operations = Promise.resolve();
    let disposed = false;
    const serialize = <T>(run: () => T | Promise<T>): Promise<T> => {
        const result = operations.then(run, run);
        operations = result.then(() => {}, () => {});
        return result;
    };

    const buildCandidateState = (overrides?: Partial<StoredMailboxState>): StoredMailboxState => ({
        version: 1,
        mails: overrides?.mails ?? [...state.mails],
        doneMailByTaskVersion: overrides?.doneMailByTaskVersion ?? { ...state.doneMailByTaskVersion },
        links: overrides?.links ?? [...linksByChild.values()],
        keepOpenSessionIds: overrides?.keepOpenSessionIds ?? idleSleep.listKeepOpen(),
        humanResetAtBySession: overrides?.humanResetAtBySession ?? Object.fromEntries(humanResetAt.entries()),
    });

    /** Atomically persist before updating in-memory state so a failed disk save can never poison live indexes. */
    const commitState = (candidate: StoredMailboxState): void => {
        const saved = store.save(candidate);
        state = saved;
        rebuildIndexes();
    };

    const syncDelegationLinks = () => {
        const external = deps.listDelegationLinks?.() ?? [];
        for (const item of external) {
            if (!linksByChild.has(item.childSessionId)) {
                linksByChild.set(item.childSessionId, {
                    childSessionId: item.childSessionId,
                    parentSessionId: item.parentSessionId,
                    source: 'delegation',
                    taskId: item.taskId,
                    title: item.title,
                    agent: item.agent,
                    createdAt: Date.now(),
                });
            }
        }
    };

    const resolveParentOf = (sessionId: string, inspected?: SessionMailboxSessionInfo | null): string | undefined => {
        const link = linksByChild.get(sessionId);
        if (link) return link.parentSessionId;
        const childTask = deps.resolveChildTask?.(sessionId);
        if (childTask) return childTask.parentSessionId;
        // Only trust metadata parentSessionId when the session is a delegated child
        // (taskId present) so plain forked/continued standalone sessions do not gain implicit links.
        if (inspected?.taskId && inspected.parentSessionId) return inspected.parentSessionId;
        return undefined;
    };

    const relationBetween = (
        fromSessionId: string,
        toSessionId: string,
        fromInfo?: SessionMailboxSessionInfo | null,
        toInfo?: SessionMailboxSessionInfo | null,
    ): LinkedSessionRelation | null => {
        if (fromSessionId === toSessionId) return null;
        syncDelegationLinks();
        const fromParent = resolveParentOf(fromSessionId, fromInfo);
        const toParent = resolveParentOf(toSessionId, toInfo);
        if (toParent === fromSessionId) return 'child';
        if (fromParent === toSessionId) return 'parent';
        if (fromParent && toParent && fromParent === toParent) return 'sibling';
        return null;
    };

    const computeNextHop = (fromSessionId: string, replyToMailId?: string): number => {
        const currentHop = sessionHopContext.get(fromSessionId)?.hopCount ?? 0;
        const resetAt = humanResetAt.get(fromSessionId) ?? 0;
        let baseHop = currentHop;
        if (replyToMailId) {
            const repliedMail = mailsById.get(replyToMailId);
            if (repliedMail && repliedMail.toSessionId === fromSessionId && repliedMail.createdAt > resetAt) {
                baseHop = Math.max(baseHop, repliedMail.hopCount);
            }
        }
        return baseHop + 1;
    };

    const recordDeliveredMail = (record: StoredSessionMailRecord) => {
        const nextDone = { ...state.doneMailByTaskVersion };
        if (record.kind === 'task_done' && record.taskId && record.taskVersion) {
            nextDone[doneMailKey(record.taskId, record.taskVersion)] = record.mailId;
        }
        commitState(buildCandidateState({
            mails: [...state.mails, record],
            doneMailByTaskVersion: nextDone,
        }));
    };

    async function deliverMail(params: {
        requestId: string;
        inputHash: string;
        kind: SessionMailKind;
        fromSessionId: string;
        fromTitle?: string;
        fromAgent?: string;
        toSessionId: string;
        taskId?: string;
        taskVersion?: number;
        replyToMailId?: string;
        subject: string;
        body: string;
        autoFallback?: boolean;
        hopCount: number;
    }): Promise<SessionMailSendResponse> {
        // Explicit completion and automatic fallback must also deduplicate on the
        // relay if a response or the local receipt was lost. Keep ordinary request IDs separate.
        const mailId = params.kind === 'task_done' && params.taskId && params.taskVersion
            ? taskDoneMailId(params.taskId, params.taskVersion)
            : deterministicMailId(params.fromSessionId, params.requestId);
        const sessionMail = SessionMailMetaSchema.parse({
            mailId,
            kind: params.kind,
            fromSessionId: params.fromSessionId,
            ...(params.fromTitle ? { fromTitle: params.fromTitle.slice(0, 200) } : {}),
            ...(params.fromAgent ? { fromAgent: params.fromAgent.slice(0, 64) } : {}),
            toSessionId: params.toSessionId,
            ...(params.taskId ? { taskId: params.taskId } : {}),
            ...(params.replyToMailId ? { replyToMailId: params.replyToMailId } : {}),
            subject: clampSubject(params.subject),
            ...(params.autoFallback ? { autoFallback: true } : {}),
            hopCount: params.hopCount,
        });
        const displayText = formatSessionMailDisplayText(sessionMail, params.body);
        const text = formatSessionMailEnvelope(sessionMail, params.body);
        try {
            await deps.deliverMessage({
                toSessionId: params.toSessionId,
                localId: `session-mail:${mailId}`,
                text,
                displayText,
                sessionMail,
            });
        } catch (error) {
            logger.warn('[SESSION MAILBOX] Delivery failed', {
                mailId,
                fromSessionId: params.fromSessionId,
                toSessionId: params.toSessionId,
                error: error instanceof Error ? error.message : String(error),
            });
            return {
                success: false,
                delivered: false,
                toSessionId: params.toSessionId,
                reason: 'delivery_failed',
                error: (error instanceof Error ? error.message : 'Failed to deliver session mail').slice(0, 4_000),
            };
        }

        const createdAt = Math.max(Date.now(), (humanResetAt.get(params.toSessionId) ?? 0) + 1);
        try {
            recordDeliveredMail({
                mailId,
                requestId: params.requestId,
                inputHash: params.inputHash,
                kind: params.kind,
                fromSessionId: params.fromSessionId,
                fromTitle: sessionMail.fromTitle,
                fromAgent: sessionMail.fromAgent,
                toSessionId: params.toSessionId,
                taskId: params.taskId,
                taskVersion: params.taskVersion,
                replyToMailId: params.replyToMailId,
                subject: sessionMail.subject,
                autoFallback: params.autoFallback,
                hopCount: params.hopCount,
                delivered: true,
                createdAt,
            });
        } catch (error) {
            logger.warn('[SESSION MAILBOX] Failed to persist delivered mail record', {
                mailId,
                error: error instanceof Error ? error.message : String(error),
            });
        }
        idleSleep.touch(params.fromSessionId);
        idleSleep.touch(params.toSessionId);

        return {
            success: true,
            delivered: true,
            mailId,
            toSessionId: params.toSessionId,
            hopCount: params.hopCount,
        };
    }

    const STATUS_SORT_PRIORITY: Record<LinkedSessionStatus, number> = {
        active: 0,
        idle: 1,
        unknown: 2,
        archived: 3,
    };

    return {
        idleSleep,
        isLinkedChild(sessionId: string): boolean {
            syncDelegationLinks();
            return linksByChild.has(sessionId) || Boolean(deps.resolveChildTask?.(sessionId));
        },
        registerLink(input: RegisterSessionLinkInput): void {
            if (disposed) return;
            if (input.childSessionId === input.parentSessionId) return;
            const nextLinks = new Map(linksByChild);
            const existing = nextLinks.get(input.childSessionId);
            nextLinks.set(input.childSessionId, {
                childSessionId: input.childSessionId,
                parentSessionId: input.parentSessionId,
                source: input.source,
                taskId: input.taskId ?? existing?.taskId,
                title: input.title?.slice(0, 200) ?? existing?.title,
                agent: input.agent?.slice(0, 64) ?? existing?.agent,
                createdAt: existing?.createdAt ?? Date.now(),
            });
            commitState(buildCandidateState({ links: [...nextLinks.values()] }));
        },
        async listLinkedSessions(raw: SessionMailListRequest): Promise<ListLinkedSessionsResponse> {
            try {
                if (disposed) throw new Error('Session mailbox is stopping');
                const request = SessionMailListRequestSchema.parse(raw);
                syncDelegationLinks();
                const selfInfo = await deps.inspectSession(request.sessionId);
                if (selfInfo?.application || selfInfo?.sandbox) {
                    return {
                        success: false,
                        sessionId: request.sessionId,
                        error: 'Session mail is unavailable for application-bound or sandboxed sessions',
                    };
                }
                if (deps.resolveBlindBatchMembership?.(request.sessionId)) {
                    return {
                        success: true,
                        sessionId: request.sessionId,
                        sessions: [],
                    };
                }

                const related = new Map<string, { relation: LinkedSessionRelation; link?: StoredSessionLink }>();
                const selfParent = resolveParentOf(request.sessionId, selfInfo);
                if (selfParent) {
                    related.set(selfParent, { relation: 'parent' });
                }
                for (const link of linksByChild.values()) {
                    const peerBlind = deps.resolveBlindBatchMembership?.(link.childSessionId);
                    if (link.parentSessionId === request.sessionId && link.childSessionId !== request.sessionId) {
                        related.set(link.childSessionId, { relation: 'child', link });
                    } else if (selfParent && link.parentSessionId === selfParent && link.childSessionId !== request.sessionId && !peerBlind) {
                        related.set(link.childSessionId, { relation: 'sibling', link });
                    }
                }

                const entries: LinkedSessionEntry[] = [];
                for (const [peerId, { relation, link }] of related.entries()) {
                    const info = await deps.inspectSession(peerId);
                    if (info?.application || info?.sandbox) continue;
                    entries.push({
                        sessionId: peerId,
                        relation,
                        ...(info?.title ?? link?.title ? { title: (info?.title ?? link?.title)!.slice(0, 200) } : {}),
                        ...(info?.agent ?? link?.agent ? { agent: (info?.agent ?? link?.agent)!.slice(0, 64) } : {}),
                        ...(info?.taskId ?? link?.taskId ? { taskId: info?.taskId ?? link?.taskId } : {}),
                        status: info?.status ?? 'unknown',
                        keepOpen: idleSleep.isKeepOpen(peerId),
                    });
                }

                entries.sort((a, b) => STATUS_SORT_PRIORITY[a.status] - STATUS_SORT_PRIORITY[b.status]);

                return {
                    success: true,
                    sessionId: request.sessionId,
                    sessions: entries.slice(0, 200),
                };
            } catch (error) {
                return {
                    success: false,
                    error: (error instanceof Error ? error.message : 'Failed to list linked sessions').slice(0, 4_000),
                };
            }
        },
        async sendMessage(raw: SessionMailSendRequest): Promise<SessionMailSendResponse> {
            return serialize(async () => {
                try {
                    if (disposed) throw new Error('Session mailbox is stopping');
                    const request = SessionMailSendRequestSchema.parse(raw);
                    const kind = request.kind ?? 'message';
                    const inputHash = sessionMailInputHash({
                        op: 'send',
                        fromSessionId: request.fromSessionId,
                        toSessionId: request.toSessionId,
                        kind,
                        subject: request.subject,
                        body: request.body,
                        replyToMailId: request.replyToMailId,
                    });
                    const requestKey = JSON.stringify([request.fromSessionId, request.requestId]);
                    const existing = mailsByRequestKey.get(requestKey);
                    if (existing) {
                        if (existing.inputHash !== inputHash) {
                            return {
                                success: false,
                                delivered: false,
                                reason: 'invalid_request',
                                error: 'requestId was already used for a different session message',
                            };
                        }
                        return {
                            success: existing.delivered,
                            delivered: existing.delivered,
                            mailId: existing.mailId,
                            toSessionId: existing.toSessionId,
                            hopCount: existing.hopCount,
                            duplicate: true,
                            ...(existing.reason ? { reason: existing.reason } : {}),
                        };
                    }

                    if (request.fromSessionId === request.toSessionId) {
                        return {
                            success: false,
                            delivered: false,
                            reason: 'not_linked',
                            error: 'Cannot send session mail to the same session',
                        };
                    }

                    const [fromInfo, toInfo] = await Promise.all([
                        deps.inspectSession(request.fromSessionId),
                        deps.inspectSession(request.toSessionId),
                    ]);
                    if (!fromInfo || fromInfo.status === 'unknown' || fromInfo.application || fromInfo.sandbox || toInfo?.application || toInfo?.sandbox) {
                        return {
                            success: false,
                            delivered: false,
                            reason: 'not_linked',
                            error: 'Session mail is unavailable for unverified, application-bound, or sandboxed sessions',
                        };
                    }

                    if (deps.resolveBlindBatchMembership?.(request.fromSessionId) || deps.resolveBlindBatchMembership?.(request.toSessionId)) {
                        return {
                            success: false,
                            delivered: false,
                            reason: 'not_linked',
                            error: 'Direct session mail is disabled for blind review batch members',
                        };
                    }

                    const relation = relationBetween(request.fromSessionId, request.toSessionId, fromInfo, toInfo);
                    if (!relation) {
                        return {
                            success: false,
                            delivered: false,
                            reason: 'not_linked',
                            error: 'Target session is not linked to the sender session',
                        };
                    }

                    const nextHop = computeNextHop(request.fromSessionId, request.replyToMailId);
                    if (nextHop > maxAutoHops) {
                        return {
                            success: false,
                            delivered: false,
                            reason: 'hop_limit_reached',
                            toSessionId: request.toSessionId,
                            hopCount: nextHop,
                            error: 'Auto-reply hop limit reached; summarize current status to the human user and wait for human input.',
                        };
                    }

                    if (!toInfo || toInfo.status === 'archived' || !toInfo.deliverable) {
                        return {
                            success: false,
                            delivered: false,
                            toSessionId: request.toSessionId,
                            reason: 'target_archived',
                            error: 'Target session is archived or no longer running',
                        };
                    }

                    const fromLink = linksByChild.get(request.fromSessionId);
                    const childTask = deps.resolveChildTask?.(request.fromSessionId);
                    return deliverMail({
                        requestId: request.requestId,
                        inputHash,
                        kind,
                        fromSessionId: request.fromSessionId,
                        fromTitle: fromInfo?.title ?? childTask?.title ?? fromLink?.title,
                        fromAgent: fromInfo?.agent ?? childTask?.agent ?? fromLink?.agent,
                        toSessionId: request.toSessionId,
                        taskId: childTask?.taskId ?? fromLink?.taskId,
                        replyToMailId: request.replyToMailId,
                        subject: request.subject,
                        body: request.body,
                        hopCount: nextHop,
                    });
                } catch (error) {
                    return {
                        success: false,
                        delivered: false,
                        reason: 'invalid_request',
                        error: (error instanceof Error ? error.message : 'Invalid session message request').slice(0, 4_000),
                    };
                }
            });
        },
        async reportTaskDone(raw: SessionMailReportDoneRequest): Promise<SessionMailSendResponse> {
            return serialize(async () => {
                try {
                    if (disposed) throw new Error('Session mailbox is stopping');
                    const request = SessionMailReportDoneRequestSchema.parse(raw);
                    syncDelegationLinks();
                    const inputHash = sessionMailInputHash({
                        op: 'report_done',
                        fromSessionId: request.fromSessionId,
                        status: request.status,
                        summary: request.summary,
                        details: request.details,
                    });
                    const requestKey = JSON.stringify([request.fromSessionId, request.requestId]);
                    const existing = mailsByRequestKey.get(requestKey);
                    if (existing) {
                        if (existing.inputHash !== inputHash) {
                            return {
                                success: false,
                                delivered: false,
                                reason: 'invalid_request',
                                error: 'requestId was already used for a different task completion report',
                            };
                        }
                        return {
                            success: existing.delivered,
                            delivered: existing.delivered,
                            mailId: existing.mailId,
                            toSessionId: existing.toSessionId,
                            hopCount: existing.hopCount,
                            duplicate: true,
                        };
                    }

                    const fromInfo = await deps.inspectSession(request.fromSessionId);
                    if (!fromInfo || fromInfo.status === 'unknown' || fromInfo.application || fromInfo.sandbox) {
                        return {
                            success: false,
                            delivered: false,
                            reason: 'not_linked',
                            error: 'Session mail is unavailable for unverified, application-bound, or sandboxed sessions',
                        };
                    }
                    if (deps.resolveBlindBatchMembership?.(request.fromSessionId)) {
                        return {
                            success: false,
                            delivered: false,
                            reason: 'not_linked',
                            error: 'Blind review batch members report results via their final response; parent notifications are managed by the batch coordinator.',
                        };
                    }

                    const childTask = deps.resolveChildTask?.(request.fromSessionId);
                    const fromLink = linksByChild.get(request.fromSessionId);
                    const parentSessionId = childTask?.parentSessionId ?? resolveParentOf(request.fromSessionId, fromInfo);
                    if (!parentSessionId) {
                        return {
                            success: false,
                            delivered: false,
                            reason: 'not_linked',
                            error: 'This session has no linked parent session to report completion to',
                        };
                    }

                    const taskId = childTask?.taskId ?? fromLink?.taskId ?? fromInfo?.taskId;
                    const taskVersion = childTask?.version;
                    if (taskId && taskVersion) {
                        const existingDoneMailId = state.doneMailByTaskVersion[doneMailKey(taskId, taskVersion)];
                        if (existingDoneMailId) {
                            return {
                                success: false,
                                delivered: false,
                                mailId: existingDoneMailId,
                                toSessionId: parentSessionId,
                                duplicate: true,
                                reason: 'invalid_request',
                                error: 'Completion for this task version was already reported; use send_session_message for follow-up updates.',
                            };
                        }
                    }

                    const parentInfo = await deps.inspectSession(parentSessionId);
                    if (parentInfo?.application || parentInfo?.sandbox) {
                        return {
                            success: false,
                            delivered: false,
                            reason: 'not_linked',
                            error: 'Parent session does not allow session mail',
                        };
                    }

                    const nextHop = computeNextHop(request.fromSessionId);
                    if (nextHop > maxAutoHops) {
                        return {
                            success: false,
                            delivered: false,
                            reason: 'hop_limit_reached',
                            toSessionId: parentSessionId,
                            hopCount: nextHop,
                            error: 'Auto-reply hop limit reached; summarize current status to the human user and wait for human input.',
                        };
                    }

                    if (!parentInfo || parentInfo.status === 'archived' || !parentInfo.deliverable) {
                        return {
                            success: false,
                            delivered: false,
                            toSessionId: parentSessionId,
                            reason: 'target_archived',
                            error: 'Parent session is archived or no longer running',
                        };
                    }

                    const fromTitle = fromInfo?.title ?? childTask?.title ?? fromLink?.title;
                    const fromAgent = fromInfo?.agent ?? childTask?.agent ?? fromLink?.agent;
                    const statusLabel = request.status === 'succeeded'
                        ? '任务已完成'
                        : request.status === 'failed'
                            ? '任务失败'
                            : '任务受阻';
                    const subject = clampSubject(`${statusLabel}：${fromTitle ?? request.summary.slice(0, 80)}`);
                    const body = request.details?.trim()
                        ? `${request.summary}\n\n${request.details.trim()}`
                        : request.summary;

                    return deliverMail({
                        requestId: request.requestId,
                        inputHash,
                        kind: 'task_done',
                        fromSessionId: request.fromSessionId,
                        fromTitle,
                        fromAgent,
                        toSessionId: parentSessionId,
                        taskId,
                        taskVersion,
                        subject,
                        body,
                        hopCount: nextHop,
                    });
                } catch (error) {
                    return {
                        success: false,
                        delivered: false,
                        reason: 'invalid_request',
                        error: (error instanceof Error ? error.message : 'Invalid task completion report').slice(0, 4_000),
                    };
                }
            });
        },
        async reportMilestone(raw: SessionMailReportMilestoneRequest): Promise<SessionMailSendResponse> {
            return serialize(async () => {
                try {
                    if (disposed) throw new Error('Session mailbox is stopping');
                    const request = SessionMailReportMilestoneRequestSchema.parse(raw);
                    syncDelegationLinks();
                    const status = request.status ?? 'running';
                    const notify = request.notify ?? true;
                    const inputHash = sessionMailInputHash({
                        op: 'report_milestone',
                        fromSessionId: request.fromSessionId,
                        toSessionId: request.toSessionId,
                        stage: request.stage,
                        summary: request.summary,
                        details: request.details,
                        status,
                        notify,
                    });
                    const requestKey = JSON.stringify([request.fromSessionId, request.requestId]);
                    const existing = mailsByRequestKey.get(requestKey);
                    if (existing) {
                        if (existing.inputHash !== inputHash) {
                            return {
                                success: false,
                                delivered: false,
                                reason: 'invalid_request',
                                error: 'requestId was already used for a different milestone report',
                            };
                        }
                        return {
                            success: existing.delivered,
                            delivered: existing.delivered,
                            mailId: existing.mailId,
                            toSessionId: existing.toSessionId,
                            hopCount: existing.hopCount,
                            duplicate: true,
                            ...(existing.reason ? { reason: existing.reason } : {}),
                        };
                    }

                    const fromInfo = await deps.inspectSession(request.fromSessionId);
                    if (!fromInfo || fromInfo.status === 'unknown' || fromInfo.application || fromInfo.sandbox) {
                        return {
                            success: false,
                            delivered: false,
                            reason: 'not_linked',
                            error: 'Milestone reporting is unavailable for unverified, application-bound, or sandboxed sessions',
                        };
                    }
                    if (deps.resolveBlindBatchMembership?.(request.fromSessionId)) {
                        return {
                            success: false,
                            delivered: false,
                            reason: 'not_linked',
                            error: 'Blind review batch members cannot push live milestones to parent chats',
                        };
                    }

                    const childTask = deps.resolveChildTask?.(request.fromSessionId);
                    const fromLink = linksByChild.get(request.fromSessionId);
                    const targetSessionId = request.toSessionId
                        ?? childTask?.parentSessionId
                        ?? resolveParentOf(request.fromSessionId, fromInfo);
                    if (!targetSessionId || targetSessionId === request.fromSessionId) {
                        return {
                            success: false,
                            delivered: false,
                            reason: 'not_linked',
                            error: 'No linked parent session found for milestone delivery',
                        };
                    }

                    const toInfo = await deps.inspectSession(targetSessionId);
                    if (toInfo?.application || toInfo?.sandbox || deps.resolveBlindBatchMembership?.(targetSessionId)) {
                        return {
                            success: false,
                            delivered: false,
                            reason: 'not_linked',
                            error: 'Target session does not accept milestone reports',
                        };
                    }
                    const relation = relationBetween(request.fromSessionId, targetSessionId, fromInfo, toInfo);
                    if (relation !== 'parent') {
                        return {
                            success: false,
                            delivered: false,
                            reason: 'not_linked',
                            error: 'Milestones can only be reported to the linked parent session',
                        };
                    }
                    if (!toInfo || toInfo.status === 'archived' || !toInfo.deliverable) {
                        return {
                            success: false,
                            delivered: false,
                            toSessionId: targetSessionId,
                            reason: 'target_archived',
                            error: 'Target session is archived or no longer running',
                        };
                    }

                    const fromTitle = fromInfo.title ?? childTask?.title ?? fromLink?.title;
                    const fromAgent = fromInfo.agent ?? childTask?.agent ?? fromLink?.agent;
                    const taskId = childTask?.taskId ?? fromLink?.taskId ?? fromInfo.taskId;
                    const milestoneId = deterministicMailId(request.fromSessionId, `milestone:${request.requestId}`);
                    const createdAt = Math.max(Date.now(), (humanResetAt.get(targetSessionId) ?? 0) + 1);
                    const milestone = BotMilestoneMetaSchema.parse({
                        milestoneId,
                        stage: request.stage,
                        summary: request.summary,
                        ...(request.details ? { details: request.details } : {}),
                        status,
                        fromSessionId: request.fromSessionId,
                        ...(fromTitle ? { fromTitle: fromTitle.slice(0, 200) } : {}),
                        ...(fromAgent ? { fromAgent: fromAgent.slice(0, 64) } : {}),
                        ...(taskId ? { taskId } : {}),
                        notify,
                        createdAt,
                    });
                    const fallbackText = formatBotMilestoneFallbackText(milestone);

                    try {
                        if (deps.deliverMilestoneMessage) {
                            await deps.deliverMilestoneMessage({
                                toSessionId: targetSessionId,
                                localId: `bot-milestone:${milestoneId}`,
                                text: fallbackText,
                                milestone,
                            });
                        } else {
                            // Test-only fallback if a harness only mocks deliverMessage.
                            const mailMeta = SessionMailMetaSchema.parse({
                                mailId: milestoneId,
                                kind: 'milestone',
                                fromSessionId: request.fromSessionId,
                                ...(milestone.fromTitle ? { fromTitle: milestone.fromTitle } : {}),
                                ...(milestone.fromAgent ? { fromAgent: milestone.fromAgent } : {}),
                                toSessionId: targetSessionId,
                                ...(taskId ? { taskId } : {}),
                                subject: clampSubject(`${milestone.stage}: ${milestone.summary}`),
                                hopCount: 0,
                            });
                            await deps.deliverMessage({
                                toSessionId: targetSessionId,
                                localId: `bot-milestone:${milestoneId}`,
                                text: fallbackText,
                                displayText: fallbackText,
                                sessionMail: mailMeta,
                            });
                        }
                    } catch (error) {
                        logger.warn('[SESSION MAILBOX] Milestone delivery failed', {
                            milestoneId,
                            fromSessionId: request.fromSessionId,
                            toSessionId: targetSessionId,
                            error: error instanceof Error ? error.message : String(error),
                        });
                        return {
                            success: false,
                            delivered: false,
                            toSessionId: targetSessionId,
                            reason: 'delivery_failed',
                            error: (error instanceof Error ? error.message : 'Failed to deliver milestone update').slice(0, 4_000),
                        };
                    }

                    try {
                        recordDeliveredMail({
                            mailId: milestoneId,
                            requestId: request.requestId,
                            inputHash,
                            kind: 'milestone',
                            fromSessionId: request.fromSessionId,
                            fromTitle: milestone.fromTitle,
                            fromAgent: milestone.fromAgent,
                            toSessionId: targetSessionId,
                            taskId,
                            subject: clampSubject(`${milestone.stage}: ${milestone.summary}`),
                            hopCount: 0,
                            delivered: true,
                            createdAt,
                        });
                    } catch (error) {
                        logger.warn('[SESSION MAILBOX] Failed to persist delivered milestone record', {
                            milestoneId,
                            error: error instanceof Error ? error.message : String(error),
                        });
                    }
                    idleSleep.touch(request.fromSessionId);
                    idleSleep.touch(targetSessionId);

                    return {
                        success: true,
                        delivered: true,
                        mailId: milestoneId,
                        toSessionId: targetSessionId,
                        hopCount: 0,
                    };
                } catch (error) {
                    return {
                        success: false,
                        delivered: false,
                        reason: 'invalid_request',
                        error: (error instanceof Error ? error.message : 'Invalid bot milestone report').slice(0, 4_000),
                    };
                }
            });
        },
        async handleTaskSettled(input: TaskSettledMailInput): Promise<SessionMailSendResponse | null> {
            if (!['completed', 'failed', 'interrupted'].includes(input.status)) return null;
            return serialize(async () => {
                if (disposed) return null;
                const candidateChildId = input.childSessionId ?? input.task.childSessionId;
                if (candidateChildId && deps.resolveBlindBatchMembership?.(candidateChildId)) {
                    return null;
                }
                const key = doneMailKey(input.task.id, input.version);
                if (state.doneMailByTaskVersion[key]) {
                    return null;
                }
                const parentInfo = await deps.inspectSession(input.task.parentSessionId);
                if (!parentInfo || parentInfo.application || parentInfo.sandbox || parentInfo.status === 'archived' || !parentInfo.deliverable) {
                    return {
                        success: false,
                        delivered: false,
                        toSessionId: input.task.parentSessionId,
                        reason: 'target_archived',
                        error: 'Parent session is archived or unavailable for auto-fallback receipt',
                    };
                }

                const fromSessionId = input.childSessionId ?? input.task.childSessionId ?? input.task.id;
                const requestId = `auto-done.${input.task.id}.${input.version}`;
                const subject = formatAutoFallbackSubject(input.task, input.status);
                const body = formatAutoFallbackBody(input);
                const inputHash = sessionMailInputHash({
                    op: 'auto_fallback',
                    taskId: input.task.id,
                    version: input.version,
                    status: input.status,
                });
                const hopCount = Math.min(maxAutoHops, computeNextHop(fromSessionId));
                return deliverMail({
                    requestId,
                    inputHash,
                    kind: 'task_done',
                    fromSessionId,
                    fromTitle: input.task.title,
                    fromAgent: input.task.agent,
                    toSessionId: input.task.parentSessionId,
                    taskId: input.task.id,
                    taskVersion: input.version,
                    subject,
                    body,
                    autoFallback: true,
                    hopCount,
                });
            });
        },
        async deliverBatchSummary(input: {
            batchId: string;
            sealedRevision: number;
            parentSessionId: string;
            title: string;
            subject: string;
            body: string;
        }): Promise<SessionMailSendResponse | null> {
            return serialize(async () => {
                if (disposed) return null;
                const parentInfo = await deps.inspectSession(input.parentSessionId);
                if (!parentInfo || parentInfo.application || parentInfo.sandbox || parentInfo.status === 'archived') {
                    return {
                        success: false,
                        delivered: false,
                        toSessionId: input.parentSessionId,
                        reason: 'target_archived',
                        error: 'Parent session is archived or unavailable for batch summary delivery',
                    };
                }
                if (!parentInfo.deliverable) {
                    return {
                        success: false,
                        delivered: false,
                        toSessionId: input.parentSessionId,
                        reason: 'target_unavailable',
                        error: 'Parent session snapshot is temporarily unavailable for batch summary delivery',
                    };
                }
                const fromSessionId = batchSummaryFromSessionId(input.batchId);
                const requestId = batchSummaryRequestId(input.batchId, input.sealedRevision);
                const subject = clampSubject(input.subject);
                const body = input.body.slice(0, AUTO_FALLBACK_TEXT_LIMIT);
                const inputHash = sessionMailInputHash({
                    op: 'batch_summary',
                    batchId: input.batchId,
                    sealedRevision: input.sealedRevision,
                });
                const requestKey = JSON.stringify([fromSessionId, requestId]);
                const existing = mailsByRequestKey.get(requestKey);
                if (existing?.delivered) {
                    return {
                        success: true,
                        delivered: true,
                        mailId: existing.mailId,
                        toSessionId: existing.toSessionId,
                        hopCount: existing.hopCount,
                        duplicate: true,
                    };
                }
                return deliverMail({
                    requestId,
                    inputHash,
                    kind: 'task_done',
                    fromSessionId,
                    fromTitle: input.title,
                    fromAgent: 'paws-batch',
                    toSessionId: input.parentSessionId,
                    taskId: input.batchId,
                    subject,
                    body,
                    autoFallback: true,
                    hopCount: 1,
                });
            });
        },
        async recordActivity(raw: SessionMailActivityRequest): Promise<{ success: boolean }> {
            return serialize(async () => {
                try {
                    if (disposed) return { success: false };
                    const request = SessionMailActivityRequestSchema.parse(raw);
                    const info = await deps.inspectSession(request.sessionId);
                    if (!info || info.application || info.sandbox) {
                        return { success: false };
                    }
                    const eventAt = request.occurredAt ?? Date.now();
                    if (request.source === 'human') {
                        const nextResetAt = Math.max(humanResetAt.get(request.sessionId) ?? 0, eventAt);
                        const nextResets = { ...Object.fromEntries(humanResetAt.entries()), [request.sessionId]: nextResetAt };
                        commitState(buildCandidateState({ humanResetAtBySession: nextResets }));
                    } else if (request.hopCount !== undefined) {
                        const resetAt = humanResetAt.get(request.sessionId) ?? 0;
                        if (eventAt > resetAt) {
                            const previous = sessionHopContext.get(request.sessionId);
                            sessionHopContext.set(request.sessionId, {
                                hopCount: Math.max(previous?.hopCount ?? 0, request.hopCount),
                                lastMailId: request.mailId ?? previous?.lastMailId,
                                updatedAt: Math.max(previous?.updatedAt ?? 0, eventAt),
                            });
                        }
                    }
                    idleSleep.touch(request.sessionId);
                    return { success: true };
                } catch {
                    return { success: false };
                }
            });
        },
        async setKeepOpen(raw: SessionMailKeepOpenRequest): Promise<SessionMailKeepOpenResponse> {
            return serialize(async () => {
                try {
                    if (disposed) return { success: false, error: 'Session mailbox is stopping' };
                    const request = SessionMailKeepOpenRequestSchema.parse(raw);
                    const info = await deps.inspectSession(request.sessionId);
                    const allowed = request.keepOpen
                        ? Boolean(info && !info.application && !info.sandbox)
                        : Boolean((info && !info.application && !info.sandbox) || idleSleep.isKeepOpen(request.sessionId));
                    if (!allowed) {
                        return {
                            success: false,
                            sessionId: request.sessionId,
                            error: 'Session is unavailable or restricted',
                        };
                    }
                    const currentKeepOpen = idleSleep.listKeepOpen();
                    const nextKeepOpen = request.keepOpen
                        ? [...new Set([...currentKeepOpen, request.sessionId])]
                        : currentKeepOpen.filter(id => id !== request.sessionId);
                    commitState(buildCandidateState({ keepOpenSessionIds: nextKeepOpen }));
                    idleSleep.setKeepOpen(request.sessionId, request.keepOpen);
                    return { success: true, sessionId: request.sessionId, keepOpen: request.keepOpen };
                } catch (error) {
                    return {
                        success: false,
                        error: (error instanceof Error ? error.message : 'Invalid keepOpen request').slice(0, 4_000),
                    };
                }
            });
        },
        hasDoneMail(taskId: string, version: number): boolean {
            return Boolean(state.doneMailByTaskVersion[doneMailKey(taskId, version)]);
        },
        getHopCount(sessionId: string): number {
            return sessionHopContext.get(sessionId)?.hopCount ?? 0;
        },
        sessionExited(sessionId: string): void {
            idleSleep.cancel(sessionId);
            sessionHopContext.delete(sessionId);
        },
        dispose(): void {
            disposed = true;
            if (ownsIdleSleep) idleSleep.dispose();
        },
    };
}

export type SessionMailboxService = ReturnType<typeof createSessionMailboxService>;

const archivedLifecycle = (metadata?: Metadata | null) => ['archived', 'archiveRequested'].includes(metadata?.lifecycleState ?? '');

function isPidAlive(pid: number | undefined): boolean {
    if (!Number.isSafeInteger(pid) || !pid || pid <= 0) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code !== 'ESRCH';
    }
}

export function createDaemonSessionMailboxRuntime(input: {
    directory: string;
    machineId: string;
    serverUrl: string;
    token: string;
    idleSleep?: IdleSleepManager;
    maxAutoHops?: number;
    findSession(id: string): TrackedSession | undefined;
    fetchSnapshot(
        id: string,
        tracked: TrackedSession,
    ): Promise<{ metadata: Metadata; metadataVersion: number; agentState: AgentState | null; active?: boolean } | null>;
    resolveChildTask?: SessionMailboxDependencies['resolveChildTask'];
    listDelegationLinks?: SessionMailboxDependencies['listDelegationLinks'];
    resolveBlindBatchMembership?: SessionMailboxDependencies['resolveBlindBatchMembership'];
}): SessionMailboxService {
    return createSessionMailboxService({
        directory: input.directory,
        idleSleep: input.idleSleep,
        maxAutoHops: input.maxAutoHops,
        deps: {
            resolveChildTask: input.resolveChildTask,
            listDelegationLinks: input.listDelegationLinks,
            resolveBlindBatchMembership: input.resolveBlindBatchMembership,
            async inspectSession(sessionId) {
                const tracked = input.findSession(sessionId);
                if (!tracked) return null;
                const localMeta = tracked.happySessionMetadataFromLocalWebhook;
                const pid = tracked.startedBy === 'persisted' && tracked.pid === 0 ? localMeta?.hostPid : tracked.pid;
                const alive = isPidAlive(pid);
                const snapshot = tracked.encryption ? await input.fetchSnapshot(sessionId, tracked) : null;
                const metadata = snapshot?.metadata;
                if (!metadata) {
                    // Fail closed whenever an authenticated live snapshot cannot be verified.
                    return {
                        sessionId,
                        title: localMeta?.summary?.text ?? localMeta?.name,
                        agent: localMeta?.flavor,
                        parentSessionId: localMeta?.parentSessionId,
                        taskId: localMeta?.delegatedTask?.taskId,
                        application: Boolean(localMeta?.application),
                        sandbox: Boolean(localMeta?.sandbox?.enabled),
                        status: !alive ? 'archived' : 'unknown',
                        deliverable: false,
                    };
                }
                const sameMachine = metadata.machineId === input.machineId;
                const sameHostPid = typeof pid === 'number' && pid > 0 && metadata.hostPid === pid;
                const archived = !alive || !sameHostPid || archivedLifecycle(metadata);
                const application = Boolean(metadata.application);
                const sandbox = Boolean(metadata.sandbox?.enabled);
                const busy = snapshot.agentState?.turnStatus?.status === 'running'
                    || snapshot.agentState?.claudeThinking === true;
                const deliverable = Boolean(alive && sameHostPid && !archived && sameMachine && tracked.encryption && !application && !sandbox);
                const status: LinkedSessionStatus = archived
                    ? 'archived'
                    : !deliverable
                        ? 'unknown'
                        : busy
                            ? 'active'
                            : 'idle';
                return {
                    sessionId,
                    title: metadata.summary?.text ?? metadata.name,
                    agent: metadata.flavor,
                    parentSessionId: metadata.parentSessionId,
                    taskId: metadata.delegatedTask?.taskId,
                    application,
                    sandbox,
                    status,
                    deliverable,
                };
            },
            async deliverMessage({ toSessionId, localId, text, displayText, sessionMail }) {
                const tracked = input.findSession(toSessionId);
                if (!tracked?.encryption || tracked.happySessionId !== toSessionId) {
                    throw new Error('Target session encryption is unavailable on this daemon');
                }
                const encryption = {
                    ...tracked.encryption,
                    encryptionKey: new Uint8Array(tracked.encryption.encryptionKey),
                };
                const localMeta = tracked.happySessionMetadataFromLocalWebhook;
                const pid = tracked.startedBy === 'persisted' && tracked.pid === 0 ? localMeta?.hostPid : tracked.pid;
                if (!Number.isSafeInteger(pid) || !pid || pid <= 0 || !isPidAlive(pid)) {
                    throw new Error('Target session worker is no longer running');
                }
                // Omit permissionMode/model/effort so target keeps its own authorized execution mode without escalation.
                const content = encodeBase64(encrypt(encryption.encryptionKey, encryption.encryptionVariant, {
                    role: 'user',
                    content: { type: 'text', text },
                    meta: {
                        sentFrom: 'paws-session-mail',
                        displayText,
                        sessionMail,
                    },
                }));
                await deliverGuardedMail(input, toSessionId, pid, tracked, { localId, content }, () => {
                    const current = input.findSession(toSessionId);
                    const currentPid = current?.startedBy === 'persisted' && current.pid === 0
                        ? current.happySessionMetadataFromLocalWebhook?.hostPid
                        : current?.pid;
                    if (
                        !current?.encryption
                        || current.happySessionId !== toSessionId
                        || currentPid !== pid || !isPidAlive(pid)
                        || current.encryption.encryptionVariant !== encryption.encryptionVariant
                        || !Buffer.from(current.encryption.encryptionKey).equals(Buffer.from(encryption.encryptionKey))
                    ) {
                        throw new Error('Target session identity changed during mail delivery');
                    }
                });
            },
            async deliverMilestoneMessage({ toSessionId, localId, text, milestone }) {
                const tracked = input.findSession(toSessionId);
                if (!tracked?.encryption || tracked.happySessionId !== toSessionId) {
                    throw new Error('Target session encryption is unavailable on this daemon');
                }
                const encryption = {
                    ...tracked.encryption,
                    encryptionKey: new Uint8Array(tracked.encryption.encryptionKey),
                };
                const localMeta = tracked.happySessionMetadataFromLocalWebhook;
                const pid = tracked.startedBy === 'persisted' && tracked.pid === 0 ? localMeta?.hostPid : tracked.pid;
                if (!Number.isSafeInteger(pid) || !pid || pid <= 0 || !isPidAlive(pid)) {
                    throw new Error('Target session worker is no longer running');
                }
                // Post as role="agent" async session envelope so the parent Bot UI displays a live progress bubble
                // immediately WITHOUT waking or locking the parent LLM turn (user can keep chatting seamlessly).
                const content = encodeBase64(encrypt(encryption.encryptionKey, encryption.encryptionVariant, {
                    role: 'agent',
                    content: {
                        type: 'session',
                        data: {
                            id: milestone.milestoneId,
                            time: milestone.createdAt,
                            role: 'agent',
                            // Synthetic turn id is required by happy-app normalizeSessionEnvelope for agent text envelopes
                            // (including pre-OTA clients rendering markdown fallback cleanly) while never mutating thinking state.
                            turn: `bot-milestone:${milestone.milestoneId}`,
                            ev: {
                                t: 'text',
                                text,
                                delivery: 'async',
                            },
                        },
                    },
                    meta: {
                        sentFrom: 'paws-bot-milestone',
                        botMilestone: milestone,
                    },
                }));
                await deliverGuardedMail(input, toSessionId, pid, tracked, { localId, content }, () => {
                    const current = input.findSession(toSessionId);
                    const currentPid = current?.startedBy === 'persisted' && current.pid === 0
                        ? current.happySessionMetadataFromLocalWebhook?.hostPid
                        : current?.pid;
                    if (
                        !current?.encryption
                        || current.happySessionId !== toSessionId
                        || currentPid !== pid || !isPidAlive(pid)
                        || current.encryption.encryptionVariant !== encryption.encryptionVariant
                        || !Buffer.from(current.encryption.encryptionKey).equals(Buffer.from(encryption.encryptionKey))
                    ) {
                        throw new Error('Target session identity changed during milestone delivery');
                    }
                });
            },
        },
    });
}

