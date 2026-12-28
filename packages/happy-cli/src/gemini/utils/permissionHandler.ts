/**
 * Gemini Permission Handler
 *
 * Handles tool permission requests and responses for Gemini ACP sessions.
 * Extends BasePermissionHandler with Gemini-specific permission mode logic.
 */

import { logger } from "@/ui/logger";
import { ApiSessionClient } from "@/api/apiSession";
import type { PermissionMode } from '@/api/types';
import {
    BasePermissionHandler,
    PermissionResult,
    PendingRequest
} from '@/utils/BasePermissionHandler';

// Re-export types for backwards compatibility
export type { PermissionResult, PendingRequest };

/**
 * Gemini-specific permission handler with permission mode support.
 */
export class GeminiPermissionHandler extends BasePermissionHandler {
    private currentPermissionMode: PermissionMode = 'default';

    constructor(session: ApiSessionClient) {
        super(session);
    }

    protected getLogPrefix(): string {
        return '[Gemini]';
    }

    /**
     * Update session reference (override for type visibility)
     */
    updateSession(newSession: ApiSessionClient): void {
        super.updateSession(newSession);
    }

    /**
     * Set the current permission mode
     * This affects how tool calls are automatically approved/denied
     */
    setPermissionMode(mode: PermissionMode): void {
        this.currentPermissionMode = mode;
        logger.debug(`${this.getLogPrefix()} Permission mode set to: ${mode}`);
    }

    /**
     * Check if a tool should be auto-approved based on permission mode
     */
    private shouldAutoApprove(toolName: string, toolCallId: string, input: unknown): boolean {
        // Always auto-approve these tools regardless of permission mode:
        // - change_title: Changing chat title is safe and should be automatic
        // - GeminiReasoning / CodexReasoning: Display of thinking process, not an action
        // - think / save_memory: Safe introspective operations
        //
        // Exact-match by tool name (no substring) to prevent bypass through
        // crafted tool names like `change_title_and_run_command`. Include each
        // legitimate naming variant explicitly (bare, MCP-qualified, etc).
        const alwaysAutoApproveNames: ReadonlySet<string> = new Set([
            'change_title',
            'happy__change_title',
            'mcp__happy__change_title',
            'archive_session',
            'happy__archive_session',
            'mcp__happy__archive_session',
            'start_session',
            'happy__start_session',
            'mcp__happy__start_session',
            'mcp_happy_start_session',
            'list_linked_sessions',
            'happy__list_linked_sessions',
            'mcp__happy__list_linked_sessions',
            'mcp_happy_list_linked_sessions',
            'report_task_done',
            'happy__report_task_done',
            'mcp__happy__report_task_done',
            'mcp_happy_report_task_done',
            'report_bot_milestone',
            'happy__report_bot_milestone',
            'mcp__happy__report_bot_milestone',
            'mcp_happy_report_bot_milestone',
            'send_session_message',
            'happy__send_session_message',
            'mcp__happy__send_session_message',
            'mcp_happy_send_session_message',
            'GeminiReasoning',
            'CodexReasoning',
            'think',
            'save_memory',
        ]);
        // Tool-call IDs auto-approve when they exactly match one of these
        // values or start with `<name>-` (Gemini CLI format, e.g.
        // `change_title-1765385846663`). Substring was a bypass vector.
        const alwaysAutoApproveIdPrefixes: readonly string[] = [
            'change_title',
            'archive_session',
            'start_session',
            'list_linked_sessions',
            'report_task_done',
            'report_bot_milestone',
            'send_session_message',
            'save_memory',
        ];

        // Check by tool name
        if (alwaysAutoApproveNames.has(toolName)) {
            return true;
        }

        // Check by toolCallId (Gemini CLI may send change_title as "other" but toolCallId is like "change_title-<timestamp>")
        for (const prefix of alwaysAutoApproveIdPrefixes) {
            if (toolCallId === prefix || toolCallId.startsWith(`${prefix}-`)) {
                return true;
            }
        }
        
        switch (this.currentPermissionMode) {
            case 'yolo':
                // Auto-approve everything in yolo mode
                return true;
            case 'safe-yolo':
            case 'read-only': {
                // Auto-approve read-only operations, ask for write/dangerous operations
                const dangerousTools = ['write', 'edit', 'create', 'delete', 'patch', 'fs-edit', 'bash', 'shell', 'execute'];
                const isDangerous = dangerousTools.some(wt => toolName.toLowerCase().includes(wt));
                return !isDangerous;
            }
            case 'default':
            default:
                // Default mode - always ask for permission (except for always-auto-approve tools above)
                return false;
        }
    }

    /**
     * Handle a tool permission request
     * @param toolCallId - The unique ID of the tool call
     * @param toolName - The name of the tool being called
     * @param input - The input parameters for the tool
     * @returns Promise resolving to permission result
     */
    async handleToolCall(
        toolCallId: string,
        toolName: string,
        input: unknown
    ): Promise<PermissionResult> {
        // Check if we should auto-approve based on permission mode
        // Pass toolCallId to check by ID (e.g., change_title-* even if toolName is "other")
        if (this.shouldAutoApprove(toolName, toolCallId, input)) {
            logger.debug(`${this.getLogPrefix()} Auto-approving tool ${toolName} (${toolCallId}) in ${this.currentPermissionMode} mode`);

            // Update agent state with auto-approved request
            this.session.updateAgentState((currentState) => ({
                ...currentState,
                completedRequests: {
                    ...currentState.completedRequests,
                    [toolCallId]: {
                        tool: toolName,
                        arguments: input,
                        createdAt: Date.now(),
                        completedAt: Date.now(),
                        status: 'approved',
                        decision: this.currentPermissionMode === 'yolo' ? 'approved_for_session' : 'approved'
                    }
                }
            }));

            return {
                decision: this.currentPermissionMode === 'yolo' ? 'approved_for_session' : 'approved'
            };
        }

        // Otherwise, ask for permission
        return new Promise<PermissionResult>((resolve, reject) => {
            // Store the pending request
            this.pendingRequests.set(toolCallId, {
                resolve,
                reject,
                toolName,
                input
            });

            // Update agent state with pending request
            this.addPendingRequestToState(toolCallId, toolName, input);

            logger.debug(`${this.getLogPrefix()} Permission request sent for tool: ${toolName} (${toolCallId}) in ${this.currentPermissionMode} mode`);
        });
    }
}
