/**
 * `happy account`: manage several logins for one agent CLI on this machine.
 *
 * An account is a named set of environment variables (see
 * `agentAccounts/agentAccounts.ts`). `add` gives it its own directory and the
 * variable that points the agent there, then runs the agent's own sign-in in
 * that directory. The running daemon publishes the list to the apps within
 * about 20 seconds; nothing needs a restart.
 */

import chalk from 'chalk';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { configuration } from '@/configuration';
import {
    ACCOUNT_AGENTS,
    ACCOUNT_DIR_ENV,
    DEFAULT_ACCOUNT_ID,
    isAccountAgent,
    isValidAccountId,
    readAgentAccounts,
    resolveAgentAccount,
    writeAgentAccounts,
    type AccountAgent,
} from '@/agentAccounts/agentAccounts';

/** Each agent's own interactive sign-in, run with the account's variables. */
const LOGIN_COMMANDS: Record<AccountAgent, () => { command: string; args: string[] }> = {
    claude: () => ({ command: 'claude', args: ['auth', 'login'] }),
    codex: () => ({ command: 'codex', args: ['login'] }),
};

const USAGE = `
${chalk.bold('happy account')} - Several Claude or Codex logins on this machine

${chalk.bold('Usage:')}
  happy account list
  happy account add <agent> <id> [--label <label>] [--dir <path> | --env KEY=VALUE ...] [--no-login]
  happy account login <agent> <id>
  happy account label <agent> <id> <label>     (works for "default" too)
  happy account remove <agent> <id>

  <agent> is one of: ${ACCOUNT_AGENTS.join(', ')}
  <id> is lowercase letters, digits, - and _ (e.g. work, personal)

${chalk.bold('How an account is kept apart:')}
  claude  CLAUDE_CONFIG_DIR=<dir>
  codex   CODEX_HOME=<dir>
  Default <dir>: ${join(configuration.happyHomeDir, 'agent-accounts', '<agent>', '<id>')}
  --env replaces this with your own variables, e.g. --env ANTHROPIC_API_KEY=...
  Values may use ~ and \${VAR} from the daemon's environment.

${chalk.bold('Using an account:')}
  From the app: pick it next to the model when starting a session.
  From a terminal: happy --account work, happy codex --account work, ...
  Resume and fork keep the account a session started with.
`;

/** Read `--name value` out of `args`, removing both. */
function takeOption(args: string[], name: string): string | undefined {
    const index = args.indexOf(name);
    if (index === -1) return undefined;
    const value = args[index + 1];
    if (value === undefined) throw new Error(`${name} needs a value`);
    args.splice(index, 2);
    return value;
}

function parseAgentAndId(args: string[], allowDefault: boolean): { agent: AccountAgent; id: string } {
    const [agent, id] = args;
    if (!isAccountAgent(agent)) {
        throw new Error(`Unknown agent "${agent ?? ''}". Use one of: ${ACCOUNT_AGENTS.join(', ')}`);
    }
    if (!id || !isValidAccountId(id)) {
        throw new Error(`Account id must be lowercase letters, digits, - and _ (got "${id ?? ''}")`);
    }
    if (!allowDefault && id === DEFAULT_ACCOUNT_ID) {
        throw new Error(`"${DEFAULT_ACCOUNT_ID}" is this machine's own login and is always there`);
    }
    return { agent, id };
}

function runLogin(agent: AccountAgent, id: string): void {
    const account = resolveAgentAccount(agent, id, readAgentAccounts());
    const { command, args } = LOGIN_COMMANDS[agent]();
    console.log(chalk.gray(`Running ${[command, ...args].join(' ')} with ${Object.keys(account.env).join(', ')} set for "${id}"...`));
    const result = spawnSync(command, args, { stdio: 'inherit', env: { ...process.env, ...account.env } });
    if (result.error) {
        throw new Error(`Could not run ${command}: ${result.error.message}`);
    }
    if (result.status !== 0) {
        throw new Error(`${command} exited with ${result.status}. Try again with: happy account login ${agent} ${id}`);
    }
}

function listAccounts(): void {
    const registry = readAgentAccounts();
    for (const agent of ACCOUNT_AGENTS) {
        const accounts = registry.accounts.filter((a) => a.agent === agent);
        console.log(chalk.bold(agent));
        console.log(`  ${DEFAULT_ACCOUNT_ID.padEnd(16)} ${registry.defaultLabels?.[agent] ?? 'Default'} ${chalk.gray("(this machine's own login)")}`);
        for (const account of accounts) {
            console.log(`  ${account.id.padEnd(16)} ${account.label} ${chalk.gray(Object.keys(account.env).join(', '))}`);
        }
    }
}

function addAccount(args: string[]): void {
    const rest = [...args];
    const label = takeOption(rest, '--label');
    const dir = takeOption(rest, '--dir');
    const noLogin = rest.includes('--no-login');
    const env: Record<string, string> = {};
    for (let value = takeOption(rest, '--env'); value !== undefined; value = takeOption(rest, '--env')) {
        const eq = value.indexOf('=');
        if (eq <= 0) throw new Error(`--env needs KEY=VALUE, got "${value}"`);
        env[value.slice(0, eq)] = value.slice(eq + 1);
    }
    const { agent, id } = parseAgentAndId(rest.filter((a) => a !== '--no-login'), false);
    if (dir !== undefined && Object.keys(env).length > 0) {
        throw new Error('Use either --dir or --env, not both');
    }

    const registry = readAgentAccounts();
    if (registry.accounts.some((a) => a.agent === agent && a.id === id)) {
        throw new Error(`${agent} account "${id}" already exists`);
    }
    const usesDir = Object.keys(env).length === 0;
    if (usesDir) {
        env[ACCOUNT_DIR_ENV[agent]] = dir ?? join(configuration.happyHomeDir, 'agent-accounts', agent, id);
    }
    registry.accounts.push({ agent, id, label: label ?? id.charAt(0).toUpperCase() + id.slice(1), env });
    writeAgentAccounts(registry);

    if (usesDir) {
        mkdirSync(resolveAgentAccount(agent, id, registry).env[ACCOUNT_DIR_ENV[agent]], { recursive: true, mode: 0o700 });
    }
    console.log(chalk.green(`Added ${agent} account "${id}".`));
    if (usesDir && !noLogin && process.stdin.isTTY) {
        runLogin(agent, id);
    } else if (usesDir) {
        console.log(`Sign it in with: ${chalk.cyan(`happy account login ${agent} ${id}`)}`);
    }
}

function labelAccount(args: string[]): void {
    const { agent, id } = parseAgentAndId(args, true);
    const label = args.slice(2).join(' ').trim();
    if (!label) throw new Error('Give the new label, e.g. happy account label claude work "Work (Team plan)"');
    const registry = readAgentAccounts();
    if (id === DEFAULT_ACCOUNT_ID) {
        registry.defaultLabels = { ...registry.defaultLabels, [agent]: label };
    } else {
        const account = registry.accounts.find((a) => a.agent === agent && a.id === id);
        if (!account) throw new Error(`No ${agent} account "${id}"`);
        account.label = label;
    }
    writeAgentAccounts(registry);
    console.log(chalk.green(`${agent} account "${id}" is now labelled "${label}".`));
}

function removeAccount(args: string[]): void {
    const { agent, id } = parseAgentAndId(args, false);
    const registry = readAgentAccounts();
    const account = registry.accounts.find((a) => a.agent === agent && a.id === id);
    if (!account) throw new Error(`No ${agent} account "${id}"`);
    registry.accounts = registry.accounts.filter((a) => a !== account);
    writeAgentAccounts(registry);
    console.log(chalk.green(`Removed ${agent} account "${id}".`));
    const dir = account.env[ACCOUNT_DIR_ENV[agent]];
    if (dir) {
        console.log(chalk.gray(`Its login and transcripts are still in ${dir}; delete that folder to remove them.`));
    }
}

export async function handleAccountCommand(args: string[]): Promise<void> {
    const [subcommand, ...rest] = args;
    switch (subcommand) {
        case undefined:
        case 'list':
        case 'ls':
            listAccounts();
            return;
        case 'add':
            addAccount(rest);
            return;
        case 'login': {
            const { agent, id } = parseAgentAndId(rest, false);
            runLogin(agent, id);
            return;
        }
        case 'label':
        case 'rename':
            labelAccount(rest);
            return;
        case 'remove':
        case 'rm':
            removeAccount(rest);
            return;
        default:
            console.log(USAGE);
    }
}
