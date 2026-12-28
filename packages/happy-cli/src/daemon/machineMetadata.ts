import os from 'node:os';
import type { MachineMetadata } from '@/api/types';
import { configuration } from '@/configuration';
import { projectPath } from '@/projectPath';
import { detectCLIAvailability } from '@/utils/detectCLI';
import { detectResumeSupport } from '@/resume/localHappyAgentAuth';
import packageJson from '../../package.json';

// Prepare initial metadata
// Suffix host with `-dev` for the HAPPY_VARIANT=dev variant so the dev daemon
// is visually distinct from the stable one in the machine list (they otherwise
// share the same hostname and look identical).
const hostSuffix = process.env.HAPPY_VARIANT === 'dev' ? '-dev' : '';
export const initialMachineMetadata: MachineMetadata = {
  delegation: 1,
  stewardBots: 1,
  stewardBotSkillIsolation: 1,
  scheduledTasks: 1,
  scheduledTasksGenericWebhook: 1,
  scheduledTasksAntigravity: 1,
  host: os.hostname() + hostSuffix,
  platform: os.platform(),
  happyCliVersion: packageJson.version,
  homeDir: os.homedir(),
  happyHomeDir: configuration.happyHomeDir,
  happyLibDir: projectPath(),
  cliAvailability: detectCLIAvailability(),
  magpieModelCatalog: 1,
  codexModelCatalog: 1,
  antigravityModelCatalog: 1,
  antigravityResume: 1,
  tailscaleDirect: 1,
  machineWorkspaceFiles: 1,
  resumeSupport: { ...detectResumeSupport(), rpcAvailable: true },
};
