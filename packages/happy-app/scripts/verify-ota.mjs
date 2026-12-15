#!/usr/bin/env node
// scripts/verify-ota.mjs
// 只读、零整包下载的跨 Agent OTA 验收入口：
// 核对权威 CI 运行记录 + 轻量 meta/manifest + 主包公网 HEAD（0 字节正文），
// 默认禁止下载完整 JS 主包；仅排查疑似文件内容损坏时才允许显式传 --full-download。

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { defaultRuntimeVersion } = require('./ota-runtime-config.js');

const DEFAULT_REPO = 'wangjs-jacky/happy';
const DEFAULT_OSS_BASE = 'https://happy-app-ota-jacky.oss-cn-hangzhou.aliyuncs.com';
const MAX_META_SCAN = 40;
const REQUEST_TIMEOUT_MS = 15000;

export class OtaVerifyError extends Error {
    constructor(code, message, details = {}) {
        super(message);
        this.name = 'OtaVerifyError';
        this.code = code;
        this.details = details;
    }
}

export function normalizeEtag(etag) {
    return String(etag || '').trim().replace(/^W\//i, '').replace(/^"|"$/g, '').toLowerCase();
}

export function sha256Hex(input) {
    return createHash('sha256').update(input).digest('hex');
}

export function sha256Base64URLFromHex(hex) {
    return Buffer.from(hex, 'hex').toString('base64')
        .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function parseEmbeddedCommentMeta(body, kind = 'preview') {
    const text = String(body || '');
    const metaPattern = new RegExp(`<!--\\s*ota-${kind}-meta:(\\{[\\s\\S]*?\\})\\s*-->`);
    const embedded = text.match(metaPattern);
    if (embedded) {
        try {
            const parsed = JSON.parse(embedded[1]);
            if (parsed && typeof parsed === 'object') return parsed;
        } catch {
            // Fall through to legacy table extraction.
        }
    }
    const stampMatch = text.match(/\|\s*stamp\s*\|\s*`?(\d{10,})`?\s*\|/i);
    if (!stampMatch) return null;
    const idMatch = text.match(/\|\s*Update ID\s*\|\s*`?([0-9a-f-]{36})`?\s*\|/i);
    const channelMatch = text.match(/\|\s*频道\s*\|\s*`?([a-z-]+)`?\s*\|/i);
    const runtimeMatch = text.match(/\|\s*runtimeVersion\s*\|\s*`?([0-9]+)`?/i);
    const commitMatch = text.match(/\|\s*对应\s*commit\s*\|\s*`?([0-9a-f]{7,40})`?\s*\|/i);
    return {
        stamp: stampMatch[1],
        id: idMatch?.[1] || undefined,
        channel: channelMatch?.[1] || undefined,
        runtimeVersion: runtimeMatch?.[1] || undefined,
        commit: commitMatch?.[1] || undefined,
        legacy: true,
    };
}

export function extractStampsFromListingXml(xml, prefix) {
    const stamps = [];
    for (const match of String(xml || '').matchAll(/<Key>([^<]+)<\/Key>/g)) {
        const key = match[1];
        if (!key.startsWith(prefix) || !key.endsWith('.json')) continue;
        const candidate = key.slice(prefix.length, -'.json'.length);
        if (/^\d{10,}$/.test(candidate)) stamps.push(candidate);
    }
    return stamps;
}

export function parseArgs(argv) {
    const out = {
        platform: 'android',
        checkCi: true,
        checkLatest: false,
        fullDownload: false,
        json: false,
        latest: false,
        repo: process.env.OTA_VERIFY_REPO || DEFAULT_REPO,
        ossBase: (process.env.OTA_OSS_PUBLIC_BASE || DEFAULT_OSS_BASE).replace(/\/+$/, ''),
        ghBin: process.env.GH_BIN || 'gh',
    };
    for (let i = 0; i < argv.length; i += 1) {
        const a = argv[i];
        const next = () => {
            if (i + 1 >= argv.length) throw new OtaVerifyError('INVALID_ARGS', `Missing value for ${a}`);
            return argv[++i];
        };
        if (a === '--help' || a === '-h') out.help = true;
        else if (a === '--channel') out.channel = next();
        else if (a.startsWith('--channel=')) out.channel = a.slice('--channel='.length);
        else if (a === '--platform') out.platform = next();
        else if (a.startsWith('--platform=')) out.platform = a.slice('--platform='.length);
        else if (a === '--runtime' || a === '--runtime-version') out.runtimeVersion = next();
        else if (a.startsWith('--runtime=')) out.runtimeVersion = a.slice('--runtime='.length);
        else if (a.startsWith('--runtime-version=')) out.runtimeVersion = a.slice('--runtime-version='.length);
        else if (a === '--stamp') out.stamp = next();
        else if (a.startsWith('--stamp=')) out.stamp = a.slice('--stamp='.length);
        else if (a === '--pr') out.pr = next();
        else if (a.startsWith('--pr=')) out.pr = a.slice('--pr='.length);
        else if (a === '--commit') out.commit = next();
        else if (a.startsWith('--commit=')) out.commit = a.slice('--commit='.length);
        else if (a === '--expected-head-sha') out.expectedHeadSha = next();
        else if (a.startsWith('--expected-head-sha=')) out.expectedHeadSha = a.slice('--expected-head-sha='.length);
        else if (a === '--repo') out.repo = next();
        else if (a.startsWith('--repo=')) out.repo = a.slice('--repo='.length);
        else if (a === '--oss-base') out.ossBase = next().replace(/\/+$/, '');
        else if (a.startsWith('--oss-base=')) out.ossBase = a.slice('--oss-base='.length).replace(/\/+$/, '');
        else if (a === '--gh-bin') out.ghBin = next();
        else if (a.startsWith('--gh-bin=')) out.ghBin = a.slice('--gh-bin='.length);
        else if (a === '--latest') { out.latest = true; out.checkLatest = true; }
        else if (a === '--check-latest') out.checkLatest = true;
        else if (a === '--check-ci') out.checkCi = true;
        else if (a === '--no-check-ci') out.checkCi = false;
        else if (a === '--full-download') out.fullDownload = true;
        else if (a === '--json') out.json = true;
        else throw new OtaVerifyError('INVALID_ARGS', `Unknown option: ${a}`);
    }
    if (!out.channel) {
        out.channel = out.pr ? 'preview' : 'production';
    }
    if (process.env.OTA_VERIFY_SKIP_GH === '1') {
        out.checkCi = false;
    }
    return out;
}

function defaultRunGh(ghBin, args) {
    const raw = execFileSync(ghBin, args, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: REQUEST_TIMEOUT_MS,
    });
    return JSON.parse(raw);
}

async function fetchText(fetchImpl, url, label) {
    const res = await fetchImpl(url, {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (res.status === 404) return { ok: false, status: 404, text: null };
    if (!res.ok) {
        throw new OtaVerifyError('HTTP_ERROR', `${label} failed with HTTP ${res.status}: ${url}`, { status: res.status, url });
    }
    return { ok: true, status: res.status, text: await res.text() };
}

async function listRecentStamps(ossBase, prefix, fetchImpl) {
    const all = [];
    let token = null;
    for (let page = 0; page < 20; page += 1) {
        const params = new URLSearchParams({ 'list-type': '2', prefix, 'max-keys': '1000' });
        if (token) params.set('continuation-token', token);
        const res = await fetchText(fetchImpl, `${ossBase}/?${params.toString()}`, `ListObjects ${prefix}`);
        if (!res.ok) break;
        all.push(...extractStampsFromListingXml(res.text, prefix));
        const truncated = /<IsTruncated>\s*true\s*<\/IsTruncated>/i.test(res.text);
        const nextMatch = res.text.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/);
        if (!truncated || !nextMatch) break;
        token = nextMatch[1];
    }
    return [...new Set(all)].sort((a, b) => Number(b) - Number(a));
}

function matchesSha(meta, expectedSha) {
    const target = String(expectedSha || '').toLowerCase();
    if (!target) return false;
    const candidates = [meta?.git?.sourceHeadSha, meta?.git?.fullSha, meta?.git?.sha]
        .filter(Boolean)
        .map((value) => String(value).toLowerCase());
    return candidates.some((candidate) => (
        candidate === target
        || (target.length >= 7 && candidate.startsWith(target))
        || (candidate.length >= 7 && target.startsWith(candidate))
    ));
}

function matchesExactHead(meta, expectedHeadSha) {
    const target = String(expectedHeadSha || '').toLowerCase();
    const recordedFull = String(meta?.git?.sourceHeadSha || meta?.git?.fullSha || '').toLowerCase();
    if (recordedFull) return recordedFull === target;
    const recordedShort = String(meta?.git?.sha || '').toLowerCase();
    return Boolean(recordedShort && recordedShort.length >= 7 && target.startsWith(recordedShort));
}

export async function verifyOta(rawOptions, deps = {}) {
    const fetchImpl = deps.fetch || globalThis.fetch;
    const runGh = deps.runGh || ((args) => defaultRunGh(rawOptions.ghBin || 'gh', args));

    const channel = rawOptions.channel || (rawOptions.pr ? 'preview' : 'production');
    if (!['preview', 'production'].includes(channel)) {
        throw new OtaVerifyError('INVALID_ARGS', `Unsupported channel: ${channel}`);
    }
    const platform = rawOptions.platform || 'android';
    const runtimeVersion = String(rawOptions.runtimeVersion || defaultRuntimeVersion(channel, platform));
    const ossBase = (rawOptions.ossBase || DEFAULT_OSS_BASE).replace(/\/+$/, '');
    const repo = rawOptions.repo || DEFAULT_REPO;
    const checkCi = rawOptions.checkCi !== false;
    const fullDownload = Boolean(rawOptions.fullDownload);
    const checkLatest = Boolean(rawOptions.checkLatest || rawOptions.latest);

    const selectors = [rawOptions.stamp, rawOptions.pr, rawOptions.commit, rawOptions.latest].filter(Boolean);
    if (selectors.length === 0) {
        throw new OtaVerifyError('INVALID_ARGS', 'Specify one target: --pr <n>, --commit <sha>, --stamp <stamp>, or --latest');
    }

    const metaPrefix = `meta/${platform}/${runtimeVersion}/${channel}/`;
    const manifestPrefix = `manifests/${platform}/${runtimeVersion}/${channel}/`;

    let resolvedStamp = rawOptions.stamp ? String(rawOptions.stamp) : null;
    let expectedHeadSha = rawOptions.expectedHeadSha ? String(rawOptions.expectedHeadSha).toLowerCase() : null;
    let sourceContext = null;

    if (resolvedStamp && !/^\d{10,}$/.test(resolvedStamp)) {
        throw new OtaVerifyError('INVALID_ARGS', `Invalid stamp: ${resolvedStamp}`);
    }

    if (rawOptions.pr) {
        const prNumber = String(rawOptions.pr).replace(/^#/, '');
        if (!/^\d+$/.test(prNumber)) {
            throw new OtaVerifyError('INVALID_ARGS', `Invalid PR number: ${rawOptions.pr}`);
        }
        const pr = runGh(['pr', 'view', prNumber, '--repo', repo, '--json', 'number,state,headRefOid,url,title,comments']);
        if (!pr || !pr.headRefOid) {
            throw new OtaVerifyError('PR_LOOKUP_FAILED', `Could not resolve PR #${prNumber} from ${repo}`);
        }
        expectedHeadSha = String(pr.headRefOid).toLowerCase();
        sourceContext = { type: 'pull_request', number: pr.number, url: pr.url, title: pr.title, headSha: expectedHeadSha };

        let staleFallbackStamp = null;
        if (!resolvedStamp) {
            const comments = Array.isArray(pr.comments) ? pr.comments : [];
            const botComments = comments.filter((c) => c?.body && c.body.includes('<!-- ota-preview-bot -->'));
            const latestComment = botComments[botComments.length - 1];
            const commentMeta = latestComment ? parseEmbeddedCommentMeta(latestComment.body, 'preview') : null;
            if (commentMeta?.stamp && (!commentMeta.runtimeVersion || String(commentMeta.runtimeVersion) === runtimeVersion)) {
                if (commentMeta.sourceHeadSha && String(commentMeta.sourceHeadSha).toLowerCase() !== expectedHeadSha) {
                    staleFallbackStamp = String(commentMeta.stamp);
                } else {
                    resolvedStamp = String(commentMeta.stamp);
                }
            }
        }
        if (!resolvedStamp) {
            const stamps = (await listRecentStamps(ossBase, metaPrefix, fetchImpl)).slice(0, MAX_META_SCAN);
            for (const stamp of stamps) {
                const res = await fetchText(fetchImpl, `${ossBase}/${metaPrefix}${stamp}.json`, `meta ${stamp}`);
                if (!res.ok) continue;
                const candidate = JSON.parse(res.text);
                if (matchesExactHead(candidate, expectedHeadSha)) {
                    resolvedStamp = stamp;
                    break;
                }
                if (!staleFallbackStamp && String(candidate?.display?.source?.number || '') === prNumber) {
                    staleFallbackStamp = stamp;
                }
            }
            if (!resolvedStamp && staleFallbackStamp) {
                resolvedStamp = staleFallbackStamp;
            }
        }
        if (!resolvedStamp) {
            throw new OtaVerifyError('NOT_FOUND', `No preview OTA found for PR #${prNumber} (${expectedHeadSha.slice(0, 12)})`, {
                prNumber, headSha: expectedHeadSha, channel, platform, runtimeVersion,
            });
        }
    } else if (rawOptions.commit) {
        const commitSha = String(rawOptions.commit).trim().toLowerCase();
        if (!/^[a-f0-9]{7,40}$/.test(commitSha)) {
            throw new OtaVerifyError('INVALID_ARGS', `Invalid commit SHA: ${rawOptions.commit}`);
        }
        sourceContext = { type: 'commit', sha: commitSha };
        if (!resolvedStamp && checkCi && channel === 'production') {
            try {
                const comments = runGh(['api', `repos/${repo}/commits/${commitSha}/comments`]);
                if (Array.isArray(comments)) {
                    for (let i = comments.length - 1; i >= 0; i -= 1) {
                        const parsed = parseEmbeddedCommentMeta(comments[i]?.body, 'production');
                        if (parsed?.stamp && (!parsed.runtimeVersion || String(parsed.runtimeVersion) === runtimeVersion)) {
                            resolvedStamp = String(parsed.stamp);
                            break;
                        }
                    }
                }
            } catch {
                // Fall back to scanning OSS meta objects.
            }
        }
        if (!resolvedStamp) {
            const stamps = (await listRecentStamps(ossBase, metaPrefix, fetchImpl)).slice(0, MAX_META_SCAN);
            for (const stamp of stamps) {
                const res = await fetchText(fetchImpl, `${ossBase}/${metaPrefix}${stamp}.json`, `meta ${stamp}`);
                if (!res.ok) continue;
                const candidate = JSON.parse(res.text);
                if (matchesSha(candidate, commitSha)) {
                    resolvedStamp = stamp;
                    break;
                }
            }
        }
        if (!resolvedStamp) {
            throw new OtaVerifyError('NOT_FOUND', `No ${channel} OTA found for commit ${commitSha}`, {
                commitSha, channel, platform, runtimeVersion,
            });
        }
    }

    let meta = null;
    let manifestKey = `${manifestPrefix}latest.json`;
    if (resolvedStamp) {
        manifestKey = `${manifestPrefix}${resolvedStamp}.json`;
        const metaRes = await fetchText(fetchImpl, `${ossBase}/${metaPrefix}${resolvedStamp}.json`, `meta ${resolvedStamp}`);
        if (!metaRes.ok) {
            throw new OtaVerifyError('META_NOT_FOUND', `Meta not found: ${metaPrefix}${resolvedStamp}.json`);
        }
        meta = JSON.parse(metaRes.text);
        if (String(meta.stamp) !== resolvedStamp) {
            throw new OtaVerifyError('META_MISMATCH', `Meta stamp mismatch: expected ${resolvedStamp}, got ${meta.stamp}`);
        }
        if (meta.channel && meta.channel !== channel) {
            throw new OtaVerifyError('META_MISMATCH', `Meta channel mismatch: expected ${channel}, got ${meta.channel}`);
        }
        if (meta.platform && meta.platform !== platform) {
            throw new OtaVerifyError('META_MISMATCH', `Meta platform mismatch: expected ${platform}, got ${meta.platform}`);
        }
        if (meta.runtimeVersion && String(meta.runtimeVersion) !== runtimeVersion) {
            throw new OtaVerifyError('META_MISMATCH', `Meta runtime mismatch: expected ${runtimeVersion}, got ${meta.runtimeVersion}`);
        }
    }

    if (expectedHeadSha && meta && !matchesExactHead(meta, expectedHeadSha)) {
        throw new OtaVerifyError(
            'STALE_PREVIEW',
            `Preview stamp ${resolvedStamp} was built from ${meta.git?.sourceHeadSha || meta.git?.fullSha || meta.git?.sha || 'unknown'}, not current head ${expectedHeadSha}`,
            {
                stamp: resolvedStamp,
                expectedHeadSha,
                actualSourceHeadSha: meta.git?.sourceHeadSha || meta.git?.fullSha || meta.git?.sha || null,
            }
        );
    }

    // Fetch immutable manifest (or latest.json when --latest is the primary target)
    const manifestUrl = `${ossBase}/${manifestKey}`;
    const manifestRes = await fetchText(fetchImpl, manifestUrl, `manifest ${manifestKey}`);
    if (!manifestRes.ok) {
        throw new OtaVerifyError('MANIFEST_NOT_FOUND', `Manifest not found: ${manifestUrl}`);
    }
    const actualManifestSha256 = sha256Hex(manifestRes.text);
    const manifest = JSON.parse(manifestRes.text);

    if (String(manifest.runtimeVersion) !== runtimeVersion) {
        throw new OtaVerifyError('MANIFEST_MISMATCH', `Manifest runtime mismatch: expected ${runtimeVersion}, got ${manifest.runtimeVersion}`);
    }
    if (meta && manifest.id !== meta.id) {
        throw new OtaVerifyError('MANIFEST_MISMATCH', `Manifest id mismatch: expected ${meta.id}, got ${manifest.id}`);
    }
    if (meta?.artifact?.manifestSha256 && actualManifestSha256 !== meta.artifact.manifestSha256) {
        throw new OtaVerifyError('MANIFEST_HASH_MISMATCH', `Manifest SHA-256 mismatch: expected ${meta.artifact.manifestSha256}, got ${actualManifestSha256}`);
    }
    if (!manifest.launchAsset?.url || !manifest.launchAsset.url.startsWith(`${ossBase}/`)) {
        throw new OtaVerifyError('UNTRUSTED_BUNDLE_URL', `Bundle URL outside expected OSS base (${ossBase}): ${manifest.launchAsset?.url || '(missing)'}`);
    }
    if (meta?.artifact?.bundleSha256) {
        const expectedHash = sha256Base64URLFromHex(meta.artifact.bundleSha256);
        if (manifest.launchAsset.hash !== expectedHash) {
            throw new OtaVerifyError('BUNDLE_HASH_METADATA_MISMATCH', `Manifest launchAsset.hash does not match meta bundleSha256`);
        }
        if (meta.artifact.bundleKey && !manifest.launchAsset.url.endsWith(`/${meta.artifact.bundleKey}`)) {
            throw new OtaVerifyError('BUNDLE_URL_MISMATCH', `Manifest bundle URL does not match meta bundleKey ${meta.artifact.bundleKey}`);
        }
    }
    if (meta?.artifact?.bundleMd5 && manifest.launchAsset.key !== meta.artifact.bundleMd5) {
        throw new OtaVerifyError('BUNDLE_MD5_METADATA_MISMATCH', `Manifest launchAsset.key does not match meta bundleMd5`);
    }

    // Authoritative CI run check (prevents trusting an unsigned OSS JSON alone)
    let ciAuthority = { verified: false, reason: 'no-ci-run-id' };
    if (meta?.verification?.ciRunId) {
        if (!checkCi) {
            ciAuthority = { verified: false, reason: 'skipped-by-flag', runId: String(meta.verification.ciRunId) };
        } else {
            const runId = String(meta.verification.ciRunId);
            const run = runGh([
                'run', 'view', runId, '--repo', repo,
                '--json', 'databaseId,status,conclusion,workflowName,event,headSha,url',
            ]);
            if (!run || run.status !== 'completed' || run.conclusion !== 'success') {
                throw new OtaVerifyError('CI_RUN_NOT_SUCCESSFUL', `Authoritative CI run ${runId} is not successful (${run?.status}/${run?.conclusion})`, {
                    runId, status: run?.status, conclusion: run?.conclusion,
                });
            }
            const wfName = String(run.workflowName || '').toLowerCase();
            if (!wfName.includes(channel)) {
                throw new OtaVerifyError('CI_WORKFLOW_MISMATCH', `CI run ${runId} workflow "${run.workflowName}" does not match channel ${channel}`);
            }
            if ((run.event === 'push' || run.event === 'pull_request') && run.headSha) {
                const expectedRunSha = String(meta.git?.sourceHeadSha || meta.git?.fullSha || '').toLowerCase();
                if (expectedRunSha && String(run.headSha).toLowerCase() !== expectedRunSha) {
                    throw new OtaVerifyError('CI_SHA_MISMATCH', `CI run ${runId} headSha ${run.headSha} does not match meta source SHA ${expectedRunSha}`);
                }
            }
            ciAuthority = {
                verified: true,
                runId,
                url: run.url || meta.verification.ciRunUrl || null,
                workflowName: run.workflowName,
                event: run.event || null,
                headSha: run.headSha || null,
                conclusion: run.conclusion,
            };
        }
    }

    // Zero-body HEAD verification of public bundle URL
    const headResponse = await fetchImpl(manifest.launchAsset.url, {
        method: 'HEAD',
        // OSS may omit the stored length and ETag on gzip responses.
        headers: { 'Accept-Encoding': 'identity' },
        redirect: 'follow',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (headResponse.status !== 200) {
        throw new OtaVerifyError('BUNDLE_HEAD_FAILED', `Bundle public HEAD returned HTTP ${headResponse.status}: ${manifest.launchAsset.url}`, {
            status: headResponse.status, url: manifest.launchAsset.url,
        });
    }
    const contentLength = Number(headResponse.headers.get('content-length'));
    if (!Number.isFinite(contentLength) || contentLength <= 0) {
        throw new OtaVerifyError('BUNDLE_HEAD_INVALID_LENGTH', `Bundle HEAD missing valid Content-Length: ${headResponse.headers.get('content-length')}`);
    }
    const remoteEtag = normalizeEtag(headResponse.headers.get('etag'));
    if (!remoteEtag) {
        throw new OtaVerifyError('BUNDLE_HEAD_MISSING_ETAG', `Bundle HEAD missing ETag header`);
    }
    const remoteCrc64 = headResponse.headers.get('x-oss-hash-crc64ecma') || null;
    if (meta?.artifact?.bundleSize !== undefined && contentLength !== Number(meta.artifact.bundleSize)) {
        throw new OtaVerifyError('BUNDLE_SIZE_MISMATCH', `Bundle Content-Length mismatch: expected ${meta.artifact.bundleSize}, got ${contentLength}`);
    }
    if (meta?.artifact?.bundleEtag && remoteEtag !== normalizeEtag(meta.artifact.bundleEtag)) {
        throw new OtaVerifyError('BUNDLE_ETAG_MISMATCH', `Bundle ETag mismatch: expected ${normalizeEtag(meta.artifact.bundleEtag)}, got ${remoteEtag}`);
    }
    if (meta?.artifact?.bundleCrc64 && remoteCrc64 !== meta.artifact.bundleCrc64) {
        throw new OtaVerifyError('BUNDLE_CRC64_MISMATCH', `Bundle CRC64 mismatch: expected ${meta.artifact.bundleCrc64}, got ${remoteCrc64 || '(missing)'}`);
    }

    let fullDownloadResult = null;
    if (fullDownload) {
        const getRes = await fetchImpl(manifest.launchAsset.url, {
            method: 'GET',
            redirect: 'follow',
            signal: AbortSignal.timeout(60000),
        });
        if (!getRes.ok) {
            throw new OtaVerifyError('BUNDLE_GET_FAILED', `Full bundle GET failed with HTTP ${getRes.status}`);
        }
        const bytes = Buffer.from(await getRes.arrayBuffer());
        const actualSha256 = sha256Hex(bytes);
        const actualHash = sha256Base64URLFromHex(actualSha256);
        const actualMd5 = createHash('md5').update(bytes).digest('hex');
        if (actualHash !== manifest.launchAsset.hash) {
            throw new OtaVerifyError('BUNDLE_SHA256_MISMATCH', `Full download SHA-256 mismatch with manifest.launchAsset.hash`);
        }
        if (actualMd5 !== manifest.launchAsset.key) {
            throw new OtaVerifyError('BUNDLE_MD5_MISMATCH', `Full download MD5 mismatch with manifest.launchAsset.key`);
        }
        if (meta?.artifact?.bundleSha256 && actualSha256 !== meta.artifact.bundleSha256) {
            throw new OtaVerifyError('BUNDLE_SHA256_MISMATCH', `Full download SHA-256 mismatch with meta.artifact.bundleSha256`);
        }
        fullDownloadResult = { downloadedBytes: bytes.length, sha256: actualSha256, md5: actualMd5 };
    }

    let latestStatus = null;
    if (checkLatest) {
        if (!resolvedStamp) {
            latestStatus = { status: 'matches', id: manifest.id, note: 'Verified latest.json directly' };
        } else {
            const latestRes = await fetchText(fetchImpl, `${ossBase}/${manifestPrefix}latest.json`, `latest ${manifestPrefix}latest.json`);
            if (!latestRes.ok) {
                latestStatus = { status: 'absent' };
            } else {
                const latestManifest = JSON.parse(latestRes.text);
                const latestSha256 = sha256Hex(latestRes.text);
                if (latestManifest.id === manifest.id && latestSha256 === actualManifestSha256) {
                    latestStatus = { status: 'matches', id: latestManifest.id };
                } else {
                    latestStatus = {
                        status: 'advanced',
                        id: latestManifest.id,
                        createdAt: latestManifest.createdAt || null,
                        gitSha: latestManifest.extra?.git?.sha || null,
                    };
                }
            }
        }
    }

    const title = meta?.display?.title || manifest.extra?.display?.title || sourceContext?.title || `OTA ${channel} ${resolvedStamp || manifest.id.slice(0, 8)}`;
    const sourceUrl = meta?.display?.source?.url || sourceContext?.url || ciAuthority.url || null;

    return {
        ok: true,
        verifiedScope: fullDownload ? 'publish-artifact-head-and-full-download' : 'publish-and-artifact-head',
        unverifiedScope: 'device-download-reload-and-native-ui',
        channel,
        platform,
        runtimeVersion,
        stamp: resolvedStamp,
        updateId: manifest.id,
        createdAt: manifest.createdAt,
        manifestUrl,
        manifestSha256: actualManifestSha256,
        deepLink: resolvedStamp ? `paws://ota-switch?channel=${channel}&stamp=${resolvedStamp}` : null,
        git: meta?.git || manifest.extra?.git || {},
        bundle: {
            url: manifest.launchAsset.url,
            size: contentLength,
            etag: remoteEtag,
            crc64: remoteCrc64,
            sha256: meta?.artifact?.bundleSha256 || null,
            headStatus: headResponse.status,
            fullDownload: fullDownloadResult,
        },
        ciAuthority,
        latestStatus,
        card: {
            title,
            channel,
            platform,
            runtimeVersion,
            updateId: manifest.id,
            ...(resolvedStamp ? { stamp: resolvedStamp } : {}),
            manifestUrl,
            ...(sourceUrl ? { sourceUrl } : {}),
        },
    };
}

function formatHumanReport(result) {
    const lines = [
        `✅ OTA 制品核验通过（${result.verifiedScope}）`,
        `频道: ${result.channel} · 平台: ${result.platform} · runtimeVersion: ${result.runtimeVersion}`,
        `Update ID: ${result.updateId}`,
        ...(result.stamp ? [`Stamp: ${result.stamp}`] : []),
        `Manifest: ${result.manifestUrl}`,
        `主包 HEAD: HTTP ${result.bundle.headStatus} · ${result.bundle.size} B · ETag ${result.bundle.etag}${result.bundle.crc64 ? ` · CRC64 ${result.bundle.crc64}` : ''}${result.bundle.fullDownload ? ' · full-download verified' : ' · 未下载整包正文'}`,
        `权威来源: ${result.ciAuthority.verified ? `GitHub Actions run ${result.ciAuthority.runId} (${result.ciAuthority.conclusion})` : result.ciAuthority.reason}`,
    ];
    if (result.latestStatus) {
        lines.push(`latest.json: ${result.latestStatus.status}${result.latestStatus.status === 'advanced' ? ` (current latest=${result.latestStatus.id})` : ''}`);
    }
    lines.push(`未核验边界: ${result.unverifiedScope}（不代表手机已实际下载/重载或功能正常）`);
    return lines.join('\n');
}

function usage() {
    return [
        'Usage: node scripts/verify-ota.mjs [target] [options]',
        '',
        'Targets (choose one):',
        '  --pr <number>           Verify preview OTA for PR current head SHA (fails on stale preview)',
        '  --commit <sha>          Verify OTA published for commit SHA',
        '  --stamp <timestamp>     Verify a specific immutable OTA stamp',
        '  --latest                Verify channel latest.json directly',
        '',
        'Options:',
        '  --channel <preview|production>   Default: preview with --pr, else production',
        '  --platform <android|ios>         Default: android',
        '  --runtime <version>              Override runtimeVersion from ota-runtime-config.js',
        '  --expected-head-sha <40-hex>     Assert meta sourceHeadSha equals exact commit SHA',
        '  --check-latest                   Also compare channel latest.json against fixed target',
        '  --no-check-ci                    Skip GitHub Actions run status check',
        '  --full-download                  Troubleshooting only: download full bundle & re-hash',
        '  --json                           Output machine-readable JSON',
    ].join('\n');
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
        console.log(usage());
        return;
    }
    const result = await verifyOta(args);
    if (args.json) {
        console.log(JSON.stringify(result, null, 2));
    } else {
        console.log(formatHumanReport(result));
    }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    main().catch((error) => {
        const code = error instanceof OtaVerifyError ? error.code : 'VERIFY_FAILED';
        if (process.argv.includes('--json')) {
            console.error(JSON.stringify({ ok: false, code, message: error.message, details: error.details || {} }, null, 2));
        } else {
            console.error(`❌ OTA 验收失败 [${code}]: ${error.message}`);
        }
        process.exit(1);
    });
}
