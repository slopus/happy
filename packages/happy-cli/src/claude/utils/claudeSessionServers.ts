/** Build per-session MCP configuration for connected and offline Claude launches. */
export function claudeSessionServers(throng: boolean | undefined, happyUrl?: string) {
    return {
        ...(happyUrl ? { happy: { type: 'http' as const, url: happyUrl } } : {}),
        ...(throng ? {
            throng: {
                type: 'stdio' as const,
                command: 'mise',
                // Never load project mise settings while starting an MCP child.
                args: ['--no-config', 'x', 'aqua:Mattbusel/throng@0.5.20', '--', 'throng', 'mcp']
            }
        } : {})
    };
}
