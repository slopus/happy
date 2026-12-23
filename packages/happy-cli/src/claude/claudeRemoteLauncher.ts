import { nativeLaunchPolicy } from '@/daemon/appDelegation/nativeLaunchPolicy';
import { getActiveBotSkillIsolationConfig } from '@/daemon/steward/botSkillIsolation';
import { render } from "ink";
import { Session } from "./session";
import { MessageBuffer } from "@/ui/ink/messageBuffer";
import { RemoteModeDisplay } from "@/ui/ink/RemoteModeDisplay";
import React from "react";
import { claudeRemote } from "./claudeRemote";
import { PermissionHandler } from "./utils/permissionHandler";
import { Future } from "@/utils/future";
import { SDKAssistantMessage, SDKMessage, SDKUserMessage } from "./sdk";
import { formatClaudeMessageForInk } from "@/ui/messageFormatterInk";
import { logger } from "@/ui/logger";
import { SDKToLogConverter } from "./utils/sdkToLogConverter";
import { EnhancedMode } from "./loop";
import { RawJSONLines } from "@/claude/types";
import { OutgoingMessageQueue } from "./utils/OutgoingMessageQueue";
import { getToolName } from "./utils/getToolName";
import { getAskUserQuestionToolCallIds } from "./utils/questionNotification";
import { cleanupStdinAfterInk } from "@/utils/terminalStdinCleanup";
import type { MessageParam, ContentBlockParam } from '@anthropic-ai/sdk/resources';
import { isMediaAttachment, type MediaAttachment, type PendingAttachment } from '@/utils/MessageQueue2';
import { cleanupAllStagedMediaAttachments, cleanupMediaAttachments, formatMediaAttachmentNotice } from '@/api/mediaAttachment';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { configuration } from '@/configuration';
import { markClaudeModelConnection } from './modelCatalog';
import { notifyDaemonSessionTurnCompleted, notifyDaemonSessionTurnFailed } from '@/daemon/controlClient';
import { classifyAutoResumeError } from '@slopus/happy-wire';

interface PermissionsField {
    date: number;
    result: 'approved' | 'denied';
    mode?: 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan';
    allowedTools?: string[];
}

export async function claudeRemoteLauncher(session: Session, onProcessorReady?: () => void): Promise<'switch' | 'exit'> {
    logger.debug('[claudeRemoteLauncher] Starting remote launcher');

    // Check if we have a TTY for UI rendering
    const hasTTY = process.stdout.isTTY && process.stdin.isTTY;
    logger.debug(`[claudeRemoteLauncher] TTY available: ${hasTTY}`);

    // Configure terminal
    let messageBuffer = new MessageBuffer();
    let inkInstance: any = null;

    if (hasTTY) {
        console.clear();
        inkInstance = render(React.createElement(RemoteModeDisplay, {
            messageBuffer,
            logPath: process.env.DEBUG ? session.logPath : undefined,
            onExit: async () => {
                // Exit the entire client
                logger.debug('[remote]: Exiting client via Ctrl-C');
                if (!exitReason) {
                    exitReason = 'exit';
                }
                await abort();
            },
            onSwitchToLocal: () => {
                // Switch to local mode
                logger.debug('[remote]: Switching to local mode via double space');
                doSwitch();
            }
        }), {
            exitOnCtrlC: false,
            patchConsole: false
        });
    }

    if (hasTTY) {
        process.stdin.resume();
        if (process.stdin.isTTY) {
            process.stdin.setRawMode(true);
        }
        process.stdin.setEncoding("utf8");
    }

    // Handle abort
    let exitReason: 'switch' | 'exit' | null = null;
    let abortController: AbortController | null = null;
    let abortFuture: Future<void> | null = null;
    let mediaAwaitingCleanup: MediaAttachment[] = [];

    async function abort() {
        if (abortController && !abortController.signal.aborted) {
            abortController.abort();
        }
        await abortFuture?.promise;
    }

    async function doAbort() {
        logger.debug('[remote]: doAbort');
        session.onAbort();
        await abort();
    }

    async function doSwitch() {
        if (nativeLaunchPolicy()) throw new Error('Application sessions require the bound remote processor');
        if (getActiveBotSkillIsolationConfig()) throw new Error('Skill-isolated Bot sessions require the bound remote processor');
        logger.debug('[remote]: doSwitch');
        if (!exitReason) {
            exitReason = 'switch';
        }
        await abort();
    }

    // When to abort
    session.client.rpcHandlerManager.registerHandler('abort', doAbort); // When abort clicked
    session.client.rpcHandlerManager.registerHandler('switch', doSwitch); // When switch clicked
    // Removed catch-all stdin handler - now handled by RemoteModeDisplay keyboard handlers

    // Create permission handler
    const permissionHandler = new PermissionHandler(session);

    // Drop any permission requests left over in agent state from a
    // previous CLI process that died while a tool prompt was open. The
    // in-memory pendingRequests map is fresh and empty, but the server
    // still has `requests: { [id]: {...} }` and the app shows a spinner
    // + "Permission required" banner that no click can clear — the
    // previous process is gone and the new one has no record of the id.
    // reset() moves any stale entries to completedRequests with status
    // 'canceled' so the UI reflects what actually happened.
    permissionHandler.reset('Previous CLI process exited before responding');

    // Create outgoing message queue
    const messageQueue = new OutgoingMessageQueue(
        (logMessage) => session.client.sendClaudeSessionMessage(logMessage)
    );

    // Set up callback to release delayed messages when permission is requested
    permissionHandler.setOnPermissionRequest((toolCallId: string) => {
        messageQueue.releaseToolCall(toolCallId);
    });

    // Create SDK to Log converter (pass responses from permissions)
    const sdkToLogConverter = new SDKToLogConverter({
        sessionId: session.sessionId || 'unknown',
        cwd: session.path,
        version: process.env.npm_package_version
    }, permissionHandler.getResponses());


    // Handle messages
    let ongoingToolCalls = new Map<string, { parentToolCallId: string | null }>();
    let notifiedQuestionToolCalls = new Set<string>();

    function onMessage(message: SDKMessage) {

        // Write to message log
        formatClaudeMessageForInk(message, messageBuffer);

        // Track active tool calls
        if (message.type === 'assistant') {
            let umessage = message as SDKAssistantMessage;
            if (umessage.message.content && Array.isArray(umessage.message.content)) {
                for (let c of umessage.message.content) {
                    if (c.type === 'tool_use') {
                        logger.debug('[remote]: detected tool use ' + c.id! + ' parent: ' + umessage.parent_tool_use_id);
                        ongoingToolCalls.set(c.id!, { parentToolCallId: umessage.parent_tool_use_id ?? null });
                    }
                }
            }
        }

        // Notify once when Claude asks the user a native clarifying question
        for (const toolCallId of getAskUserQuestionToolCallIds(message)) {
            if (notifiedQuestionToolCalls.has(toolCallId)) {
                continue;
            }
            notifiedQuestionToolCalls.add(toolCallId);
            session.api.push().sendSessionNotification({
                kind: 'question',
                metadata: session.client.getMetadata(),
                data: {
                    sessionId: session.client.sessionId,
                    tool: 'AskUserQuestion',
                    toolCallId,
                    type: 'question_request',
                    provider: 'claude',
                }
            });
        }

        if (message.type === 'user') {
            let umessage = message as SDKUserMessage;
            if (umessage.message.content && Array.isArray(umessage.message.content)) {
                for (let c of umessage.message.content) {
                    if (c.type === 'tool_result' && c.tool_use_id) {
                        ongoingToolCalls.delete(c.tool_use_id);

                        // When tool result received, release any delayed messages for this tool call
                        messageQueue.releaseToolCall(c.tool_use_id);
                    }
                }
            }
        }

        // Convert SDK message to log format and send to client
        const logMessage = sdkToLogConverter.convert(message);
        if (logMessage) {
            // Add permissions field to tool result content
            if (logMessage.type === 'user' && logMessage.message?.content) {
                const content = Array.isArray(logMessage.message.content)
                    ? logMessage.message.content
                    : [];

                // Modify the content array to add permissions to each tool_result
                for (let i = 0; i < content.length; i++) {
                    const c = content[i];
                    if (c.type === 'tool_result' && c.tool_use_id) {
                        const responses = permissionHandler.getResponses();
                        const response = responses.get(c.tool_use_id);

                        if (response) {
                            const permissions: PermissionsField = {
                                date: response.receivedAt || Date.now(),
                                result: response.approved ? 'approved' : 'denied'
                            };

                            // Add optional fields if they exist
                            if (response.mode) {
                                permissions.mode = response.mode;
                            }

                            if (response.allowTools && response.allowTools.length > 0) {
                                permissions.allowedTools = response.allowTools;
                            }

                            // Add permissions directly to the tool_result content object
                            content[i] = {
                                ...c,
                                permissions
                            };
                        }
                    }
                }
            }

            // Queue message with optional delay for tool calls
            if (logMessage.type === 'assistant' && message.type === 'assistant') {
                const assistantMsg = message as SDKAssistantMessage;
                const toolCallIds: string[] = [];

                if (assistantMsg.message.content && Array.isArray(assistantMsg.message.content)) {
                    for (const block of assistantMsg.message.content) {
                        if (block.type === 'tool_use' && block.id) {
                            toolCallIds.push(block.id);
                        }
                    }
                }

                if (toolCallIds.length > 0) {
                    // Check if this is a sidechain tool call (has parent_tool_use_id)
                    const isSidechain = assistantMsg.parent_tool_use_id !== undefined;

                    if (!isSidechain) {
                        // Top-level tool call - queue with delay
                        messageQueue.enqueue(logMessage, {
                            delay: 250,
                            toolCallIds
                        });
                        return; // Don't queue again below
                    }
                }
            }

            // Queue all other messages immediately (no delay)
            messageQueue.enqueue(logMessage);
        }

        // Insert a fake message to start the sidechain
        if (message.type === 'assistant') {
            let umessage = message as SDKAssistantMessage;
            if (umessage.message.content && Array.isArray(umessage.message.content)) {
                for (let c of umessage.message.content) {
                    if (c.type === 'tool_use' && c.name === 'Task' && c.input && typeof (c.input as any).prompt === 'string') {
                        const logMessage2 = sdkToLogConverter.convertSidechainUserMessage(c.id!, (c.input as any).prompt);
                        if (logMessage2) {
                            messageQueue.enqueue(logMessage2);
                        }
                    }
                }
            }
        }
    }

    type QueuedClaudeMessage = {
        message: string;
        mode: EnhancedMode;
        hash: string;
        isolate: boolean;
        attachments?: PendingAttachment[];
        localIds?: string[];
    };

    const prepareRemoteMessage = (msg: QueuedClaudeMessage): {
        message: MessageParam['content'];
        mode: EnhancedMode;
        localIds?: readonly string[];
    } => {
        session.client.acceptClaudeInput(msg.localIds ?? []);
        permissionHandler.handleModeChange(msg.mode.permissionMode);
        const attachments = msg.attachments ?? [];
        if (attachments.length === 0) {
            return { message: msg.message, mode: msg.mode, localIds: msg.localIds };
        }

        const contentBlocks: ContentBlockParam[] = [];
        const mediaItems = attachments.filter(isMediaAttachment);
        mediaAwaitingCleanup.push(...mediaItems);
        const mediaNotice = formatMediaAttachmentNotice(mediaItems);

        for (const att of attachments) {
            if (isMediaAttachment(att)) continue;

            // Archive the original before the SDK downsizes the image.
            try {
                const stamp = new Date().toISOString().replace(/[:.]/g, '-');
                const safeName = (att.name || 'attachment').replace(/[^\w.\-]+/g, '_');
                const archivePath = join(configuration.attachmentsDir, `${stamp}-${safeName}`);
                writeFileSync(archivePath, att.data);
                logger.debug(`[remote] Archived original attachment to ${archivePath} (${att.data.length} bytes)`);
            } catch (error) {
                logger.debug(`[remote] Failed to archive attachment ${att.name}: ${error}`);
            }

            const detected = detectClaudeImageMime(att.data);
            if (!detected) {
                logger.debug(`[remote] Skipping unsupported attachment (no magic-byte match): ${att.name}, claimed mimeType=${att.mimeType}`);
                continue;
            }
            contentBlocks.push({
                type: 'image',
                source: {
                    type: 'base64',
                    media_type: detected,
                    data: Buffer.from(att.data).toString('base64'),
                },
            });
        }

        const text = mediaNotice ? `${mediaNotice}\n\n${msg.message}` : msg.message;
        contentBlocks.push({ type: 'text', text });
        logger.debug(`[remote] Combined ${contentBlocks.length - 1} image block(s) + ${mediaItems.length} media path(s) with text message`);
        return { message: contentBlocks, mode: msg.mode, localIds: msg.localIds };
    };

    try {
        let pending: QueuedClaudeMessage | null = null;

        // Track session ID to detect when it actually changes
        // This prevents context loss when mode changes (permission mode, model, etc.)
        // without starting a new session. Only reset parent chain when session ID
        // actually changes (e.g., new session started or /clear command used).
        // See: https://github.com/anthropics/happy-cli/issues/143
        let previousSessionId: string | null = null;
        while (!exitReason) {
            logger.debug('[remote]: launch');
            messageBuffer.addMessage('═'.repeat(40), 'status');

            // Only reset parent chain and show "new session" message when session ID actually changes
            const isNewSession = session.sessionId !== previousSessionId;
            if (isNewSession) {
                messageBuffer.addMessage('Starting new Claude session...', 'status');
                permissionHandler.reset(); // Reset permissions before starting new session
                sdkToLogConverter.resetParentChain(); // Reset parent chain for new conversation
                logger.debug(`[remote]: New session detected (previous: ${previousSessionId}, current: ${session.sessionId})`);
            } else {
                messageBuffer.addMessage('Continuing Claude session...', 'status');
                logger.debug(`[remote]: Continuing existing session: ${session.sessionId}`);
            }

            previousSessionId = session.sessionId;
            const controller = new AbortController();
            abortController = controller;
            abortFuture = new Future<void>();
            let modeHash: string | null = null;
            let isolatedTurnActive = false;
            const scheduledDispatch: { release: (() => void) | null } = { release: null };
            let contextResetPending = false;
            try {
                const remoteResult = await claudeRemote({
                    happySessionId: session.client.sessionId,
                    sessionId: session.sessionId,
                    path: session.path,
                    allowedTools: session.allowedTools ?? [],
                    mcpServers: session.mcpServers,
                    hookSettingsPath: session.hookSettingsPath,
                    jsRuntime: session.jsRuntime,
                    canCallTool: permissionHandler.handleToolCall,
                    isAborted: (toolCallId: string) => {
                        return permissionHandler.isAborted(toolCallId);
                    },
                    nextMessage: async () => {
                        if (pending) {
                            const p = pending;
                            pending = null;
                            modeHash = p.hash;
                            isolatedTurnActive = Boolean(p.isolate);
                            if (p.mode.isScheduledRun && !scheduledDispatch.release) {
                                scheduledDispatch.release = session.client.beginScheduledTurnDispatch?.() ?? null;
                            }
                            return prepareRemoteMessage(p);
                        }

                        const msg = await session.queue.waitForMessagesAndGetAsString(controller.signal);
                        if (!msg) return null;

                        // Check if mode has changed or previous/current turn requires SDK isolation
                        if (isolatedTurnActive || (modeHash && msg.hash !== modeHash) || msg.isolate) {
                            logger.debug('[remote]: mode has changed, pending message');
                            pending = msg;
                            return null;
                        }
                        modeHash = msg.hash;
                        if (msg.mode.isScheduledRun && !scheduledDispatch.release) {
                            scheduledDispatch.release = session.client.beginScheduledTurnDispatch?.() ?? null;
                        }
                        return prepareRemoteMessage(msg);
                    },
                    onSessionFound: (sessionId) => {
                        // Update converter's session ID when new session is found
                        sdkToLogConverter.updateSessionId(sessionId);
                        session.onSessionFound(sessionId);
                    },
                    onModelConnection: (connectionKey, initialized) => {
                        session.modelCatalogConnection = connectionKey ?? null;
                        session.client.updateMetadata(current => markClaudeModelConnection(current, initialized, connectionKey));
                    },
                    onModelCatalog: (catalog) => {
                        session.client.updateMetadata(current => (current.modelsUpdatedAt ?? 0) > catalog.observedAt ? current : ({
                            ...current, models: catalog.models, modelsUpdatedAt: catalog.observedAt,
                        }));
                    },
                    onSDKMetadata: (metadata) => {
                        logger.debug('[remote] SDK metadata received, updating session:', metadata);
                        session.client.updateMetadata((currentMetadata) => ({
                            ...currentMetadata,
                            tools: metadata.tools,
                            slashCommands: metadata.slashCommands,
                            mcpServers: metadata.mcpServers,
                            skills: metadata.skills,
                        }));
                    },
                    onQueryReady: (q) => {
                        permissionHandler.setPermissionModeUpdater(async (mode) => {
                            await q.setPermissionMode(mode);
                        });
                    },
                    onProcessorReady,
                    onThinkingChange: session.onThinkingChange,
                    claudeEnvVars: session.claudeEnvVars,
                    claudeArgs: session.claudeArgs,
                    onMessage,
                    onCompletionEvent: (message: string) => {
                        logger.debug(`[remote]: Completion event: ${message}`);
                        session.client.sendSessionEvent({ type: 'message', message });
                    },
                    onSessionReset: async (localIds) => {
                        logger.debug('[remote]: Session reset');
                        contextResetPending = true;
                        await session.clearSessionId(localIds);
                        contextResetPending = false;
                    },
                    onReady: (status = 'completed', errorReason?: string) => {
                        const completedMedia = mediaAwaitingCleanup;
                        mediaAwaitingCleanup = [];
                        void cleanupMediaAttachments(completedMedia);
                        session.client.closeClaudeSessionTurn(status);
                        if (status === 'completed') {
                            void notifyDaemonSessionTurnCompleted({
                                sessionId: session.client.sessionId,
                                workerPid: process.pid,
                                updatedAt: Date.now(),
                            });
                        } else if (status === 'failed') {
                            const classified = classifyAutoResumeError(errorReason || 'Claude turn ended with error');
                            void notifyDaemonSessionTurnFailed({
                                sessionId: session.client.sessionId,
                                workerPid: process.pid,
                                updatedAt: Date.now(),
                                retryable: classified.retryable,
                                errorCode: classified.errorCode,
                                reason: classified.reason,
                            });
                        }
                        if (status === 'completed' && !pending && session.queue.size() === 0) {
                            session.api.push().sendSessionNotification({
                                kind: 'done',
                                metadata: session.client.getMetadata(),
                                data: {
                                    sessionId: session.client.sessionId,
                                    type: 'ready',
                                    provider: 'claude',
                                }
                            });
                        }
                    },
                    signal: abortController.signal,
                });
                
                // Consume one-time Claude flags after spawn
                session.consumeOneTimeFlags();
                
                if (!exitReason && abortController.signal.aborted) {
                    session.client.closeClaudeSessionTurn('cancelled');
                    session.client.sendSessionEvent({ type: 'message', message: 'Aborted by user' });
                }
            } catch (e) {
                logger.debug('[remote]: launch error', e);
                // A rejected reset must not let the next queued prompt resume the
                // conversation whose boundary could not be saved.
                if (contextResetPending) throw e;
                if (!exitReason) {
                    session.client.closeClaudeSessionTurn('failed');
                    const classified = classifyAutoResumeError(e instanceof Error ? e.message : String(e));
                    void notifyDaemonSessionTurnFailed({
                        sessionId: session.client.sessionId,
                        workerPid: process.pid,
                        updatedAt: Date.now(),
                        retryable: classified.retryable,
                        errorCode: classified.errorCode,
                        reason: classified.reason,
                    });
                    session.client.sendSessionEvent({ type: 'message', message: 'Process exited unexpectedly' });
                    continue;
                }
            } finally {

                logger.debug('[remote]: launch finally');
                await cleanupMediaAttachments(mediaAwaitingCleanup);
                mediaAwaitingCleanup = [];

                // Terminate all ongoing tool calls
                for (let [toolCallId, { parentToolCallId }] of ongoingToolCalls) {
                    const converted = sdkToLogConverter.generateInterruptedToolResult(toolCallId, parentToolCallId);
                    if (converted) {
                        logger.debug('[remote]: terminating tool call ' + toolCallId + ' parent: ' + parentToolCallId);
                        session.client.sendClaudeSessionMessage(converted);
                    }
                }
                ongoingToolCalls.clear();

                // Flush any remaining messages in the queue
                logger.debug('[remote]: flushing message queue');
                await messageQueue.flush();
                messageQueue.destroy();
                logger.debug('[remote]: message queue flushed');

                // Reset abort controller and future
                abortController = null;
                abortFuture?.resolve(undefined);
                abortFuture = null;
                logger.debug('[remote]: launch done');
                permissionHandler.reset();
                modeHash = null;
                isolatedTurnActive = false;
                scheduledDispatch.release?.();
                scheduledDispatch.release = null;
            }
        }
    } finally {

        await cleanupAllStagedMediaAttachments();

        // Clean up permission handler
        permissionHandler.reset();

        // Reset Terminal
        const t0 = Date.now();
        logger.debug(`[remote]: cleanup begin exitReason=${exitReason} hasInk=${!!inkInstance} rawMode=${(process.stdin as any).isRaw}`);
        if (inkInstance) {
            inkInstance.unmount();
        }
        logger.debug(`[remote]: ink.unmount() done +${Date.now() - t0}ms rawMode=${(process.stdin as any).isRaw}`);

        // Drain any keystrokes that landed in stdin while Ink owned it (e.g.
        // extra spaces from the double-space switch confirmation, or anything
        // typed before the user perceives that the switch has completed) so
        // they don't leak into the next interactive child process when local
        // mode takes stdin back via stdio: 'inherit'. Raw mode stays on for
        // the whole window so the kernel does not echo any in-flight bytes
        // at whatever screen position Ink last left the cursor.
        await cleanupStdinAfterInk({
            stdin: process.stdin,
            drainMs: 150,
            onDebug: (event) => {
                logger.debug(`[remote]: stdin drain ${event.bytes}B / ${event.chunks} chunk(s) +${Date.now() - t0}ms`);
            },
        });
        logger.debug(`[remote]: cleanup done +${Date.now() - t0}ms rawMode=${(process.stdin as any).isRaw}`);
        messageBuffer.clear();

        // Resolve abort future
        if (abortFuture) { // Just in case of error
            abortFuture.resolve(undefined);
        }
    }

    return exitReason || 'exit';
}

/**
 * Detect the image media type Claude accepts from the decrypted blob's
 * magic-byte header. The wire-supplied mimeType is unreliable (iOS picker
 * reports things like "image/heic" or no value at all), and the Anthropic
 * API enforces a strict enum on `image.source.base64.media_type`. Returning
 * null when the bytes don't match a supported format causes the caller to
 * drop the attachment instead of shipping an invalid request that the API
 * rejects with HTTP 400.
 */
function detectClaudeImageMime(bytes: Uint8Array): 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp' | null {
    if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) {
        return 'image/png';
    }
    if (bytes.length >= 3 && bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) {
        return 'image/jpeg';
    }
    if (bytes.length >= 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
        return 'image/gif';
    }
    if (
        bytes.length >= 12 &&
        bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    ) {
        return 'image/webp';
    }
    return null;
}
