import { logger } from "@/ui/logger";
import { claudeLocal, ExitCodeError } from "./claudeLocal";
import { Session } from "./session";
import { Future } from "@/utils/future";
import { createSessionScanner } from "./utils/sessionScanner";
import type { SaycodePromptBlockOverrides } from "@/prompt/promptProvenance";
import { MandatorySandboxError } from '@/sandbox/sandboxPolicy';
import { SETUP_TOKEN_BINDING_ENV, sharedMachineSetupTokenAuthority } from '@/daemon/sessionEnv';
import { requestSetupTokenStart } from '@/daemon/controlClient';
import { waitForSetupTokenStart } from './setupTokenStartBudget';
import { describeClaudeLaunchFailure } from './utils/launchFailureMessage';
import { TERMINAL_CONTINUE_PROMPT, terminalAccountSwitchingFor } from './terminalAttach/terminalAccountSwitching';
import { trustFolderForNativeScreen } from './terminalAttach/folderTrust';

export type LauncherResult = { type: 'switch' } | { type: 'exit', code: number };

export async function claudeLocalLauncher(
    session: Session,
    options: {
        saycodeSystemPromptEnabled?: boolean
        saycodePromptBlocks?: SaycodePromptBlockOverrides
    } = {},
): Promise<LauncherResult> {

    let scannerMessageChain = Promise.resolve();

    // Saycode Desktop specs/terminal-native-agent R16: on a native screen lent to `scode`, an account change (a refused
    // request, the member's pick in the app) restarts that screen on the same conversation under the account now bound,
    // continuing a refused request as the app conversation does.
    let launchAbort = new AbortController();
    let continuePrompt: string | undefined;
    const accounts = session.terminalAttach ? terminalAccountSwitchingFor(session, (move) => {
        session.terminalAttach?.notice(move.notice);
        session.client.setClaudeRuntimeAccount(process.env[SETUP_TOKEN_BINDING_ENV]);
        continuePrompt = move.continueRefused ? TERMINAL_CONTINUE_PROMPT : undefined;
        launchAbort.abort();
    }, (line) => session.terminalAttach?.say(line)) : null;

    // Create scanner
    const scanner = await createSessionScanner({
        // Saycode Desktop specs/terminal-native-agent R10: a screen lent again resumes the recorded conversation, which the app already has.
        // Left to learn its id from the start hook, the scanner would send that whole history as new messages.
        sessionId: session.sessionId ?? (session.terminalAttach ? session.client.getMetadata()?.claudeSessionId ?? null : null),
        workingDirectory: session.path,
        // Saycode Desktop specs/terminal-native-agent: Claude Code writes the transcript only with the person's first request,
        // however long they wait. The screen lent to `scode` keeps waiting for it while it runs (the scanner ends with it).
        missingFileTimeoutMs: session.terminalAttach ? Number.POSITIVE_INFINITY : undefined,
        onMessage: (message) => { 
            accounts?.observe(message);
            // Block SDK summary messages - we generate our own
            if (message.type !== 'summary') {
                scannerMessageChain = scannerMessageChain.then(async () => {
                    try {
                        await session.client.sendClaudeSessionMessageFromLocalTranscript(message);
                    } catch (error) {
                        logger.debug('[local]: failed to send Claude transcript message', error);
                    }
                    // Saycode Desktop specs/terminal-native-agent: the screen lent to `scode` gives no SDK result. Claude Code's last
                    // record of a finished answer (`turn_duration`, after its Stop hooks) ends the app's turn once it reached the app.
                    if (session.terminalAttach && message.type === 'system' && (message as { subtype?: unknown }).subtype === 'turn_duration') {
                        session.client.closeClaudeSessionTurn('completed');
                    }
                });
            }
        }
    });
    
    // Register callback to notify scanner when session ID is found via hook
    // This is important for --continue/--resume where session ID is not known upfront
    const scannerSessionCallback = (sessionId: string) => {
        scanner.onNewSession(sessionId);
    };
    session.addSessionFoundCallback(scannerSessionCallback);


    // Handle abort
    let exitReason: LauncherResult | null = null;
    let switchRequested = false;
    const processAbortController = new AbortController();
    let exutFuture = new Future<void>();
    try {
        async function abort() {

            // Send abort signal
            if (!processAbortController.signal.aborted) {
                processAbortController.abort();
            }

            // Await full exit
            await exutFuture.promise;
        }

        async function doAbort() {
            logger.debug('[local]: doAbort');
            session.onAbort();

            // Switching to remote mode
            if (!exitReason) {
                exitReason = { type: 'switch' };
            }

            session.client.closeClaudeSessionTurn('cancelled');

            // Reset sent messages
            session.queue.reset();

            // Abort
            await abort();
        }

        async function doSwitch() {
            logger.debug('[local]: doSwitch');
            switchRequested = true;
            if (!processAbortController.signal.aborted) {
                processAbortController.abort();
            }
        }

        // When to abort
        session.client.setInputMode?.('local');
        session.client.rpcHandlerManager.registerHandler('abort', doAbort); // Abort current process, clean queue and switch to remote mode
        session.client.rpcHandlerManager.registerHandler('switch', doSwitch); // When user wants to switch to remote mode
        if (accounts) session.client.rpcHandlerManager.registerHandler('personal-claude-fallback', accounts.rpc);
        session.queue.setOnMessage((_message: string, _mode) => {
            // Remote messages request control from the app. Stop local Claude
            // so queued app messages can be picked up by remote mode now.
            void doSwitch();
        });

        // Exit if there are messages in the queue
        if (session.queue.size() > 0) {
            return { type: 'switch' };
        }

        // Saycode Desktop specs/terminal-native-agent: while the terminal's Claude screen is up a person holds the workspace
        // (an automation's drain waits); each end of it is the exit evidence that later frees the workspace.
        let screenRunning = false;
        const screenEnded = (clean: boolean) => {
            screenRunning = false;
            session.standaloneDrain?.setNativeScreen(false);
            if (session.standaloneDrain?.workspaceExitObservation !== true) return;
            const previous = session.automationContextExitEvidence;
            session.automationContextExitEvidence = {
                foregroundDrained: previous?.foregroundDrained ?? true,
                backgroundDrained: previous?.backgroundDrained ?? true,
                providerExitedCleanly: (previous?.providerExitedCleanly ?? true) && clean,
            };
        };

        /** The account changed under this launch, and nothing asked the run to end or switch meanwhile. */
        const relaunchWanted = () => launchAbort.signal.aborted && !exitReason && !switchRequested && !processAbortController.signal.aborted;

        // Handle session start
        const handleSessionStart = (sessionId: string) => {
            session.onSessionFound(sessionId);
            scanner.onNewSession(sessionId);
        }

        // Run local mode
        while (true) {
            // If we already have an exit reason, return it
            if (exitReason) {
                return exitReason;
            }

            // Launch
            logger.debug('[local]: launch');
            launchAbort = new AbortController();
            // Recomputed per launch: the organization ceiling may have changed since the last one (R10.10).
            const orgLaunch = session.orgRequirements?.localLaunchArgs(session.claudeArgs);
            try {
                const binding = process.env.HAPPY_AI_AUTH_SOURCE === 'personal-subscription' ? undefined : process.env[SETUP_TOKEN_BINDING_ENV] ?? sharedMachineSetupTokenAuthority(process.env);
                if (binding && !await waitForSetupTokenStart({
                    signal: processAbortController.signal,
                    request: (requestId, signal) => requestSetupTokenStart(session.client.sessionId, binding, requestId, signal),
                    notify: () => session.client.sendSessionEvent({ type: 'message', message: '조직 AI 계정의 실행 허가를 기다리고 있습니다.' }),
                })) { exitReason ??= { type: 'switch' }; break; }
                // The account changed while this launch waited for its start: ask again for the one now bound.
                if (launchAbort.signal.aborted) continue;
                const initialPrompt = continuePrompt;
                continuePrompt = undefined;
                // Saycode Desktop specs/terminal-native-agent: the person allowed this folder in Saycode, so the screen does not ask
                // Claude Code's "trust this folder?" again (a sandboxed screen cannot record its own answer).
                if (session.terminalAttach) trustFolderForNativeScreen({ cwd: session.path, env: { ...process.env, ...session.claudeEnvVars } });
                session.standaloneDrain?.setNativeScreen(true);
                screenRunning = true;
                await claudeLocal({
                    path: session.path,
                    sessionId: session.sessionId,
                    onSessionFound: handleSessionStart,
                    onThinkingChange: session.onThinkingChange,
                    abort: AbortSignal.any([processAbortController.signal, launchAbort.signal]),
                    claudeEnvVars: session.claudeEnvVars,
                    claudeArgs: orgLaunch ? orgLaunch.args : session.claudeArgs,
                    ...(orgLaunch && !orgLaunch.allowBypass ? { allowBypass: false } : {}),
                    mcpServers: session.mcpServers,
                    allowedTools: session.allowedTools,
                    saycodeSystemPromptEnabled: options.saycodeSystemPromptEnabled,
                    saycodePromptBlocks: options.saycodePromptBlocks,
                    hookSettingsPath: session.hookSettingsPath,
                    sandboxConfig: session.sandboxConfig,
                    sandboxPolicyMode: session.sandboxPolicyMode,
                    ...(session.terminalAttach ? { ptyHost: session.terminalAttach } : {}),
                    ...(initialPrompt ? { initialPrompt } : {}),
                });

                screenEnded(true);

                // Consume one-time Claude flags after spawn
                // For example we don't want to pass --resume flag after first spawn
                session.consumeOneTimeFlags();
                if (relaunchWanted()) continue;

                // Normal exit
                if (!exitReason) {
                    session.client.closeClaudeSessionTurn('completed');
                    exitReason = (switchRequested || session.queue.size() > 0)
                        ? { type: 'switch' }
                        : { type: 'exit', code: 0 };
                    break;
                }
            } catch (e) {
                logger.debug('[local]: launch error', e);
                if (screenRunning) screenEnded(false);
                // The screen was ended to restart it on another account: its exit is expected.
                if (relaunchWanted()) { session.consumeOneTimeFlags(); continue; }
                if (e instanceof Error && /^(CAPACITY_|SETUP_TOKEN_START_)/.test(e.message)) {
                    session.client.sendSessionEvent({ type: 'message', message: describeClaudeLaunchFailure(e) });
                    session.client.closeClaudeSessionTurn('failed');
                    exitReason = { type: 'switch' };
                    break;
                }
                // 격리 필수 머신의 거절은 재시도 대상이 아니다. 아래 일반 오류
                // 경로는 `continue` 로 다시 띄우므로, 여기서 끊지 않으면 격리를
                // 세울 수 없는 머신에서 무한 재기동이 된다.
                if (e instanceof MandatorySandboxError) {
                    session.client.sendSessionEvent({ type: 'message', message: e.message });
                    session.client.closeClaudeSessionTurn('failed');
                    exitReason = { type: 'exit', code: 1 };
                    break;
                }
                // If Claude exited with non-zero exit code, propagate it
                if (e instanceof ExitCodeError) {
                    if (exitReason) {
                        break; // preserve existing exit reason (e.g. switch intent) — SIGTERM is expected
                    }
                    if (switchRequested || session.queue.size() > 0) {
                        session.client.closeClaudeSessionTurn('failed');
                        exitReason = { type: 'switch' };
                        break;
                    }
                    session.client.closeClaudeSessionTurn('failed');
                    exitReason = { type: 'exit', code: e.exitCode };
                    break;
                }
                if (!exitReason) {
                    session.client.sendSessionEvent({ type: 'message', message: 'Process exited unexpectedly' });
                    continue;
                } else {
                    break;
                }
            }
            logger.debug('[local]: launch done');
        }
    } finally {

        // Resolve future
        exutFuture.resolve(undefined);

        // Set handlers to no-op
        session.client.rpcHandlerManager.registerHandler('abort', async () => { });
        session.client.rpcHandlerManager.registerHandler('switch', async () => { });
        if (accounts) {
            session.client.rpcHandlerManager.registerHandler('personal-claude-fallback', async () => ({ version: 1, supported: false }));
            accounts.dispose();
        }
        session.queue.setOnMessage(null);
        
        // Remove session found callback
        session.removeSessionFoundCallback(scannerSessionCallback);

        // Cleanup
        await scanner.cleanup();
        await scannerMessageChain;
    }

    // Return
    return exitReason || { type: 'exit', code: 0 };
}
