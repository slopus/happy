import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  readCredentials: vi.fn(),
  readSettings: vi.fn(),
  clearCredentials: vi.fn(),
  clearMachineId: vi.fn(),
  authAndSetupMachineIfNeeded: vi.fn(),
  stopDaemon: vi.fn(),
  checkIfDaemonRunningAndCleanupStaleState: vi.fn(),
  ensureDaemonRunning: vi.fn(),
}));

vi.mock('@/persistence', () => ({
  readCredentials: mocks.readCredentials,
  readSettings: mocks.readSettings,
  clearCredentials: mocks.clearCredentials,
  clearMachineId: mocks.clearMachineId,
}));
vi.mock('@/ui/auth', () => ({ authAndSetupMachineIfNeeded: mocks.authAndSetupMachineIfNeeded }));
vi.mock('@/configuration', () => ({ configuration: { happyHomeDir: '/tmp/happy-auth-test' } }));
vi.mock('./desktopAuth', () => ({ handleDesktopAuth: vi.fn() }));
vi.mock('@/daemon/controlClient', () => ({
  stopDaemon: mocks.stopDaemon,
  checkIfDaemonRunningAndCleanupStaleState: mocks.checkIfDaemonRunningAndCleanupStaleState,
}));
vi.mock('@/daemon/ensureDaemonRunning', () => ({ ensureDaemonRunning: mocks.ensureDaemonRunning }));
vi.mock('@/ui/logger', () => ({ logger: { debug: vi.fn(), warn: vi.fn() } }));

import { handleAuthCommand } from './auth';

class Exit extends Error {
  constructor(readonly code: number | undefined) { super(`exit ${code}`); }
}

let printed: string[];
const output = () => printed.join('\n');

beforeEach(() => {
  vi.clearAllMocks();
  printed = [];
  vi.spyOn(console, 'log').mockImplementation((...args) => { printed.push(args.join(' ')); });
  vi.spyOn(console, 'error').mockImplementation((...args) => { printed.push(args.join(' ')); });
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => { throw new Exit(code); }) as never);
  mocks.readCredentials.mockResolvedValue({ token: 'token' });
  mocks.readSettings.mockResolvedValue({ machineId: 'machine-1' });
  mocks.authAndSetupMachineIfNeeded.mockResolvedValue({ credentials: { token: 'token' }, machineId: 'machine-2' });
  mocks.ensureDaemonRunning.mockResolvedValue(undefined);
  mocks.checkIfDaemonRunningAndCleanupStaleState.mockResolvedValue(true);
});

afterEach(() => { vi.restoreAllMocks(); });

describe('happy auth login', () => {
  it('starts the daemon when already authenticated, without asking to sign in again', async () => {
    await handleAuthCommand(['login']);

    expect(mocks.authAndSetupMachineIfNeeded).not.toHaveBeenCalled();
    expect(mocks.ensureDaemonRunning).toHaveBeenCalledTimes(1);
    expect(output()).toContain('Already authenticated');
    expect(output()).toContain('Daemon running');
  });

  it('starts the daemon after a new login', async () => {
    mocks.readCredentials.mockResolvedValue(null);
    mocks.readSettings.mockResolvedValue(null);

    await handleAuthCommand(['login']);

    expect(mocks.authAndSetupMachineIfNeeded).toHaveBeenCalledTimes(1);
    expect(mocks.ensureDaemonRunning).toHaveBeenCalledTimes(1);
    expect(mocks.authAndSetupMachineIfNeeded.mock.invocationCallOrder[0])
      .toBeLessThan(mocks.ensureDaemonRunning.mock.invocationCallOrder[0]);
  });

  it('--force stops the daemon and clears the login before signing in and starting it again', async () => {
    await handleAuthCommand(['login', '--force']);

    const order = [mocks.stopDaemon, mocks.clearCredentials, mocks.clearMachineId, mocks.authAndSetupMachineIfNeeded, mocks.ensureDaemonRunning]
      .map(mock => mock.mock.invocationCallOrder[0]);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(mocks.ensureDaemonRunning).toHaveBeenCalledTimes(1);
  });

  it('does not start the daemon when signing in fails, and exits 1', async () => {
    mocks.readCredentials.mockResolvedValue(null);
    mocks.authAndSetupMachineIfNeeded.mockRejectedValue(new Error('Authentication failed or was cancelled'));

    await expect(handleAuthCommand(['login'])).rejects.toMatchObject({ code: 1 });
    expect(mocks.ensureDaemonRunning).not.toHaveBeenCalled();
  });

  it('warns, but still succeeds, when the daemon does not come up', async () => {
    mocks.checkIfDaemonRunningAndCleanupStaleState.mockResolvedValue(false);

    await expect(handleAuthCommand(['login'])).resolves.toBeUndefined();
    expect(output()).toContain('Daemon did not start');
  });

  it.each([
    ['starting the daemon throws', () => mocks.ensureDaemonRunning.mockRejectedValue(new Error('Invalid daemon state: daemon.control.json'))],
    ['checking the daemon throws', () => mocks.checkIfDaemonRunningAndCleanupStaleState.mockRejectedValue(new Error('Cannot verify daemon lock'))],
  ])('still succeeds when %s: the login is already done', async (_, arrange) => {
    arrange();

    await expect(handleAuthCommand(['login'])).resolves.toBeUndefined();
    expect(output()).toContain('Already authenticated');
    expect(output()).toContain('Daemon did not start');
    expect(process.exit).not.toHaveBeenCalled();
  });
});

describe('happy auth status', () => {
  it('never starts the daemon', async () => {
    await handleAuthCommand(['status']);

    expect(mocks.ensureDaemonRunning).not.toHaveBeenCalled();
  });
});
