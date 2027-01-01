// An opt-in visual profile. Identifiers, ownership and task/agent versions are
// inherited from the two-owner data. New Tab is a user action, never a fake row.
export function setupTall(tasks, agents, now, sharedDocument) {
  const quest = tasks[1], root = quest.agent;
  quest.name = root.title = 'Refresh the desktop';
  quest.about = root.about = { kind: 'quest', id: root.id, format: 1 };
  root.status = 'working';
  root.subagents = { total: 3, running: 3 };
  const [active, waiting, question] = root.subtasks;
  active.status = 'thinking';
  active.subagents = { total: 2, running: 1 };
  active.subtasks[0].status = 'working';
  waiting.status = 'running_tools';
  waiting.wait = { startedAt: now - 30000, dueAt: now + 3600000 };
  question.status = 'running_tools';
  question.pendingQuestionId = 'q10000000000000000000005';
  const folded = tasks[6].agent;
  const child = { ...folded, id: 'a10000000000000000900006', title: 'Proofread the notes', parentAgentId: folded.id,
    managedByAnotherAgent: true, subtask: true, subtaskOrderKey: 'a0', subtasks: [] };
  agents.set(child.id, child);
  folded.subtasks.push(child);
  folded.subagents = { total: 1, running: 0 };
  // All tasks use server visibility. Sharing is a separate pair of fields.
  tasks[8].private = true;
  tasks[8].sharedWith = [tasks[1].ownerUserId];
  if (sharedDocument) {
    const task = tasks[8];
    task.about = task.agent.about = { kind: 'document', id: task.agent.id, format: 1 };
  }
  tasks[10].private = true;
}

export function tallConfig(sharedDocument) {
  const kinds = sharedDocument ? ['document', 'todo_list', 'quest'] : ['quest'];
  return {
    featureFlags: sharedDocument ? ['quests', 'documents'] : ['quests'],
    taskContentKinds: kinds.map(kind => ({ kind, format: 1 })),
  };
}

export function tallLayout(snapshot, sharedDocument) {
  snapshot.health.capabilities.taskRepositories = true;
  snapshot.health.capabilities.questMissions = true;
  if (sharedDocument) {
    Object.assign(snapshot.health.capabilities, { privateTasks: true, privateDocumentShares: true, sharePeople: true });
  }
  const { sidebar } = snapshot;
  sidebar.spaces[0].widgets.unshift({ id: 'small', kind: 'icons', orderKey: 'Zz' });
  const pins = sidebar.entries.filter(entry => [snapshot.tasks[4], snapshot.tasks[5]].some(t => entry.item === `task:${t.id}`));
  for (const entry of pins) entry.widgetId = 'small';
  sidebar.entries = [...pins, ...sidebar.entries.filter(entry => !pins.includes(entry))];
}

export function checkouts(tasks, now, initial, visibleLines = false) {
  const computer = { id: 'ac000000-0000-4000-8000-000000000001', name: 'Test Mac' };
  const changes = new Map([[2, [110000, 0]], [visibleLines ? 3 : 6, [249, 88]]]);
  function row(n) {
    const task = tasks[n - 1], agentId = task.agent.id;
    const folder = 'workspace';
    const branch = `work/${n}`;
    const checkoutId = `c${String(n).padStart(23, '0')}`;
    const [insertions, deletions] = changes.get(n);
    const checkout = { checkoutId, agentId, folder, branch, status: 'ready', scoped: false, computer,
      changes: { changedFiles: n === 2 ? 47 : 4, insertions, deletions, comparison: null } };
    const repo = { repositoryId: 'r10000000000000000000001', name: 'Workspace', path: 'studio/workspace',
      host: 'github.com', avatar: null, avatarUrl: null, checkouts: [checkout] };
    return { taskId: task.id, agentId, repositories: [repo] };
  }
  function set(n, insertions, deletions, version) {
    if (![2, 3, 6].includes(n)) throw Error('Select a tracked task');
    const prior = changes.has(n) ? row(n) : null;
    if (insertions === null && prior) {
      changes.delete(n);
      const { checkoutId, folder, agentId } = prior.repositories[0].checkouts[0];
      return ['checkout.deleted', { agentId, checkoutId, folder }];
    }
    if (![insertions, deletions].every(v => Number.isSafeInteger(v) && v >= 0)) throw Error('Expected line counts');
    changes.set(n, [insertions, deletions]);
    const { agentId, repositories } = row(n);
    const { checkouts, ...repository } = repositories[0];
    const { checkoutId: id, folder, branch, status, changes: counts } = checkouts[0];
    return ['checkout.updated', { agentId, checkout: { id, agentId, computerId: computer.id, folder, repository,
      branch, status, sourceRef: 'main', sourceCommit: 'a'.repeat(40), head: 'b'.repeat(40), error: null,
      version, createdAt: now - 60000, updatedAt: now + ++initial, changes: counts } }];
  }
  return { snapshot: () => structuredClone({ tasks: [...changes.keys()].sort((a,b) => a-b).map(row) }), set };
}

// The work shown in the sidebar consists of conversation children. This
// synthetic quest has no separate mission nodes, feed items or grant tokens.
export function questBodies(snapshot) {
  const task = snapshot.tasks.find(t => t.about?.kind === 'quest');
  if (!task) return { list: { quests: [] } };
  const { ownerUserId, creatorAgentId, avatar, createdAt, updatedAt, name } = task;
  const id = task.agent.id;
  const states = { total: 0, todo: 0, active: 0, blocked: 0, done: 0, canceled: 0 };
  const progress = { ...states, blockedOnPeople: 0, blockedOn: [], missions: states };
  const spend = { costUsd: 0, costComplete: true, creditsUsd: 0 };
  const summary = { status: 'active', category: 'active', progress, workers: 0, openNeeds: 0, spend };
  const common = { id, taskId: task.id, agentId: id, avatar, ownerUserId, creatorAgentId, private: task.private,
    createdAt, updatedAt, taskVersion: task.version };
  const quest = { ...common, name, version: updatedAt, summary };
  const empty = () => ({ quest: [], mission: [], task: [] });
  function statuses(root) {
    const labels = root ? ['planned', 'active'] : ['todo', 'in_progress', 'in_review'];
    const tone = { todo: 'neutral', active: 'info', blocked: 'danger', done: 'success', canceled: 'neutral' };
    return [...labels, 'blocked', 'done', 'canceled'].map((id, index) => {
      const category = index === 0 ? 'todo' : index < labels.length ? 'active' : id;
      const label = id === 'todo' ? 'To do' : id[0].toUpperCase() + id.slice(1).replace('_', ' ');
      return { id, label, enabled: true, category, order: index * 10, tone: tone[category] };
    });
  }
  const view = { fields: empty(), statuses: { quest: statuses(true), mission: statuses(false), task: statuses(false) } };
  const node = { ...common, ...summary, kind: 'quest', questId: id, missionId: null, title: name,
    fields: {}, blockedOn: [], blockedReason: null, assignees: [], rank: 'a0', archived: false, workers: [],
    version: 1, grants: [], path: [], documentId: `${id}.doc`, workflowDocumentId: null,
    view, ownView: {}, ownStatusesAdded: empty(), viewVersion: 1, counts: { feed: 0, artifacts: 0, posts: 0 },
    canGrant: false };
  return { list: { quests: [quest] }, detail: { node }, item: { quest } };
}
