const { getDefaultConfig } = require("expo/metro-config");
const fs = require("fs");
const path = require("path");
const { wrapSerializerWithWebChunkPolicy } = require("./metroChunkPolicy.cjs");
const {
  computeWebRouteKeysHash,
  scanWebDeferredRouteKeys,
} = require("./metroWebRoutes.cjs");

const config = getDefaultConfig(__dirname, {
  // Enable CSS support for web
  isCSSEnabled: true,
});

const webDeferredRouteKeys = scanWebDeferredRouteKeys(
  path.resolve(__dirname, "sources/app")
);
const webDeferredRouteKeysHash = computeWebRouteKeysHash(webDeferredRouteKeys);
process.env.EXPO_PUBLIC_PAWS_WEB_DEFERRED_ROUTE_KEYS = JSON.stringify(
  webDeferredRouteKeys
);

// 隔离兄弟 worktree 的 Metro 转换缓存，避免复用其他检出的路由上下文。
config.cacheVersion = `happy-app:${__dirname}:web-routes:${webDeferredRouteKeysHash}`;

// 兄弟 worktree 通过符号链接复用主检出的 node_modules。
// Metro 的层级查找不会稳定跟随该链接，因此显式加入真实依赖目录。
const workspaceNodeModules = path.resolve(__dirname, "../../node_modules");
const monorepoRoot = path.resolve(__dirname, "../..");
const resolvedWorkspaceNodeModules = fs.realpathSync(workspaceNodeModules);
const sharedAppNodeModules = path.join(
  path.dirname(resolvedWorkspaceNodeModules),
  "packages/happy-app/node_modules"
);
config.resolver.nodeModulesPaths = [
  path.resolve(__dirname, "node_modules"),
  sharedAppNodeModules,
  resolvedWorkspaceNodeModules,
];
config.watchFolders = Array.from(new Set([
  ...(config.watchFolders || []),
  monorepoRoot,
]));
config.resolver.extraNodeModules = {
  ...(config.resolver.extraNodeModules || {}),
  "@slopus/happy-wire": path.join(monorepoRoot, "packages/happy-wire"),
};

// 持久化浏览器回归不能依赖全局 Watchman 守护进程处于健康状态。
// 如果 `watchman list-capabilities` 卡住，HTML 虽然可访问，
// 但 JavaScript bundle 会一直无法完成。
if (process.env.HAPPY_E2E_DISABLE_WATCHMAN === '1') {
  config.resolver.useWatchman = false;
}

// Add binary assets that Expo does not register by default.
// - wasm: required by Skia on every platform
// - woff2: web-only Maple Mono delivery; native resolves the TTF module
// Source: https://shopify.github.io/react-native-skia/docs/getting-started/installation/
config.resolver.assetExts.push('wasm');
config.resolver.assetExts.push('woff2');

// Exclude Tauri Rust build artifacts from Metro's file watcher.
// Cargo writes/deletes transient files in src-tauri/target/debug/deps during
// `tauri dev`, which crashes Metro's fallback watcher on Windows with ENOENT.
//
// Also exclude any stray `node_modules/electron` install. It's not a real
// dependency of this app, but a transitive/optional install can drop it into
// the root node_modules. Metro's TreeFS then crawls electron's
// `Electron Framework.framework/Libraries` symlink and crashes with
// "already exists in the file map as a file", aborting `expo export` / OTA.
config.resolver.blockList = [
  /[/\\]src-tauri[/\\]target[/\\].*/,
  /[/\\]node_modules[/\\]electron[/\\].*/,
  // Tests colocated with Expo Router screens are not application routes.
  /[/\\][^/\\]+\.test\.[cm]?[jt]sx?$/,
];

// Force every preact / preact/hooks import (ESM or CJS, from any package) to
// resolve to a SINGLE file. preact's package.json exports field maps "import"
// to preact.mjs and "require" to preact.js, which makes Metro register two
// separate module instances depending on the importer's module type. Two
// instances mean two `options` objects — preact/hooks patches one,
// @pierre/trees renders against the other, currentComponent stays undefined,
// `r.__H` crashes. Pin to the CJS bundles so everyone shares state.
//
// Apply the same single-instance CJS pinning to @slopus/happy-wire and root
// zod@4 so ESM route chunks do not bundle a duplicate ESM copy of happy-wire +
// zod alongside the CJS copy in index, and prune Zod v4's 60+ static locale
// files down to English and Simplified Chinese.
const preactCjsPath = require.resolve('preact');
const preactHooksCjsPath = require.resolve('preact/hooks');
const happyWireCjsPath = path.join(monorepoRoot, 'packages/happy-wire/dist/index.cjs');
const happyWireAiServicesCjsPath = path.join(monorepoRoot, 'packages/happy-wire/dist/aiServices.cjs');
const zodCjsPath = fs.realpathSync(require.resolve('zod'));
const zodDir = path.dirname(zodCjsPath);
const zodLocalesShimPath = path.resolve(__dirname, 'sources/utils/zodLocalesShim.cjs');
const shikiWebShimPath = path.resolve(__dirname, 'sources/utils/shikiWebShim.web.ts');
const shikiWasmStubPath = path.resolve(__dirname, 'sources/utils/shikiWasmStub.web.ts');
const vectorIconsBarrelPath = path.resolve(__dirname, 'sources/utils/vectorIconsBarrel.ts');
const webRouterCtxPath = path.resolve(__dirname, 'sources/utils/webRouterCtx.web.ts');
const zodCanonicalFileMap = new Map();
for (const rel of [
  'index.js',
  'v4/index.js',
  'v4/core/index.js',
  'v4/mini/index.js',
  'v4-mini/index.js',
  'mini/index.js',
  'v3/index.js',
]) {
  const esmPath = path.join(zodDir, rel);
  const cjsPath = esmPath.replace(/\.js$/, '.cjs');
  if (fs.existsSync(cjsPath)) {
    zodCanonicalFileMap.set(esmPath, cjsPath);
  }
}
for (const rel of [
  'locales/index.cjs',
  'locales/index.js',
  'v4/locales/index.cjs',
  'v4/locales/index.js',
]) {
  zodCanonicalFileMap.set(path.join(zodDir, rel), zodLocalesShimPath);
}

const baseResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === 'preact') {
    return { filePath: preactCjsPath, type: 'sourceFile' };
  }
  if (moduleName === 'preact/hooks') {
    return { filePath: preactHooksCjsPath, type: 'sourceFile' };
  }
  if (moduleName === '@slopus/happy-wire') {
    return { filePath: happyWireCjsPath, type: 'sourceFile' };
  }
  if (moduleName === '@slopus/happy-wire/ai-services') {
    return { filePath: happyWireAiServicesCjsPath, type: 'sourceFile' };
  }
  if (moduleName === '@expo/vector-icons') {
    return { filePath: vectorIconsBarrelPath, type: 'sourceFile' };
  }
  if (platform === 'web' && moduleName === 'shiki') {
    return { filePath: shikiWebShimPath, type: 'sourceFile' };
  }
  if (platform === 'web' && moduleName === 'shiki/wasm') {
    return { filePath: shikiWasmStubPath, type: 'sourceFile' };
  }
  if (platform === 'web' && moduleName === 'expo-router/_ctx') {
    return { filePath: webRouterCtxPath, type: 'sourceFile' };
  }
  const resolution = baseResolveRequest
    ? baseResolveRequest(context, moduleName, platform)
    : context.resolveRequest(context, moduleName, platform);
  if (
    resolution &&
    resolution.type === 'sourceFile' &&
    resolution.filePath &&
    /[/\\]zod[/\\]/.test(resolution.filePath)
  ) {
    let mapped = zodCanonicalFileMap.get(resolution.filePath);
    if (!mapped) {
      try {
        mapped = zodCanonicalFileMap.get(fs.realpathSync(resolution.filePath));
      } catch {
        // Ignore transient or virtual paths
      }
    }
    if (mapped) {
      return { filePath: mapped, type: 'sourceFile' };
    }
  }
  return resolution;
};

// Enable inlineRequires for proper Skia and Reanimated loading
// Source: https://shopify.github.io/react-native-skia/docs/getting-started/web/
// Without this, Skia throws "react-native-reanimated is not installed" error
// This is cross-platform compatible (iOS, Android, web)
config.transformer.getTransformOptions = async () => ({
  transform: {
    experimentalImportSupport: false,
    inlineRequires: true, // Critical for @shopify/react-native-skia
  },
});

if (config.serializer?.customSerializer) {
  config.serializer.customSerializer = wrapSerializerWithWebChunkPolicy(
    config.serializer.customSerializer
  );
}

module.exports = config;
