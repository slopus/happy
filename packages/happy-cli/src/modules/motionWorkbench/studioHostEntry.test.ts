import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import { studioHostEntry } from './studioHostEntry';

function mount(viewProtocol?: number) {
 const messages: any[] = []; let props: any, port: any;
 const root = { render: (node: any) => { props = node.props; props.ref({ prepareProjectReopen: async () => {}, dispatch() {} }); }, unmount() {} };
 const sandbox = {
  React: { createElement: (_component: unknown, props: unknown) => ({ props }) },
  createRoot: () => root, Studio: {}, composition: {}, schema: {}, buildId: 'build',
  createOperationTransport: () => ({ subscribe() {}, read: () => ({}), close() {}, flush: async () => {} }),
  createDirectWorkRuntime: () => ({}),
  window: { addEventListener() {} }, document: { getElementById: () => ({}), querySelector: () => ({ content: 'nonce' }) },
  parent: { postMessage() {} }, MutationObserver: class { observe() {} disconnect() {} },
  MessageChannel: class { port1: any; port2 = {}; constructor() { port = this.port1 = { postMessage: (value: unknown) => messages.push(value), close() {} }; } },
  crypto: { randomUUID: () => '00000000-0000-4000-8000-000000000001' },
  URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} }, Blob,
  setTimeout: () => 1, clearTimeout() {},
 };
 runInNewContext(studioHostEntry.replace(/^import .*;$/gm, ''), sandbox);
 port.onmessage({ data: { type: 'paws-motion-connect', state: { document: { revision: 1 } }, assets: [], ...(viewProtocol ? { viewProtocol } : {}) } });
 return { messages, port, props };
}
const view = { revision: 1, buildId: 'build', documentRevision: 1, generation: 'generation', playback: { time: 2, playing: false }, selection: { instances: ['root'], keys: [], markers: [] } };
it('keeps the real legacy handshake usable without sending an unsupported view RPC', async () => {
 const frame = mount(); frame.props.onContextChange(view);
 expect(frame.messages.filter(message => message.type === 'view')).toEqual([]);
 await frame.port.onmessage({ data: { type: 'prepare-close', id: 1 } });
 expect(frame.messages).toContainEqual({ type: 'close-ready', id: 1 });
 await frame.port.onmessage({ data: { type: 'context', id: 2 } });
 expect(frame.messages).toContainEqual({ type: 'context', id: 2, value: view });
});
it('publishes the actual view after the modern parent explicitly negotiates it', async () => {
 const frame = mount(1); frame.props.onContextChange(view);
 const published = frame.messages.find(message => message.type === 'view');
 expect(published.input).toEqual(view);
 await frame.port.onmessage({ data: { type: 'result', id: published.id, value: { recorded: true } } });
});
