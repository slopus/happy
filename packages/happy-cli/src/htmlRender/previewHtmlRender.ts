import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import {
  clampHtmlRenderHeight,
  DEFAULT_DARK_HTML_RENDER_THEME,
  DEFAULT_LIGHT_HTML_RENDER_THEME,
  HTML_RENDER_COLUMN_WIDTH,
  HTML_RENDER_MAX_HEIGHT,
  HTML_RENDER_MEASURE_WIDTHS,
} from '@slopus/happy-wire';
import { prepareHtmlRender } from './prepareHtmlRender';

export type HtmlPreviewConsoleMessage = {
  level: 'log' | 'info' | 'warning' | 'error';
  text: string;
};

export type HtmlPreviewResult =
  | {
      available: true;
      width: number;
      contentHeight: number;
      capturedHeight: number;
      heights: Array<[number, number]>;
      consoleMessages: HtmlPreviewConsoleMessage[];
      missingImages: string[];
      screenshotBase64: string;
      screenshotMimeType: 'image/png';
    }
  | {
      available: false;
      reason: string;
      missingImages: string[];
    };

function findPlaywrightChromium(): string | null {
  const roots = [
    join(homedir(), 'Library', 'Caches', 'ms-playwright'),
    join(homedir(), '.cache', 'ms-playwright'),
  ];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    try {
      const dirs = readdirSync(root)
        .filter((name) => name.startsWith('chromium'))
        .sort()
        .reverse();
      for (const dir of dirs) {
        const candidates = [
          join(root, dir, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
          join(root, dir, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
          join(root, dir, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell'),
          join(root, dir, 'chrome-linux', 'chrome'),
        ];
        for (const candidate of candidates) {
          if (existsSync(candidate)) return candidate;
        }
      }
    } catch {
      // ignore unreadable cache dir
    }
  }
  return null;
}

export function findLocalChromeExecutable(): string | null {
  const envOverride = process.env.PAWS_HTML_PREVIEW_CHROME || process.env.CHROME_PATH;
  if (envOverride && existsSync(envOverride)) return envOverride;

  const candidates =
    process.platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Chromium.app/Contents/MacOS/Chromium',
          '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
          '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
        ]
      : process.platform === 'win32'
        ? [
            'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
            'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
            'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
          ]
        : [
            '/usr/bin/google-chrome',
            '/usr/bin/google-chrome-stable',
            '/usr/bin/chromium',
            '/usr/bin/chromium-browser',
          ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return findPlaywrightChromium();
}

type CdpClient = {
  send: (method: string, params?: Record<string, unknown>) => Promise<any>;
  onEvent: (handler: (method: string, params: any) => void) => void;
  close: () => void;
};

async function connectCdp(wsUrl: string, timeoutMs: number): Promise<CdpClient> {
  return await new Promise<CdpClient>((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map<number, { resolve: (val: any) => void; reject: (err: Error) => void }>();
    const listeners: Array<(method: string, params: any) => void> = [];
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error('Timed out connecting to headless Chrome CDP.'));
    }, timeoutMs);

    ws.on('open', () => {
      clearTimeout(timer);
      resolve({
        send: (method, params) =>
          new Promise((res, rej) => {
            const id = nextId++;
            const callTimer = setTimeout(() => {
              pending.delete(id);
              rej(new Error(`CDP call timed out: ${method}`));
            }, timeoutMs);
            pending.set(id, {
              resolve: (val) => {
                clearTimeout(callTimer);
                res(val);
              },
              reject: (err) => {
                clearTimeout(callTimer);
                rej(err);
              },
            });
            ws.send(JSON.stringify({ id, method, params: params ?? {} }));
          }),
        onEvent: (handler) => listeners.push(handler),
        close: () => {
          try {
            ws.close();
          } catch {
            // ignore
          }
        },
      });
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw));
        if (typeof msg.id === 'number') {
          const entry = pending.get(msg.id);
          if (!entry) return;
          pending.delete(msg.id);
          if (msg.error) {
            entry.reject(new Error(msg.error.message || 'CDP error'));
          } else {
            entry.resolve(msg.result);
          }
        } else if (typeof msg.method === 'string') {
          for (const listener of listeners) listener(msg.method, msg.params);
        }
      } catch {
        // ignore malformed frames
      }
    });

    ws.on('error', (err) => {
      clearTimeout(timer);
      for (const entry of pending.values()) entry.reject(err);
      pending.clear();
      reject(err);
    });
  });
}

async function waitForDebugPort(proc: ReturnType<typeof spawn>, timeoutMs: number): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error('Headless Chrome did not expose a DevTools WebSocket in time.')), timeoutMs);
    const onChunk = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const match = /DevTools listening on (ws:\/\/[^\s]+)/.exec(buffer);
      if (match) {
        clearTimeout(timer);
        proc.stderr?.off('data', onChunk);
        resolve(match[1]!);
      }
    };
    proc.stderr?.on('data', onChunk);
    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Headless Chrome exited prematurely with code ${code ?? 'null'}.`));
    });
  });
}

const MEASURE_EXPR = `(async () => {
  if (document.fonts && document.fonts.ready) {
    try { await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 800))]); } catch {}
  }
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  const b = document.body, d = document.documentElement;
  if (!b) return 80;
  const rect = b.getBoundingClientRect();
  const cs = getComputedStyle(d);
  const pad = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
  return Math.ceil(Math.max(rect.height, b.scrollHeight, b.offsetHeight) + pad);
})()`;

export async function previewHtmlRender(input: {
  html?: string;
  path?: string;
  width?: number;
  appearance?: 'light' | 'dark';
  chromePath?: string | null;
}): Promise<HtmlPreviewResult> {
  const appearance = input.appearance ?? 'light';
  const width = Math.min(1600, Math.max(240, Math.round(input.width ?? HTML_RENDER_COLUMN_WIDTH)));
  const theme = appearance === 'dark' ? DEFAULT_DARK_HTML_RENDER_THEME : DEFAULT_LIGHT_HTML_RENDER_THEME;

  const prepared = await prepareHtmlRender({
    html: input.html,
    path: input.path,
    allowMissingImages: true,
    theme,
  });

  const chromePath = input.chromePath !== undefined ? input.chromePath : findLocalChromeExecutable();
  if (!chromePath) {
    return {
      available: false,
      reason: 'No local Chrome/Chromium executable was found for headless preview. You may call html_render directly with an estimated height.',
      missingImages: prepared.missingImages,
    };
  }

  const PREVIEW_CSP = [
    'sandbox allow-scripts allow-forms',
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    'img-src data: blob:',
    'font-src data:',
    'media-src data: blob:',
    "connect-src 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');

  const tempDir = await mkdtemp(join(tmpdir(), 'paws-html-preview-'));
  let previewServer: Server | null = null;
  let proc: ReturnType<typeof spawn> | null = null;
  let cdp: CdpClient | null = null;

  try {
    const previewPath = `/preview/${randomBytes(24).toString('hex')}`;
    const htmlBuffer = Buffer.from(prepared.html, 'utf8');
    previewServer = createServer((req, res) => {
      if (req.url !== previewPath) {
        res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not Found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': PREVIEW_CSP,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
        'Content-Length': String(htmlBuffer.byteLength),
      });
      res.end(htmlBuffer);
    });

    const previewUrl = await new Promise<string>((resolve, reject) => {
      previewServer!.once('error', reject);
      previewServer!.listen(0, '127.0.0.1', () => {
        const addr = previewServer!.address() as AddressInfo;
        resolve(`http://127.0.0.1:${addr.port}${previewPath}`);
      });
    });

    proc = spawn(
      chromePath,
      [
        '--headless=new',
        '--disable-gpu',
        '--disable-extensions',
        '--disable-background-networking',
        '--no-first-run',
        '--no-default-browser-check',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
        '--remote-debugging-port=0',
        `--user-data-dir=${join(tempDir, 'profile')}`,
        'about:blank',
      ],
      { stdio: ['ignore', 'ignore', 'pipe'], detached: process.platform !== 'win32' },
    );

    const browserWsUrl = await waitForDebugPort(proc, 10_000);
    const debugOrigin = new URL(browserWsUrl).origin.replace(/^ws/, 'http');
    const targetsRes = await fetch(`${debugOrigin}/json/list`);
    const targets = (await targetsRes.json()) as Array<{ type?: string; webSocketDebuggerUrl?: string }>;
    const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error('Could not find a headless Chrome page target.');
    }

    cdp = await connectCdp(pageTarget.webSocketDebuggerUrl, 12_000);
    const consoleMessages: HtmlPreviewConsoleMessage[] = [];
    let loadResolve: (() => void) | null = null;
    const loadDone = new Promise<void>((res) => {
      loadResolve = res;
    });

    cdp.onEvent((method, params) => {
      if (method === 'Page.loadEventFired') {
        loadResolve?.();
      } else if (method === 'Runtime.consoleAPICalled') {
        const rawType = String(params?.type ?? 'log');
        const level: HtmlPreviewConsoleMessage['level'] =
          rawType === 'error'
            ? 'error'
            : rawType === 'warning'
              ? 'warning'
              : rawType === 'info'
                ? 'info'
                : 'log';
        const args = Array.isArray(params?.args) ? params.args : [];
        const text = args
          .map((arg: any) => (arg?.value !== undefined ? String(arg.value) : arg?.description ?? ''))
          .join(' ')
          .slice(0, 500);
        if (text && consoleMessages.length < 30) {
          consoleMessages.push({ level, text });
        }
      } else if (method === 'Runtime.exceptionThrown') {
        const desc =
          params?.exceptionDetails?.exception?.description ||
          params?.exceptionDetails?.text ||
          'Uncaught exception';
        if (consoleMessages.length < 30) {
          consoleMessages.push({ level: 'error', text: String(desc).slice(0, 500) });
        }
      }
    });

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width,
      height: 800,
      deviceScaleFactor: 1,
      mobile: width <= 430,
    });
    await cdp.send('Emulation.setDefaultBackgroundColorOverride', {
      color: appearance === 'dark' ? { r: 24, g: 23, b: 28, a: 1 } : { r: 251, g: 247, b: 240, a: 1 },
    });

    await cdp.send('Page.navigate', { url: previewUrl });
    await Promise.race([loadDone, new Promise((r) => setTimeout(r, 4000))]);

    const measureAt = async (measureWidth: number): Promise<number> => {
      await cdp!.send('Emulation.setDeviceMetricsOverride', {
        width: measureWidth,
        height: 800,
        deviceScaleFactor: 1,
        mobile: measureWidth <= 430,
      });
      const evalRes = await cdp!.send('Runtime.evaluate', {
        expression: MEASURE_EXPR,
        awaitPromise: true,
        returnByValue: true,
      });
      const h = Number(evalRes?.result?.value ?? 400);
      return Number.isFinite(h) && h > 0 ? Math.ceil(h) : 400;
    };

    const heights: Array<[number, number]> = [];
    for (const breakpoint of HTML_RENDER_MEASURE_WIDTHS) {
      const h = await measureAt(breakpoint);
      heights.push([breakpoint, clampHtmlRenderHeight(h)]);
    }

    const contentHeight = await measureAt(width);
    const capturedHeight = Math.min(HTML_RENDER_MAX_HEIGHT, Math.max(80, contentHeight));
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width,
      height: capturedHeight,
      deviceScaleFactor: 1,
      mobile: width <= 430,
    });

    const shot = await cdp.send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: 0, y: 0, width, height: capturedHeight, scale: 1 },
    });

    return {
      available: true,
      width,
      contentHeight,
      capturedHeight,
      heights,
      consoleMessages,
      missingImages: prepared.missingImages,
      screenshotBase64: String(shot?.data ?? ''),
      screenshotMimeType: 'image/png',
    };
  } finally {
    cdp?.close();
    if (proc) {
      const child = proc;
      const exitWait =
        child.exitCode !== null || child.signalCode !== null
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              const timer = setTimeout(resolve, 1500);
              child.once('close', () => {
                clearTimeout(timer);
                resolve();
              });
            });
      try {
        if (process.platform !== 'win32' && child.pid) {
          process.kill(-child.pid, 'SIGKILL');
        } else {
          child.kill('SIGKILL');
        }
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
      await exitWait;
    }
    if (previewServer) {
      const server = previewServer;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 1500);
        try {
          server.closeAllConnections?.();
          server.close(() => {
            clearTimeout(timer);
            resolve();
          });
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });
    }
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}
