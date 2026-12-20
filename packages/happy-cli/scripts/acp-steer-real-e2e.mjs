/**
 * Opt-in real-executor regression harness for Antigravity mid-turn steering.
 * Defaults to a dry run: no credentials, network, daemon, or workers are opened.
 *
 * Run with:
 *   pnpm --dir packages/happy-cli exec tsx scripts/acp-steer-real-e2e.mjs --run \
 *     --server http://127.0.0.1:3305 \
 *     --machine <machine-id> \
 *     --credentials ~/.happy/access.key \
 *     --retained-sessions ~/.happy/sessions.json
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import {
    parseHarnessOwnerCredentials,
    resolveHarnessMachineEncryption,
    resolveHarnessSessionEncryption,
} from './delegation-real-e2e-credentials.mjs';

export const ALL_SCENARIOS = Object.freeze(['consecutive', 'idempotency', 'turn-end-race']);

const VALUE_FLAGS = new Set([
    'server',
    'machine',
    'credentials',
    'retained-sessions',
    'model',
    'effort',
    'scenarios',
    'output',
]);
const BOOLEAN_FLAGS = new Set(['run', 'keep-session']);

export function parseSteerE2eArgs(argv) {
    const options = {
        run: false,
        keepSession: false,
        scenarios: [...ALL_SCENARIOS],
    };
    for (let i = 0; i < argv.length; i += 1) {
        const token = argv[i];
        if (!token.startsWith('--')) throw new Error(`Unexpected positional argument: ${token}`);
        const name = token.slice(2);
        if (BOOLEAN_FLAGS.has(name)) {
            if (name === 'run') options.run = true;
            if (name === 'keep-session') options.keepSession = true;
            continue;
        }
        if (!VALUE_FLAGS.has(name)) throw new Error(`Unknown flag: --${name}`);
        const value = argv[i + 1];
        if (typeof value !== 'string' || !value.length || value.startsWith('--')) {
            throw new Error(`Missing value for --${name}`);
        }
        i += 1;
        if (name === 'scenarios') {
            const parsed = value.split(',').map((item) => item.trim()).filter(Boolean);
            if (!parsed.length) throw new Error('--scenarios must name at least one scenario');
            const unique = [];
            for (const item of parsed) {
                if (!ALL_SCENARIOS.includes(item)) {
                    throw new Error(`Unknown scenario "${item}". Allowed: ${ALL_SCENARIOS.join(', ')}`);
                }
                if (!unique.includes(item)) unique.push(item);
            }
            options.scenarios = unique;
        } else if (name === 'retained-sessions') {
            options.retainedSessions = value;
        } else {
            options[name] = value;
        }
    }
    return options;
}

export function buildDryRunPlan(options = parseSteerE2eArgs([])) {
    return {
        mode: 'dry-run',
        connects: false,
        startsWorkers: false,
        scenarios: options.scenarios,
        requiredArguments: ['server', 'machine', 'credentials'],
        dataKeyOnlyArguments: ['retained-sessions (absolute path to the selected daemon’s existing sessions.json)'],
        optionalArguments: ['model', 'effort', 'scenarios', 'output', 'keep-session'],
        checks: [
            'capabilities.steer === true advertised by live Antigravity worker',
            'consecutive: two distinct steers in one turn without interrupting in-flight tool or splitting turn lifecycle',
            'idempotency: concurrent + post-ACK duplicate clientMessageId shares one handoff/envelope and conflicting payload is rejected',
            'turn-end-race: pre-end closing window behaves safely, post-completion stale expectedTurnId is rejected with zero ghost envelope, and follow-up turn succeeds',
        ],
        scope: 'Creates one temporary Antigravity session in an isolated temp workspace and cleans up worker + session on exit unless --keep-session is set.',
        command: 'pnpm --dir packages/happy-cli exec tsx scripts/acp-steer-real-e2e.mjs --run --server <origin> --machine <id> --credentials <private-0600-json> --retained-sessions <absolute-daemon-sessions.json> [--scenarios consecutive,idempotency,turn-end-race] [--output <new-report.json>]',
    };
}

export function extractSessionEnvelope(msg) {
    if (msg?.role === 'session' && msg?.content?.ev) return msg.content;
    if (msg?.content?.type === 'session' && msg?.content?.data?.ev) return msg.content.data;
    return null;
}

export function waitForEvent(emitter, check, label, { timeoutMs = 120_000, failure = () => null } = {}) {
    return new Promise((resolve, reject) => {
        let settled = false;
        const finish = (err, val) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            emitter.off('change', inspect);
            err ? reject(err) : resolve(val);
        };
        const inspect = () => {
            try {
                const err = failure();
                if (err) throw err;
                const val = check();
                if (val) finish(null, val);
            } catch (err) {
                finish(err);
            }
        };
        const timer = setTimeout(() => finish(new Error(`Event wait timed out: ${label}`)), timeoutMs);
        emitter.on('change', inspect);
        inspect();
    });
}

function collectAgentText(envelopes, turnId) {
    return envelopes
        .filter((env) => env.turn === turnId && env.role === 'agent' && env.ev?.t === 'text')
        .map((env) => (typeof env.ev.text === 'string' ? env.ev.text : ''))
        .join('');
}

export function evaluateConsecutiveScenario({
    turnId, id1a, id1b, res1a, res1b, cmdToken, tok1a, tok1b, envelopes,
}) {
    const turnEnvs = envelopes.filter((env) => env.turn === turnId);
    const reply = collectAgentText(turnEnvs, turnId);
    const turnStarts = turnEnvs.filter((env) => env.ev?.t === 'turn-start');
    const turnEnds = turnEnvs.filter((env) => env.ev?.t === 'turn-end');
    const persistedSteerIds = turnEnvs
        .filter((env) => typeof env.id === 'string' && env.id.startsWith('acp-steer:'))
        .map((env) => env.id);
    const toolCompleted = turnEnvs.some((env) => env.ev?.t === 'tool-call-end' && env.ev?.status === 'completed');

    const ack1aOk = res1a?.accepted === true && res1a.turnId === turnId && res1a.clientMessageId === id1a;
    const ack1bOk = res1b?.accepted === true && res1b.turnId === turnId && res1b.clientMessageId === id1b;
    const turnEndStatus = turnEnds[0]?.ev?.status ?? null;
    const containsCmd = reply.includes(cmdToken);
    const containsSteer1a = reply.includes(tok1a);
    const containsSteer1b = reply.includes(tok1b);

    const passed = ack1aOk
        && ack1bOk
        && turnStarts.length === 1
        && turnEnds.length === 1
        && turnEndStatus === 'completed'
        && persistedSteerIds.length === 2
        && persistedSteerIds.includes(`acp-steer:${id1a}`)
        && persistedSteerIds.includes(`acp-steer:${id1b}`)
        && toolCompleted
        && containsCmd
        && containsSteer1a
        && containsSteer1b;

    return {
        turnId,
        ack1aOk,
        ack1bOk,
        turnStartCount: turnStarts.length,
        turnEndCount: turnEnds.length,
        turnEndStatus,
        persistedSteerIds,
        toolCompleted,
        containsCmd,
        containsSteer1a,
        containsSteer1b,
        passed,
    };
}

export function evaluateIdempotencyScenario({
    turnId, clientMessageId, conc1, conc2, replay3, conflict4, cmdToken, idemToken, conflictToken, envelopes,
}) {
    const turnEnvs = envelopes.filter((env) => env.turn === turnId);
    const reply = collectAgentText(turnEnvs, turnId);
    const turnStarts = turnEnvs.filter((env) => env.ev?.t === 'turn-start');
    const turnEnds = turnEnvs.filter((env) => env.ev?.t === 'turn-end');
    const steerEnvs = turnEnvs.filter((env) => env.id === `acp-steer:${clientMessageId}`);
    const isExpectedAck = (res) => res?.accepted === true && res.turnId === turnId && res.clientMessageId === clientMessageId;

    const allThreeAcceptedIdentically = isExpectedAck(conc1) && isExpectedAck(conc2) && isExpectedAck(replay3);
    const conflictRejected = typeof conflict4?.error === 'string'
        && conflict4.error.includes('cannot be reused with different input');
    const anyConflictEnvelope = turnEnvs.some((env) => typeof env.ev?.text === 'string' && env.ev.text.includes(conflictToken));
    const turnEndStatus = turnEnds[0]?.ev?.status ?? null;
    const containsCmd = reply.includes(cmdToken);
    const containsIdemToken = reply.includes(idemToken);
    const containsConflictToken = reply.includes(conflictToken);

    const passed = allThreeAcceptedIdentically
        && conflictRejected
        && steerEnvs.length === 1
        && !anyConflictEnvelope
        && turnStarts.length === 1
        && turnEnds.length === 1
        && turnEndStatus === 'completed'
        && containsCmd
        && containsIdemToken
        && !containsConflictToken;

    return {
        turnId,
        allThreeAcceptedIdentically,
        conflictRejected,
        conflictError: typeof conflict4?.error === 'string' ? conflict4.error : null,
        persistedSteerCount: steerEnvs.length,
        anyConflictEnvelope,
        turnStartCount: turnStarts.length,
        turnEndCount: turnEnds.length,
        turnEndStatus,
        containsCmd,
        containsIdemToken,
        containsConflictToken,
        passed,
    };
}

export function evaluateTurnEndRaceScenario({
    turnId,
    preEndId,
    preEndRes,
    preEndTok,
    staleId,
    staleRes,
    cmdToken,
    stateAfterStale,
    envelopes,
    livenessTurnId,
    livenessToken,
    livenessEnvelopes,
}) {
    const turnEnvs = envelopes.filter((env) => env.turn === turnId);
    const reply = collectAgentText(turnEnvs, turnId);
    const turnStarts = turnEnvs.filter((env) => env.ev?.t === 'turn-start');
    const turnEnds = turnEnvs.filter((env) => env.ev?.t === 'turn-end');
    const turnEndStatus = turnEnds[0]?.ev?.status ?? null;

    const preEndAccepted = preEndRes?.accepted === true;
    const preEndPersisted = turnEnvs.some((env) => env.id === `acp-steer:${preEndId}`);
    const preEndReplyContainsToken = reply.includes(preEndTok);
    const preEndOk = preEndAccepted
        ? (preEndRes.turnId === turnId && preEndRes.clientMessageId === preEndId && preEndPersisted && preEndReplyContainsToken)
        : (typeof preEndRes?.error === 'string' && !preEndPersisted);

    const staleRejected = typeof staleRes?.error === 'string' && staleRes.error.includes('active turn changed');
    const stalePersisted = turnEnvs.some((env) => env.id === `acp-steer:${staleId}`);
    const stateRemainedCompleted = stateAfterStale?.status === 'completed' && stateAfterStale?.turnId === turnId;
    const staleOk = staleRejected && !stalePersisted && stateRemainedCompleted;

    const liveTurnEnvs = livenessEnvelopes.filter((env) => env.turn === livenessTurnId);
    const liveReply = collectAgentText(liveTurnEnvs, livenessTurnId);
    const liveTurnEndStatus = liveTurnEnvs.find((env) => env.ev?.t === 'turn-end')?.ev?.status ?? null;
    const livenessOk = Boolean(livenessTurnId && livenessTurnId !== turnId)
        && liveTurnEndStatus === 'completed'
        && liveReply.includes(livenessToken);

    const turnIntegrityOk = turnStarts.length === 1
        && turnEnds.length === 1
        && turnEndStatus === 'completed'
        && reply.includes(cmdToken);

    return {
        turnId,
        preEnd: {
            outcome: preEndAccepted ? 'accepted-and-handed-off' : 'rejected-cleanly',
            persistedEnvelope: preEndPersisted,
            replyContainsToken: preEndReplyContainsToken,
            error: preEndAccepted ? null : (typeof preEndRes?.error === 'string' ? preEndRes.error : null),
            ok: preEndOk,
        },
        staleAfterCompletion: {
            rejectedWithExpectedError: staleRejected,
            error: typeof staleRes?.error === 'string' ? staleRes.error : null,
            persistedEnvelope: stalePersisted,
            stateRemainedCompleted,
            ok: staleOk,
        },
        turnIntegrity: {
            turnStartCount: turnStarts.length,
            turnEndCount: turnEnds.length,
            turnEndStatus,
            containsCmd: reply.includes(cmdToken),
            ok: turnIntegrityOk,
        },
        liveness: {
            turnId: livenessTurnId,
            turnEndStatus: liveTurnEndStatus,
            containsToken: liveReply.includes(livenessToken),
            ok: livenessOk,
        },
        passed: preEndOk && staleOk && turnIntegrityOk && livenessOk,
    };
}

async function main() {
    const options = parseSteerE2eArgs(process.argv.slice(2));
    if (!options.run) {
        process.stdout.write(`${JSON.stringify(buildDryRunPlan(options), null, 2)}\n`);
        return;
    }

    for (const key of ['server', 'machine', 'credentials']) {
        assert(typeof options[key] === 'string' && options[key].length > 0, `Required: --${key}`);
    }
    const server = new URL(options.server).origin;
    const machineId = options.machine;
    const credentialPath = await fs.realpath(options.credentials);
    assert(((await fs.stat(credentialPath)).mode & 0o077) === 0, 'Credential file must be private (0600)');

    let retainedPath;
    if (options.retainedSessions) {
        assert(path.isAbsolute(options.retainedSessions), '--retained-sessions must be an absolute path');
        retainedPath = await fs.realpath(options.retainedSessions);
        assert((await fs.stat(retainedPath)).isFile(), 'Retained sessions must be an existing file');
    }

    let outputPath;
    if (options.output) {
        outputPath = path.resolve(options.output);
        assert.notEqual(outputPath, credentialPath, 'Output path must not replace credentials');
        if (retainedPath) assert.notEqual(outputPath, retainedPath, 'Output path must not replace retained sessions');
        await fs.access(path.dirname(outputPath));
        try {
            await fs.lstat(outputPath);
            assert.fail('Output file must not already exist');
        } catch (err) {
            if (err.code !== 'ENOENT') throw err;
        }
    }

    const req = createRequire(import.meta.url);
    const { io } = req('socket.io-client');
    const crypto = await import('../../paws-agent/src/crypto/encryption.ts');
    const { resolveRecordEncryption } = await import('../../paws-agent/src/crypto/records.ts');

    const rawCreds = JSON.parse(await fs.readFile(credentialPath, 'utf8'));
    const owner = parseHarnessOwnerCredentials(rawCreds, crypto.deriveContentKeyPair);
    assert(owner.mode !== 'dataKey-only' || retainedPath, 'CLI dataKey credentials require --retained-sessions');
    const credentials = owner.credentials;
    delete rawCreds.token;
    delete rawCreds.secret;
    delete rawCreds.encryption;

    const nonce = randomUUID().slice(0, 8).toUpperCase();
    const workspace = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'paws-steer-e2e-')));

    const decrypt = (encryption, value) => {
        const plain = crypto.decrypt(encryption.key, encryption.variant, crypto.decodeBase64(value));
        assert(plain !== null, 'Failed to decrypt scoped payload');
        return plain;
    };

    const http = async (endpoint, init = {}) => {
        const res = await fetch(new URL(endpoint, server), {
            ...init,
            headers: {
                Authorization: `Bearer ${credentials.token}`,
                ...(init.body ? { 'Content-Type': 'application/json' } : {}),
                ...(init.headers ?? {}),
            },
            signal: AbortSignal.timeout(30_000),
        });
        const text = await res.text();
        if (!res.ok) throw new Error(`HTTP ${res.status} on ${endpoint}`);
        return text ? JSON.parse(text) : null;
    };

    const { machine } = await http(`/v1/machines/${encodeURIComponent(machineId)}`);
    assert.equal(machine.id, machineId);
    assert(machine.active, 'Target machine must already be online');
    const machineEncryption = resolveHarnessMachineEncryption(machine, owner, resolveRecordEncryption);

    const socket = io(server, {
        path: '/v1/updates',
        transports: ['websocket'],
        reconnection: false,
        auth: { token: credentials.token, clientType: 'user-scoped' },
    });

    const changes = new EventEmitter();
    let connErr = null;
    let cleaningUp = false;
    let smokeId = null;
    let sessionEncryption = null;
    let metadata = null;
    let metadataVersion = -1;
    let agentState = null;
    let agentStateVersion = -1;
    let workerPid = null;
    const knownSessions = new Set();
    const observedMessages = [];
    const seenSeqs = new Set();
    const stateTransitions = [];

    const recordState = (next, ver, source) => {
        agentState = next;
        agentStateVersion = ver;
        const ts = next?.turnStatus ?? null;
        const key = ts ? `${ts.status}:${ts.turnId ?? ''}` : 'none';
        if (!stateTransitions.length || stateTransitions.at(-1).key !== key) {
            stateTransitions.push({ at: new Date().toISOString(), source, version: ver, key, turnStatus: ts });
        }
    };

    const observeMessage = (seq, plain) => {
        if (seenSeqs.has(seq)) return;
        seenSeqs.add(seq);
        const env = extractSessionEnvelope(plain);
        if (env) {
            observedMessages.push({
                at: new Date().toISOString(),
                seq,
                id: env.id,
                role: env.role,
                turn: env.turn,
                evType: env.ev.t,
                status: env.ev.status,
            });
        } else {
            observedMessages.push({
                at: new Date().toISOString(),
                seq,
                role: plain?.role ?? 'unknown',
                contentType: plain?.content?.type,
            });
        }
    };

    socket.on('update', (event) => {
        const body = event?.body;
        if (!body || !smokeId || !sessionEncryption) return;
        if (body.t === 'update-session' && body.id === smokeId) {
            try {
                if (body.metadata?.value && body.metadata.version > metadataVersion) {
                    metadata = decrypt(sessionEncryption, body.metadata.value);
                    metadataVersion = body.metadata.version;
                }
                if (body.agentState?.value && body.agentState.version > agentStateVersion) {
                    recordState(decrypt(sessionEncryption, body.agentState.value), body.agentState.version, 'ws');
                }
                changes.emit('change');
            } catch (err) {
                connErr = err;
                changes.emit('change');
            }
            return;
        }
        if (body.t === 'new-message' && body.sid === smokeId && body.message?.content?.t === 'encrypted') {
            try {
                observeMessage(body.message.seq, decrypt(sessionEncryption, body.message.content.c));
                changes.emit('change');
            } catch (err) {
                connErr = err;
                changes.emit('change');
            }
        }
    });
    socket.on('disconnect', (reason) => {
        if (!cleaningUp) {
            connErr = new Error(`Socket disconnected: ${reason}`);
            changes.emit('change');
        }
    });

    const rpcRaw = async (id, encryption, method, input, timeoutMs = 90_000) => {
        const res = await socket.timeout(timeoutMs).emitWithAck('rpc-call', {
            method: `${id}:${method}`,
            params: crypto.encodeBase64(crypto.encrypt(encryption.key, encryption.variant, input)),
        });
        if (!res?.ok || typeof res.result !== 'string') return { transportError: res };
        return decrypt(encryption, res.result);
    };

    const fetchAllEnvelopes = async () => {
        const envelopes = [];
        let afterSeq = 0;
        while (true) {
            const page = await http(`/v3/sessions/${encodeURIComponent(smokeId)}/messages?after_seq=${afterSeq}&limit=100`);
            const list = page.messages ?? [];
            if (!list.length) break;
            for (const m of list) {
                afterSeq = Math.max(afterSeq, m.seq);
                if (m?.content?.t === 'encrypted' && typeof m.content.c === 'string') {
                    const plain = decrypt(sessionEncryption, m.content.c);
                    observeMessage(m.seq, plain);
                    const env = extractSessionEnvelope(plain);
                    if (env) envelopes.push(env);
                }
            }
            if (list.length < 100) break;
        }
        return envelopes;
    };

    const maxSeq = () => observedMessages.reduce((acc, m) => Math.max(acc, m.seq ?? 0), 0);
    const waitTurnDone = (turnId, seqFloor) => waitForEvent(
        changes,
        () => agentState?.turnStatus?.status === 'completed'
            && agentState.turnStatus.turnId === turnId
            && observedMessages.some((m) => m.seq > seqFloor && m.role === 'agent' && m.contentType === 'event'),
        `turn ${turnId} completed + ready`,
        { timeoutMs: 120_000, failure: () => connErr },
    );

    const report = {
        startedAt: new Date().toISOString(),
        server,
        machineId,
        nonce,
        selectedScenarios: options.scenarios,
        status: 'running',
        scenarios: {},
    };

    let selectedModel = null;
    let selectedEffort = null;

    const sendPrompt = async (localId, text) => {
        const content = crypto.encodeBase64(crypto.encrypt(sessionEncryption.key, sessionEncryption.variant, {
            role: 'user',
            content: { type: 'text', text },
            meta: {
                sentFrom: 'paws-steer-real-e2e',
                permissionMode: 'bypassPermissions',
                permissionModeExplicit: true,
                model: selectedModel,
                ...(selectedEffort ? { effort: selectedEffort } : {}),
            },
        }));
        await http(`/v3/sessions/${encodeURIComponent(smokeId)}/messages`, {
            method: 'POST',
            body: JSON.stringify({ messages: [{ localId, content }] }),
        });
    };

    try {
        await new Promise((resolve, reject) => {
            const t = setTimeout(() => reject(new Error('Socket connect timeout')), 15_000);
            socket.once('connect', () => { clearTimeout(t); resolve(); });
            socket.once('connect_error', (err) => { clearTimeout(t); reject(err); });
        });

        const spawnRes = await rpcRaw(machineId, machineEncryption, 'spawn-happy-session', {
            directory: workspace,
            approvedNewDirectoryCreation: false,
            agent: 'antigravity',
        });
        assert.equal(spawnRes.type, 'success', `Could not spawn Antigravity session: ${JSON.stringify(spawnRes)}`);
        smokeId = spawnRes.sessionId;
        knownSessions.add(smokeId);
        report.sessionId = smokeId;

        const { session } = await http(`/v2/sessions/${encodeURIComponent(smokeId)}`);
        sessionEncryption = await resolveHarnessSessionEncryption(session, {
            owner,
            knownSessions,
            resolveRecordEncryption,
            readRetained: retainedPath ? async () => JSON.parse(await fs.readFile(retainedPath, 'utf8')) : undefined,
        });
        metadata = decrypt(sessionEncryption, session.metadata);
        metadataVersion = session.metadataVersion;
        if (session.agentState) recordState(decrypt(sessionEncryption, session.agentState), session.agentStateVersion, 'initial');

        await waitForEvent(
            changes,
            () => metadata?.capabilities?.steer === true && Array.isArray(metadata?.models) && metadata.models.length > 0,
            'Antigravity capabilities.steer=true and models',
            { timeoutMs: 60_000, failure: () => connErr },
        );

        workerPid = metadata.hostPid;
        report.workerPid = workerPid;
        report.capabilities = metadata.capabilities;
        try {
            report.workerCmd = execFileSync('ps', ['-p', String(workerPid), '-o', 'command='], { encoding: 'utf8' }).trim();
        } catch {}

        const models = metadata.models;
        const picked = (options.model ? models.find((m) => m.code === options.model) : null)
            ?? models.find((m) => /flash/i.test(m.code))
            ?? models.find((m) => /neon/i.test(m.code))
            ?? models[0];
        assert(picked, 'No Antigravity model available');
        const pickedEffort = options.effort
            ?? (picked.supportedEffortLevels?.includes('low') ? 'low' : undefined);

        const cfg = await rpcRaw(smokeId, sessionEncryption, 'setAcpConfig', {
            model: picked.code,
            ...(pickedEffort ? { effort: pickedEffort } : {}),
        });
        selectedModel = cfg?.configOptions?.find((o) => o.category === 'model')?.currentValue ?? picked.code;
        selectedEffort = cfg?.configOptions?.find((o) => o.category === 'thought_level')?.currentValue ?? pickedEffort ?? null;
        report.selectedModel = selectedModel;
        report.selectedEffort = selectedEffort;

        assert.equal(await rpcRaw(smokeId, sessionEncryption, 'setPermissionMode', { mode: 'bypassPermissions' }), true);

        if (options.scenarios.includes('consecutive')) {
            const cmd1 = `CMD1_${nonce}`;
            const tok1a = `STEER_1A_${nonce}`;
            const tok1b = `STEER_1B_${nonce}`;
            const id1a = `e2e-multi-1a-${nonce.toLowerCase()}`;
            const id1b = `e2e-multi-1b-${nonce.toLowerCase()}`;
            const prevTurn = agentState?.turnStatus?.turnId ?? null;

            await sendPrompt(
                `e2e-init-1-${nonce.toLowerCase()}`,
                `请调用一次命令行工具执行 \`sleep 14 && echo ${cmd1}\`（不要修改任何文件）。等命令执行完毕后，合并你在执行期间收到的全部补充插话，用简洁中文一次回复所有要求。`,
            );
            const turnId = await waitForEvent(
                changes,
                () => agentState?.turnStatus?.status === 'running' && agentState.turnStatus.turnId && agentState.turnStatus.turnId !== prevTurn
                    ? agentState.turnStatus.turnId : null,
                'consecutive running turn',
                { timeoutMs: 45_000, failure: () => connErr },
            );
            await waitForEvent(
                changes,
                () => observedMessages.find((m) => m.turn === turnId && m.evType === 'tool-call-start'),
                'consecutive tool-call-start',
                { timeoutMs: 45_000, failure: () => connErr },
            );

            await new Promise((r) => setTimeout(r, 1500));
            const t1a = Date.now();
            const res1a = await rpcRaw(smokeId, sessionEncryption, 'steer', {
                text: `【第1次插话】不要中断当前命令。最终回复必须原样包含第一口令 ${tok1a}。`,
                expectedTurnId: turnId,
                clientMessageId: id1a,
            });
            const ack1aMs = Date.now() - t1a;

            await new Promise((r) => setTimeout(r, 2500));
            const t1b = Date.now();
            const res1b = await rpcRaw(smokeId, sessionEncryption, 'steer', {
                text: `【第2次插话】继续保持不中断命令。最终回复除刚才的第一口令外，还必须同时原样包含第二口令 ${tok1b}。`,
                expectedTurnId: turnId,
                clientMessageId: id1b,
            });
            const ack1bMs = Date.now() - t1b;

            const env1b = await waitForEvent(
                changes,
                () => observedMessages.find((m) => m.id === `acp-steer:${id1b}`),
                'consecutive second steer envelope',
                { timeoutMs: 15_000, failure: () => connErr },
            );
            await waitTurnDone(turnId, env1b.seq);

            const envelopes = await fetchAllEnvelopes();
            const evalResult = evaluateConsecutiveScenario({
                turnId, id1a, id1b, res1a, res1b, cmdToken: cmd1, tok1a, tok1b, envelopes,
            });
            report.scenarios.consecutive = { ...evalResult, ack1aMs, ack1bMs };
            assert(evalResult.passed, `Consecutive steer scenario failed: ${JSON.stringify(evalResult)}`);
        }

        if (options.scenarios.includes('idempotency')) {
            const cmd2 = `CMD2_${nonce}`;
            const idemToken = `STEER_2_IDEM_${nonce}`;
            const conflictToken = `CONFLICT_IGNORED_${nonce}`;
            const id2 = `e2e-idem-2-${nonce.toLowerCase()}`;
            const prevTurn = agentState?.turnStatus?.turnId ?? null;

            await sendPrompt(
                `e2e-init-2-${nonce.toLowerCase()}`,
                `请调用一次命令行工具执行 \`sleep 12 && echo ${cmd2}\`（不要修改任何文件）。等命令执行完毕后，结合补充插话简洁回复。`,
            );
            const turnId = await waitForEvent(
                changes,
                () => agentState?.turnStatus?.status === 'running' && agentState.turnStatus.turnId && agentState.turnStatus.turnId !== prevTurn
                    ? agentState.turnStatus.turnId : null,
                'idempotency running turn',
                { timeoutMs: 45_000, failure: () => connErr },
            );
            await waitForEvent(
                changes,
                () => observedMessages.find((m) => m.turn === turnId && m.evType === 'tool-call-start'),
                'idempotency tool-call-start',
                { timeoutMs: 45_000, failure: () => connErr },
            );

            await new Promise((r) => setTimeout(r, 1500));
            const idemReq = {
                text: `【幂等测试插话】不要中断当前命令。完成后在回复中原样包含口令 ${idemToken}。`,
                expectedTurnId: turnId,
                clientMessageId: id2,
            };

            const tConc = Date.now();
            const [conc1, conc2] = await Promise.all([
                rpcRaw(smokeId, sessionEncryption, 'steer', idemReq),
                rpcRaw(smokeId, sessionEncryption, 'steer', idemReq),
            ]);
            const concurrentAckMs = Date.now() - tConc;

            const tReplay = Date.now();
            const replay3 = await rpcRaw(smokeId, sessionEncryption, 'steer', idemReq);
            const replayAckMs = Date.now() - tReplay;

            const conflict4 = await rpcRaw(smokeId, sessionEncryption, 'steer', {
                text: `【冲突载荷】请输出 ${conflictToken}`,
                expectedTurnId: turnId,
                clientMessageId: id2,
            });

            const env2 = await waitForEvent(
                changes,
                () => observedMessages.find((m) => m.id === `acp-steer:${id2}`),
                'idempotency steer envelope',
                { timeoutMs: 15_000, failure: () => connErr },
            );
            await waitTurnDone(turnId, env2.seq);

            const envelopes = await fetchAllEnvelopes();
            const evalResult = evaluateIdempotencyScenario({
                turnId, clientMessageId: id2, conc1, conc2, replay3, conflict4,
                cmdToken: cmd2, idemToken, conflictToken, envelopes,
            });
            report.scenarios.idempotency = { ...evalResult, concurrentAckMs, replayAckMs };
            assert(evalResult.passed, `Idempotency steer scenario failed: ${JSON.stringify(evalResult)}`);
        }

        if (options.scenarios.includes('turn-end-race')) {
            const cmd3 = `CMD3_${nonce}`;
            const preEndTok = `STEER_3A_PREEND_${nonce}`;
            const staleTok = `STEER_3B_STALE_${nonce}`;
            const preEndId = `e2e-race-pre-${nonce.toLowerCase()}`;
            const staleId = `e2e-race-stale-${nonce.toLowerCase()}`;
            const liveTok = `LIVENESS_OK_${nonce}`;
            const prevTurn = agentState?.turnStatus?.turnId ?? null;
            const seqBefore3 = maxSeq();

            await sendPrompt(
                `e2e-init-3-${nonce.toLowerCase()}`,
                `请先调用命令行工具执行 \`sleep 2 && echo ${cmd3}\`（不要修改文件）。命令完成后，用约150字中文分3条要点说明该命令的输出和退出状态。`,
            );
            const turnId = await waitForEvent(
                changes,
                () => agentState?.turnStatus?.status === 'running' && agentState.turnStatus.turnId && agentState.turnStatus.turnId !== prevTurn
                    ? agentState.turnStatus.turnId : null,
                'turn-end-race running turn',
                { timeoutMs: 45_000, failure: () => connErr },
            );
            const toolEnd = await waitForEvent(
                changes,
                () => observedMessages.find((m) => m.turn === turnId && m.evType === 'tool-call-end'),
                'turn-end-race tool-call-end',
                { timeoutMs: 45_000, failure: () => connErr },
            );

            // 3a: Fire steer inside the post-tool closing generation window.
            await new Promise((r) => setTimeout(r, 800));
            const stateBeforePreEnd = { ...agentState?.turnStatus };
            const tPre = Date.now();
            const preEndRes = await rpcRaw(smokeId, sessionEncryption, 'steer', {
                text: `【收尾前窗口插话】请继续收尾，并务必在最终回复末尾追加原样口令 ${preEndTok}。`,
                expectedTurnId: turnId,
                clientMessageId: preEndId,
            });
            const preEndAckMs = Date.now() - tPre;

            await waitTurnDone(turnId, Math.max(seqBefore3, toolEnd.seq));

            // 3b: Immediately after completion, fire stale expectedTurnId steer.
            const tStale = Date.now();
            const staleRes = await rpcRaw(smokeId, sessionEncryption, 'steer', {
                text: `【过期回合插话】这条不应被受理：${staleTok}`,
                expectedTurnId: turnId,
                clientMessageId: staleId,
            });
            const staleAckMs = Date.now() - tStale;
            const stateAfterStale = { ...agentState?.turnStatus };

            // 3c: Follow-up normal turn verifies session remains healthy after race & rejection.
            const seqBeforeLive = maxSeq();
            await sendPrompt(`e2e-live-${nonce.toLowerCase()}`, `请不要调用任何工具，直接原样回复 ${liveTok}。`);
            const livenessTurnId = await waitForEvent(
                changes,
                () => agentState?.turnStatus?.status === 'running' && agentState.turnStatus.turnId && agentState.turnStatus.turnId !== turnId
                    ? agentState.turnStatus.turnId : null,
                'turn-end-race liveness turn',
                { timeoutMs: 45_000, failure: () => connErr },
            );
            await waitTurnDone(livenessTurnId, seqBeforeLive);

            const envelopes = await fetchAllEnvelopes();
            const evalResult = evaluateTurnEndRaceScenario({
                turnId,
                preEndId,
                preEndRes,
                preEndTok,
                staleId,
                staleRes,
                cmdToken: cmd3,
                stateAfterStale,
                envelopes,
                livenessTurnId,
                livenessToken: liveTok,
                livenessEnvelopes: envelopes,
            });
            report.scenarios['turn-end-race'] = {
                ...evalResult,
                stateBeforePreEnd,
                preEndAckMs,
                staleAckMs,
            };
            assert(evalResult.passed, `Turn-end race scenario failed: ${JSON.stringify(evalResult)}`);
        }

        report.stateTransitions = stateTransitions;
        report.status = 'passed';
    } catch (err) {
        report.status = 'failed';
        report.failure = err instanceof assert.AssertionError
            ? err.message.split('\n')[0]
            : (err instanceof Error ? err.message : String(err));
        report.stateTransitions = stateTransitions;
        process.exitCode = 1;
    } finally {
        cleaningUp = true;
        const cleanup = { skipped: options.keepSession, killRpc: null, workerExited: false, deletedSession: false, removedWorkspace: false };
        try {
            if (!options.keepSession) {
                if (smokeId && sessionEncryption && socket.connected) {
                    try {
                        cleanup.killRpc = await rpcRaw(smokeId, sessionEncryption, 'killSession', {}, 15_000);
                    } catch (e) {
                        cleanup.killRpc = `error: ${e instanceof Error ? e.message : String(e)}`;
                    }
                }
                if (workerPid) {
                    const deadline = Date.now() + 15_000;
                    while (Date.now() < deadline) {
                        try {
                            process.kill(workerPid, 0);
                            await new Promise((r) => setTimeout(r, 250));
                        } catch {
                            cleanup.workerExited = true;
                            break;
                        }
                    }
                }
                if (smokeId) {
                    try {
                        await http(`/v1/sessions/${encodeURIComponent(smokeId)}`, { method: 'DELETE' });
                        cleanup.deletedSession = true;
                    } catch (e) {
                        cleanup.deleteError = e instanceof Error ? e.message : String(e);
                    }
                }
            }
        } finally {
            socket.disconnect();
            await fs.rm(workspace, { recursive: true, force: true }).catch(() => {});
            cleanup.removedWorkspace = true;
        }
        report.cleanup = cleanup;
        report.finishedAt = new Date().toISOString();
        if (outputPath) {
            await fs.writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
        }
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    try {
        await main();
    } catch (err) {
        const message = err instanceof Error ? err.message.split('\n')[0] : 'Steer E2E harness failed';
        process.stderr.write(`${message}\n`);
        process.exitCode = 1;
    }
}
