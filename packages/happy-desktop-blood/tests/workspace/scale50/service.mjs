import assert from 'node:assert/strict';
import { startCloud } from '../../auth/fixtures/cloud.mjs';
import { createWorkspace } from '../fixture/workspace.mjs';
import { createReplay } from '../load/replay.mjs';
import { account, servers, task } from './manifest.mjs';

// A single authenticated listener serves all fifty logical workspaces. Test
// controls stay in this process and are never added to the client or the API.
export async function startScale({ webServer = 'scale01', delayMs = 0, serve, ...options } = {}) {
  assert(servers.some(server => server.key === webServer), 'Unknown test server');
  const fixture = createWorkspace({ populated: true, avatars: true, ...options, scale: { account, servers, task } });
  let cloud;
  try {
    cloud = await startCloud({ webServer, delayMs, serve, scale: servers, avatars: true, workspace: fixture.workspace });
    assert.match(cloud.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
    const server = key => {
      assert(servers.some(item => item.key === key), 'Unknown test server');
      return fixture.server(key);
    };
    return { cloud, fixture, server, holdAll: fixture.holdAll,
      replay(key = 'scale11') {
        const selected = server(key);
        assert.equal(selected.metrics().activeStreams, 1, 'Open the requested server and wait for a stream');
        return createReplay(selected);
      },
      async close() { fixture.close(); await cloud.close(); },
    };
  } catch (error) {
    fixture.close();
    await cloud?.close();
    throw error;
  }
}

if (import.meta.main) {
  const service = await startScale({ webServer: process.argv[2], delayMs: Number(process.argv[3] ?? 0) });
  console.log(JSON.stringify({ origin: service.cloud.origin, servers: servers.length }));
  let closing = false;
  async function stop() {
    if (closing) return;
    closing = true;
    await service.close();
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
