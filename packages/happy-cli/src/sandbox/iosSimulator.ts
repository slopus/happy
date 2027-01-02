import { execFileSync } from 'node:child_process';
import type { SandboxConfig } from '@/persistence';
import type { SandboxPolicyMode } from './sandboxPolicy';

export const simulatorLaunch = Symbol('fresh desktop simulator launch');

export function simulatorRequested(request: Record<string, unknown>, machineId: string): boolean {
    const target = request.iosSimulatorAccess as { machineId?: unknown; projectId?: unknown } | undefined;
    const env = request.environmentVariables as Record<string, unknown> | undefined;
    return !!machineId && target?.machineId === machineId && typeof target.projectId === 'string'
        && !!target.projectId.trim() && target.projectId === request.mcpConfigProjectId
        && request.agent === 'codex' && env?.SAYCODE_AGENT_DEPTH === '0'
        && request.sessionSource === 'user'
        && typeof env.HAPPY_PROJECT_SANDBOX_CONFIG === 'string' && !!env.HAPPY_PROJECT_SANDBOX_CONFIG.trim()
        && !request.parentSessionId && !request.sessionId && !request.personalChatId
        && !request.resumeCodexThreadId && !request.resumeClaudeSessionId && !request.forkedFromMessageId
        && !request.terminalAttach && !request.exitAfterFirstTurn && !request.appWarm && !request.appProfile
        && !request.happyToken && !request.happySecret && !request.returnSessionKey;
}

export function applySimulatorLaunch(env: NodeJS.ProcessEnv, input: {
    requested: boolean; managed: boolean; writeScope: boolean; staged: boolean; automation: boolean;
}) {
    delete env.HAPPY_INITIAL_IOS_SIMULATOR;
    if (!input.requested) return;
    if (input.managed || input.writeScope || input.staged || input.automation || env.SAYCODE_AGENT_DEPTH !== '0'
        || !env.HAPPY_PROJECT_SANDBOX_CONFIG) throw new Error('IOS_SIMULATOR_UNAVAILABLE');
    env.HAPPY_INITIAL_IOS_SIMULATOR = '1';
}

export function simulatorEnabled(config: SandboxConfig, mode: SandboxPolicyMode,
    env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): boolean {
    return env.HAPPY_INITIAL_IOS_SIMULATOR === '1' && simulatorPolicyAllows(config, mode, platform);
}

export function simulatorPolicyAllows(config: SandboxConfig, mode: SandboxPolicyMode, platform = process.platform): boolean {
    return platform === 'darwin' && mode === 'owner-choice' && config.enabled === true && config.sessionIsolation === 'workspace' && !config.checkpointProtection
        && config.networkMode === 'allowed' && config.deniedDomains.length === 0;
}

const XCODE = '/Applications/Xcode.app/Contents/Developer';

export function simulatorDeveloperDir(env: NodeJS.ProcessEnv, probe = (program: string, args: string[]) =>
    execFileSync(program, args, { encoding: 'utf8', timeout: 5000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
        env: { PATH: '/usr/bin:/bin', ...(program === '/usr/bin/xcode-select' ? {} : { DEVELOPER_DIR: XCODE }) } }).trim()) {
    if (env.DEVELOPER_DIR !== undefined) return;
    try {
        if (probe('/usr/bin/xcode-select', ['-p']) !== '/Library/Developer/CommandLineTools') return;
        probe('/usr/bin/xcrun', ['--find', 'simctl']);
        probe('/usr/bin/xcodebuild', ['-checkFirstLaunchStatus']);
        return XCODE;
    } catch {
        return;
    }
}

export function simulatorFailureNotice(enabled: boolean) {
    let notified = false;
    return (command: unknown, output: unknown) => {
        if (enabled || notified || typeof output !== 'string'
            || !/\bsimctl\b/.test(Array.isArray(command) ? command.join(' ') : String(command))
            || !/CoreSimulatorService connection became invalid|not connected to CoreSimulatorService|Failed to initialize simulator device set/i.test(output)) return;
        notified = true;
        return 'This conversation lacks iOS Simulator access. Check Project settings > General > Desktop. Shared Macs may require administrator approval. Start a new Codex conversation after enabling access.';
    };
}
