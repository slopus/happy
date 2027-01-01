// Focused reads for the same synthetic joined channel as the sidebar and search.
export function channelReply(state, channelId, op, now) {
  const joined = state.messagingChannels.find(x => x.channel.id === channelId);
  if (!joined) return null;
  const joinedAt = now - 300000;
  const membership = { joinedAt, notify: 'all', notifyInherited: false, ...joined.membership };
  const { teammates, cursor } = state;
  if (op === 'channelAgent') return { agentId: null };
  if (op === 'channelMessages') return { messages: [], referencedMessages: [], nextBeforeSeq: null,
    nextAfterSeq: null, linkPreviews: [], cursor };
  if (op === 'channelMembers') return { members: teammates.map(({ id: userId }) => ({ userId, role: 'member', joinedAt })) };
  return { channel: { topic: '', createdBy: state.profile.userId, createdAt: joinedAt,
    lastSeq: joined.read.lastSeq, lastMessageAt: null, memberCount: teammates.length, version: cursor,
    isDefault: false, defaultNotify: 'all', agentsWorking: [], canEdit: true, ...joined.channel },
    membership, read: { firstMentionId: null, ...joined.read }, pins: [], pinsRevision: 0 };
}

export function teamList(accountId, memberCount, version, now) {
  const team = (kind, name, people, count, id = kind, teams = []) => ({
    id, kind, name, description: '', color: 'gray', image: null, permissions: [], people, teams,
    memberCount: count, version, createdAt: now - 60000, updatedAt: now,
  });
  return { teams: [
    team('owners', 'Owners', [accountId], 1), team('members', 'Members', null, memberCount),
    team('shared_bots', 'Shared bots', null, 0), team('external_users', 'External users', null, 0),
    team('custom', 'Design', [], 1, 'design', ['reviewers']),
    team('custom', 'Reviewers', [accountId], 1, 'reviewers'),
  ] };
}
