require('./test-scratch.mjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { releaseInput, checkManifest, checkVersionOutput, checkPackage } = require('./cli-release.cjs');

test('stable and beta releases have explicit, distinct channels and CLI tags', () => {
  assert.deepEqual(releaseInput('1.2.4-beta.0', 'beta'), {
    version: '1.2.4-beta.0', channel: 'beta', tag: 'cli-1.2.4-beta.0', tarball: 'happy-1.2.4-beta.0.tgz',
  });
  assert.equal(releaseInput('1.2.4', 'latest').tag, 'cli-1.2.4');
});

test('rejects unsafe versions, wrong channels, and noncanonical semver', () => {
  for (const [version, channel] of [
    ['1.2.4-beta.0', 'latest'], ['1.2.4', 'beta'], ['1.2.4-rc.0', 'beta'],
    ['01.2.4', 'latest'], ['1.2.4-beta.01', 'beta'], ['v1.2.4', 'latest'],
    ['1.2.4\n', 'latest'], ['1.2.4; echo bad', 'latest'], ['1.2.4', 'next'],
  ]) assert.throws(() => releaseInput(version, channel), `${version} / ${channel}`);
});

const manifest = () => ({
  name: 'happy', version: '1.2.4-beta.0',
  repository: { url: 'git+https://github.com/slopus/happy.git' },
  dependencies: { zod: '^4.0.0' },
  devDependencies: { '@slopus/happy-wire': 'workspace:*' },
});

test('accepts bundled wire dev dependency but rejects runtime workspace dependencies', () => {
  checkManifest(manifest(), '1.2.4-beta.0');
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    const pkg = manifest();
    pkg[field] = { '@slopus/happy-wire': '0.1.0' };
    assert.throws(() => checkManifest(pkg, pkg.version), /happy-wire/);
  }
  for (const spec of ['workspace:*', 'file:../x', 'link:../x']) {
    const pkg = manifest();
    pkg.dependencies.other = spec;
    assert.throws(() => checkManifest(pkg, pkg.version), /Unresolved/);
  }
});

test('rejects the wrong package, version, and provenance repository', () => {
  for (const overrides of [
    { name: 'happy-agent' }, { version: '1.2.3' }, { repository: { url: 'https://github.com/other/happy' } },
  ]) assert.throws(() => checkManifest({ ...manifest(), ...overrides }, '1.2.4-beta.0'));
});

test('checks the Happy version, not the bundled Claude version or a substring', () => {
  checkVersionOutput('happy version: 1.2.4-beta.0\nUsing Claude Code v2.1.224\n2.1.224 (Claude Code)\n', '1.2.4-beta.0');
  assert.throws(() => checkVersionOutput('happy version: 1.2.3\n1.2.4-beta.0 (Claude Code)\n', '1.2.4-beta.0'));
  assert.throws(() => checkVersionOutput('happy version: 1.2.4-beta.01\n', '1.2.4-beta.0'));
});

test('rejects interactive sign-in errors even when --version printed the right value', () => {
  const output = 'happy version: 1.2.4\n';
  const error = 'ERROR Raw mode is not supported on the current process.stdin';
  assert.throws(() => checkVersionOutput(output + error, '1.2.4'), /interactive mode/);
  assert.throws(() => checkVersionOutput(output, '1.2.4', error), /interactive mode/);
});

function packageFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'happy-release-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const directory of ['bin', 'dist', 'tools/archives']) fs.mkdirSync(path.join(root, directory), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
    ...manifest(), bin: { happy: './bin/happy.mjs', 'happy-mcp': './bin/happy-mcp.mjs' },
  }));
  for (const file of ['bin/happy.mjs', 'bin/happy-mcp.mjs', 'dist/index.mjs', 'dist/index.cjs', 'dist/lib.mjs', 'dist/lib.cjs']) {
    fs.writeFileSync(path.join(root, file), '');
  }
  for (const tool of ['ripgrep', 'difftastic']) {
    for (const platform of ['arm64-darwin', 'x64-darwin', 'arm64-linux', 'x64-linux', 'arm64-win32', 'x64-win32']) {
      fs.writeFileSync(path.join(root, 'tools/archives', `${tool}-${platform}.tar.gz`), '');
    }
  }
  return root;
}

test('packaging gate rejects runtime wire imports but accepts the embedded manifest', t => {
  const root = packageFixture(t);
  const bundle = path.join(root, 'dist/index.mjs');
  fs.writeFileSync(bundle, 'const packageJson = {devDependencies: {"@slopus/happy-wire": "workspace:*"}};');
  checkPackage(root, '1.2.4-beta.0');
  for (const source of [
    'import { x } from "@slopus/happy-wire";', 'const x = require("@slopus/happy-wire");',
    'await import("@slopus/happy-wire");', 'export { x } from "@slopus/happy-wire/subpath";',
    'import "@slopus/happy-wire";',
  ]) {
    fs.writeFileSync(bundle, source);
    assert.throws(() => checkPackage(root, '1.2.4-beta.0'), /Runtime happy-wire import/);
  }
});

test('packaging gate requires CLI entrypoints and every platform tool archive', t => {
  const root = packageFixture(t);
  fs.unlinkSync(path.join(root, 'bin/happy.mjs'));
  assert.throws(() => checkPackage(root, '1.2.4-beta.0'), /Missing happy entrypoint/);
  fs.writeFileSync(path.join(root, 'bin/happy.mjs'), '');
  fs.unlinkSync(path.join(root, 'tools/archives/ripgrep-x64-win32.tar.gz'));
  assert.throws(() => checkPackage(root, '1.2.4-beta.0'), /Missing ripgrep archive for x64-win32/);
});

test('packaging gate refuses to include the separately released server runtime', t => {
  const root = packageFixture(t);
  fs.mkdirSync(path.join(root, 'tools/server'));
  assert.throws(() => checkPackage(root, '1.2.4-beta.0'), /happy-server-self-host/);
});

// Run only the verification step, with a simulated registry and clock. No npm access.
function verifyPublication(t, overrides = {}) {
  const workflow = fs.readFileSync(path.join(__dirname, '../.github/workflows/release-happy-cli.yml'), 'utf8');
  const step = workflow.split('      - name: Verify npm publication\n')[1].split('\n      - name:')[0];
  const script = step.split('        run: |\n')[1];
  assert.ok(script);
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'happy-registry-test-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const env = {
    PATH: process.env.PATH, TMPDIR: cwd, TEMP: cwd, TMP: cwd,
    NPM_CLI: 'mock-npm', RELEASE_VERSION: '1.2.4', RELEASE_CHANNEL: 'latest',
    VERSION_AFTER: 0, TAG_AFTER: 0, ATTESTATION: 'https://example.org/provenance',
    INTEGRITY: `sha512-${createHash('sha512').update('fixture').digest('base64')}`,
    ...overrides,
  };
  fs.mkdirSync(path.join(cwd, 'release-assets'));
  fs.writeFileSync(path.join(cwd, 'release-assets', `happy-${env.RELEASE_VERSION}.tgz`), 'fixture');
  const result = spawnSync('bash', ['-ec', `
    elapsed=0
    trap 'echo "waited=$elapsed"' EXIT
    sleep() { elapsed=$((elapsed + $1)); }
    node() {
      [[ "$1" == mock-npm && "$2" == view ]] || return 1
      case "$3 $4" in
        "happy@$RELEASE_VERSION version") (( elapsed >= VERSION_AFTER )) && echo "$RELEASE_VERSION" ;;
        "happy dist-tags.$RELEASE_CHANNEL")
          if (( elapsed >= TAG_AFTER )); then echo "$RELEASE_VERSION"; else echo '1.2.3'; fi ;;
        "happy@$RELEASE_VERSION dist.integrity") echo "$INTEGRITY" ;;
        "happy@$RELEASE_VERSION dist.attestations.url") echo "$ATTESTATION" ;;
        *) return 1 ;;
      esac
    }
    ${script}
  `], { cwd, env, encoding: 'utf8', timeout: 5000 });
  if (result.error) throw result.error;
  return result;
}

test('npm verification waits through several minutes of processing and a lagging channel tag', t => {
  const result = verifyPublication(t, { VERSION_AFTER: 180, TAG_AFTER: 210 });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /waited=210\b/);
});

test('npm verification returns immediately for an available beta', t => {
  const result = verifyPublication(t, { RELEASE_VERSION: '1.2.4-beta.0', RELEASE_CHANNEL: 'beta' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /waited=0\b/);
});

test('npm verification times out if either the version or channel never matches', t => {
  for (const delay of [{ VERSION_AFTER: 3600 }, { TAG_AFTER: 3600 }]) {
    const result = verifyPublication(t, delay);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /waited=600\b/);
    assert.match(result.stderr, /Timed out.*happy@1\.2\.4.*latest/);
  }
});

test('npm verification still rejects mismatched integrity and missing provenance', t => {
  for (const invalid of [{ INTEGRITY: 'sha512-wrong' }, { ATTESTATION: '' }]) {
    assert.equal(verifyPublication(t, invalid).status, 1);
  }
});
