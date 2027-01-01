import {
  stripClientTurnPromptBlocks,
  stripSaycodeOwnedPromptBlocks,
  wrapClientTurnPrompt,
} from '@slopus/happy-wire';

export type PromptProvenance =
  | 'saycode'
  | 'always-on'
  | 'selected-feature'
  | 'operational'
  | 'client-composed';

/**
 * `always-on` blocks are product plumbing, not Saycode-owned behavioral
 * guidance: `saycodeSystemPromptEnabled: false` never removes them. The chat
 * title instruction is the only current member — every client's chat list
 * depends on the `change_title` tool actually being called, and that tool
 * stays registered even when Saycode prompts are off (see claudePrompt.ts,
 * codexPrompt.ts, and geminiPrompt.ts). Settings UI should render `always-on`
 * blocks as non-toggleable and say so, rather than omitting them from the list.
 */
export const PROMPT_BLOCK_PROVENANCE = {
  'common:agent-orchestration': 'saycode',
  'common:api-gateway': 'saycode',
  'common:development-guidance': 'saycode',
  'common:next-steps': 'saycode',
  'claude:title': 'always-on',
  'claude:co-authored-credit': 'saycode',
  'claude:orchestrator': 'selected-feature',
  'claude:worker-delegation': 'saycode',
  'claude:connector-guidance': 'operational',
  'claude:automation-delivery': 'operational',
  'claude:ax-base': 'saycode',
  'claude:ax-step-guide': 'selected-feature',
  'claude:ax-dynamic-context': 'selected-feature',
  'codex:title': 'always-on',
  'codex:connector-guidance': 'operational',
  'gemini:title': 'always-on',
  'client:append-system-prompt': 'client-composed',
} as const satisfies Record<string, PromptProvenance>;

/** Saycode-owned blocks controlled only by the existing master prompt switch. */
export const SAYCODE_MASTER_PROMPT_PROVENANCE_IDS = ['common:api-gateway'] as const satisfies readonly PromptBlockId[];

export type PromptBlockId = keyof typeof PROMPT_BLOCK_PROVENANCE;

export function resolveInitialSaycodeAppendSystemPrompt(input: {
  appendSystemPrompt: string | undefined;
  saycodeSystemPromptEnabled: boolean | undefined;
}): string | undefined {
  return resolveSaycodeAppendSystemPromptForMessage({
    current: undefined,
    incoming: input.appendSystemPrompt,
    hasIncoming: true,
    saycodeSystemPromptEnabled: input.saycodeSystemPromptEnabled,
  });
}

export function resolveSaycodeAppendSystemPromptForMessage(input: {
  current: string | undefined;
  incoming?: string | null;
  hasIncoming: boolean;
  saycodeSystemPromptEnabled: boolean | undefined;
}): string | undefined {
  const resolved = input.hasIncoming ? input.incoming || undefined : input.current;
  // A client-local block is valid only while that client supplies appendSystemPrompt.
  // Another client may omit the field to preserve user/project context; remove just
  // the stale local block instead of clearing the whole cached prompt.
  const currentClientPrompt = input.hasIncoming
    ? resolved
    : stripClientTurnPromptBlocks(resolved);
  return input.saycodeSystemPromptEnabled === false
    ? stripSaycodeOwnedPromptBlocks(currentClientPrompt)
    : currentClientPrompt;
}

const CLIENT_TURN_BLOCK_CANDIDATE = /^<!-- saycode:client-turn-prompt:([a-z0-9]+-[a-z0-9]+):start -->\n[\s\S]*?\n<!-- saycode:client-turn-prompt:\1:end -->$/gm;

/**
 * Splits a client append prompt into the context that stays for the thread and the
 * client-turn blocks valid for this turn only. A candidate counts only when the wire
 * validator would remove it on its own, so marker-like user text stays standing.
 */
export function splitClientTurnPromptBlocks(prompt: string | undefined): { standing: string | undefined; turn: string | undefined } {
  if (!prompt) return { standing: prompt, turn: undefined };
  const blocks = clientTurnPromptBlocks(prompt);
  return {
    standing: stripClientTurnPromptBlocks(prompt),
    turn: blocks.length > 0 ? blocks.join('\n\n') : undefined,
  };
}

function clientTurnPromptBlockMatches(prompt: string | undefined): Array<{ block: string; at: number }> {
  if (!prompt) return [];
  return [...prompt.matchAll(CLIENT_TURN_BLOCK_CANDIDATE)]
    .map((match) => ({ block: match[0], at: match.index }))
    .filter(({ block }) => stripClientTurnPromptBlocks(block) === undefined);
}

/** Legacy Desktop wraps Saycode instructions that session profiles send as plain text.
 * Preserve every body and separator, including the order of repeated blocks. */
export function legacyProfileText(prompt: string): string {
  let text = prompt;
  for (const { block, at } of clientTurnPromptBlockMatches(prompt).reverse()) {
    const body = block.slice(block.indexOf('\n') + 1, block.lastIndexOf('\n'));
    text = text.slice(0, at) + body + text.slice(at + block.length);
  }
  return text;
}

// Slash commands need the first position. An absolute path is ordinary user input.
export function isPromptCommand(text: string): boolean {
  return /^\/[^\s./\\]+(?:\s|$)/.test(text.trimStart());
}

// A second text item, never part of the typed prompt. Some provider histories
// flatten input items, so retain an integrity token for the rewind picker.
export function turnReference(prompt: string): string {
  const body = prompt.replace(CLIENT_TURN_BLOCK_CANDIDATE, block =>
    stripClientTurnPromptBlocks(block) === undefined ? block.slice(block.indexOf('\n') + 1, block.lastIndexOf('\n')) : block).trim();
  const token = clientTurnBlockToken(wrapClientTurnPrompt(body) ?? '');
  return '\n\n[Saycode context for this request ' + token + ']\n' + body;
}

// Check the exact delivered body. Quoted context inside it must not be unwrapped again.
export function rewindUserText(text: string): string {
  for (const match of text.matchAll(/\n\n\[Saycode context for this request ([a-z0-9]+-[a-z0-9]+)\]\n/g)) {
    const start = match.index + match[0].length;
    if (parseInt(match[1], 36) !== text.length - start) continue;
    const block = wrapClientTurnPrompt(text.slice(start));
    if (block && clientTurnBlockToken(block) === match[1]) return text.slice(0, match.index).trimEnd();
  }
  // Legacy runners prefixed the prompt with verified blocks.
  if (!text.startsWith('<!-- saycode:client-turn-prompt:')) return text;
  let start = 0;
  for (const { at, block } of clientTurnPromptBlockMatches(text)) {
    if (at !== start || !text.startsWith('\n\n', at + block.length)) break;
    start += block.length + 2;
  }
  return text.slice(start);
}

export function clientTurnPromptBlocks(prompt: string | undefined): string[] {
  return clientTurnPromptBlockMatches(prompt).map(({ block }) => block);
}

/**
 * What a provider that started with `launched` still lacks for a message carrying `next`.
 *
 * A system prompt is fixed when its provider starts, so a different prompt used to mean a new
 * provider — seconds of startup on a turn whose only difference was one client-turn block (a
 * guide for this question, a hint for this turn's difficulty). Those blocks can travel with the
 * turn input instead, as they already do for Codex (`buildCodexTurnPrompt`).
 *
 * `added` is the client-turn blocks only `next` has, to send with the turn. `restart` is true
 * when that is not enough: the standing context differs, or `next` dropped a block the provider
 * started with and would keep following.
 */
export function clientTurnPromptChange(
  launched: string | undefined,
  next: string | undefined,
): { restart: boolean; added: string | undefined } {
  const launchedBlocks = clientTurnPromptBlocks(launched);
  const nextBlocks = clientTurnPromptBlocks(next);
  const added = nextBlocks.filter((block) => !launchedBlocks.includes(block));
  return {
    restart: (stripClientTurnPromptBlocks(launched) ?? '') !== (stripClientTurnPromptBlocks(next) ?? '')
      || launchedBlocks.some((block) => !nextBlocks.includes(block)),
    added: added.length > 0 ? added.join('\n\n') : undefined,
  };
}

/**
 * For a provider that keeps running while its standing instructions changed (a live shell rules out a
 * restart): what to tell it with a turn. New paragraphs go in full, dropped ones by their opening. A
 * client-turn block only `next` has is not repeated here: it already travels as `added` above.
 */
export function standingPromptUpdate(launched: string | undefined, next: string | undefined): string | undefined {
  const paragraphs = (prompt: string | undefined) => (prompt ?? '').split(/\n{2,}/).filter((paragraph) => paragraph.trim());
  const before = paragraphs(legacyProfileText(launched ?? ''));
  const after = paragraphs(legacyProfileText(next ?? ''));
  const added = paragraphs(stripClientTurnPromptBlocks(next)).filter((paragraph) => !before.includes(paragraph));
  const dropped = before.filter((paragraph) => !after.includes(paragraph))
    .map((paragraph) => paragraph.trim().split('\n')[0])
    .map((opening) => `- ${opening.length > 80 ? `${opening.slice(0, 80)}…` : opening}`);
  if (added.length === 0 && dropped.length === 0) return undefined;
  return [
    'The standing instructions from the app changed after this process started. From this request on, the following replaces what the system prompt says and any earlier replacement.',
    ...(dropped.length ? [`These system prompt paragraphs, named by how they begin, do not apply:\n${dropped.join('\n')}`] : []),
    ...(added.length ? ['These instructions apply:', ...added] : []),
  ].join('\n\n');
}

/** In front of an update that differs from the last one sent: each update is measured against the launched prompt only. */
export const STANDING_PROMPT_SUPERSEDED = 'The replacement sent with an earlier request no longer applies.';

/** Once, on the first turn back on the launched instructions: the model otherwise keeps following the last update. */
export const STANDING_PROMPT_RESTORED = `The standing instructions in the system prompt apply again in full. ${STANDING_PROMPT_SUPERSEDED}`;

export const clientTurnBlockToken = (block: string) => /^<!-- saycode:client-turn-prompt:([a-z0-9]+-[a-z0-9]+):start -->/.exec(block)?.[1] ?? '?';

/**
 * Takes out the client-turn blocks the client marked as belonging to one turn (`turnOnlyPromptTokens`).
 *
 * `provider` is what a provider's system prompt may hold and what a restart is decided on; `turnOnly`
 * always travels with its turn. Without this a provider *started* by such a turn would hold the block
 * and need a restart on the very next turn, which no longer carries it.
 */
export function splitTurnOnlyPromptBlocks(
  prompt: string | undefined,
  tokens: readonly string[] | undefined,
): { provider: string | undefined; turnOnly: string | undefined } {
  const marked = tokens?.length
    ? clientTurnPromptBlockMatches(prompt).filter(({ block }) => tokens.includes(clientTurnBlockToken(block)))
    : [];
  if (!prompt || marked.length === 0) return { provider: prompt, turnOnly: undefined };
  let provider = prompt;
  // Last block first, by position: earlier positions stay valid, and a copy of a block's text quoted
  // inside a line is never taken for the block.
  for (const { block, at } of [...marked].reverse()) {
    const before = provider.slice(0, at).replace(/\n+$/, '');
    const after = provider.slice(at + block.length).replace(/^\n+/, '');
    provider = before && after ? `${before}\n\n${after}` : before || after;
  }
  return { provider: provider || undefined, turnOnly: marked.map(({ block }) => block).join('\n\n') };
}

/**
 * For a log line: which part of the prompt differs. Block tokens are envelope checksums, never prompt text.
 * A standing context change lists the lengths of the paragraphs only one side has (at most 20), which is
 * enough to tell which composed block moved (each has a recognisable size) without logging any of it.
 * A change no paragraph shows (order, repeats, blank lines) gives the two total lengths instead.
 */
export function describeClientPromptChange(launched: string | undefined, next: string | undefined): string {
  const tokens = (prompt: string | undefined) => clientTurnPromptBlocks(prompt).map(clientTurnBlockToken);
  const before = tokens(launched);
  const after = tokens(next);
  const standingLaunched = stripClientTurnPromptBlocks(launched) ?? '';
  const standingNext = stripClientTurnPromptBlocks(next) ?? '';
  const standingBefore = standingLaunched.split(/\n{2,}/).filter(Boolean);
  const standingAfter = standingNext.split(/\n{2,}/).filter(Boolean);
  const standingChange = [
    ...standingBefore.filter((paragraph) => !standingAfter.includes(paragraph)).map((paragraph) => `-${paragraph.length}`),
    ...standingAfter.filter((paragraph) => !standingBefore.includes(paragraph)).map((paragraph) => `+${paragraph.length}`),
  ];
  const standingDetail = standingChange.length === 0
    ? `len ${standingLaunched.length}→${standingNext.length}`
    : [...standingChange.slice(0, 20), ...(standingChange.length > 20 ? [`…+${standingChange.length - 20}`] : [])].join(' ');
  return [
    standingLaunched !== standingNext ? `standing context [${standingDetail}]` : undefined,
    ...after.filter((token) => !before.includes(token)).map((token) => `+${token}`),
    ...before.filter((token) => !after.includes(token)).map((token) => `-${token}`),
  ].filter(Boolean).join(' ') || 'same';
}

/**
 * Individually toggleable Saycode-owned prompt blocks. Provider title blocks
 * are deliberately excluded — they are `always-on` (see
 * PROMPT_BLOCK_PROVENANCE) and never represented as a preference here.
 */
export type SaycodePromptBlockName =
  | 'agentOrchestration'
  | 'coAuthoredCredit'
  | 'workerDelegation'
  | 'axBase'
  | 'developmentGuidance'
  | 'nextSteps';

/**
 * `archiveRequest` is a client capability with no prompt block of its own: "the client sending
 * this turn archives the conversation when the agent asks" (Saycode specs/chat-agent-self-archive).
 * It rides here so it reaches the runners turn by turn exactly like `nextSteps`.
 *
 * `automationDelivery` says "the app sends this scheduled turn's result itself" (Saycode
 * specs/automation-result-channel-delivery R9). The daemon sets it as the message's top-level
 * `meta.automationDelivery`, on that one turn; it joins the turn's blocks here. Its block
 * (`claude:automation-delivery`) is operational plumbing, not a preference a user turns off.
 */
export type SaycodePromptBlockOverrides = Partial<Record<SaycodePromptBlockName, boolean>> & { archiveRequest?: boolean; automationDelivery?: boolean };

const TURN_SCOPED_KEYS = ['nextSteps', 'archiveRequest', 'automationDelivery'] as const;

/**
 * Ties each toggle to its entry in {@link PROMPT_BLOCK_PROVENANCE}. Without this link
 * the two catalogs drift: a settings UI reads the provenance map to decide what is
 * Saycode-owned, but the toggles live in a separate union, so a new owned block can
 * silently ship with no user control (or a toggle can outlive its block). The
 * `satisfies` clause catches a missing/misspelled id at compile time; the companion
 * test catches an owned block that never got a toggle.
 */
export const SAYCODE_PROMPT_BLOCK_PROVENANCE_IDS = {
  agentOrchestration: 'common:agent-orchestration',
  coAuthoredCredit: 'claude:co-authored-credit',
  workerDelegation: 'claude:worker-delegation',
  axBase: 'claude:ax-base',
  developmentGuidance: 'common:development-guidance',
  nextSteps: 'common:next-steps',
} as const satisfies Record<SaycodePromptBlockName, PromptBlockId>;

/**
 * Resolves whether one Saycode-owned block should render, given an optional
 * per-block override and the legacy on/off value. A per-block override always
 * wins. Delegation blocks are product capabilities and default on independently
 * from the master switch, and development guidance stays on without a value because a
 * client from before its switch sends none; the remaining blocks inherit the legacy value.
 * Missing legacy value defaults to enabled, matching the existing wire
 * compatibility rule for older clients/runtimes.
 */
export function isSaycodePromptBlockEnabled(
  blockName: SaycodePromptBlockName,
  overrides: SaycodePromptBlockOverrides | undefined,
  saycodeSystemPromptEnabled: boolean | undefined,
): boolean {
  const override = overrides?.[blockName];
  // A client capability, not a preference: on only when this turn's client said it
  // draws the card, and still under the master switch (specs/desktop-next-steps-card).
  if (blockName === 'nextSteps') return override === true && saycodeSystemPromptEnabled !== false;
  if (override !== undefined) return override;
  if (blockName === 'agentOrchestration' || blockName === 'workerDelegation' || blockName === 'developmentGuidance') return true;
  return saycodeSystemPromptEnabled !== false;
}

/**
 * Splits one user message's `saycodePromptBlocks` into the overrides that persist for the
 * session and the ones that hold for this turn only.
 *
 * `nextSteps` says "the client that sent this turn draws the next-steps card"
 * (specs/desktop-next-steps-card). Unlike a preference it must not outlive its message:
 * a client that omits the field keeps the other overrides, and if the request stuck, a
 * phone that never draws the card would inherit Desktop's "yes" and the agent would put
 * its question where the phone cannot show it. A message whose only override is
 * `nextSteps` therefore also leaves the standing overrides untouched — the same as before
 * that key existed, when such a client sent no field at all.
 */
export function resolveMessagePromptBlocks(
  current: SaycodePromptBlockOverrides | undefined,
  meta: { saycodePromptBlocks?: SaycodePromptBlockOverrides | null; automationDelivery?: boolean } | undefined,
): { standing: SaycodePromptBlockOverrides | undefined; turn: SaycodePromptBlockOverrides | undefined } {
  const standing = standingPromptBlocks(current, meta);
  const incoming = { ...meta?.saycodePromptBlocks, automationDelivery: meta?.automationDelivery };
  const turnScoped = TURN_SCOPED_KEYS.filter((key) => incoming[key] === true);
  if (turnScoped.length === 0) return { standing, turn: standing };
  return { standing, turn: { ...standing, ...Object.fromEntries(turnScoped.map((key) => [key, true])) } };
}

function standingPromptBlocks(
  current: SaycodePromptBlockOverrides | undefined,
  meta: { saycodePromptBlocks?: SaycodePromptBlockOverrides | null } | undefined,
): SaycodePromptBlockOverrides | undefined {
  const kept = withoutTurnScopedBlocks(current);
  if (!meta || !Object.prototype.hasOwnProperty.call(meta, 'saycodePromptBlocks')) return kept;
  const incoming = meta.saycodePromptBlocks;
  if (!incoming) return undefined;
  const keys = Object.keys(incoming);
  if (keys.length > 0 && keys.every((key) => (TURN_SCOPED_KEYS as readonly string[]).includes(key))) return kept;
  return withoutTurnScopedBlocks(incoming);
}

/**
 * The blocks a provider is started with. `automationDelivery` is left out: its guidance rides the
 * scheduled turn's input (claudeRemote), so a turn differing only by it needs no new provider.
 */
export function launchPromptBlocks(
  blocks: SaycodePromptBlockOverrides | undefined,
): SaycodePromptBlockOverrides | undefined {
  if (!blocks || !('automationDelivery' in blocks)) return blocks;
  const { automationDelivery: _delivery, ...rest } = blocks;
  return Object.keys(rest).length > 0 ? rest : undefined;
}

/** Drops the turn-scoped keys from a standing value (an initial env value or a pre-split cache). */
export function withoutTurnScopedBlocks(
  blocks: SaycodePromptBlockOverrides | undefined,
): SaycodePromptBlockOverrides | undefined {
  if (!blocks || !TURN_SCOPED_KEYS.some((key) => key in blocks)) return blocks;
  const { nextSteps: _card, archiveRequest: _archive, automationDelivery: _delivery, ...rest } = blocks;
  return rest;
}
