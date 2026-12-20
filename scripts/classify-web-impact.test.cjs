const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const http = require('node:http');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { classifyWebImpact, evaluateWebReleaseImpact, isNonWebPath } = require('./classify-web-impact.cjs');

const cliPath = join(__dirname, 'classify-web-impact.cjs');

function startMarkerServer(handler) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}/web/current/.paws-release-revision`,
        close: () => new Promise(done => server.close(() => done())),
      });
    });
  });
}

test('pure non-Web packages, docs, tests, OTA scripts, and native dirs are classified as no-web-impact', () => {
  const ignoredPaths = [
    'packages/happy-cli/src/agent/acp/AcpBackend.ts',
    'packages/happy-cli/scripts/acp-steer-real-e2e.mjs',
    'packages/happy-server/sources/app/api/routes/sessionRoutes.ts',
    'packages/happy-app-logs/src/index.ts',
    'packages/paws-agent/src/index.ts',
    'packages/paws-agent-chrome/src/background.ts',
    'packages/paws-connect-ui/src/index.ts',
    'packages/paws-share/src/cli.ts',
    'packages/codium/src/main.ts',
    'packages/image-gateway/src/server.ts',
    'docs/releases/web-ota-delivery.md',
    'CLAUDE.md',
    'AGENTS.md',
    'README.MD',
    '.agents/skills/dev/SKILL.md',
    '.github/workflows/ota-production.yml',
    '.github/workflows/web-deployment-test.yml',
    '.github/workflows/cli-smoke-test.yml',
    'packages/happy-app/android/app/build.gradle',
    'packages/happy-app/ios/Info.plist',
    'packages/happy-app/src-tauri/Cargo.toml',
    'packages/happy-app/eas.json',
    'packages/happy-app/e2e/session-smoke.spec.ts',
    'packages/happy-app/sources/components/Panel.test.tsx',
    'packages/happy-app/sources/auth/secretKeyBackup.spec.ts',
    'packages/happy-app/sources/__tests__/restoreManual.test.tsx',
    'packages/happy-app/sources/test/androidCompatibility.test.ts',
    'packages/happy-app/sources/trash/demo.tsx',
    'packages/happy-app/scripts/publish-ota.js',
    'packages/happy-app/scripts/verify-ota.mjs',
    'packages/paws-bots/apps/web/e2e/smoke.spec.ts',
    'packages/paws-bots/packages/testkit/src/fixture.ts',
    'scripts/classify-ota-impact.cjs',
    'scripts/web-production-deploy.test.mjs',
    'scripts/test-helpers/fake-aliyun.cjs',
  ];
  for (const file of ignoredPaths) {
    assert.equal(isNonWebPath(file), true, file);
  }
  const result = classifyWebImpact(ignoredPaths, 'push');
  assert.equal(result.shouldDeploy, false);
  assert.equal(result.reason, 'no-web-impact');
  assert.deepEqual(result.webImpactFiles, []);
  assert.equal(result.ignoredFiles.length, ignoredPaths.length);
});

test('Web apps, shared workspace deps, build configs, deploy scripts, and unknown paths fail closed to deploy', () => {
  const impactingPaths = [
    'packages/happy-app/sources/components/Panel.tsx',
    'packages/happy-app/sources/components/Panel.web.tsx',
    'packages/happy-app/sources/components/SessionActionsNativeMenu.ios.tsx',
    'packages/happy-app/sources/scripts/injectWebLoading.ts',
    'packages/happy-app/public/desktop-skins/default/background.webp',
    'packages/happy-app/app.config.js',
    'packages/happy-app/package.json',
    'packages/happy-app/scripts/ota-runtime-config.js',
    'packages/happy-app/ota-runtime-versions.json',
    'packages/happy-wire/src/protocol.ts',
    'packages/paws-dsh-canvas/src/index.ts',
    'packages/paws-bots/apps/web/src/main.tsx',
    'packages/paws-bots/packages/ui-web/src/Button.tsx',
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'patches/fix-expo-camera-scanner-transitions.cjs',
    'scripts/postinstall.cjs',
    'scripts/deploy-web.sh',
    'scripts/upload-web-assets.sh',
    'scripts/desktop-skin-assets.json',
    'scripts/configure-production-web-caddy.mjs',
    'scripts/classify-web-impact.cjs',
    '.github/workflows/web-production-deploy.yml',
    'packages/brand-new-package/src/index.ts',
    'unexpected-root-config.json',
  ];
  for (const file of impactingPaths) {
    const result = classifyWebImpact([file, 'packages/happy-cli/src/foo.ts'], 'push');
    assert.equal(result.shouldDeploy, true, file);
    assert.equal(result.reason, 'web-impact', file);
    assert.deepEqual(result.webImpactFiles, [file]);
    assert.deepEqual(result.ignoredFiles, ['packages/happy-cli/src/foo.ts']);
  }
});

test('workflow_dispatch always triggers deployment regardless of changed paths or marker state', async () => {
  const result = await evaluateWebReleaseImpact({
    eventName: 'workflow_dispatch',
    headRevision: 'a'.repeat(40),
    markerUrl: 'http://127.0.0.1:1/unreachable',
  });
  assert.equal(result.shouldDeploy, true);
  assert.equal(result.reason, 'manual');
});

test('real Git history + live OSS marker preserves superseded Web commits and skips subsequent CLI-only merges', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'paws-web-impact-'));
  const repo = join(directory, 'repo');
  mkdirSync(repo, { recursive: true });
  let liveMarker = '';
  const server = await startMarkerServer((_req, res) => {
    if (!liveMarker) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end(`${liveMarker}\n`);
  });
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const runCli = (head, suffix, extraEnv = {}) => new Promise((resolve, reject) => {
    const outputFile = join(directory, `${suffix}.out`);
    const child = spawn(process.execPath, [cliPath], {
      cwd: repo,
      env: {
        ...process.env,
        GITHUB_EVENT_NAME: 'push',
        HEAD_SHA: head,
        LIVE_REVISION: '',
        PAWS_WEB_LIVE_MARKER_URL: server.url,
        GITHUB_OUTPUT: outputFile,
        ...extraEnv,
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', status => {
      resolve({
        status,
        stdout,
        stderr,
        output: status === 0 ? readFileSync(outputFile, 'utf8') : '',
        json: status === 0 ? JSON.parse(stdout.trim().split('\n').filter(line => !line.startsWith('::')).join('\n')) : null,
      });
    });
  });

  try {
    git('init', '-b', 'main');
    git('config', 'user.name', 'Release Test');
    git('config', 'user.email', 'release@example.invalid');
    mkdirSync(join(repo, 'packages/happy-app/sources'), { recursive: true });
    mkdirSync(join(repo, 'packages/happy-cli/src'), { recursive: true });
    writeFileSync(join(repo, 'packages/happy-app/sources/panel.tsx'), 'export const v = 0;\n');
    writeFileSync(join(repo, 'packages/happy-cli/src/steer.ts'), 'export const s = 0;\n');
    git('add', '.');
    git('commit', '-m', 'base live release');
    const baseLive = git('rev-parse', 'HEAD');
    liveMarker = baseLive;

    // Commit A: Web change that was superseded before OSS activation (live marker stays at baseLive).
    writeFileSync(join(repo, 'packages/happy-app/sources/panel.tsx'), 'export const v = 1;\n');
    git('add', '.');
    git('commit', '-m', 'feat(app): update panel');

    // Commit B: CLI-only commit landing right after A. Because live OSS is still at baseLive,
    // B must detect A's Web change in baseLive..B and deploy instead of dropping A.
    writeFileSync(join(repo, 'packages/happy-cli/src/steer.ts'), 'export const s = 1;\n');
    git('add', '.');
    git('commit', '-m', 'test(cli): steer regression');
    const commitB = git('rev-parse', 'HEAD');

    const supersessionRecovery = await runCli(commitB, 'recover-a');
    assert.equal(supersessionRecovery.status, 0, supersessionRecovery.stderr);
    assert.equal(supersessionRecovery.json.shouldDeploy, true);
    assert.equal(supersessionRecovery.json.reason, 'web-impact');
    assert.equal(supersessionRecovery.json.liveRevision, baseLive);
    assert.deepEqual(supersessionRecovery.json.webImpactFiles, ['packages/happy-app/sources/panel.tsx']);
    assert.match(supersessionRecovery.output, /^should_deploy=true$/m);
    assert.match(supersessionRecovery.output, /^impact_reason=web-impact$/m);
    assert.match(supersessionRecovery.output, new RegExp(`^live_revision=${baseLive}$`, 'm'));

    // Once B activates on OSS, liveMarker advances to commitB.
    liveMarker = commitB;

    // Commit C: CLI-only test/script change on top of deployed commitB -> skip Web deploy!
    writeFileSync(join(repo, 'packages/happy-cli/src/steer.ts'), 'export const s = 2;\n');
    git('add', '.');
    git('commit', '-m', 'test(cli): follow-up CLI only');
    const commitC = git('rev-parse', 'HEAD');

    const skipped = await runCli(commitC, 'skip-cli');
    assert.equal(skipped.status, 0, skipped.stderr);
    assert.equal(skipped.json.shouldDeploy, false);
    assert.equal(skipped.json.reason, 'no-web-impact');
    assert.equal(skipped.json.liveRevision, commitB);
    assert.match(skipped.output, /^should_deploy=false$/m);
    assert.match(skipped.output, /^impact_reason=no-web-impact$/m);
    assert.match(skipped.output, new RegExp(`^live_revision=${commitB}$`, 'm'));
    assert.match(skipped.output, /^ignored_count=1$/m);

    // Commit D: Renaming a Web file into happy-cli must still trigger Web deploy (--no-renames).
    git('mv', 'packages/happy-app/sources/panel.tsx', 'packages/happy-cli/src/panel.tsx');
    git('commit', '-m', 'refactor: move panel out of happy-app');
    const commitD = git('rev-parse', 'HEAD');

    const renamed = await runCli(commitD, 'rename-web-to-cli');
    assert.equal(renamed.status, 0, renamed.stderr);
    assert.equal(renamed.json.shouldDeploy, true);
    assert.equal(renamed.json.reason, 'web-impact');
    assert.deepEqual(renamed.json.webImpactFiles, ['packages/happy-app/sources/panel.tsx']);

    // Re-running an already-live revision (live === head) must fail closed and re-deploy.
    liveMarker = commitC;
    const rerun = await runCli(commitC, 'rerun-same-sha');
    assert.equal(rerun.status, 0, rerun.stderr);
    assert.equal(rerun.json.shouldDeploy, true);
    assert.equal(rerun.json.reason, 'same-revision-rerun');

    // Unavailable marker (HTTP 404) must fail closed and deploy.
    liveMarker = '';
    const missingMarker = await runCli(commitC, 'missing-marker');
    assert.equal(missingMarker.status, 0, missingMarker.stderr);
    assert.equal(missingMarker.json.shouldDeploy, true);
    assert.equal(missingMarker.json.reason, 'live-marker-unavailable');
    assert.match(missingMarker.stdout, /::warning::/);

    // Invalid marker body must fail closed and deploy.
    liveMarker = '<html>error</html>';
    const badMarker = await runCli(commitC, 'invalid-marker');
    assert.equal(badMarker.status, 0, badMarker.stderr);
    assert.equal(badMarker.json.shouldDeploy, true);
    assert.equal(badMarker.json.reason, 'live-marker-invalid');

    // Non-ancestor SHA (unknown/diverged revision) must fail closed and deploy.
    liveMarker = 'f'.repeat(40);
    const nonAncestor = await runCli(commitC, 'non-ancestor');
    assert.equal(nonAncestor.status, 0, nonAncestor.stderr);
    assert.equal(nonAncestor.json.shouldDeploy, true);
    assert.equal(nonAncestor.json.reason, 'live-revision-not-ancestor');

    // Missing/invalid HEAD_SHA must exit non-zero loudly.
    const badHead = await runCli('not-a-sha', 'bad-head');
    assert.notEqual(badHead.status, 0);
  } finally {
    await server.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
