// Local-only component regression. All records are synthetic; no account or RPC boundary is loaded.
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const app = resolve(here, '../../..');
const require = createRequire(import.meta.url);
const boundaries = join(app, 'sources/trash/ego-browser-progress/boundaries.tsx');
const isolatedBoundaries = new Set([
    'react-native-unistyles', '@/text', '@/hooks/useAttachmentImage',
    '@/sync/openSessionImageViewer', 'react-native-gesture-handler',
    'react-native-safe-area-context', '../SessionImageViewer',
]);
const ioniconsGlyphs = require.resolve('@expo/vector-icons/build/vendor/react-native-vector-icons/glyphmaps/Ionicons.json');
const ioniconsFont = require.resolve('@expo/vector-icons/build/vendor/react-native-vector-icons/Fonts/Ionicons.ttf');
const iconAdapter = `
    import React from 'react';
    import { Text } from 'react-native';
    import glyphs from ${JSON.stringify(ioniconsGlyphs)};
    export const Ionicons = ({ name, size = 16, color, style, ...rest }) =>
        <Text {...rest} aria-hidden style={[{ fontFamily: 'FixtureIonicons', fontSize: size, color, lineHeight: size }, style]}>
            {String.fromCodePoint(glyphs[name] ?? glyphs['help-circle-outline'])}
        </Text>;
`;
const output = await build({
    absWorkingDir: app,
    entryPoints: [join(here, 'main.tsx')],
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    resolveExtensions: ['.web.tsx', '.web.ts', '.web.js', '.tsx', '.ts', '.js', '.json'],
    loader: { '.png': 'dataurl', '.jpg': 'dataurl', '.svg': 'dataurl', '.js': 'jsx' },
    define: { __DEV__: 'false', 'process.env.NODE_ENV': '"production"', global: 'globalThis' },
    alias: { 'react-native': 'react-native-web', '@': join(app, 'sources') },
    plugins: [{
        name: 'synthetic-activity-boundaries',
        setup(b) {
            b.onResolve({ filter: /.*/ }, args => {
                if (args.path === '@expo/vector-icons') return { path: args.path, namespace: 'fixture-icons' };
                if (isolatedBoundaries.has(args.path)) return { path: boundaries };
                return undefined;
            });
            b.onLoad({ filter: /.*/, namespace: 'fixture-icons' }, () => ({
                contents: iconAdapter, loader: 'tsx', resolveDir: app,
            }));
        },
    }],
});
const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Skills 与子代理 · 自然流回归夹具</title>
<style>
@font-face{font-family:FixtureIonicons;src:url('/ionicons.ttf') format('truetype');font-display:block}
@font-face{font-family:MapleMonoNL-Regular;src:url('/maple-mono.woff2') format('woff2');font-display:swap}
*{box-sizing:border-box}html,body,#root{margin:0;width:100%;height:100%;overflow:hidden}
body{font-family:system-ui,-apple-system,"PingFang SC",sans-serif}
button{font:inherit;cursor:pointer}button:disabled{cursor:default;opacity:.55}
</style></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>`;
const assets = new Map([
    ['/ionicons.ttf', { file: ioniconsFont, type: 'font/ttf' }],
    ['/maple-mono.woff2', { file: join(app, 'sources/assets/fonts/MapleMonoNL-Regular.woff2'), type: 'font/woff2' }],
]);
const server = createServer(async (req, res) => {
    const route = new URL(req.url ?? '/', 'http://127.0.0.1:49837').pathname;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Rendering may load these local assets and data images, but never a backend or user account.
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; frame-src 'none'; object-src 'none'");
    if (route === '/bundle.js') {
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        res.end(output.outputFiles[0].contents);
    } else if (assets.has(route)) {
        const asset = assets.get(route);
        try {
            res.setHeader('Content-Type', asset.type);
            res.end(await readFile(asset.file));
        } catch {
            res.writeHead(500).end('Fixture font unavailable');
        }
    } else if (route === '/') {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(html);
    } else {
        res.writeHead(404).end('Not found');
    }
});
server.on('error', error => { console.error(error.message); process.exitCode = 1; });
server.listen(49837, '127.0.0.1', () => console.log(`Activity natural-flow fixture ready: http://127.0.0.1:49837/ (${output.outputFiles[0].contents.length} bundle bytes)`));
