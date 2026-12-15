import * as React from 'react';
import { type StewardSuggestion } from '@slopus/happy-wire';
import { t } from '@/text';
import { StewardSuggestionCapsule } from './StewardSuggestionCapsule';
import { routeLabel, workName } from './stewardAssignment';
import { useRouteDialog } from './useRouteDialog';

export function SessionStewardSuggestion(props: {
    suggestion: StewardSuggestion; sessionId: string; machineId?: string | null; project?: string | null; logId: string | null;
    onAccept: (logId?: string) => void; onDismiss: () => void;
}) {
    const { suggestion, machineId, project, logId, sessionId, onDismiss, onAccept } = props;
    const open = useRouteDialog(JSON.stringify([sessionId, machineId, project, logId]));
    if (!suggestion.assignment) {
        // Legacy handoffs only carry an agent and could pick up a stale composer model.
        if (suggestion.kind === 'handoff' || suggestion.kind === 'delegate') return null;
        return <StewardSuggestionCapsule suggestion={suggestion} onAccept={() => onAccept()} onDismiss={onDismiss} />;
    }
    const { work, route } = suggestion.assignment;
    const prompt = suggestion.prefillText;
    if (!machineId || !project || !logId || !prompt) return null;
    return <StewardSuggestionCapsule suggestion={{
        ...suggestion, ctaLabel: t('steward.confirmRoute'),
        reason: workName(work) + ' · ' + routeLabel(route) + '\n' + suggestion.reason,
    }} onDismiss={onDismiss} onAccept={() => open({
        machineId, directory: project, project, work, route,
        dispatch: { sessionId, logId, prompt, onSent: () => onAccept(logId) },
    })} />;
}
