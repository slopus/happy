// Fail-closed Web production release impact classifier.
// Compares the currently live OSS Web release revision against HEAD_SHA so that
// superseded Web commits cannot be dropped when a later non-Web commit lands on
// main. Any unknown path, missing/invalid live marker, non-ancestor history, or
// manual workflow_dispatch conservatively triggers a full production deployment.
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');

const DEFAULT_OSS_ORIGIN = 'https://happy-app-ota-jacky.oss-cn-hangzhou.aliyuncs.com';
const DEFAULT_MARKER_TIMEOUT_MS = 10000;
const SHA40_RE = /^[0-9a-f]{40}$/;

// Monorepo packages verified to have zero runtime/build imports from Paws Web,
// Project Canvas (@paws/dsh-canvas), embedded Bots Web (@rakazo/web), or happy-wire.
const NON_WEB_PACKAGE_PREFIXES = [
  'packages/happy-cli/',
  'packages/happy-server/',
  'packages/happy-app-logs/',
  'packages/paws-agent/',
  'packages/paws-agent-chrome/',
  'packages/paws-connect-ui/',
  'packages/paws-share/',
  'packages/codium/',
  'packages/image-gateway/',
];

// Exact files proven unused by Web build, upload, ingress, or verification.
// Note: packages/happy-app/scripts/ota-runtime-config.js, ota-runtime-versions.json,
// and expo-project.json are loaded by app.config.js during `expo export --platform web`
// and MUST remain Web-impacting.
const NON_WEB_EXACT_FILES = new Set([
  'packages/happy-app/eas.json',
  'packages/happy-app/scripts/publish-ota.js',
  'packages/happy-app/scripts/verify-ota.mjs',
  'packages/happy-app/scripts/rollback-ota.js',
  'packages/happy-app/scripts/check-android-media-permissions.js',
  'packages/happy-app/scripts/measure-android-drawer.py',
  'scripts/classify-ota-impact.cjs',
  '.github/CODEOWNERS',
]);

const descriptions = {
  manual: '手动触发 Web 生产部署（workflow_dispatch），执行完整发布。',
  'web-impact': '自线上当前 Web 版本以来存在影响 Web 产物或部署入口的变更，执行完整发布。',
  'no-web-impact': '自线上当前 Web 版本以来仅包含非 Web 变更，跳过构建与生产切换。',
  'live-marker-unavailable': '无法读取线上 OSS 当前发布标记，按 fail-closed 原则执行完整发布。',
  'live-marker-invalid': '线上 OSS 当前发布标记格式无效，按 fail-closed 原则执行完整发布。',
  'live-revision-not-ancestor': '线上当前发布版本不是本次提交的祖先提交，按 fail-closed 原则执行完整发布。',
  'same-revision-rerun': '线上当前版本已等于本次提交（疑似重跑任务），按 fail-closed 原则执行完整发布。',
  'git-diff-failed': '无法计算与线上当前版本的 Git diff，按 fail-closed 原则执行完整发布。',
};

function isNonWebPath(file) {
  if (!file || typeof file !== 'string') return false;
  if (NON_WEB_EXACT_FILES.has(file)) return true;
  if (NON_WEB_PACKAGE_PREFIXES.some(prefix => file.startsWith(prefix))) return true;
  if (
    file.startsWith('docs/')
    || file.startsWith('.agents/')
    || file.startsWith('.claude/')
    || file.startsWith('.codex/')
    || file.startsWith('.github/ISSUE_TEMPLATE/')
  ) {
    return true;
  }
  if (/\.md$/i.test(file)) return true;
  if (file.startsWith('.github/workflows/') && file !== '.github/workflows/web-production-deploy.yml') {
    return true;
  }
  if (/^packages\/happy-app\/(?:android|ios|src-tauri|e2e)\//.test(file)) return true;
  if (/^packages\/happy-app\/sources\/(?:test|trash)\//.test(file)) return true;
  if (
    file.startsWith('packages/paws-bots/apps/web/e2e/')
    || file.startsWith('packages/paws-bots/packages/testkit/')
  ) {
    return true;
  }
  if (file.startsWith('scripts/test-helpers/')) return true;
  if (
    /\.(?:test|spec)\.[^/]+$/.test(file)
    || /(?:^|\/)(?:__tests__|__mocks__|__testdata__|__fixtures__)\//.test(file)
  ) {
    return true;
  }
  return false;
}

function classifyWebImpact(paths, eventName) {
  if (eventName === 'workflow_dispatch') {
    return { shouldDeploy: true, reason: 'manual', webImpactFiles: [], ignoredFiles: [] };
  }
  const webImpactFiles = [];
  const ignoredFiles = [];
  for (const file of new Set(paths)) {
    if (isNonWebPath(file)) {
      ignoredFiles.push(file);
    } else {
      webImpactFiles.push(file);
    }
  }
  const shouldDeploy = webImpactFiles.length > 0;
  return {
    shouldDeploy,
    reason: shouldDeploy ? 'web-impact' : 'no-web-impact',
    webImpactFiles,
    ignoredFiles,
  };
}

function isValidSha40(value) {
  return typeof value === 'string' && SHA40_RE.test(value) && !/^0+$/.test(value);
}

async function fetchLiveRevision(markerUrl, options = {}) {
  const timeoutMs = Number(options.timeoutMs ?? DEFAULT_MARKER_TIMEOUT_MS);
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(markerUrl, {
      method: 'GET',
      headers: { 'cache-control': 'no-cache' },
      signal: AbortSignal.timeout(Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_MARKER_TIMEOUT_MS),
    });
    if (!response.ok) {
      return { ok: false, reason: 'live-marker-unavailable', detail: `HTTP ${response.status} from ${markerUrl}` };
    }
    const text = (await response.text()).trim();
    if (!isValidSha40(text)) {
      return { ok: false, reason: 'live-marker-invalid', detail: `Unexpected marker body (${text.length} chars)` };
    }
    return { ok: true, revision: text };
  } catch (error) {
    return {
      ok: false,
      reason: 'live-marker-unavailable',
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}

async function evaluateWebReleaseImpact(options = {}) {
  const eventName = options.eventName ?? '';
  const headRevision = (options.headRevision ?? '').trim().toLowerCase();
  if (eventName === 'workflow_dispatch') {
    return {
      shouldDeploy: true,
      reason: 'manual',
      liveRevision: '',
      headRevision,
      webImpactFiles: [],
      ignoredFiles: [],
    };
  }
  if (!isValidSha40(headRevision)) {
    throw new Error('A valid 40-character HEAD_SHA is required for Web release impact classification.');
  }

  let liveRevision;
  if (options.liveRevision !== undefined && options.liveRevision !== '') {
    const candidate = String(options.liveRevision).trim();
    if (!isValidSha40(candidate)) {
      return {
        shouldDeploy: true,
        reason: 'live-marker-invalid',
        liveRevision: '',
        headRevision,
        webImpactFiles: [],
        ignoredFiles: [],
        detail: `Invalid LIVE_REVISION override (${candidate.length} chars)`,
      };
    }
    liveRevision = candidate;
  } else {
    const ossOrigin = (options.ossOrigin || DEFAULT_OSS_ORIGIN).replace(/\/+$/, '');
    const markerUrl = options.markerUrl || `${ossOrigin}/web/current/.paws-release-revision`;
    const fetched = await fetchLiveRevision(markerUrl, {
      timeoutMs: options.timeoutMs,
      fetchImpl: options.fetchImpl,
    });
    if (!fetched.ok) {
      return {
        shouldDeploy: true,
        reason: fetched.reason,
        liveRevision: '',
        headRevision,
        webImpactFiles: [],
        ignoredFiles: [],
        detail: fetched.detail,
      };
    }
    liveRevision = fetched.revision;
  }

  // On a push event, live === head only happens during an explicit workflow re-run
  // (e.g., retrying after a post-switch or secondary canvas failure). Never skip it.
  if (liveRevision === headRevision) {
    return {
      shouldDeploy: true,
      reason: 'same-revision-rerun',
      liveRevision,
      headRevision,
      webImpactFiles: [],
      ignoredFiles: [],
    };
  }

  const cwd = options.cwd || process.cwd();
  const ancestry = spawnSync('git', ['merge-base', '--is-ancestor', liveRevision, headRevision], {
    cwd,
    encoding: 'utf8',
  });
  if (ancestry.error || ancestry.status !== 0) {
    return {
      shouldDeploy: true,
      reason: 'live-revision-not-ancestor',
      liveRevision,
      headRevision,
      webImpactFiles: [],
      ignoredFiles: [],
      detail: (ancestry.stderr || ancestry.error?.message || `exit ${ancestry.status}`).trim(),
    };
  }

  // Use --no-renames so deleting or moving a Web file into a non-Web directory
  // still reports the original Web path and triggers a release.
  const diff = spawnSync('git', ['diff', '--name-only', '--no-renames', '-z', liveRevision, headRevision], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  if (diff.error || diff.status !== 0) {
    return {
      shouldDeploy: true,
      reason: 'git-diff-failed',
      liveRevision,
      headRevision,
      webImpactFiles: [],
      ignoredFiles: [],
      detail: (diff.stderr || diff.error?.message || `exit ${diff.status}`).trim(),
    };
  }

  const paths = diff.stdout.split('\0').filter(Boolean);
  const classified = classifyWebImpact(paths, eventName);
  return {
    ...classified,
    liveRevision,
    headRevision,
  };
}

async function main() {
  const result = await evaluateWebReleaseImpact({
    eventName: process.env.GITHUB_EVENT_NAME || '',
    headRevision: process.env.HEAD_SHA || process.env.GITHUB_SHA || '',
    liveRevision: process.env.LIVE_REVISION,
    markerUrl: process.env.PAWS_WEB_LIVE_MARKER_URL,
    ossOrigin: process.env.PAWS_WEB_OSS_ORIGIN,
    timeoutMs: process.env.PAWS_WEB_LIVE_MARKER_TIMEOUT_MS,
    cwd: process.cwd(),
  });

  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(
      process.env.GITHUB_OUTPUT,
      [
        `should_deploy=${result.shouldDeploy}`,
        `impact_reason=${result.reason}`,
        `live_revision=${result.liveRevision}`,
        `web_impact_count=${result.webImpactFiles.length}`,
        `ignored_count=${result.ignoredFiles.length}`,
      ].join('\n') + '\n',
    );
  }

  if (result.detail && result.shouldDeploy) {
    console.log(`::warning::Web impact classifier fell back to full deploy (${result.reason}): ${result.detail}`);
  }

  console.log(JSON.stringify({
    ...result,
    description: descriptions[result.reason] || result.reason,
  }, null, 2));
}

if (require.main === module) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

module.exports = {
  DEFAULT_OSS_ORIGIN,
  NON_WEB_EXACT_FILES,
  NON_WEB_PACKAGE_PREFIXES,
  classifyWebImpact,
  evaluateWebReleaseImpact,
  fetchLiveRevision,
  isNonWebPath,
  isValidSha40,
};
