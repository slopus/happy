import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { entered } from './recovery.mjs';
import { restart } from './offline.mjs';

async function waitFor(client, op, accept, timeout = 3500) {
  const end = performance.now() + timeout;
  do {
    const state = await client.command(op);
    if (accept(state)) return state;
    await delay(12);
  } while (performance.now() < end);
  assert.fail(`Expected ${op} state never arrived`);
}

function verifyWrites(studio, statuses, commits) {
  const { operations } = studio.metrics();
  assert.equal(operations.draft.requests, statuses.length);
  assert.equal(operations.draft.commits, commits);
  assert.equal(operations.draft.ordinaryTasks ?? 0, 0);
  for (const op of ['message', 'execution', 'unknown']) assert.equal(operations[op]?.requests ?? 0, 0, op);
  const replies = studio.timings().filter(t => t.op === 'draft').map(t => t.status);
  assert.deepEqual(replies, statuses);
  console.log(JSON.stringify({ draftResponses: replies, created: commits, ordinaryTasks: 0, sends: 0, executions: 0 }));
}

async function confirmed(client, operation, task) {
  const result = await waitFor(client, 'draft', d => d.phase === 'Confirmed');
  assert.equal(result.operation, operation);
  assert.equal(result.task_id, task.id);
  assert.equal(result.agent_id, task.agent.id);
  await client.committed();
}

export async function existingDraft({ studio, client }) {
  const [empty, filled] = studio.snapshot().tasks.filter(t => t.draft);
  assert.ok(empty.createdAt < filled.createdAt);
  const initial = studio.metrics().cursor;
  await client.committed();
  assert.equal(studio.metrics().operations.draft, undefined);
  const gate = studio.holdNext('draft');
  const op = await client.command('draftOpen');
  assert.ok(op > 0);
  try {
    await entered(gate, 'open empty draft');
    assert.equal(await client.command('draftOpen'), op);
    assert.equal((await client.command('draft')).phase, 'Pending');
    assert.equal(studio.metrics().operations.draft.requests, 1);
  } finally { gate.release(); }
  await confirmed(client, op, empty);
  assert.equal(studio.metrics().cursor, initial);
  studio.offline();
  await restart(client, studio);
  await confirmed(client, op, empty);
  verifyWrites(studio, [200], 0);
}

export async function newDraft({ studio, client }) {
  await client.committed();
  await client.command('pause');
  const op = await client.command('draftOpen');
  assert.ok(op > 0);
  await client.committed();
  assert.equal(studio.metrics().operations.draft, undefined);
  await restart(client, studio);
  const local = await client.command('draft');
  assert.equal(local.operation, op);
  assert.equal(local.phase, 'Pending');
  assert.equal(local.dormant, true);
  await client.command('resume');
  await client.until(s => s.phase === 'Ready' && s.activityCurrent, 'online, awaiting explicit activation');
  assert.equal(studio.metrics().operations.draft, undefined);
  assert.equal(await client.command('draftOpen'), op);
  await waitFor(client, 'draft', d => d.phase === 'Confirmed');
  const tasks = studio.snapshot().tasks.filter(t => t.draft);
  assert.equal(tasks.length, 1);
  await confirmed(client, op, tasks[0]);
  verifyWrites(studio, [201], 1);
}

export async function closeEarly({ studio, client }) {
  await client.committed();
  const gate = studio.holdNext('draft');
  const op = await client.command('draftOpen');
  try {
    await entered(gate, 'draft creation');
    await client.command('draftClose', op);
    await client.committed();
  } finally { gate.release(); }
  await client.until(s => s.cursor === studio.metrics().cursor && s.committed, 'draft creation events');
  assert.equal((await client.command('draft')).phase, 'Idle');
  const drafts = studio.snapshot().tasks.filter(t => t.draft);
  assert.equal(drafts.length, 2);
  const next = await client.command('draftOpen');
  assert.ok(next && next !== op);
  await confirmed(client, next, drafts[1]);
  const initial = studio.timings().find(t => t.op === 'draft');
  // Cancellation may reach the server on either side of releasing the prepared 201.
  assert.ok(initial.status === null || initial.status === 201);
  verifyWrites(studio, [initial.status, 200], 1);
}

export async function interruptedDraft({ studio, client }, afterHeaders = false) {
  await client.committed();
  studio.loseNextAck('draft', { afterHeaders });
  const start = performance.now();
  const op = await client.command('draftOpen');
  const elapsed = t => t == null ? null : Math.round(t - start);
  const phases = [];
  try {
    await waitFor(client, 'draft', d => {
      if (d.phase !== phases.at(-1)?.phase || d.dormant !== phases.at(-1)?.dormant) {
        phases.push({ phase: d.phase, dormant: d.dormant, ms: elapsed(performance.now()), sameOperation: d.operation === op });
      }
      return d.phase !== 'Pending' || d.dormant;
    }, 31500);
  } finally {
    const requests = studio.timings().filter(t => t.op === 'draft').map(t => ({ start: elapsed(t.startedMs),
      sent: elapsed(t.sentMs), done: elapsed(t.doneMs), status: t.status, lostAck: !!t.lostAck }));
    console.log(JSON.stringify({ interruptedDraft: phases, afterHeaders, requests, browserFetchMs: client.draftFetches?.().map(elapsed),
      storeHttp: client.draftFetches ? await client.command('draftTrace') : undefined,
      commits: studio.metrics().operations.draft?.commits, mutations: studio.metrics().endpoints['POST /v0/tasks']?.distinctMutations }));
  }
  await client.until(s => s.phase === 'Ready' && s.activityCurrent && s.committed, 'reconnect after draft creation');
  const tasks = studio.snapshot().tasks.filter(t => t.draft);
  assert.equal(tasks.length, 1);
  assert.ok(phases.every(p => p.sameOperation));
  const last = phases.at(-1);
  if (client.draftFetches) {
    assert.equal(client.draftFetches().length, 1, 'only one browser fetch before an explicit retry');
    assert.equal((await client.command('draftTrace')).length, 1, 'only one store request before an explicit retry');
  }
  if (last.phase === 'Confirmed') {
    // An unanswered POST on a reused Chromium connection can reach the
    // service twice under one fetch. Only an exact, successful replay counts.
    assert.ok(!afterHeaders && client.draftFetches);
    assert.equal((await client.command('draftTrace'))[0].status, 200);
  } else {
    assert.ok(last.phase === 'Failed' || (last.phase === 'Pending' && last.dormant));
    assert.equal(studio.metrics().operations.draft.requests, 1);
    assert.equal(await client.command('draftOpen'), op);
  }
  await confirmed(client, op, tasks[0]);
  verifyWrites(studio, [afterHeaders ? 201 : null, 200], 1);
  assert.equal(studio.metrics().operations.draft.lostAcks, 1);
  assert.equal(studio.metrics().endpoints['POST /v0/tasks'].distinctMutations, 1);
}

export async function teamDirectory({ client, studio }) {
  const calls = () => studio.metrics().operations.teams?.requests ?? 0;
  assert.equal(calls(), 0);
  assert.ok(await client.command('teamsAvailable'));
  studio.failNext('teams', 503);
  await client.command('teamsWatch', true);
  await waitFor(client, 'teamsFailed', Boolean);
  await client.command('teamsWatch', false);
  const gate = studio.holdNext('teams');
  try {
    await client.command('teamsWatch', true);
    await entered(gate, 'team directory');
    await client.command('teamsWatch', true);
    assert.equal(calls(), 2);
  } finally { gate.release(); }
  const teams = await waitFor(client, 'teams', t => t.length === 6);
  assert.deepEqual(teams[4].child_ids, [teams[5].id]);
  assert.equal(teams[4].member_count, 1);
  await client.command('teamsWatch', false);
  await client.command('teamsWatch', true);
  assert.equal(calls(), 2);
  await client.committed();
  studio.offline();
  await restart(client, studio);
  assert.deepEqual(await client.command('teams'), teams);
  assert.equal(calls(), 2);
}
