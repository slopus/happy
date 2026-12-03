import type { SessionComposerModeSelectorConfig } from '@/components/SessionComposerModeSelector';
import type { Session } from '@/sync/storageTypes';
import type { ConversationSwitchDraft } from '@/sync/messageStagingQueueRuntime';
export type SessionAgentComposerArgs = {
    session: Session;
    base: SessionComposerModeSelectorConfig;
    readSubmission: () => SessionAgentSubmission | Promise<SessionAgentSubmission>;
    flushDraft: () => void;
};
export type SessionAgentComposer = {
    modeSelector: SessionComposerModeSelectorConfig;
    permissionSelector?: import("@/hooks/useSessionTaskPermission").SessionTaskPermissionController;
    pendingAgent: string | null;
    sending: boolean;
    sendingAction: 'in-chat' | 'new-session' | null;
    submissionHint?: string;
    submissionSending?: boolean;
    disabled: boolean;
    submit: () => Promise<boolean>;
    submitInChat: () => Promise<boolean>;
    submitNewSession: () => Promise<boolean>;
};

export type SessionAgentSubmission = ConversationSwitchDraft & { onPreserved?: () => void | Promise<void>; onQueued?: () => void | Promise<void> };
