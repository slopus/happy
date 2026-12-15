import type { SessionComposerModeSelectorConfig } from '@/components/SessionComposerModeSelector';
import type { Session } from '@/sync/storageTypes';
import type { ConversationSwitchDraft } from '@/sync/messageStagingQueueRuntime';
export type SessionAgentComposerArgs = {
    session: Session;
    base: SessionComposerModeSelectorConfig;
    /** False when an embedded secondary pane is hidden/collapsed/inactive (V2R2-P2-5). */
    paneActive?: boolean;
    readSubmission: () => SessionAgentSubmission | Promise<SessionAgentSubmission>;
    flushDraft: () => void;
    /** Preserve the editor independently of the synthetic relay submission. */
    preserveReplyDraft?: () => void;
    /** Only supplied for the latest settled answer in the active, writable conversation. */
    replyMessage?: import('@/sync/typesMessage').AgentTextMessage;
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
    preferredCodexHandoffModel?: string;
    canSelectHandoffAgent?: (agentKey: string) => boolean;
    replyRelay?: import('@/utils/replyAgentRelay').ReplyAgentRelay;
};

export type SessionAgentSubmission = ConversationSwitchDraft & { onPreserved?: () => void | Promise<void>; onQueued?: () => void | Promise<void> };
