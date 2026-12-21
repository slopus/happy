/** Common HTTP/stdio MCP tool registration for Paws PR Watch. */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

export const PR_WATCH_MCP_TOOL_NAMES = ['watch_pr'] as const;
export type PrWatchMcpToolName = typeof PR_WATCH_MCP_TOOL_NAMES[number];

export const WatchPrMcpInputSchema = z.object({
    action: z.enum(['bind', 'unbind', 'status']).describe('Action: bind a PR URL to this session, unbind it, or read current watch status.'),
    prUrl: z.string().trim().min(1).max(500).optional().describe('GitHub PR URL (https://github.com/owner/repo/pull/123). Required when action="bind".'),
    autoFixCi: z.boolean().optional().describe('Whether Paws automatically wakes this session on CI failures or merge conflicts (default true).'),
    maxFixRounds: z.number().int().min(0).max(2).optional().describe('Maximum automatic CI/conflict repair rounds for this PR (0-2, default 2).'),
});
export type WatchPrMcpInput = z.infer<typeof WatchPrMcpInputSchema>;

export function prWatchToolError(error: unknown): CallToolResult {
    return {
        isError: true,
        content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
    };
}

export function registerPrWatchMcpTools(
    server: McpServer,
    call: (args: WatchPrMcpInput) => Promise<CallToolResult>,
): void {
    server.registerTool('watch_pr', {
        title: 'Watch PR CI In Session',
        description: 'Bind, unbind, or inspect a GitHub PR watched by Paws daemon for this session. After opening a PR, call watch_pr(action="bind", prUrl=...) and finish your turn instead of blocking on gh pr checks --watch; Paws will monitor CI events, wake this session on failures (up to 2 rounds), and notify the human to merge when green.',
        inputSchema: WatchPrMcpInputSchema.shape,
    }, async args => {
        const parsed = WatchPrMcpInputSchema.safeParse(args);
        if (!parsed.success) {
            return prWatchToolError('Invalid watch_pr arguments: ' + parsed.error.issues.map(i => i.message).join('; '));
        }
        if (parsed.data.action === 'bind' && !parsed.data.prUrl) {
            return prWatchToolError('prUrl is required when action="bind".');
        }
        try {
            return await call(parsed.data);
        } catch (error) {
            return prWatchToolError(error);
        }
    });
}
