import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {startCloud} from '../fixtures/cloud.mjs';
import {action, bounded, counter, harbor, orbit, phase, studio} from './common.mjs';

const launch = 10, enter = 11, deferSave = 12, finishSave = 13, held = 9000;
const cold = {authorize: 1, identity: 1, session: 1, servers: 1, grant: 1};
const cloud = await startCloud();
const check = counter(cloud);
const dir = process.env.TMPDIR;
let child, lines;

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

try {
    await restart();
    await waitFor(phase.signedOut, [phase.boot]);
    send(enter, ...Array(30).fill(action.login));
    const first = await waitFor(studio, [phase.authorizing, phase.connecting]);
    check('One login despite thirty extra attempts', cold);
    send(action.switch);
    const switched = await waitFor(orbit, [phase.boot]);
    assert.notEqual(Math.floor(first / 10000), Math.floor(switched / 10000));
    check('Switch to Orbit', {grant: 1});

    const slow = cloud.hold('servers');
    await restart();
    await bounded(slow.reached, 'directory request');
    send(1000, 1000, 1000);
    await expectNext(phase.boot, 5);
    slow.release();
    const restored = await waitFor(orbit, [phase.boot]);
    check('Warm relaunch remains covered until the saved server resolves', {servers: 1});

    const renewal = cloud.hold('refresh');
    send(...Array(50).fill(action.rejected));
    await bounded(renewal.reached, 'renewal');
    await expectNext(restored, 50);
    renewal.release();
    assert.equal(await waitFor(orbit + 100, [phase.ready]), restored + 100);
    check('Fifty rejected requests share one refresh', {refresh: 1});
    send(action.stale);
    await expectNext(restored + 100);
    check('Stale epoch is ignored', {});
    send(3571000);
    assert.equal(await waitFor(orbit + 200, [phase.ready]), restored + 200);
    check('Scheduled renewal keeps the workspace', {refresh: 1});
    for (const delay of [3571000, 1000, 4000]) {
        cloud.failNext('refresh', 503);
        send(delay);
        await expectNext(restored + 200, 2);
    }
    send(15000);
    assert.equal(await waitFor(orbit + 300, [phase.ready]), restored + 300);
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
    send(enter);
    await waitFor(studio);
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
} finally {
    try { await stop(); } finally { await cloud.close(); }
}
