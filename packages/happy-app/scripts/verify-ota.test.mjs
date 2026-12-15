import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
    OtaVerifyError,
    parseEmbeddedCommentMeta,
    sha256Base64URLFromHex,
    sha256Hex,
    verifyOta,
} from './verify-ota.mjs';

const verifyCli = fileURLToPath(new URL('./verify-ota.mjs', import.meta.url));

async function createMockOssServer(objects = {}) {
    const requests = [];
    const server = createServer((req, res) => {
        const parsed = new URL(req.url, 'http://127.0.0.1');
        requests.push({ method: req.method, pathname: parsed.pathname, query: parsed.search, encoding: req.headers['accept-encoding'] });

        if (parsed.pathname === '/' && parsed.searchParams.get('list-type') === '2') {
            const prefix = parsed.searchParams.get('prefix') || '';
            const keys = Object.keys(objects).filter((k) => k.startsWith(prefix)).sort();
            const xml = [
                '<?xml version="1.0" encoding="UTF-8"?>',
                '<ListBucketResult>',
                '<IsTruncated>false</IsTruncated>',
                ...keys.map((k) => `<Contents><Key>${k}</Key></Contents>`),
                '</ListBucketResult>',
            ].join('');
            res.writeHead(200, { 'content-type': 'application/xml' });
            res.end(xml);
            return;
        }

        const key = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
        const entry = objects[key];
        if (!entry) {
            res.writeHead(404);
            res.end();
            return;
        }
        const status = entry.status ?? 200;
        const body = entry.body ?? '';
        const headers = {
            'content-type': entry.contentType || 'application/octet-stream',
            'content-length': String(entry.contentLength ?? Buffer.byteLength(body)),
            ...(entry.etag ? { etag: `"${entry.etag}"` } : {}),
            ...(entry.crc64 ? { 'x-oss-hash-crc64ecma': entry.crc64 } : {}),
        };
        res.writeHead(status, headers);
        res.end(req.method === 'HEAD' ? undefined : body);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    return {
        ossBase: `http://127.0.0.1:${port}`,
        requests,
        objects,
        close: () => new Promise((resolve) => server.close(resolve)),
    };
}

function buildFixtureObjects(ossBase, overrides = {}) {
    const channel = overrides.channel || 'preview';
    const platform = overrides.platform || 'android';
    const runtimeVersion = overrides.runtimeVersion || (channel === 'production' ? '25' : '24');
    const stamp = overrides.stamp || '1799000000123';
    const sourceHeadSha = overrides.sourceHeadSha || 'a'.repeat(40);
    const bundleBytes = Buffer.from(overrides.bundleBytes || 'console.log("paws-bundle-v1");');
    const bundleSha256 = sha256Hex(bundleBytes);
    const bundleMd5 = createHash('md5').update(bundleBytes).digest('hex');
    const bundleEtag = overrides.bundleEtag || bundleMd5;
    const bundleCrc64 = overrides.bundleCrc64 || '998877665544332211';
    const bundleKey = `updates/${platform}/shared/bundles/${bundleSha256}.js`;
    const manifestKey = `manifests/${platform}/${runtimeVersion}/${channel}/${stamp}.json`;
    const metaKey = `meta/${platform}/${runtimeVersion}/${channel}/${stamp}.json`;
    const updateId = overrides.updateId || '11111111-2222-3333-4444-555555555555';

    const manifestObj = {
        id: updateId,
        createdAt: '2026-12-16T03:00:00.000Z',
        runtimeVersion,
        launchAsset: {
            hash: sha256Base64URLFromHex(bundleSha256),
            key: bundleMd5,
            contentType: 'application/javascript',
            url: `${ossBase}/${bundleKey}`,
        },
        assets: [],
        metadata: {},
        extra: {
            git: { sha: sourceHeadSha.slice(0, 9), fullSha: sourceHeadSha, sourceHeadSha },
            display: { title: 'Test OTA Feature' },
        },
    };
    const manifestText = JSON.stringify(manifestObj, null, 2);
    const manifestSha256 = sha256Hex(manifestText);

    const metaObj = {
        stamp,
        createdAt: manifestObj.createdAt,
        id: updateId,
        channel,
        platform,
        runtimeVersion,
        git: { sha: sourceHeadSha.slice(0, 9), fullSha: sourceHeadSha, sourceHeadSha },
        display: {
            title: 'Test OTA Feature',
            source: { type: 'pull_request', number: '1103', url: 'https://github.com/wangjs-jacky/happy/pull/1103' },
        },
        artifact: {
            bundleKey,
            bundleSha256,
            bundleMd5,
            bundleSize: bundleBytes.length,
            bundleEtag,
            bundleCrc64,
            manifestKey,
            manifestSha256,
            assetCount: 0,
        },
        verification: {
            method: 'ci-upload-etag+public-head',
            publicHeadStatus: 200,
            verifiedAt: '2026-12-16T03:00:01.000Z',
            ...(overrides.ciRunId !== null ? {
                ciRunId: overrides.ciRunId || '555001',
                ciRunUrl: `https://github.com/wangjs-jacky/happy/actions/runs/${overrides.ciRunId || '555001'}`,
            } : {}),
        },
    };

    return {
        stamp,
        updateId,
        sourceHeadSha,
        bundleKey,
        bundleSha256,
        bundleEtag,
        bundleCrc64,
        manifestKey,
        metaKey,
        manifestText,
        metaObj,
        objects: {
            [bundleKey]: {
                body: overrides.servedBundleBytes ?? bundleBytes,
                contentType: 'application/javascript',
                contentLength: overrides.servedBundleLength ?? bundleBytes.length,
                etag: overrides.servedBundleEtag ?? bundleEtag,
                crc64: overrides.servedBundleCrc64 ?? bundleCrc64,
                status: overrides.servedBundleStatus ?? 200,
            },
            [manifestKey]: {
                body: manifestText,
                contentType: 'application/json',
            },
            [metaKey]: {
                body: JSON.stringify(metaObj, null, 2),
                contentType: 'application/json',
            },
        },
    };
}

test('parseEmbeddedCommentMeta reads embedded JSON metadata and legacy markdown tables', () => {
    const embedded = parseEmbeddedCommentMeta(
        '<!-- ota-preview-bot -->\n<!-- ota-preview-meta:{"stamp":"1799000000123","sourceHeadSha":"abc"} -->\nbody',
        'preview'
    );
    assert.equal(embedded.stamp, '1799000000123');
    assert.equal(embedded.sourceHeadSha, 'abc');

    const legacy = parseEmbeddedCommentMeta(
        '<!-- ota-preview-bot -->\n| Update ID | `11111111-2222-3333-4444-555555555555` |\n| stamp | `1799000000456` |\n| runtimeVersion | `24`（须与装机 APK 一致） |',
        'preview'
    );
    assert.equal(legacy.stamp, '1799000000456');
    assert.equal(legacy.runtimeVersion, '24');
    assert.equal(legacy.legacy, true);
});

test('verifies PR preview via CI authority + zero-body HEAD with zero bundle GET requests', async () => {
    const server = await createMockOssServer();
    try {
        const fx = buildFixtureObjects(server.ossBase, { channel: 'preview' });
        Object.assign(server.objects, fx.objects);

        const runGh = (args) => {
            if (args[0] === 'pr' && args[1] === 'view') {
                return {
                    number: 1103,
                    state: 'OPEN',
                    headRefOid: fx.sourceHeadSha,
                    url: 'https://github.com/wangjs-jacky/happy/pull/1103',
                    title: 'feat(app): test preview',
                    comments: [{
                        body: `<!-- ota-preview-bot -->\n<!-- ota-preview-meta:${JSON.stringify({
                            stamp: fx.stamp,
                            id: fx.updateId,
                            channel: 'preview',
                            runtimeVersion: '24',
                            sourceHeadSha: fx.sourceHeadSha,
                        })} -->`,
                    }],
                };
            }
            if (args[0] === 'run' && args[1] === 'view') {
                return {
                    databaseId: 555001,
                    status: 'completed',
                    conclusion: 'success',
                    workflowName: 'Self-hosted OTA preview (on demand)',
                    event: 'workflow_dispatch',
                    headSha: 'f'.repeat(40), // main ref when dispatched via workflow_dispatch
                    url: 'https://github.com/wangjs-jacky/happy/actions/runs/555001',
                };
            }
            throw new Error(`Unexpected gh args: ${args.join(' ')}`);
        };

        const result = await verifyOta({
            pr: '1103',
            channel: 'preview',
            ossBase: server.ossBase,
            checkLatest: true,
        }, { runGh });

        assert.equal(result.ok, true);
        assert.equal(result.verifiedScope, 'publish-and-artifact-head');
        assert.equal(result.stamp, fx.stamp);
        assert.equal(result.updateId, fx.updateId);
        assert.equal(result.ciAuthority.verified, true);
        assert.equal(result.latestStatus.status, 'absent');
        assert.equal(result.bundle.headStatus, 200);
        assert.equal(result.bundle.fullDownload, null);

        const bundleRequests = server.requests.filter((r) => r.pathname === `/${fx.bundleKey}`);
        assert.deepEqual(bundleRequests.map((r) => r.method), ['HEAD']);
        assert.equal(bundleRequests[0].encoding, 'identity');
    } finally {
        await server.close();
    }
});

test('rejects stale preview when PR has newer commits than published preview stamp', async () => {
    const server = await createMockOssServer();
    try {
        const fx = buildFixtureObjects(server.ossBase, {
            channel: 'preview',
            sourceHeadSha: '1'.repeat(40),
        });
        Object.assign(server.objects, fx.objects);

        const runGh = (args) => {
            if (args[0] === 'pr') {
                return {
                    number: 1103,
                    state: 'OPEN',
                    headRefOid: '2'.repeat(40),
                    url: 'https://github.com/wangjs-jacky/happy/pull/1103',
                    title: 'feat(app): moved head',
                    comments: [{
                        body: `<!-- ota-preview-bot -->\n<!-- ota-preview-meta:${JSON.stringify({ stamp: fx.stamp })} -->`,
                    }],
                };
            }
            throw new Error(`Unexpected gh args: ${args.join(' ')}`);
        };

        await assert.rejects(
            () => verifyOta({ pr: '1103', channel: 'preview', ossBase: server.ossBase }, { runGh }),
            (err) => err instanceof OtaVerifyError && err.code === 'STALE_PREVIEW'
        );
        assert.equal(server.requests.filter((r) => r.pathname === `/${fx.bundleKey}`).length, 0);
    } finally {
        await server.close();
    }
});

test('rejects when authoritative CI run failed or bundle HEAD metadata disagrees', async () => {
    const server = await createMockOssServer();
    try {
        const fx = buildFixtureObjects(server.ossBase, { channel: 'production' });
        Object.assign(server.objects, fx.objects);

        await assert.rejects(
            () => verifyOta({ stamp: fx.stamp, channel: 'production', ossBase: server.ossBase }, {
                runGh: () => ({
                    databaseId: 555001,
                    status: 'completed',
                    conclusion: 'failure',
                    workflowName: 'Self-hosted OTA production (on merge to main)',
                    event: 'push',
                    headSha: fx.sourceHeadSha,
                }),
            }),
            (err) => err instanceof OtaVerifyError && err.code === 'CI_RUN_NOT_SUCCESSFUL'
        );

        server.objects[fx.bundleKey].etag = '0'.repeat(32);
        await assert.rejects(
            () => verifyOta({ stamp: fx.stamp, channel: 'production', ossBase: server.ossBase, checkCi: false }),
            (err) => err instanceof OtaVerifyError && err.code === 'BUNDLE_ETAG_MISMATCH'
        );
    } finally {
        await server.close();
    }
});

test('production commit verification distinguishes fixed target match from an advanced latest.json', async () => {
    const server = await createMockOssServer();
    try {
        const fx = buildFixtureObjects(server.ossBase, {
            channel: 'production',
            sourceHeadSha: 'b'.repeat(40),
        });
        Object.assign(server.objects, fx.objects);
        server.objects['manifests/android/25/production/latest.json'] = {
            body: JSON.stringify({
                id: '99999999-2222-3333-4444-555555555555',
                createdAt: '2026-12-16T03:10:00.000Z',
                runtimeVersion: '25',
                extra: { git: { sha: 'cccccccc1' } },
            }),
            contentType: 'application/json',
        };

        const runGh = (args) => {
            if (args[0] === 'api') {
                return [{
                    body: `<!-- ota-production-meta:${JSON.stringify({ stamp: fx.stamp, runtimeVersion: '25' })} -->`,
                }];
            }
            if (args[0] === 'run') {
                return {
                    databaseId: 555001,
                    status: 'completed',
                    conclusion: 'success',
                    workflowName: 'Self-hosted OTA production (on merge to main)',
                    event: 'push',
                    headSha: fx.sourceHeadSha,
                    url: 'https://github.com/wangjs-jacky/happy/actions/runs/555001',
                };
            }
            throw new Error(`Unexpected gh args: ${args.join(' ')}`);
        };

        const result = await verifyOta({
            commit: fx.sourceHeadSha,
            channel: 'production',
            checkLatest: true,
            ossBase: server.ossBase,
        }, { runGh });

        assert.equal(result.ok, true);
        assert.equal(result.updateId, fx.updateId);
        assert.equal(result.latestStatus.status, 'advanced');
        assert.equal(result.latestStatus.id, '99999999-2222-3333-4444-555555555555');
        const bundleRequests = server.requests.filter((r) => r.pathname === `/${fx.bundleKey}`);
        assert.deepEqual(bundleRequests.map((r) => r.method), ['HEAD']);
        assert.equal(bundleRequests[0].encoding, 'identity');
    } finally {
        await server.close();
    }
});

test('explicit --full-download verifies bundle bytes and rejects tampered content', async () => {
    const server = await createMockOssServer();
    try {
        const fx = buildFixtureObjects(server.ossBase, { channel: 'preview', ciRunId: null });
        Object.assign(server.objects, fx.objects);

        const okResult = await verifyOta({
            stamp: fx.stamp,
            channel: 'preview',
            ossBase: server.ossBase,
            checkCi: false,
            fullDownload: true,
        });
        assert.equal(okResult.verifiedScope, 'publish-artifact-head-and-full-download');
        assert.equal(okResult.bundle.fullDownload.sha256, fx.bundleSha256);
        const methods = server.requests.filter((r) => r.pathname === `/${fx.bundleKey}`).map((r) => r.method);
        assert.deepEqual(methods, ['HEAD', 'GET']);

        // Serve tampered body with same length & forged headers -> fullDownload catches it
        server.objects[fx.bundleKey].body = Buffer.from('console.log("paws-bundle-v2");');
        await assert.rejects(
            () => verifyOta({
                stamp: fx.stamp,
                channel: 'preview',
                ossBase: server.ossBase,
                checkCi: false,
                fullDownload: true,
            }),
            (err) => err instanceof OtaVerifyError && err.code === 'BUNDLE_SHA256_MISMATCH'
        );
    } finally {
        await server.close();
    }
});

test('CLI outputs structured JSON and enforces zero-body HEAD by default', async () => {
    const server = await createMockOssServer();
    try {
        const fx = buildFixtureObjects(server.ossBase, { channel: 'preview', ciRunId: null });
        Object.assign(server.objects, fx.objects);

        const run = await new Promise((resolve, reject) => {
            const child = spawn(process.execPath, [
                verifyCli, '--stamp', fx.stamp, '--channel', 'preview',
                '--oss-base', server.ossBase, '--no-check-ci', '--json',
            ], { encoding: 'utf8' });
            let stdout = '';
            let stderr = '';
            child.stdout.on('data', (d) => { stdout += d.toString(); });
            child.stderr.on('data', (d) => { stderr += d.toString(); });
            child.on('error', reject);
            child.on('close', (status) => resolve({ status, stdout, stderr }));
        });
        assert.equal(run.status, 0, run.stderr);
        const parsed = JSON.parse(run.stdout);
        assert.equal(parsed.ok, true);
        assert.equal(parsed.stamp, fx.stamp);
        const bundleRequests = server.requests.filter((r) => r.pathname === `/${fx.bundleKey}`);
        assert.deepEqual(bundleRequests.map((r) => r.method), ['HEAD']);
        assert.equal(bundleRequests[0].encoding, 'identity');
    } finally {
        await server.close();
    }
});
