import * as React from 'react';
import { Platform } from 'react-native';
import { useUnistyles } from 'react-native-unistyles';
import type { HtmlRenderTheme } from '@slopus/happy-wire';

const CHART_PALETTE = {
  light: ['#0D9488', '#D97706', '#9333EA', '#E11D48', '#65A30D'],
  dark: ['#2DD4BF', '#FBBF24', '#C084FC', '#FB7185', '#A3E635'],
} as const;

const SANS_STACK =
  Platform.OS === 'web'
    ? '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif'
    : 'System, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
const MONO_STACK = '"SF Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace';

export function buildPawsHtmlRenderTheme(theme: ReturnType<typeof useUnistyles>['theme']): HtmlRenderTheme {
  const appearance: 'light' | 'dark' = theme.dark ? 'dark' : 'light';
  const colors = theme.colors;
  const chart = CHART_PALETTE[appearance];
  const primary = colors.textLink || colors.fab.background;
  const accent = colors.fab.background || colors.textLink;

  return {
    appearance,
    variables: {
      '--background': colors.groupped.background,
      '--foreground': colors.text,
      '--muted': colors.surfaceHighest,
      '--muted-foreground': colors.textSecondary,
      '--card': colors.surface,
      '--card-foreground': colors.text,
      '--secondary': colors.surfaceHigh,
      '--secondary-foreground': colors.text,
      '--border': colors.divider,
      '--primary': primary,
      '--primary-foreground': '#FFFFFF',
      '--accent': accent,
      '--accent-foreground': colors.fab.icon,
      '--destructive': colors.textDestructive,
      '--destructive-foreground': '#FFFFFF',
      '--warning': appearance === 'dark' ? '#FBBF24' : '#D97706',
      '--warning-foreground': appearance === 'dark' ? '#18171C' : '#FFFFFF',
      '--success': colors.success,
      '--success-foreground': appearance === 'dark' ? '#18171C' : '#FFFFFF',
      '--info': primary,
      '--info-foreground': '#FFFFFF',
      '--code-background': colors.surfaceHigh,
      '--code-foreground': colors.text,
      '--chart-1': primary,
      '--chart-2': chart[0],
      '--chart-3': chart[1],
      '--chart-4': chart[2],
      '--chart-5': chart[3],
      '--chart-6': chart[4],
      '--radius': `${theme.borderRadius.lg}px`,
      '--font-sans': SANS_STACK,
      '--font-mono': MONO_STACK,
    },
  };
}

export function useHtmlRenderTheme(): HtmlRenderTheme {
  const { theme } = useUnistyles();
  return React.useMemo(() => buildPawsHtmlRenderTheme(theme), [theme]);
}
