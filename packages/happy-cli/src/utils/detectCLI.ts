import { execSync } from 'child_process';
import os from 'os';
import { accessSync, constants, existsSync, statSync } from 'fs';
import { delimiter, join } from 'path';

export interface CLIAvailability {
  ask: boolean;
  claude: boolean;
  codex: boolean;
  gemini: boolean;
  opencode: boolean;
  antigravity?: boolean;
  openclaw: boolean;
  detectedAt: number;
}

/**
 * Detects which CLI tools are available on this machine.
 * Cross-platform: scans PATH executables directly on POSIX (zero subprocess forks)
 * and uses Get-Command on Windows.
 */
export function detectCLIAvailability(): CLIAvailability {
  const isWindows = os.platform() === 'win32';

  if (isWindows) {
    return detectWindows();
  }
  return detectPosix();
}

function isExecutableFile(filePath: string): boolean {
  try {
    const info = statSync(filePath);
    if (!info.isFile() || (info.mode & 0o111) === 0) {
      return false;
    }
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function commandExistsInPath(command: string, pathDirs: readonly string[]): boolean {
  if (!command) return false;
  if (command.includes('/')) {
    return isExecutableFile(command);
  }
  for (const dir of pathDirs) {
    if (isExecutableFile(join(dir, command))) {
      return true;
    }
  }
  return false;
}

const DEFAULT_POSIX_PATH = '/usr/local/bin:/usr/bin:/bin';

function detectPosix(): CLIAvailability {
  const rawPath = process.env.PATH === undefined ? DEFAULT_POSIX_PATH : process.env.PATH;
  const pathDirs = rawPath.split(delimiter).filter(Boolean);
  const claude = commandExistsInPath('claude', pathDirs);
  const codex = commandExistsInPath('codex', pathDirs);
  const gemini = commandExistsInPath('gemini', pathDirs);
  const opencode = commandExistsInPath('opencode', pathDirs);

  // OpenClaw: check command, config file, or env var
  const openclawCommand = commandExistsInPath('openclaw', pathDirs);
  const openclawConfig = existsSync(join(os.homedir(), '.openclaw', 'openclaw.json'));
  const openclawEnv = !!process.env.OPENCLAW_GATEWAY_URL;
  const openclaw = openclawCommand || openclawConfig || openclawEnv;

  return {
    ask: true,
    claude,
    codex,
    gemini,
    opencode,
    antigravity: commandExistsInPath('agy', pathDirs) || existsSync(join(os.homedir(), '.local/bin/agy')),
    openclaw,
    detectedAt: Date.now(),
  };
}

function detectWindows(): CLIAvailability {
  const checkCommand = (name: string): boolean => {
    try {
      execSync(`powershell -NoProfile -Command "Get-Command ${name} -ErrorAction SilentlyContinue"`, { stdio: 'ignore', windowsHide: true });
      return true;
    } catch {
      return false;
    }
  };

  const claude = checkCommand('claude');
  const codex = checkCommand('codex');
  const gemini = checkCommand('gemini');
  const opencode = checkCommand('opencode');

  // OpenClaw: check command, config file, or env var
  const openclawCommand = checkCommand('openclaw');
  const openclawConfig = existsSync(join(process.env.USERPROFILE || os.homedir(), '.openclaw', 'openclaw.json'));
  const openclawEnv = !!process.env.OPENCLAW_GATEWAY_URL;
  const openclaw = openclawCommand || openclawConfig || openclawEnv;

  return { ask: true, claude, codex, gemini, opencode, antigravity: checkCommand('agy'), openclaw, detectedAt: Date.now() };
}
