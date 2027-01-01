// Synthetic identities shared with Cloud QA. Only the authenticated tuple identifies a workspace.
const avery = { accountId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Avery Chen', email: 'avery@example.test' };
const mina = { accountId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', name: 'Mina Park', email: 'mina@example.test' };
export const scopes = {
  Studio: { ...avery, serverId: '11111111-1111-4111-8111-111111111111', userId: 'u11111111111111111111111' },
  Orbit:  { ...avery, serverId: '22222222-2222-4222-8222-222222222222', userId: 'u22222222222222222222222' },
  MinaStudio: { ...mina, serverId: '11111111-1111-4111-8111-111111111111', userId: 'u55555555555555555555555' },
  Harbor: { ...mina,  serverId: '33333333-3333-4333-8333-333333333333', userId: 'u33333333333333333333333' },
};

// An instance is created independently of the Cloud directory entry and shared by its members.
export function authority(server, tenant) {
  if (tenant) return { instanceId: tenant.instanceId, webOrigin: `https://${tenant.slug}.happybases.com` };
  const slug = server === 'MinaStudio' ? 'studio' : server.toLowerCase();
  return { instanceId: 'i' + scopes[server].serverId[0].repeat(23), webOrigin: `https://${slug}.happybases.com` };
}

// Use an increasing UUIDv7 per durable change. Live frames have their own subpositions.
const epoch = Date.UTC(2027, 0, 1);
export function cursor(n) {
  if (!Number.isSafeInteger(n) || n < 0 || n > 0xffffff) throw new RangeError('Invalid fixture sequence');
  const ms = (epoch + n).toString(16).padStart(12, '0');
  return `${ms.slice(0, 8)}-${ms.slice(8)}-7000-8000-${n.toString(16).padStart(6, '0')}000000`;
}

export function envelope(n, type, payload) {
  return { cursor: cursor(n), type, occurredAt: epoch + n, payload };
}

const titles = {
  Studio: ['Design review', 'Fix notification badges', 'Update design tokens',
    'Plan the next release and verify the new desktop experience on every screen', 'Triage feedback'],
  Orbit: ['Orbit launch checklist'],
  Harbor: ['Gather launch notes'],
  MinaStudio: ['Gather launch notes'],
};
const minutes = [2, 5, 18, 60, 180];
const sam = { id: 'u44444444444444444444444', name: 'Sam Rivera', username: 'sam', photo: null };
const general = { id: 'c11111111111111111111111', name: 'general', kind: 'channel', joined: true, archived: false };
const key = i => `a${String(i).padStart(6, '0')}`;

const sectionTasks = [
  'Review onboarding', 'Release notes', 'Sketch the home screen', 'Project roadmap', 'Customer interviews',
  'Keyboard navigation', 'Refresh app icons', 'Archive cleanup', 'Build verification', 'Tune search',
  'Check translations', 'Plan a team demo', 'Record the walkthrough', 'Prepare preview', 'Verify layout',
  'Documentation', 'Button states', 'Sort feedback', 'Review tests', 'Update component library',
];
const pins = [
  ['large', 'avatars', 3], ['pin', 'list', 2], ['small', 'icons', 10], ['empty', 'icons', 0], ['later', 'list', 2],
];
const groups = pins.flatMap(([id, , count]) => Array(count).fill(id));

function populate(sidebar, tasks, userId, nested, ratio) {
  sidebar.spaces[0].widgets = pins.map(([id, kind], index) => ({ id, kind, orderKey: key(index) }));
  for (let i = 0; i < groups.length; i++) sidebar.entries[i].widgetId = groups[i];
  if (!nested) return;
  // A folder with a nested task and a two-pane split exercise grouped entries.
  const folderId = 'f10000000000000000000001';
  const splitId = 's10000000000000000000001';
  const top = groups.length;
  const pairs = sidebar.entries.slice(top, top + 4);
  sidebar.folders.push({ id: folderId, name: 'Release planning', createdBy: userId, revision: 1,
    shared: false, avatar: null, items: pairs.slice(0, 2).map(e => e.item) });
  sidebar.splits.push({ id: splitId, spaceId: 'home', ratio, items: pairs.slice(2).map(e => e.item) });
  sidebar.entries.splice(top, 4, { ...pairs[0], item: `folder:${folderId}` }, { ...pairs[2], item: `split:${splitId}` });
}

export function createModel(server, {
  rows = 5, now = Date.now(), mentionPageSize = 1000, extraMentions = 0,
  accountDevices = true, multiSpace = false, settings: seedSettings = {}, scale, tenant, populated = false, multiOwner = false, seedPicture, pipelines = false, tallProfile, matrix, sharedDocument,
  splitRatio = 0.5, drafts,
} = {}) {
  const { userId } = tenant ?? scopes[server];
  let { name, email } = tenant ? (scale?.account ?? avery) : scopes[server];
  const studio = server === 'Studio';
  if (!Number.isFinite(splitRatio) || splitRatio < 0.2 || splitRatio > 0.8) throw Error('Invalid split ratio');
  const rich = populated && (studio || tenant);
  const owners = multiOwner && studio;
  const legacy = pipelines && studio;
  const draftMode = studio ? drafts : undefined;
  if (draftMode && !['none', 'empty', 'nonempty', 'both'].includes(draftMode)) throw Error('Invalid drafts profile');
  const composers = new Map();
  if ((owners && rich) || (legacy && (owners || rich || multiSpace || rows !== 5))) throw Error('Select one Studio layout');
  const channel = legacy ? { ...general, name: 'Pipelines', id: 'c22222222222222222222222' } : general;
  const serverName = tenant?.name ?? (server === 'MinaStudio' ? 'Studio' : server);
  const tasks = new Map();
  const agents = new Map();
  const reads = new Map();
  const settings = new Map();
  const home = [];
  const work = [];
  let nextId = 0;
  if (studio) {
    for (const [key, value] of Object.entries(seedSettings)) {
      settings.set(key, { key, value: structuredClone(value), version: cursor(1), updatedAt: now });
    }
  }
  let feedUnread = 0;
  let status = null;
  let profileVersion = cursor(1);
  let profileUpdatedAt = now;
  let revision = 1;
  const namespace = tenant ? userId.slice(1, 3) : userId[1];
  const id = (kind, index) => kind + namespace + String(index + 1).padStart(23 - namespace.length, '0');

  function addTask(title, updatedAt, supplied) {
    const i = nextId++;
    const agentId = supplied?.agentId ?? id('a', i);
    const agent = {
      id: agentId, rootAgentId: agentId, parentAgentId: null, userVisible: true, unread: null,
      title, status: studio && i === 1 ? 'running' : 'idle', version: cursor(1),
      subtask: false, subtaskOrderKey: null, managedByAnotherAgent: false, canSendMessages: true,
      titleStatus: 'ready', creatorUserId: userId, createdAt: updatedAt - 60000, orderKey: null,
      pendingQuestionId: null, processes: { running: 0 }, subagents: { running: 0, total: 0 },
      wait: null, retrying: null, statusLine: null, compute: { type: 'sandbox' },
      enforcedCompute: null, repository: null, scope: null,
      updatedAt, lastActivityAt: updatedAt, archivedAt: null, archivingAt: null, subtasks: [],
    };
    const task = {
      id: supplied?.taskId ?? id('t', i), name: title, ownerUserId: userId, agent, status: 'active', version: cursor(1),
      visibility: 'server', creatorAgentId: null, compute: { type: 'sandbox' }, folderName: supplied?.taskId ?? id('t', i),
      ownerLeftAt: null, sharedWith: [], selfDestructAt: null,
      createdAt: updatedAt - 60000, updatedAt, archivedAt: null, archivingAt: null,
      draft: false, private: false, avatar: null, canArchive: true,
    };
    tasks.set(task.id, task);
    agents.set(agent.id, agent);
    return task;
  }

  // A single server-visible branch exercises both sibling reorders and descendants.
  function branch(root) {
    function child(parent, n, title, position) {
      const agent = { ...parent, id: id('a', 900000 + n), parentAgentId: parent.id,
        title, status: 'idle', subtasks: [], subtask: true, managedByAnotherAgent: true,
        subtaskOrderKey: `a${position}`, creatorUserId: root.creatorUserId };
      agents.set(agent.id, agent);
      parent.subtasks.push(agent);
      return agent;
    }
    const first = child(root, 0, 'Check keyboard shortcuts', 0);
    child(first, 1, 'Build the menu', 0);
    child(first, 2, 'Review focus order', 1);
    child(root, 3, 'Check contrast', 1);
    child(root, 4, 'Test navigation', 2);
  }

  function addDraft(createdAt, text = '', supplied) {
    const task = addTask('New Task', createdAt, supplied);
    task.draft = true;
    task.createdAt = task.agent.createdAt = createdAt;
    task.agent.lastActivityAt = createdAt;
    task.agent.status = 'idle';
    composers.set(task.agent.id, { value: text ? { text, providerId: 'openai', modelId: 'openai/gpt-6.2-sol',
      effort: 'medium', permissionMode: 'auto' } : null, updatedAt: text ? createdAt + 1 : 0 });
    home.push(task);
    return task;
  }

  function openDraft(createdAt, { id: taskId, agentId } = {}) {
    if (!draftMode) return null;
    // Desktop supplies both IDs. An explicit task ID bypasses empty-draft
    // lookup, and a repeat of that creation returns the same pair with 201.
    if (taskId && tasks.has(taskId)) {
      const task = tasks.get(taskId);
      if (!task.draft || task.ownerUserId !== userId || (agentId && task.agent.id !== agentId)) return { conflict: true };
      return { id: taskId, created: false, status: 201 };
    }
    const existing = !taskId && home.findLast(task => task.draft && task.ownerUserId === userId && task.status === 'active' &&
      !task.archivedAt && !task.private && !task.about && task.name === 'New Task' && task.agent.lastActivityAt === task.createdAt &&
      !composers.get(task.agent.id)?.value?.text);
    if (existing) return { id: existing.id, created: false, status: 200 };
    const claimed = key => tasks.has(key) || agents.has(key);
    if ((taskId && claimed(taskId)) || (agentId && claimed(agentId)) || (taskId && taskId === agentId)) return { conflict: true };
    while (claimed(id('t', nextId)) || claimed(id('a', nextId)) || id('t', nextId) === agentId || id('a', nextId) === taskId) nextId++;
    const task = addDraft(createdAt, '', { taskId, agentId });
    return { id: task.id, created: true, status: 201 };
  }

  function seedTasks(count) {
    if (!Number.isInteger(count) || count < (titles[server]?.length ?? 1) || count > 10000 ||
        (tenant && count !== tenant.rows)) throw new RangeError('Invalid row count');
    tasks.clear();
    composers.clear();
    agents.clear();
    reads.clear();
    home.length = work.length = nextId = 0;
    for (let i = 0; i < count; i++) {
      const supplied = tenant ? (scale?.task(tenant, i + 1) ?? { title: `${tenant.displayName} review` }) : undefined;
      const title = supplied?.title ?? (legacy ? ['Pipelines', 'SEO'][i - 3] : null) ?? titles[server][i] ?? (rich || owners ? sectionTasks[i - 5] : null) ?? `Workspace item ${i + 1}`;
      const task = addTask(title, now - (minutes[i] ?? 180 + i) * 60000, supplied);
      if (rich && i < groups.length && i % 3 !== 1) {
        task.avatar = { kind: 'emoji', emoji: ['🎨', '🌱', '📐', '📅', '📌', '💬', '📚'][i % 7] };
      }
      if (rich && studio && i === groups.length) {
        const parent = task.agent;
        parent.subtasks = [{ ...parent, id: 'a10000000000000000999999', parentAgentId: parent.id,
          title: 'Check keyboard shortcuts', status: 'running', subtasks: [], subtask: true,
          managedByAnotherAgent: true, subtaskOrderKey: 'a0', creatorUserId: userId }];
        agents.set(parent.subtasks[0].id, parent.subtasks[0]);
      }
      if (owners) {
        if (i % 2 === 1) task.ownerUserId = task.agent.creatorUserId = sam.id;
        if (i === 1) branch(task.agent);
        if (i === 4) task.avatar = { kind: 'emoji', emoji: '🌱' };
      }
      seedPicture?.(task, i + 1);
      home.push(task);
      if (studio && !matrix && (i === 2 || i < extraMentions)) {
        const agentId = task.agent.id;
        reads.set(agentId, { agentId, taskId: task.id, userId, mentions: 1,
          readMessageId: null, readAt: null, seenAt: null, firstMentionId: id('m', i) });
      }
    }
    tallProfile?.setupTall(home, agents, now, sharedDocument);
    matrix?.seed(home, now);
    if (draftMode === 'empty' || draftMode === 'both') addDraft(now - 2000);
    if (draftMode === 'nonempty' || draftMode === 'both') addDraft(now - 1000, 'Review the first draft before publishing');
    if (studio && multiSpace) {
      for (const title of ['Work review', 'Check deployment logs', 'Draft status post']) work.push(addTask(title, now));
    }
  }
  seedTasks(tenant?.rows ?? (studio ? (rich ? Math.max(25, rows) : owners ? Math.max(8, rows) : rows) : 1));

  function insertActivity(title) {
    const task = addTask(title, Date.now());
    home.splice(rich ? groups.length + (studio ? 4 : 0) : studio ? 1 : 0, 0, task);
    revision++;
    return { taskId: task.id, revision };
  }

  function removeActivity(taskId) {
    const index = home.findIndex(task => task.id === taskId);
    if (index === -1) throw Error('Expected an existing Home task');
    const [removed] = home.splice(index, 1);
    tasks.delete(removed.id);
    agents.delete(removed.agent.id);
    reads.delete(removed.agent.id);
    return ++revision;
  }

  function orderedTasks(space = 'home') {
    return (space === 'work' ? work : home).map(({ id: taskId, agent, version, name, updatedAt }) => ({
      taskId, name, version, updatedAt, agentId: agent.id, agentVersion: agent.version,
      title: agent.title, status: agent.status, unread: reads.get(agent.id)?.mentions ?? 0,
    }));
  }

  function mentions(after = '') {
    const pending = [...reads.values()].filter(read => read.agentId > after && read.mentions > 0);
    pending.sort((a, b) => a.agentId.localeCompare(b.agentId));
    return { reads: pending.slice(0, mentionPageSize), complete: pending.length <= mentionPageSize };
  }

  function taskRead(taskId) {
    const task = tasks.get(taskId);
    if (!task) return;
    const agentId = task.agent.id;
    const existing = reads.get(agentId);
    if (!existing?.mentions) return {};
    return { agentId, read: { ...existing, mentions: 0, firstMentionId: null } };
  }

  function snapshot(position) {
    const items = [...home, ...work];
    const page = mentions();
    const spaces = [{ id: 'home', name: 'Home', orderKey: 'a0',
      widgets: studio ? [{ id: 'pin', kind: 'list', orderKey: 'a0' }] : [] }];
    if (studio) spaces.push({ id: 'work', name: 'Work', orderKey: 'a1',
      widgets: work.length ? [{ id: 'plan', kind: 'list', orderKey: 'a0' }] : [] });
    const entries = (items, spaceId, pin) => items.map((task, i) => ({
      item: `task:${task.id}`, spaceId, widgetId: studio && i === 0 ? pin : null, orderKey: key(i),
    }));
    const result = structuredClone({
      taskScope: 'sidebar', cursor: position, config: { node: { name: serverName } },
      health: { ...authority(server, tenant), capabilities: {
        accountDevices: accountDevices !== false, search: true, searchV2: true, taskDrafts: true, sidebarLayout: true, userStatus: true,
      } },
      profile: profile(),
      permissions: { owner: true, granted: [] }, bots: [],
      teammates: [{ id: userId, name, photo: null, status, version: profileVersion, updatedAt: profileUpdatedAt }, ...(studio ? [sam] : [])].map(member => ({
        kind: 'member', canLogIn: true, version: cursor(1), updatedAt: now, status: null, ...member,
      })),
      messagingChannels: studio ? [{
        channel: { id: channel.id, name: channel.name, kind: channel.kind, visibility: 'public',
          dmUserIds: null, updatedAt: now, archivedAt: null, avatar: null },
        membership: { role: 'member', hidden: false },
        read: { readSeq: 0, lastSeq: 0, unread: 0, mentions: 0, markedUnread: false, updatedAt: 0 },
      }] : [], userSettings: [...settings.values()],
      inboxUnread: 0, feedHighlightsUnread: feedUnread, tasks: items,
      sidebar: { cursor: position, revision, spaces, hidden: [], splits: [], folders: [], links: [],
        entries: [...entries(home, 'home', 'pin'), ...entries(work, 'work', 'plan')] },
      taskMemberships: items.map(({ id: taskId, agent, createdAt }, i) => {
        const mention = reads.get(agent.id);
        const unread = mention?.mentions ? { reason: 'mention', since: createdAt,
          agentId: agent.id, messageId: mention.firstMentionId } : null;
        return { taskId, userId, orderKey: key(i), returnedAt: null, joinedAt: createdAt, unread };
      }),
      conversationMentions: page.reads, conversationMentionsComplete: page.complete,
    });
    tallProfile?.tallLayout(result, sharedDocument);
    matrix?.project(result);
    if (rich) populate(result.sidebar, result.tasks, userId, studio, splitRatio);
    if (legacy) {
      // A built-in page from a pre-migration list is distinct from the member's
      // URL, task and channel. Only the old navigation key should disappear.
      const link = { id: 'l11111111111111111111111', title: 'Pipelines',
        link: { type: 'web', url: 'https://pipelines.example.invalid/' } };
      const { sidebar } = result;
      sidebar.links.push(link);
      const items = sidebar.entries.map(entry => entry.item);
      items.splice(4, 0, `channel:${channel.id}`, `link:${link.id}`);
      items.push('nav:pipelines');
      sidebar.entries = items.map((item, index) => ({ spaceId: 'home', item, widgetId: 'pin', orderKey: key(index) }));
    }
    function mark(agent) {
      agent.lastCursor = position;
      for (const child of agent.subtasks) mark(child);
    }
    for (const task of result.tasks) mark(task.agent);
    return result;
  }

  // This independent snapshot remains authoritative when notifications are missed or replayed.
  function apply({ type, payload }) {
    matrix?.apply(type, payload);
    if (type === 'task.updated' || type === 'agent.updated') {
      const record = type === 'task.updated' ? tasks.get(payload.taskId) : agents.get(payload.agentId);
      if (record) {
        Object.assign(record, payload.changes, { version: payload.version ?? record.version });
        if (owners && type === 'agent.updated' && payload.changes.subtasks) {
          record.subtasks = payload.changes.subtasks.map(child => agents.get(child.id) ?? child);
        }
      }
    } else if (type === 'feed.highlights.updated') feedUnread = payload.highlightsUnread;
    else if (type === 'user_settings.updated') settings.set(payload.setting.key, payload.setting);
    else if (type === 'conversation.read.updated') reads.set(payload.agentId, payload.read);
    else if (type === 'sidebar.updated') revision = payload.revision;
  }

  // Return one ordered batch. Keep references to the canonical children in the model.
  function reorder(agentId, afterId, mutationId, sequence) {
    const agent = agents.get(agentId);
    const parent = agents.get(agent?.parentAgentId);
    if (!parent || agent.archivedAt || afterId === agentId) return;
    const siblings = parent.subtasks.filter(child => child !== agent);
    const at = afterId == null ? 0 : siblings.findIndex(child => child.id === afterId) + 1;
    if (at === 0 && afterId != null) return;
    siblings.splice(at, 0, agent);
    const events = [];
    if (siblings.some((child, i) => parent.subtasks[i] !== child)) {
      parent.subtasks = siblings;
      const updatedAt = Date.now();
      function update(record, changes) {
        const version = cursor(++sequence);
        const payload = { agentId: record.id, previousVersion: record.version, version, changes: { ...changes, updatedAt } };
        if (mutationId) payload.mutationId = mutationId;
        events.push(envelope(sequence, 'agent.updated', payload));
        Object.assign(record, changes, { version, updatedAt });
      }
      for (const [i, child] of siblings.entries()) {
        if (child.subtaskOrderKey !== `a${i}`) update(child, { subtaskOrderKey: `a${i}` });
      }
      update(parent, { subtasks: siblings });
    }
    return { events, agent };
  }

  function search({ q, types, limit = 30 }) {
    const words = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const terms = words(q);
    const results = [];
    function add(type, target, fields) {
      if (types && !types.includes(type)) return;
      const parts = words(fields.title ?? fields.name);
      if (terms.length && terms.every(term => parts.some(w => w.startsWith(term)))) {
        results.push({ type, key: `${type}:${target}`, rank: results.length + 1, ...fields });
      }
    }
    for (const { id: taskId, agent, name, avatar, draft, about } of tasks.values()) {
      add('task', taskId, { taskId, agentId: agent.id, title: name, avatar, ...(about ? { about } : {}),
        joined: true, left: false, archived: false, draft });
    }
    if (studio) {
      add('task', id('t', 999999), { taskId: id('t', 999999), agentId: id('a', 999999), title: 'Retire old preview',
        joined: false, left: false, archived: true, draft: false, avatar: null });
      add('user', sam.id, { userId: sam.id, name: sam.name, username: sam.username });
      add('channel', channel.id, { channelId: channel.id, name: channel.name, kind: channel.kind, joined: true, archived: false, avatar: channel.avatar ?? null });
    }
    return { results: results.slice(0, limit), truncated: results.length > limit, partial: false };
  }
  function profile() {
    return { userId, name, email, status, photo: null, saved: true, version: profileVersion, updatedAt: profileUpdatedAt };
  }

  function setProfile(nextName, nextEmail, version) {
    name = nextName;
    email = nextEmail;
    profileVersion = version;
    profileUpdatedAt = Math.max(Date.now(), profileUpdatedAt + 1);
  }

  function setStatus(value, version) {
    status = value;
    profileVersion = version;
    profileUpdatedAt = value?.updatedAt ?? Date.now();
  }

  function devices() {
    if (accountDevices === 'empty') return { devices: [] };
    return { devices: [{
      id: `i-${id('d', 0)}`, current: true, name: 'Test notebook', kind: 'desktop', platform: 'macos',
      model: 'Notebook', osVersion: '15.1', appVersion: '1.0', account: true,
      servers: [{ id: (tenant ?? scopes[server]).serverId, name: serverName }],
      createdAt: new Date(now - 86400000).toISOString(), lastUsedAt: new Date(now).toISOString(),
    }] };
  }
  return { pictureTask: id => tasks.get(id), openDraft, composer: id => structuredClone(composers.get(id)),
    seedTasks, insertActivity, removeActivity, orderedTasks, snapshot, mentions, apply, search, devices, profile, setProfile, setStatus, taskRead, reorder };
}
