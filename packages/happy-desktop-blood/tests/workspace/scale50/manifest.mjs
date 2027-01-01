// Public synthetic identities shared by the Cloud, workspace and UI checks.
// Materialize only the selected server's tasks. No target loads these in production.
const places = ['Alder', 'Beacon', 'Cedar', 'Delta', 'Elm', 'Fern', 'Grove', 'Harbor', 'Iris', 'Juniper'];
const teams = ['Studio', 'Research', 'Design', 'Operations', 'Engineering'];
const actions = ['Review', 'Plan', 'Prepare', 'Organize', 'Update', 'Verify', 'Publish', 'Audit'];
const subjects = ['design tokens', 'the launch brief', 'the release checklist', 'notification rules',
  'project milestones', 'the accessibility report', 'onboarding copy', 'a design review',
  'the support rotation', 'image previews', 'the test plan', 'the weekly report', 'desktop shortcuts'];

export const account = Object.freeze({
  accountId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Avery Chen', email: 'avery@example.test',
});

export const servers = Object.freeze(Array.from({ length: 50 }, (_, i) => {
  const number = i + 1;
  const serial = String(number).padStart(2, '0');
  const key = `scale${serial}`;
  return Object.freeze({
    key, slug: key, number, accountId: account.accountId,
    serverId: `06f01a00-0000-4000-8000-0000000000${serial}`,
    userId: `u${serial}${'0'.repeat(20)}1`, instanceId: `i${serial}${'0'.repeat(20)}2`,
    name: `${places[i % 10]} ${teams[Math.floor(i / 10)]}`,
    rows: number <= 10 ? 500 : number <= 25 ? 1000 : number <= 40 ? 2000 : 5000,
  });
}));

export function task(server, ordinal) {
  if (!Number.isSafeInteger(ordinal) || ordinal < 1 || ordinal > server.rows) {
    throw RangeError('Session ordinal outside this server');
  }
  const prefix = String(server.number).padStart(2, '0');
  const suffix = `${prefix}${String(ordinal).padStart(21, '0')}`;
  const token = `S${prefix}T${String(ordinal).padStart(5, '0')}`;
  const action = actions[(ordinal + server.number) % actions.length];
  const subject = subjects[(ordinal + server.number * 7) % subjects.length];
  return { taskId: `t${suffix}`, agentId: `a${suffix}`, title: `${action} ${subject} · ${token}`, token };
}

export function manifest() {
  return { account, servers: servers.map(server => ({
    ...server, first: task(server, 1), middle: task(server, server.rows / 2), last: task(server, server.rows),
  })) };
}

if (import.meta.main) console.log(JSON.stringify(manifest(), null, 2));
