import { authority, createModel, cursor, envelope, scopes } from './model.mjs';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
export { cursor, envelope, scopes };

const routes = new Map([
  ['GET /v0/health', 'health'],
  ['GET /v0/teams', 'teams'],
  ['GET /v0/repositories', 'repositoryList'],
  ['GET /v0/skills', 'skills'],
  ['POST /v0/tasks', 'draft'],
  ['GET /v0/config', 'config'],
  ['GET /v0/sidebar', 'sidebar'],
  ['POST /v0/sidebar/entries/move', 'layout'],
  ['POST /v0/sidebar/entries/remove', 'layout'],
  ['GET /v0/node/avatar', 'avatar'],
  ['GET /v0/bootstrap/desktop', 'bootstrap'],
  ['GET /v0/conversation-reads', 'mentions'],
  ['GET /v0/events/stream', 'stream'],
  ['GET /v0/events', 'events'],
  ['GET /v0/me/devices', 'devices'],
  ['GET /v0/tasks/repositories', 'repositories'],
  ['GET /v0/quests', 'quests'],
  ['GET /v0/quests/a10000000000000000000002', 'quest'],
  ['GET /v0/quest-nodes/a10000000000000000000002', 'questNode'],
  ['GET /v0/profile', 'profile'],
  ['PATCH /v0/profile', 'profileWrite'],
  ['PUT /v0/profile/status', 'status'],
  ['DELETE /v0/profile/status', 'status'],
  ['POST /v0/search', 'search'],
  ...['sidebar.hideSubtasks', 'tasks.autoJoin', 'surfaces.autoJoin', 'receipts.send', 'ui.theme', 'ui.theme.overrides']
    .map(key => [`PUT /v0/user-settings/${key}`, 'write']),
]);

function frame(event) {
  return `id: ${event.cursor}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

// Tests in the repo and the portable QA harness have different relative paths.
function imageAsset(key) {
  const folder = ['../../auth/fixtures/avatars/', '../auth/avatars/']
    .map(path => new URL(path, import.meta.url)).find(dir => existsSync(new URL('metadata.json', dir)));
  if (!folder) throw Error('Copy the matching synthetic auth avatar directory');
  const { thumbhash } = JSON.parse(readFileSync(new URL('metadata.json', folder), 'utf8'))[key];
  return { meta: { kind: 'image', source: 'user', thumbhash }, bytes: readFileSync(new URL(`${key}.png`, folder)) };
}

function createServer(name, options, pause) {
  // Build only the selected server. A clean scale model can be discarded after switching.
  let materialized;
  const owners = options.multiOwner && name === 'Studio';
  const targets = new Set(options.taskPictures?.[name] ?? []);
  if (owners) targets.add(6);
  if (targets.size > 32 || [...targets].some(n => !Number.isInteger(n) || n < 1 || n > 10000)) {
    throw Error('Expected up to 32 one-based picture ordinals per server');
  }
  const pictures = new Map();
  const pictureIds = new Map();
  function seedPicture(task, ordinal) {
    if (!targets.has(ordinal)) return;
    const image = imageAsset('orbit');
    pictureIds.set(ordinal, task.id);
    pictures.set(task.id, image);
    task.avatar = image.meta;
  }
  function model() {
    if (!materialized) {
      if (options.tenant) {
        pause.cool?.();
        pause.cool = () => { if (sequence === 10) materialized = undefined; };
      }
      materialized = createModel(name, targets.size ? { ...options, seedPicture } : options);
    }
    return materialized;
  }
  const endpoints = {};
  const operations = {};
  const responses = new Set();
  const lostAcks = new Map();
  const mutations = new Map();
  const creations = new Map();
  let disconnected = false;
  const streams = new Set();
  const stamps = new WeakMap();
  const log = [];
  const delays = new Map();
  const timers = new Map();
  const pages = [];
  const gates = new Set();
  const faults = [];
  const mismatches = new Set();
  const other = name === 'Harbor' ? 'Studio' : 'Harbor';
  const history = new Map();
  let sequence = 10;
  let floor = sequence;
  let opened = 0;
  let frames = 0;
  let fetched = 0;
  let closed = false;
  const latest = () => cursor(sequence);
  const original = options.railEntry ? options.railEntry.nodePicture : name === 'Orbit' ? 'orbit' : ['Studio', 'MinaStudio'].includes(name) ? 'studio' : null;
  let image = options.avatars && original ? imageAsset(original) : null;
  let nodeAvatar = options.railEntry ? options.railEntry.nodeAvatar : image?.meta ?? null;
  let broken = false;
  let savedLayout;
  const linksEnabled = name === 'Studio' && options.pipelines && options.linksEnabled;
  function config() {
    const nodeName = options.railEntry?.name ?? options.tenant?.name ?? (name === 'MinaStudio' ? 'Studio' : name);
    const result = { ...options.tallProfile?.tallConfig(options.sharedDocument), node: { name: nodeName, avatar: nodeAvatar } };
    if (linksEnabled) result.featureFlags = ['links'];
    return result;
  }
  function snapshot() {
    const result = model().snapshot(latest());
    if (options.avatars || options.tallProfile) result.config = structuredClone(config());
    if (linksEnabled) result.config.featureFlags = ['links'];
    if (savedLayout) result.sidebar = { ...structuredClone(savedLayout), cursor: latest() };
    return result;
  }
  // Publish the same versioned status and direct-child count updates consumed by
  // the app. Return the batch for delayed replay without advancing the journal.
  function activity(target, status, state = {}) {
    if (name !== 'Studio' || (!owners && !options.populated)) throw Error('Select a Studio activity fixture');
    if (!['idle', 'thinking', 'working', 'running_tools'].includes(status)) throw Error('Invalid agent stage');
    const ids = { root: 'a10000000000000000000002', large: 'a10000000000000000000001',
      small: 'a10000000000000000000006', child: owners ? 'a10000000000000000900001' : 'a10000000000000000999999' };
    const roots = snapshot().tasks.map(task => task.agent);
    const row = roots.flatMap(a => [a, ...a.subtasks]).find(a => a.id === ids[target]);
    if (!row || (['large', 'small'].includes(target) && !options.populated)) throw Error('No such activity target');
    const changes = {};
    if (row.status !== status) changes.status = status;
    if (state.waiting !== undefined || status === 'idle') {
      const waiting = status !== 'idle' && state.waiting;
      if (Boolean(row.wait) !== Boolean(waiting)) {
        const startedAt = options.now + sequence + 1;
        changes.wait = waiting ? { startedAt, dueAt: startedAt + 60000 } : null;
      }
    }
    if (state.question !== undefined || status === 'idle') {
      const question = status !== 'idle' && state.question;
      if (Boolean(row.pendingQuestionId) !== Boolean(question)) {
        changes.pendingQuestionId = question ? `q${row.id.slice(1)}` : null;
      }
    }
    if (!Object.keys(changes).length) return [];
    const batch = [];
    function update(agent, changes) {
      const n = sequence + batch.length + 1;
      batch.push(envelope(n, 'agent.updated', { agentId: agent.id, previousVersion: agent.version,
        version: cursor(n), changes: { ...changes, updatedAt: options.now + n } }));
    }
    update(row, changes);
    const parent = roots.find(a => a.id === row.parentAgentId);
    if (parent && (row.status === 'idle') !== (status === 'idle')) {
      const running = parent.subtasks.filter(a => (a.id === row.id ? status : a.status) !== 'idle').length;
      update(parent, { subagents: { running, total: parent.subtasks.length } });
    }
    publish(batch);
    return batch;
  }
  let repoState;
  function repositories() {
    if (!options.tallProfile) return { tasks: [] };
    repoState ??= options.tallProfile.checkouts(snapshot().tasks, options.now, sequence, options.visibleLines);
    return repoState.snapshot();
  }
  function lines(ordinal, insertions, deletions) {
    repositories();
    if (!repoState) throw Error('Select the tall Studio profile');
    const [type, payload] = repoState.set(ordinal, insertions, deletions, cursor(sequence + 1));
    const batch = [envelope(sequence + 1, type, payload)];
    publish(batch);
    return batch;
  }
  function readBatch(target, state) {
    if (!options.readProfile) throw Error('Select the Studio read matrix');
    const start = sequence + 1;
    const events = options.readProfile.readEvents(snapshot(), target, state, options.now + start, cursor(start));
    return events.map(([type, payload], i) => envelope(start + i, type, payload));
  }
  function readState(target, state) {
    const events = readBatch(target, state);
    publish(events);
    return events;
  }
  function deepUnread(value = true) {
    if (!options.tallProfile || typeof value !== 'boolean') throw Error('Expected the tall Studio profile');
    const row = snapshot().tasks[1].agent.subtasks[0].subtasks[1];
    if (!!row.unread === value) return [];
    const updatedAt = options.now + sequence + 1;
    const unread = value ? { reason: 'turn_finished', since: updatedAt } : null;
    const batch = [envelope(sequence + 1, 'agent.updated', { agentId: row.id,
      previousVersion: row.version, version: cursor(sequence + 1), changes: { unread, updatedAt } })];
    publish(batch);
    return batch;
  }
  function pipelineNav(present) {
    if (!options.pipelines || name !== 'Studio' || typeof present !== 'boolean') throw Error('Expected the legacy Studio layout');
    const { cursor: _, ...sidebar } = snapshot().sidebar;
    const item = 'nav:pipelines';
    const current = sidebar.entries.findIndex(entry => entry.item === item);
    if ((current >= 0) === present) return [];
    if (present) {
      sidebar.hidden = sidebar.hidden.filter(entry => entry.item !== item);
      sidebar.entries.push({ item, spaceId: 'home', widgetId: 'pin', orderKey: sidebar.entries.at(-1).orderKey + 'V' });
    } else {
      sidebar.entries.splice(current, 1);
      sidebar.hidden.push({ spaceId: 'home', item });
    }
    savedLayout = sidebar;
    const batch = [envelope(sequence + 1, 'sidebar.updated', { revision: ++sidebar.revision })];
    publish(batch);
    return batch;
  }

  function taskAvatar(mode, ordinal = 6, { gap: expire = false } = {}) {
    const data = model();
    const taskId = pictureIds.get(ordinal);
    const current = data.pictureTask(taskId);
    if (!current || !['original', 'replacement', 'missing'].includes(mode)) throw Error('Unknown picture target or revision');
    const image = mode === 'missing' ? null : imageAsset(mode === 'replacement' ? 'replacement' : 'orbit');
    const avatar = image?.meta ?? null;
    if (avatar?.thumbhash === current.avatar?.thumbhash) return [];
    const batch = [envelope(sequence + 1, 'task.updated', { taskId, previousVersion: current.version,
      version: cursor(sequence + 1), changes: { avatar, updatedAt: options.now + sequence + 1 } })];
    pictures.set(taskId, image);
    if (expire) gap(batch); else publish(batch);
    return batch;
  }

  // A delayed upstream hint can arrive at a new cursor with a stale task
  // version. Keep it in catch-up history without replacing the newer picture.
  function staleTaskAvatar(batch) {
    const previous = batch?.[0];
    const { taskId, version, changes } = previous?.payload ?? {};
    const row = model().pictureTask(taskId);
    if (batch?.length !== 1 || previous.type !== 'task.updated' || !pictures.has(taskId) ||
        !row || !Object.hasOwn(changes ?? {}, 'avatar') || !(version < row.version) ||
        !history.has(position(previous.cursor))) throw Error('Expected an older task picture from this journal');
    const old = history.get(position(previous.cursor));
    if (old?.payload?.taskId !== taskId || old.payload.version !== version) throw Error('Mismatched picture event');
    const delivery = [envelope(sequence + 1, 'task.updated', structuredClone(old.payload))];
    appendEvents(delivery, true, false, false);
    return delivery;
  }
  function avatar(mode) {
    if (!options.avatars || !original || !['original', 'replacement', 'missing', 'error'].includes(mode)) {
      throw Error('Invalid avatar control');
    }
    broken = mode === 'error';
    image = mode === 'missing' ? null : imageAsset(mode === 'replacement' ? 'replacement' : original);
    nodeAvatar = options.railEntry && mode === 'original' ? options.railEntry.nodeAvatar : image?.meta ?? null;
    publish([envelope(sequence + 1, 'config.updated', {})]);
  }
  const metrics = () => structuredClone({ cursor: latest(), endpoints, operations, pages, streams: opened,
    activeStreams: streams.size, closedStreams: opened - streams.size, frames, fetched });

  function write(stream, text) {
    if (pause.current || stream.destroyed || stream.writableEnded) return;
    const size = Buffer.byteLength(text);
    endpoints['GET /v0/events/stream'].responseBytes += size;
    stamps.get(stream).responseBytes += size;
    stream.write(text);
  }

  function replay(events) {
    if (pause.current || !streams.size || !events.length) return;
    const text = events.map(frame).join('');
    for (const stream of streams) {
      write(stream, text);
      frames += events.length;
    }
  }

  function publish(events, { deliver = true, filtered = false } = {}) {
    appendEvents(events, deliver, filtered, true);
  }

  function appendEvents(events, deliver, filtered, apply) {
    for (const event of events) {
      if (event.cursor !== cursor(sequence + 1)) throw new Error('Expected consecutive workspace cursor');
      const change = structuredClone(event);
      history.set(++sequence, filtered ? null : change);
      if (!filtered && apply) model().apply(change);
      if (sequence - floor > 8192) history.delete(++floor);
    }
    if (deliver && !filtered) replay(events);
  }

  function insertActivity(title = 'New feedback') {
    const { taskId, revision } = model().insertActivity(title);
    if (savedLayout) {
      const recent = savedLayout.entries.filter(e => e.spaceId === 'home' && e.widgetId === null);
      const pos = recent.length ? savedLayout.entries.indexOf(recent[0]) : savedLayout.entries.length;
      savedLayout.entries.splice(pos, 0, { spaceId: 'home', item: `task:${taskId}`, widgetId: null, orderKey: 'a000000' });
      recent.forEach((entry, i) => { entry.orderKey = `a${String(i + 1).padStart(6, '0')}`; });
      savedLayout.revision = revision;
    }
    publish([envelope(sequence + 1, 'sidebar.updated', { revision })]);
    return taskId;
  }

  function disconnect() {
    for (const stream of streams) stream.end();
    streams.clear();
  }

  function offline(value = true) {
    disconnected = value;
    if (value) {
      disconnect();
      for (const res of responses) if (!res.writableEnded) res.destroy();
    }
  }

  function loseNextAck(operation, { afterHeaders = false } = {}) {
    if (!['write', 'layout', 'status', 'profileWrite', 'read', 'subtask', 'draft'].includes(operation)) throw Error('Expected a write operation');
    if (afterHeaders && operation !== 'draft') throw Error('Partial reply requires a draft');
    lostAcks.set(operation, afterHeaders);
  }

  function offlineChanges({ key = 'sidebar.hideSubtasks', value = true, otherKey = 'receipts.send',
    otherValue = false, removeTaskId, title = 'Feedback from a teammate' } = {}) {
    if (!disconnected) throw Error('Disconnect this server before applying offline changes');
    const loose = snapshot().sidebar.entries.filter(e => e.spaceId === 'home' && !e.widgetId && e.item.startsWith('task:'));
    const removed = removeTaskId ? loose.find(e => e.item === `task:${removeTaskId}`) : loose.at(-1);
    if (!removed || ![key, otherKey].every(k => routes.has(`PUT /v0/user-settings/${k}`)) || key === otherKey) {
      throw Error('Expected a loose task and two different test preferences');
    }
    const before = latest();
    for (const [field, choice] of [[key, value], [otherKey, otherValue]]) {
      const setting = { key: field, value: choice, updatedAt: Date.now(), version: cursor(sequence + 1) };
      publish([envelope(sequence + 1, 'user_settings.updated', { setting })]);
    }
    const removedId = removed.item.slice(5);
    const revision = model().removeActivity(removedId);
    if (savedLayout) {
      savedLayout.entries = savedLayout.entries.filter(e => e.item !== removed.item);
      savedLayout.revision = revision;
    }
    publish([envelope(sequence + 1, 'sidebar.updated', { revision })]);
    const insertedId = insertActivity(title);
    return { removedId, insertedId, before, after: latest() };
  }

  function gap(events = []) {
    publish(events, { deliver: false });
    history.clear();
    floor = sequence;
    disconnect();
  }

  function position(value) {
    if (!value) return undefined;
    const n = Number.parseInt(value.slice(-12, -6), 16);
    return Number.isInteger(n) && n >= floor && n <= sequence && cursor(n) === value ? n : undefined;
  }

  function read(from, to) {
    const events = [];
    for (let n = from + 1; n <= to; n++) {
      const event = history.get(n);
      if (event) events.push(event);
    }
    return events;
  }

  function stream(res, after) {
    const start = position(after);
    const gap = Boolean(after) && start === undefined;
    const hello = { cursor: cursor(start ?? sequence), gap, resumed: start !== undefined,
      connectedAt: Date.now(), draining: false, drain: null, streamId: `qa-${++opened}` };
    streams.add(res);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    write(res, `event: hello\ndata: ${JSON.stringify(hello)}\n\n`);
    if (start !== undefined && start < sequence) {
      const replayed = read(start, sequence);
      write(res, replayed.map(frame).join(''));
      frames += replayed.length;
    }
    const timer = setInterval(() => write(res, ': keepalive\n\n'), 15000);
    timer.unref();
    res.once('close', () => {
      clearInterval(timer);
      streams.delete(res);
    });
  }

  // QA faults and response gates are local process controls, never HTTP routes.
  function holdNext(operation) {
    const arrived = Promise.withResolvers();
    const wait = Promise.withResolvers();
    const gate = { operation, arrived, wait, busy: false };
    gates.add(gate);
    return { entered: arrived.promise, release: () => wait.resolve() };
  }

  function failNext(operation, status = 503, code = 'service_unavailable') {
    faults.push({ operation, status, code });
  }

  function mismatchNext(kind) {
    if (!['health', 'instance', 'member', 'profile'].includes(kind)) throw Error('Unknown mismatch');
    mismatches.add(kind);
  }

  function delay(op, ms) {
    if (![...routes.values(), 'layout', 'read', 'subtask', 'taskAvatar'].includes(op) || !Number.isInteger(ms) || ms < 0 || ms > 60000) {
      throw Error('Invalid operation or delay');
    }
    delays.set(op, ms);
  }

  async function respond(req, res) {
    const { pathname, searchParams: params } = new URL(req.url, 'http://127.0.0.1');
    const path = `${req.method} ${pathname}`;
    const draftRead = /^GET \/v0\/(agents|tasks)\/([a-z][a-z0-9]{23})(?:\/(draft|messages))?$/.exec(path);
    const readOp = draftRead && (draftRead[3] === 'draft' ? 'composer' : draftRead[3] === 'messages' ? 'history' : 'detail');
    const forbidden = /^POST \/v0\/(?:agents|tasks)\/[a-z][a-z0-9]{23}\/(send|messages|run|execute|start)$/.exec(path);
    const attempted = forbidden && (['send', 'messages'].includes(forbidden[1]) ? 'message' : 'execution');
    const channel = /^GET \/v0\/messaging\/channels\/([a-z][a-z0-9]{23})(?:\/(members|messages|agent))?$/.exec(path);
    const focus = channel && ({ members: 'channelMembers', messages: 'channelMessages', agent: 'channelAgent' }[channel[2]] ?? 'channel');
    const layout = pathname.startsWith('/v0/sidebar/') ? await import('./layout.mjs') : undefined;
    const action = layout?.layoutRoute(path);
    const taskRead = /^POST \/v0\/tasks\/([a-z][a-z0-9]{23})\/read$/.exec(path);
    const taskAvatar = /^GET \/v0\/tasks\/([a-z][a-z0-9]{23})\/avatar$/.exec(path);
    const reorder = /^POST \/v0\/agents\/([a-z][a-z0-9]{23})\/subtask-reorder$/.exec(path);
    const operation = action ? 'layout' : taskRead ? 'read' : taskAvatar ? 'taskAvatar' : reorder ? 'subtask' : focus ?? readOp ?? attempted ?? routes.get(path);
    if (closed) return res.writeHead(503).end();
    // Never retain query strings, request bodies, credentials or unrecognized paths.
    const key = operation ? path : 'unknown';
    const stamp = { op: operation ?? 'unknown', path: key, startedMs: performance.now(), readyMs: null,
      sentMs: null, doneMs: null, status: null, requestBytes: 0, responseBytes: 0 };
    stamps.set(res, stamp);
    log.push(stamp);
    if (log.length > 512) log.shift();
    res.once('close', () => { stamp.doneMs = performance.now(); });
    const counts = endpoints[key] ??= { requests: 0, requestBytes: 0, responseBytes: 0, errors: 0 };
    counts.requests++;
    const op = operations[stamp.op] ??= { requests: 0, commits: 0, lostAcks: 0, offline: 0 };
    op.requests++;
    if (disconnected) {
      op.offline++;
      res.destroy();
      return;
    }
    responses.add(res);
    res.once('close', () => responses.delete(res));
    function commit(event) {
      op.commits++;
      const partial = lostAcks.get(operation);
      if (lostAcks.delete(operation)) {
        op.lostAcks++;
        stamp.lostAck = true;
        if (partial) stamp.partial = true;
        disconnect();
      }
      publish(Array.isArray(event) ? event : [event]);
    }
    const hold = pause.current;
    if (hold) await hold.promise;
    if (closed || res.destroyed) return;
    const ms = delays.get(operation);
    if (ms) await new Promise(resolve => {
      const timer = setTimeout(() => { timers.delete(timer); resolve(); }, ms);
      timers.set(timer, resolve);
    });
    if (closed || res.destroyed) return;
    const matches = item => item.operation === operation || item.operation === path;
    const gate = [...gates].find(g => !g.busy && matches(g));
    if (gate) gate.busy = true;
    const failed = faults.findIndex(matches);
    const fault = failed < 0 ? null : faults.splice(failed, 1)[0];
    async function release(status) {
      stamp.readyMs = performance.now();
      if (gate) {
        gate.arrived.resolve();
        await gate.wait.promise;
        gates.delete(gate);
      }
      if (closed || res.destroyed) return false;
      stamp.sentMs = performance.now();
      stamp.status = status;
      return true;
    }
    async function send(status, value) {
      if (stamp.partial) {
        // An empty reused socket can be retried by the browser before it
        // reports a failure. Mid-body loss exercises an uncertain write.
        if (!await release(status)) return;
        const prefix = '{"task":';
        stamp.responseBytes = Buffer.byteLength(prefix);
        counts.responseBytes += stamp.responseBytes;
        res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store',
          'Content-Length': Buffer.byteLength(JSON.stringify(value)), Connection: 'close' });
        res.write(prefix, () => res.destroy());
        return;
      }
      if (stamp.lostAck) return res.destroy();
      const binary = Buffer.isBuffer(value);
      const text = binary ? value : JSON.stringify(value);
      if (!await release(status)) return;
      if (status >= 400) counts.errors++;
      stamp.responseBytes = Buffer.byteLength(text);
      counts.responseBytes += stamp.responseBytes;
      res.writeHead(status, { 'Content-Type': binary ? 'image/png' : 'application/json', 'Cache-Control': 'no-store' }).end(text);
    }
    const invalid = () => send(400, { code: 'invalid_request' });
    if (!operation) return send(404, { code: 'not_found' });
    let body;
    if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH' || (action && req.method === 'DELETE')) {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        stamp.requestBytes += chunk.length;
        counts.requestBytes += chunk.length;
        if (size <= 65536) chunks.push(chunk);
      }
      if (size > 65536) return invalid();
      try { body = JSON.parse(Buffer.concat(chunks)); } catch { return invalid(); }
      if (!body || typeof body !== 'object') return invalid();
      if (typeof body.mutationId === 'string' && body.mutationId) {
        if (!mutations.has(key)) mutations.set(key, new Set());
        const seen = mutations.get(key);
        const signature = createHash('sha256').update(body.mutationId).digest('hex');
        if (seen.size < 4096) seen.add(signature);
        else if (!seen.has(signature)) counts.mutationOverflow = true;
        counts.distinctMutations = seen.size;
      }
    }
    if (fault) return send(fault.status, { code: fault.code });
    const after = params.get('after');
    switch (operation) {
      case 'message': case 'execution': return send(403, { code: 'forbidden' });
      case 'draft': {
        if (body.draft !== true) {
          op.ordinaryTasks = (op.ordinaryTasks ?? 0) + 1;
          return invalid();
        }
        if (Object.keys(body).some(key => !['draft', 'mutationId', 'id', 'agentId'].includes(key)) ||
            [body.id, body.agentId].some(id => id != null && (typeof id !== 'string' || !/^[a-z][a-z0-9]{1,95}$/.test(id))) ||
            (body.mutationId !== undefined && typeof body.mutationId !== 'string')) return invalid();
        const result = model().openDraft(options.now + sequence, body);
        if (!result) return send(404, { code: 'not_found' });
        if (result.conflict) return send(409, { code: 'conflict' });
        const state = snapshot();
        const task = state.tasks.find(t => t.id === result.id);
        const membership = state.taskMemberships.find(m => m.taskId === result.id);
        if (result.created) {
          const echo = body.mutationId ? { mutationId: body.mutationId } : {};
          commit([envelope(sequence + 1, 'task.created', { task, ...echo }),
            envelope(sequence + 2, 'task.joined', { membership, ...echo }),
            envelope(sequence + 3, 'agent.created', { agent: task.agent, ...echo })]);
        }
        return send(result.status, { task, membership });
      }
      case 'composer': case 'history': case 'detail': {
        const [_, kind, id] = draftRead;
        const state = snapshot();
        const task = state.tasks.find(t => t.draft && (kind === 'tasks' ? t.id : t.agent.id) === id);
        if (!task || (kind === 'tasks' && operation !== 'detail')) return send(404, { code: 'not_found' });
        if (operation === 'composer') return send(200, { draft: model().composer(id) });
        if (operation === 'history') return send(200, { runs: [], cursor: latest(), hasMore: false });
        if (kind === 'agents') return send(200, { agent: task.agent });
        return send(200, { task, membership: state.taskMemberships.find(m => m.taskId === id) });
      }
      case 'repositoryList': {
        const { repositoryList } = await import('./directory.mjs');
        return send(200, repositoryList(name));
      }
      case 'skills': {
        const { skillPage } = await import('./directory.mjs');
        const page = skillPage(name, params, latest(), options.now, options.missingSkillPack);
        return page ? send(200, page) : invalid();
      }
      case 'teams': {
        const { teamList } = await import('./directory.mjs');
        const accountId = (options.tenant ?? scopes[name]).accountId;
        return send(200, teamList(accountId, name === 'Studio' ? 2 : 1, cursor(1), options.now));
      }
      case 'channel': case 'channelMembers': case 'channelMessages': case 'channelAgent': {
        const { channelReply } = await import('./directory.mjs');
        const result = channelReply(snapshot(), channel[1], operation, options.now);
        return result ? send(200, result) : send(404, { code: 'not_found' });
      }
      case 'taskAvatar': {
        if (targets.size && !materialized) model();
        const picture = pictures.get(taskAvatar[1]);
        return picture ? send(200, picture.bytes) : send(404, { code: 'not_found' });
      }
      case 'subtask': {
        if (Object.keys(body).some(key => !['afterId', 'mutationId'].includes(key)) ||
            [body.afterId, body.mutationId].some(field => field != null && typeof field !== 'string')) return invalid();
        const reordered = model().reorder(reorder[1], body.afterId, body.mutationId, sequence);
        if (!reordered) return send(409, { code: 'conflict' });
        const lastCursor = latest();
        if (reordered.events.length) commit(reordered.events);
        return send(200, { agent: { ...reordered.agent, lastCursor }, profiles: [], slashCommands: [] });
      }
      case 'read': {
        const id = taskRead[1];
        const change = model().taskRead(id);
        if (!change) return send(404, { code: 'not_found' });
        if (options.readProfile && id === snapshot().tasks[1].id) {
          const events = readBatch('quest', 'read');
          if (body.mutationId) for (const e of events) e.payload.mutationId = body.mutationId;
          if (events.length) commit(events);
        } else if (change.read) {
          if (body.mutationId) change.mutationId = body.mutationId;
          commit(envelope(sequence + 1, 'conversation.read.updated', change));
        }
        const { tasks, taskMemberships } = snapshot();
        return send(200, { task: tasks.find(task => task.id === id), membership: taskMemberships.find(m => m.taskId === id) });
      }
      case 'sidebar': return send(200, snapshot().sidebar);
      case 'layout': {
        const { cursor: _, ...sidebar } = snapshot().sidebar;
        const id = body.mutationId;
        if (id != null && (typeof id !== 'string' || !id || Buffer.byteLength(id) > 256)) return invalid();
        const retry = id && ['create', 'folder', 'split'].includes(action)
          ? createHash('sha256').update(`${key}:${id}`).digest('hex') : null;
        if (retry && creations.has(retry)) return send(200, { ...sidebar, ...creations.get(retry) });
        const result = layout.editLayout(sidebar, action, pathname, body, (options.tenant ?? scopes[name]).userId);
        if (!result) return invalid();
        if (result.status) return send(result.status, { code: result.code });
        if (result.changed) {
          savedLayout = sidebar;
          const payload = { revision: sidebar.revision };
          if (body.mutationId) payload.mutationId = body.mutationId;
          commit(envelope(sequence + 1, 'sidebar.updated', payload));
        }
        const { changed, ...ids } = result;
        if (changed && retry) {
          if (creations.size >= 4096) creations.delete(creations.keys().next().value);
          creations.set(retry, ids);
        }
        return send(200, { ...sidebar, ...ids });
      }
      case 'config': return send(200, { config: config() });
      case 'avatar':
        if (broken) return send(503, { code: 'service_unavailable' });
        return image ? send(200, image.bytes) : send(404, { code: 'not_found' });
      case 'health': {
        const { health } = snapshot();
        if (mismatches.delete('health')) Object.assign(health, authority(other));
        return send(200, health);
      }
      case 'bootstrap': {
        if (params.get('view') !== 'sidebar') return invalid();
        const result = snapshot();
        if (mismatches.delete('instance')) Object.assign(result.health, authority(other));
        if (mismatches.delete('member')) {
          const { userId, name, email } = scopes[other];
          Object.assign(result.profile, { userId, name, email });
        }
        return send(200, result);
      }
      case 'mentions':
        if (params.get('mentionsOnly') !== 'true') return invalid();
        return send(200, { ...model().mentions(after ?? ''), cursor: latest() });
      case 'quest': case 'quests': case 'questNode': {
        if (!options.tallProfile) return send(404, { code: 'not_found' });
        const bodies = options.tallProfile.questBodies(snapshot());
        const body = operation === 'quests' ? bodies.list : operation === 'quest' ? bodies.item : bodies.detail;
        return body ? send(200, body) : send(404, { code: 'not_found' });
      }
      case 'repositories': return send(200, repositories());
      case 'devices': return send(200, model().devices());
      case 'stream':
        if (await release(200)) stream(res, after);
        return;
      case 'events': {
        const from = position(after);
        const until = params.get('until');
        const end = until ? position(until) : sequence;
        const limit = Number(params.get('limit') ?? 100);
        if (from === undefined || end === undefined) return send(409, { code: 'cursor_unavailable', cursor: latest() });
        if (!Number.isInteger(limit) || limit < 1 || limit > 1000 || end < from) return invalid();
        const to = Math.min(end, from + limit);
        const events = read(from, to);
        const page = { events, cursor: cursor(to), latestCursor: latest() };
        pages.push({ after, until, limit, cursor: page.cursor, count: events.length });
        if (pages.length > 32) pages.shift();
        fetched += events.length;
        return send(200, page);
      }
      case 'search': {
        const { q, types, limit = 30 } = body;
        if (typeof q !== 'string' || !q.trim() || [...q].length > 256 ||
            (types !== undefined && !Array.isArray(types)) || !Number.isInteger(limit) || limit < 1 || limit > 100) return invalid();
        return send(200, model().search(body));
      }
      case 'profile': {
        const profile = model().profile();
        if (mismatches.delete('profile')) profile.userId = scopes[other].userId;
        return send(200, { profile });
      }
      case 'profileWrite': {
        const profile = model().profile();
        const expected = req.headers?.['if-match']?.trim().replace(/^"|"$/g, '');
        if (expected !== undefined) {
          if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(expected)) return invalid();
          counts.conditionalRequests = (counts.conditionalRequests ?? 0) + 1;
          if (expected !== profile.version) return send(409, { code: 'conflict', currentVersion: profile.version, profile });
        }
        const { name = profile.name, email = profile.email, mutationId } = body;
        if (typeof name !== 'string' || !name.trim() || [...name.trim()].length > 256 ||
            (email !== null && (typeof email !== 'string' || [...email.trim()].length > 320))) return invalid();
        const nextName = name.trim();
        const nextEmail = email?.trim() || null;
        if (nextName !== profile.name || nextEmail !== profile.email) {
          model().setProfile(nextName, nextEmail, cursor(sequence + 1));
          commit(envelope(sequence + 1, 'profile.updated', { userId: profile.userId, mutationId }));
        }
        return send(200, { profile: model().profile() });
      }
      case 'status': {
        let status = null;
        if (req.method === 'PUT') {
          const { emoji = null, text = '' } = body;
          if (typeof text !== 'string' || /[\r\n]/.test(text) || [...text.trim()].length > 100 ||
              (!emoji && !text.trim()) || (emoji !== null && (typeof emoji !== 'string' || !/^\p{RGI_Emoji}$/v.test(emoji)))) return invalid();
          status = { emoji, text: text.trim(), updatedAt: Date.now() };
        }
        model().setStatus(status, cursor(sequence + 1));
        const payload = { userId: (options.tenant ?? scopes[name]).userId };
        if (body?.mutationId) payload.mutationId = body.mutationId;
        commit(envelope(sequence + 1, 'profile.updated', payload));
        return send(200, { status });
      }
      case 'write': {
        const key = pathname.split('/').at(-1);
        const value = body.value;
        if (key === 'ui.theme' ? typeof value !== 'string' :
            key === 'ui.theme.overrides' ? value?.version !== 1 : typeof value !== 'boolean') return invalid();
        const setting = { key, value, updatedAt: Date.now(), version: cursor(sequence + 1) };
        commit(envelope(sequence + 1, 'user_settings.updated', { setting }));
        return send(200, { setting });
      }
    }
  }

  function close() {
    closed = true;
    for (const [timer, resolve] of timers) { clearTimeout(timer); resolve(); }
    timers.clear();
    for (const gate of gates) gate.wait.resolve();
    gates.clear();
    disconnect();
  }
  const controls = { snapshot, insertActivity, metrics, publish, replay, disconnect, gap, holdNext, failNext, mismatchNext,
    avatar, taskAvatar, staleTaskAvatar, pipelineNav, activity, repositories, lines, deepUnread, readState, delay, offline, offlineChanges, loseNextAck, timings: () => structuredClone(log),
    orderedTasks: space => model().orderedTasks(space), seedTasks: count => { pictures.clear(); pictureIds.clear(); model().seedTasks(count); }, sequence: () => sequence,
    heartbeat: () => { for (const res of streams) write(res, ': keepalive\n\n'); } };
  function resume(from) {
    if (from < floor) disconnect();
    else if (from < sequence) replay(read(from, sequence));
  }
  return { controls, respond, close, resume };
}

export function createWorkspace(options = {}) {
  const pause = { current: null };
  const tall = options.tall || options.readMatrix || options.sharedDocument ? createRequire(import.meta.url)('./tall.mjs') : null;
  const readProfile = options.readMatrix ? createRequire(import.meta.url)('./read-matrix.mjs') : null;
  const scale = options.scale;
  const rail = options.rail;
  if (rail && scale) throw Error('Choose one roster');
  const keyFor = name => name === 'studio' ? 'Studio' : name === 'orbit' ? 'Orbit' : name;
  const members = rail ? Object.fromEntries(rail.servers.map(item => [keyFor(item.key), item]))
    : scale ? Object.fromEntries(scale.servers.map(item => [item.key, item])) : scopes;
  if (rail) {
    for (const name of ['Studio', 'Orbit']) {
      if (['accountId', 'serverId', 'userId'].some(key => members[name]?.[key] !== scopes[name][key])) {
        throw Error('The rail must retain Studio and Orbit scopes');
      }
    }
  }
  const names = Object.keys(members).filter(name => name !== 'MinaStudio' || options.sharedStudio);
  if (scale && !scale.task) {
    const { task } = createRequire(import.meta.url)('../scale50/manifest.mjs');
    options = { ...options, scale: { ...scale, task } };
  }
  const now = options.now ?? Date.now();
  const servers = new Map(names.map(name => [name, createServer(name, {
    ...options, now, tenant: scale ? members[name] : undefined,
    ...(rail ? { railEntry: members[name], avatars: true,
      tenant: scopes[name] ? undefined : { ...members[name], rows: 1 } } : {}),
    ...(tall && name === 'Studio' ? { multiOwner: true, rows: 18, tallProfile: tall, readProfile, matrix: readProfile?.matrix(),
      settings: { 'ui.theme': 'dark', ...options.settings }, taskPictures: { Studio: [6, 8, 12] } } : {}),
  }, pause)]));
  function holdAll() {
    if (pause.current) throw Error('Already holding workspace HTTP');
    const gate = pause.current = Promise.withResolvers();
    const positions = [...servers.values()].map(server => [server, server.controls.sequence()]);
    return { release() {
      if (pause.current !== gate) return;
      pause.current = null;
      for (const [server, from] of positions) server.resume(from);
      gate.resolve();
    } };
  }
  async function workspace(req, res, scope) {
    const name = names.find(key => ['accountId', 'serverId', 'userId'].every(field => members[key][field] === scope?.[field]));
    if (!name) return res.writeHead(401).end();
    return servers.get(name).respond(req, res);
  }
  return { workspace, holdAll, server: name => servers.get(rail ? keyFor(name) : name).controls,
    close: () => { pause.current?.resolve(); for (const server of servers.values()) server.close(); } };
}
