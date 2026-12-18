import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(new URL('./upload-web-assets.sh', import.meta.url));
const assetManifest = JSON.parse(await readFile(fileURLToPath(new URL('./desktop-skin-assets.json', import.meta.url)), 'utf8'));
const sourceSkins = fileURLToPath(new URL('../packages/happy-app/public/desktop-skins/', import.meta.url));
const revision = '1234567890abcdef1234567890abcdef12345678';

async function createFixture(marker = revision, skinName = null) {
    const directory = await mkdtemp(join(tmpdir(), 'paws-web-upload-'));
    const dist = join(directory, 'dist');
    const fakeBin = join(directory, 'bin');
    const logPath = join(directory, 'aliyun.log');
    const statePath = join(directory, 'oss.json');
    await mkdir(join(dist, '_expo', 'static'), { recursive: true });
    await mkdir(join(dist, 'assets', 'fonts'), { recursive: true });
    for (const skin of assetManifest.skins) {
        await mkdir(join(dist, 'desktop-skins', skin.assetId), { recursive: true });
        await copyFile(join(sourceSkins, skin.assetId, skin.filename),
            join(dist, 'desktop-skins', skin.assetId, skin.assetId === 'dreamskin' && skinName ? skinName : skin.filename));
    }
    await mkdir(join(dist, '.well-known'), { recursive: true });
    await mkdir(fakeBin, { recursive: true });
    await Promise.all([
        writeFile(join(dist, 'index.html'), '<html></html>'),
        writeFile(join(dist, '.paws-release-revision'), `${marker}\n`),
        writeFile(join(dist, '_expo', 'static', 'app.js'), 'app'),
        writeFile(join(dist, 'assets', 'fonts', 'Ionicons.abc.ttf'), 'font'),
        writeFile(join(dist, 'canvaskit.wasm'), 'wasm'),
        writeFile(join(dist, 'favicon.ico'), 'icon'),
        writeFile(join(dist, 'metadata.json'), '{}'),
        writeFile(join(dist, '.well-known', 'apple-app-site-association'), '{}'),
        writeFile(join(dist, '.well-known', 'assetlinks.json'), '[]'),
        writeFile(statePath, '{}'),
    ]);
    const fakeAliyun = join(fakeBin, 'aliyun');
    await copyFile(fileURLToPath(new URL('./test-helpers/fake-aliyun.cjs', import.meta.url)), fakeAliyun);
    await chmod(fakeAliyun, 0o755);
    return { directory, dist, fakeBin, logPath, statePath };
}

async function runUpload(fixture, extraEnv = {}) {
    const result = spawnSync('bash', [scriptPath, fixture.dist], {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${fixture.fakeBin}:${process.env.PATH}`,
            FAKE_ALIYUN_LOG: fixture.logPath, FAKE_OSS_STATE: fixture.statePath,
            PAWS_WEB_OSS_BUCKET: 'test-web-bucket', ...extraEnv },
    });
    return { ...result, log: await readFile(fixture.logPath, 'utf8').catch(() => '') };
}

async function activateFixtureRevision(fixture) {
    const state = JSON.parse(await readFile(fixture.statePath, 'utf8'));
    state['web/current/.paws-release-revision'] = state[`web/releases/${revision}/.paws-release-revision`];
    await writeFile(fixture.statePath, JSON.stringify(state));
}

test('uploads immutable release once, then copies live assets inside OSS', async () => {
    const fixture = await createFixture();
    try {
        const result = await runUpload(fixture);
        assert.equal(result.status, 0, result.stderr);
        const releasePrefix = `web/releases/${revision}/`;
        const state = JSON.parse(await readFile(fixture.statePath, 'utf8'));
        assert.ok(state[`${releasePrefix}index.html`]);
        assert.deepEqual(state['_expo/static/app.js'], state[`${releasePrefix}_expo/static/app.js`]);
        assert.deepEqual(state['assets/fonts/Ionicons.abc.ttf'], state[`${releasePrefix}assets/fonts/Ionicons.abc.ttf`]);
        for (const skin of assetManifest.skins) {
            const object = state[`desktop-skins/${skin.assetId}/${skin.filename}`];
            assert.equal(object.cacheControl, 'public,max-age=31536000,immutable');
            assert.equal(object.contentType, 'image/webp');
        }
        assert.equal(state['canvaskit.wasm'].md5, state[`${releasePrefix}canvaskit.wasm`].md5);
        assert.equal(state['canvaskit.wasm'].cacheControl, 'no-cache');
        assert.equal(state['canvaskit.wasm'].contentType, 'application/wasm');
        assert.match(result.log, /ossutil cp -r .*web\/releases\/.*--files-from-raw .*--copy-props metadata --job 4/);
        assert.doesNotMatch(result.log, /--checksum/);
        assert.match(result.log, /canvaskit\.wasm.*--copy-props none.*--content-type application\/wasm/);
        assert.match(result.log, /ossutil set-props .*canvaskit\.wasm.*--cache-control no-cache.*--metadata-directive update/);
        assert.match(result.log, /metadata\.json.*--cache-control no-cache/);
        assert.match(result.log, /\.well-known\/.*--cache-control no-cache/);
    } finally {
        await rm(fixture.directory, { recursive: true, force: true });
    }
});

test('uploads gzip JS and CSS at the original keys without changing dist or unrelated objects', async () => {
    const fixture = await createFixture();
    try {
        const assets = [
            ['_expo/static/app.js', 'application/javascript'],
            ['assets/style.css', 'text/css'],
            ['assets/module.mjs', 'application/javascript'],
            ['worker.js', 'application/javascript'],
            ['theme.css', 'text/css'],
        ];
        const bytes = Buffer.from('/* Paws 资源 */\n'.repeat(1000));
        for (const [name] of assets) await writeFile(join(fixture.dist, name), bytes);
        const previous = 'a'.repeat(40);
        const legacy = { size: bytes.length, md5: createHash('md5').update(bytes).digest('hex') };
        const legacyKey = `web/releases/${previous}/_expo/static/app.js`;
        await writeFile(fixture.statePath, JSON.stringify({
            'web/current/.paws-release-revision': { size: 40, text: previous, md5: createHash('md5').update(previous).digest('hex') },
            [legacyKey]: legacy,
            '_expo/static/app.js': legacy,
        }));
        const result = await runUpload(fixture);
        assert.equal(result.status, 0, result.stderr);
        const state = JSON.parse(await readFile(fixture.statePath, 'utf8'));
        assert.deepEqual(state[legacyKey], legacy);
        for (const [name, type] of assets) {
            assert.deepEqual(await readFile(join(fixture.dist, name)), bytes);
            for (const key of [name, `web/releases/${revision}/${name}`]) {
                const object = state[key];
                assert.equal(object.contentType, type, key);
                assert.equal(object.contentEncoding, 'gzip', key);
                assert.equal(object.decodedMd5, createHash('md5').update(bytes).digest('hex'), key);
                assert.equal(object.size, gzipSync(bytes).length);
                assert.ok(object.size < bytes.length);
                assert.equal(object.cacheControl, key.includes('/') ? 'public,max-age=31536000,immutable' : 'no-cache');
            }
        }
        assert.ok(!Object.keys(state).some(key => key.endsWith('.gz')));
        for (const name of ['assets/fonts/Ionicons.abc.ttf', 'canvaskit.wasm', 'metadata.json', 'index.html']) {
            assert.equal(state[`web/releases/${revision}/${name}`].contentEncoding, undefined);
        }
    } finally { await rm(fixture.directory, { recursive: true, force: true }); }
});

test('retry reuses an already verified immutable release', async () => {
    const fixture = await createFixture();
    try {
        const first = await runUpload(fixture);
        assert.equal(first.status, 0, first.stderr);
        await writeFile(fixture.logPath, '');
        const retry = await runUpload(fixture);
        assert.equal(retry.status, 0, retry.stderr);
        assert.match(retry.stdout, /0 uploaded/);
        assert.doesNotMatch(retry.log, /ossutil cp -r \/tmp\/paws-oss-upload-/);
        assert.doesNotMatch(retry.log, /ossutil cp -r oss:/);
        assert.doesNotMatch(retry.log, /ossutil set-props .*desktop-skins/);
    } finally {
        await rm(fixture.directory, { recursive: true, force: true });
    }
});

test('retry uploads only files missing after an interrupted batch', async () => {
    const fixture = await createFixture();
    try {
        const interrupted = await runUpload(fixture, { FAKE_FAIL_AFTER: '2' });
        assert.notEqual(interrupted.status, 0);
        const partial = JSON.parse(await readFile(fixture.statePath, 'utf8'));
        assert.equal(Object.keys(partial).length, 2);
        const retry = await runUpload(fixture);
        assert.equal(retry.status, 0, retry.stderr);
        assert.match(retry.stdout, /2 reused/);
        const completed = JSON.parse(await readFile(fixture.statePath, 'utf8'));
        assert.ok(completed[`web/releases/${revision}/index.html`]);
        assert.ok(completed['_expo/static/app.js']);
    } finally {
        await rm(fixture.directory, { recursive: true, force: true });
    }
});

test('checks every page when an immutable release has more than 1000 objects', async () => {
    const fixture = await createFixture();
    try {
        const state = {};
        for (let index = 0; index < 1001; index++) {
            state[`web/releases/${revision}/extra-${String(index).padStart(4, '0')}`] = {
                size: 1, md5: '0'.repeat(32),
            };
        }
        await writeFile(fixture.statePath, JSON.stringify(state));
        const result = await runUpload(fixture);
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.log, /--continuation-token 1000/);
    } finally {
        await rm(fixture.directory, { recursive: true, force: true });
    }
});

test('rejects a different object under the same immutable revision', async () => {
    const fixture = await createFixture();
    try {
        assert.equal((await runUpload(fixture)).status, 0);
        const state = JSON.parse(await readFile(fixture.statePath, 'utf8'));
        state[`web/releases/${revision}/index.html`].md5 = '0'.repeat(32);
        await writeFile(fixture.statePath, JSON.stringify(state));
        const retry = await runUpload(fixture);
        assert.notEqual(retry.status, 0);
        assert.match(retry.stderr, /Immutable OSS object differs/);
    } finally {
        await rm(fixture.directory, { recursive: true, force: true });
    }
});

test('rejects an invalid release marker before invoking OSS', async () => {
    const fixture = await createFixture('main');
    try {
        const result = await runUpload(fixture);
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /40-character lowercase Git SHA/);
        assert.equal(result.log, '');
    } finally {
        await rm(fixture.directory, { recursive: true, force: true });
    }
});

test('rejects a stale DreamSkin hash before invoking OSS', async () => {
    const fixture = await createFixture(revision, 'background.0000000000000000.webp');
    try {
        const result = await runUpload(fixture);
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /背景文件名与清单不一致/);
        assert.equal(result.log, '');
    } finally {
        await rm(fixture.directory, { recursive: true, force: true });
    }
});

test('rejects a missing second desktop skin before invoking OSS', async () => {
    const fixture = await createFixture();
    try {
        await rm(join(fixture.dist, 'desktop-skins', 'warm-night'), { recursive: true, force: true });
        const result = await runUpload(fixture);
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /背景资源数量不正确/);
        assert.equal(result.log, '');
    } finally {
        await rm(fixture.directory, { recursive: true, force: true });
    }
});


test('large bundles use bounded multipart uploads and reuse only matching checksums', async () => {
    const fixture = await createFixture();
    try {
        const bundle = randomBytes(8.5 * 1024 * 1024);
        await writeFile(join(fixture.dist, '_expo', 'static', 'app.js'), bundle);
        const first = await runUpload(fixture);
        assert.equal(first.status, 0, first.stderr);
        assert.match(first.log, /--bigfile-threshold 8Mi --part-size 1Mi --parallel 4/);
        const key = `web/releases/${revision}/_expo/static/app.js`;
        const state = JSON.parse(await readFile(fixture.statePath, 'utf8'));
        assert.match(state[key].md5, /^[a-f0-9]{32}-9$/);
        await writeFile(fixture.logPath, '');
        const retry = await runUpload(fixture);
        assert.equal(retry.status, 0, retry.stderr);
        assert.match(retry.stdout, /0 uploaded/);
        assert.doesNotMatch(retry.log, /ossutil cp -r \/tmp\/paws-oss-upload-/);
        state[key].md5 = createHash('md5').update(gzipSync(bundle)).digest('hex');
        await writeFile(fixture.statePath, JSON.stringify(state));
        const legacy = await runUpload(fixture);
        assert.equal(legacy.status, 0, legacy.stderr);
        assert.match(legacy.stdout, /0 uploaded/);
        state[key].md5 = '0'.repeat(32) + '-9';
        await writeFile(fixture.statePath, JSON.stringify(state));
        const corrupt = await runUpload(fixture);
        assert.notEqual(corrupt.status, 0);
        assert.match(corrupt.stderr, /Immutable OSS object differs/);
    } finally {
        await rm(fixture.directory, { recursive: true, force: true });
    }
});

test('a new release copies only changed public objects and retains old asset URLs', async () => {
    const fixture = await createFixture();
    try {
        assert.equal((await runUpload(fixture)).status, 0);
        const state = JSON.parse(await readFile(fixture.statePath, 'utf8'));
        state['assets/retained-old.png'] = { size: 3, md5: 'a'.repeat(32) };
        await writeFile(fixture.statePath, JSON.stringify(state));
        await writeFile(join(fixture.dist, '.paws-release-revision'), 'b'.repeat(40));
        await writeFile(join(fixture.dist, '_expo', 'static', 'app.js'), 'changed');
        await writeFile(join(fixture.dist, '_expo', 'static', '[route] #chunk.js'), 'new');
        await writeFile(fixture.logPath, '');
        const result = await runUpload(fixture);
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout, /OSS public sync _expo\/: 2 copied, 0 reused/);
        assert.match(result.stdout, /OSS public sync assets\/: 0 copied, 1 reused/);
        const copied = result.log.split('\n').filter(line => line.startsWith('COPIED _expo/'));
        assert.deepEqual(copied.sort(), ['COPIED _expo/static/[route] #chunk.js', 'COPIED _expo/static/app.js']);
        const final = JSON.parse(await readFile(fixture.statePath, 'utf8'));
        assert.ok(final['assets/retained-old.png']);
        assert.equal(final['_expo/static/app.js'].md5, createHash('md5').update(gzipSync('changed')).digest('hex'));
        assert.equal(final['_expo/static/app.js'].cacheControl, 'public,max-age=31536000,immutable');
    } finally { await rm(fixture.directory, { recursive: true, force: true }); }
});

test('a new immutable release uploads only changed bytes and copies matching prior objects inside OSS', async () => {
    const fixture = await createFixture();
    try {
        await writeFile(join(fixture.dist, '_expo', 'static', 'large.js'), Buffer.alloc(9 * 1024 * 1024, 65));
        await mkdir(join(fixture.dist, 'dsh-image-canvas', 'assets', 'fonts'), { recursive: true });
        await writeFile(join(fixture.dist, 'dsh-image-canvas', 'canvas.js'), Buffer.alloc(4 * 1024 * 1024, 65));
        await writeFile(join(fixture.dist, 'dsh-image-canvas', 'canvas.css'), '.canvas { display: block; }');
        await writeFile(join(fixture.dist, 'dsh-image-canvas', 'assets', 'fonts', 'test.woff2'), 'canvas font');
        assert.equal((await runUpload(fixture)).status, 0);
        await activateFixtureRevision(fixture);
        const next = 'c'.repeat(40);
        await writeFile(join(fixture.dist, '.paws-release-revision'), next + '\n');
        await writeFile(join(fixture.dist, '_expo', 'static', 'app.js'), 'changed');
        await writeFile(fixture.logPath, '');
        const result = await runUpload(fixture);
        assert.equal(result.status, 0, result.stderr);
        assert.ok(result.stdout.includes(`2 uploaded (${41 + gzipSync('changed').length} B)`));
        const state = JSON.parse(await readFile(fixture.statePath, 'utf8'));
        for (const name of ['assets/fonts/Ionicons.abc.ttf', '_expo/static/large.js', 'canvaskit.wasm',
            'dsh-image-canvas/canvas.js', 'dsh-image-canvas/canvas.css', 'dsh-image-canvas/assets/fonts/test.woff2']) {
            assert.deepEqual(state[`web/releases/${next}/${name}`], state[`web/releases/${revision}/${name}`]);
            assert.ok(result.log.includes(`COPIED web/releases/${next}/${name}`));
        }
        assert.notEqual(state[`web/releases/${next}/_expo/static/app.js`].md5, state[`web/releases/${revision}/_expo/static/app.js`].md5);
        assert.equal(state[`web/releases/${next}/.paws-release-revision`].text, next + '\n');
    } finally { await rm(fixture.directory, { recursive: true, force: true }); }
});

test('a prior object with equal size but different bytes is uploaded, never reused', async () => {
    const fixture = await createFixture();
    try {
        assert.equal((await runUpload(fixture)).status, 0);
        await activateFixtureRevision(fixture);
        const next = 'd'.repeat(40);
        await writeFile(join(fixture.dist, '.paws-release-revision'), next + '\n');
        await writeFile(join(fixture.dist, '_expo', 'static', 'app.js'), 'new');
        await writeFile(fixture.logPath, '');
        const result = await runUpload(fixture);
        assert.equal(result.status, 0, result.stderr);
        assert.ok(!result.log.includes(`COPIED web/releases/${next}/_expo/static/app.js`));
        const state = JSON.parse(await readFile(fixture.statePath, 'utf8'));
        assert.equal(state[`web/releases/${next}/_expo/static/app.js`].md5, createHash('md5').update(gzipSync('new')).digest('hex'));
    } finally { await rm(fixture.directory, { recursive: true, force: true }); }
});

test('a corrupted server-side release copy fails verification before public asset updates', async () => {
    const fixture = await createFixture();
    try {
        assert.equal((await runUpload(fixture)).status, 0);
        await activateFixtureRevision(fixture);
        const next = 'e'.repeat(40);
        await writeFile(join(fixture.dist, '.paws-release-revision'), next + '\n');
        await writeFile(fixture.logPath, '');
        const result = await runUpload(fixture, { FAKE_CORRUPT_COPY_KEY: `web/releases/${next}/canvaskit.wasm` });
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /OSS object failed checksum verification/);
        assert.doesNotMatch(result.log, /COPIED (?:_expo|assets|desktop-skins)\//);
        assert.doesNotMatch(result.stdout, /等待公开 HTTP/);
    } finally { await rm(fixture.directory, { recursive: true, force: true }); }
});

test('an interrupted reuse batch resumes without changing the active entry', async () => {
    const fixture = await createFixture();
    try {
        assert.equal((await runUpload(fixture)).status, 0);
        await activateFixtureRevision(fixture);
        const next = 'f'.repeat(40);
        await writeFile(join(fixture.dist, '.paws-release-revision'), next + '\n');
        const interrupted = await runUpload(fixture, { FAKE_FAIL_AFTER: '2' });
        assert.notEqual(interrupted.status, 0);
        const partial = JSON.parse(await readFile(fixture.statePath, 'utf8'));
        assert.equal(partial['web/current/.paws-release-revision'].text, revision + '\n');
        assert.equal(Object.keys(partial).filter(key => key.startsWith(`web/releases/${next}/`)).length, 2);
        const retry = await runUpload(fixture);
        assert.equal(retry.status, 0, retry.stderr);
        assert.match(retry.stdout, /1 uploaded \(41 B\), \d+ copied inside OSS .*2 reused/);
        const complete = JSON.parse(await readFile(fixture.statePath, 'utf8'));
        assert.equal(complete[`web/releases/${next}/.paws-release-revision`].text, next + '\n');
        assert.equal(complete['web/current/.paws-release-revision'].text, revision + '\n');
    } finally { await rm(fixture.directory, { recursive: true, force: true }); }
});

test('invalid prior revision hints fall back to uploading without using arbitrary source prefixes', async () => {
    const fixture = await createFixture();
    try {
        await writeFile(fixture.statePath, JSON.stringify({
            'web/current/.paws-release-revision': { size: 9, md5: '0'.repeat(32), text: '../escape' },
        }));
        const result = await runUpload(fixture);
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout, /0 copied inside OSS/);
        assert.doesNotMatch(result.log, /web\/releases\/\.\./);
    } finally { await rm(fixture.directory, { recursive: true, force: true }); }
});

test('prior-release listing errors abort instead of pretending the source is absent', async () => {
    const fixture = await createFixture();
    try {
        assert.equal((await runUpload(fixture)).status, 0);
        await activateFixtureRevision(fixture);
        await writeFile(join(fixture.dist, '.paws-release-revision'), 'f'.repeat(40) + '\n');
        await writeFile(fixture.logPath, '');
        const result = await runUpload(fixture, { FAKE_FAIL_LIST_PREFIX: `web/releases/${revision}/` });
        assert.notEqual(result.status, 0);
        assert.doesNotMatch(result.log, /ossutil cp /);
    } finally { await rm(fixture.directory, { recursive: true, force: true }); }
});

test('1001 unchanged public assets require only paginated listings and no copy commands', async () => {
    const fixture = await createFixture();
    try {
        const state = {};
        for (let i = 0; i < 1001; i++) {
            const name = `image-${i}.png`;
            await writeFile(join(fixture.dist, 'assets', name), String(i));
            state[`assets/${name}`] = { size: String(i).length, md5: createHash('md5').update(String(i)).digest('hex') };
        }
        state['assets/fonts/Ionicons.abc.ttf'] = { size: 4, md5: createHash('md5').update('font').digest('hex') };
        await writeFile(fixture.statePath, JSON.stringify(state));
        const result = await runUpload(fixture);
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout, /OSS public sync assets\/: 0 copied, 1002 reused/);
        const listCalls = result.log.split('\n').filter(line => /--prefix assets\/ --max-keys/.test(line));
        assert.equal(listCalls.length, 2);
        assert.match(listCalls[1], /--continuation-token 1000/);
        assert.doesNotMatch(result.log, /COPIED assets\//);
        assert.doesNotMatch(result.log, /ossutil cp .*oss:\/\/test-web-bucket\/assets\//);
    } finally { await rm(fixture.directory, { recursive: true, force: true }); }
});

test('public listing failures abort instead of treating existing objects as absent', async () => {
    const fixture = await createFixture();
    try {
        const result = await runUpload(fixture, { FAKE_FAIL_LIST_PREFIX: '_expo/' });
        assert.notEqual(result.status, 0);
        assert.doesNotMatch(result.log, /COPIED /);
    } finally { await rm(fixture.directory, { recursive: true, force: true }); }
});

test('public checksum verification catches corruption after a delta copy', async () => {
    const fixture = await createFixture();
    try {
        const result = await runUpload(fixture, { FAKE_CORRUPT_COPY_KEY: '_expo/static/app.js' });
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /OSS public object failed checksum verification/);
        assert.doesNotMatch(result.stdout, /等待公开 HTTP/);
    } finally { await rm(fixture.directory, { recursive: true, force: true }); }
});
