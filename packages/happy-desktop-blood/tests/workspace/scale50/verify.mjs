import assert from 'node:assert/strict';
import { request, signInAccount } from '../../auth/fixtures/sign-in.mjs';
import { sizes, checkRows } from './expect.mjs';
import { account, servers } from './manifest.mjs';
import { startScale } from './service.mjs';

async function json(cloud, path, options) {
  const reply = await request(cloud, path, { signal: AbortSignal.timeout(15000), ...options });
  assert.equal(reply.status, 200, `GET or POST ${path.split('?')[0]}`);
  const text = await reply.text();
  return { data: JSON.parse(text), bytes: Buffer.byteLength(text) };
}

async function verify(cloud, token, server) {
  const { data: grant } = await json(cloud, `/v1/servers/${server.serverId}/token`, { method: 'POST', token });
  const auth = { token: grant.access_token, headers: { 'X-Happy-Image-Refs': '1' } };
  const root = `/s/${server.key}/v0`;
  const { data: snapshot, bytes } = await json(cloud, `${root}/bootstrap/desktop?view=sidebar`, auth);
  assert.equal(snapshot.profile.userId, server.userId);
  assert.equal(snapshot.health.instanceId, server.instanceId);
  assert.equal(snapshot.health.capabilities.sidebarLayout, true);
  assert.equal(snapshot.taskScope, 'sidebar');
  assert(bytes <= 16 * 1024 * 1024, 'sidebar exceeds the client HTTP limit');
  const rows = snapshot.tasks.map(t => ({ taskId: t.id, agentId: t.agent.id, title: t.name }));
  const last = checkRows(server.number, rows);
  assert.equal(snapshot.taskMemberships.length, rows.length);
  const placements = new Set(snapshot.sidebar.entries.map(entry => entry.item));
  for (const row of rows) assert(placements.has(`task:${row.taskId}`), 'missing active task placement');
  const q = last.title.split(' · ').at(-1);
  const search = async q => (await json(cloud, `${root}/search`, {
    ...auth, json: { q, types: ['task'], limit: 50 },
  })).data.results;
  const hits = await search(q);
  assert.equal(hits.length, 1, 'final task must be uniquely reachable');
  assert.equal(hits[0].taskId, last.taskId);
  assert.equal(hits[0].agentId, last.agentId);
  const other = servers[server.number % servers.length];
  const wrong = await request(cloud, `/s/${other.key}/v0/bootstrap/desktop?view=sidebar`, auth);
  assert([401, 403].includes(wrong.status), 'grant accepted by another server');
  await wrong.body?.cancel();
  assert.equal((await search(`S${String(other.number).padStart(2, '0')}T`)).length, 0, 'foreign search result');
  return { key: server.key, count: rows.length, bytes, last, crossServerStatus: wrong.status };
}

const service = await startScale();
try {
  const { cloud } = service;
  const { access_token: token } = await signInAccount(cloud);
  const { data: directory } = await json(cloud, '/v1/servers', { token });
  assert.equal(directory.account.id, account.accountId);
  assert.equal(directory.servers.length, sizes.length);
  const observed = [];
  for (const server of servers) {
    const record = directory.servers.find(record => record.id === server.serverId);
    assert.equal(record?.name, server.key);
    assert.equal(record.displayName, server.name);
    observed.push(await verify(cloud, token, server));
  }
  assert.deepEqual(observed.map(item => item.count), sizes);
  const sessions = observed.reduce((sum, item) => sum + item.count, 0);
  assert.equal(sessions, 100000);
  console.log(JSON.stringify({ servers: observed.length, sessions, observed }));
} finally {
  await service.close();
}
