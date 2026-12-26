/**
 * Prompt refusals
 *
 * An ACP agent answers a `session/prompt` it won't take with a JSON-RPC error
 * (the SDK's RequestError, a numeric `code`), for instance agy while the
 * running prompt waits on a permission answer. The agent is still up and the
 * running prompt goes on, unlike a failed transport or a dead process (Node
 * system errors carry string codes such as 'EPIPE').
 *
 * Kept apart from AcpBackend so the runner's tests, which replace that module,
 * still get the real check.
 */

/** True when the agent itself answered the prompt request with an error. */
export function isPromptRefusal(error: unknown): boolean {
  return typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'number';
}
