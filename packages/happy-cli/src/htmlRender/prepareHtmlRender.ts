import { constants as fsConstants } from 'node:fs';
import { open } from 'node:fs/promises';
import { extname, isAbsolute } from 'node:path';
import {
  findViewportHeightUnit,
  HTML_RENDER_MAX_IMAGE_BYTES,
  HTML_RENDER_MAX_PAGE_BYTES,
  injectHtmlRenderBootstrap,
  type HtmlRenderTheme,
} from '@slopus/happy-wire';

const HTML_FILE_EXTENSION = /\.html?$/i;
const HTML_DOCUMENT_START = /^\s*<(?:!doctype\s+html|html)[\s>]/i;
const MIB = 1024 * 1024;
const formatMib = (bytes: number) => `${(Math.ceil((bytes * 10) / MIB) / 10).toFixed(1)} MiB`;

const IMAGE_MIME_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
};

const IMAGE_EXTENSIONS = Object.keys(IMAGE_MIME_TYPES).join('|');
const ABSOLUTE_PATH = String.raw`(?:/(?!/)|[a-z]:[\\/])`;
const LOCAL_IMAGE_PATTERN = new RegExp(
  String.raw`(["'\x60])(${ABSOLUTE_PATH}(?:(?!\1)[^\r\n]){0,2048}?\.(?:${IMAGE_EXTENSIONS}))(?:(?<=\.svg)#(?:(?!\1)[^\r\n]){0,2048})?\1` +
    String.raw`|url\(\s*(${ABSOLUTE_PATH}[^\s"'\x60()]{0,2048}?\.(?:${IMAGE_EXTENSIONS}))(?:(?<=\.svg)#[^\s"'\x60()]{0,2048})?\s*\)`,
  'gid',
);
const HTML_TAG_END = String.raw`(?:[^"'<>]|"[^"]*(?:"|$)|'[^']*(?:'|$))*(?:>|$)`;
const HTML_COMMENT_CONTEXT = new RegExp(
  String.raw`<!--(?:-?>|[\s\S]*?(?:--!?>|$))|(<(script|style|textarea|title|xmp|iframe|noembed|noframes|noscript)(?=[\s/>])${HTML_TAG_END})[\s\S]*?(?:<\/\2(?=[\s/>])${HTML_TAG_END}|$)|<plaintext(?=[\s/>])[\s\S]*$|<[a-z!/]${HTML_TAG_END}`,
  'gi',
);
const HTML_TAG_ATTR = /([^\s"'<>/=]+)(?:\s*=\s*("[^"]*(?:"|$)|'[^']*(?:'|$)|[^\s>]*))?/g;
const PLAIN_TEXT_ATTR = /^(?:title|alt|placeholder|aria-label|aria-description)$/i;

const isStartTag = (source: string) => /^<(?!plaintext(?=[\s/>]))[a-z]/i.test(source);
const blank = (source: string) => source.replace(/[^\r\n]+/g, (run) => ' '.repeat(run.length));
const blankPlainTextAttrs = (tag: string) =>
  tag.replace(HTML_TAG_ATTR, (attr, name: string, value: string | undefined) =>
    value && PLAIN_TEXT_ATTR.test(name) ? attr.slice(0, -value.length) + blank(value) : attr,
  );

function latin1(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end));
}

function hasSvgRoot(text: string): boolean {
  let at = 0;
  while (at < text.length) {
    while (at < text.length && /\s/.test(text.charAt(at))) at += 1;
    if (text.startsWith('<?', at)) {
      const end = text.indexOf('?>', at + 2);
      if (end === -1) return false;
      at = end + 2;
    } else if (text.startsWith('<!--', at)) {
      const end = text.indexOf('-->', at + 4);
      if (end === -1) return false;
      at = end + 3;
    } else if (text.slice(at, at + 9).toLowerCase() === '<!doctype') {
      const end = text.indexOf('>', at + 9);
      if (end === -1) return false;
      at = end + 1;
    } else {
      return /^<svg[ \t\r\n/>]/.test(text.slice(at, at + 5));
    }
  }
  return false;
}

/** Validate real file magic bytes so renamed non-image files (e.g. .env) cannot be inlined. */
export function isValidImageBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  const head = latin1(bytes, 0, Math.min(12, bytes.length));
  if (
    head.startsWith('\x89PNG') ||
    head.startsWith('\xff\xd8\xff') ||
    head.startsWith('GIF8') ||
    head.startsWith('\0\0\x01\0') ||
    (head.startsWith('BM') && bytes.length >= 10 && head.slice(6, 10) === '\0\0\0\0') ||
    (head.startsWith('RIFF') && bytes.length >= 12 && head.slice(8, 12) === 'WEBP') ||
    (bytes.length >= 12 && /^ftyp(?:avif|avis|mif1)$/.test(head.slice(4, 12)))
  ) {
    return true;
  }
  return hasSvgRoot(new TextDecoder().decode(bytes.subarray(0, 4096)));
}

function findLocalImageSpans(html: string): Array<{ start: number; end: number; path: string }> {
  const contexts = Array.from(html.matchAll(HTML_COMMENT_CONTEXT));
  const masked = html.replace(HTML_COMMENT_CONTEXT, (source, openTag: string | undefined) =>
    source.startsWith('<!--')
      ? blank(source)
      : openTag
        ? blankPlainTextAttrs(openTag) + source.slice(openTag.length)
        : isStartTag(source)
          ? blankPlainTextAttrs(source)
          : source,
  );
  const results: Array<{ start: number; end: number; path: string }> = [];
  let ctxIdx = 0;
  for (const match of masked.matchAll(LOCAL_IMAGE_PATTERN)) {
    const span = match.indices?.[2] ?? match.indices?.[3];
    if (!span) continue;
    const [start, end] = span;
    while (ctxIdx < contexts.length && contexts[ctxIdx]!.index! + contexts[ctxIdx]![0].length <= start) {
      ctxIdx += 1;
    }
    const ctx = contexts[ctxIdx];
    if (!ctx || start < ctx.index!) continue;
    results.push({ start, end, path: html.slice(start, end) });
  }
  return results;
}

export type PrepareHtmlRenderInput = {
  html?: string;
  path?: string;
  allowMissingImages?: boolean;
  theme?: HtmlRenderTheme;
};

export type PreparedHtmlRender = {
  html: string;
  bytes: Uint8Array;
  size: number;
  missingImages: string[];
};

class BoundedReadSizeError extends Error {
  readonly actualSize: number;
  constructor(message: string, actualSize: number) {
    super(message);
    this.actualSize = actualSize;
  }
}

class BoundedReadNotRegularFileError extends Error {}

/**
 * Open a single non-symlink file descriptor (`O_NOFOLLOW` when supported),
 * `fstat` it, and stream at most `maxBytes` bytes to eliminate TOCTOU races,
 * symlink escapes, and OOM amplification.
 */
async function readBoundedRegularFile(filePath: string, maxBytes: number): Promise<Uint8Array> {
  const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
  const handle = await open(filePath, flags);
  try {
    const info = await handle.stat();
    if (!info.isFile()) {
      throw new BoundedReadNotRegularFileError(`${filePath} is not a regular file.`);
    }
    if (info.size > maxBytes) {
      throw new BoundedReadSizeError(`${filePath} exceeds max size`, info.size);
    }

    const chunks: Buffer[] = [];
    let total = 0;
    const chunkSize = Math.min(64 * 1024, maxBytes + 1);
    while (true) {
      const buf = Buffer.allocUnsafe(chunkSize);
      const { bytesRead } = await handle.read(buf, 0, chunkSize, null);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > maxBytes) {
        throw new BoundedReadSizeError(`${filePath} exceeds max size`, total);
      }
      chunks.push(bytesRead === chunkSize ? buf : buf.subarray(0, bytesRead));
    }
    return new Uint8Array(Buffer.concat(chunks, total));
  } finally {
    await handle.close();
  }
}

async function readSourceHtml(input: PrepareHtmlRenderInput): Promise<string> {
  if (input.path && input.html) {
    throw new Error('Provide either html or path, not both.');
  }
  if (!input.path && !input.html) {
    throw new Error('Provide either html or an absolute path to a .html file.');
  }
  if (input.path) {
    const filePath = input.path.trim();
    if (!isAbsolute(filePath) || !HTML_FILE_EXTENSION.test(filePath)) {
      throw new Error(`${filePath} must be an absolute path to a .html or .htm file.`);
    }
    try {
      const bytes = await readBoundedRegularFile(filePath, HTML_RENDER_MAX_PAGE_BYTES);
      return new TextDecoder('utf-8').decode(bytes);
    } catch (err) {
      if (err instanceof BoundedReadSizeError) {
        throw new Error(`${filePath} is ${formatMib(err.actualSize)}; max allowed page size is ${formatMib(HTML_RENDER_MAX_PAGE_BYTES)}.`);
      }
      if (err instanceof BoundedReadNotRegularFileError) {
        throw new Error(`${filePath} is not a regular file.`);
      }
      throw new Error(`${filePath} does not exist or is unreadable. Write the file first or pass html directly.`);
    }
  }
  return input.html!;
}

export async function prepareHtmlRender(input: PrepareHtmlRenderInput): Promise<PreparedHtmlRender> {
  const rawHtml = await readSourceHtml(input);
  if (!HTML_DOCUMENT_START.test(rawHtml)) {
    throw new Error('HTML must be a complete document starting with <!doctype html> or <html>.');
  }

  const rawBytes = new TextEncoder().encode(rawHtml).byteLength;
  if (rawBytes > HTML_RENDER_MAX_PAGE_BYTES) {
    throw new Error(`HTML is ${formatMib(rawBytes)}; max allowed page size is ${formatMib(HTML_RENDER_MAX_PAGE_BYTES)}.`);
  }

  const vhUnit = findViewportHeightUnit(rawHtml);
  if (vhUnit) {
    throw new Error(
      `The page uses a viewport height unit (${vhUnit}). Inline frames grow to fit content, so vh/vb/vmax units cause infinite growth loops. Let content determine height or use fixed pixel heights.`,
    );
  }

  const spans = findLocalImageSpans(rawHtml);
  const dataUriCache = new Map<string, string | null>();
  const missingImages: string[] = [];

  for (const span of spans) {
    if (dataUriCache.has(span.path)) continue;
    const candidates = [span.path];
    try {
      const decoded = decodeURIComponent(span.path);
      if (decoded !== span.path && !decoded.includes('\0')) candidates.push(decoded);
    } catch {
      // ignore invalid percent-encoding
    }

    let resolvedBytes: Uint8Array | null = null;
    for (const candidate of candidates) {
      try {
        const bytes = await readBoundedRegularFile(candidate, HTML_RENDER_MAX_IMAGE_BYTES);
        if (!isValidImageBytes(bytes)) {
          throw new Error(`${candidate} is not a valid image file (failed magic-byte verification).`);
        }
        resolvedBytes = bytes;
        break;
      } catch (err) {
        if (err instanceof BoundedReadSizeError) {
          throw new Error(
            `${candidate} is ${formatMib(err.actualSize)}; each local image must be at most ${formatMib(HTML_RENDER_MAX_IMAGE_BYTES)}.`,
          );
        }
        if (err instanceof Error && err.message.includes('magic-byte')) {
          throw err;
        }
      }
    }

    if (!resolvedBytes) {
      missingImages.push(span.path);
      dataUriCache.set(span.path, null);
      continue;
    }

    const ext = extname(span.path).slice(1).toLowerCase();
    const mime = IMAGE_MIME_TYPES[ext] ?? 'application/octet-stream';
    const b64 = Buffer.from(resolvedBytes).toString('base64');
    dataUriCache.set(span.path, `data:${mime};base64,${b64}`);
  }

  if (missingImages.length > 0 && !input.allowMissingImages) {
    throw new Error(`These local images could not be read: ${missingImages.join(', ')}. Use valid absolute image paths or remove them.`);
  }

  let inlined = rawHtml;
  if (spans.length > 0) {
    const parts: string[] = [];
    let cursor = 0;
    for (const span of spans) {
      const replacement = dataUriCache.get(span.path);
      if (!replacement) continue;
      parts.push(rawHtml.slice(cursor, span.start), replacement);
      cursor = span.end;
    }
    parts.push(rawHtml.slice(cursor));
    inlined = parts.join('');
  }

  const bootstrapped = injectHtmlRenderBootstrap(inlined, {
    ...(input.theme ? { theme: input.theme } : {}),
  });
  const bytes = new TextEncoder().encode(bootstrapped);
  if (bytes.byteLength > HTML_RENDER_MAX_PAGE_BYTES) {
    throw new Error(
      `With images inlined, the page is ${formatMib(bytes.byteLength)}; max allowed is ${formatMib(HTML_RENDER_MAX_PAGE_BYTES)}. Use smaller images.`,
    );
  }

  return {
    html: bootstrapped,
    bytes,
    size: bytes.byteLength,
    missingImages,
  };
}
