import { createHash } from 'node:crypto';
import { io } from 'socket.io-client';
import { ProviderUsageRecovery, type UsageRecoverySession } from '@/usage/providerUsageRecovery';
import { ProviderUsageEventV1Schema } from '@slopus/happy-wire';
import { join } from 'node:path';
import { loadUsageRecoveryKey, usageRecoveryMaterial } from '@/usage/providerUsageRecoveryKey';
import { MANAGED_USAGE_SPOOL_ROOT } from '@/usage/managedUsageSpool';
import { ProviderUsageSpool } from '@/usage/providerUsageSpool';
import { z } from 'zod';
import { SessionOwnershipProofSchema, sessionCreateBodyHash, sessionTagHash, type SessionOwnershipProof } from '@slopus/happy-wire';
import { HappySessionExecutionProofSchema, type HappySessionExecutionProof, type SessionExecutionCreateBody } from '@slopus/happy-wire';
import type { createDeviceEnrollment } from '@/daemon/deviceEnrollment';
import type { DeviceKeys } from '@/daemon/deviceKeys';
import type { WorkMachineSessionCredentials } from '@/daemon/workMachineCredential';
import axios from 'axios'
import { logger } from '@/ui/logger'
import type { AgentState, CreateSessionResponse, Metadata, Session, Machine, MachineMetadata, DaemonState } from '@/api/types'
import { ApiSessionClient, type ApiSessionClientOptions } from './apiSession';
import { ApiMachineClient } from './apiMachine';
import { decodeBase64, encodeBase64, getRandomBytes, encrypt, decrypt, wrapDataEncryptionKey, buildMachineKeyEnvelopes, deriveServerRpcKey } from './encryption';
import { PushNotificationClient } from './pushNotifications';
import { configuration } from '@/configuration';
import chalk from 'chalk';
import { Credentials } from '@/persistence';
import { connectionState, isNetworkError, isConnectivityError, connectionErrorCode } from '@/utils/serverConnectionErrors';
import { applySessionUrlEnv } from '@/utils/sessionUrlEnv';
import type { ManagedAttachment } from '@/managed/managedSessionAttach';
import type { CommonHandlerOptions } from '@/modules/common/registerCommonHandlers';
import type { LegacyDispatchReservation } from '@/utils/workspaceTurnAdmission';

/**
 * Who this client is.
 *
 * The two are genuinely different principals, not one shape with some fields
 * missing: an account holds encryption material and can create sessions and
 * machines; a managed session holds a bearer scoped to one session that was
 * created for it. Modelling the second as a `Credentials` with holes in it
 * would let account-only code compile against something that cannot serve it.
 */
type ApiPrincipal =
  | { kind: 'account'; credential: Credentials }
  | { kind: 'managed-session'; attachment: ManagedAttachment }
  | { kind: 'work-machine-session'; credential: WorkMachineSessionCredentials; token: string }
  /**
   * The daemon of a managed runtime.
   *
   * A third principal, and it has to be: it holds a machine-scoped bearer and
   * the raw key of a Machine **somebody else registered**. It is not an account
   * — it has no account bearer and cannot create machines or sessions — and it
   * is not a managed session, which is scoped to one session it did not create.
   * Modelling it as either would give it a member that must never work here:
   * as an account it could register a machine and push to the account, and as a
   * session it could not read the machine it is supposed to be.
   */
  | {
    kind: 'managed-machine';
    machineId: string;
    token: string;
    /** The raw machine key the parent wrapped. Used to read, never re-wrapped. */
    machineKey: Uint8Array;
    usageRecoveryRoot?: string;
  };

/** Creation response only; never session metadata, provider state or event wire. */
/** The fields of `GET /v1/machines/:id` a registered Machine is read from (base64 where encrypted). */
interface RegisteredMachineRow {
  id: string;
  metadata?: string | null;
  metadataVersion?: number;
  daemonState?: string | null;
  daemonStateVersion?: number;
  dataEncryptionKey?: string | null;
  serverDataEncryptionKey?: string | null;
  serverRpcKeyEnvelope?: string | null;
}

const ownershipCreatedSchema = z.object({
  sessionId: z.string().min(1), ownershipBindingId: z.string().min(1),
  registrationState: z.enum(['pending', 'confirmed']), createDigest: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export type OwnershipCreatedReceipt = z.infer<typeof ownershipCreatedSchema>;

/** Safe for callers to classify without retaining Axios config, credentials or proof. */
export class OwnershipSessionCreationError extends Error {
  constructor(readonly commitIssued: boolean, readonly status?: number) {
    super('Ownership-bound session creation failed');
  }
}

/** An execution-bound create the server did not accept. Keeps only the server's refusal reason, never Axios config or proof. */
export class ExecutionSessionCreationError extends Error {
  constructor(readonly reason?: string) {
    super('Execution-bound session creation failed');
  }
}

export class ApiClient {

  static async create(credential: Credentials) {
    return new ApiClient({ kind: 'account', credential });
  }

  static workMachineSession(credential: WorkMachineSessionCredentials) {
    return new ApiClient({ kind: 'work-machine-session', credential, token: credential.initial.token });
  }

  /**
   * A client for a session this process did not create.
   *
   * It holds a bearer scoped to one session and nothing else. There is no
   * account credential here — not a stand-in, not a cast — so the
   * account-shaped members are simply unreachable: `accountCredential()`
   * refuses, and the paths that need account encryption material or a push
   * registration go through it.
   */
  static managed(attachment: ManagedAttachment) {
    return new ApiClient({ kind: 'managed-session', attachment });
  }

  private readonly principal: ApiPrincipal;
  private readonly pushClient: PushNotificationClient | null;

  private constructor(principal: ApiPrincipal) {
    this.principal = principal
    // Push registration is an **account** capability. A managed runtime must
    // not register for the customer's notifications: its bearer is scoped to
    // this machine, and pushing from it would put runtime activity into the
    // account's notification stream as if the person had done it.
    // A protected conversation pushes with its own (renewed) session credential: the server refuses
    // the account bearer there. The daemon's wmx_ machine credential is not a push principal.
    this.pushClient = principal.kind === 'account' && !this.usesWorkMachineExecutionGrant()
      ? new PushNotificationClient(principal.credential.token, configuration.serverUrl)
      : principal.kind === 'work-machine-session'
        ? new PushNotificationClient(() => principal.token, configuration.serverUrl)
        : null
  }

  usesWorkMachineExecutionGrant(): boolean {
    return this.principal.kind === 'account' && this.principal.credential.token.startsWith('wmx_');
  }

  workMachineMcpProof() {
    const principal = this.principal;
    if (principal.kind !== 'work-machine-session') return undefined;
    return { sessionId: principal.credential.sessionId, token: () => principal.token };
  }

  /**
   * `start`: the process is starting without a turn of its own (a resume or a recovery). The server
   * still refuses it while the machine drains or is frozen, but records no first execution: that
   * would close the way back to the previous PC before anything ran. A turn asks again without it.
   */
  async permitWorkMachineSessionExecution(options: { start?: true } = {}): Promise<void> {
    const principal = this.principal;
    if (principal.kind !== 'work-machine-session') throw new Error('Work machine session authorization is unavailable');
    try {
      // A JSON object even when empty: axios sends a bodiless POST as a form, which the server's parsers refuse (415).
      await axios.post(`${configuration.serverUrl.replace(/\/+$/, '')}/v1/sessions/${encodeURIComponent(principal.credential.sessionId)}/work-machine-permit`, options.start ? { start: true } : {}, {
        headers: { Authorization: `Bearer ${principal.token}` }, timeout: 10_000, maxRedirects: 0,
      });
    } catch {
      throw new Error('Work machine session execution was not authorized');
    }
  }

  /**
   * A client for a Machine the trusted parent already registered.
   *
   * It never creates: `getOrCreateMachine` refuses for this principal, and the
   * attach path below reads. Registration would either fail (the bearer is not
   * the account's) or, worse, overwrite key material the server treats as
   * write-once — after which nothing could read the machine again.
   */
  static managedMachine(input: {
    machineId: string;
    token: string;
    machineKey: Uint8Array;
    /** The Happy this credential was issued for, as the parent recorded it. */
    serverOrigin: string;
    usageRecoveryRoot?: string;
  }) {
    /*
     * The credential names its server, and this process talks to whatever
     * `configuration.serverUrl` says. Checked **here**, before any request:
     * a bearer sent to a host it was not issued for is a bearer handed to
     * somebody else, and discovering the mismatch from a failed request would
     * mean it had already been sent. Failing at construction also makes it a
     * startup error rather than an intermittent one.
     */
    const configured = new URL(configuration.serverUrl).origin;
    if (new URL(input.serverOrigin).origin !== configured) {
      throw new Error('this managed credential was issued for a different server');
    }
    return new ApiClient({
      kind: 'managed-machine',
      machineId: input.machineId,
      token: input.token,
      machineKey: input.machineKey,
      usageRecoveryRoot: input.usageRecoveryRoot,
    });
  }

  /**
   * Create a new session or load existing one with the given tag
   */
  /**
   * The account this client acts for, or a refusal.
   *
   * Reached only by code that genuinely needs account material. A managed
   * session has none, and saying so here is the whole point of the split.
   */
  private accountCredential(): Credentials {
    if (this.principal.kind !== 'account') {
      throw new Error('this operation needs an account credential; a managed session has none');
    }
    return this.principal.credential;
  }

  /** The bearer this client presents, whichever principal it is. */
  private bearer(): string {
    if (this.principal.kind === 'account') return this.principal.credential.token;
    if (this.principal.kind === 'managed-machine' || this.principal.kind === 'work-machine-session') return this.principal.token;
    return this.principal.attachment.scopedToken;
  }

  /**
   * Reads the Machine this runtime **is**, and refuses anything else.
   *
   * Three things it deliberately does not do:
   *
   *  - **It does not create.** The Machine exists; the parent registered it
   *    with key material the server treats as write-once.
   *  - **It does not derive or wrap keys.** The key arrives from the parent
   *    through the protected credential. Deriving one here would produce a key
   *    the server never stored, and the machine would be unreadable forever.
   *  - **It does not fall back offline.** The ordinary path can synthesise a
   *    local Machine when the server is unreachable, which is right for a
   *    laptop and wrong here: a runtime that proceeded on a synthesised machine
   *    would answer the parent about a registration that does not exist.
   *
   * The id is compared, not adopted: a response describing another Machine is
   * the one case where continuing would attach this runtime to somebody else's.
   */
  async attachRegisteredMachine(): Promise<Machine> {
    if (this.principal.kind !== 'managed-machine') {
      throw new Error('attaching to a registered machine needs a managed runtime credential');
    }
    const { machineId, machineKey } = this.principal;
    return this.readRegisteredMachine(machineId, machineKey);
  }

  private async readRegisteredMachine(machineId: string, machineKey: Uint8Array): Promise<Machine> {
    return this.decodeRegisteredMachine(await this.fetchRegisteredMachineRow(machineId), machineKey);
  }

  /** The server's row for the Machine this process is, refused when it names another one. */
  private async fetchRegisteredMachineRow(machineId: string): Promise<RegisteredMachineRow> {
    const response = await axios.get(
      `${configuration.serverUrl}/v1/machines/${encodeURIComponent(machineId)}`,
      {
        headers: {
          'Authorization': `Bearer ${this.bearer()}`,
          'X-Happy-Client': `cli-coding-session/${configuration.currentCliVersion}`,
        },
        timeout: 60000,
      },
    );
    const raw = response.data?.machine;
    if (!raw || raw.id !== machineId) {
      throw new Error('the server returned a different machine than this runtime is');
    }
    return raw;
  }

  private decodeRegisteredMachine(raw: RegisteredMachineRow, machineKey: Uint8Array): Machine {
    return {
      id: raw.id,
      encryptionKey: machineKey,
      // The parent wrapped a data key for this Machine; there is no legacy
      // secret on a managed runtime and nothing here may invent one.
      encryptionVariant: 'dataKey',
      metadata: raw.metadata ? decrypt(machineKey, 'dataKey', decodeBase64(raw.metadata)) : null,
      metadataVersion: raw.metadataVersion || 0,
      daemonState: raw.daemonState
        ? decrypt(machineKey, 'dataKey', decodeBase64(raw.daemonState))
        : null,
      daemonStateVersion: raw.daemonStateVersion || 0,
    };
  }

  /**
   * aplus-dev-studio specs/work-machine-migration — a replace or restore clears the server copies of
   * the machine key with the old key, and nothing else sends them for a protected machine (it does
   * not register). The device now current sends the missing ones with its own credential, as a
   * registration would have: the server lane key always, the machine key escrow only outside strict
   * machine control and for a key that was never kept from the server. Each copy is wrapped anew, so
   * one already there is left alone. The server takes them only for the data key it holds now.
   *
   * Without them Studio's server lane falls back to a key this daemon refuses; the daemon itself
   * still works, so a failure is logged and the next start tries again.
   */
  private async restoreWorkMachineServerKeyCopies(
    row: RegisteredMachineRow,
    machineKey: Uint8Array,
    opts: { serverPublicKey?: string | null; machineControl?: 'compat' | 'strict' },
  ): Promise<void> {
    const credential = this.accountCredential();
    const strict = opts.machineControl === 'strict' || configuration.machineControl === 'strict'
      || (credential.encryption.type === 'dataKey' && credential.encryption.neverEscrowed === true);
    const missingLane = !row.serverRpcKeyEnvelope;
    const missingEscrow = !strict && !row.serverDataEncryptionKey;
    if (!missingLane && !missingEscrow) return;
    if (!opts.serverPublicKey || !row.dataEncryptionKey) {
      logger.warn(`[API] Work machine server key copies are missing and cannot be restored (${opts.serverPublicKey ? 'no data key on the server' : 'no server public key in settings'}); Studio server features will not reach this machine`);
      return;
    }
    const serverPublicKey = decodeBase64(opts.serverPublicKey);
    try {
      await axios.put(`${configuration.serverUrl}/v1/machines/${encodeURIComponent(row.id)}/server-key-envelopes`, {
        expectedDataEncryptionKey: row.dataEncryptionKey,
        serverRpcKeyEnvelope: missingLane ? encodeBase64(wrapDataEncryptionKey(deriveServerRpcKey(machineKey), serverPublicKey)) : null,
        serverDataEncryptionKey: missingEscrow ? encodeBase64(wrapDataEncryptionKey(machineKey, serverPublicKey)) : null,
      }, {
        headers: { 'Authorization': `Bearer ${this.bearer()}`, 'X-Happy-Client': `cli-coding-session/${configuration.currentCliVersion}` },
        timeout: 30000,
      });
      logger.debug(`[API] Restored work machine server key copies (lane: ${missingLane}, escrow: ${missingEscrow})`);
    } catch (error) {
      const status = axios.isAxiosError(error) ? error.response?.status : undefined;
      logger.warn(`[API] Work machine server key copies were not restored (${status ? `HTTP ${status}` : 'no answer'}); Studio server features will not reach this machine until the next start`);
    }
  }

  /** Prepare once without sending a request. The daemon persists this private snapshot before commit. */
  prepareSessionCreation(opts: { tag: string; metadata: Metadata; state: AgentState | null;
    dataKey?: { key: Uint8Array; wrapped: Uint8Array } }) {
    // Resolve encryption key
    let dataEncryptionKey: Uint8Array | null = null;
    let encryptionKey: Uint8Array;
    let encryptionVariant: 'legacy' | 'dataKey';
    const accountEncryption = this.accountCredential().encryption;
    if (opts.dataKey && accountEncryption.type !== 'dataKey') {
      throw new Error('a caller-chosen session key needs a dataKey account; a legacy account has none');
    }
    if (opts.dataKey) {
      encryptionKey = opts.dataKey.key;
      encryptionVariant = 'dataKey';
      dataEncryptionKey = opts.dataKey.wrapped;
    } else if (accountEncryption.type === 'dataKey') {

      // Generate new encryption key
      encryptionKey = getRandomBytes(32);
      encryptionVariant = 'dataKey';

      // Derive and encrypt data encryption key
      // const contentDataKey = await deriveKey(this.secret, 'Happy EnCoder', ['content']);
      // const publicKey = libsodiumPublicKeyFromSecretKey(contentDataKey);
      dataEncryptionKey = wrapDataEncryptionKey(encryptionKey, accountEncryption.publicKey);
    } else {
      encryptionKey = accountEncryption.secret;
      encryptionVariant = 'legacy';
    }

    // Encrypt once, then bind the device proof to these exact bytes. Preparation failure
    // must not enter the legacy offline path or send an unsigned create request.
    const body = Object.freeze({
      tag: opts.tag,
      metadata: encodeBase64(encrypt(encryptionKey, encryptionVariant, opts.metadata)),
      agentState: opts.state ? encodeBase64(encrypt(encryptionKey, encryptionVariant, opts.state)) : null,
      dataEncryptionKey: dataEncryptionKey ? encodeBase64(dataEncryptionKey) : null,
    });
    return { body, encryptionKey, encryptionVariant };
  }

  async getOrCreateSession(opts: {
    /** Run-once workers cannot wait for an interactive offline reconnect. */
    retryGatewayErrors?: boolean,
    tag: string,
    metadata: Metadata,
    state: AgentState | null,
    /**
     * A session key the caller chose, with its envelope wrapped to the account public key.
     *
     * For a parent that creates the session and hands the key to someone else (the daemon's
     * channel host): it must know the key the session is sealed with, so this call uploads
     * exactly these bytes instead of minting its own. Legacy accounts have no per-session key.
     */
    dataKey?: { key: Uint8Array, wrapped: Uint8Array },
    /** Daemon-owned two-step authorization: retain these exact encrypted bytes while the user gate signs them. */
    prepared?: ReturnType<ApiClient['prepareSessionCreation']>,
    /** Trusted daemon preparation only: prove the exact already-encrypted create payload. */
    executionProof?: (body: Readonly<SessionExecutionCreateBody>, encryption: { encryptionKey: Uint8Array; encryptionVariant: 'legacy' | 'dataKey' }) => Promise<HappySessionExecutionProof>,
    /** Trusted daemon only. Seals these exact bytes; a private journal owns prepare/commit. */
    ownershipProof?: (body: Readonly<SessionExecutionCreateBody>, encryption: { encryptionKey: Uint8Array; encryptionVariant: 'legacy' | 'dataKey' }) => Promise<unknown>,
    /** Persist the server's candidate before confirm/start. This is not effective owner authority. */
    onOwnershipCreated?: (receipt: OwnershipCreatedReceipt) => Promise<void>,
  }): Promise<Session | null> {
    if (this.principal.kind === 'managed-session') {
      // Refused here rather than at the server: a managed run that reached
      // this point would create a session sealed with a key its parent never
      // saw, and nothing downstream could read the result.
      throw new Error('managed sessions are created by the parent, not by this process');
    }

    if (opts.prepared && (!opts.executionProof || opts.prepared.body.tag !== opts.tag)) {
      throw new Error('Prepared session requires an exact execution-bound create');
    }
    const { body, encryptionKey, encryptionVariant } = opts.prepared ?? this.prepareSessionCreation(opts);
    const executionProof = opts.executionProof ? HappySessionExecutionProofSchema.parse(await opts.executionProof(body, { encryptionKey, encryptionVariant })) : undefined;
    let ownershipProof: SessionOwnershipProof | undefined;
    if (opts.ownershipProof) {
      try {
        ownershipProof = SessionOwnershipProofSchema.parse(await opts.ownershipProof(body, { encryptionKey, encryptionVariant }));
        if (ownershipProof.createBodyHash !== await sessionCreateBodyHash(body)
          || ownershipProof.tagHash !== await sessionTagHash(body.tag)) throw new Error('body mismatch');
      } catch { throw new OwnershipSessionCreationError(false); }
    }
    // Create session
    try {
      const create = (timeout: number) => axios.post<CreateSessionResponse & { ownership?: unknown }>(
        `${configuration.serverUrl}/v1/sessions`,
        ownershipProof ? { ...body, ...(executionProof ? { executionProof } : {}), ownershipProof }
          : opts.executionProof ? { ...body, executionProof } : body,
        {
          headers: {
            'Authorization': `Bearer ${this.bearer()}`,
            'Content-Type': 'application/json',
            'X-Happy-Client': `cli-coding-session/${configuration.currentCliVersion}`
          },
          timeout
        }
      )

      // The server deduplicates by account and tag. A gateway can lose a reply
      // after commit, so reuse the exact ciphertext and key, never re-prepare.
      // Signed creation has its own admission protocol and cannot be replayed.
      const retry = opts.retryGatewayErrors && !executionProof && !ownershipProof;
      const deadline = Date.now() + 50_000; // leave time for the daemon startup webhook
      let response: Awaited<ReturnType<typeof create>>;
      for (let attempt = 0; ; attempt++) {
        try {
          response = await create(retry ? Math.max(1, deadline - Date.now()) : 60_000);
          break;
        } catch (error) {
          if (!retry) throw error;
          const status = axios.isAxiosError(error) ? error.response?.status : undefined;
          const delay = [1_000, 3_000][attempt];
          if (!status || ![502, 503, 504].includes(status)
            || !delay || Date.now() + delay >= deadline) throw error;
          logger.debug(`[API] Session creation returned ${status}, retrying in ${delay}ms`);
          await new Promise(resolve => setTimeout(resolve, delay));
          if (Date.now() >= deadline) throw error;
        }
      }

      if (ownershipProof) {
        const receipt = ownershipCreatedSchema.parse(response.data.ownership);
        if (receipt.sessionId !== response.data.session.id || receipt.createDigest !== ownershipProof.createBodyHash) {
          throw new Error('creation receipt mismatch');
        }
        await opts.onOwnershipCreated?.(receipt);
      }
      logger.debug(`Session created/loaded: ${response.data.session.id} (tag: ${opts.tag})`)
      let raw = response.data.session;
      let session: Session = {
        id: raw.id,
        seq: raw.seq,
        metadata: decrypt(encryptionKey, encryptionVariant, decodeBase64(raw.metadata)),
        metadataVersion: raw.metadataVersion,
        agentState: raw.agentState ? decrypt(encryptionKey, encryptionVariant, decodeBase64(raw.agentState)) : null,
        agentStateVersion: raw.agentStateVersion,
        encryptionKey: encryptionKey,
        encryptionVariant: encryptionVariant
      }
      return session;
    } catch (error) {
      // A machine-v2 launch requires the registered execution relation before provider
      // start. Never return null (offline creation), or log request headers/proofs.
      if (opts.ownershipProof) {
        throw new OwnershipSessionCreationError(true, axios.isAxiosError(error) ? error.response?.status : undefined);
      }
      if (opts.executionProof) {
        const reason = (error as { response?: { data?: { reason?: unknown } } } | null)?.response?.data?.reason;
        throw new ExecutionSessionCreationError(typeof reason === 'string' ? reason : undefined);
      }
      logger.debug('[API] [ERROR] Failed to get or create session:', error);

      // Classify on whether the server answered at all, before looking at any
      // error code. axios stamps a `code` on HTTP failures too — every 5xx
      // carries ERR_BAD_RESPONSE and every 4xx ERR_BAD_REQUEST — so consulting
      // codes first would let a real HTTP response be misread as a transport
      // failure.
      const errorResponse = axios.isAxiosError(error) ? error.response : undefined;
      // Only a reply-less failure is a transport failure, so classification
      // must ignore any code attached to an HTTP response — axios stamps one
      // on those too. Diagnostics should not: the message below keeps whatever
      // code there is, response or not.
      const diagnosticCode = connectionErrorCode(error);
      const transportCode = errorResponse ? undefined : diagnosticCode;

      // No reply at all — a transport failure.
      //
      // Deliberately the narrow `isNetworkError` net, not `isConnectivityError`:
      // this call mints a fresh data encryption key on every invocation, and
      // the reconnect path retries under the *same* session tag. If the server
      // in fact persisted a timed-out request, it keeps the first key and
      // ignores the resubmitted one, so treating an ambiguous failure as
      // "offline" would leave the session encrypted under a key the app does
      // not hold — silent corruption in place of a loud failure.
      if (isNetworkError(transportCode)) {
        connectionState.fail({
          operation: 'Session creation',
          caller: 'api.getOrCreateSession',
          errorCode: transportCode,
          url: `${configuration.serverUrl}/v1/sessions`
        });
        return null;
      }

      // Handle 404 gracefully - server endpoint may not be available yet
      const is404Error = (
        (axios.isAxiosError(error) && error.response?.status === 404) ||
        (error && typeof error === 'object' && 'response' in error && (error as any).response?.status === 404)
      );
      if (is404Error) {
        connectionState.fail({
          operation: 'Session creation',
          errorCode: '404',
          url: `${configuration.serverUrl}/v1/sessions`
        });
        return null;
      }

      // Handle 5xx server errors - use offline mode with auto-reconnect
      if (axios.isAxiosError(error) && error.response?.status) {
        const status = error.response.status;
        if (status >= 500) {
          connectionState.fail({
            operation: 'Session creation',
            errorCode: String(status),
            url: `${configuration.serverUrl}/v1/sessions`,
            details: ['Server encountered an error, will retry automatically']
          });
          return null;
        }
      }

      // Keep the transport code and the original error attached. Diagnosing
      // the daemon crash this guard exists for hinged on seeing the bare
      // `code: 'ECONNABORTED'` in the logs; flattening to a message string
      // throws that away.
      const message = error instanceof Error ? error.message : 'Unknown error';
      throw new Error(
        `Failed to get or create session: ${diagnosticCode ? `${diagnosticCode} — ` : ''}${message}`,
        { cause: error }
      );
    }
  }

  /**
   * Resolve the machine encryption key and the wrap material used to register
   * it. Shared so the offline fallback keys its machine exactly the way a
   * successful registration would.
   */
  private resolveMachineEncryption(): {
    encryptionKey: Uint8Array,
    encryptionVariant: 'legacy' | 'dataKey',
    wrapMaterial: { machineKey: Uint8Array, accountPublicKey: Uint8Array } | null,
  } {
    const machineEncryption = this.accountCredential().encryption;
    if (machineEncryption.type === 'dataKey') {
      return {
        encryptionKey: machineEncryption.machineKey,
        encryptionVariant: 'dataKey',
        wrapMaterial: {
          machineKey: machineEncryption.machineKey,
          accountPublicKey: machineEncryption.publicKey,
        },
      };
    }
    // Legacy encryption.
    // aplus §6-1 Phase 3b — legacy 활성이어도 병기된 provisioned 재료가
    // 있으면 wrap 된 machineKey 를 서버에 등록한다 (서버는 write-once
    // 백필). RPC 암호화는 여전히 legacy secret — 동작 무변경.
    return {
      encryptionKey: machineEncryption.secret,
      encryptionVariant: 'legacy',
      wrapMaterial: machineEncryption.provisioned
        ? {
          machineKey: machineEncryption.provisioned.machineKey,
          accountPublicKey: machineEncryption.provisioned.publicKey,
        }
        : null,
    };
  }

  /**
   * Build the local-only machine used when the server cannot be reached.
   *
   * Versions start at 0; the sync client reconciles them against the server on
   * reconnect via its version-mismatch retry, so starting low is self-healing.
   * Exposed so callers that must not fail — the daemon's startup path — can
   * fall back even when getOrCreateMachine throws.
   */
  buildOfflineMachine(opts: {
    machineId: string,
    metadata: MachineMetadata,
    daemonState?: DaemonState,
  }): Machine {
    const { encryptionKey, encryptionVariant } = this.resolveMachineEncryption();
    return {
      id: opts.machineId,
      encryptionKey,
      encryptionVariant,
      metadata: opts.metadata,
      metadataVersion: 0,
      daemonState: opts.daemonState || null,
      daemonStateVersion: 0,
    };
  }

  /**
   * Register or update machine with the server
   * Returns the current machine state from the server with decrypted metadata and daemonState
   */
  async getOrCreateMachine(opts: {
    machineId: string,
    metadata: MachineMetadata,
    daemonState?: DaemonState,
    /** aplus §6-1 B1 — 서버 서비스 공개키(base64). 있으면 machineKey 를
     *  서버 몫으로도 wrap 해 serverDataEncryptionKey 로 등록한다. */
    serverPublicKey?: string | null,
    /**
     * aplus-dev-studio specs/e2ee-machine-control-boundary — in strict mode the
     * server receives only the server-lane key, never the machine key.
     */
    machineControl?: 'compat' | 'strict',
  }): Promise<Machine> {
    if (this.principal.kind === 'managed-session') {
      // A managed child has no machine identity of its own; the runtime it
      // runs inside is the registered thing, and its scoped bearer could not
      // register one anyway.
      throw new Error('a managed session does not register a machine');
    }
    if (this.principal.kind === 'managed-machine') {
      // The parent registered this Machine, with key material the server keeps
      // write-once. Registering again would at best be a no-op and at worst
      // replace what the parent stored — and then nothing can read the machine.
      throw new Error('a managed runtime does not register its own machine');
    }

    const { encryptionKey, encryptionVariant, wrapMaterial } = this.resolveMachineEncryption();
    if (this.usesWorkMachineExecutionGrant()) {
      if (encryptionVariant !== 'dataKey') {
        throw new Error('an existing work machine needs its issued data key');
      }
      const row = await this.fetchRegisteredMachineRow(opts.machineId);
      await this.restoreWorkMachineServerKeyCopies(row, wrapMaterial!.machineKey, opts);
      const machine = this.decodeRegisteredMachine(row, encryptionKey);
      return opts.daemonState
        ? { ...machine, daemonState: { ...machine.daemonState, ...opts.daemonState } }
        : machine;
    }
    // aplus §6-1 B1 — 서버 서비스 공개키가 알려져 있으면 machineKey 를 서버
    // 몫으로도 wrap 한다 (이중 수신자). 세션 키는 여기 관여하지 않는다.
    const serverPublicKey = opts.serverPublicKey
      ? decodeBase64(opts.serverPublicKey)
      : null;
    // A strict process never escrows, whichever mode a caller asks for.
    const strict = opts.machineControl === 'strict' || configuration.machineControl === 'strict';
    const { dataEncryptionKey, serverDataEncryptionKey, serverRpcKeyEnvelope } =
      buildMachineKeyEnvelopes(wrapMaterial, serverPublicKey, { escrowMachineKey: !strict });

    // Helper to create minimal machine object for offline mode (DRY)
    const createMinimalMachine = (): Machine => this.buildOfflineMachine(opts);

    // Create machine
    try {
      const response = await axios.post(
        `${configuration.serverUrl}/v1/machines`,
        {
          id: opts.machineId,
          metadata: encodeBase64(encrypt(encryptionKey, encryptionVariant, opts.metadata)),
          daemonState: opts.daemonState ? encodeBase64(encrypt(encryptionKey, encryptionVariant, opts.daemonState)) : undefined,
          dataEncryptionKey: dataEncryptionKey ? encodeBase64(dataEncryptionKey) : undefined,
          serverDataEncryptionKey: serverDataEncryptionKey ? encodeBase64(serverDataEncryptionKey) : undefined,
          serverRpcKeyEnvelope: serverRpcKeyEnvelope ? encodeBase64(serverRpcKeyEnvelope) : undefined
        },
        {
          headers: {
            'Authorization': `Bearer ${this.bearer()}`,
            'Content-Type': 'application/json',
            'X-Happy-Client': `cli-coding-session/${configuration.currentCliVersion}`
          },
          timeout: 60000 // 1 minute timeout for very bad network connections
        }
      );


      const raw = response.data.machine;
      logger.debug(`[API] Machine ${opts.machineId} registered/updated with server`);
      const serverDaemonState = raw.daemonState
        ? decrypt(encryptionKey, encryptionVariant, decodeBase64(raw.daemonState))
        : null;

      // Return decrypted machine like we do for sessions
      const machine: Machine = {
        id: raw.id,
        encryptionKey: encryptionKey,
        encryptionVariant: encryptionVariant,
        metadata: raw.metadata ? decrypt(encryptionKey, encryptionVariant, decodeBase64(raw.metadata)) : null,
        metadataVersion: raw.metadataVersion || 0,
        // Existing machines return the previously persisted state. Keep its
        // forward-compatible fields, but seed this process's startup state so
        // ApiMachine.connect() publishes the new ephemeral capabilities.
        daemonState: opts.daemonState
          ? { ...serverDaemonState, ...opts.daemonState }
          : serverDaemonState,
        daemonStateVersion: raw.daemonStateVersion || 0,
      };
      return machine;
    } catch (error) {
      // Classify on whether the server answered at all, before looking at any
      // error code. axios stamps a `code` on HTTP failures too — every 5xx
      // carries ERR_BAD_RESPONSE and every 4xx ERR_BAD_REQUEST — so consulting
      // codes first would swallow real HTTP responses as transport failures and
      // leave the status branches below unreachable.
      const errorResponse = axios.isAxiosError(error) ? error.response : undefined;

      // The server answered. It is reachable, so this is not offline mode.
      if (errorResponse?.status) {
        const status = errorResponse.status;

        if (status === 403 || status === 409) {
          // Re-auth conflict: machine registered to old account, re-association not allowed
          console.log(chalk.yellow(
            `⚠️  Machine registration rejected by the server with status ${status}`
          ));
          console.log(chalk.yellow(
            `   → This machine ID is already registered to another account on the server`
          ));
          console.log(chalk.yellow(
            `   → This usually happens after re-authenticating with a different account`
          ));
          console.log(chalk.yellow(
            `   → Run 'happy doctor clean' to reset local state and generate a new machine ID`
          ));
          console.log(chalk.yellow(
            `   → Open a GitHub issue if this problem persists`
          ));
          return createMinimalMachine();
        }

        // Handle 5xx - server error, use offline mode with auto-reconnect
        if (status >= 500) {
          connectionState.fail({
            operation: 'Machine registration',
            errorCode: String(status),
            url: `${configuration.serverUrl}/v1/machines`,
            details: ['Server encountered an error, will retry automatically']
          });
          return createMinimalMachine();
        }

        // Handle 404 - endpoint may not be available yet
        if (status === 404) {
          connectionState.fail({
            operation: 'Machine registration',
            errorCode: '404',
            url: `${configuration.serverUrl}/v1/machines`
          });
          return createMinimalMachine();
        }

        // Handle 401 - the token expired or was rotated. Recoverable by the
        // user, so say what to do rather than dying with an opaque stack.
        // Logged as well as printed: the daemon is spawned with stdio 'ignore',
        // so on the path this matters most console output goes nowhere.
        if (status === 401) {
          logger.debug('[API] Machine registration rejected with 401 — credentials are no longer valid, run `happy auth`');
          console.log(chalk.yellow(
            `⚠️  Machine registration rejected by the server with status 401`
          ));
          console.log(chalk.yellow(
            `   → Your credentials are no longer valid — run 'happy auth' to sign in again`
          ));
          return createMinimalMachine();
        }

        // Rate limiting is transient by definition, and the reconnect loop is
        // the right thing to wait on.
        if (status === 429) {
          connectionState.fail({
            operation: 'Machine registration',
            errorCode: '429',
            url: `${configuration.serverUrl}/v1/machines`,
            details: ['Will retry automatically']
          });
          return createMinimalMachine();
        }

        // Any other 4xx the server managed to return — 400 and 422 from a
        // request this client built wrong, 426 for a client too old, and so on.
        // These are permanent: retrying identical bytes will fail identically,
        // and registration is attempted exactly once per process. Saying
        // "server unreachable, will retry" would be false twice over, so report
        // it as the contract problem it is. Still return a local machine rather
        // than throwing — the daemon staying up is the point of this path.
        if (status >= 400) {
          logger.debug(`[API] Machine registration rejected with ${status}`, errorResponse.data);
          console.log(chalk.yellow(
            `⚠️  The server rejected machine registration with status ${status}`
          ));
          console.log(chalk.yellow(
            `   → Continuing with local-only state; this machine will not sync`
          ));
          console.log(chalk.yellow(
            `   → This is a client/server mismatch rather than a network problem — please report it`
          ));
          return createMinimalMachine();
        }

        // A non-4xx status that still rejected: axios raises ERR_BAD_RESPONSE
        // with `response` set and a 2xx status when the body will not parse —
        // a captive portal or proxy answering 200 with HTML. Calling that a
        // rejection would be false, and a body we cannot read means we cannot
        // trust anything about the registration, so fail instead of pretending
        // to be offline. The daemon guard keeps the daemon up; the agent CLIs
        // print this message, so say something better than a parser error.
        throw new Error(
          `Machine registration returned an unreadable response (status ${status})`,
          { cause: error }
        );
      }

      // No reply at all — a transport failure.
      //
      // The wide `isConnectivityError` net, unlike the session path above:
      // `POST /v1/machines` is an idempotent upsert keyed on a machine id, and
      // the machine key is derived from credentials rather than generated per
      // call, so replaying a request the server already applied is harmless.
      // Registration is also on the daemon's startup path, where an unhandled
      // error is a FATAL exit — being generous here is what keeps the daemon
      // alive through a network blip.
      const errorCode = connectionErrorCode(error);
      if (isConnectivityError(errorCode)) {
        connectionState.fail({
          operation: 'Machine registration',
          caller: 'api.getOrCreateMachine',
          errorCode,
          url: `${configuration.serverUrl}/v1/machines`
        });
        return createMinimalMachine();
      }

      // Anything left is not a transport failure and not an HTTP response —
      // a genuine defect (bad encryption input, a programming error). Those
      // must stay loud rather than be masked as "offline".
      throw error;
    }
  }

  /** The encryption identity is stable across bearer refresh; no bearer is written to the spool. */
  private usageRecoveryKey(): Uint8Array | undefined {
    if (this.principal.kind === 'managed-machine') return new Uint8Array(createHash('sha256').update('happy-managed-usage-recovery-v1').update(this.principal.machineKey).digest());
    if (this.principal.kind !== 'account') return undefined;
    try { return loadUsageRecoveryKey(join(configuration.happyHomeDir, 'usage-spool'), usageRecoveryMaterial(this.principal.credential)); }
    catch {
      logger.warn('[USAGE] Encrypted recovery identity unavailable; pending files retained. Session-local delivery remains available; daemon replay may require the previous key.');
      return undefined;
    }
  }

  /** Uses only account-authorized lookup results. Machine bearers cannot impersonate session owners. */
  startUsageRecovery(isCurrent: () => Promise<boolean> = async () => true,
    localSession: (id: string) => UsageRecoverySession | null = () => null,
    managedToken?: () => Promise<string | null>, currentAccount?: () => Promise<Credentials | null>): () => Promise<void> {
    const recoveryKey = this.usageRecoveryKey();
    if (!recoveryKey) {
      logger.warn('[USAGE] Daemon usage recovery needs account authorization; scoped queues retained');
      return async () => undefined;
    }
    if (this.principal.kind === 'managed-machine') {
      if (!managedToken) {
        logger.warn('[USAGE] Managed replay requires a current protected daemon credential; queues retained');
        return async () => undefined;
      }
      const machineId = this.principal.machineId;
      const server = configuration.serverUrl;
      const origin = new URL(server).origin;
      let stopped = false;
      const abort = new AbortController();
      const worker = new ProviderUsageRecovery({
        root: this.principal.usageRecoveryRoot ?? join(configuration.happyHomeDir, 'usage-spool'), eventRoot: MANAGED_USAGE_SPOOL_ROOT,
        server, recoveryKey, batchSize: 10,
        authorization: async () => { const token = await managedToken(); return token ? createHash('sha256').update(token).digest('hex') : null; },
        resolve: async (id, sealed) => !stopped && sealed?.sessionId === id ? sealed : null,
        send: async event => {
          if (stopped || new URL(configuration.serverUrl).origin !== origin) return false;
          const token = await managedToken();
          if (!token) return false;
          try {
            const response = await axios.post(`${server}/v1/machines/${encodeURIComponent(machineId)}/usage-replay`, event,
              { headers: { Authorization: `Bearer ${token}` }, timeout: 10000, maxRedirects: 0, signal: abort.signal });
            return response.data?.success === true;
          } catch (error) {
            if (axios.isAxiosError(error) && error.response?.status === 403) return { held: 'authorization-denied' as const, authorization: createHash('sha256').update(token).digest('hex') };
            throw error;
          }
        },
      });
      worker.start();
      return async () => { stopped = true; abort.abort(); await worker.stop(); };
    }
    const server = configuration.serverUrl;
    const origin = new URL(server).origin;
    let credential = this.accountCredential();
    const headers = { Authorization: `Bearer ${credential.token}` };
    let cursor: string | undefined;
    let stopped = false;
    const cancel = new Set<() => void>();
    const allowed = async () => {
      if (stopped || new URL(configuration.serverUrl).origin !== origin || !await isCurrent()) return false;
      if (currentAccount && this.principal.kind === 'account') {
        const current = await currentAccount();
        if (!current || !Buffer.from(loadUsageRecoveryKey(join(configuration.happyHomeDir, 'usage-spool'), usageRecoveryMaterial(current))).equals(Buffer.from(recoveryKey))) {
          logger.warn('[USAGE] Recovery credential key changed without continuity; encrypted queues retained');
          return false;
        }
        credential = current;
        headers.Authorization = `Bearer ${current.token}`;
      }
      return true;
    };
    const sessionKey = (raw: any, sealedSession?: UsageRecoverySession): UsageRecoverySession | null => {
      const encryption = credential.encryption;
      if (!raw || typeof raw.id !== 'string') return null;
      if (!raw.dataEncryptionKey) return encryption.type === 'legacy'
        ? { sessionId: raw.id, key: encryption.secret, variant: 'legacy' } : null;
      const candidate = sealedSession ?? localSession(raw.id);
      if (candidate && candidate.sessionId === raw.id && candidate.variant === 'dataKey' && candidate.key.length === 32
        && typeof raw.metadata === 'string' && decrypt(candidate.key, 'dataKey', decodeBase64(raw.metadata)) !== null) return candidate;
      // CLI credentials have only the account PUBLIC key. They cannot unwrap historic account
      // envelopes. Those queues stay pending unless a recoverable manifest supplies the key.
      return null;
    };
    const worker = new ProviderUsageRecovery({
      root: join(configuration.happyHomeDir, 'usage-spool'), server, recoveryKey, batchSize: 10,
      resolve: async (id, sealedSession) => {
        if (!await allowed()) return null;
        const response = await axios.post(`${server}/v2/sessions/lookup`, { ids: [id] }, { headers, timeout: 10000, maxRedirects: 0 });
        const rows = response.data?.sessions;
        if (!Array.isArray(rows) || rows.length !== 1 || rows[0].id !== id) return null;
        return sessionKey(rows[0], sealedSession);
      },
      legacyPage: async () => {
        if (!await allowed()) throw new Error('credentials unavailable');
        const response = await axios.get(`${server}/v2/sessions`, { params: { limit: 20, ...(cursor ? { cursor } : {}) }, headers, timeout: 10000, maxRedirects: 0 });
        if (!Array.isArray(response.data?.sessions)) throw new Error('invalid session page');
        cursor = response.data.hasNext && typeof response.data.nextCursor === 'string' ? response.data.nextCursor : undefined;
        return { sessions: response.data.sessions.slice(0, 20).map((row: unknown) => sessionKey(row)).filter((s: UsageRecoverySession | null): s is UsageRecoverySession => s !== null), done: !response.data.hasNext };
      },
      send: async event => {
        if (!await allowed()) return false;
        ProviderUsageEventV1Schema.parse(event);
        return new Promise<boolean>(resolve => {
          const socket = io(server, { path: '/v1/updates', auth: { token: credential.token, clientType: 'session-scoped', sessionId: event.sessionId },
            transports: ['websocket'], reconnection: false, autoConnect: false });
          let done = false;
          const finish = (success: boolean) => { if (done) return; done = true; clearTimeout(timer); cancel.delete(abort); socket.disconnect(); resolve(success); };
          const abort = () => finish(false);
          const timer = setTimeout(abort, 10000);
          cancel.add(abort);
          socket.once('connect_error', abort);
          socket.once('disconnect', abort);
          socket.once('connect', () => socket.emit('provider-usage-report', event, (ack: unknown) => finish(
            typeof ack === 'object' && ack !== null && 'success' in ack && ack.success === true)));
          socket.connect();
        });
      },
    });
    worker.start();
    return async () => { stopped = true; for (const abort of cancel) abort(); await worker.stop(); };
  }

  /** Called only by the daemon after validating a parent-signed managed launch envelope. */
  provisionManagedUsageRecovery(input: { sessionId: string; key: Uint8Array; serverOrigin: string }): void {
    if (this.principal.kind !== 'managed-machine' || input.key.length !== 32
      || new URL(input.serverOrigin).origin !== new URL(configuration.serverUrl).origin) throw new Error('managed usage recovery scope mismatch');
    new ProviderUsageSpool({ root: this.principal.usageRecoveryRoot ?? join(configuration.happyHomeDir, 'usage-spool'), server: configuration.serverUrl,
      sessionId: input.sessionId, key: input.key, variant: 'dataKey', recoveryKey: this.usageRecoveryKey() }).provisionRecovery();
  }

  private usageSpool(session: Session): ProviderUsageSpool {
    if (this.principal.kind === 'managed-machine') throw new Error('machine credentials cannot deliver session usage');
    return new ProviderUsageSpool({
      root: this.principal.kind === 'managed-session' ? MANAGED_USAGE_SPOOL_ROOT : join(configuration.happyHomeDir, 'usage-spool'),
      publicCiphertext: this.principal.kind === 'managed-session', server: configuration.serverUrl,
      sessionId: session.id, key: session.encryptionKey, variant: session.encryptionVariant, recoveryKey: this.usageRecoveryKey(),
    });
  }

  sessionSyncClient(session: Session, options: ApiSessionClientOptions = {}): ApiSessionClient {
    if (this.principal.kind === 'managed-session') {
      if (options.trackShutdownStorage) throw new Error('Standalone storage tracking is not a managed runtime capability');
      if (options.withFilesystemMutation) throw new Error('Host filesystem admission is not a managed runtime capability');
      if (options.admitSubprocess) throw new Error('Host subprocess admission is not a managed runtime capability');
      applySessionUrlEnv(process.env, session.id, configuration.webappUrl);
      // The explicit mode, never inferred: it decides whether redirects are
      // followed and which origin may see this bearer.
      return new ApiSessionClient(
        this.principal.attachment.scopedToken, session, this.principal.attachment.managed,
        { providerUsageStore: this.usageSpool(session) },
      );
    }
    if (this.principal.kind === 'work-machine-session') {
      const principal = this.principal;
      if (principal.credential.sessionId !== session.id || session.encryptionVariant !== 'dataKey') {
        throw new Error('Work machine session authorization mismatch');
      }
      applySessionUrlEnv(process.env, session.id, configuration.webappUrl);
      const client = new ApiSessionClient(this.bearer(), session, undefined, { ...options, providerUsageStore: this.usageSpool(session) });
      client.bindWorkMachineCredential(principal.credential, token => { principal.token = token; },
        () => this.permitWorkMachineSessionExecution());
      return client;
    }
    // The session id is confirmed exactly here for every flavor (claude, codex,
    // gemini, openclaw, acp — online, reconnect-in-place, and offline→reconnect
    // all funnel through this factory before the agent loop starts), so export
    // the session's own web URL for agent shell subprocesses to inherit
    // (specs/desktop-issue-pr-session-link R2). The confirmed current id wins
    // over stale values inherited from a parent or an earlier resume process.
    applySessionUrlEnv(process.env, session.id, configuration.webappUrl);
    return new ApiSessionClient(this.bearer(), session, undefined, { ...options, providerUsageStore: this.usageSpool(session) });
  }

  machineSyncClient(machine: Machine, deviceKeys?: DeviceKeys, deviceEnrollment?: ReturnType<typeof createDeviceEnrollment>, processState?: DaemonState,
    withFilesystemMutation?: CommonHandlerOptions['withFilesystemMutation'], admitSubprocess?: CommonHandlerOptions['admitSubprocess'],
    reserveLegacyDispatch?: (roots: readonly string[]) => Promise<LegacyDispatchReservation>): ApiMachineClient {
    return withFilesystemMutation || admitSubprocess || reserveLegacyDispatch
      ? new ApiMachineClient(this.bearer(), machine, deviceKeys, deviceEnrollment, processState, withFilesystemMutation, admitSubprocess, reserveLegacyDispatch)
      : new ApiMachineClient(this.bearer(), machine, deviceKeys, deviceEnrollment, processState);
  }

  /**
   * Post a session event to the durable event log on the server.
   * Used by daemon recovery to emit session-end for dead sessions. `token` is a protected
   * conversation's own session credential, which the server requires there.
   */
  async postSessionEvent(sessionId: string, eventType: string, content: string, token?: string): Promise<void> {
    try {
      await axios.post(
        `${configuration.serverUrl}/v3/sessions/${sessionId}/events`,
        { eventType, content },
        {
          headers: {
            'Authorization': `Bearer ${token ?? this.bearer()}`,
            'Content-Type': 'application/json'
          },
          timeout: 10000
        }
      );
      logger.debug(`[API] Session event posted: ${eventType} for session ${sessionId}`);
    } catch (error) {
      logger.debug(`[API] Failed to post session event: ${error}`);
    }
  }

  push(): PushNotificationClient {
    if (!this.pushClient) {
      // There is no account here to notify, and the scoped bearer could not
      // read an account's push tokens even if there were.
      throw new Error('a managed session has no push notification client');
    }
    return this.pushClient;
  }

  /**
   * Register a vendor API token with the server
   * The token is sent as a JSON string - server handles encryption
   */
  async registerVendorToken(vendor: 'openai' | 'anthropic' | 'gemini', apiKey: any): Promise<void> {
    try {
      const response = await axios.post(
        `${configuration.serverUrl}/v1/connect/${vendor}/register`,
        {
          token: JSON.stringify(apiKey)
        },
        {
          headers: {
            'Authorization': `Bearer ${this.bearer()}`,
            'Content-Type': 'application/json',
            'X-Happy-Client': `cli-coding-session/${configuration.currentCliVersion}`
          },
          timeout: 5000
        }
      );

      if (response.status !== 200 && response.status !== 201) {
        throw new Error(`Server returned status ${response.status}`);
      }

      logger.debug(`[API] Vendor token for ${vendor} registered successfully`);
    } catch (error) {
      logger.debug(`[API] [ERROR] Failed to register vendor token:`, error);
      throw new Error(`Failed to register vendor token: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Get vendor API token from the server
   * Returns the token if it exists, null otherwise
   */
  async getVendorToken(vendor: 'openai' | 'anthropic' | 'gemini'): Promise<any | null> {
    try {
      const response = await axios.get(
        `${configuration.serverUrl}/v1/connect/${vendor}/token`,
        {
          headers: {
            'Authorization': `Bearer ${this.bearer()}`,
            'Content-Type': 'application/json',
            'X-Happy-Client': `cli-coding-session/${configuration.currentCliVersion}`
          },
          timeout: 5000
        }
      );

      if (response.status === 404) {
        logger.debug(`[API] No vendor token found for ${vendor}`);
        return null;
      }

      if (response.status !== 200) {
        throw new Error(`Server returned status ${response.status}`);
      }

      // Log raw response for debugging
      logger.debug(`[API] Raw vendor token response:`, {
        status: response.status,
        dataKeys: Object.keys(response.data || {}),
        hasToken: 'token' in (response.data || {}),
        tokenType: typeof response.data?.token,
      });

      // Token is returned as JSON string, parse it
      let tokenData: any = null;
      if (response.data?.token) {
        if (typeof response.data.token === 'string') {
          try {
            tokenData = JSON.parse(response.data.token);
          } catch (parseError) {
            logger.debug(`[API] Failed to parse token as JSON, using as string:`, parseError);
            tokenData = response.data.token;
          }
        } else if (response.data.token !== null) {
          // Token exists and is not null
          tokenData = response.data.token;
        } else {
          // Token is explicitly null - treat as not found
          logger.debug(`[API] Token is null for ${vendor}, treating as not found`);
          return null;
        }
      } else if (response.data && typeof response.data === 'object') {
        // Maybe the token is directly in response.data
        // But check if it's { token: null } - treat as not found
        if (response.data.token === null && Object.keys(response.data).length === 1) {
          logger.debug(`[API] Response contains only null token for ${vendor}, treating as not found`);
          return null;
        }
        tokenData = response.data;
      }
      
      // Final check: if tokenData is null or { token: null }, return null
      if (tokenData === null || (tokenData && typeof tokenData === 'object' && tokenData.token === null && Object.keys(tokenData).length === 1)) {
        logger.debug(`[API] Token data is null for ${vendor}`);
        return null;
      }
      
      logger.debug(`[API] Vendor token for ${vendor} retrieved successfully`, {
        tokenDataType: typeof tokenData,
        tokenDataKeys: tokenData && typeof tokenData === 'object' ? Object.keys(tokenData) : 'not an object',
      });
      return tokenData;
    } catch (error: any) {
      if (error.response?.status === 404) {
        logger.debug(`[API] No vendor token found for ${vendor}`);
        return null;
      }
      logger.debug(`[API] [ERROR] Failed to get vendor token:`, error);
      return null;
    }
  }

  /**
   * Mark a session as inactive on the server (active=false). Does NOT
   * change `lifecycleState`, so the session remains visible in the app
   * and resumable — same effect as the in-app "Archive" button hitting
   * the /archive endpoint, but without the extra metadata.
   *
   * Used during graceful shutdown (Ctrl-C / SIGTERM) as a synchronous
   * fallback for the socket-based session-end signal: even if the
   * socket emit doesn't drain before the process exits, the HTTP
   * response confirms the deactivate landed.
   */
  async deactivateSession(sessionId: string): Promise<boolean> {
    try {
      const response = await axios.post(
        `${configuration.serverUrl}/v1/sessions/${sessionId}/archive`,
        {},
        {
          headers: {
            'Authorization': `Bearer ${this.bearer()}`,
            'X-Happy-Client': `cli-coding-session/${configuration.currentCliVersion}`,
          },
          timeout: 3000,
        },
      );
      return response.status >= 200 && response.status < 300;
    } catch (error) {
      logger.debug('[API] deactivateSession failed:', error);
      return false;
    }
  }
}
