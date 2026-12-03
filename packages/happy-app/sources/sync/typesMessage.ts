import { AgentEvent } from "./typesRaw";
import { ToolPayloadBlobRef, AsyncQuestion, McpAppPresentationV1, McpAppResultV1 } from '@slopus/happy-wire';
import { MessageMeta } from "./typesMessageMeta";

export type ToolCall = {
    /** Immutable protocol identifier used for MCP App RPC correlation. */
    readonly callId?: string;
    name: string;
    state: 'running' | 'completed' | 'error' | 'cancelled';
    input: any;
    inputBlob?: ToolPayloadBlobRef;
    outputBlob?: ToolPayloadBlobRef;
    createdAt: number;
    startedAt: number | null;
    completedAt: number | null;
    description: string | null;
    result?: any;
    failure?: {
        code?: string;
        summary: string;
        detail?: string;
    };
    cancellationReason?: string;
    permission?: {
        id: string;
        status: 'pending' | 'approved' | 'denied' | 'canceled';
        reason?: string;
        mode?: string;
        allowedTools?: string[];
        decision?: 'approved' | 'approved_for_session' | 'denied' | 'abort';
        date?: number;
    };
    mcpApp?: McpAppPresentationV1;
    mcpAppResult?: McpAppResultV1;
}

// Flattened message types - each message represents a single block
export type UserTextMessage = {
    kind: 'user-text';
    id: string;
    localId: string | null;
    createdAt: number;
    text: string;
    displayText?: string; // Optional text to display in UI instead of actual text
    meta?: MessageMeta;
    /**
     * Claude conversation-file `uuid` corresponding to this message. Used as
     * the rewind point when forking / duplicating a session. Optional —
     * older messages and non-Claude agents may not have one.
     */
    claudeUuid?: string;
    /**
     * Codex app-server item id corresponding to this user message. Used as
     * the rewind point when duplicating/forking Codex threads.
     */
    codexItemId?: string;
}

export type ModeSwitchMessage = {
    kind: 'agent-event';
    id: string;
    createdAt: number;
    event: AgentEvent;
    meta?: MessageMeta;
}

export type AgentTextMessage = {
    kind: 'agent-text';
    id: string;
    localId: string | null;
    createdAt: number;
    text: string;
    isThinking?: boolean;
    asyncQuestion?: { id: string; questions: AsyncQuestion[] };
    /** Root provider identity used only to reconcile transient text previews. */
    streamKey?: { turnId: string; itemId?: string };
    meta?: MessageMeta;
}

export type ToolCallMessage = {
    kind: 'tool-call';
    id: string;
    localId: string | null;
    createdAt: number;
    tool: ToolCall;
    children: Message[];
    meta?: MessageMeta;
}

export type Message = UserTextMessage | AgentTextMessage | ToolCallMessage | ModeSwitchMessage;
