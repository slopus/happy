// The computer's side of PersonalBrowserLocalUITests' control hand-off: a second viewer,
// "MacBook", on the daemon's HTTP viewer stream, as the desktop attaches. Once the active tab's
// address holds `handoff` it takes control at 1200 × 800, then stays attached, acknowledging
// frames, for 90 seconds.
//
//   node handoff.mjs [/tmp/hab/agent/server.sock]
//
// The token is read from `token` beside the socket.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const socketPath = process.argv[2] ?? '/tmp/hab/agent/server.sock';
const token = readFileSync(join(dirname(socketPath), 'token'), 'utf8').trim();
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const log = (...words) => console.log(new Date().toISOString(), ...words);

function api(method, path, body) {
    return new Promise((done, fail) => {
        const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
        const headers = { Authorization: `Bearer ${token}` };
        if (payload) Object.assign(headers, { 'Content-Type': 'application/json', 'Content-Length': payload.length });
        const request = http.request({ socketPath, path, method, headers }, (response) => {
            const chunks = [];
            response.on('data', (chunk) => chunks.push(chunk));
            response.on('end', () => {
                const text = Buffer.concat(chunks).toString('utf8');
                done({ status: response.statusCode, json: text ? JSON.parse(text) : null });
            });
        });
        request.on('error', fail);
        if (payload) request.write(payload);
        request.end();
    });
}

/** The viewer stream: `[u8 kind][u32 BE length][payload]`, kind 1 JSON and kind 2 a frame packet. */
function attach(name, onMessage, onFrame) {
    const request = http.request({
        socketPath, method: 'GET', path: `/v0/browser/stream?name=${encodeURIComponent(name)}`,
        headers: { Authorization: `Bearer ${token}` },
    }, (response) => {
        let buffered = Buffer.alloc(0);
        response.on('data', (chunk) => {
            buffered = Buffer.concat([buffered, chunk]);
            while (buffered.length >= 5) {
                const length = buffered.readUInt32BE(1);
                if (buffered.length < 5 + length) break;
                const payload = buffered.subarray(5, 5 + length);
                if (buffered[0] === 1) onMessage(JSON.parse(payload.toString('utf8')));
                else if (buffered[0] === 2) {
                    const headerLength = payload.readUInt32BE(0);
                    onFrame(JSON.parse(payload.subarray(4, 4 + headerLength).toString('utf8')));
                }
                buffered = buffered.subarray(5 + length);
            }
        });
    });
    request.end();
    return request;
}

const activeAddress = async () => {
    const browser = (await api('GET', '/v0/browser')).json?.browser;
    return browser?.tabs?.find((tab) => tab.id === browser.activeTabId)?.url ?? '';
};
while (!(await activeAddress()).includes('handoff')) await sleep(100);
log('handoff seen');

let viewerId = null;
let frames = 0;
const send = (messages) => api('POST', `/v0/browser/viewers/${viewerId}/messages`, { messages });
const stream = attach('MacBook', (message) => {
    if (message.type === 'hello') viewerId = message.viewerId;
    if (message.type === 'error') log('error', JSON.stringify(message));
}, (header) => {
    frames += 1;
    if (viewerId) void send([{ type: 'ack', frameId: header.frameId }]);
});
while (viewerId === null) await sleep(50);
await send([{ type: 'viewport', width: 1200, height: 800, deviceScaleFactor: 1 }, { type: 'control' }]);
log('control taken by', viewerId);
for (let second = 0; second < 90; second += 5) {
    await sleep(5000);
    const browser = (await api('GET', '/v0/browser')).json?.browser;
    log('controller', browser?.viewers?.find((viewer) => viewer.id === browser.controllerId)?.name ?? null, 'frames', frames);
}
stream.destroy();
log('closed');
