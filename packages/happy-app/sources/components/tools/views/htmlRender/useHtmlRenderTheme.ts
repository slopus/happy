import * as React from 'react';
import Color from 'color';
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

function safeColor(value: string | undefined, fallback: string) {
  try {
    if (value) return Color(value);
  } catch {
    // Fall back to a guaranteed parseable theme color.
  }
  return Color(fallback);
}

function pickContrastForeground(
  background: string,
  darkCandidate: string,
  lightCandidate = '#FFFFFF',
): string {
  const bg = safeColor(background, '#18171C');
  const dark = safeColor(darkCandidate, '#111827');
  const deepDark = Color('#111827');
  const light = safeColor(lightCandidate, '#FFFFFF');
  const lightContrast = bg.contrast(light);
  const darkContrast = bg.contrast(dark);
  if (lightContrast >= 4.5 && lightContrast >= darkContrast) {
    return light.hex();
  }
  if (darkContrast >= 4.5) {
    return dark.hex();
  }
  if (lightContrast >= 4.0) {
    return light.hex();
  }
  const deepDarkContrast = bg.contrast(deepDark);
  if (deepDarkContrast >= lightContrast && deepDarkContrast >= darkContrast) {
    return deepDark.hex();
  }
  return darkContrast > lightContrast ? dark.hex() : light.hex();
}

/**
 * Derive `--accent` as a subtle primary-tinted surface over the card surface so it stays
 * distinct from both `--card` and `--muted` while keeping both `--accent-foreground`
 * (`colors.text`) and `--primary` text legible on top of it across all light, dark, and
 * custom photo themes.
 */
function buildAccentSurface(
  surface: string,
  primary: string,
  appearance: 'light' | 'dark',
): string {
  const isDark = appearance === 'dark';
  const base = safeColor(surface, isDark ? '#212026' : '#FFFFFF');
  const tint = safeColor(primary, isDark ? '#60A5FA' : '#3E84B0');
  let accent = base.mix(tint, isDark ? 0.16 : 0.12);
  if (isDark && base.contrast(tint) >= 4.0) {
    for (let step = 0; step < 4 && accent.contrast(tint) < 3.8; step++) {
      accent = accent.mix(base, 0.2);
    }
  }
  return accent.hex();
}

export function buildPawsHtmlRenderTheme(theme: ReturnType<typeof useUnistyles>['theme']): HtmlRenderTheme {
  const appearance: 'light' | 'dark' = theme.dark ? 'dark' : 'light';
  const colors = theme.colors;
  const chart = CHART_PALETTE[appearance];
  const primary = colors.textLink || colors.fab.background;
  const darkInk = appearance === 'dark' ? colors.groupped.background : colors.text;
  const lightInk = appearance === 'dark' ? colors.text : '#FFFFFF';
  const primaryForeground = pickContrastForeground(primary, darkInk, '#FFFFFF');
  const accent = buildAccentSurface(colors.surface, primary, appearance);
  const accentForeground = pickContrastForeground(accent, darkInk, lightInk);
  const warning = appearance === 'dark' ? '#FBBF24' : '#D97706';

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
      '--primary-foreground': primaryForeground,
      '--accent': accent,
      '--accent-foreground': accentForeground,
      '--destructive': colors.textDestructive,
      '--destructive-foreground': pickContrastForeground(colors.textDestructive, darkInk, '#FFFFFF'),
      '--warning': warning,
      '--warning-foreground': pickContrastForeground(warning, darkInk, '#FFFFFF'),
      '--success': colors.success,
      '--success-foreground': pickContrastForeground(colors.success, darkInk, '#FFFFFF'),
      '--info': primary,
      '--info-foreground': primaryForeground,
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
