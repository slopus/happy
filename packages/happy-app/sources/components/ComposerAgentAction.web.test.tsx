import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ComposerAgentAction, getComposerAgentActionStyle } from './ComposerAgentAction.web';
describe('Web new-session action', () => {
 it('uses the supplied theme foreground and retains reversible animation and reduced motion', () => { const html=renderToStaticMarkup(<ComposerAgentAction agent="antigravity" color="var(--composer-ink)" label="新建会话" fallback={<span>arrow</span>}/>);expect(html).toContain('新建会话');expect(html).toContain('arrow');expect(html).toContain('var(--composer-ink)');expect(html).toContain('prefers-reduced-motion'); });
 it('inherits active and disabled theme backgrounds for every agent', () => {
  for (const agent of ['claude', 'codex', 'opencode', 'antigravity']) {
   const style=getComposerAgentActionStyle(agent) as Record<string,unknown>;
   expect(style).toMatchObject({width:110,borderRadius:11});expect(style.backgroundColor).toBeUndefined();
  }
  expect(getComposerAgentActionStyle(null)).toMatchObject({width:32,borderRadius:16});expect(getComposerAgentActionStyle(undefined)).toBeUndefined();
 });
});
