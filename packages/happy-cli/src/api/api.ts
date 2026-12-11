import { createArtifactRuntime } from '@/modules/artifacts/runtime';
import axios from 'axios'
import { logger } from '@/ui/logger'
import { extractSessionHistoryDependencies } from '@slopus/happy-wire';
import type { AgentState, CreateSessionResponse, Metadata, Session, Machine, MachineMetadata, DaemonState } from '@/api/types'
import { ApiSessionClient } from './apiSession';
import { ApiMachineClient } from './apiMachine';
import { decodeBase64, encodeBase64, getRandomBytes, encrypt, decrypt, libsodiumEncryptForPublicKey } from './encryption';
import { PushNotificationClient } from './pushNotifications';
import { configuration } from '@/configuration';
import chalk from 'chalk';
import { Credentials } from '@/persistence';
import { connectionState, isNetworkError } from '@/utils/serverConnectionErrors';
import type { WorkerSessionStartupLifecycle } from './sessionStartupTrace';
import type { CodexAccountAuth } from '@/codex/codexAccountAuth';
import { codexAccountServerUrl, CodexAccountRequestError, type CodexAccountProfile, type CodexGrantRedemption, type CodexLaunchAttribution, type CodexQuotaReport, type CodexQuotaProbeReport } from './codexAccountTypes';

export class ApiClient {

  static async create(credential: Credentials, startupLifecycle?: WorkerSessionStartupLifecycle) {
    return new ApiClient(credential, startupLifecycle);
  }

  private readonly credential: Credentials;
  private readonly pushClient: PushNotificationClient;
  private readonly startupLifecycle: WorkerSessionStartupLifecycle | undefined;

  private constructor(credential: Credentials, startupLifecycle?: WorkerSessionStartupLifecycle) {
    this.credential = credential
    this.pushClient = new PushNotificationClient(credential.token, configuration.serverUrl)
    this.startupLifecycle = startupLifecycle;
  }

  /**
   * Create a new session or load existing one with the given tag
   */
  async getOrCreateSession(opts: {
    tag: string,
    metadata: Metadata,
    state: AgentState | null
  }): Promise<Session | null> {

    // Resolve encryption key
    let dataEncryptionKey: Uint8Array | null = null;
    let encryptionKey: Uint8Array;
    let encryptionVariant: 'legacy' | 'dataKey';
    if (this.credential.encryption.type === 'dataKey') {

      // Generate new encryption key
      encryptionKey = getRandomBytes(32);
      encryptionVariant = 'dataKey';

      // Derive and encrypt data encryption key
      // const contentDataKey = await deriveKey(this.secret, 'Happy EnCoder', ['content']);
      // const publicKey = libsodiumPublicKeyFromSecretKey(contentDataKey);
      let encryptedDataKey = libsodiumEncryptForPublicKey(encryptionKey, this.credential.encryption.publicKey);
      dataEncryptionKey = new Uint8Array(encryptedDataKey.length + 1);
      dataEncryptionKey.set([0], 0); // Version byte
      dataEncryptionKey.set(encryptedDataKey, 1); // Data key
    } else {
      encryptionKey = this.credential.encryption.secret;
      encryptionVariant = 'legacy';
    }

    // Create session
    try {
      const response = await axios.post<CreateSessionResponse>(
        `${configuration.serverUrl}/v1/sessions`,
        {
          tag: opts.tag,
          metadata: encodeBase64(encrypt(encryptionKey, encryptionVariant, opts.metadata)),
          agentState: opts.state ? encodeBase64(encrypt(encryptionKey, encryptionVariant, opts.state)) : null,
          dataEncryptionKey: dataEncryptionKey ? encodeBase64(dataEncryptionKey) : null,
          historyDependencies: extractSessionHistoryDependencies('', opts.metadata),
        },
        {
          headers: {
            'Authorization': `Bearer ${this.credential.token}`,
            'Content-Type': 'application/json',
            'X-Happy-Client': `cli-coding-session/${configuration.currentCliVersion}`
          },
          timeout: 60000 // 1 minute timeout for very bad network connections
        }
      )

      logger.debug(`Session created/loaded: ${response.data.session.id} (tag: ${opts.tag})`)
      let raw = response.data.session;
      this.startupLifecycle?.bindCreatedSession(raw.id, opts.metadata.machineId);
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
      logger.debug('[API] [ERROR] Failed to get or create session', { errorCode: 'session-create-failed' });

      // Check if it's a connection error
      if (error && typeof error === 'object' && 'code' in error) {
        const errorCode = (error as any).code;
        if (isNetworkError(errorCode)) {
          connectionState.fail({
            operation: 'Session creation',
            caller: 'api.getOrCreateSession',
            errorCode,
            url: `${configuration.serverUrl}/v1/sessions`
          });
          return null;
        }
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

      throw new Error(`Failed to get or create session: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Register or update machine with the server
   * Returns the current machine state from the server with decrypted metadata and daemonState
   */
  async getOrCreateMachine(opts: {
    machineId: string,
    metadata: MachineMetadata,
    daemonState?: DaemonState,
  }): Promise<Machine> {

    // Resolve encryption key
    let dataEncryptionKey: Uint8Array | null = null;
    let encryptionKey: Uint8Array;
    let encryptionVariant: 'legacy' | 'dataKey';
    if (this.credential.encryption.type === 'dataKey') {
      // Encrypt data encryption key
      encryptionVariant = 'dataKey';
      encryptionKey = this.credential.encryption.machineKey;
      let encryptedDataKey = libsodiumEncryptForPublicKey(this.credential.encryption.machineKey, this.credential.encryption.publicKey);
      dataEncryptionKey = new Uint8Array(encryptedDataKey.length + 1);
      dataEncryptionKey.set([0], 0); // Version byte
      dataEncryptionKey.set(encryptedDataKey, 1); // Data key
    } else {
      // Legacy encryption
      encryptionKey = this.credential.encryption.secret;
      encryptionVariant = 'legacy';
    }

    // Helper to create minimal machine object for offline mode (DRY)
    const createMinimalMachine = (): Machine => {
      return ({
      id: opts.machineId,
      encryptionKey: encryptionKey,
      encryptionVariant: encryptionVariant,
      metadata: opts.metadata,
      metadataVersion: 0,
      daemonState: opts.daemonState || null,
      daemonStateVersion: 0,
      });
    };

    // Create machine
    try {
      const response = await axios.post(
        `${configuration.serverUrl}/v1/machines`,
        {
          id: opts.machineId,
          metadata: encodeBase64(encrypt(encryptionKey, encryptionVariant, opts.metadata)),
          daemonState: opts.daemonState ? encodeBase64(encrypt(encryptionKey, encryptionVariant, opts.daemonState)) : undefined,
          dataEncryptionKey: dataEncryptionKey ? encodeBase64(dataEncryptionKey) : undefined
        },
        {
          headers: {
            'Authorization': `Bearer ${this.credential.token}`,
            'Content-Type': 'application/json',
            'X-Happy-Client': `cli-coding-session/${configuration.currentCliVersion}`
          },
          timeout: 60000 // 1 minute timeout for very bad network connections
        }
      );


      const raw = response.data.machine;
      logger.debug(`[API] Machine ${opts.machineId} registered/updated with server`);

      // Return decrypted machine like we do for sessions
      const machine: Machine = {
        id: raw.id,
        encryptionKey: encryptionKey,
        encryptionVariant: encryptionVariant,
        metadata: raw.metadata ? decrypt(encryptionKey, encryptionVariant, decodeBase64(raw.metadata)) : null,
        metadataVersion: raw.metadataVersion || 0,
        daemonState: raw.daemonState ? decrypt(encryptionKey, encryptionVariant, decodeBase64(raw.daemonState)) : null,
        daemonStateVersion: raw.daemonStateVersion || 0,
      };
      return machine;
    } catch (error) {
      // Handle connection errors gracefully
      if (axios.isAxiosError(error) && error.code && isNetworkError(error.code)) {
        connectionState.fail({
          operation: 'Machine registration',
          caller: 'api.getOrCreateMachine',
          errorCode: error.code,
          url: `${configuration.serverUrl}/v1/machines`
        });
        return createMinimalMachine();
      }

      // Handle 403/409 - server rejected request due to authorization conflict
      // This is NOT "server unreachable" - server responded, so don't use connectionState
      if (axios.isAxiosError(error) && error.response?.status) {
        const status = error.response.status;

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
      }

      // For other errors, rethrow
      throw error;
    }
  }

  async assertUnmanagedArtifactRunner(machineId: string, directory: string) {
    const identity = this.credential.encryption.type === 'legacy' ? this.credential.encryption.secret : this.credential.encryption.publicKey;
    const runtime = createArtifactRuntime(identity, machineId);
    if (runtime.supported) await (await runtime.getStore()).assertUnmanagedRunner(directory);
  }

  sessionSyncClient(session: Session): ApiSessionClient {
    return new ApiSessionClient(this.credential.token, session, this.startupLifecycle, this.credential.encryption.type === 'legacy' ? this.credential.encryption.secret : this.credential.encryption.publicKey);
  }

  machineSyncClient(machine: Machine): ApiMachineClient {
    return new ApiMachineClient(this.credential.token, machine, this.credential.encryption.type === 'legacy' ? this.credential.encryption.secret : this.credential.encryption.publicKey);
  }

  push(): PushNotificationClient {
    return this.pushClient;
  }

  private async codexAccountRequest<T>(
    method: 'POST' | 'PUT',
    path: string,
    data: unknown,
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<T> {
    const serverUrl = codexAccountServerUrl(configuration.serverUrl);
    const timeout = options?.timeoutMs !== undefined
      ? Math.max(1, Math.min(10_000, options.timeoutMs))
      : 10_000;
    try {
      const response = await axios.request<T>({
        method, url: `${serverUrl}/v1/${path}`, data,
        headers: { Authorization: `Bearer ${this.credential.token}`, 'Content-Type': 'application/json' },
        timeout, signal: options?.signal, maxRedirects: 0, maxBodyLength: 70 * 1024, maxContentLength: 70 * 1024,
      });
      return response.data;
    } catch (error) {
      // Never expose Axios config/body, provider text or unreviewed server errors.
      const code = axios.isAxiosError(error) ? error.response?.data?.error : undefined;
      const safeCodes = ['invalid-request', 'credential-identity-mismatch', 'profile-not-found', 'machine-not-found',
        'credential-version-conflict', 'grant-unavailable', 'launch-unavailable', 'session-unavailable', 'codex-account-unbound',
        'quota-attribution-mismatch', 'status-attribution-mismatch', 'invalid-quota-time'];
      throw new CodexAccountRequestError(safeCodes.includes(code) ? code : 'codex-account-request-failed');
    }
  }

  uploadCodexAccount(auth: CodexAccountAuth): Promise<{ profile: CodexAccountProfile }> {
    return this.codexAccountRequest('POST', 'codex-accounts/upload', { auth });
  }
  createCodexSessionGrant(request: { machineId: string; sourceSessionId?: string }): Promise<{ grant: string }> {
    return this.codexAccountRequest('POST', 'codex-session-grants', request);
  }
  redeemCodexSessionGrant(
    request: { machineId: string; grant: string },
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<CodexGrantRedemption> {
    return this.codexAccountRequest('POST', 'codex-session-grants/redeem', request, options);
  }
  attachCodexSession(launchId: string, request: { machineId: string; sourceSessionId: string }): Promise<{ success: true }> {
    return this.codexAccountRequest('POST', `codex-session-grants/${encodeURIComponent(launchId)}/session`, request);
  }
  readCodexSessionCredential(launchId: string, request: { machineId: string; sourceSessionId: string; knownVersion: number }): Promise<import('./codexAccountTypes').CodexSessionCredential> {
    return this.codexAccountRequest('POST', `codex-session-grants/${encodeURIComponent(launchId)}/credential`, request);
  }
  updateCodexAccountCredential(
    profileId: string,
    request: CodexLaunchAttribution & { expectedVersion: number; auth: CodexAccountAuth },
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<{ profile: CodexAccountProfile }> {
    return this.codexAccountRequest('PUT', `codex-accounts/${encodeURIComponent(profileId)}/credential`, request, options);
  }
  reportCodexAccountQuota(
    profileId: string,
    request: CodexQuotaReport,
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<{ accepted: boolean }> {
    return this.codexAccountRequest('PUT', `codex-accounts/${encodeURIComponent(profileId)}/quota-snapshot`, request, options);
  }
  reportCodexAccountQuotaProbe(
    profileId: string,
    request: CodexQuotaProbeReport,
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<{ accepted: boolean }> {
    return this.codexAccountRequest('PUT', `codex-accounts/${encodeURIComponent(profileId)}/quota-probe`, request, options);
  }
  reportCodexAccountStatus(
    profileId: string,
    request: CodexLaunchAttribution & { credentialVersion: number; status: 'needs-refresh' | 'invalid' },
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<{ profile: CodexAccountProfile }> {
    return this.codexAccountRequest('PUT', `codex-accounts/${encodeURIComponent(profileId)}/status`, request, options);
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
            'Authorization': `Bearer ${this.credential.token}`,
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
            'Authorization': `Bearer ${this.credential.token}`,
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
            'Authorization': `Bearer ${this.credential.token}`,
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
