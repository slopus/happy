import type { SessionActionItem } from './useSessionQuickActions';

interface SessionQuickActionLabels {
    snooze?: string;
    handoffToStewardBot?: string;
    pin: string;
    unpin: string;
    details: string;
    resume: string;
    continueFresh?: string;
    continueWithAgent?: string;
    rename: string;
    regenerateTitle: string;
    fork: string;
    duplicate: string;
    copyMetadata: string;
    copyMetadataAndLogs: string;
    archive: string;
    restore: string;
    delete: string;
    select?: string;
}

interface SessionQuickActionCallbacks {
    openSnooze?: () => void;
    handoffToStewardBot?: () => void;
    togglePinSession: () => void;
    openDetails: () => void;
    resumeSession: () => void;
    continueSession?: () => void;
    continueWithAgent?: () => void;
    renameSession: () => void;
    regenerateTitle: () => void;
    forkSession: () => void;
    openDuplicateSheet: () => void;
    copySessionMetadata: () => void;
    copySessionMetadataAndLogs: () => void;
    archiveSession: () => void;
    restoreSession: () => void;
    deleteSession: () => void;
    selectSession?: () => void;
}

interface BuildSessionQuickActionItemsOptions {
    labels: SessionQuickActionLabels;
    callbacks: SessionQuickActionCallbacks;
    canHandoffToStewardBot?: boolean;
    canShowResume: boolean;
    canContinue?: boolean;
    canContinueWithAgent?: boolean;
    canRegenerateTitle: boolean;
    canFork: boolean;
    canCopySessionMetadata: boolean;
    sessionPinned: boolean;
    sessionActive: boolean;
    sessionArchived: boolean;
    canSelect?: boolean;
}

export function buildSessionQuickActionItems({
    labels,
    callbacks,
    canHandoffToStewardBot,
    canShowResume,
    canContinue,
    canContinueWithAgent,
    canRegenerateTitle,
    canFork,
    canCopySessionMetadata,
    sessionPinned,
    sessionActive,
    sessionArchived,
    canSelect,
}: BuildSessionQuickActionItemsOptions): SessionActionItem[] {
    const items: SessionActionItem[] = [];

    if (canSelect && callbacks.selectSession && labels.select) {
        items.push({ id: 'select', icon: 'checkmark-circle-outline', label: labels.select, onPress: callbacks.selectSession });
    }

    items.push({
        id: sessionPinned ? 'unpin' : 'pin',
        icon: sessionPinned ? 'pin' : 'pin-outline',
        label: sessionPinned ? labels.unpin : labels.pin,
        onPress: callbacks.togglePinSession,
    });

    if (sessionActive && callbacks.openSnooze && labels.snooze) {
        items.push({ id: 'snooze', icon: 'time-outline', label: labels.snooze, onPress: callbacks.openSnooze });
    }

    if (canHandoffToStewardBot && callbacks.handoffToStewardBot && labels.handoffToStewardBot) {
        items.push({
            id: 'handoff-steward-bot',
            icon: 'paw-outline',
            label: labels.handoffToStewardBot,
            onPress: callbacks.handoffToStewardBot,
        });
    }

    items.push(
        { id: 'details', icon: 'information-circle-outline', label: labels.details, onPress: callbacks.openDetails },
        { id: 'rename', icon: 'pencil-outline', label: labels.rename, onPress: callbacks.renameSession },
    );

    if (canRegenerateTitle) {
        items.push({ id: 'regenerate-title', icon: 'refresh-outline', label: labels.regenerateTitle, onPress: callbacks.regenerateTitle });
    }

    if (canShowResume && !sessionArchived) {
        items.push({ id: 'resume', icon: 'play-circle-outline', label: labels.resume, onPress: callbacks.resumeSession });
    }

    if (canContinue && callbacks.continueSession && labels.continueFresh) {
        items.push({ id: 'continue-fresh', icon: 'add-circle-outline', label: labels.continueFresh, onPress: callbacks.continueSession });
    }

    if (canContinueWithAgent && callbacks.continueWithAgent && labels.continueWithAgent) {
        items.push({ id: 'continue-with-agent', icon: 'swap-horizontal-outline', label: labels.continueWithAgent, onPress: callbacks.continueWithAgent });
    }

    if (canFork) {
        items.push({ id: 'fork', icon: 'git-branch-outline', label: labels.fork, onPress: callbacks.forkSession });
        items.push({ id: 'duplicate', icon: 'time-outline', label: labels.duplicate, onPress: callbacks.openDuplicateSheet });
    }

    if (canCopySessionMetadata) {
        items.push({ id: 'copy-metadata', icon: 'bug-outline', label: labels.copyMetadata, onPress: callbacks.copySessionMetadata });
        items.push({ id: 'copy-metadata-and-logs', icon: 'document-text-outline', label: labels.copyMetadataAndLogs, onPress: callbacks.copySessionMetadataAndLogs });
    }

    if (sessionActive) {
        items.push({ id: 'archive', icon: 'archive-outline', label: labels.archive, onPress: callbacks.archiveSession, destructive: true });
    } else if (sessionArchived) {
        items.push({ id: 'restore', icon: 'arrow-undo-outline', label: labels.restore, onPress: callbacks.restoreSession });
    }
    items.push({ id: 'delete', icon: 'trash-outline', label: labels.delete, onPress: callbacks.deleteSession, destructive: true });

    return items;
}
