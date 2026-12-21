import { resolveConversationRootSessionId } from '@/sync/conversationSession';
import { canSnoozeSession, readSessionSnooze } from '@/sync/sessionSnooze';
import type { Session } from '@/sync/storageTypes';
import { getCurrentLanguage } from '@/text';
import { isDelegationWait } from '@/utils/sessionDelegation';
import { getSessionStateLabel } from '@/utils/sessionUtils';
import { isPrWatchRunningSnapshot, type ActivityCategory, type SessionActivity } from './sessionActivity';

export interface SessionActivityCopy {
    title: string;
    mobileTitle: string;
    project: string;
    sessions: string;
    empty: string;
    emptyAttention: string;
    unavailable: string;
    noAttention: string;
    open: string;
    openPr: string;
    reviewAndMerge: string;
    openInSplit: string;
    markRead: string;
    dismiss: string;
    snooze1h: string;
    clearReminder: string;
    unsnooze: string;
    snoozedGroup: string;
    snoozedIndefinite: string;
    scopeGlobal: string;
    panelExpandedHint: string;
    railAllClear: string;
    awaiting: string;
    awaitingQuestion: string;
    decisionGate: string;
    failed: string;
    running: string;
    unread: string;
    unknown: string;
    snoozeDue: string;
    scopeUnknown: string;
    disconnected: string;
    labels: Record<ActivityCategory, string>;
}

function isChineseLanguage(): boolean {
    return typeof getCurrentLanguage === 'function' && getCurrentLanguage().startsWith('zh');
}

export function getSessionActivityCopy(): SessionActivityCopy {
    const zh = isChineseLanguage();
    return zh
        ? {
            title: '全局会话',
            mobileTitle: '待办与全局会话',
            project: '本项目会话',
            sessions: '会话',
            empty: '当前没有这类会话',
            emptyAttention: '暂无需要你处理的阻塞项',
            unavailable: '服务器连接中断，执行状态尚未确认',
            noAttention: '无需处理',
            open: '查看会话',
            openPr: '查看 PR',
            reviewAndMerge: '去确认合并',
            openInSplit: '右侧分屏',
            markRead: '已读',
            dismiss: '忽略',
            snooze1h: '稍后 1h',
            clearReminder: '清除提醒',
            unsnooze: '恢复',
            snoozedGroup: '稍后处理',
            snoozedIndefinite: '手动恢复前',
            scopeGlobal: '全局',
            panelExpandedHint: '（已展开）',
            railAllClear: '暂无待办',
            awaiting: '等待你授权',
            awaitingQuestion: '等待你回答',
            decisionGate: '委派卡口 · 待拍板',
            failed: '执行失败',
            running: '正在执行',
            unread: '结果等待查看',
            unknown: '连接中断，无法确认执行状态',
            snoozeDue: '定时提醒到期',
            scopeUnknown: '独立会话',
            disconnected: '未连接',
            labels: {
                attention: '需处理',
                running: '执行中',
                unread: '待查看',
                unknown: '状态未知',
            },
        }
        : {
            title: 'Global sessions',
            mobileTitle: 'Needs you & sessions',
            project: 'Project sessions',
            sessions: 'Sessions',
            empty: 'No sessions in this category',
            emptyAttention: 'Nothing blocking you right now',
            unavailable: 'Server disconnected; execution status is unconfirmed',
            noAttention: 'No action needed',
            open: 'Open session',
            openPr: 'View PR',
            reviewAndMerge: 'Review & merge',
            openInSplit: 'Split right',
            markRead: 'Mark read',
            dismiss: 'Dismiss',
            snooze1h: 'Snooze 1h',
            clearReminder: 'Dismiss',
            unsnooze: 'Wake',
            snoozedGroup: 'Snoozed',
            snoozedIndefinite: 'Indefinitely',
            scopeGlobal: 'All',
            panelExpandedHint: ' (open)',
            railAllClear: 'All clear',
            awaiting: 'Waiting for approval',
            awaitingQuestion: 'Waiting for your answer',
            decisionGate: 'Decision gate · Needs call',
            failed: 'Execution failed',
            running: 'Running',
            unread: 'Result not viewed',
            unknown: 'Disconnected; execution status unknown',
            snoozeDue: 'Reminder due',
            scopeUnknown: 'Independent session',
            disconnected: 'Disconnected',
            labels: {
                attention: 'Needs action',
                running: 'Running',
                unread: 'Unviewed',
                unknown: 'Unknown',
            },
        };
}

export interface SessionActivityPresentation {
    statusLabel: string;
    primaryActionLabel: string;
    opensPrWatchPanel: boolean;
}

export function describeSessionActivity(row: SessionActivity, words = getSessionActivityCopy()): SessionActivityPresentation {
    const zh = isChineseLanguage();
    const pr = row.prWatch;
    const ar = row.autoResume;
    const aa = row.autoAdvance;

    if (row.category === 'unknown') {
        if (pr && (row.runningReason === 'pr_fixing' || row.runningReason === 'pr_watching')) {
            return {
                statusLabel: zh
                    ? `机器离线，PR #${pr.prNumber} 监听暂停`
                    : `Machine offline; PR #${pr.prNumber} watch paused`,
                primaryActionLabel: words.openPr,
                opensPrWatchPanel: true,
            };
        }
        if (row.runningReason === 'auto_resuming') {
            return {
                statusLabel: zh ? '连接中断，自动续跑状态待确认' : 'Disconnected; auto-resume status unknown',
                primaryActionLabel: words.open,
                opensPrWatchPanel: false,
            };
        }
        if (row.runningReason === 'auto_advancing') {
            return {
                statusLabel: zh ? '机器离线，自动推进状态待确认' : 'Machine offline; Auto-Advance status unknown',
                primaryActionLabel: words.open,
                opensPrWatchPanel: false,
            };
        }
        return {
            statusLabel: words.unknown,
            primaryActionLabel: words.open,
            opensPrWatchPanel: false,
        };
    }

    if (row.category === 'attention') {
        switch (row.attentionReason) {
            case 'permission_approval':
                return {
                    statusLabel: row.permissionTool
                        ? (zh ? `待授权 · ${row.permissionTool}` : `Approval · ${row.permissionTool}`)
                        : words.awaiting,
                    primaryActionLabel: words.open,
                    opensPrWatchPanel: false,
                };
            case 'permission_question':
                return {
                    statusLabel: words.awaitingQuestion,
                    primaryActionLabel: words.open,
                    opensPrWatchPanel: false,
                };
            case 'pr_ready_to_merge':
                return {
                    statusLabel: pr
                        ? (zh ? `PR #${pr.prNumber} CI 全绿 · 待确认合并` : `PR #${pr.prNumber} CI green · Ready to merge`)
                        : words.reviewAndMerge,
                    primaryActionLabel: words.reviewAndMerge,
                    opensPrWatchPanel: true,
                };
            case 'decision_gate':
                return {
                    statusLabel: words.decisionGate,
                    primaryActionLabel: words.open,
                    opensPrWatchPanel: false,
                };
            case 'auto_advance_needs_human':
                return {
                    statusLabel: aa?.stopSummary
                        ? (zh ? `自动推进需拍板 · ${aa.stopSummary}` : `Auto-Advance needs call · ${aa.stopSummary}`)
                        : (zh ? '自动推进需你拍板' : 'Auto-Advance needs your call'),
                    primaryActionLabel: words.open,
                    opensPrWatchPanel: false,
                };
            case 'auto_advance_safety_block':
                return {
                    statusLabel: aa?.stopSummary
                        ? (zh ? `自动推进已拦截高危 · ${aa.stopSummary}` : `Auto-Advance blocked · ${aa.stopSummary}`)
                        : (zh ? '自动推进已拦截高危操作' : 'Auto-Advance safety stop'),
                    primaryActionLabel: words.open,
                    opensPrWatchPanel: false,
                };
            case 'auto_advance_step_limit':
                return {
                    statusLabel: aa
                        ? (zh ? `自动推进达上限 (${aa.stepCount}/${aa.maxSteps})` : `Auto-Advance step limit (${aa.stepCount}/${aa.maxSteps})`)
                        : (zh ? '自动推进达步数上限' : 'Auto-Advance step limit reached'),
                    primaryActionLabel: words.open,
                    opensPrWatchPanel: false,
                };
            case 'auto_advance_error':
                return {
                    statusLabel: aa?.stopSummary
                        ? (zh ? `自动推进已暂停 · ${aa.stopSummary}` : `Auto-Advance paused · ${aa.stopSummary}`)
                        : (zh ? '自动推进异常暂停' : 'Auto-Advance paused due to error'),
                    primaryActionLabel: words.open,
                    opensPrWatchPanel: false,
                };
            case 'pr_conflict':
                return {
                    statusLabel: pr
                        ? (zh ? `PR #${pr.prNumber} 存在合并冲突` : `PR #${pr.prNumber} has merge conflicts`)
                        : words.openPr,
                    primaryActionLabel: words.openPr,
                    opensPrWatchPanel: true,
                };
            case 'pr_exhausted':
                return {
                    statusLabel: pr
                        ? (zh ? `PR #${pr.prNumber} CI 自动修复已达上限` : `PR #${pr.prNumber} CI auto-fix exhausted`)
                        : words.openPr,
                    primaryActionLabel: words.openPr,
                    opensPrWatchPanel: true,
                };
            case 'auto_resume_exhausted':
                return {
                    statusLabel: ar
                        ? (zh
                            ? `自动续跑已耗尽 (${ar.attempt}/${ar.maxAttempts})`
                            : `Auto-resume exhausted (${ar.attempt}/${ar.maxAttempts})`)
                        : words.failed,
                    primaryActionLabel: words.open,
                    opensPrWatchPanel: false,
                };
            case 'auto_resume_skipped':
                return {
                    statusLabel: ar?.errorCode
                        ? (zh ? `需人工处理 · ${ar.errorCode}` : `Needs manual action · ${ar.errorCode}`)
                        : (zh ? '不可自动续跑 · 需人工处理' : 'Auto-resume skipped'),
                    primaryActionLabel: words.open,
                    opensPrWatchPanel: false,
                };
            case 'snooze_due':
                return {
                    statusLabel: words.snoozeDue,
                    primaryActionLabel: words.open,
                    opensPrWatchPanel: false,
                };
            case 'failed':
            default:
                return {
                    statusLabel: row.state === 'failed' ? words.failed : words.awaiting,
                    primaryActionLabel: words.open,
                    opensPrWatchPanel: false,
                };
        }
    }

    if (row.category === 'running') {
        if (row.runningReason === 'auto_resuming') {
            return {
                statusLabel: ar
                    ? (zh
                        ? `断线自动续跑中 (${ar.attempt}/${ar.maxAttempts})`
                        : `Auto-resuming (${ar.attempt}/${ar.maxAttempts})`)
                    : words.running,
                primaryActionLabel: words.open,
                opensPrWatchPanel: false,
            };
        }
        if (row.runningReason === 'auto_advancing' && aa) {
            return {
                statusLabel: aa.phase === 'countdown'
                    ? (zh ? `自动推进倒数中 (第 ${aa.stepCount + 1}/${aa.maxSteps} 步)` : `Auto-Advance countdown (${aa.stepCount + 1}/${aa.maxSteps})`)
                    : aa.phase === 'delivering'
                        ? (zh ? `自动推进发送中 (第 ${aa.stepCount + 1}/${aa.maxSteps} 步)` : `Auto-Advance sending (${aa.stepCount + 1}/${aa.maxSteps})`)
                        : (zh ? `自动推进判断中 (第 ${aa.stepCount + 1}/${aa.maxSteps} 步)` : `Auto-Advance deciding (${aa.stepCount + 1}/${aa.maxSteps})`),
                primaryActionLabel: words.open,
                opensPrWatchPanel: false,
            };
        }
        if (row.runningReason === 'pr_fixing' && pr) {
            return {
                statusLabel: zh
                    ? `自动修复 PR #${pr.prNumber} CI (${pr.fixRound}/${pr.maxFixRounds})`
                    : `Auto-fixing PR #${pr.prNumber} CI (${pr.fixRound}/${pr.maxFixRounds})`,
                primaryActionLabel: words.openPr,
                opensPrWatchPanel: true,
            };
        }
        if (row.runningReason === 'pr_watching' && pr) {
            const label = pr.state === 'ci_failing_coalescing'
                ? (zh ? `PR #${pr.prNumber} 等待 CI 失败汇合` : `PR #${pr.prNumber} coalescing CI failures`)
                : pr.checks.total > 0
                    ? (zh
                        ? `监听 PR #${pr.prNumber} CI (${pr.checks.passed}/${pr.checks.total})`
                        : `Watching PR #${pr.prNumber} CI (${pr.checks.passed}/${pr.checks.total})`)
                    : (zh ? `监听 PR #${pr.prNumber} CI` : `Watching PR #${pr.prNumber} CI`);
            return {
                statusLabel: label,
                primaryActionLabel: words.openPr,
                opensPrWatchPanel: true,
            };
        }
        if (isDelegationWait(row.state)) {
            return {
                statusLabel: getSessionStateLabel(row.state),
                primaryActionLabel: words.open,
                opensPrWatchPanel: false,
            };
        }
        const queued = row.session.agentState?.queuedMessages ?? 0;
        if (queued > 0 && !row.session.thinking && row.session.agentState?.turnStatus?.status !== 'running') {
            return {
                statusLabel: zh ? `排队中 (${queued})` : `Queued (${queued})`,
                primaryActionLabel: words.open,
                opensPrWatchPanel: false,
            };
        }
        return {
            statusLabel: words.running,
            primaryActionLabel: words.open,
            opensPrWatchPanel: false,
        };
    }

    // unread
    if (pr?.state === 'merged') {
        return {
            statusLabel: zh ? `PR #${pr.prNumber} 已合并 · 待查看` : `PR #${pr.prNumber} merged · Unviewed`,
            primaryActionLabel: words.openPr,
            opensPrWatchPanel: true,
        };
    }
    return {
        statusLabel: words.unread,
        primaryActionLabel: words.open,
        opensPrWatchPanel: false,
    };
}

export function activityCategoryColor(
    category: ActivityCategory,
    colors: {
        permission?: { bypass?: string };
        status?: { error?: string };
        textLink?: string;
        success?: string;
        accent?: string;
        textSecondary?: string;
        text?: string;
    },
): string {
    const fallback = colors.textSecondary ?? colors.text ?? '';
    if (category === 'attention') return colors.permission?.bypass ?? colors.status?.error ?? colors.accent ?? fallback;
    if (category === 'running') return colors.textLink ?? colors.accent ?? fallback;
    if (category === 'unread') return colors.success ?? colors.textLink ?? fallback;
    return fallback;
}

export function activityRowColor(
    row: SessionActivity,
    colors: {
        permission?: { bypass?: string };
        status?: { error?: string };
        warningCritical?: string;
        textLink?: string;
        success?: string;
        accent?: string;
        textSecondary?: string;
        text?: string;
    },
): string {
    const fallback = colors.textSecondary ?? colors.text ?? '';
    if (row.category === 'attention') {
        switch (row.attentionReason) {
            case 'pr_ready_to_merge':
                return colors.success ?? colors.textLink ?? colors.accent ?? fallback;
            case 'permission_approval':
            case 'pr_conflict':
            case 'pr_exhausted':
            case 'auto_resume_exhausted':
            case 'auto_resume_skipped':
            case 'failed':
                return colors.status?.error ?? colors.warningCritical ?? colors.permission?.bypass ?? colors.accent ?? fallback;
            case 'snooze_due':
                return colors.accent ?? colors.textLink ?? fallback;
            case 'permission_question':
            case 'decision_gate':
            default:
                return colors.permission?.bypass ?? colors.accent ?? fallback;
        }
    }
    return activityCategoryColor(row.category, colors);
}

export function canQuickSnoozeActivityRow(
    row: SessionActivity,
    sessionsById: Readonly<Record<string, Session>>,
    nowMs = Date.now(),
): boolean {
    if (row.category !== 'attention' && row.category !== 'unread') return false;
    if (
        row.attentionReason === 'permission_approval'
        || row.attentionReason === 'decision_gate'
        || row.attentionReason === 'snooze_due'
    ) {
        return false;
    }
    const root = sessionsById[row.session.id];
    const exec = sessionsById[row.executionSessionId] ?? root;
    if (!root?.metadata || !exec) return false;
    if (root.metadata.conversationSwitch || root.metadata.conversationDeletePlan) return false;
    if (resolveConversationRootSessionId(sessionsById, root.id) !== root.id) return false;
    // Guard against remote daemon clock ahead of client clock causing immediate snooze override/rejection.
    if (row.prWatch && row.prWatch.updatedAt > nowMs) return false;
    if (row.state === 'failed' && Math.max(exec.agentState?.turnStatus?.updatedAt ?? 0, row.autoResume?.updatedAt ?? 0) > nowMs) {
        return false;
    }
    return canSnoozeSession(exec);
}

export function canDismissActivityRow(
    row: SessionActivity,
    sessionsById: Readonly<Record<string, Session>>,
    transportConnected: boolean,
): boolean {
    const dismissableAttention = row.category === 'attention' && (
        row.attentionReason === 'failed'
        || row.attentionReason === 'auto_resume_exhausted'
        || row.attentionReason === 'auto_resume_skipped'
    );
    const dismissableUnknown = row.category === 'unknown'
        && transportConnected
        && !isPrWatchRunningSnapshot(row.prWatch)
        && row.runningReason !== 'pr_watching'
        && row.runningReason !== 'pr_fixing'
        && row.runningReason !== 'auto_resuming';
    if (!dismissableAttention && !dismissableUnknown) return false;
    const root = sessionsById[row.session.id];
    if (!root?.metadata) return false;
    if (root.metadata.conversationSwitch || root.metadata.conversationDeletePlan) return false;
    return resolveConversationRootSessionId(sessionsById, root.id) === root.id;
}

export function formatGlobalSessionsRailLabel(
    counts: Record<ActivityCategory, number>,
    isOpen: boolean,
    words = getSessionActivityCopy(),
): string {
    const title = isOpen ? `${words.title}${words.panelExpandedHint}` : words.title;
    if (counts.attention === 0 && counts.running === 0 && counts.unread === 0 && counts.unknown === 0) {
        return `${title} · ${words.railAllClear}`;
    }
    const parts = [title];
    if (counts.attention > 0) {
        parts.push(`${words.labels.attention} ${counts.attention}`);
    }
    if (counts.running > 0) {
        parts.push(`${words.labels.running} ${counts.running}`);
    }
    if (counts.unread > 0) {
        parts.push(`${words.labels.unread} ${counts.unread}`);
    }
    if (counts.unknown > 0) {
        parts.push(`${words.labels.unknown} ${counts.unknown}`);
    }
    return parts.join(' · ');
}

export function getRootSnoozeForRow(
    sessionId: string,
    sessionsById: Readonly<Record<string, Session>>,
) {
    return readSessionSnooze(sessionsById[sessionId]?.metadata);
}

export const QUICK_SNOOZE_DURATION_MS = 60 * 60_000;
