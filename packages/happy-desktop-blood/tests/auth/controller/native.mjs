import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {startCloud} from '../fixtures/cloud.mjs';
import {readFileSync} from 'node:fs';
import {action, bounded, counter, harbor, orbit, phase, studio} from './common.mjs';

const launch = 10, enter = 11, deferSave = 12, finishSave = 13, held = 9000;
const barrier = 14, drained = 9001;
const deferGrant = 16, deliverGrant = 17, heldGrant = 9002;
const choosing = 7, reorder = 19, end = 21, inspectLinks = 22, inspectAdding = 23;
const fixture = JSON.parse(readFileSync(new URL('../fixtures/accounts.json', import.meta.url)));
const requestTarget = index => `15 ${fixture[0].servers[index].serverId}`;
const cold = {authorize: 1, identity: 1, session: 1, servers: 1, grant: 1};
const cloud = await startCloud();
const check = counter(cloud);
const dir = process.env.TMPDIR;
let child, lines;

// One monotonic runner clock includes both pipes and the Mac main queue.
// Defer logging until the measured actions finish.
const times = [];
const paused = [], resumed = [];
let submitted = 0;
function timed(label, start) {
    times.push([label, performance.now() - start]);
}

function samples(label, values) {
    if (!values.length) return;
    const ordered = values.toSorted((a, b) => a - b);
    const percentile = n => ordered[Math.ceil(n * ordered.length) - 1].toFixed(3);
    console.log(`TIMING ${label} n=${values.length} p50=${percentile(.5)} p95=${percentile(.95)} ` +
        `max=${percentile(1)} ms at_or_above_25ms=${values.filter(value => value >= 25).length} ` +
        `in_order_ms=${values.map(value => value.toFixed(3)).join(',')}`);
}

async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    child.kill();
    await bounded(exited, 'native process exit');
}

function send(...commands) { child.stdin.write(commands.join('\n') + '\n'); }

async function restart() {
    await stop();
    child = spawn(`${dir}/probe`, [], {stdio: ['pipe', 'pipe', 'inherit'], env: {
        ...process.env, HAPPY_BLOOD_QA_ORIGIN: cloud.origin, HAPPY_BLOOD_PROFILE: `${dir}/profile`,
    }});
    await once(child, 'spawn');
    lines = createInterface({input: child.stdout})[Symbol.asyncIterator]();
    send(launch);
}

async function next() {
    const {done, value} = await lines.next();
    assert(!done, 'Native session probe ended unexpectedly');
    assert.match(value, /^\d+$/);
    return Number(value);
}

function waitFor(target, allowed) {
    return bounded((async () => {
        for (;;) {
            const value = await next();
            if (value % 10000 === target) return value;
            if (allowed) assert(allowed.includes(value % 10), `Unexpected phase ${value % 10}`);
        }
    })(), `state ${target}`);
}

async function expectNext(target, count = 1) {
    for (let i = 0; i < count; i++) assert.equal(await bounded(next(), `state ${target}`), target);
}

async function assertLinks(expected) {
    send(inspectLinks);
    await waitFor(6200 + 10 * expected.length + expected[0], [phase.ready]);
    await expectNext(7000 + (expected[1] ?? 0));
}

function signInCalls() {
    const stats = cloud.stats();
    return ['authorize', 'identity', 'session', 'servers', 'grant', 'refresh'].map(name => stats[name]?.calls ?? 0);
}

async function settleChooser(allowed = [phase.authorizing, phase.connecting]) {
    await waitFor(choosing, allowed);
    // The account write can repeat the chooser event before the first key.
    // The ordered read must finish behind it, without another Cloud request.
    const before = signInCalls();
    send(barrier);
    await waitFor(drained, [choosing]);
    send(action.inspect);
    await expectNext(choosing);
    assert.deepEqual(signInCalls(), before, 'Unexpected sign-in request while saving the chooser');
}

async function openStudio() {
    send(enter);
    await settleChooser();
    send(enter);
    await waitFor(studio, [phase.connecting]);
    await assertLinks([1]);
}

try {
    await restart();
    await waitFor(phase.signedOut, [phase.boot]);
    send(enter, ...Array(30).fill(action.login));
    await settleChooser();
    check('Thirty extra sign-ins share one directory and no server grant before the chooser',
        {authorize: 1, identity: 1, session: 1, servers: 1});
    await restart();
    await settleChooser([phase.boot]);
    check('The saved chooser reopens without another sign-in, directory read or server grant', {});
    const choice = performance.now();
    send(enter);
    await waitFor(phase.connecting);
    timed('Enter to connecting', choice);
    const first = await waitFor(studio, [phase.connecting]);
    timed('Enter through loopback grant and selected profile write', choice);
    await assertLinks([1]);
    check('Enter links just the selected server', {grant: 1});
    const fetch = cloud.hold('grant');
    const adding = performance.now();
    send(action.switch, inspectAdding);
    await expectNext(first);
    await expectNext(8001);
    timed('Unlinked choice to pending addition while Studio stays active', adding);
    await bounded(fetch.reached, 'new server grant');
    send(action.staleFrame, 1000, ...Array(30).fill(action.switch));
    await expectNext(first, 32);
    await assertLinks([1]);
    check('The first grant is shared without changing the open workspace', {grant: 1});
    send(requestTarget(0));
    await expectNext(first);
    fetch.release();
    await assertLinks([1]);
    check('Choosing the current server cancels the unlinked addition', {});
    const accepted = performance.now();
    send(action.switch);
    await waitFor(orbit, [phase.ready]);
    timed('Unlinked choice through loopback grant to Orbit', accepted);
    await assertLinks([2, 1]);
    const dragged = performance.now();
    send(reorder);
    await waitFor(orbit, [phase.ready]);
    await assertLinks([1, 2]);
    timed('Reorder through verified linked positions', dragged);
    check('The fresh order is Orbit then Studio and moving Studio first leaves Orbit active', {grant: 1});
    send(requestTarget(0), action.reconcile);
    await waitFor(studio + 100, [phase.ready]);
    const burst = Array.from({length: 21}, (_, i) => [requestTarget(i % 2 === 0 ? 1 : 0), action.reconcile]);
    const queued = performance.now();
    send(...burst.flat());
    submitted = burst.length;
    let switched = 0;
    for (let i = 0; i < burst.length; i++) {
        const server = i % 2 === 0 ? orbit : studio;
        const selected = await waitFor(server + 5000, [phase.ready]);
        paused.push(performance.now() - queued);
        assert(Math.floor(selected / 10000) > Math.floor(switched / 10000));
        switched = await waitFor(server + 100, [phase.ready]);
        resumed.push(performance.now() - queued);
        assert.equal(Math.floor(selected / 10000), Math.floor(switched / 10000));
    }
    assert.notEqual(Math.floor(first / 10000), Math.floor(switched / 10000));
    for (let i = 0; i < 2; i++) {
        send(barrier);
        await waitFor(drained, [phase.ready]);
    }
    await assertLinks([1, 2]);
    check('Twenty-one warm switches keep the manual order and end on Orbit without more grants', {});

    const slow = cloud.hold('servers');
    await restart();
    const local = await waitFor(orbit + 5000, [phase.boot]);
    await assertLinks([1, 2]);
    send(1000, 1000, 1000, action.staleFrame);
    await expectNext(local, 4);
    check('Fresh process opens the last saved server with no network request', {});
    const background = performance.now();
    send(action.reconcile, action.reconcile);
    await bounded(slow.reached, 'directory request');
    timed('Reconcile to held directory request arriving at responder', background);
    await expectNext(local, 2);
    const release = performance.now();
    slow.release();
    const restored = await waitFor(orbit + 100, [phase.ready]);
    timed('Directory release to resumed scope', release);
    assert.equal(Math.floor(local / 10000), Math.floor(restored / 10000));
    await assertLinks([1, 2]);
    check('The first local frame triggers one directory check and preserves the manual order', {servers: 1});

    const renewal = cloud.hold('refresh');
    send(...Array(50).fill(action.rejected));
    await bounded(renewal.reached, 'renewal');
    await expectNext(restored, 50);
    renewal.release();
    assert.equal(await waitFor(orbit + 200, [phase.ready]), restored + 100);
    check('Fifty rejected requests share one refresh', {refresh: 1});
    send(action.stale);
    await expectNext(restored + 100);
    check('Stale epoch is ignored', {});
    send(3571000);
    assert.equal(await waitFor(orbit + 300, [phase.ready]), restored + 200);
    check('Scheduled renewal keeps the workspace', {refresh: 1});
    for (const delay of [3571000, 1000, 4000]) {
        cloud.failNext('refresh', 503);
        const attempt = performance.now();
        send(delay);
        await expectNext(restored + 200, 2);
        timed(`Refresh failure after ${delay} virtual ms through 503`, attempt);
    }
    const retry = performance.now();
    send(15000);
    assert.equal(await waitFor(orbit + 400, [phase.ready]), restored + 300);
    timed('Recovery after 15000 virtual ms through refreshed credential', retry);
    check('An outage backs off and recovers in place', {refresh: 4});

    cloud.expire('all');
    send(action.rejected);
    await waitFor(phase.signedOut);
    check('Both revoked families require a fresh login', {refresh: 2, grant: 1});
    await restart();
    await waitFor(phase.signedOut, [phase.boot]);
    check('No expired grant is restored', {});
    for (const outcome of ['mismatch', 'duplicate', 'duplicateCode', 'wrongHost', 'wrongPath', 'fragment', 'deny', 'cancel']) {
        cloud.authorize(outcome);
        send(enter);
        // The native platform rejects a foreign host or path before delivery.
        if (!['wrongHost', 'wrongPath', 'cancel'].includes(outcome)) {
            await waitFor(phase.failed);
            send(action.logout);
        }
        await waitFor(phase.signedOut);
    }
    check('Invalid and canceled approvals never enter the exchange', {authorize: 8});
    cloud.authorize('allow');
    const pending = cloud.hold('authorize');
    send(enter);
    await bounded(pending.reached, 'authorization');
    send(action.cancel);
    await waitFor(phase.signedOut);
    pending.release();
    check('Local cancellation', {authorize: 1});

    cloud.servers('empty');
    send(enter);
    await waitFor(phase.noServer);
    check('Empty directory', {authorize: 1, identity: 1, session: 1, servers: 1});
    cloud.servers('mixed');
    send(action.retry);
    await waitFor(orbit);
    check('Skip onboarding and open the eligible server', {servers: 1, grant: 1});
    send(action.logout);
    await waitFor(phase.signedOut, [phase.boot]);
    await restart();
    await waitFor(phase.signedOut, [phase.boot]);
    check('Logout and relaunch', {});

    cloud.servers('ready');
    cloud.select('harbor');
    send(enter);
    await waitFor(harbor, [phase.authorizing, phase.connecting]);
    check('The second account opens its own server', cold);
    send(action.logout);
    await waitFor(phase.signedOut);
    cloud.select('studio');
    await openStudio();
    const delayed = cloud.hold('refresh');
    send(action.rejected);
    await bounded(delayed.reached, 'delayed renewal');
    send(action.removed);
    const replacement = await waitFor(orbit, [phase.ready, phase.boot]);
    delayed.release();
    send(action.stale);
    await expectNext(replacement);
    check('Membership loss supersedes a pending refresh', {...cold, grant: 2, refresh: 1});

    send(deferSave, action.rejected);
    await waitFor(held, [phase.ready]);
    send(action.logout);
    await waitFor(phase.signedOut, [phase.boot]);
    send(finishSave);
    await expectNext(phase.signedOut);
    await restart();
    await waitFor(phase.signedOut, [phase.boot]);
    check('A delayed storage completion cannot undo logout', {refresh: 1});

    await openStudio();
    send(deferGrant, action.switch);
    await waitFor(heldGrant, [phase.ready]);
    send(action.logout);
    await waitFor(phase.signedOut, [phase.boot]);
    cloud.select('harbor');
    send(enter);
    const second = await waitFor(harbor, [phase.authorizing, phase.connecting]);
    send(deliverGrant);
    await expectNext(second);
    check('A grant delivered after logout and another login leaves the new identity intact',
        {authorize: 2, identity: 2, session: 2, servers: 2, grant: 3});

    send(action.logout);
    await waitFor(phase.signedOut);
    cloud.select('studio');
    await openStudio();
    send(deferSave, action.switch);
    await waitFor(orbit, [phase.ready]);
    await waitFor(held, [phase.ready]);
    send(requestTarget(0));
    await waitFor(studio + 5000, [phase.ready]);
    send(action.logout);
    await waitFor(phase.signedOut, [phase.boot]);
    cloud.select('harbor');
    send(enter);
    const latest = await waitFor(harbor, [phase.authorizing, phase.connecting]);
    send(finishSave);
    await expectNext(latest);
    await restart();
    await waitFor(harbor + 5000, [phase.boot]);
    send(action.reconcile);
    await waitFor(harbor + 100, [phase.ready]);
    check('An old write cannot persist a queued switch across logout and account change',
        {authorize: 2, identity: 2, session: 2, servers: 3, grant: 3});

    send(action.logout);
    await waitFor(phase.signedOut);
    cloud.select('studio');
    await openStudio();
    send(action.switch);
    await waitFor(orbit, [phase.ready]);
    cloud.expire('server');
    send(requestTarget(0), action.reconcile);
    await waitFor(studio + 100, [phase.ready]);
    send(action.rejected);
    await waitFor(studio + 200, [phase.ready]);
    check('A rejected warm grant requires a fresh credential without another login', {...cold, grant: 2, refresh: 1});
    send(action.removed);
    await waitFor(orbit, [phase.boot]);
    send(requestTarget(0), barrier);
    await waitFor(drained, [phase.ready]);
    send(action.inspect);
    await waitFor(orbit, [phase.ready]);
    check('A removed member cannot return from recent grants', {grant: 1});

    send(action.logout);
    await waitFor(phase.signedOut);
    send(enter);
    await settleChooser();
    send(end, enter);
    await waitFor(orbit, [choosing, phase.connecting]);
    await assertLinks([2]);
    await restart();
    await waitFor(orbit + 5000, [phase.boot]);
    await assertLinks([2]);
    check('End and Enter open only Orbit and restart keeps just that link', cold);
} finally {
    try { await stop(); } finally { await cloud.close(); }
    for (const [label, elapsed] of times) console.log(`TIMING controller ${label} ${elapsed.toFixed(3)} ms`);
    if (submitted) {
        samples('queued warm choices to local paused scope', paused);
        samples('queued warm choices through local grant reuse', resumed);
        console.log(`TIMING submitted=${submitted} paused=${paused.length} resumed=${resumed.length} unobserved=${submitted - resumed.length}`);
    }
}
