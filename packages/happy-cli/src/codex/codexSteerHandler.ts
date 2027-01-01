import type { TurnInputEvidence } from '@/api/turnInputEvidence';
import { createEnvelope, type SessionEnvelope } from '@slopus/happy-wire';
import { refuseInputControlled } from '@/inputControl/report';

type CodexSteerRpcResult = { success: true } | { success: false; error: string };
type CodexSteerRpcHandler = (params: Record<string, unknown>) => Promise<CodexSteerRpcResult>;

type CodexSteerHandlerInput = {
    client: {
        steerTurn(text: string): Promise<void>;
    };
    protocolTurnId?: () => string | null;
    session: {
        inputEvidence?: TurnInputEvidence;
        rpcHandlerManager: {
            registerHandler(method: string, handler: CodexSteerRpcHandler): void;
        };
        sendSessionProtocolMessage(envelope: SessionEnvelope): void;
    };
    onFailure(message: string): void;
    admit?: <T>(work: () => Promise<T>) => Promise<T>;
    /** A managed Cloud run: steering is refused before the turn is touched. */
    managedRun?: boolean;
};

/** Registers the `steer` RPC and returns the same handler, for other inputs that steer the turn the same way. */
export function registerCodexSteerHandler(input: CodexSteerHandlerInput): CodexSteerRpcHandler {
    const handler: CodexSteerRpcHandler = async (params) => {
        if (input.managedRun) {
            // A managed run answers exactly the prompt its envelope was admitted
            // for. Steering and setting a goal are free-text instructions that
            // reach the provider outside that admission — steering is injected
            // into the turn already running, and a goal is carried into every turn
            // after it. Refused before the provider or the queue is touched;
            // clearing a goal removes an instruction rather than adding one, so it
            // stays. Permission answers are bound to a request this run is already
            // waiting on and are untouched.
            return { success: false, error: 'A managed run cannot be steered' };
        }
        const text = typeof params?.text === 'string' ? params.text : '';
        if (!text.trim()) {
            return { success: false, error: 'Steer text is required' };
        }
        // The organization's input control judges a steer like a turn (aplus-dev-studio-desktop specs/org-input-control R9).
        const blocked = refuseInputControlled(text);
        if (blocked !== null) return { success: false, error: blocked };

        try {
            const work = async () => {
                const attempt = input.session.inputEvidence?.attempt('steer', input.protocolTurnId?.() ?? null);
                try {
                    await input.client.steerTurn(text);
                    attempt?.settle('accepted');
                } catch (error) {
                    attempt?.settle('unknown');
                    throw error;
                }
                input.session.sendSessionProtocolMessage(createEnvelope('user', { t: 'text', text }));
                return { success: true as const };
            };
            return await (input.admit ? input.admit(work) : work());
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            input.onFailure(message);
            return { success: false, error: message };
        }
    };
    input.session.rpcHandlerManager.registerHandler('steer', handler);
    return handler;
}
