// Optional Studio-only data to separate a member's task mark from an agent's
// completed turn and a conversation mention. Notification UI preferences stay
// in the client. Baseline Tall retains its independent activity and mention.
export function matrix() {
  const memberships = new Map();
  let channelRead, channelMember;
  function seed(home, now) {
    memberships.clear();
    function settle(agent) {
      agent.status = 'idle';
      agent.wait = agent.pendingQuestionId = agent.unread = null;
      agent.subagents.running = 0;
      for (const child of agent.subtasks) settle(child);
    }
    settle(home[1].agent);
    channelRead = { readSeq: 4, lastSeq: 4, unread: 0, mentions: 0, markedUnread: false,
      updatedAt: now - 5000, firstMentionId: null };
    channelMember = { role: 'member', hidden: false, notify: 'all', notifyInherited: false, joinedAt: now - 300000 };
  }
  function project(snapshot) {
    for (const member of snapshot.taskMemberships) {
      if (memberships.has(member.taskId)) member.unread = structuredClone(memberships.get(member.taskId));
    }
    const joined = snapshot.messagingChannels[0];
    joined.read = structuredClone(channelRead);
    joined.membership = structuredClone(channelMember);
    Object.assign(joined.channel, { defaultNotify: 'all', lastSeq: 4, memberCount: 2 });
    snapshot.sidebar.entries.push({ item: `channel:${joined.channel.id}`, widgetId: null, spaceId: 'home', orderKey: 'a000099' });
  }
  function apply(type, payload) {
    if (type === 'task.membership.updated') memberships.set(payload.membership.taskId, payload.membership.unread);
    if (type === 'messaging.read.updated') channelRead = payload.read;
    if (type === 'messaging.member.updated') channelMember = payload.membership;
  }
  return { seed, project, apply };
}

export function readEvents(snapshot, target, state, now, version) {
  const root = snapshot.tasks[1].agent;
  const member = snapshot.taskMemberships.find(m => m.taskId === snapshot.tasks[1].id);
  const { userId, taskId } = member;
  if (target === 'channel') {
    const { channel: { id: channelId }, read, membership } = snapshot.messagingChannels[0];
    if (state === 'manual' || state === 'read') {
      if (read.markedUnread === (state === 'manual')) return [];
      return [['messaging.read.updated', { channelId, read: { ...read, markedUnread: state === 'manual', updatedAt: now } }]];
    }
    if (state !== 'mute' && state !== 'unmute') throw Error('Invalid channel state');
    const notify = state === 'mute' ? 'none' : 'all';
    if (membership.notify === notify) return [];
    const { role, joinedAt } = membership;
    return [['messaging.member.updated', { channelId, userId, member: { userId, role, joinedAt },
      membership: { ...membership, notify, notifyInherited: false } }]];
  }
  const agent = { quest: root, child: root.subtasks[0], deep: root.subtasks[0].subtasks[1] }[target];
  if (!agent?.id) throw Error('Unknown unread target');
  const agentId = agent.id;
  const events = [];
  const mark = unread => events.push(['task.membership.updated', { membership: { ...member, unread } }]);
  const turn = unread => events.push(['agent.updated', { agentId, previousVersion: agent.version,
    version, changes: { unread, updatedAt: now } }]);
  const read = data => events.push(['conversation.read.updated', { agentId: data.agentId, read: data }]);
  if (state === 'new_messages' && target === 'quest') {
    if (!member.unread) mark({ reason: 'new_messages', since: now });
  } else if (state === 'turn_finished' && target !== 'quest') {
    if (!agent.unread) turn({ reason: 'turn_finished', since: now });
  } else if (state === 'mention') {
    const existing = snapshot.conversationMentions.find(r => r.agentId === agentId);
    if (existing) return [];
    const messageId = `m${agentId.slice(1)}`;
    if (!member.unread) mark({ reason: 'mention', since: now, agentId, messageId });
    read({ agentId, taskId, userId, mentions: 1, firstMentionId: messageId,
      readAt: null, seenAt: null, readMessageId: null });
  } else if (state === 'read') {
    if (agent.unread && target !== 'quest') turn(null);
    if (member.unread && (target === 'quest' || member.unread.agentId === agentId)) mark(null);
    for (const position of snapshot.conversationMentions) {
      if (position.taskId === taskId && (target === 'quest' || position.agentId === agentId)) {
        read({ ...position, mentions: 0, firstMentionId: null });
      }
    }
  } else throw Error('Unsupported read state for this target');
  return events;
}
