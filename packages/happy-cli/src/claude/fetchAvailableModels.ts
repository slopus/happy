/**
 * Fetch available models from the Claude-compatible API gateway.
 *
 * Reads ANTHROPIC_BASE_URL / ANTHROPIC_AUTH_TOKEN from the environment
 * and fetches the /v1/models listing so the Happy app can display
 * all gateway models — including provider models, 1M-context variants,
 * and discoverable models — alongside standard Claude aliases.
 *
 * Returns null without a gateway or on any error; the caller then asks Claude
 * Code itself with fetchClaudeCodeModels(). Never publish a made-up list: the
 * apps replace their own Claude models with whatever we publish.
 */

import axios from 'axios';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { logger } from '@/ui/logger';

// Claude Code aliases. No version numbers: the gateway decides what they run.
const CLAUDE_ALIASES: Array<{
  code: string;
  value: string;
  description: string | null;
}> = [
  { code: 'default', value: 'default model', description: null },
  { code: 'opus', value: 'opus', description: null },
  { code: 'sonnet', value: 'sonnet', description: null },
  { code: 'haiku', value: 'haiku', description: null },
];

interface GatewayModel {
  id: string;
  display_name: string;
  created_at: string;
}

export async function fetchAvailableModels(): Promise<
  Array<{ code: string; value: string; description: string | null }> | null
> {
  const baseUrl = process.env.ANTHROPIC_BASE_URL;
  if (!baseUrl) return null;

  const authToken = process.env.ANTHROPIC_AUTH_TOKEN;
  const apiKey = authToken || process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return null;

  try {
    const response = await axios.get<{ data: GatewayModel[] }>(
      `${baseUrl.replace(/\/+$/, '')}/v1/models`,
      {
        headers: {
          'x-api-key': apiKey,
          // Claude Code sends ANTHROPIC_AUTH_TOKEN as a bearer token.
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        timeout: 10_000,
        validateStatus: (status) => status < 500,
      },
    );

    if (response.status !== 200 || !Array.isArray(response.data?.data)) {
      logger.debug(`[models] Gateway model list unavailable: HTTP ${response.status}`);
      return null;
    }

    const gatewayModels = response.data.data.map((m) => ({
      code: m.id,
      value: m.display_name,
      description: null as string | null,
    }));

    const seen = new Set(CLAUDE_ALIASES.map((m) => m.code));
    const deduped = gatewayModels.filter((m) => !seen.has(m.code));

    return [...CLAUDE_ALIASES, ...deduped];
  } catch (error) {
    // Only the message: an axios error carries the request's auth headers.
    logger.debug(`[models] Gateway model list failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    return null;
  }
}

const CLAUDE_CODE_MODELS_TIMEOUT_MS = 30_000;

/**
 * The models Claude Code itself offers (same source as /model). Starts Claude
 * without a prompt, hooks or MCP servers, so it runs no turn and saves no
 * session. Returns null on any error.
 */
export async function fetchClaudeCodeModels(cwd: string): Promise<
  Array<{ code: string; value: string; description: string | null }> | null
> {
  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), CLAUDE_CODE_MODELS_TIMEOUT_MS);
  // Holds stdin open until the list has arrived.
  const noPrompt = (async function* () {
    await new Promise<void>((resolve) => {
      abortController.signal.addEventListener('abort', () => resolve(), { once: true });
    });
  })();
  try {
    const claude = query({
      prompt: noPrompt,
      options: {
        cwd,
        abortController,
        tools: [],
        mcpServers: {},
        strictMcpConfig: true,
        persistSession: false,
        settings: { disableAllHooks: true },
      },
    });
    const models = await claude.supportedModels();
    if (models.length === 0) return null;
    return models.map((m) => ({
      code: m.value,
      value: m.displayName,
      description: m.description || null,
    }));
  } catch (error) {
    logger.debug(`[models] Claude Code model list failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    return null;
  } finally {
    clearTimeout(timeout);
    abortController.abort();
  }
}
