import { describe, expect, it } from 'vitest';
import { SandboxConfigSchema } from '@/persistence';
import { buildSpawnRequestEnvironment, buildResumedSessionSpawnEnvironment } from '@/daemon/sessionEnv';
import { sanitizeChildEnv } from '@/utils/childEnv';
import { allowElectronInSeatbelt } from './electronSeatbelt';
import { applySimulatorLaunch, simulatorLaunch, simulatorRequested, simulatorEnabled, simulatorDeveloperDir } from './iosSimulator';
import shellquote from 'shell-quote';

const request = { agent: 'codex', sessionSource: 'user', mcpConfigProjectId: 'project', iosSimulatorAccess: { machineId: 'mac', projectId: 'project' },
    environmentVariables: { SAYCODE_AGENT_DEPTH: '0', HAPPY_PROJECT_SANDBOX_CONFIG: '{"enabled":true}' } };
const config = SandboxConfigSchema.parse({});
const seed = { HAPPY_INITIAL_IOS_SIMULATOR: '1' };

describe('iOS simulator access', () => {
    it('binds the fresh RPC to this Mac and project', () => {
        expect(simulatorRequested(request, 'mac')).toBe(true);
        expect(simulatorRequested(request, 'other')).toBe(false);
        for (const change of [{ mcpConfigProjectId: 'other' }, { parentSessionId: 'p' }, { sessionId: 's' },
            { resumeCodexThreadId: 't' }, { sessionSource: undefined }, { sessionSource: 'schedule' }, { sessionSource: 'fanout' }, { terminalAttach: true },
            { exitAfterFirstTurn: true }, { personalChatId: 'c' }, { environmentVariables: { SAYCODE_AGENT_DEPTH: '1' } },
            { environmentVariables: { SAYCODE_AGENT_DEPTH: '0' } },
            { environmentVariables: { SAYCODE_AGENT_DEPTH: '0', HAPPY_PROJECT_SANDBOX_CONFIG: '   ' } },
            { agent: 'claude' }, { iosSimulatorAccess: true }, { appWarm: {} }]) {
            expect(simulatorRequested({ ...request, ...change }, 'mac')).toBe(false);
        }
        expect(JSON.parse(JSON.stringify({ [simulatorLaunch]: true }))).toEqual({});
    });

    it('does not accept project settings, environment injection or resume as consent', () => {
        expect(SandboxConfigSchema.parse({ allowIosSimulator: true })).not.toHaveProperty('allowIosSimulator');
        expect(buildSpawnRequestEnvironment({}, seed)).not.toHaveProperty('HAPPY_INITIAL_IOS_SIMULATOR');
        expect(buildResumedSessionSpawnEnvironment({ inherited: seed, explicit: {}, runtime: seed, automation: seed,
            sessionId: 'r' })).not.toHaveProperty('HAPPY_INITIAL_IOS_SIMULATOR');
        expect(sanitizeChildEnv(seed, { boundary: 'in-session' })).toEqual({});
    });

    it('seeds only a fresh authorized launch before both tmux and direct dispatch', () => {
        const launch = { requested: true, managed: false, writeScope: false, staged: false, automation: false };
        const env = { SAYCODE_AGENT_DEPTH: '0', HAPPY_PROJECT_SANDBOX_CONFIG: JSON.stringify(config) };
        applySimulatorLaunch(env, launch);
        expect(env).toMatchObject(seed);
        applySimulatorLaunch(env, { ...launch, requested: false });
        expect(env).not.toHaveProperty('HAPPY_INITIAL_IOS_SIMULATOR');
        for (const flag of ['managed', 'writeScope', 'staged', 'automation']) {
            expect(() => applySimulatorLaunch(env, { ...launch, [flag]: true })).toThrow('IOS_SIMULATOR_UNAVAILABLE');
        }
        expect(() => applySimulatorLaunch({ ...env, SAYCODE_AGENT_DEPTH: '1' }, launch)).toThrow();
    });

    it('requires an enabled ordinary workspace with unrestricted network', () => {
        expect(simulatorEnabled(config, 'owner-choice', seed, 'darwin')).toBe(true);
        expect(simulatorEnabled(config, 'mandatory', seed, 'darwin')).toBe(false);
        expect(simulatorEnabled(config, 'owner-choice', seed, 'linux')).toBe(false);
        expect(simulatorEnabled(config, 'owner-choice', {}, 'darwin')).toBe(false);
        for (const patch of [{ enabled: false }, { sessionIsolation: 'strict' }, { sessionIsolation: 'custom' },
            { checkpointProtection: {} }, { deniedDomains: ['example.org'] }, { networkMode: 'blocked' }, { networkMode: 'custom' }]) {
            expect(simulatorEnabled({ ...config, ...patch } as typeof config, 'owner-choice', seed, 'darwin')).toBe(false);
        }
    });

    it('adds only the simulator service lookups and preserves the command and deny rules', () => {
        const cmd = shellquote.quote(['sandbox-exec', '-p', '(version 1)\n(deny default)\n(deny file-write*)', 'echo', '$HOME']);
        const normal = allowElectronInSeatbelt(cmd);
        const enabled = allowElectronInSeatbelt(cmd, { iosSimulator: true });
        expect(normal).not.toContain('CoreSimulator');
        expect(enabled).toContain('com.apple.CoreSimulator.CoreSimulatorService');
        expect(enabled.replace('(allow mach-lookup (global-name "com.apple.CoreSimulator.CoreSimulatorService"))\n'
            + '(allow mach-lookup (global-name "com.apple.CoreSimulator.simdiskimaged"))\n'
            + `(allow mach-lookup (global-name "com.apple.CoreSimulator.SimLaunchHost-${process.arch === 'arm64' ? 'arm64' : 'x86'}"))\n`, '')).toBe(normal);
    });

    it('preserves developer overrides, incomplete installs and other selected Xcodes', () => {
        const ready = (file: string) => file.endsWith('xcode-select') ? '/Library/Developer/CommandLineTools' : 'ok';
        expect(simulatorDeveloperDir({}, ready)).toBe('/Applications/Xcode.app/Contents/Developer');
        expect(simulatorDeveloperDir({ DEVELOPER_DIR: '/beta' }, ready)).toBeUndefined();
        expect(simulatorDeveloperDir({}, () => '/other')).toBeUndefined();
        expect(simulatorDeveloperDir({}, () => { throw Error('not ready'); })).toBeUndefined();
    });
});
