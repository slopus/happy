export class SessionRequestError extends Error {
    constructor(
        readonly kind: 'network' | 'timeout' | 'http' | 'invalid-response',
        readonly status?: number,
    ) {
        // Never retain URLs, response bodies, or credentials in diagnostics.
        super(`Session request failed: ${kind}${status === undefined ? '' : ` (${status})`}`);
        this.name = 'SessionRequestError';
    }

    get retryable(): boolean {
        return this.kind === 'network' || this.kind === 'timeout'
            || (this.kind === 'http' && (this.status === 408 || this.status === 429
                || (this.status !== undefined && this.status >= 500 && this.status <= 599)));
    }
}
