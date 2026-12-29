import os from 'os';
import { accessSync, constants, existsSync, lstatSync, statSync } from 'fs';
import { join } from 'path';

export interface CLIAvailability {
  claude: boolean;
  codex: boolean;
  gemini: boolean;
  openclaw: boolean;
  detectedAt: number;
}

/**
 * Detects which CLI tools are available on this machine.
 * Looks the names up on PATH in-process: the daemon re-detects on its keep-alive, and a shell started
 * there blocks the whole daemon for as long as the OS holds it (2026-12-29: three hours).
 */
export function detectCLIAvailability(): CLIAvailability {
  const isWindows = os.platform() === 'win32';

  if (isWindows) {
    return detectWindows();
  }
  return detectPosix();
}

function detectPosix(): CLIAvailability {
  const pathEntries = (process.env.PATH ?? '').split(':').filter(Boolean);
  const commandExists = (name: string): boolean => pathEntries.some((dir) => isExecutableFile(join(dir, name)));

  const claude = commandExists('claude');
  const codex = commandExists('codex');
  const gemini = commandExists('gemini');

  // OpenClaw: check command, config file, or env var
  const openclawCommand = commandExists('openclaw');
  const openclawConfig = existsSync(join(os.homedir(), '.openclaw', 'openclaw.json'));
  const openclawEnv = !!process.env.OPENCLAW_GATEWAY_URL;
  const openclaw = openclawCommand || openclawConfig || openclawEnv;

  return { claude, codex, gemini, openclaw, detectedAt: Date.now() };
}

function detectWindows(): CLIAvailability {
  // Looks up Path in-process instead of asking powershell's Get-Command. The keep-alive
  // re-detects every 20s, and the shell spawn (node → cmd.exe → powershell.exe) flashed a
  // console window each time even with windowsHide.
  const pathEntries = (process.env.PATH ?? process.env.Path ?? '').split(';')
    .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean);
  const pathExt = (process.env.PATHEXT ?? '').split(';').map((ext) => ext.trim()).filter(Boolean);
  const extensions = [...(pathExt.length > 0 ? pathExt : ['.COM', '.EXE', '.BAT', '.CMD']), '.PS1'];
  const checkCommand = (name: string): boolean =>
    pathEntries.some((dir) => extensions.some((ext) => isCommandFile(join(dir, name + ext.toLowerCase()))));

  const claude = checkCommand('claude');
  const codex = checkCommand('codex');
  const gemini = checkCommand('gemini');

  // OpenClaw: check command, config file, or env var
  const openclawCommand = checkCommand('openclaw');
  const openclawConfig = existsSync(join(process.env.USERPROFILE || os.homedir(), '.openclaw', 'openclaw.json'));
  const openclawEnv = !!process.env.OPENCLAW_GATEWAY_URL;
  const openclaw = openclawCommand || openclawConfig || openclawEnv;

  return { claude, codex, gemini, openclaw, detectedAt: Date.now() };
}

function isExecutableFile(candidate: string): boolean {
  try {
    accessSync(candidate, constants.X_OK);
    return statSync(candidate).isFile();
  } catch {
    return false;
  }
}

/** A file, or a link that does not dangle. Directories named like `claude.exe` are not commands. */
function isCommandFile(candidate: string): boolean {
  try {
    const entry = lstatSync(candidate);
    if (entry.isFile()) return true;
    if (!entry.isSymbolicLink()) return false;
  } catch {
    return false;
  }
  try {
    return statSync(candidate).isFile();
  } catch (error) {
    // Node reports a WindowsApps execution alias (AppExecLink) as a link it cannot follow; only a
    // missing target means the link is broken.
    return (error as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}
