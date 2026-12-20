import * as React from 'react';
import { View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import {
  createHtmlRenderHeightFollower,
  createHtmlRenderThemeMessage,
  injectHtmlRenderBootstrap,
  readHtmlRenderHostMessage,
} from '@slopus/happy-wire';
import type { HtmlRenderFrameProps } from './HtmlRenderFrame.types';

const NATIVE_HTML_RENDER_CSP = [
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

export const HtmlRenderFrame = React.memo(function HtmlRenderFrameNative({
  html,
  title,
  theme,
  height,
  fullscreen = false,
  onContentHeight,
  onOpenLink,
  onOpenImage,
  onLoadError,
}: HtmlRenderFrameProps) {
  const webViewRef = React.useRef<WebView>(null);
  const crashesRef = React.useRef(0);
  const [generation, setGeneration] = React.useState(0);
  const followHeightRef = React.useRef<ReturnType<typeof createHtmlRenderHeightFollower> | null>(null);
  if (!followHeightRef.current) {
    followHeightRef.current = createHtmlRenderHeightFollower();
  }

  const initialThemeRef = React.useRef(theme);
  const preparedHtml = React.useMemo(
    () =>
      injectHtmlRenderBootstrap(html, {
        theme: initialThemeRef.current,
        csp: NATIVE_HTML_RENDER_CSP,
      }),
    [html],
  );

  const postTheme = React.useCallback(() => {
    const payload = JSON.stringify(createHtmlRenderThemeMessage(theme));
    webViewRef.current?.injectJavaScript(`window.postMessage(${JSON.stringify(payload)}, "*"); true;`);
  }, [theme]);

  React.useEffect(() => {
    postTheme();
  }, [postTheme]);

  const handleMessage = React.useCallback(
    (event: WebViewMessageEvent) => {
      const parsed = readHtmlRenderHostMessage(event.nativeEvent.data);
      if (!parsed) return;
      if (parsed.type === 'size-changed') {
        const nextHeight = followHeightRef.current!(parsed.height, Date.now());
        onContentHeight?.(nextHeight);
      } else if (parsed.type === 'open-link') {
        onOpenLink?.(parsed.url);
      } else if (parsed.type === 'open-image') {
        onOpenImage?.(parsed);
      }
    },
    [onContentHeight, onOpenLink, onOpenImage],
  );

  const handleProcessCrash = React.useCallback(() => {
    crashesRef.current += 1;
    if (crashesRef.current > 1) {
      onLoadError?.();
      return;
    }
    setGeneration((value) => value + 1);
  }, [onLoadError]);

  return (
    <View style={fullscreen ? { flex: 1 } : { height, width: '100%' }}>
      <WebView
        key={generation}
        ref={webViewRef}
        source={{ html: preparedHtml, baseUrl: 'about:blank' }}
        originWhitelist={['about:blank', 'data:*']}
        accessibilityLabel={title}
        style={{ flex: 1, backgroundColor: 'transparent' }}
        javaScriptEnabled
        domStorageEnabled={false}
        allowsInlineMediaPlayback
        scrollEnabled={fullscreen}
        nestedScrollEnabled={fullscreen}
        bounces={fullscreen}
        showsVerticalScrollIndicator={fullscreen}
        showsHorizontalScrollIndicator={fullscreen}
        overScrollMode={fullscreen ? 'always' : 'never'}
        onLoadEnd={postTheme}
        onMessage={handleMessage}
        onShouldStartLoadWithRequest={(request) => {
          const url = request.url || '';
          if (url === 'about:blank' || url.startsWith('data:')) return true;
          if (/^https?:\/\//i.test(url)) {
            onOpenLink?.(url);
          }
          return false;
        }}
        onContentProcessDidTerminate={handleProcessCrash}
        onRenderProcessGone={handleProcessCrash}
        onError={() => onLoadError?.()}
      />
    </View>
  );
});
