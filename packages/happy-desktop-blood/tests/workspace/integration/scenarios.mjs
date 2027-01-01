import assert from 'node:assert/strict';
import test from 'node:test';
import { runStore } from './run.mjs';
import { delayed } from './delayed.mjs';
import { recovery, search, verifyProjection } from './recovery.mjs';
import { continuity, devices, preload, profile, sessions, settings, sharedOrigin } from './sessions.mjs';
import { conditionalProfile, stoppedActivity, targetedPictures, legacyPage } from './changes.mjs';
import { lineRestore, staleLines, readMatrix, pendingProof } from './hierarchy.mjs';
import { closeEarly, existingDraft, newDraft, interruptedDraft, teamDirectory } from './drafts.mjs';
import { portraits, revoked } from './access.mjs';
import { interrupted, placements } from './placements.mjs';
import { checkpoint, journal, remoteChanges, switches } from './offline.mjs';

// Await each test. Native and browser fixtures must never overlap.
await test('Wasm delayed delivery, early wake and catch-up bounds', delayed);
for (const target of ['mac', 'web']) {
  const run = (label, options, scenario) => test(`${target} ${label}`, () => runStore({ target, ...options }, scenario));
  const saved = { settings: { 'ui.theme': 'dark' } };
  const tall = { tall: true, visibleLines: true };
  await run('empty draft reuse and local reopen', { drafts: 'both' }, existingDraft);
  await run('new draft creation and dormant restart', { drafts: 'none' }, newDraft);
  await run('closing a new draft before its created response', { drafts: 'nonempty' }, closeEarly);
  await run('lost draft acknowledgment keeps one operation', { drafts: 'none' }, interruptedDraft);
  await run('partial draft acknowledgment requires explicit retry', { drafts: 'none' }, bundle => interruptedDraft(bundle, true));
  await run('team directory reads only while watched', {}, teamDirectory);
  await run('checkout totals and offline deletion', tall, lineRestore);
  await run('deleted checkout before delayed batch', { ...tall, holdRepositories: true }, staleLines);
  await run('independent task, mention and channel marks', { readMatrix: true }, readMatrix);
  await run('authorize one pending edit after catch-up', saved, pendingProof);
  for (const mismatch of ['health', 'profile']) {
    await run(`suppress pending edit after ${mismatch} mismatch`, saved, bundle => pendingProof(bundle, mismatch));
  }
  await run('conditional profile edit and local shimmer', saved, conditionalProfile);
  await run('running child finishes offline before stale delivery', { multiOwner: true }, stoppedActivity);
  await run('visible and last picture in a 5,000-task server', { rows: 5000, taskPictures: { Studio: [6, 5000] } }, targetedPictures);
  await run('legacy page and distinct same-name items', { pipelines: true }, legacyPage);
  await run('legacy page with live links offered', { pipelines: true, linksEnabled: true }, legacyPage);
  await run('local restore and suppression of remote search', { ...saved, rows: 1000 }, checkpoint);
  await run('pending settings, status and pin', saved, journal);
  await run('conflicting and unrelated edits', saved, remoteChanges);
  if (target === 'mac') await run('saved server switching without network', saved, switches);
  await run('sections, groups and restored order', { populated: true }, placements);
  await run('refused drop and lost acknowledgment', { populated: true }, interrupted);
  await run('revocation and delayed callback', saved, revoked);
  await run('stored owner, task art and nested branch', { multiOwner: true }, portraits);
  const paged = { rows: 80, extraMentions: 5, mentionPageSize: 2 };
  await run('search, streaming and reconciliation', paged, async bundle => {
    await search(bundle);
    const checks = await recovery(bundle);
    console.log(JSON.stringify({ target, checks, host: await bundle.client.metrics() }));
  });
  await run('first restore, late mentions and devices', {
    ...paged, multiSpace: true, holdInitialMentions: true, settings: { 'ui.theme': 'dark', 'sidebar.hideSubtasks': true },
  }, async bundle => {
    await preload(bundle);
    await devices(bundle);
  });
  await run('settings, session changes and sign-out', {
    multiSpace: true, settings: { 'ui.theme': 'dark' },
  }, async bundle => {
    await settings(bundle);
    await sessions(bundle, target);
  });
  await run('server picture and profile status', { avatars: true }, profile);
  await run('server and member continuity', {}, continuity);
}
for (const initial of ['Orbit', 'Harbor']) {
  await test(`hosted ${initial} projection`, () => runStore({ target: 'web', initial }, async ({ client, fixture }) => {
    const state = await client.state();
    assert.equal(state.account, initial === 'Orbit' ? 'Avery Chen' : 'Mina Park');
    assert.equal(state.server, initial.toLowerCase());
    verifyProjection(await client.projection(), fixture.server(initial));
  }));
}
await test('hosted Studio same-origin account change', () => runStore({
  target: 'web', sharedStudio: true, settings: { 'ui.theme': 'dark' },
}, sharedOrigin));
