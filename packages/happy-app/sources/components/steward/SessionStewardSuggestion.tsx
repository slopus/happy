import * as React from 'react';
import { type StewardFeedback, type StewardSuggestion } from '@slopus/happy-wire';
import { t } from '@/text';
import { StewardSuggestionCapsule } from './StewardSuggestionCapsule';
import { routeLabel, workName } from './stewardAssignment';
import { useRouteDialog } from './useRouteDialog';

export function canRenderSessionStewardSuggestion(params: {
    suggestion: StewardSuggestion | null | undefined;
    machineId?: string | null;
    project?: string | null;
    logId: string | null;
    canDelegate: boolean;
}): boolean {
    const { suggestion, machineId, project, logId, canDelegate } = params;
    if (!suggestion) return false;
    if (!suggestion.assignment) {
        // Legacy handoffs/delegates only carry an agent and return null in SessionStewardSuggestion.
        return suggestion.kind !== 'handoff' && suggestion.kind !== 'delegate';
    }
    return Boolean(canDelegate && machineId && project && logId && suggestion.prefillText);
}

export function SessionStewardSuggestion(props: {
    suggestion: StewardSuggestion; sessionId: string; machineId?: string | null; project?: string | null; logId: string | null;
    feedback?: StewardFeedback | null;
    watchBadgeCount?: number;
    onAccept: (logId?: string) => void; onDismiss: () => void; onRate?: (feedback: StewardFeedback) => void;
    onOpenWatchList?: () => void;
}) {
    const { suggestion, machineId, project, logId, sessionId, feedback, watchBadgeCount, onDismiss, onAccept, onRate, onOpenWatchList } = props;
    const open = useRouteDialog(JSON.stringify([sessionId, machineId, project, logId]));
    if (!suggestion.assignment) {
        // Legacy handoffs only carry an agent and could pick up a stale composer model.
        if (suggestion.kind === 'handoff' || suggestion.kind === 'delegate') return null;
        return (
            <StewardSuggestionCapsule
                suggestion={suggestion}
                feedback={feedback}
                watchBadgeCount={watchBadgeCount}
                onAccept={() => onAccept()}
                onDismiss={onDismiss}
                onRate={onRate}
                onOpenWatchList={onOpenWatchList}
            />
        );
    }
    const { work, route, isolated } = suggestion.assignment;
    const prompt = suggestion.prefillText;
    if (!machineId || !project || !logId || !prompt) return null;
    return <StewardSuggestionCapsule suggestion={{
        ...suggestion, ctaLabel: t('steward.confirmRoute'),
        reason: workName(work) + ' · ' + routeLabel(route) + '\n' + suggestion.reason,
    }} feedback={feedback} watchBadgeCount={watchBadgeCount} onDismiss={onDismiss} onRate={onRate} onOpenWatchList={onOpenWatchList} onAccept={() => open({
        machineId, directory: project, project, work, route,
        dispatch: {
            sessionId, logId, prompt,
            ...(work === 'review' && isolated ? { isolated: true } : {}),
            onSent: () => onAccept(logId),
        },
    })} />;
}
