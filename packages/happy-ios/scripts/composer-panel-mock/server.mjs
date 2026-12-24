// Run with `scripts/run-mock-test.sh composer-panel-mock`. One synthetic
// task supplies model, effort and permission choices. All edits stay local.
import { createServer } from 'node:http';

const { TEST_RUNNER_AGENT_TOKEN: token, TEST_RUNNER_COMPOSER_PANEL_ROW: title } = process.env;
if (!token || !title) throw new Error('Start this fixture through run-mock-test.sh');

const health = { ready: true, version: { protocol: 27 }, capabilities: { sidebarOperations: true } };
const defaults = { providerId: 'claude', modelId: 'anthropic/opus-5', permissionMode: 'auto' };
const models = {
    'anthropic/opus-5': { name: 'Opus 5', efforts: ['medium', 'high'], defaultEffort: 'medium' },
    'anthropic/sonnet-5': { name: 'Sonnet 5', efforts: ['medium', 'high'], defaultEffort: 'medium' },
};
const config = {
    node: { name: 'Test Mac' }, defaults, models,
    providers: { claude: { type: 'claude', enabled: true, models: Object.keys(models).map(id => ({ id, enabled: true })) } },
};
const agent = {
    id: 'panel-agent', workspaceId: 'w-panel-agent', title, status: 'idle', subtasks: [],
    lastActivityAt: Date.now(), ...defaults, effort: 'medium',
};
const desktop = {
    cursor: 'c1', health, profile: { userId: null }, userSettings: [], bots: [],
    tasks: [{ id: 'panel', name: title, agent }], taskMemberships: [{ taskId: 'panel', orderKey: 'a', returnedAt: null }],
    taskPins: null, surfaces: [], projects: [], workspaces: [],
};
const base = `/v0/agents/${agent.id}`;
const replies = new Map([
    ['/v0/health', health], ['/v0/config', { config }], ['/v0/bootstrap/desktop', desktop],
    ['/v0/artifacts', { artifacts: [] }], ['/v0/usage', { usage: [] }],
    [base, { agent }], [`${base}/bootstrap`, { agent, pending: [] }],
    [`${base}/messages`, { runs: [], hasMore: false }], [`${base}/draft`, { draft: { value: null, updatedAt: null } }],
]);

const server = createServer(async (request, response) => {
    if (request.headers.authorization !== `Bearer ${token}`) return response.writeHead(403).end();
    if (request.headers.accept === 'text/event-stream') {
        response.writeHead(200, { 'Content-Type': 'text/event-stream' });
        response.write('event: hello\ndata: {"cursor":"c1","resumed":true}\n\n');
        const heartbeat = setInterval(() => response.write(': heartbeat\n\n'), 3000);
        response.on('close', () => clearInterval(heartbeat));
        return;
    }
    const path = request.url.split('?')[0];
    let reply;
    if (request.method === 'GET') reply = replies.get(path);
    else if (request.method === 'PUT' && path === `${base}/draft`) {
        try {
            let body = '';
            for await (const chunk of request) body += chunk;
            const { draft, updatedAt } = JSON.parse(body);
            reply = { draft: { value: draft, updatedAt } };
            replies.set(path, reply);
        } catch { return response.writeHead(400).end(); }
    } else if (request.method === 'POST' && ['/v0/git/watch', '/v0/usage/refresh'].includes(path)) reply = {};
    if (!reply) return response.writeHead(404).end();
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(reply));
});
server.listen(0, '127.0.0.1', () => console.log(JSON.stringify({ port: server.address().port })));
