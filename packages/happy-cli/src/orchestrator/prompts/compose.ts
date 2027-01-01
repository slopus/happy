/**
 * Prompt composition for the start-from-planning workflow.
 *
 * Three layers are produced here (Layer 4 is workspace CLAUDE.md, loaded by
 * Claude Code automatically):
 *
 * - L1 (base): inlined `basePrompt`, injected into the subprocess via
 *   `--append-system-prompt` (idempotent — see `integrate.ts`).
 * - L2 (step guide): one of `STEP_PLAN`/`STEP_DESIGN`/`stepWork`/`stepFree`,
 *   injected each turn.
 * - L3 (dynamic context): a JSON state summary plus references to step-related
 *   md files. File bodies are intentionally not embedded every turn; the agent
 *   can read them from disk when the current task needs them.
 *
 * Missing attachments degrade gracefully — we emit a "not yet created" marker
 * so Claude can decide whether to suggest filling them in.
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AxState, AxStep, DESIGN_MD_FILENAME } from '../state/schema';
import { basePrompt, STEP_PLAN, STEP_DESIGN, stepWork, stepFree } from './assets';

const STEP_GUIDES: Record<AxStep, (developmentGuidance: boolean) => string> = {
    plan: () => STEP_PLAN,
    design: () => STEP_DESIGN,
    work: stepWork,
    free: stepFree,
};

type GuidanceOptions = { developmentGuidance?: boolean };

export async function loadBasePrompt({ developmentGuidance = true }: GuidanceOptions = {}): Promise<string> {
    return basePrompt(developmentGuidance);
}

export async function composeStepGuide(step: AxStep, { developmentGuidance = true }: GuidanceOptions = {}): Promise<string> {
    return STEP_GUIDES[step](developmentGuidance);
}

export async function composeDynamicContext(workspaceRoot: string, state: AxState): Promise<string> {
    const summary = formatStateSummary(state);
    const references = await collectReferences(workspaceRoot, state);
    return [
        '<ax-dynamic-context>',
        '',
        '### Current `.ax/state.json`',
        '',
        '```json',
        summary,
        '```',
        ...(references.length > 0 ? ['', '### Referenced Files', '', ...references] : []),
        '',
        '</ax-dynamic-context>',
        '',
    ].join('\n');
}

function formatStateSummary(state: AxState): string {
    const summary = {
        step: state.step,
        plan: {
            filePath: state.plan.filePath,
            completedAt: state.plan.completedAt,
        },
        design: {
            candidates: state.design.candidates,
            candidatesSource: state.design.candidatesSource,
            selected: state.design.selected,
            filePath: state.design.filePath,
            completedAt: state.design.completedAt,
        },
        work: {
            startedAt: state.work.startedAt,
        },
        historyDepth: state.history.length,
    };
    return JSON.stringify(summary, null, 2);
}

function referenceFilesForState(state: AxState): string[] {
    const planPath = state.plan.filePath;
    const designPath = state.design.filePath || DESIGN_MD_FILENAME;
    if (state.step === 'plan') return [];
    if (state.step === 'design') return planPath ? [planPath] : [];
    return planPath ? [planPath, designPath] : [designPath];
}

async function collectReferences(workspaceRoot: string, state: AxState): Promise<string[]> {
    const out: string[] = [];
    for (const filename of referenceFilesForState(state)) {
        const path = join(workspaceRoot, filename);
        try {
            await readFile(path, 'utf8');
            out.push(`- \`${filename}\` — available in the workspace; read it only when needed for the current task.`);
        } catch (err) {
            if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
            out.push(`- \`${filename}\` — not yet created`);
        }
    }
    return out;
}
