import * as React from 'react';
import {
  createHtmlRenderHeightFollower,
  createHtmlRenderThemeMessage,
  injectHtmlRenderBootstrap,
  readHtmlRenderHostMessage,
} from '@slopus/happy-wire';
import type { HtmlRenderFrameProps } from './HtmlRenderFrame.types';

const WEB_HTML_RENDER_CSP = [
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

export const HtmlRenderFrame = React.memo(function HtmlRenderFrameWeb({
  html,
  title,
  theme,
  height,
  fullscreen = false,
  onContentHeight,
  onOpenLink,
  onOpenImage,
}: HtmlRenderFrameProps) {
  const frameRef = React.useRef<HTMLIFrameElement>(null);
  const followHeightRef = React.useRef<ReturnType<typeof createHtmlRenderHeightFollower> | null>(null);
  if (!followHeightRef.current) {
    followHeightRef.current = createHtmlRenderHeightFollower();
  }

  const callbacksRef = React.useRef({ onContentHeight, onOpenLink, onOpenImage });
  callbacksRef.current = { onContentHeight, onOpenLink, onOpenImage };

  // Keep srcDoc stable across live theme switches so interactive state (tabs, forms, filters)
  // inside the iframe is preserved; live theme updates flow via postMessage below.
  const initialThemeRef = React.useRef(theme);
  const srcDoc = React.useMemo(
    () =>
      injectHtmlRenderBootstrap(html, {
        theme: initialThemeRef.current,
        csp: WEB_HTML_RENDER_CSP,
      }),
    [html],
  );

  const postTheme = React.useCallback(() => {
    const win = frameRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(createHtmlRenderThemeMessage(theme), '*');
  }, [theme]);

  React.useEffect(() => {
    postTheme();
  }, [postTheme]);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleMessage = (event: MessageEvent) => {
      const target = frameRef.current?.contentWindow;
      if (!target || event.source !== target) return;
      const parsed = readHtmlRenderHostMessage(event.data);
      if (!parsed) return;
      if (parsed.type === 'size-changed') {
        const nextHeight = followHeightRef.current!(parsed.height, Date.now());
        callbacksRef.current.onContentHeight?.(nextHeight);
      } else if (parsed.type === 'open-link') {
        callbacksRef.current.onOpenLink?.(parsed.url);
      } else if (parsed.type === 'open-image') {
        callbacksRef.current.onOpenImage?.(parsed);
      } else if (parsed.type === 'user-scroll' && !fullscreen) {
        const frameEl = frameRef.current;
        if (frameEl && typeof WheelEvent === 'function') {
          frameEl.dispatchEvent(
            new WheelEvent('wheel', {
              deltaY: parsed.deltaY,
              deltaX: parsed.deltaX,
              bubbles: true,
              cancelable: false,
            }),
          );
        }
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [fullscreen]);

  return React.createElement('iframe', {
    ref: frameRef,
    title,
    srcDoc,
    // Opaque origin sandbox: interactive scripts/forms work; host cookies/storage/API, popups, downloads, and top navigation remain blocked.
    sandbox: 'allow-scripts allow-forms',
    scrolling: fullscreen ? 'yes' : 'no',
    allow: "camera 'none'; microphone 'none'; geolocation 'none'",
    referrerPolicy: 'no-referrer',
    onLoad: postTheme,
    'data-testid': fullscreen ? 'html-render-frame-fullscreen' : 'html-render-frame',
    style: {
      display: 'block',
      width: '100%',
      height: fullscreen ? '100%' : `${height}px`,
      border: 0,
      backgroundColor: 'transparent',
      colorScheme: theme.appearance,
    },
  });
});
