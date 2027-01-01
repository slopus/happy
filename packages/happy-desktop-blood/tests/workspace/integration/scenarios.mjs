import assert from 'node:assert/strict';
import { runStore } from './run.mjs';
import { delayed } from './delayed.mjs';
import { recovery, search, verifyProjection } from './recovery.mjs';
import { sessions, settings } from './sessions.mjs';

await delayed();
console.log('Wasm delayed delivery and catch-up bounds passed');
for (const target of ['mac', 'web']) {
  await runStore({ target, rows: 80, extraMentions: 5, mentionPageSize: 2 }, async bundle => {
    await search(bundle);
    const checks = await recovery(bundle);
    console.log(JSON.stringify({ target, checks, host: await bundle.client.metrics() }));
  });
  await runStore({ target, multiSpace: true, settings: { 'ui.theme': 'dark' } }, async bundle => {
    await settings(bundle);
    await sessions(bundle, target);
    console.log(`${target} settings, profile restore, session and sign-out checks passed`);
  });
}
for (const initial of ['Orbit', 'Harbor']) {
  await runStore({ target: 'web', initial }, async ({ client, fixture }) => {
    const state = await client.state();
    assert.equal(state.account, initial === 'Orbit' ? 'Avery Chen' : 'Mina Park');
    assert.equal(state.server, initial);
    verifyProjection(await client.projection(), fixture.server(initial));
  });
}
console.log('Hosted Orbit and Harbor projections passed');
