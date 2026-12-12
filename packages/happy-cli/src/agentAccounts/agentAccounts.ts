/**
 * Agent accounts: several logins for one agent CLI on one machine.
 *
 * Each account is a named set of environment variables that points the agent
 * at its own login, kept in `<happyHome>/agent-accounts.json` on the machine:
 *
 * - claude: `CLAUDE_CONFIG_DIR` (its own credentials, settings and transcripts)
 * - codex:  `CODEX_HOME`
 *
 * Only ids and labels ever leave the machine (machine metadata, session
 * metadata, the spawn RPC). The environment, which may hold API keys, stays in
 * the file. The machine's ordinary login is the implicit `default` account.
 *
 * A session picks its account with `--account <id>`. The variables are applied
 * to the agent process only, never to the Happy process itself, so an account's
 * `HOME` does not move `~/.happy`.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { configuration } from '@/configuration';
import { expandEnvironmentVariables } from '@/utils/expandEnvVars';

/** Agents whose login can be switched per session. */
export const ACCOUNT_AGENTS = ['claude', 'codex'] as const;
export type AccountAgent = (typeof ACCOUNT_AGENTS)[number];

/** The machine's own login: no variables applied. */
export const DEFAULT_ACCOUNT_ID = 'default';

/** Variable that points each agent at an account directory, for `happy account add`. */
export const ACCOUNT_DIR_ENV: Record<AccountAgent, string> = {
    claude: 'CLAUDE_CONFIG_DIR',
    codex: 'CODEX_HOME',
};

const ACCOUNT_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;

const AgentAccountSchema = z.object({
    agent: z.enum(ACCOUNT_AGENTS),
    id: z.string().regex(ACCOUNT_ID_PATTERN),
    label: z.string().min(1),
    env: z.record(z.string(), z.string()),
});

const RegistrySchema = z.object({
    version: z.literal(1),
    /** Label for each agent's `default` account, e.g. "Personal". */
    defaultLabels: z.record(z.string(), z.string()).optional(),
    accounts: z.array(AgentAccountSchema),
});

export type AgentAccount = z.infer<typeof AgentAccountSchema>;
export type AgentAccountRegistry = z.infer<typeof RegistrySchema>;

/** What the apps see: one row per account, `default` first. */
export type PublishedAgentAccount = { id: string; label: string };
export type PublishedAgentAccounts = Partial<Record<AccountAgent, PublishedAgentAccount[]>>;

/** The account a session runs under, as recorded in its metadata. */
export type SessionAgentAccount = {
    id: string;
    label: string;
    /** Variables for the agent process; empty for `default`. */
    env: Record<string, string>;
};

export const agentAccountsFile = (): string => join(configuration.happyHomeDir, 'agent-accounts.json');

export function isAccountAgent(agent: string | undefined): agent is AccountAgent {
    return (ACCOUNT_AGENTS as readonly string[]).includes(agent ?? '');
}

export function isValidAccountId(id: string): boolean {
    return ACCOUNT_ID_PATTERN.test(id);
}

/** Read the registry; a missing file is an empty one. A corrupt file throws. */
export function readAgentAccounts(file: string = agentAccountsFile()): AgentAccountRegistry {
    if (!existsSync(file)) {
        return { version: 1, accounts: [] };
    }
    const parsed = RegistrySchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
    if (!parsed.success) {
        throw new Error(`${file} is not a valid agent accounts file: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    }
    return parsed.data;
}

/** Write the registry atomically, readable by the user only (it may hold keys). */
export function writeAgentAccounts(registry: AgentAccountRegistry, file: string = agentAccountsFile()): void {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(registry, null, 2) + '\n', { mode: 0o600 });
    renameSync(tmp, file);
}

/**
 * The accounts the apps can pick from, per agent. An agent appears only when it
 * has at least one account besides `default`, so an app shows its picker
 * exactly when there is a choice.
 */
export function publishAgentAccounts(registry: AgentAccountRegistry): PublishedAgentAccounts | undefined {
    const published: PublishedAgentAccounts = {};
    for (const agent of ACCOUNT_AGENTS) {
        const accounts = registry.accounts.filter((a) => a.agent === agent);
        if (accounts.length === 0) continue;
        published[agent] = [
            { id: DEFAULT_ACCOUNT_ID, label: registry.defaultLabels?.[agent] ?? 'Default' },
            ...accounts.map((a) => ({ id: a.id, label: a.label })),
        ];
    }
    return Object.keys(published).length > 0 ? published : undefined;
}

/**
 * Resolve `id` for `agent` to the account a session runs under. `~` and
 * `${VAR}` in values expand against `sourceEnv` (the machine's own HOME, not
 * an account's). Throws for an account this machine does not have.
 */
export function resolveAgentAccount(
    agent: AccountAgent,
    id: string,
    registry: AgentAccountRegistry,
    sourceEnv: NodeJS.ProcessEnv = process.env,
): SessionAgentAccount {
    if (id === DEFAULT_ACCOUNT_ID) {
        return { id, label: registry.defaultLabels?.[agent] ?? 'Default', env: {} };
    }
    const account = registry.accounts.find((a) => a.agent === agent && a.id === id);
    if (!account) {
        const known = registry.accounts.filter((a) => a.agent === agent).map((a) => a.id);
        throw new Error(`No ${agent} account "${id}" on this machine (known: ${[DEFAULT_ACCOUNT_ID, ...known].join(', ')}). Add it with: happy account add ${agent} ${id}`);
    }
    const home = sourceEnv.HOME || homedir();
    const tildeExpanded = Object.fromEntries(
        Object.entries(account.env).map(([key, value]) => [key, value.replace(/^~(?=\/|$)/, home)]),
    );
    return { id: account.id, label: account.label, env: expandEnvironmentVariables(tildeExpanded, sourceEnv) };
}

/**
 * The account chosen for this process with `--account`, set once by the entry
 * point before the agent starts. Held here rather than in an environment
 * variable so the agent, its tools and any `happy` they start do not inherit it.
 * Exported as a live binding for messages that name the login.
 */
export let selectedAccountId: string | undefined;

/**
 * Remove `--account <id>` from `args` and remember it. Returns an error message
 * for a malformed flag, which the caller reports.
 */
export function takeAccountFlag(args: string[]): string | undefined {
    const index = args.indexOf('--account');
    if (index === -1) return undefined;
    const id = args[index + 1];
    args.splice(index, 2);
    if (!id || !isValidAccountId(id)) {
        return `--account needs an account id (lowercase letters, digits, - and _), got ${id === undefined ? 'nothing' : `"${id}"`}`;
    }
    selectedAccountId = id;
    return undefined;
}

/**
 * The account this session runs under, or undefined when none was chosen (the
 * machine's own login, recorded as nothing so older apps see no change).
 */
export function sessionAgentAccount(agent: AccountAgent): SessionAgentAccount | undefined {
    if (selectedAccountId === undefined || selectedAccountId === DEFAULT_ACCOUNT_ID) {
        return undefined;
    }
    return resolveAgentAccount(agent, selectedAccountId, readAgentAccounts());
}

/**
 * Session metadata fields for `account`. Both keys are always present
 * (undefined for the default login, which JSON drops), so spreading them
 * over older metadata also clears a login the session no longer runs on.
 */
export function agentAccountMetadata(account: SessionAgentAccount | undefined): { agentAccountId: string | undefined; agentAccountLabel: string | undefined } {
    return { agentAccountId: account?.id, agentAccountLabel: account?.label };
}
