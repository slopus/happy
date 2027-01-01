import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyAxOrchestration } from './integrate';
import { bootstrapWorkspace } from '../state/bootstrap';

let workspace: string;

beforeEach(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'ax-integrate-'));
});

afterEach(async () => {
    await rm(workspace, { recursive: true, force: true });
});

describe('applyAxOrchestration', () => {
    it('returns null when workspace has no .ax/state.json', async () => {
        const result = await applyAxOrchestration({
            workspaceRoot: workspace,
            userText: 'hello',
        });
        expect(result).toBeNull();
    });

    it('uses an explicit step directly when state.json is missing', async () => {
        const result = await applyAxOrchestration({
            workspaceRoot: workspace,
            userText: 'plan this product',
            explicitStep: 'plan',
        });

        expect(result?.step).toBe('plan');
        expect(result?.appendSystemPrompt).toMatch(/Step: plan/);
    });

    it('uses an explicit step instead of a stale file step without mutating the file', async () => {
        await bootstrapWorkspace(workspace, 'free');

        const result = await applyAxOrchestration({
            workspaceRoot: workspace,
            userText: 'plan this product',
            explicitStep: 'plan',
        });

        expect(result?.step).toBe('plan');
        expect(result?.appendSystemPrompt).toMatch(/Step: plan/);
        const persisted = JSON.parse(
            await (await import('node:fs/promises')).readFile(
                join(workspace, '.ax', 'state.json'),
                'utf8',
            ),
        );
        expect(persisted.step).toBe('free');
    });

    it('uses an explicit step even when state.json is corrupt', async () => {
        await mkdir(join(workspace, '.ax'), { recursive: true });
        await writeFile(join(workspace, '.ax', 'state.json'), '{ garbage');

        const result = await applyAxOrchestration({
            workspaceRoot: workspace,
            userText: 'continue in work mode',
            explicitStep: 'free',
        });

        expect(result?.step).toBe('free');
        expect(result?.appendSystemPrompt).toMatch(/Step: free/);
    });

    it('plan-step: keeps user text visible-clean and injects guide/context into appendSystemPrompt', async () => {
        await bootstrapWorkspace(workspace, 'plan');
        const result = await applyAxOrchestration({
            workspaceRoot: workspace,
            userText: 'make a todo app',
        });
        expect(result).not.toBeNull();
        expect(result!.step).toBe('plan');
        expect(result!.userText).toBe('make a todo app');
        expect(result!.appendSystemPrompt).toMatch(/Step: plan/);
        expect(result!.appendSystemPrompt).toMatch(/<ax-dynamic-context>/);
        // Order: base prompt -> step guide -> dynamic context.
        const baseIdx = result!.appendSystemPrompt.indexOf('Saycode AI assistant');
        const guideIdx = result!.appendSystemPrompt.indexOf('Step: plan');
        const ctxIdx = result!.appendSystemPrompt.indexOf('<ax-dynamic-context>');
        expect(baseIdx).toBeLessThan(guideIdx);
        expect(guideIdx).toBeLessThan(ctxIdx);
    });

    it('design-step: references state.plan.filePath without embedding content in the context block', async () => {
        await bootstrapWorkspace(workspace, 'design');
        await mkdir(join(workspace, 'specs', 'todo-app'), { recursive: true });
        await writeFile(join(workspace, 'specs', 'todo-app', 'prd.md'), '# My Plan\n\nbody-marker\n');
        await writeFile(
            join(workspace, '.ax', 'state.json'),
            JSON.stringify({
                version: 1,
                step: 'design',
                plan: {
                    filePath: 'specs/todo-app/prd.md',
                    completedAt: null,
                },
                design: {
                    candidates: [],
                    candidatesSource: 'claude-suggested',
                    selected: null,
                    filePath: 'AX_STUDIO_DESIGN.md',
                    completedAt: null,
                },
                work: { startedAt: null },
                history: [{ from: null, to: 'design', at: new Date().toISOString() }],
            }),
        );
        const result = await applyAxOrchestration({
            workspaceRoot: workspace,
            userText: 'show me designs',
        });
        expect(result!.userText).toBe('show me designs');
        expect(result!.step).toBe('design');
        expect(result!.appendSystemPrompt).toMatch(/specs\/todo-app\/prd\.md/);
        expect(result!.appendSystemPrompt).not.toMatch(/body-marker/);
    });

    it('injects base.md into appendSystemPrompt when no current value', async () => {
        await bootstrapWorkspace(workspace, 'plan');
        const result = await applyAxOrchestration({
            workspaceRoot: workspace,
            userText: 'hi',
        });
        expect(result!.appendSystemPrompt).toMatch(/Saycode AI assistant/);
    });

    it('replaces prior AX guide/context instead of accumulating stale prompt blocks', async () => {
        await bootstrapWorkspace(workspace, 'plan');
        const first = await applyAxOrchestration({
            workspaceRoot: workspace,
            userText: 'hi',
        });
        const second = await applyAxOrchestration({
            workspaceRoot: workspace,
            userText: 'hi again',
            currentAppendSystemPrompt: first!.appendSystemPrompt,
        });

        const stepOccurrences = (second!.appendSystemPrompt.match(/Step: plan/g) || []).length;
        const contextOccurrences = (second!.appendSystemPrompt.match(/<ax-dynamic-context>/g) || []).length;
        expect(stepOccurrences).toBe(1);
        expect(contextOccurrences).toBe(1);
    });

    it('preserves an existing user-supplied appendSystemPrompt', async () => {
        await bootstrapWorkspace(workspace, 'plan');
        const result = await applyAxOrchestration({
            workspaceRoot: workspace,
            userText: 'hi',
            currentAppendSystemPrompt: 'CUSTOM USER PROMPT',
        });
        // Both AX base and user's custom prompt should be present
        expect(result!.appendSystemPrompt).toMatch(/Saycode AI assistant/);
        expect(result!.appendSystemPrompt).toMatch(/CUSTOM USER PROMPT/);
    });

    it('removes the AX Saycode base while preserving selected step context and user prompt when disabled', async () => {
        await bootstrapWorkspace(workspace, 'plan');
        const enabled = await applyAxOrchestration({
            workspaceRoot: workspace,
            userText: 'first',
            currentAppendSystemPrompt: 'CUSTOM USER PROMPT',
        });
        const disabled = await applyAxOrchestration({
            workspaceRoot: workspace,
            userText: 'second',
            currentAppendSystemPrompt: enabled!.appendSystemPrompt,
            saycodeSystemPromptEnabled: false,
        });

        expect(disabled!.appendSystemPrompt).not.toMatch(/Saycode AI assistant/);
        expect(disabled!.appendSystemPrompt).not.toContain('<!-- ax:base-prompt -->');
        expect(disabled!.appendSystemPrompt).toMatch(/Step: plan/);
        expect(disabled!.appendSystemPrompt).toMatch(/<ax-dynamic-context>/);
        expect(disabled!.appendSystemPrompt).toMatch(/CUSTOM USER PROMPT/);
    });

    it('keeps the AX base when saycodePromptBlocks.axBase overrides a disabled legacy value', async () => {
        await bootstrapWorkspace(workspace, 'plan');
        const result = await applyAxOrchestration({
            workspaceRoot: workspace,
            userText: 'hi',
            saycodeSystemPromptEnabled: false,
            saycodePromptBlocks: { axBase: true },
        });
        expect(result!.appendSystemPrompt).toMatch(/Saycode AI assistant/);
    });

    it('removes the AX base when saycodePromptBlocks.axBase overrides an enabled legacy value', async () => {
        await bootstrapWorkspace(workspace, 'plan');
        const result = await applyAxOrchestration({
            workspaceRoot: workspace,
            userText: 'hi',
            saycodeSystemPromptEnabled: true,
            saycodePromptBlocks: { axBase: false },
        });
        expect(result!.appendSystemPrompt).not.toMatch(/Saycode AI assistant/);
        expect(result!.appendSystemPrompt).toMatch(/Step: plan/);
    });

    it('drops the development guidance from the stage guide only when this user turned it off', async () => {
        await bootstrapWorkspace(workspace, 'free');
        const apply = (saycodePromptBlocks?: { developmentGuidance: boolean }, currentAppendSystemPrompt?: string) => applyAxOrchestration({
            workspaceRoot: workspace, userText: 'hi', saycodeSystemPromptEnabled: false, saycodePromptBlocks, currentAppendSystemPrompt,
        });

        const before = await apply();
        expect(before!.appendSystemPrompt).toMatch(/TDD/);

        const off = await apply({ developmentGuidance: false }, before!.appendSystemPrompt);
        expect(off!.appendSystemPrompt).toMatch(/Step: free/);
        expect(off!.appendSystemPrompt).toMatch(/<ax-dynamic-context>/);
        expect(off!.appendSystemPrompt).not.toMatch(/TDD/);
    });

    it('is idempotent — re-applying does not duplicate the base prompt', async () => {
        await bootstrapWorkspace(workspace, 'plan');
        const first = await applyAxOrchestration({
            workspaceRoot: workspace,
            userText: 'hi',
        });
        const second = await applyAxOrchestration({
            workspaceRoot: workspace,
            userText: 'hi again',
            currentAppendSystemPrompt: first!.appendSystemPrompt,
        });
        const occurrences = (second!.appendSystemPrompt!.match(/Saycode AI assistant/g) || []).length;
        expect(occurrences).toBe(1);
        // What lets a start prompt and the message after it share one system prompt (runClaude).
        expect(second!.appendSystemPrompt).toBe(first!.appendSystemPrompt);
    });

    it('returns null when state.json is corrupt (orchestration disabled gracefully)', async () => {
        await bootstrapWorkspace(workspace, 'plan');
        await writeFile(join(workspace, '.ax', 'state.json'), '{ garbage');
        const result = await applyAxOrchestration({
            workspaceRoot: workspace,
            userText: 'hi',
        });
        expect(result).toBeNull();
    });
});
