import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import * as harness from './acp-steer-real-e2e.mjs';

test('dry-run prints plan with zero network or worker side effects', () => {
    const script = fileURLToPath(new URL('./acp-steer-real-e2e.mjs', import.meta.url));
    const result = spawnSync(process.execPath, [script], { encoding: 'utf8' });
    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
    const plan = JSON.parse(result.stdout);
    assert.equal(plan.mode, 'dry-run');
    assert.equal(plan.connects, false);
    assert.equal(plan.startsWorkers, false);
    assert.deepEqual(plan.scenarios, ['consecutive', 'idempotency', 'turn-end-race']);
});

test('parseSteerE2eArgs validates scenarios, flags, and missing values', () => {
    const parsed = harness.parseSteerE2eArgs([
        '--run',
        '--server', 'http://127.0.0.1:3305',
        '--machine', 'm-1',
        '--credentials', '/tmp/creds.json',
        '--retained-sessions', '/tmp/sessions.json',
        '--scenarios', 'idempotency, consecutive, idempotency',
    ]);
    assert.equal(parsed.run, true);
    assert.equal(parsed.retainedSessions, '/tmp/sessions.json');
    assert.deepEqual(parsed.scenarios, ['idempotency', 'consecutive']);

    assert.throws(() => harness.parseSteerE2eArgs(['--scenarios', 'bogus']), /Unknown scenario/);
    assert.throws(() => harness.parseSteerE2eArgs(['--unknown', '1']), /Unknown flag/);
    assert.throws(() => harness.parseSteerE2eArgs(['--server', '--run']), /Missing value/);
    assert.throws(() => harness.parseSteerE2eArgs(['positional']), /Unexpected positional/);
});

test('extractSessionEnvelope supports both direct session wrapper and legacy content.data wrapper', () => {
    const direct = { role: 'session', content: { id: 'e1', turn: 't1', role: 'agent', ev: { t: 'turn-start' } } };
    const legacy = { role: 'agent', content: { type: 'session', data: { id: 'e2', turn: 't1', role: 'user', ev: { t: 'text', text: 'hi' } } } };
    assert.equal(harness.extractSessionEnvelope(direct)?.id, 'e1');
    assert.equal(harness.extractSessionEnvelope(legacy)?.id, 'e2');
    assert.equal(harness.extractSessionEnvelope({ role: 'user', content: { type: 'text', text: 'plain' } }), null);
});

test('waitForEvent resolves on change, cleans up listeners, and aborts on failure or timeout', async () => {
    const emitter = new EventEmitter();
    let ready = false;
    const pending = harness.waitForEvent(emitter, () => (ready ? 'ok' : null), 'ready flag', { timeoutMs: 200 });
    ready = true;
    emitter.emit('change');
    assert.equal(await pending, 'ok');
    assert.equal(emitter.listenerCount('change'), 0);

    await assert.rejects(
        harness.waitForEvent(emitter, () => null, 'slow wait', { timeoutMs: 10 }),
        /timed out/,
    );
    assert.equal(emitter.listenerCount('change'), 0);

    const fatal = new Error('disconnected');
    await assert.rejects(
        harness.waitForEvent(emitter, () => null, 'failed wait', { timeoutMs: 200, failure: () => fatal }),
        fatal,
    );
    assert.equal(emitter.listenerCount('change'), 0);
});

test('evaluateConsecutiveScenario verifies two steers in one uninterrupted turn and catches missing tokens or split turns', () => {
    const baseEnvelopes = [
        { id: 'ts', turn: 't1', role: 'agent', ev: { t: 'turn-start' } },
        { id: 'acp-steer:s1', turn: 't1', role: 'user', ev: { t: 'text', text: 'first' } },
        { id: 'acp-steer:s2', turn: 't1', role: 'user', ev: { t: 'text', text: 'second' } },
        { id: 'tc-end', turn: 't1', role: 'agent', ev: { t: 'tool-call-end', status: 'completed' } },
        { id: 'reply', turn: 't1', role: 'agent', ev: { t: 'text', text: 'CMD1 + TOK1A + TOK1B' } },
        { id: 'te', turn: 't1', role: 'agent', ev: { t: 'turn-end', status: 'completed' } },
    ];
    const ok = harness.evaluateConsecutiveScenario({
        turnId: 't1',
        id1a: 's1',
        id1b: 's2',
        res1a: { accepted: true, turnId: 't1', clientMessageId: 's1' },
        res1b: { accepted: true, turnId: 't1', clientMessageId: 's2' },
        cmdToken: 'CMD1',
        tok1a: 'TOK1A',
        tok1b: 'TOK1B',
        envelopes: baseEnvelopes,
    });
    assert.equal(ok.passed, true);

    const missingSecondToken = harness.evaluateConsecutiveScenario({
        turnId: 't1',
        id1a: 's1',
        id1b: 's2',
        res1a: { accepted: true, turnId: 't1', clientMessageId: 's1' },
        res1b: { accepted: true, turnId: 't1', clientMessageId: 's2' },
        cmdToken: 'CMD1',
        tok1a: 'TOK1A',
        tok1b: 'MISSING',
        envelopes: baseEnvelopes,
    });
    assert.equal(missingSecondToken.passed, false);
    assert.equal(missingSecondToken.containsSteer1b, false);
});

test('evaluateIdempotencyScenario enforces single persisted steer envelope and conflict rejection', () => {
    const ack = { accepted: true, turnId: 't2', clientMessageId: 'idem-1' };
    const conflict = { error: 'A steering message ID cannot be reused with different input.' };
    const envelopes = [
        { id: 'ts', turn: 't2', role: 'agent', ev: { t: 'turn-start' } },
        { id: 'acp-steer:idem-1', turn: 't2', role: 'user', ev: { t: 'text', text: 'IDEM_TOK' } },
        { id: 'reply', turn: 't2', role: 'agent', ev: { t: 'text', text: 'CMD2 + IDEM_TOK' } },
        { id: 'te', turn: 't2', role: 'agent', ev: { t: 'turn-end', status: 'completed' } },
    ];

    const ok = harness.evaluateIdempotencyScenario({
        turnId: 't2',
        clientMessageId: 'idem-1',
        conc1: ack,
        conc2: ack,
        replay3: ack,
        conflict4: conflict,
        cmdToken: 'CMD2',
        idemToken: 'IDEM_TOK',
        conflictToken: 'BAD_CONFLICT',
        envelopes,
    });
    assert.equal(ok.passed, true);

    // Duplicate persisted acp-steer envelope MUST fail.
    const dup = harness.evaluateIdempotencyScenario({
        turnId: 't2',
        clientMessageId: 'idem-1',
        conc1: ack,
        conc2: ack,
        replay3: ack,
        conflict4: conflict,
        cmdToken: 'CMD2',
        idemToken: 'IDEM_TOK',
        conflictToken: 'BAD_CONFLICT',
        envelopes: [...envelopes, { id: 'acp-steer:idem-1', turn: 't2', role: 'user', ev: { t: 'text', text: 'IDEM_TOK' } }],
    });
    assert.equal(dup.passed, false);
    assert.equal(dup.persistedSteerCount, 2);
});

test('evaluateTurnEndRaceScenario accepts both valid pre-end outcomes while enforcing stale-turn rejection and liveness', () => {
    const liveEnvelopes = [
        { id: 'ts-l', turn: 't4', role: 'agent', ev: { t: 'turn-start' } },
        { id: 'r-l', turn: 't4', role: 'agent', ev: { t: 'text', text: 'LIVE_OK' } },
        { id: 'te-l', turn: 't4', role: 'agent', ev: { t: 'turn-end', status: 'completed' } },
    ];

    // Outcome A: pre-end steer accepted & handed off cleanly.
    const accepted = harness.evaluateTurnEndRaceScenario({
        turnId: 't3',
        preEndId: 'pre-1',
        preEndRes: { accepted: true, turnId: 't3', clientMessageId: 'pre-1' },
        preEndTok: 'PRE_TOK',
        staleId: 'stale-1',
        staleRes: { error: 'The active turn changed before steering could be applied.' },
        cmdToken: 'CMD3',
        stateAfterStale: { status: 'completed', turnId: 't3' },
        envelopes: [
            { id: 'ts', turn: 't3', role: 'agent', ev: { t: 'turn-start' } },
            { id: 'acp-steer:pre-1', turn: 't3', role: 'user', ev: { t: 'text', text: 'PRE_TOK' } },
            { id: 'r', turn: 't3', role: 'agent', ev: { t: 'text', text: 'CMD3 + PRE_TOK' } },
            { id: 'te', turn: 't3', role: 'agent', ev: { t: 'turn-end', status: 'completed' } },
        ],
        livenessTurnId: 't4',
        livenessToken: 'LIVE_OK',
        livenessEnvelopes: liveEnvelopes,
    });
    assert.equal(accepted.passed, true);
    assert.equal(accepted.preEnd.outcome, 'accepted-and-handed-off');

    // Outcome B: pre-end steer cleanly rejected with zero ghost envelope.
    const rejected = harness.evaluateTurnEndRaceScenario({
        turnId: 't3',
        preEndId: 'pre-1',
        preEndRes: { error: 'The active turn changed before steering could be applied.' },
        preEndTok: 'PRE_TOK',
        staleId: 'stale-1',
        staleRes: { error: 'The active turn changed before steering could be applied.' },
        cmdToken: 'CMD3',
        stateAfterStale: { status: 'completed', turnId: 't3' },
        envelopes: [
            { id: 'ts', turn: 't3', role: 'agent', ev: { t: 'turn-start' } },
            { id: 'r', turn: 't3', role: 'agent', ev: { t: 'text', text: 'CMD3' } },
            { id: 'te', turn: 't3', role: 'agent', ev: { t: 'turn-end', status: 'completed' } },
        ],
        livenessTurnId: 't4',
        livenessToken: 'LIVE_OK',
        livenessEnvelopes: liveEnvelopes,
    });
    assert.equal(rejected.passed, true);
    assert.equal(rejected.preEnd.outcome, 'rejected-cleanly');

    // Ghost envelope after stale rejection MUST fail.
    const ghost = harness.evaluateTurnEndRaceScenario({
        turnId: 't3',
        preEndId: 'pre-1',
        preEndRes: { error: 'The active turn changed before steering could be applied.' },
        preEndTok: 'PRE_TOK',
        staleId: 'stale-1',
        staleRes: { error: 'The active turn changed before steering could be applied.' },
        cmdToken: 'CMD3',
        stateAfterStale: { status: 'completed', turnId: 't3' },
        envelopes: [
            { id: 'ts', turn: 't3', role: 'agent', ev: { t: 'turn-start' } },
            { id: 'acp-steer:stale-1', turn: 't3', role: 'user', ev: { t: 'text', text: 'ghost' } },
            { id: 'r', turn: 't3', role: 'agent', ev: { t: 'text', text: 'CMD3' } },
            { id: 'te', turn: 't3', role: 'agent', ev: { t: 'turn-end', status: 'completed' } },
        ],
        livenessTurnId: 't4',
        livenessToken: 'LIVE_OK',
        livenessEnvelopes: liveEnvelopes,
    });
    assert.equal(ghost.passed, false);
    assert.equal(ghost.staleAfterCompletion.ok, false);
});
