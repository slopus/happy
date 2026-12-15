import assert from 'node:assert/strict';
import { mkdtemp, mkdir, copyFile, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { parse } from 'yaml';

async function verifyGateScriptWithGit(stepRun, eventName, extraEnv = {}) {
    const directory = await mkdtemp(join(tmpdir(), 'paws-ota-workflow-'));
    const git = (...args) => {
        const result = spawnSync('git', args, { cwd: directory, encoding: 'utf8' });
        assert.equal(result.status, 0, result.stderr);
        return result.stdout.trim();
    };
    try {
        git('init', '-b', 'main'); git('config', 'user.name', 'Workflow Test'); git('config', 'user.email', 'ci@example.invalid');
        await mkdir(join(directory, 'scripts'), { recursive: true });
        await copyFile(new URL('./classify-ota-impact.cjs', import.meta.url), join(directory, 'scripts/classify-ota-impact.cjs'));
        const folder = 'packages/happy-app/sources/components';
        await mkdir(join(directory, folder), { recursive: true });
        await writeFile(join(directory, folder, 'Panel.web.tsx'), 'before');
        git('add', '.'); git('commit', '-m', 'base');
        const base = git('rev-parse', 'HEAD');
        await writeFile(join(directory, folder, 'Panel.web.tsx'), 'after');
        git('add', '.'); git('commit', '-m', 'web');
        const output = join(directory, 'outputs');
        const result = spawnSync('bash', ['-e', '-c', stepRun], {
            cwd: directory,
            encoding: 'utf8',
            env: {
                ...process.env,
                BASE_SHA: base,
                HEAD_SHA: git('rev-parse', 'HEAD'),
                GITHUB_EVENT_NAME: eventName,
                GITHUB_OUTPUT: output,
                GITHUB_STEP_SUMMARY: join(directory, 'summary'),
                ...extraEnv,
            },
        });
        assert.equal(result.status, 0, result.stderr);
        assert.match(await readFile(output, 'utf8'), /ota_compatible=false\ndelivery_reason=web-only/);
        assert.match(await readFile(join(directory, 'summary'), 'utf8'), /跳过手机 OTA/);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

test('ota-preview.yml is strictly on-demand, isolated from latest, fork-safe, and idempotent', async () => {
    const workflow = parse(await readFile(new URL('../.github/workflows/ota-preview.yml', import.meta.url), 'utf8'));

    // On-demand triggers only: no automatic opened/synchronize/reopened builds.
    assert.deepEqual(workflow.on.pull_request.types, ['labeled']);
    assert.ok(workflow.on.workflow_dispatch.inputs.pr_number);
    assert.equal(workflow.on.workflow_dispatch.inputs.update_latest.default, false);
    assert.equal(workflow.on.workflow_dispatch.inputs.force_rebuild.default, false);
    assert.equal(workflow.on.workflow_dispatch.inputs.allow_native_override.default, false);

    // Queue concurrent requests for the same PR so follow-up runs hit idempotent reuse instead of cancelling builds.
    assert.equal(workflow.concurrency['cancel-in-progress'], false);
    assert.equal(workflow.permissions.issues, 'write');
    assert.equal(workflow.permissions['pull-requests'], 'write');
    assert.equal(workflow.permissions.actions, 'read');

    const gate = workflow.jobs['classify-ota-compatibility'];
    assert.match(gate.if, /github\.event\.label\.name == 'ota-preview'/);
    assert.equal(gate.outputs['ota-compatible'], '${{ steps.changes.outputs.ota_compatible }}');
    assert.equal(gate.outputs['should-publish'], '${{ steps.reuse.outputs.should_publish }}');
    assert.equal(gate.outputs['same-repo'], '${{ steps.target.outputs.same_repo }}');

    const checkoutStep = gate.steps.find((s) => s.uses === 'actions/checkout@v4');
    assert.equal(checkoutStep.with['fetch-depth'], 0);

    const changesStep = gate.steps.find((s) => s.id === 'changes');
    assert.equal(changesStep.run, 'node scripts/classify-ota-impact.cjs');
    assert.match(changesStep.env.BASE_SHA, /steps\.diff_refs\.outputs\.base_sha/);
    assert.match(changesStep.env.HEAD_SHA, /steps\.target\.outputs\.head_sha/);
    assert.match(changesStep.env.REQUIRE_DIFF_CLASSIFICATION, /require_diff/);

    const reuseStep = gate.steps.find((s) => s.id === 'reuse');
    assert.match(reuseStep.run, /verify-ota\.mjs/);
    assert.match(reuseStep.run, /--expected-head-sha/);

    const removeLabelStep = gate.steps.find((s) => s.name.includes('Remove one-shot ota-preview label'));
    assert.ok(removeLabelStep);
    assert.match(removeLabelStep.if, /always\(\)/);

    const publishJob = workflow.jobs['publish-preview'];
    assert.match(publishJob.if, /ota-compatible == 'true'/);
    assert.match(publishJob.if, /should-publish == 'true'/);
    assert.match(publishJob.if, /same-repo == 'true'/);

    const publishCheckout = publishJob.steps.find((s) => s.uses === 'actions/checkout@v4');
    assert.equal(publishCheckout.with.ref, '${{ needs.classify-ota-compatibility.outputs.checkout-ref }}');

    const publishStep = publishJob.steps.find((s) => s.id === 'publish');
    assert.match(publishStep.run, /--skip-latest/);
    assert.match(publishStep.env.UPDATE_LATEST, /inputs\.update_latest/);

    await verifyGateScriptWithGit(changesStep.run, 'pull_request');
    await verifyGateScriptWithGit(changesStep.run, 'workflow_dispatch', { REQUIRE_DIFF_CLASSIFICATION: 'true' });
});

test('ota-production.yml retains automatic merge publishing with mobile-impact gate and verification metadata', async () => {
    const workflow = parse(await readFile(new URL('../.github/workflows/ota-production.yml', import.meta.url), 'utf8'));
    const gate = workflow.jobs['classify-ota-compatibility'];
    assert.equal(gate.outputs['ota-compatible'], '${{ steps.changes.outputs.ota_compatible }}');
    const step = gate.steps.find((s) => s.id === 'changes');
    assert.equal(step.run, 'node scripts/classify-ota-impact.cjs');
    assert.match(step.env.BASE_SHA, /event\.before/);
    assert.match(step.env.HEAD_SHA, /github\.sha/);
    assert.match(workflow.jobs['publish-production'].if, /ota-compatible == 'true'/);
    assert.ok(workflow.on.push.paths.includes('scripts/classify-ota-impact.cjs'));
    assert.equal(gate.steps[0].with['fetch-depth'], 0);

    const commentStep = workflow.jobs['publish-production'].steps.find((s) => s.name === 'Comment on merge commit');
    assert.match(commentStep.with.script, /ota-production-meta:/);
    assert.match(commentStep.with.script, /pnpm ota:verify --commit/);

    await verifyGateScriptWithGit(step.run, 'push');
});
