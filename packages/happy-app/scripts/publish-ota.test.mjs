import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./publish-ota.js', import.meta.url));
const fakeAliyun = fileURLToPath(new URL('../../../scripts/test-helpers/fake-aliyun.cjs', import.meta.url));

async function fixture(serverOverrides = {}) {
    const directory = await mkdtemp(join(tmpdir(), 'paws-ota-upload-'));
    const dist = join(directory, 'dist');
    const bin = join(directory, 'aliyun');
    const statePath = join(directory, 'oss.json');
    const logPath = join(directory, 'aliyun.log');
    const outputPath = join(directory, 'github-output');
    await mkdir(join(dist, 'bundles'), { recursive: true });
    await mkdir(join(dist, 'assets'), { recursive: true });
    await Promise.all([
        writeFile(join(dist, 'bundles', 'main.js'), 'the same Android bundle'),
        writeFile(join(dist, 'assets', 'logo'), 'image bytes'),
        writeFile(join(dist, 'assets', 'logo-copy'), 'image bytes'),
        writeFile(join(dist, 'metadata.json'), JSON.stringify({ fileMetadata: Object.fromEntries(
            ['android', 'ios'].map((platform) => [platform, {
                bundle: 'bundles/main.js',
                assets: [
                    { path: 'assets/logo', ext: 'png' },
                    { path: 'assets/logo-copy', ext: 'png' },
                ],
            }])
        ) })),
        writeFile(statePath, '{}'), writeFile(outputPath, ''),
        copyFile(fakeAliyun, bin),
    ]);
    await chmod(bin, 0o755);

    const requests = [];
    const server = createServer(async (req, res) => {
        const key = decodeURIComponent((req.url || '/').replace(/^\/+/, ''));
        requests.push({ method: req.method, key, encoding: req.headers['accept-encoding'] });
        const state = JSON.parse(await readFile(statePath, 'utf8'));
        const entry = state[key];
        if (!entry) {
            res.writeHead(404);
            res.end();
            return;
        }
        if (serverOverrides.headStatus) {
            res.writeHead(serverOverrides.headStatus);
            res.end();
            return;
        }
        const headers = {
            'content-length': String(serverOverrides.contentLength ?? entry.size),
            etag: `"${serverOverrides.etag ?? entry.md5}"`,
            'x-oss-hash-crc64ecma': serverOverrides.crc64 ?? '12345678901234567890',
        };
        res.writeHead(200, headers);
        res.end();
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const publicBase = `http://127.0.0.1:${port}`;
    const close = () => new Promise((resolve) => server.close(resolve));
    return { directory, dist, bin, statePath, logPath, outputPath, publicBase, requests, close };
}

function publish(f, variant, extraEnv = {}, platform = 'android', extraArgs = []) {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [script, '--variant', variant, '--channel', variant,
            '--platform', platform, ...(variant === 'preview' ? ['--skip-latest'] : []), ...extraArgs], {
            env: { ...process.env, APP_ENV: variant, ALIYUN_BIN: f.bin, OTA_DIST_DIR: f.dist,
                OTA_OSS_PUBLIC_BASE: f.publicBase,
                FAKE_OSS_STATE: f.statePath, FAKE_ALIYUN_LOG: f.logPath,
                GITHUB_OUTPUT: f.outputPath, GITHUB_EVENT_PATH: '',
                OTA_DISPLAY_TITLE: 'Upload reuse test', ...extraEnv },
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
        child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
        child.on('error', reject);
        child.on('close', (status) => resolve({ status, stdout, stderr }));
    });
}

test('preview and production manifests reuse one uploaded bundle and record verification metadata', async () => {
    const f = await fixture();
    try {
        const sourceHeadSha = 'a'.repeat(40);
        const preview = await publish(f, 'preview', {
            GITHUB_ACTIONS: 'true',
            GITHUB_RUN_ID: '987654321',
            GITHUB_REPOSITORY: 'wangjs-jacky/happy',
            GITHUB_WORKFLOW: 'Self-hosted OTA preview (on demand)',
            OTA_SOURCE_HEAD_SHA: sourceHeadSha,
        });
        assert.equal(preview.status, 0, preview.stderr);
        const production = await publish(f, 'production');
        assert.equal(production.status, 0, production.stderr);

        const state = JSON.parse(await readFile(f.statePath, 'utf8'));
        const shared = Object.keys(state).filter((key) => key.startsWith('updates/android/shared/'));
        assert.equal(shared.length, 2, shared.join('\n'));
        const previewKey = Object.keys(state).find((key) => key.startsWith('manifests/android/24/preview/') && !key.endsWith('latest.json'));
        const previewMetaKey = Object.keys(state).find((key) => key.startsWith('meta/android/24/preview/'));
        const productionKey = Object.keys(state).find((key) => key.startsWith('manifests/android/25/production/') && !key.endsWith('latest.json'));
        const previewManifest = JSON.parse(state[previewKey].text);
        const previewMeta = JSON.parse(state[previewMetaKey].text);
        const productionManifest = JSON.parse(state[productionKey].text);

        assert.equal(previewManifest.runtimeVersion, '24');
        assert.equal(productionManifest.runtimeVersion, '25');
        assert.equal(previewManifest.launchAsset.url, productionManifest.launchAsset.url);
        assert.equal(previewManifest.assets[0].url, previewManifest.assets[1].url);
        assert.equal(previewManifest.assets[0].url, productionManifest.assets[0].url);

        assert.equal(previewMeta.git.sourceHeadSha, sourceHeadSha);
        assert.equal(previewMeta.platform, 'android');
        assert.equal(previewMeta.runtimeVersion, '24');
        assert.equal(previewMeta.artifact.bundleSize, Buffer.byteLength('the same Android bundle'));
        assert.equal(previewMeta.artifact.bundleSha256, createHash('sha256').update('the same Android bundle').digest('hex'));
        assert.equal(previewMeta.artifact.bundleEtag, createHash('md5').update('the same Android bundle').digest('hex'));
        assert.equal(previewMeta.artifact.bundleCrc64, '12345678901234567890');
        assert.equal(previewMeta.artifact.manifestSha256, createHash('sha256').update(state[previewKey].text).digest('hex'));
        assert.equal(previewMeta.verification.method, 'ci-upload-etag+public-head');
        assert.equal(previewMeta.verification.publicHeadStatus, 200);
        assert.equal(previewMeta.verification.ciRunId, '987654321');
        assert.equal(previewMeta.verification.ciRunUrl, 'https://github.com/wangjs-jacky/happy/actions/runs/987654321');

        const outputs = await readFile(f.outputPath, 'utf8');
        assert.match(outputs, new RegExp(`ota_source_head_sha=${sourceHeadSha}`));
        assert.match(outputs, /ota_bundle_etag=[a-f0-9]{32}/);
        assert.match(outputs, /ota_manifest_sha256=[a-f0-9]{64}/);
        assert.match(outputs, /ota_public_head_status=200/);

        assert.equal(f.requests.length, 2);
        assert.ok(f.requests.every((req) => req.method === 'HEAD' && req.encoding === 'identity'));

        const log = await readFile(f.logPath, 'utf8');
        assert.equal((log.match(/ossutil cp -r /g) || []).length, 2, log);
        assert.ok(log.indexOf('meta/android/25/production/') < log.indexOf('manifests/android/25/production/latest.json'));
        assert.match(production.stdout, /0 uploaded/);
    } finally {
        await f.close();
        await rm(f.directory, { recursive: true, force: true });
    }
});

test('preserves the iOS production OTA runtime when Android moves forward', async () => {
    const f = await fixture();
    try {
        const result = await publish(f, 'production', {}, 'ios');
        assert.equal(result.status, 0, result.stderr);
        const state = JSON.parse(await readFile(f.statePath, 'utf8'));
        const manifest = JSON.parse(state['manifests/ios/24/production/latest.json'].text);
        assert.equal(manifest.runtimeVersion, '24');
    } finally {
        await f.close();
        await rm(f.directory, { recursive: true, force: true });
    }
});

test('keeps production latest unchanged if version metadata upload fails', async () => {
    const f = await fixture();
    try {
        const result = await publish(f, 'production', { FAKE_FAIL_DEST_PREFIX: 'meta/android/25/production/' });
        assert.notEqual(result.status, 0);
        const state = JSON.parse(await readFile(f.statePath, 'utf8'));
        assert.ok(Object.keys(state).some((key) => key.startsWith('manifests/android/25/production/') && !key.endsWith('latest.json')));
        assert.ok(!state['manifests/android/25/production/latest.json']);
    } finally {
        await f.close();
        await rm(f.directory, { recursive: true, force: true });
    }
});

test('aborts before writing manifest or latest when public bundle HEAD check fails', async () => {
    for (const [label, override] of [
        ['http-403', { headStatus: 403 }],
        ['etag-mismatch', { etag: '0'.repeat(32) }],
        ['size-mismatch', { contentLength: 999999 }],
    ]) {
        const f = await fixture(override);
        try {
            const result = await publish(f, 'production');
            assert.notEqual(result.status, 0, label);
            assert.match(result.stderr, /主包公网 HEAD/, label);
            const state = JSON.parse(await readFile(f.statePath, 'utf8'));
            assert.ok(!Object.keys(state).some((key) => key.startsWith('manifests/')), label);
            assert.ok(!Object.keys(state).some((key) => key.startsWith('meta/')), label);
        } finally {
            await f.close();
            await rm(f.directory, { recursive: true, force: true });
        }
    }
});

test('does not publish a manifest when a shared hash key has conflicting bytes', async () => {
    const f = await fixture();
    try {
        assert.equal((await publish(f, 'preview')).status, 0);
        const state = JSON.parse(await readFile(f.statePath, 'utf8'));
        const assetKey = Object.keys(state).find((key) => key.startsWith('updates/android/shared/assets/'));
        state[assetKey].md5 = '0'.repeat(32);
        await writeFile(f.statePath, JSON.stringify(state));
        const production = await publish(f, 'production');
        assert.notEqual(production.status, 0);
        assert.match(production.stderr, /Immutable OSS object differs/);
        const nextState = JSON.parse(await readFile(f.statePath, 'utf8'));
        assert.ok(!Object.keys(nextState).some((key) => key.startsWith('manifests/android/25/production/')));
    } finally {
        await f.close();
        await rm(f.directory, { recursive: true, force: true });
    }
});
