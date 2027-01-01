import assert from 'node:assert/strict';
import test from 'node:test';
import { runStore } from './run.mjs';
import { delayed } from './delayed.mjs';
import { recovery, search, verifyProjection } from './recovery.mjs';
import { continuity, devices, preload, profile, sessions, settings, sharedOrigin } from './sessions.mjs';

// Await each test. Native and browser fixtures must never overlap.
await test('Wasm delayed delivery, early wake and catch-up bounds', delayed);
for (const target of ['mac', 'web']) {
  const run = (label, options, scenario) => test(`${target} ${label}`, () => runStore({ target, ...options }, scenario));
  const paged = { rows: 80, extraMentions: 5, mentionPageSize: 2 };
  await run('search, streaming and reconciliation', paged, async bundle => {
    await search(bundle);
    const checks = await recovery(bundle);
    console.log(JSON.stringify({ target, checks, host: await bundle.client.metrics() }));
  });
  await run('first restore, late mentions and devices', {
    ...paged, multiSpace: true, settings: { 'ui.theme': 'dark', 'sidebar.hideSubtasks': true },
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
    assert.equal(state.server, initial);
    verifyProjection(await client.projection(), fixture.server(initial));
  }));
}
await test('hosted Studio same-origin account change', () => runStore({
  target: 'web', sharedStudio: true, settings: { 'ui.theme': 'dark' },
}, sharedOrigin));
