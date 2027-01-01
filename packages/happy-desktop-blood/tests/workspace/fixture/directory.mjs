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

// Only Studio has visible repositories in this synthetic directory. The
// response is deliberately ordered differently from a client-side name sort.
export function repositoryList(server) {
  const host = 'git.example.invalid';
  return { repositories: server === 'Studio' ? [
    { id: 'r10000000000000000000001', name: 'Workspace', host, path: 'studio/workspace', defaultBranch: 'main' },
    { id: 'r10000000000000000000002', name: 'Design tools', host, path: 'studio/design-tools', defaultBranch: null },
  ] : [] };
}

// Read-only summaries. The last path has the highest pick rank, which moves
// it to the first page. No skill content or executable files are served.
export function skillPage(server, params, cursor, now, missingPack = false) {
  const rawLimit = params.get('limit') ?? '50';
  const rawCursor = params.get('pageCursor') ?? '0';
  const order = params.get('order') ?? 'picked';
  const limit = Number(rawLimit), offset = Number(rawCursor);
  if (!/^\d+$/.test(rawLimit) || limit < 1 || limit > 100 || !/^\d{1,512}$/.test(rawCursor) ||
      !Number.isSafeInteger(offset) || !['picked', 'path'].includes(order)) return null;
  const total = server === 'Studio' ? 103 : 0;
  const end = Math.min(total, offset + limit);
  const skills = [];
  for (let i = offset; i < end; i++) {
    const number = order === 'path' ? i + 1 : (i === 0 ? total : i);
    const name = `studio-review-${String(number).padStart(3, '0')}`;
    const invalid = number === 2;
    const pack = { id: 'team', title: 'Studio reviews', source: { type: 'team' } };
    skills.push({ id: `team.${name}`, path: `team/${name}`, name,
      description: invalid ? '' : `Review the Studio checklist for project ${number}.`,
      status: invalid ? 'invalid' : 'ready', enabled: true,
      error: invalid ? 'Missing description' : null, updatedAt: invalid ? 0 : now,
      version: number.toString(16).padStart(64, '0'), plugin: null,
      // Opt-in malformed input for a UI fallback test. Cloud normally sends the pack.
      ...(missingPack && number === 3 ? {} : { pack }),
      usage: number === total ? { mine: { picks: 1, lastPickedAt: now }, team: null, score: 1 } : null });
  }
  return { skills, nextPageCursor: end < total ? String(end) : null, cursor };
}
