import type { HtmlRenderTheme } from '@slopus/happy-wire';

export type HtmlRenderFrameProps = {
  html: string;
  title: string;
  theme: HtmlRenderTheme;
  height: number;
  fullscreen?: boolean;
  onContentHeight?: (height: number) => void;
  onOpenLink?: (url: string) => void;
  onOpenImage?: (payload: {
    src: string;
    name: string;
    images: ReadonlyArray<{ readonly src: string; readonly name: string }>;
    index: number;
  }) => void;
  onLoadError?: () => void;
};
