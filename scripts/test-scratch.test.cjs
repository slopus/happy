const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// Run the same setup that Vitest and the standalone node:test suites load.
test('each run isolates child scratch and removes it even after failure', () => {
  const probe = `
    require('./test-scratch.mjs');
    require('node:child_process').execFileSync(process.execPath, ['-e', \`
      const dir = require('node:os').tmpdir();
      require('node:fs').writeFileSync(require('node:path').join(dir, 'child'), 'ok');
      console.log(JSON.stringify([dir, process.env.TMPDIR, process.env.TEMP, process.env.TMP]));
    \`], { stdio: 'inherit' });
    process.exitCode = Number(process.argv[1]);
  `;
  const dirs = [0, 1].map(code => {
    const child = spawnSync(process.execPath, ['-e', probe, String(code)], { cwd: __dirname, encoding: 'utf8' });
    assert.equal(child.status, code, child.stderr);
    const [dir, ...vars] = JSON.parse(child.stdout);
    assert.equal(path.dirname(dir), path.resolve(__dirname, '..', '.context'));
    assert.deepEqual(vars, [dir, dir, dir]);
    assert.equal(fs.existsSync(dir), false);
    return dir;
  });
  assert.notEqual(dirs[0], dirs[1]);
});
