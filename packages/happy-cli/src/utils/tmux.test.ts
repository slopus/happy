/**
 * Unit tests for tmux utilities
 *
 * NOTE: Parsing tests are pure; worker-isolation tests execute a local shell.
 * They do NOT require tmux to be installed on the system.
 * No test connects to or changes an existing tmux server.
 */
import { describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import {
    parseTmuxSessionIdentifier,
    formatTmuxSessionIdentifier,
    validateTmuxSessionIdentifier,
    buildTmuxSessionIdentifier,
    TmuxSessionIdentifierError,
    TmuxUtilities,
    type TmuxSessionIdentifier,
} from './tmux';
import { consumeLaunchEnvFile, LAUNCH_ENV_FILE_ENV, writeLaunchEnvFile } from './launchEnvFile';

describe('tmux worker environment isolation', () => {
    it('unsets conflicting inherited tmux server credentials at actual worker execution', async () => {
        const tmux = new TmuxUtilities();
        let workerOutput = '';
        vi.spyOn(tmux, 'executeTmuxCommand').mockImplementation(async args => {
            if (args[0] === 'new-window') {
                const command = args[args.indexOf('-P') - 1];
                workerOutput = execFileSync('/bin/sh', ['-c', command], { encoding: 'utf8', env: {
                    ...process.env, OPENAI_API_KEY: 'server-secret', CODEX_API_KEY: 'other-server-secret',
                    HAPPY_CODEX_APP_SERVER_SOCKET: '/wrong/server.sock', CODEX_HOME: '/private/grant-home',
                } });
            }
            return { returncode: 0, stdout: '12345', stderr: '', command: args };
        });
        const worker = `${JSON.stringify(process.execPath)} -e 'process.stdout.write(JSON.stringify({home:process.env.CODEX_HOME,key:process.env.OPENAI_API_KEY,codexKey:process.env.CODEX_API_KEY,socket:process.env.HAPPY_CODEX_APP_SERVER_SOCKET}))'`;
        const result = await tmux.spawnInTmux([worker], {
            sessionName: 'test', unsetEnvironmentVariables: ['OPENAI_API_KEY', 'CODEX_API_KEY', 'HAPPY_CODEX_APP_SERVER_SOCKET'],
        });
        expect(result.success).toBe(true);
        expect(JSON.parse(workerOutput)).toEqual({ home: '/private/grant-home' });
    });

    it('passes -e environment values directly without literal shell double quotes', async () => {
        const tmux = new TmuxUtilities();
        let capturedArgs: string[] = [];
        vi.spyOn(tmux, 'executeTmuxCommand').mockImplementation(async args => {
            if (args[0] === 'new-window') capturedArgs = args;
            return { returncode: 0, stdout: '12345', stderr: '', command: args };
        });
        const token = 'a'.repeat(64);
        const result = await tmux.spawnInTmux(['echo ok'], { sessionName: 'test' }, {
            HAPPY_SCHEDULED_ATTESTATION_TOKEN: token,
            TRAILING_SEMI: 'value;',
        });
        expect(result.success).toBe(true);
        expect(capturedArgs).toContain(`HAPPY_SCHEDULED_ATTESTATION_TOKEN=${token}`);
        expect(capturedArgs).not.toContain(`HAPPY_SCHEDULED_ATTESTATION_TOKEN="${token}"`);
        expect(capturedArgs).toContain('TRAILING_SEMI=value\\;');
    });

    it('supports directExec without an intermediate shell, placing -t before flags and neutralizing inherited env before /usr/bin/env', async () => {
        const tmux = new TmuxUtilities();
        let capturedFullCmd: string[] = [];
        vi.spyOn(tmux as any, 'executeCommand').mockImplementation(async (cmd: unknown) => {
            const argv = cmd as string[];
            if (argv[1] === 'new-window') capturedFullCmd = argv;
            if (argv[1] === 'list-sessions') return { returncode: 0, stdout: 'test: 1 windows', stderr: '', command: argv };
            return { returncode: 0, stdout: '12345', stderr: '', command: argv };
        });
        const result = await tmux.spawnInTmux(
            [process.execPath, '--no-warnings', '/abs/cli.mjs', 'codex'],
            {
                sessionName: 'test',
                unsetEnvironmentVariables: ['NODE_OPTIONS', 'DYLD_INSERT_LIBRARIES'],
                directExec: true,
            },
            { HAPPY_SCHEDULED_ATTESTATION_TOKEN: 'a'.repeat(64) },
        );
        expect(result.success).toBe(true);
        // -t <session> MUST appear immediately after new-window (NEVER appended after directExec argv)
        expect(capturedFullCmd.slice(0, 4)).toEqual(['tmux', 'new-window', '-t', 'test']);
        // Inherited tmux-server injection vars are neutralized via -e KEY= before /usr/bin/env even loads
        expect(capturedFullCmd).toContain('NODE_OPTIONS=');
        expect(capturedFullCmd).toContain('DYLD_INSERT_LIBRARIES=');
        const sepIdx = capturedFullCmd.indexOf('--');
        const pIdx = capturedFullCmd.indexOf('-P');
        const envIdx = capturedFullCmd.indexOf('/usr/bin/env');
        expect(pIdx).toBeGreaterThan(3);
        expect(sepIdx).toBeGreaterThan(pIdx);
        expect(envIdx).toBe(sepIdx + 1);
        expect(capturedFullCmd.slice(envIdx)).toEqual([
            '/usr/bin/env', '-u', 'NODE_OPTIONS', '-u', 'DYLD_INSERT_LIBRARIES',
            process.execPath, '--no-warnings', '/abs/cli.mjs', 'codex',
        ]);
    });

    it('supports cleanEnvironment directExec without mutating shared tmux env, refuses dirty tmux servers/configs, passes -E on new-session, and consumes 0600 launchEnvFile once', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'paws-launch-env-'));
        const secretToken = 's'.repeat(64);
        try {
            // Passing a relative directory still returns an absolute path so workers in other cwds always find it
            const relDir = relative(process.cwd(), dir) || '.';
            const envFile = writeLaunchEnvFile(relDir, {
                HAPPY_SCHEDULED_ATTESTATION_TOKEN: secretToken,
                NODE_EXTRA_CA_CERTS: '/trusted/ca.pem',
                CUSTOM_TEST_KEY: 'loaded-ok',
            });
            expect(isAbsolute(envFile)).toBe(true);
            expect(statSync(envFile).mode & 0o777).toBe(0o600);

            // 1. Clean warm server (existing session): runs new-window -- /usr/bin/env -i directly with ZERO set-environment mutations
            const cleanWarmTmux = new TmuxUtilities();
            const warmCmds: string[][] = [];
            vi.spyOn(cleanWarmTmux as any, 'executeCommand').mockImplementation(async (cmd: unknown) => {
                const argv = cmd as string[];
                warmCmds.push(argv);
                if (argv[1] === 'list-sessions') return { returncode: 0, stdout: 'test: 1 windows', stderr: '', command: argv };
                if (argv[1] === 'show-environment') return { returncode: 0, stdout: 'PATH=/usr/bin\n', stderr: '', command: argv };
                return { returncode: 0, stdout: '12345', stderr: '', command: argv };
            });
            const warmRes = await cleanWarmTmux.spawnInTmux(
                [process.execPath, '--no-warnings', '/abs/cli.mjs', 'codex'],
                {
                    sessionName: 'test',
                    directExec: true,
                    cleanEnvironment: true,
                    directEnv: {
                        [LAUNCH_ENV_FILE_ENV]: envFile,
                        NODE_EXTRA_CA_CERTS: '/trusted/ca.pem',
                    },
                },
            );
            expect(warmRes.success).toBe(true);
            expect(warmCmds.some(c => c.includes('set-environment'))).toBe(false);
            const newWinCmd = warmCmds.find(c => c.includes('new-window'))!;
            expect(newWinCmd.join(' ')).not.toContain(secretToken);
            expect(newWinCmd.join(' ')).not.toContain('LD_TRACE_LOADED_OBJECTS=');
            expect(newWinCmd.slice(0, 6)).toEqual(['tmux', '-f', '/dev/null', 'new-window', '-t', 'test']);
            expect(newWinCmd.slice(newWinCmd.indexOf('--') + 1)).toEqual([
                '/usr/bin/env', '-i',
                `${LAUNCH_ENV_FILE_ENV}=${envFile}`,
                'NODE_EXTRA_CA_CERTS=/trusted/ca.pem',
                process.execPath, '--no-warnings', '/abs/cli.mjs', 'codex',
            ]);

            // 2. Clean warm server (new session): passes `-f /dev/null` and `-E` on `new-session` so neither implicit server recreation nor update-environment can re-inject vars
            const newSessTmux = new TmuxUtilities();
            const newSessCmds: string[][] = [];
            vi.spyOn(newSessTmux as any, 'executeCommand').mockImplementation(async (cmd: unknown) => {
                const argv = cmd as string[];
                newSessCmds.push(argv);
                if (argv[1] === 'has-session') return { returncode: 1, stdout: '', stderr: 'no session', command: argv };
                if (argv[1] === 'show-environment') return { returncode: 0, stdout: 'PATH=/usr/bin\n', stderr: '', command: argv };
                return { returncode: 0, stdout: '54321', stderr: '', command: argv };
            });
            const newSessRes = await newSessTmux.spawnInTmux(
                [process.execPath, '--no-warnings', '/abs/cli.mjs', 'codex'],
                {
                    sessionName: 'brand-new',
                    windowName: 'win-1',
                    directExec: true,
                    cleanEnvironment: true,
                    directEnv: { [LAUNCH_ENV_FILE_ENV]: envFile },
                },
            );
            expect(newSessRes.success).toBe(true);
            expect(newSessCmds.some(c => c.includes('set-environment'))).toBe(false);
            const directNewSess = newSessCmds.find(c => c.includes('new-session'))!;
            expect(directNewSess.slice(0, 10)).toEqual(['tmux', '-f', '/dev/null', 'new-session', '-d', '-E', '-s', 'brand-new', '-n', 'win-1']);

            // 3. Dirty warm server (loader var present): refuses cleanly so daemon falls back to direct spawn, ZERO set-environment mutations
            const dirtyWarmTmux = new TmuxUtilities();
            const dirtyWarmCmds: string[][] = [];
            vi.spyOn(dirtyWarmTmux as any, 'executeCommand').mockImplementation(async (cmd: unknown) => {
                const argv = cmd as string[];
                dirtyWarmCmds.push(argv);
                if (argv[1] === 'show-environment' && argv[2] === '-g') return { returncode: 0, stdout: 'LD_PRELOAD=/dirty.so\n', stderr: '', command: argv };
                return { returncode: 0, stdout: 'test: 1 windows', stderr: '', command: argv };
            });
            const dirtyWarmRes = await dirtyWarmTmux.spawnInTmux(
                [process.execPath, '--no-warnings', '/abs/cli.mjs', 'codex'],
                {
                    sessionName: 'test',
                    directExec: true,
                    cleanEnvironment: true,
                    directEnv: { [LAUNCH_ENV_FILE_ENV]: envFile },
                },
            );
            expect(dirtyWarmRes.success).toBe(false);
            expect(dirtyWarmCmds.some(c => c.includes('set-environment'))).toBe(false);
            expect(dirtyWarmCmds.some(c => c.includes('new-window'))).toBe(false);

            // 4. Cold start where ~/.tmux.conf injects a loader var: probes via start-server + show-environment -g,
            //    kills the empty cold-started server without launching any pane or mutating tmux.conf env, and returns success:false
            const dirtyColdTmux = new TmuxUtilities();
            const dirtyColdCmds: string[][] = [];
            vi.spyOn(dirtyColdTmux as any, 'executeCommand').mockImplementation(async (cmd: unknown) => {
                const argv = cmd as string[];
                dirtyColdCmds.push(argv);
                if (argv[1] === 'list-sessions') return { returncode: 1, stdout: '', stderr: 'no server running', command: argv };
                if (argv[1] === 'start-server') return { returncode: 0, stdout: 'LD_CUSTOM_CONF=1\n', stderr: '', command: argv };
                if (argv[1] === 'has-session') return { returncode: 1, stdout: '', stderr: 'no session', command: argv };
                return { returncode: 0, stdout: '', stderr: '', command: argv };
            });
            const dirtyColdRes = await dirtyColdTmux.spawnInTmux(
                [process.execPath, '--no-warnings', '/abs/cli.mjs', 'codex'],
                {
                    sessionName: 'cold-sess',
                    windowName: 'win-1',
                    directExec: true,
                    cleanEnvironment: true,
                    directEnv: { [LAUNCH_ENV_FILE_ENV]: envFile },
                },
            );
            expect(dirtyColdRes.success).toBe(false);
            expect(dirtyColdCmds.some(c => c.includes('set-environment'))).toBe(false);
            expect(dirtyColdCmds.some(c => c.includes('new-session'))).toBe(false);
            expect(dirtyColdCmds.some(c => c.includes('kill-server'))).toBe(true);

            // 5. Clean cold start: probes start-server + show-environment -g, then creates session via new-session -d -E -- /usr/bin/env -i
            const cleanColdTmux = new TmuxUtilities();
            const cleanColdCmds: string[][] = [];
            vi.spyOn(cleanColdTmux as any, 'executeCommand').mockImplementation(async (cmd: unknown) => {
                const argv = cmd as string[];
                cleanColdCmds.push(argv);
                if (argv[1] === 'list-sessions') return { returncode: 1, stdout: '', stderr: 'no server running', command: argv };
                if (argv[1] === 'start-server') return { returncode: 0, stdout: 'PATH=/usr/bin\n', stderr: '', command: argv };
                if (argv[1] === 'has-session') return { returncode: 1, stdout: '', stderr: 'no session', command: argv };
                return { returncode: 0, stdout: '65432', stderr: '', command: argv };
            });
            const cleanColdRes = await cleanColdTmux.spawnInTmux(
                [process.execPath, '--no-warnings', '/abs/cli.mjs', 'codex'],
                {
                    sessionName: 'cold-clean',
                    windowName: 'win-1',
                    directExec: true,
                    cleanEnvironment: true,
                    directEnv: { [LAUNCH_ENV_FILE_ENV]: envFile },
                },
            );
            expect(cleanColdRes.success).toBe(true);
            const coldNewSess = cleanColdCmds.find(c => c.includes('new-session'))!;
            expect(coldNewSess.slice(0, 10)).toEqual(['tmux', '-f', '/dev/null', 'new-session', '-d', '-E', '-s', 'cold-clean', '-n', 'win-1']);
            expect(cleanColdCmds.some(c => c.includes('set-environment'))).toBe(false);

            // Consume single-use file and confirm immediate deletion + env population
            process.env[LAUNCH_ENV_FILE_ENV] = envFile;
            try {
                consumeLaunchEnvFile();
                expect(process.env[LAUNCH_ENV_FILE_ENV]).toBeUndefined();
                expect(process.env.HAPPY_SCHEDULED_ATTESTATION_TOKEN).toBe(secretToken);
                expect(process.env.CUSTOM_TEST_KEY).toBe('loaded-ok');
                expect(existsSync(envFile)).toBe(false);
            } finally {
                delete process.env.HAPPY_SCHEDULED_ATTESTATION_TOKEN;
                delete process.env.CUSTOM_TEST_KEY;
                delete process.env.NODE_EXTRA_CA_CERTS;
            }

            // Refuses symlinks and arbitrary filenames without unlinking them
            const unrelated = join(dir, 'important.txt');
            writeFileSync(unrelated, '{"BAD":"1"}', { mode: 0o600 });
            const fakeLink = join(dir, `launch-${'a'.repeat(32)}.json`);
            symlinkSync(unrelated, fakeLink);
            process.env[LAUNCH_ENV_FILE_ENV] = fakeLink;
            consumeLaunchEnvFile();
            expect(process.env.BAD).toBeUndefined();
            expect(existsSync(unrelated)).toBe(true);
            expect(existsSync(fakeLink)).toBe(true);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('parseTmuxSessionIdentifier', () => {
    it('should parse session-only identifier', () => {
        const result = parseTmuxSessionIdentifier('my-session');
        expect(result).toEqual({
            session: 'my-session'
        });
    });

    it('should parse session:window identifier', () => {
        const result = parseTmuxSessionIdentifier('my-session:window-1');
        expect(result).toEqual({
            session: 'my-session',
            window: 'window-1'
        });
    });

    it('should parse session:window.pane identifier', () => {
        const result = parseTmuxSessionIdentifier('my-session:window-1.2');
        expect(result).toEqual({
            session: 'my-session',
            window: 'window-1',
            pane: '2'
        });
    });

    it('should handle session names with dots, hyphens, and underscores', () => {
        const result = parseTmuxSessionIdentifier('my.test_session-1');
        expect(result).toEqual({
            session: 'my.test_session-1'
        });
    });

    it('should handle window names with hyphens and underscores', () => {
        const result = parseTmuxSessionIdentifier('session:my_test-window-1');
        expect(result).toEqual({
            session: 'session',
            window: 'my_test-window-1'
        });
    });

    it('should throw on empty string', () => {
        expect(() => parseTmuxSessionIdentifier('')).toThrow(TmuxSessionIdentifierError);
        expect(() => parseTmuxSessionIdentifier('')).toThrow('Session identifier must be a non-empty string');
    });

    it('should throw on null/undefined', () => {
        expect(() => parseTmuxSessionIdentifier(null as any)).toThrow(TmuxSessionIdentifierError);
        expect(() => parseTmuxSessionIdentifier(undefined as any)).toThrow(TmuxSessionIdentifierError);
    });

    it('should throw on invalid session name characters', () => {
        expect(() => parseTmuxSessionIdentifier('invalid session')).toThrow(TmuxSessionIdentifierError);
        expect(() => parseTmuxSessionIdentifier('invalid session')).toThrow('Only alphanumeric characters, dots, hyphens, and underscores are allowed');
    });

    it('should throw on special characters in session name', () => {
        expect(() => parseTmuxSessionIdentifier('session@name')).toThrow(TmuxSessionIdentifierError);
        expect(() => parseTmuxSessionIdentifier('session#name')).toThrow(TmuxSessionIdentifierError);
        expect(() => parseTmuxSessionIdentifier('session$name')).toThrow(TmuxSessionIdentifierError);
    });

    it('should throw on invalid window name characters', () => {
        expect(() => parseTmuxSessionIdentifier('session:invalid window')).toThrow(TmuxSessionIdentifierError);
        expect(() => parseTmuxSessionIdentifier('session:invalid window')).toThrow('Only alphanumeric characters, dots, hyphens, and underscores are allowed');
    });

    it('should throw on non-numeric pane identifier', () => {
        expect(() => parseTmuxSessionIdentifier('session:window.abc')).toThrow(TmuxSessionIdentifierError);
        expect(() => parseTmuxSessionIdentifier('session:window.abc')).toThrow('Only numeric values are allowed');
    });

    it('should throw on pane identifier with special characters', () => {
        expect(() => parseTmuxSessionIdentifier('session:window.1a')).toThrow(TmuxSessionIdentifierError);
        expect(() => parseTmuxSessionIdentifier('session:window.-1')).toThrow(TmuxSessionIdentifierError);
    });

    it('should trim whitespace from components', () => {
        const result = parseTmuxSessionIdentifier('session : window . 2');
        expect(result).toEqual({
            session: 'session',
            window: 'window',
            pane: '2'
        });
    });
});

describe('formatTmuxSessionIdentifier', () => {
    it('should format session-only identifier', () => {
        const identifier: TmuxSessionIdentifier = { session: 'my-session' };
        expect(formatTmuxSessionIdentifier(identifier)).toBe('my-session');
    });

    it('should format session:window identifier', () => {
        const identifier: TmuxSessionIdentifier = {
            session: 'my-session',
            window: 'window-1'
        };
        expect(formatTmuxSessionIdentifier(identifier)).toBe('my-session:window-1');
    });

    it('should format session:window.pane identifier', () => {
        const identifier: TmuxSessionIdentifier = {
            session: 'my-session',
            window: 'window-1',
            pane: '2'
        };
        expect(formatTmuxSessionIdentifier(identifier)).toBe('my-session:window-1.2');
    });

    it('should ignore pane when window is not provided', () => {
        const identifier: TmuxSessionIdentifier = {
            session: 'my-session',
            pane: '2'
        };
        expect(formatTmuxSessionIdentifier(identifier)).toBe('my-session');
    });

    it('should throw when session is missing', () => {
        const identifier: TmuxSessionIdentifier = { session: '' };
        expect(() => formatTmuxSessionIdentifier(identifier)).toThrow(TmuxSessionIdentifierError);
        expect(() => formatTmuxSessionIdentifier(identifier)).toThrow('Session identifier must have a session name');
    });

    it('should handle complex valid names', () => {
        const identifier: TmuxSessionIdentifier = {
            session: 'my.test_session-1',
            window: 'my_test-window-2',
            pane: '3'
        };
        expect(formatTmuxSessionIdentifier(identifier)).toBe('my.test_session-1:my_test-window-2.3');
    });
});

describe('validateTmuxSessionIdentifier', () => {
    it('should return valid:true for valid session-only identifier', () => {
        const result = validateTmuxSessionIdentifier('my-session');
        expect(result).toEqual({ valid: true });
    });

    it('should return valid:true for valid session:window identifier', () => {
        const result = validateTmuxSessionIdentifier('my-session:window-1');
        expect(result).toEqual({ valid: true });
    });

    it('should return valid:true for valid session:window.pane identifier', () => {
        const result = validateTmuxSessionIdentifier('my-session:window-1.2');
        expect(result).toEqual({ valid: true });
    });

    it('should return valid:false for empty string', () => {
        const result = validateTmuxSessionIdentifier('');
        expect(result.valid).toBe(false);
        expect(result.error).toBeDefined();
    });

    it('should return valid:false for invalid session characters', () => {
        const result = validateTmuxSessionIdentifier('invalid session');
        expect(result.valid).toBe(false);
        expect(result.error).toContain('Only alphanumeric characters');
    });

    it('should return valid:false for invalid window characters', () => {
        const result = validateTmuxSessionIdentifier('session:invalid window');
        expect(result.valid).toBe(false);
        expect(result.error).toContain('Only alphanumeric characters');
    });

    it('should return valid:false for invalid pane identifier', () => {
        const result = validateTmuxSessionIdentifier('session:window.abc');
        expect(result.valid).toBe(false);
        expect(result.error).toContain('Only numeric values are allowed');
    });

    it('should handle complex valid identifiers', () => {
        const result = validateTmuxSessionIdentifier('my.test_session-1:my_test-window-2.3');
        expect(result).toEqual({ valid: true });
    });

    it('should not throw exceptions', () => {
        expect(() => validateTmuxSessionIdentifier('')).not.toThrow();
        expect(() => validateTmuxSessionIdentifier('invalid session')).not.toThrow();
        expect(() => validateTmuxSessionIdentifier(null as any)).not.toThrow();
    });
});

describe('buildTmuxSessionIdentifier', () => {
    it('should build session-only identifier', () => {
        const result = buildTmuxSessionIdentifier({ session: 'my-session' });
        expect(result).toEqual({
            success: true,
            identifier: 'my-session'
        });
    });

    it('should build session:window identifier', () => {
        const result = buildTmuxSessionIdentifier({
            session: 'my-session',
            window: 'window-1'
        });
        expect(result).toEqual({
            success: true,
            identifier: 'my-session:window-1'
        });
    });

    it('should build session:window.pane identifier', () => {
        const result = buildTmuxSessionIdentifier({
            session: 'my-session',
            window: 'window-1',
            pane: '2'
        });
        expect(result).toEqual({
            success: true,
            identifier: 'my-session:window-1.2'
        });
    });

    it('should return error for empty session name', () => {
        const result = buildTmuxSessionIdentifier({ session: '' });
        expect(result.success).toBe(false);
        expect(result.error).toContain('Invalid session name');
    });

    it('should return error for invalid session characters', () => {
        const result = buildTmuxSessionIdentifier({ session: 'invalid session' });
        expect(result.success).toBe(false);
        expect(result.error).toContain('Invalid session name');
    });

    it('should return error for invalid window characters', () => {
        const result = buildTmuxSessionIdentifier({
            session: 'session',
            window: 'invalid window'
        });
        expect(result.success).toBe(false);
        expect(result.error).toContain('Invalid window name');
    });

    it('should return error for invalid pane identifier', () => {
        const result = buildTmuxSessionIdentifier({
            session: 'session',
            window: 'window',
            pane: 'abc'
        });
        expect(result.success).toBe(false);
        expect(result.error).toContain('Invalid pane identifier');
    });

    it('should handle complex valid inputs', () => {
        const result = buildTmuxSessionIdentifier({
            session: 'my.test_session-1',
            window: 'my_test-window-2',
            pane: '3'
        });
        expect(result).toEqual({
            success: true,
            identifier: 'my.test_session-1:my_test-window-2.3'
        });
    });

    it('should not throw exceptions for invalid inputs', () => {
        expect(() => buildTmuxSessionIdentifier({ session: '' })).not.toThrow();
        expect(() => buildTmuxSessionIdentifier({ session: 'invalid session' })).not.toThrow();
        expect(() => buildTmuxSessionIdentifier({ session: null as any })).not.toThrow();
    });
});

describe('TmuxUtilities.detectTmuxEnvironment', () => {
    const originalTmuxEnv = process.env.TMUX;

    // Helper to set and restore environment
    const withTmuxEnv = (value: string | undefined, fn: () => void) => {
        process.env.TMUX = value;
        try {
            fn();
        } finally {
            if (originalTmuxEnv !== undefined) {
                process.env.TMUX = originalTmuxEnv;
            } else {
                delete process.env.TMUX;
            }
        }
    };

    it('should return null when TMUX env is not set', () => {
        withTmuxEnv(undefined, () => {
            const utils = new TmuxUtilities();
            const result = utils.detectTmuxEnvironment();
            expect(result).toBeNull();
        });
    });

    it('should parse valid TMUX environment variable', () => {
        withTmuxEnv('/tmp/tmux-1000/default,4219,0', () => {
            const utils = new TmuxUtilities();
            const result = utils.detectTmuxEnvironment();
            expect(result).toEqual({
                session: '4219',
                window: '0',
                pane: '0',
                socket_path: '/tmp/tmux-1000/default'
            });
        });
    });

    it('should parse TMUX env with session.window format', () => {
        withTmuxEnv('/tmp/tmux-1000/default,mysession.mywindow,2', () => {
            const utils = new TmuxUtilities();
            const result = utils.detectTmuxEnvironment();
            expect(result).toEqual({
                session: 'mysession',
                window: 'mywindow',
                pane: '2',
                socket_path: '/tmp/tmux-1000/default'
            });
        });
    });

    it('should handle TMUX env without session.window format', () => {
        withTmuxEnv('/tmp/tmux-1000/default,session123,1', () => {
            const utils = new TmuxUtilities();
            const result = utils.detectTmuxEnvironment();
            expect(result).toEqual({
                session: 'session123',
                window: '0',
                pane: '1',
                socket_path: '/tmp/tmux-1000/default'
            });
        });
    });

    it('should handle complex socket paths correctly', () => {
        // CRITICAL: Test that path parsing works with the fixed array indexing
        withTmuxEnv('/tmp/tmux-1000/my-socket,5678,3', () => {
            const utils = new TmuxUtilities();
            const result = utils.detectTmuxEnvironment();
            expect(result).toEqual({
                session: '5678',
                window: '0',
                pane: '3',
                socket_path: '/tmp/tmux-1000/my-socket'
            });
        });
    });

    it('should handle socket path with multiple slashes', () => {
        // Test the array indexing fix - ensure we get the last component correctly
        withTmuxEnv('/var/run/tmux/1000/default,session.window,0', () => {
            const utils = new TmuxUtilities();
            const result = utils.detectTmuxEnvironment();
            expect(result).toEqual({
                session: 'session',
                window: 'window',
                pane: '0',
                socket_path: '/var/run/tmux/1000/default'
            });
        });
    });

    it('should return null for malformed TMUX env (too few parts)', () => {
        withTmuxEnv('/tmp/tmux-1000/default,4219', () => {
            const utils = new TmuxUtilities();
            const result = utils.detectTmuxEnvironment();
            expect(result).toBeNull();
        });
    });

    it('should return null for malformed TMUX env (empty string)', () => {
        withTmuxEnv('', () => {
            const utils = new TmuxUtilities();
            const result = utils.detectTmuxEnvironment();
            expect(result).toBeNull();
        });
    });

    it('should handle TMUX env with extra parts (more than 3 comma-separated values)', () => {
        withTmuxEnv('/tmp/tmux-1000/default,4219,0,extra', () => {
            const utils = new TmuxUtilities();
            const result = utils.detectTmuxEnvironment();
            // Should still parse the first 3 parts correctly
            expect(result).toEqual({
                session: '4219',
                window: '0',
                pane: '0',
                socket_path: '/tmp/tmux-1000/default'
            });
        });
    });

    it('should handle edge case with dots in session identifier', () => {
        withTmuxEnv('/tmp/tmux-1000/default,my.session.name.5,2', () => {
            const utils = new TmuxUtilities();
            const result = utils.detectTmuxEnvironment();
            // Split on dot, so my.session becomes session=my, window=session
            expect(result).toEqual({
                session: 'my',
                window: 'session',
                pane: '2',
                socket_path: '/tmp/tmux-1000/default'
            });
        });
    });
});

describe('Round-trip consistency', () => {
    it('should parse and format consistently for session-only', () => {
        const original = 'my-session';
        const parsed = parseTmuxSessionIdentifier(original);
        const formatted = formatTmuxSessionIdentifier(parsed);
        expect(formatted).toBe(original);
    });

    it('should parse and format consistently for session:window', () => {
        const original = 'my-session:window-1';
        const parsed = parseTmuxSessionIdentifier(original);
        const formatted = formatTmuxSessionIdentifier(parsed);
        expect(formatted).toBe(original);
    });

    it('should parse and format consistently for session:window.pane', () => {
        const original = 'my-session:window-1.2';
        const parsed = parseTmuxSessionIdentifier(original);
        const formatted = formatTmuxSessionIdentifier(parsed);
        expect(formatted).toBe(original);
    });

    it('should build and parse consistently', () => {
        const params = {
            session: 'my-session',
            window: 'window-1',
            pane: '2'
        };
        const built = buildTmuxSessionIdentifier(params);
        expect(built.success).toBe(true);
        const parsed = parseTmuxSessionIdentifier(built.identifier!);
        expect(parsed).toEqual(params);
    });
});
