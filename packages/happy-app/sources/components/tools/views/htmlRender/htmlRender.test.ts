import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  Platform: {
    OS: 'web',
    select: (obj: Record<string, unknown>) => obj.web ?? obj.default,
  },
}));
vi.mock('react-native-unistyles', () => ({
  useUnistyles: () => ({ theme: {} }),
}));
vi.mock('@/components/tools/knownTools', () => ({
  knownTools: {},
}));
vi.mock('@/text', () => ({
  t: (key: string) => key,
}));

import Color from 'color';
import { lightTheme, darkTheme } from '@/theme';
import { appThemes } from '@/themePacks';
import { normalizeRawMessage } from '@/sync/typesRaw';
import { groupMessagesForDisplay } from '@/hooks/useGroupedMessages';
import type { Message } from '@/sync/typesMessage';
import { buildPawsHtmlRenderTheme } from './useHtmlRenderTheme';

describe('Paws html-render theme mapping', () => {
  it('maps light, dark, and non-default dark theme packs without leaking default warm colors', () => {
    const light = buildPawsHtmlRenderTheme(lightTheme);
    const dark = buildPawsHtmlRenderTheme(darkTheme);
    const ginghamDark = buildPawsHtmlRenderTheme(appThemes.ginghamDark);
    const meadowSkyDark = buildPawsHtmlRenderTheme(appThemes.meadowSkyDark);

    expect(light.appearance).toBe('light');
    expect(light.variables['--foreground']).toBe(lightTheme.colors.text);
    expect(light.variables['--card']).toBe(lightTheme.colors.surface);

    expect(dark.appearance).toBe('dark');
    expect(dark.variables['--foreground']).toBe(darkTheme.colors.text);
    expect(dark.variables['--card']).toBe(darkTheme.colors.surface);

    expect(ginghamDark.appearance).toBe('dark');
    expect(ginghamDark.variables['--background']).toBe(appThemes.ginghamDark.colors.groupped.background);
    expect(ginghamDark.variables['--foreground']).toBe(appThemes.ginghamDark.colors.text);
    expect(ginghamDark.variables['--card']).toBe(appThemes.ginghamDark.colors.surface);
    expect(ginghamDark.variables['--card']).not.toBe(lightTheme.colors.surface);
    expect(ginghamDark.variables['--accent']).not.toBe(dark.variables['--accent']);

    expect(meadowSkyDark.appearance).toBe('dark');
    // Never map --accent to solid olive fab.background (#718636), which broke contrast with --primary text.
    expect(meadowSkyDark.variables['--accent']?.toUpperCase()).not.toBe(
      appThemes.meadowSkyDark.colors.fab.background.toUpperCase(),
    );
    expect(meadowSkyDark.variables['--primary-foreground']).not.toBe('#FFFFFF');
  });

  it('maintains readable --accent and --primary-foreground contrast across all theme packs and photo skins', () => {
    const allThemes = [
      ['lightTheme', lightTheme],
      ['darkTheme', darkTheme],
      ...Object.entries(appThemes),
    ] as const;

    for (const [name, sourceTheme] of allThemes) {
      const mapped = buildPawsHtmlRenderTheme(sourceTheme);
      const vars = mapped.variables;
      const accent = Color(vars['--accent']!);
      const accentFg = Color(vars['--accent-foreground']!);
      const primary = Color(vars['--primary']!);
      const primaryFg = Color(vars['--primary-foreground']!);

      // --accent must stay distinct from both card surface and muted surface.
      expect(vars['--accent']?.toUpperCase(), `${name} --accent vs --card`).not.toBe(
        vars['--card']?.toUpperCase(),
      );
      expect(vars['--accent']?.toUpperCase(), `${name} --accent vs --muted`).not.toBe(
        vars['--muted']?.toUpperCase(),
      );

      // Standard --accent / --accent-foreground pairing (e.g. badges, avatars, highlighted controls).
      expect(accent.contrast(accentFg), `${name} --accent-foreground on --accent`).toBeGreaterThanOrEqual(7);

      // Common LLM pattern: color: var(--primary) on background: var(--accent).
      const minPrimaryOnAccent = mapped.appearance === 'dark' ? 3.8 : 3.0;
      expect(accent.contrast(primary), `${name} --primary on --accent`).toBeGreaterThanOrEqual(minPrimaryOnAccent);

      // Active pills/tabs: color: var(--primary-foreground) on background: var(--primary).
      const minPrimaryFg = mapped.appearance === 'dark' ? 5.0 : 4.0;
      expect(primary.contrast(primaryFg), `${name} --primary-foreground on --primary`).toBeGreaterThanOrEqual(
        minPrimaryFg,
      );
    }
  });
});

describe('Paws html-render normalization & timeline placement', () => {
  it('normalizes agent html-render session envelopes without requiring a turn id', () => {
    const normalized = normalizeRawMessage('msg-hr-1', null, 1700000000000, {
      role: 'session',
      content: {
        id: 'env-hr-1',
        time: 1700000000000,
        role: 'agent',
        ev: {
          t: 'html-render',
          htmlRender: {
            version: 1,
            id: 'hr-uuid-1',
            ref: 'att-ref-1',
            title: 'Interactive Pipeline Overview',
            height: 540,
            heights: [
              [375, 760],
              [728, 540],
            ],
            size: 8192,
            encrypted: true,
          },
        },
      },
    } as any);

    expect(normalized).not.toBeNull();
    expect(normalized?.role).toBe('agent');
    if (normalized && Array.isArray(normalized.content)) {
      const toolCall = normalized.content[0];
      expect(toolCall?.type).toBe('tool-call');
      if (toolCall?.type === 'tool-call') {
        expect(toolCall.name).toBe('html-render');
        expect(toolCall.input).toMatchObject({
          id: 'hr-uuid-1',
          ref: 'att-ref-1',
          title: 'Interactive Pipeline Overview',
          height: 540,
        });
      }
    }
  });

  it('keeps html-render unfolded between the collapsed work strip and final reply', () => {
    // Messages are newest-first (inverted FlatList order).
    const messages: Message[] = [
      {
        kind: 'agent-text',
        id: 'final-reply',
        localId: null,
        createdAt: 4000,
        text: 'Summary: all four pipeline stages and latency bars are ready above.',
      },
      {
        kind: 'tool-call',
        id: 'html-render-msg',
        localId: null,
        createdAt: 3000,
        tool: {
          callId: 'html-render-hr-1',
          name: 'html-render',
          state: 'completed',
          input: {
            version: 1,
            id: 'hr-1',
            ref: 'att-1',
            title: 'Pipeline Overview',
            height: 520,
            size: 4096,
            encrypted: true,
          },
          createdAt: 3000,
          startedAt: 3000,
          completedAt: 3000,
          description: null,
        },
        children: [],
      },
      {
        kind: 'tool-call',
        id: 'mcp-render-call',
        localId: null,
        createdAt: 2500,
        tool: {
          callId: 'call-mcp-render',
          name: 'mcp__happy__html_render',
          state: 'completed',
          input: { title: 'Pipeline Overview', height: 520 },
          createdAt: 2500,
          startedAt: 2500,
          completedAt: 2600,
          description: null,
        },
        children: [],
      },
      {
        kind: 'tool-call',
        id: 'read-call',
        localId: null,
        createdAt: 2000,
        tool: {
          callId: 'call-read',
          name: 'Read',
          state: 'completed',
          input: { file_path: '/tmp/a.ts' },
          createdAt: 2000,
          startedAt: 2000,
          completedAt: 2100,
          description: null,
        },
        children: [],
      },
      {
        kind: 'user-text',
        id: 'user-1',
        localId: null,
        createdAt: 1000,
        text: 'Show an interactive release pipeline overview',
      },
    ];

    const grouped = groupMessagesForDisplay(messages, true, { currentTurnActive: false });
    // Newest-first order:
    // 0: final-reply
    // 1: html-render-msg (unfolded standalone message right above final reply!)
    // 2: agent-work-group (Read + mcp__happy__html_render folded together)
    // 3: user-1
    expect(grouped.map((item) => item.type)).toEqual([
      'message',
      'message',
      'agent-work-group',
      'message',
    ]);
    expect(grouped[0].type === 'message' && grouped[0].message.id).toBe('final-reply');
    expect(grouped[1].type === 'message' && grouped[1].message.id).toBe('html-render-msg');
    expect(grouped[3].type === 'message' && grouped[3].message.id).toBe('user-1');
  });
});
