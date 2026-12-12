const SENSITIVE_QUERY_PARAM = /(token|secret|signature|sig|key|password|auth|credential|hmac|jwt)/i;

/**
 * Scrub reusable credentials from logged request URLs, including path tokens on
 * `/v1/hooks/:taskId/:token` and credential-bearing (including percent-encoded) query parameters.
 */
export function sanitizeUrlForLogs(url: string): string {
    if (!url) return url;
    const queryIndex = url.indexOf('?');
    const rawPath = queryIndex === -1 ? url : url.slice(0, queryIndex);
    const rawQuery = queryIndex === -1 ? '' : url.slice(queryIndex + 1);
    const safePath = rawPath.replace(/(^|\/)(v1\/hooks\/[^/]+)\/[^/?#]+/i, '$1$2/[REDACTED]');
    if (!rawQuery) return safePath;
    const safeQuery = rawQuery
        .split('&')
        .map(part => {
            const eq = part.indexOf('=');
            if (eq === -1) return part;
            const rawName = part.slice(0, eq);
            let decodedName = rawName;
            try {
                decodedName = decodeURIComponent(rawName.replace(/\+/g, ' '));
            } catch {
                decodedName = rawName;
            }
            return (SENSITIVE_QUERY_PARAM.test(rawName) || SENSITIVE_QUERY_PARAM.test(decodedName))
                ? `${rawName}=[REDACTED]`
                : part;
        })
        .join('&');
    return `${safePath}?${safeQuery}`;
}
