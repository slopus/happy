import * as z from 'zod';

export const HTML_RENDER_TOOL_NAME = 'html_render';
export const HTML_PREVIEW_TOOL_NAME = 'html_preview';

export const HTML_RENDER_MIN_HEIGHT = 80;
export const HTML_RENDER_MAX_HEIGHT = 2000;
export const HTML_RENDER_MAX_FIT_HEIGHT = 20_000;
export const HTML_RENDER_MAX_TITLE_LENGTH = 200;
export const HTML_RENDER_COLUMN_WIDTH = 728;
export const HTML_RENDER_MEASURE_WIDTHS = [375, 728] as const;

export const HTML_RENDER_MAX_PAGE_BYTES = 10 * 1024 * 1024;
export const HTML_RENDER_MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export const HTML_RENDER_RPC_METHODS = {
  sizeChanged: 'paws/html-render/size-changed',
  themeChanged: 'paws/html-render/theme-changed',
  openLink: 'paws/html-render/open-link',
  openImage: 'paws/html-render/open-image',
  userScroll: 'paws/html-render/user-scroll',
} as const;

/** CSP shared by the native frame, web iframe, and local headless preview. */
export const HTML_RENDER_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  "connect-src 'none'",
  'media-src data: blob:',
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "child-src 'none'",
  "navigate-to 'none'",
].join('; ');

export const htmlRenderMeasuredHeightSchema = z.tuple([
  z.number().int().min(1).max(10_000),
  z.number().int().min(HTML_RENDER_MIN_HEIGHT).max(HTML_RENDER_MAX_HEIGHT),
]);

export const htmlRenderEventSchema = z.object({
  version: z.literal(1),
  id: z.string().min(1).max(128),
  ref: z.string().min(1).max(512),
  title: z.string().trim().min(1).max(HTML_RENDER_MAX_TITLE_LENGTH),
  height: z.number().int().min(HTML_RENDER_MIN_HEIGHT).max(HTML_RENDER_MAX_HEIGHT),
  heights: z.array(htmlRenderMeasuredHeightSchema).max(24).optional(),
  size: z.number().int().nonnegative().max(HTML_RENDER_MAX_PAGE_BYTES),
  encrypted: z.boolean().optional(),
}).strict();

export type HtmlRenderEvent = z.infer<typeof htmlRenderEventSchema>;

export interface HtmlRenderTheme {
  readonly appearance: 'light' | 'dark';
  readonly variables: Readonly<Record<string, string>>;
}

export function clampHtmlRenderHeight(height: number): number {
  if (!Number.isFinite(height)) return HTML_RENDER_MIN_HEIGHT;
  return Math.min(HTML_RENDER_MAX_HEIGHT, Math.max(HTML_RENDER_MIN_HEIGHT, Math.round(height)));
}

export function fitHtmlRenderHeight(contentHeight: number): number {
  if (!Number.isFinite(contentHeight)) return HTML_RENDER_MIN_HEIGHT;
  return Math.min(HTML_RENDER_MAX_FIT_HEIGHT, Math.max(HTML_RENDER_MIN_HEIGHT, Math.ceil(contentHeight)));
}

function measuredHeightForWidth(
  heights: ReadonlyArray<readonly [width: number, height: number]>,
  width: number,
): number {
  const sorted = [...heights].sort((a, b) => a[0] - b[0]);
  const above = sorted.findIndex(([measuredWidth]) => measuredWidth >= width);
  if (above === -1) return sorted[sorted.length - 1]![1];
  const low = sorted[above]![0] === width ? above : Math.max(0, above - 1);
  return Math.max(sorted[low]![1], sorted[above]![1]);
}

/**
 * Pick the frame height for a given container width. Live measured contentHeight
 * from the rendered document wins over pre-measured heights so client fonts never
 * clip or introduce nested vertical scrollbars.
 */
export function htmlRenderFrameHeight(
  reference: Pick<HtmlRenderEvent, 'height' | 'heights'>,
  width: number,
  contentHeight?: number,
): number {
  if (contentHeight !== undefined && Number.isFinite(contentHeight) && contentHeight > 0) {
    return fitHtmlRenderHeight(contentHeight);
  }
  const heights = reference.heights;
  if (!heights || heights.length === 0) {
    return clampHtmlRenderHeight(reference.height);
  }
  const desktopMeasured = measuredHeightForWidth(heights, HTML_RENDER_COLUMN_WIDTH);
  const cap = desktopMeasured > reference.height ? reference.height : HTML_RENDER_MAX_HEIGHT;
  return clampHtmlRenderHeight(Math.min(cap, measuredHeightForWidth(heights, width)));
}

/**
 * Guards against resize feedback loops where a page resizes based on frame height.
 * If reported height reverses direction 4 times within 1 second, hold the taller
 * value for the remainder of the frame's lifecycle.
 */
export function createHtmlRenderHeightFollower(): (reported: number, now?: number) => number {
  let previous: number | undefined;
  let direction = 0;
  let flips: number[] = [];
  let held: number | undefined;

  return (reported: number, now: number = Date.now()): number => {
    if (held !== undefined) return held;
    const height = fitHtmlRenderHeight(reported);
    const next = previous === undefined ? 0 : Math.sign(height - previous);
    if (next !== 0 && next === -direction) {
      flips = [...flips.filter((at) => now - at < 1000), now];
      if (flips.length >= 4) {
        held = Math.max(height, previous ?? height);
      }
    }
    if (next !== 0) direction = next;
    previous = height;
    return held ?? height;
  };
}

export const HTML_RENDER_THEME_GUIDE = [
  'Use injected theme CSS variables on :root instead of hardcoded page colors:',
  '--background, --foreground, --muted, --muted-foreground, --card, --card-foreground,',
  '--secondary, --secondary-foreground, --border, --primary, --primary-foreground,',
  '--accent, --accent-foreground, --destructive, --warning, --success, --info,',
  '--code-background, --code-foreground, --chart-1 to --chart-6, --radius, --font-sans, --font-mono.',
  'Pair background tokens with their matching *-foreground tokens (--primary/--primary-foreground, --accent/--accent-foreground); --accent is a subtle highlighted surface, and never redeclare host theme variables in :root.',
  'Always pass the exact previewed HTML to html_render.',
].join(' ');

export const HTML_RENDER_LAYOUT_GUIDE = [
  `Inline frame width matches the reply column (~${HTML_RENDER_COLUMN_WIDTH}px desktop, ~360px phones).`,
  'Leave html, body, and the outermost wrapper transparent with no outer card border, shadow, or page background so it blends seamlessly into the chat surface.',
  'Use fluid widths and wrap wide tables in overflow-x:auto containers. Give charts fixed pixel heights.',
  'Let content determine height; viewport height units (vh, svh, dvh, lvh, vb, vmax) are rejected.',
].join(' ');

export const HTML_RENDER_INSTRUCTION = `
When the user asks for an interactive UI prototype, side-by-side comparison, custom data chart, architecture diagram, or visual explanation that belongs directly inside the chat stream (not a standalone multi-file web app), build a single self-contained HTML document (inline <style> and <script>, no external localhost dependency). First call mcp__happy__html_preview to check layout, console errors, missing images, and real contentHeight (if headless preview is unavailable on the host, proceed directly). Then call mcp__happy__html_render with the title, height, and the exact previewed html/path so it renders inline directly above your final reply. Leave html/body transparent, style with Paws CSS variables (--foreground, --card, --border, --primary, --primary-foreground, --accent, --accent-foreground, --chart-1..6, --radius, --font-sans), do not redefine host variables in :root, and never use vh/vb/vmax units. Do not restate the full visual in your reply—only add concise takeaways not already shown. Use mcp__happy__create_preview + mcp__happy__publish_preview only when the user specifically wants a public shareable URL or a multi-file website draft; do not use html_render for ordinary text/code answers.`.trim();

// Viewport height unit scanner (rejects vh/svh/lvh/dvh/vb/vmax in stylesheets, inline styles, and scripts)
const TAG_BODY = String.raw`(?:=[\t\n\f\r ]*(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^\s>]*)|[^>])*`;
const HTML_CSS_SOURCE = new RegExp(
  String.raw`<!--(?:-?>|[\s\S]*?(?:--!?>|$))|<script(?=[\s/>])(${TAG_BODY})(?:>|$)([\s\S]*?)(?:<\/script\s*>|$)|<style(?=[\s/>])${TAG_BODY}(?:>|$)([\s\S]*?)(?:<\/style\s*>|$)|<[a-z](${TAG_BODY})`,
  'gi',
);
const TAG_STYLE =
  /\sstyle\s*=\s*(?:"([^"]*)(?:"|$)|'([^']*)(?:'|$)|([^\s>]+))|=\s*(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^\s>]*)/gi;
const SCRIPT_STYLE =
  /<!--[\s\S]*?(?:-->|$)|<style(?=[\s/>])[^>]*(?:>|$)([\s\S]*?)(?:<\/style\s*>|$)|\sstyle\s*=\s*(?:"([^"]*)(?:"|$)|'([^']*)(?:'|$)|([^\s>]+))/gi;
const VIEWPORT_HEIGHT_LENGTH = String.raw`[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?[sld]?v(?:h|b|max)(?![\w-])`;
const VIEWPORT_HEIGHT_UNIT = new RegExp(String.raw`(?<![\w.+/\\-])${VIEWPORT_HEIGHT_LENGTH}`, 'i');
const CSS_VIEWPORT_HEIGHT_UNIT = new RegExp(
  String.raw`\\[\s\S][\w-]*|url\((?!\s*["'])[^)]*\)?|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\(?:\r\n|[\s\S])|[^"\\\r\n\f])*"?|'(?:\\(?:\r\n|[\s\S])|[^'\\\r\n\f])*'?|((?<![\w.+\\-])${VIEWPORT_HEIGHT_LENGTH})`,
  'gi',
);

function findInCss(css: string): string | null {
  for (const [, found] of css.matchAll(CSS_VIEWPORT_HEIGHT_UNIT)) {
    if (found !== undefined) return found;
  }
  return null;
}

function findInStyleAttributes(tag: string): string | null {
  for (const [, ...values] of tag.matchAll(TAG_STYLE)) {
    for (const css of values) {
      if (css === undefined) continue;
      const found = findInCss(css);
      if (found !== null) return found;
    }
  }
  return null;
}

function findInScript(script: string): string | null {
  for (const [, ...captures] of script.matchAll(SCRIPT_STYLE)) {
    for (const css of captures) {
      if (css === undefined) continue;
      const found = VIEWPORT_HEIGHT_UNIT.exec(css)?.[0];
      if (found !== undefined) return found;
    }
  }
  return null;
}

export function findViewportHeightUnit(html: string): string | null {
  for (const [, scriptTag, script, sheet, tag] of html.matchAll(HTML_CSS_SOURCE)) {
    const found =
      script !== undefined
        ? (findInStyleAttributes(scriptTag ?? '') ?? findInScript(script))
        : tag !== undefined
          ? findInStyleAttributes(tag)
          : findInCss(sheet ?? '');
    if (found !== null) return found;
  }
  return null;
}

function sanitizeCssValue(value: string): string {
  return value.replace(/[;{}<>]/g, '').trim();
}

export function buildHtmlRenderThemeCss(theme: HtmlRenderTheme): string {
  const declarations = Object.entries(theme.variables)
    .filter(([key]) => /^--[a-z0-9-]+$/i.test(key))
    .map(([key, value]) => `${key}:${sanitizeCssValue(value)};`)
    .join('');
  // Use :root:root (specificity 0,2,0) so host light/dark theme variables always
  // take precedence over fallback `:root { ... }` declarations authored later in <head>.
  return `:root:root{color-scheme:${theme.appearance};${declarations}}`;
}

export const DEFAULT_LIGHT_HTML_RENDER_THEME: HtmlRenderTheme = {
  appearance: 'light',
  variables: {
    '--background': '#FBF7F0',
    '--foreground': '#3D2E22',
    '--muted': '#F0E8D9',
    '--muted-foreground': '#7A6C5E',
    '--card': '#FFFFFF',
    '--card-foreground': '#3D2E22',
    '--secondary': '#F8F3EA',
    '--secondary-foreground': '#3D2E22',
    '--border': '#EBE3D6',
    '--primary': '#3E84B0',
    '--primary-foreground': '#FFFFFF',
    '--accent': '#E8F1F6',
    '--accent-foreground': '#3D2E22',
    '--destructive': '#F44336',
    '--destructive-foreground': '#FFFFFF',
    '--warning': '#D97706',
    '--warning-foreground': '#FFFFFF',
    '--success': '#10B981',
    '--success-foreground': '#FFFFFF',
    '--info': '#3B82F6',
    '--info-foreground': '#FFFFFF',
    '--code-background': '#F8F3EA',
    '--code-foreground': '#3D2E22',
    '--chart-1': '#3E84B0',
    '--chart-2': '#0D9488',
    '--chart-3': '#D97706',
    '--chart-4': '#9333EA',
    '--chart-5': '#E11D48',
    '--chart-6': '#65A30D',
    '--radius': '10px',
    '--font-sans': '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
    '--font-mono': '"SF Mono", "SFMono-Regular", Menlo, Consolas, monospace',
  },
};

export const DEFAULT_DARK_HTML_RENDER_THEME: HtmlRenderTheme = {
  appearance: 'dark',
  variables: {
    '--background': '#18171C',
    '--foreground': '#F3EFEA',
    '--muted': '#2A2830',
    '--muted-foreground': '#A79F95',
    '--card': '#212026',
    '--card-foreground': '#F3EFEA',
    '--secondary': '#27262E',
    '--secondary-foreground': '#F3EFEA',
    '--border': '#35333E',
    '--primary': '#60A5FA',
    '--primary-foreground': '#111827',
    '--accent': '#2B3548',
    '--accent-foreground': '#F3EFEA',
    '--destructive': '#F87171',
    '--destructive-foreground': '#18171C',
    '--warning': '#FBBF24',
    '--warning-foreground': '#18171C',
    '--success': '#34D399',
    '--success-foreground': '#18171C',
    '--info': '#60A5FA',
    '--info-foreground': '#18171C',
    '--code-background': '#27262E',
    '--code-foreground': '#F3EFEA',
    '--chart-1': '#60A5FA',
    '--chart-2': '#2DD4BF',
    '--chart-3': '#FBBF24',
    '--chart-4': '#C084FC',
    '--chart-5': '#FB7185',
    '--chart-6': '#A3E635',
    '--radius': '10px',
    '--font-sans': '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
    '--font-mono': '"SF Mono", "SFMono-Regular", Menlo, Consolas, monospace',
  },
};

const BASE_CSS = [
  'html,body{margin:0;padding:0;background:transparent;color:var(--foreground);font-family:var(--font-sans);-webkit-font-smoothing:antialiased;}',
  'html{padding:4px;box-sizing:border-box;}',
  '*,*::before,*::after{box-sizing:border-box;}',
  'img,svg,canvas{max-width:100%;}',
  ':where(svg:not([fill])){fill:currentColor;}',
].join('');

function buildBootstrapScript(): string {
  const m = HTML_RENDER_RPC_METHODS;
  return `(function(){
if(window.__pawsHtmlRenderBootstrapped)return;
window.__pawsHtmlRenderBootstrapped=true;
var lastH=0;
function postHost(payload){
  var msg=Object.assign({jsonrpc:"2.0"},payload);
  try{if(window.ReactNativeWebView&&typeof window.ReactNativeWebView.postMessage==="function"){window.ReactNativeWebView.postMessage(JSON.stringify(msg));return;}}catch(e){}
  try{if(window.parent&&window.parent!==window){window.parent.postMessage(msg,"*");}}catch(e){}
}
function measureHeight(){
  var d=document.documentElement,b=document.body;
  if(!b)return 0;
  var prevH=d.style.height,prevBH=b.style.height;
  var rect=b.getBoundingClientRect();
  var h=Math.max(Math.ceil(rect.height),b.scrollHeight,b.offsetHeight);
  var pad=8;
  try{var cs=getComputedStyle(d);pad=(parseFloat(cs.paddingTop)||0)+(parseFloat(cs.paddingBottom)||0);}catch(e){}
  h=Math.ceil(h+pad);
  if(prevH)d.style.height=prevH;
  if(prevBH)b.style.height=prevBH;
  return h;
}
function reportSize(){
  var h=measureHeight();
  if(h>0&&h!==lastH){lastH=h;postHost({method:${JSON.stringify(m.sizeChanged)},params:{height:h}});}
}
var raf=0;
function scheduleReport(){if(raf)return;raf=requestAnimationFrame(function(){raf=0;reportSize();});}
function applyTheme(params){
  if(!params||typeof params!=="object")return;
  var style=document.getElementById("paws-theme");
  if(!style){style=document.createElement("style");style.id="paws-theme";(document.head||document.documentElement).appendChild(style);}
  if(typeof params.css==="string"){style.textContent=params.css;}
  if(params.appearance==="light"||params.appearance==="dark"){document.documentElement.setAttribute("data-theme",params.appearance);document.documentElement.style.colorScheme=params.appearance;}
  scheduleReport();
}
function onMsg(ev){
  var data=ev&&ev.data;
  if(typeof data==="string"){try{data=JSON.parse(data);}catch(e){return;}}
  if(!data||typeof data!=="object"||data.jsonrpc!=="2.0")return;
  if(data.method===${JSON.stringify(m.themeChanged)}){applyTheme(data.params);}
}
window.addEventListener("message",onMsg);
document.addEventListener("message",onMsg);
document.addEventListener("click",function(ev){
  var target=ev.target;
  if(!(target instanceof Element))return;
  var a=target.closest("a[href]");
  if(a){
    var href=a.getAttribute("href")||"";
    if(/^https?:\\/\\//i.test(href)){ev.preventDefault();postHost({method:${JSON.stringify(m.openLink)},params:{url:href}});}
    return;
  }
  var img=target.closest("img[src]");
  if(img&&!img.closest("button,label,[data-no-zoom]")){
    var src=img.getAttribute("src")||"";
    if(/^data:image\\//i.test(src)){
      var all=Array.prototype.slice.call(document.querySelectorAll("img[src]")).map(function(el){return{src:el.getAttribute("src")||"",name:(el.getAttribute("alt")||el.getAttribute("title")||"Image").slice(0,120)};}).filter(function(item){return /^data:image\\//i.test(item.src);});
      var idx=all.findIndex(function(item){return item.src===src;});
      postHost({method:${JSON.stringify(m.openImage)},params:{src:src,name:(img.getAttribute("alt")||img.getAttribute("title")||"Image").slice(0,120),images:all,index:idx>=0?idx:0}});
    }
  }
},true);
function canScrollVertically(target,dy){
  var el=target instanceof Element?target:null;
  while(el&&el!==document.body&&el!==document.documentElement){
    var cs=getComputedStyle(el);
    if((cs.overflowY==="auto"||cs.overflowY==="scroll")&&el.scrollHeight>el.clientHeight+1){
      if(dy<0&&el.scrollTop>0)return true;
      if(dy>0&&el.scrollTop+el.clientHeight<el.scrollHeight-1)return true;
    }
    el=el.parentElement;
  }
  return false;
}
var lastScrollNotify=0;
window.addEventListener("wheel",function(ev){
  if(ev.defaultPrevented||!ev.deltaY)return;
  if(canScrollVertically(ev.target,ev.deltaY))return;
  var now=Date.now();
  if(now-lastScrollNotify<16)return;
  lastScrollNotify=now;
  postHost({method:${JSON.stringify(m.userScroll)},params:{deltaY:ev.deltaY,deltaX:ev.deltaX||0}});
},{passive:true});
function startObservers(){
  reportSize();
  if(typeof ResizeObserver==="function"){var ro=new ResizeObserver(scheduleReport);ro.observe(document.documentElement);if(document.body)ro.observe(document.body);}
  if(typeof MutationObserver==="function"&&document.body){var mo=new MutationObserver(scheduleReport);mo.observe(document.body,{childList:true,subtree:true,attributes:true});}
  window.addEventListener("resize",scheduleReport);
  window.addEventListener("load",reportSize);
  if(document.fonts&&document.fonts.ready){document.fonts.ready.then(scheduleReport).catch(function(){});}
}
if(document.readyState==="loading"){document.addEventListener("DOMContentLoaded",startObservers,{once:true});}else{startObservers();}
})();`;
}

function hasViewportMeta(html: string): boolean {
  return /<meta\b[^>]*\bname\s*=\s*(?:"viewport"|'viewport'|viewport)\b/i.test(html.slice(0, 8192));
}

function hasCharsetMeta(html: string): boolean {
  return /<meta\b[^>]*\bcharset\s*=/i.test(html.slice(0, 4096));
}

function defaultThemeCssBlock(initialTheme?: HtmlRenderTheme): string {
  if (initialTheme) {
    return buildHtmlRenderThemeCss(initialTheme);
  }
  const light = buildHtmlRenderThemeCss(DEFAULT_LIGHT_HTML_RENDER_THEME);
  const dark = buildHtmlRenderThemeCss(DEFAULT_DARK_HTML_RENDER_THEME);
  return `${light}@media (prefers-color-scheme: dark){${dark}}`;
}

const BOOTSTRAP_SCRIPT_RE = /<script\s+id="paws-html-render-bootstrap"[^>]*>[\s\S]*?<\/script>/gi;
const THEME_STYLE_RE = /<style\s+id="paws-theme"[^>]*>[\s\S]*?<\/style>/gi;
const BASE_STYLE_RE = /<style\s+id="paws-html-render-base"[^>]*>[\s\S]*?<\/style>/gi;
const CSP_META_RE = /<meta\s+id="paws-html-render-csp"[^>]*>/gi;

/**
 * Only pure ASCII whitespace may precede `<!doctype>`, `<html>`, or `<head>` for
 * in-place `<head>` injection. Any other preamble (scripts, tags, comments,
 * abrupt `<!-->` comments, or arbitrary text) forces `<head>` + CSP injection
 * before all document markup (immediately after a byte-0 `<!doctype>` if present,
 * otherwise at byte 0) so no user `<script>` can ever run before CSP meta parses.
 */
const LEADING_HEAD_RE =
  /^\uFEFF?[\t\n\f\r ]*(?:<!doctype(?:\s[^<>]*)?>[\t\n\f\r ]*)?(?:<html(?:\s(?:[^"'<>]|"[^"]*"|'[^']*')*)?>[\t\n\f\r ]*)?<head(?:\s(?:[^"'<>]|"[^"]*"|'[^']*')*)?>/i;
const LEADING_HTML_RE =
  /^\uFEFF?[\t\n\f\r ]*(?:<!doctype(?:\s[^<>]*)?>[\t\n\f\r ]*)?<html(?:\s(?:[^"'<>]|"[^"]*"|'[^']*')*)?>/i;
const LEADING_DOCTYPE_RE = /^\uFEFF?[\t\n\f\r ]*<!doctype(?:\s[^<>]*)?>/i;

/** Mask comments and raw-text blocks without shifting offsets for meta detection. */
function maskNonMarkupForHeadScan(html: string): string {
  return html.replace(
    /<!--(?:-?>|[\s\S]*?(?:--!?>|$))|<(script|style|textarea|title|xmp|iframe|noembed|noframes|noscript)\b[\s\S]*?(?:<\/\1\s*>|$)|<plaintext\b[\s\S]*$/gi,
    (match) => ' '.repeat(match.length),
  );
}

/**
 * Injects charset/viewport meta tags, optional strict CSP meta, theme CSS variables
 * (`#paws-theme`), transparent base styles, and the host bridge script.
 * Always strips any prior injected Paws tags and re-injects canonical copies before
 * any user markup so adversarial preambles or spoofed markers cannot bypass CSP.
 */
export function injectHtmlRenderBootstrap(
  html: string,
  options?: {
    theme?: HtmlRenderTheme;
    csp?: string;
  },
): string {
  const cleaned = html
    .replace(CSP_META_RE, '')
    .replace(THEME_STYLE_RE, '')
    .replace(BASE_STYLE_RE, '')
    .replace(BOOTSTRAP_SCRIPT_RE, '');

  const themeCss = defaultThemeCssBlock(options?.theme);
  const cspTag = options?.csp
    ? `<meta id="paws-html-render-csp" http-equiv="Content-Security-Policy" content="${options.csp.replace(/"/g, '&quot;')}">`
    : '';

  const scan = maskNonMarkupForHeadScan(cleaned);
  const headInject = [
    cspTag,
    hasCharsetMeta(scan) ? '' : '<meta charset="utf-8">',
    hasViewportMeta(scan) ? '' : '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<style id="paws-theme">${themeCss}</style>`,
    `<style id="paws-html-render-base">${BASE_CSS}</style>`,
    `<script id="paws-html-render-bootstrap">${buildBootstrapScript()}</script>`,
  ].join('');

  const headMatch = LEADING_HEAD_RE.exec(cleaned);
  if (headMatch) {
    const at = headMatch[0].length;
    return cleaned.slice(0, at) + headInject + cleaned.slice(at);
  }
  const htmlMatch = LEADING_HTML_RE.exec(cleaned);
  if (htmlMatch) {
    const at = htmlMatch[0].length;
    return `${cleaned.slice(0, at)}<head>${headInject}</head>${cleaned.slice(at)}`;
  }
  const doctypeMatch = LEADING_DOCTYPE_RE.exec(cleaned);
  if (doctypeMatch) {
    const at = doctypeMatch[0].length;
    return `${cleaned.slice(0, at)}<head>${headInject}</head>${cleaned.slice(at)}`;
  }
  const withoutBom = cleaned.startsWith('\uFEFF') ? cleaned.slice(1) : cleaned;
  return `<!doctype html><head>${headInject}</head>${withoutBom}`;
}

export function createHtmlRenderThemeMessage(theme: HtmlRenderTheme) {
  return {
    jsonrpc: '2.0' as const,
    method: HTML_RENDER_RPC_METHODS.themeChanged,
    params: {
      appearance: theme.appearance,
      css: buildHtmlRenderThemeCss(theme),
    },
  };
}

export type HtmlRenderHostMessage =
  | { readonly type: 'size-changed'; readonly height: number }
  | { readonly type: 'open-link'; readonly url: string }
  | { readonly type: 'user-scroll'; readonly deltaY: number; readonly deltaX: number }
  | {
      readonly type: 'open-image';
      readonly src: string;
      readonly name: string;
      readonly images: ReadonlyArray<{ readonly src: string; readonly name: string }>;
      readonly index: number;
    };

function isAllowedImageSrc(src: unknown): src is string {
  return typeof src === 'string' && /^data:image\//i.test(src);
}

export function readHtmlRenderHostMessage(raw: unknown): HtmlRenderHostMessage | null {
  let data: unknown = raw;
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      return null;
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const record = data as Record<string, unknown>;
  if (record.jsonrpc !== '2.0' || typeof record.method !== 'string') return null;
  const params = record.params;
  if (!params || typeof params !== 'object' || Array.isArray(params)) return null;
  const p = params as Record<string, unknown>;

  if (record.method === HTML_RENDER_RPC_METHODS.sizeChanged) {
    if (typeof p.height === 'number' && Number.isFinite(p.height) && p.height > 0) {
      return { type: 'size-changed', height: p.height };
    }
    return null;
  }

  if (record.method === HTML_RENDER_RPC_METHODS.openLink) {
    if (typeof p.url === 'string' && /^https?:\/\//i.test(p.url)) {
      return { type: 'open-link', url: p.url };
    }
    return null;
  }

  if (record.method === HTML_RENDER_RPC_METHODS.userScroll) {
    if (typeof p.deltaY === 'number' && Number.isFinite(p.deltaY) && p.deltaY !== 0) {
      const deltaX = typeof p.deltaX === 'number' && Number.isFinite(p.deltaX) ? p.deltaX : 0;
      return { type: 'user-scroll', deltaY: p.deltaY, deltaX };
    }
    return null;
  }

  if (record.method === HTML_RENDER_RPC_METHODS.openImage) {
    if (!isAllowedImageSrc(p.src)) return null;
    const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, HTML_RENDER_MAX_TITLE_LENGTH) : 'Image';
    const rawImages = Array.isArray(p.images) ? p.images : [];
    const images = rawImages
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && isAllowedImageSrc((item as Record<string, unknown>).src)))
      .slice(0, 64)
      .map((item) => ({
        src: item.src as string,
        name: typeof item.name === 'string' && item.name.trim() ? item.name.trim().slice(0, HTML_RENDER_MAX_TITLE_LENGTH) : 'Image',
      }));
    const list = images.length > 0 ? images : [{ src: p.src, name }];
    const idx = typeof p.index === 'number' && Number.isInteger(p.index) && p.index >= 0 && p.index < list.length ? p.index : 0;
    return { type: 'open-image', src: p.src, name, images: list, index: idx };
  }

  return null;
}
