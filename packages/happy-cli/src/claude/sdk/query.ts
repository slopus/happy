import { nativeClaudeOptions } from '@/daemon/appDelegation/nativeProviderPolicy';
import { nativeLaunchPolicy, nativeClaudeExecutable } from '@/daemon/appDelegation/nativeLaunchPolicy';
import { restrictedClaudeEnv } from '@/daemon/appDelegation/restrictedClaude';
import { consumeBotSkillIsolationConfig } from '@/daemon/steward/botSkillIsolation';
/**
 * Query wrapper around official @anthropic-ai/claude-agent-sdk
 * Maps internal QueryOptions to official SDK Options
 */

import { query as sdkQuery, type Options, type Query } from '@anthropic-ai/claude-agent-sdk'
import type { QueryOptions, QueryPrompt, SDKMessage } from './types'
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { ensureLocalProxyBypass } from '../utils/proxyBypass'
import { buildClaudeProcessEnv } from './claudeProcessEnv'
import { resolveHappyEntrypoint } from './happyEntrypoint'
import { installedClaudeExecutable } from '../installedClaude'
import { rememberClaudeQueryExecutable } from './queryExecutable'

/**
 * Wraps the official SDK query() with our QueryOptions adapter
 */
export function query(params: { prompt: QueryPrompt; options?: QueryOptions }): Query {
    const opts = params.options

    // Build system prompt
    let systemPrompt: Options['systemPrompt'] = undefined
    if (opts?.customSystemPrompt) {
        systemPrompt = opts.customSystemPrompt
    } else if (opts?.appendSystemPrompt) {
        systemPrompt = {
            type: 'preset',
            preset: 'claude_code',
            append: opts.appendSystemPrompt
        }
    }

    // Map QueryOptions -> official Options
    const sdkOptions: Options = {
        cwd: opts?.cwd,
        resume: opts?.resume,
        continue: opts?.continue,
        model: opts?.model,
        fallbackModel: opts?.fallbackModel,
        maxTurns: opts?.maxTurns,
        permissionMode: opts?.permissionMode,
        ...(opts?.permissionMode === 'bypassPermissions' ? { allowDangerouslySkipPermissions: true } : {}),
        allowedTools: opts?.allowedTools,
        disallowedTools: opts?.disallowedTools,
        mcpServers: opts?.mcpServers as Options['mcpServers'],
        systemPrompt,
        settings: opts?.settingsPath,
        strictMcpConfig: opts?.strictMcpConfig,
        sessionId: undefined,
        effort: opts?.effort as Options['effort'],
        // Match the installed CLI used by local mode and directory discovery.
        pathToClaudeCodeExecutable: nativeLaunchPolicy() ? nativeClaudeExecutable() : installedClaudeExecutable(),
    }

    const applicationPolicy = nativeLaunchPolicy();
    if (applicationPolicy) {
        Object.assign(sdkOptions, nativeClaudeOptions(applicationPolicy, nativeClaudeExecutable()));
    } else {
        const botSkillIsolation = consumeBotSkillIsolationConfig();
        if (botSkillIsolation?.agent === 'claude') {
            sdkOptions.settingSources = [];
            if (botSkillIsolation.claudePluginDir) {
                sdkOptions.plugins = [{ type: 'local', path: botSkillIsolation.claudePluginDir }];
            }
        }
    }

    // Map abort signal -> AbortController
    if (opts?.abort) {
        const controller = new AbortController()
        opts.abort.addEventListener('abort', () => controller.abort(), { once: true })
        sdkOptions.abortController = controller
    }

    // Build env: tag the spawned Claude with an entrypoint that is NOT in
    // Claude Code's `--resume` picker filter set ({sdk-cli, sdk-ts, sdk-py}),
    // so sessions Happy starts/continues remain visible to a plain
    // `claude --resume` picker. The agent SDK would otherwise default to
    // CLAUDE_CODE_ENTRYPOINT="sdk-ts" and the picker would hide every Happy
    // session. See slopus/happy#1202.
    // Claude-specific proxy/CA isolation (HAPPY_CLAUDE_PROXY_URL et al.),
    // mirroring the Codex-side buildCodexProcessEnv().
    const env = applicationPolicy ? restrictedClaudeEnv(process.env) : buildClaudeProcessEnv()
    env.CLAUDE_CODE_ENTRYPOINT = resolveHappyEntrypoint(process.env.CLAUDE_CODE_ENTRYPOINT)
    if (opts?.mcpServers && Object.keys(opts.mcpServers).length > 0) {
        ensureLocalProxyBypass(env)
    }
    sdkOptions.env = env

    // Map canCallTool -> canUseTool
    if (!applicationPolicy && opts?.canCallTool) {
        const callback = opts.canCallTool
        sdkOptions.canUseTool = async (toolName, input, options) => {
            return callback(toolName, input, options)
        }
    }

    const result = sdkQuery({
        prompt: params.prompt as string | AsyncIterable<SDKUserMessage>,
        options: sdkOptions,
    })
    rememberClaudeQueryExecutable(result, sdkOptions.pathToClaudeCodeExecutable!);
    return result;
}
