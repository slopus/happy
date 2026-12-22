vi.mock('./useAntigravityModelCatalog', () => ({ useAntigravityModelCatalog: (args: any) => { mocks.agyRead(args); return { catalog: args.enabled ? mocks.agyCatalog : null, verified: !!mocks.agyCatalog && mocks.agyCatalog.directory !== '/other', loading: false, error: false, refresh: async () => {}, ensureFresh: async () => {} }; } }));
vi.mock('./useCodexModelCatalog', () => ({ useCodexModelCatalog: (args: any) => { mocks.codexRead(args); return { catalog: args.enabled ? mocks.codexCatalog : null, fresh: !!mocks.codexCatalog, loading: false, error: false, refresh: mocks.codexRefresh }; } }));
import React from 'react';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error renderer declarations are not installed
import TestRenderer from 'react-test-renderer';
import { latestRelayReply } from '@/utils/replyAgentRelay';
import { useSessionAgentComposer } from './useSessionAgentComposer.web';
vi.mock('./useMagpieModelCatalog', () => ({ useMagpieModelCatalog: () => ({ catalog: mocks.magpieCatalog, refresh: vi.fn() }) }));
const mocks = vi.hoisted(() => ({ spawn: vi.fn(), retry: vi.fn(), sending: false, hydrationError: null as any, flush: vi.fn(), update: vi.fn(),
    preserve: vi.fn(), jobs: [] as any[], durable: vi.fn(), append: vi.fn(), preferences: vi.fn(async (_id: string, _value: any) => {}), recoveryAccepted: vi.fn(), recoveryFailed: vi.fn(), submissionContext: {} as any, reply: undefined as any,
    images: [] as any[], sessions: [] as any[], bindings: [] as any[], agyCatalog: null as any, agyRead: vi.fn(), codexCatalog: null as any, codexRead: vi.fn(), codexRefresh: vi.fn().mockResolvedValue(undefined), magpieCatalog: null as any, alert: vi.fn(), queued: vi.fn(), prompt: 'keep this draft',
    settings: { codingAgentMachines: { m: ['codex', 'claude', 'opencode'] }, agentDefaultOverrides: {} } as any,
    machine: { id: 'm', active: true, activeAt: Date.now(), metadata: { homeDir: '/tmp', cliAvailability: { codex: true, claude: true, opencode: true, antigravity: true } } },
}));
vi.mock('@/sync/storage', () => ({ useMachine: () => mocks.machine, useAllSessions: () => mocks.sessions, useSetting: (k: string) => mocks.settings[k] }));
vi.mock('@/hooks/useCodexAccounts', () => ({ useCodexAccounts: () => ({ loading: false, error: null, bindings: mocks.bindings }) }));
vi.mock('@/hooks/useClaudeModelCatalog', () => ({ useClaudeModelCatalog: () => ({ catalog: { models: [{ code: 'sonnet-native', value: 'Sonnet Native' }], observedAt: 1 }, refresh: vi.fn() }) }));
vi.mock('@/hooks/useSpawnSession', () => ({ useSpawnSession: () => ({ spawn: mocks.spawn, retryHydration: mocks.retry, sending: mocks.sending, hydrationError: mocks.hydrationError }) }));
vi.mock('@/sync/conversationSubmissionRuntime', () => ({
 subscribeConversationSubmissions: () => () => {}, getConversationSubmissions: () => mocks.jobs,
 supportsDurableConversationSubmission: (args: any) => ['codex', 'antigravity'].includes(args.agent) && args.machine?.metadata?.conversationInputDispatch === 1,
 submitConversationSubmission: (...args: any[]) => mocks.durable(...args),
 appendPendingConversationSubmission: (...args: any[]) => mocks.append(...args),
 updatePendingConversationSubmissionPreferences: (...args: any[]) => mocks.preferences(args[0], args[1]),
}));
vi.mock('@/sync/messageStagingQueueRuntime', () => ({ preserveConversationSwitchDraft: (...args: any[]) => mocks.preserve(...args) }));
vi.mock('@/modal', () => ({ Modal: { alert: mocks.alert, confirm: vi.fn().mockResolvedValue(true) } }));
vi.mock('@/text', () => ({ t: (key: string) => key }));
const session: any = { id: 's', metadata: { machineId: 'm', path: '/tmp/project', flavor: 'codex' } };
const base: any = { online: true, model: { key: 'gpt-live', name: 'GPT Live' }, modelOptions: [{ key: 'gpt-live', name: 'GPT Live' }], effort: { key: 'high', name: 'High' }, effortOptions: [], onModelChange: mocks.update, onEffortChange: vi.fn() };
let value: any;let renderer: any;
function mount(source = session) { act(() => { renderer = TestRenderer.create(<Harness source={source} />); }); }
function Harness({ source }: any) { value = useSessionAgentComposer({ session: source, base, replyMessage: mocks.reply, readSubmission: () => ({ ...mocks.submissionContext, prompt: mocks.prompt, images: mocks.images, onQueued: mocks.queued }), flushDraft: mocks.flush });return null; }
beforeEach(() => { renderer?.unmount(); vi.clearAllMocks(); mocks.jobs=[]; mocks.durable.mockReset().mockResolvedValue(undefined); mocks.append.mockReset().mockResolvedValue(true); delete (mocks.machine.metadata as any).conversationInputDispatch; delete (mocks.machine.metadata as any).codexModelCatalog; mocks.spawn.mockReset(); mocks.preserve.mockReset(); mocks.recoveryAccepted.mockReset(); mocks.recoveryFailed.mockReset(); mocks.sending=false;mocks.hydrationError=null;mocks.images=[];mocks.sessions=[];mocks.bindings=[];mocks.magpieCatalog=null;mocks.agyCatalog=null;mocks.codexCatalog=null;mocks.codexRefresh.mockReset().mockResolvedValue(undefined);mocks.prompt='keep this draft';mocks.submissionContext={};mocks.reply=undefined;mocks.settings.agentDefaultOverrides={};mocks.spawn.mockResolvedValue(true); mocks.recoveryAccepted.mockResolvedValue(true); mocks.preserve.mockResolvedValue({ accepted: mocks.recoveryAccepted, failed: mocks.recoveryFailed }); });
describe('Web composer Agent staging', () => {
 it('persists pending picker changes without sending and restores the last desired preference on remount', async () => {
  mocks.jobs = [{ id: 'pending', rootId: 's', sourceId: 's', status: 'accepted', followers: [],
   args: { agent: 'codex', modelMode: 'gpt-6.1-sol', effortLevel: 'ultra', permissionMode: 'read-only' },
   desiredPreferences: { modelMode: 'gpt-6.1-sol', effortLevel: 'high', permissionMode: 'read-only', fastMode: true } }];
  mocks.sessions = [{ id: 'catalog', activeAt: 1, metadata: { machineId: 'm', flavor: 'codex', currentModelCode: 'gpt-6.1-sol',
   models: [{ code: 'gpt-6.1-sol', value: 'Sol', serviceTiers: [{ id: 'priority', name: 'Fast' }] }], thoughtLevels: ['low', 'high', 'xhigh', 'ultra'].map(code => ({ code, value: code })) } }];
  const source = { ...session, metadata: { ...session.metadata, flavor: 'claude' } }; mount(source);
  expect(value.modeSelector.effort.key).toBe('high');
  act(() => value.modeSelector.onEffortChange('xhigh'));
  expect(value.modeSelector.effort.key).toBe('xhigh');
  expect(value.modeSelector.model.key).toBe('gpt-6.1-sol'); expect(value.modeSelector.fastMode).toBe(true);
  expect(value.permissionSelector.currentMode).toBe('read-only');
  expect(mocks.preferences).toHaveBeenLastCalledWith('s', { effortLevel: 'xhigh' });
  expect(mocks.append).not.toHaveBeenCalled(); expect(mocks.durable).not.toHaveBeenCalled();
  mocks.jobs[0].desiredPreferences.effortLevel = 'xhigh'; act(() => renderer.unmount()); mount(source);
  expect(value.modeSelector.effort.key).toBe('xhigh'); expect(mocks.jobs[0].args.effortLevel).toBe('ultra');
 });
 it('preserves a restored pending Magpie effort and permission when changing only its model', async () => {
  mocks.jobs = [{ id: 'pending', rootId: 's', sourceId: 's', status: 'accepted', followers: [],
   args: { agent: 'codex', magpieModel: 'gateway-a', modelMode: 'gateway-a', effortLevel: 'ultra', permissionMode: 'yolo' },
   desiredPreferences: { modelMode: 'gateway-a', effortLevel: 'high', permissionMode: 'read-only', fastMode: false } }];
  mocks.magpieCatalog = { modelsUpdatedAt: 1, models: ['gateway-a', 'gateway-b'].map(code => ({ code, value: code, supportedEffortLevels: ['low', 'high', 'ultra'] })) };
  mount({ ...session, metadata: { ...session.metadata, flavor: 'claude' } });
  act(() => value.modeSelector.onModelChange('magpie::gateway-b'));
  expect(value.modeSelector.model.key).toBe('magpie::gateway-b'); expect(value.modeSelector.effort.key).toBe('high');
  expect(value.permissionSelector.currentMode).toBe('read-only');
  await act(async () => { expect(await value.submitInChat()).toBe(true); });
  expect(mocks.append).toHaveBeenCalledWith('s', expect.anything(), expect.objectContaining({ model: 'gateway-b', effort: 'high', permissionMode: 'read-only' }));
  expect(mocks.preferences).toHaveBeenLastCalledWith('s', { modelMode: 'gateway-b', fastMode: false });
 });
 it('returns after durable local acceptance and keeps the manual backup until actual daemon delivery', async () => {
  (mocks.machine.metadata as any).conversationInputDispatch = 1;
  mocks.preserve.mockResolvedValue({ id: 'owned-backup', accepted: mocks.recoveryAccepted, failed: mocks.recoveryFailed });
  mount({ ...session, metadata: { ...session.metadata, flavor: 'claude' } });
  act(() => value.modeSelector.agentSwitcher.onSelect('codex'));
  await act(async () => { expect(await value.submitInChat()).toBe(true); });
  expect(mocks.durable).toHaveBeenCalledWith(expect.objectContaining({ agent: 'codex', continueInCurrentConversation: true }), 'owned-backup');
  expect(mocks.spawn).not.toHaveBeenCalled(); expect(mocks.recoveryAccepted).not.toHaveBeenCalled();
  expect(mocks.recoveryFailed).not.toHaveBeenCalled(); expect(mocks.queued).toHaveBeenCalledOnce(); expect(value.sending).toBe(false);
 });
 it('uses the following turn current target model and explicit permission while keeping its first startup intent immutable', async () => {
  mocks.jobs = [{ id: 'pending', rootId: 's', sourceId: 's', status: 'accepted', recoveryId: 'first', followers: [],
   args: { agent: 'codex', modelMode: 'gpt-6.1-sol', effortLevel: 'high', permissionMode: 'read-only' },
   remote: { status: 'preparing' } }];
  mocks.sessions = [{ id: 'catalog', activeAt: 1, metadata: { machineId: 'm', flavor: 'codex',
   currentModelCode: 'gpt-6.1-sol', models: [{ code: 'gpt-6.1-sol', value: 'Sol' }, { code: 'gpt-6-astra', value: 'Astra' }],
   thoughtLevels: ['medium', 'high', 'ultra'].map(code => ({ code, value: code })) } }];
  mount({ ...session, metadata: { ...session.metadata, flavor: 'claude' } });
  expect(value.sending).toBe(false); expect(value.submissionHint).toBe('messageQueue.switchAccepted');
  act(() => value.modeSelector.onModelChange('gpt-6-astra'));
  await act(async () => { expect(await value.permissionSelector.onLevelChange('full-access')).toBe(true); });
  await act(async () => { expect(await value.submitInChat()).toBe(true); });
  expect(mocks.append).toHaveBeenCalledWith('s', expect.objectContaining({ prompt: mocks.prompt }), expect.objectContaining({
   model: 'gpt-6-astra', permissionMode: 'yolo', permissionModeExplicit: true }));
  expect(mocks.jobs[0].args).toMatchObject({ modelMode: 'gpt-6.1-sol', permissionMode: 'read-only' });
  expect(mocks.durable).not.toHaveBeenCalled(); expect(mocks.spawn).not.toHaveBeenCalled();
  act(() => value.modeSelector.agentSwitcher.onSelect('opencode'));
  expect(value.pendingAgent).toBe('codex');
 });
 it.each([true, false])('shows only the active destination as busy (inChat=%s)', async inChat => {
  let release!: () => void;
  mocks.spawn.mockImplementationOnce(() => new Promise<boolean>(resolve => { release = () => resolve(true); }));
  mount(); act(() => value.modeSelector.agentSwitcher.onSelect('claude'));
  let operation!: Promise<boolean>;
  await act(async () => { operation = inChat ? value.submitInChat() : value.submitNewSession(); });
  expect(value.sending).toBe(true);
  expect(value.sendingAction).toBe(inChat ? 'in-chat' : 'new-session');
  await act(async () => { release(); await operation; });
  expect(value.sendingAction).toBeNull(); expect(value.sending).toBe(false);
 });
 it('persists the full manual recovery snapshot and never starts a switch after its source remounts while storage is pending', async () => {
  let release!: (receipt: any) => void;
  mocks.preserve.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  mocks.images = [{ id: 'original-file', uri: 'blob:original', kind: 'file', name: 'original.txt', size: 98 }];
  mocks.submissionContext = { draftText: 'Original input with @reference', displayText: 'Original visible input',
   annotations: [{ id: 'annotation-original' }], annotationReview: { text: 'Original annotation context' },
   fileReference: { path: '/tmp/project/original.txt', hash: 'original-sha' } };
  mount(); act(() => value.modeSelector.agentSwitcher.onSelect('claude'));
  let pending!: Promise<boolean>;
  act(() => { pending = value.submitInChat(); });
  expect(mocks.spawn).not.toHaveBeenCalled();
  expect(mocks.preserve).toHaveBeenCalledWith('s', expect.objectContaining({ prompt: 'keep this draft', images: mocks.images, ...mocks.submissionContext }));
  act(() => renderer.unmount());
  mount({ ...session, id: 'winner-target' });
  await act(async () => { release({ accepted: mocks.recoveryAccepted, failed: mocks.recoveryFailed }); expect(await pending).toBe(false); });
  expect(mocks.spawn).not.toHaveBeenCalled();
  expect(mocks.recoveryFailed).toHaveBeenCalledOnce();
  expect(mocks.recoveryAccepted).not.toHaveBeenCalled();
  expect(mocks.queued).not.toHaveBeenCalled();
 });
 it('fails closed before switch preparation if saving the original recovery copy fails', async () => {
  mocks.preserve.mockRejectedValueOnce(new Error('Recovery storage failed'));
  mount(); act(() => value.modeSelector.agentSwitcher.onSelect('claude'));
  await act(async () => { expect(await value.submitInChat()).toBe(false); });
  expect(mocks.spawn).not.toHaveBeenCalled();
  expect(mocks.queued).not.toHaveBeenCalled();
  expect(mocks.alert).toHaveBeenCalled();
 });
 it('removes only its own recovery after confirmed switch success and never converts cleanup failure into a new submission', async () => {
  mocks.recoveryAccepted.mockRejectedValueOnce(new Error('Cleanup unavailable'));
  mocks.spawn.mockImplementationOnce(async (_args, _approved, onQueued) => { await onQueued(); return true; });
  mount(); act(() => value.modeSelector.agentSwitcher.onSelect('claude'));
  await act(async () => { expect(await value.submitInChat()).toBe(true); });
  expect(mocks.spawn).toHaveBeenCalledOnce();
  expect(mocks.recoveryAccepted).toHaveBeenCalledOnce();
  expect(mocks.recoveryFailed).not.toHaveBeenCalled();
 });
 it('locks duplicate submissions and destination changes synchronously while its backup is being saved', async () => {
  let release!: (receipt: any) => void;
  mocks.preserve.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  mount(); act(() => value.modeSelector.agentSwitcher.onSelect('claude'));
  const submit = value.submitInChat;
  const select = value.modeSelector.agentSwitcher.onSelect;
  let pending!: Promise<boolean>;
  await act(async () => {
   pending = submit();
   select('opencode');
   expect(await submit()).toBe(false);
  });
  expect(value.sending).toBe(true);
  expect(value.pendingAgent).toBe('claude');
  expect(mocks.preserve).toHaveBeenCalledOnce();
  await act(async () => { release({ accepted: mocks.recoveryAccepted, failed: mocks.recoveryFailed }); await pending; });
  expect(mocks.spawn).toHaveBeenCalledOnce();
  expect(mocks.spawn.mock.calls[0][0].agent).toBe('claude');
 });
 it('keeps the independent backup when a real losing source unmounts while its reservation is unresolved', async () => {
  let release!: (accepted: boolean) => void;
  mocks.spawn.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  mount(); act(() => value.modeSelector.agentSwitcher.onSelect('claude'));
  let pending!: Promise<boolean>;
  await act(async () => { pending = value.submitInChat(); });
  expect(mocks.spawn).toHaveBeenCalledOnce();
  act(() => renderer.unmount());
  mount({ ...session, id: 'winner-target' });
  await act(async () => { release(false); expect(await pending).toBe(false); });
  expect(mocks.recoveryFailed).toHaveBeenCalledOnce();
  expect(mocks.recoveryAccepted).not.toHaveBeenCalled();
  expect(mocks.queued).not.toHaveBeenCalled();
 });
 it('settles the actual ACK even when remount makes the final spawn result false', async () => {
  let release!: () => void;
  mocks.spawn.mockImplementationOnce(async (_args, _approved, onQueued) => {
   await new Promise<void>(resolve => { release = resolve; });
   await onQueued();
   return false;
  });
  mount(); act(() => value.modeSelector.agentSwitcher.onSelect('claude'));
  let pending!: Promise<boolean>;
  await act(async () => { pending = value.submitInChat(); });
  act(() => renderer.unmount());
  mount({ ...session, id: 'winner-target' });
  await act(async () => { release(); expect(await pending).toBe(false); });
  expect(mocks.recoveryAccepted).toHaveBeenCalledOnce();
  expect(mocks.recoveryFailed).not.toHaveBeenCalled();
 });
 it('leaves a generic success without an ACK inert and never treats it as proof of delivery', async () => {
  mount(); act(() => value.modeSelector.agentSwitcher.onSelect('claude'));
  await act(async () => { expect(await value.submitInChat()).toBe(true); });
  expect(mocks.recoveryAccepted).not.toHaveBeenCalled();
  expect(mocks.recoveryFailed).toHaveBeenCalledOnce();
 });
 it('retains but refuses an unavailable target permission default without spawning or touching the source draft', async () => {
  mocks.bindings = [{ machineId: 'm', profileId: 'qa-profile' }];
  mocks.settings.agentDefaultOverrides = { codex: { permissionMode: 'safe-yolo' } };
  mount({ ...session, metadata: { ...session.metadata, flavor: 'claude' } });
  act(() => value.modeSelector.agentSwitcher.onSelect('codex'));
  expect(value.permissionSelector.currentMode).toBe('safe-yolo');
  await act(async () => { expect(await value.submitInChat()).toBe(false); });
  expect(mocks.spawn).not.toHaveBeenCalled(); expect(mocks.flush).not.toHaveBeenCalled(); expect(mocks.queued).not.toHaveBeenCalled();
  expect(mocks.settings.agentDefaultOverrides.codex.permissionMode).toBe('safe-yolo');
  expect(mocks.alert).toHaveBeenCalledWith('common.error', 'agentInput.taskPermission.chooseSupported');
 });
 it('does not offer or stage automatic on a pending Codex switch', async () => {
  mount({ ...session, metadata: { ...session.metadata, flavor: 'claude' } });
  act(() => value.modeSelector.agentSwitcher.onSelect('codex'));
  expect(value.permissionSelector.supportsAutomatic).toBe(false);
  await act(async () => { expect(await value.permissionSelector.onLevelChange('automatic')).toBe(false); });
  expect(value.permissionSelector.currentMode).not.toBe('safe-yolo');
  expect(mocks.spawn).not.toHaveBeenCalled();
 });
 it('stages Agent and model choices until ordinary send explicitly continues this conversation', async () => {
  mount();
  act(() => value.modeSelector.agentSwitcher.onSelect('claude'));
  act(() => value.modeSelector.onModelChange('sonnet-native'));
  expect(mocks.spawn).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
  await act(async () => value.submitInChat());
  expect(mocks.spawn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
   agent: 'claude', modelMode: 'sonnet-native', prompt: 'keep this draft',
   continuationSourceSessionId: 's', continueInCurrentConversation: true,
  }), false, expect.any(Function));
  expect(mocks.queued).not.toHaveBeenCalled();
 });
 it('keeps explicit new-session submission separate and preserves its source draft callback', async () => {
  mount();
  act(() => value.modeSelector.agentSwitcher.onSelect('claude'));
  await act(async () => value.submitNewSession());
  expect(mocks.spawn).toHaveBeenCalledExactlyOnceWith(expect.not.objectContaining({
   continueInCurrentConversation: true,
  }), false, mocks.flush);
  expect(mocks.queued).not.toHaveBeenCalled();
 });
 it('requires a payload for ordinary send while allowing an explicit empty new session', async () => {
  mount();
  act(() => value.modeSelector.agentSwitcher.onSelect('claude'));
  mocks.prompt = '   ';
  await expect(value.submitInChat()).resolves.toBe(false);
  expect(mocks.spawn).not.toHaveBeenCalled();
  await act(async () => value.submitNewSession());
  expect(mocks.spawn).toHaveBeenCalledOnce();
 });
 it('does not clear the in-chat draft after a failed spawn', async () => {
  mocks.spawn.mockResolvedValueOnce(false);
  mount();
  act(() => value.modeSelector.agentSwitcher.onSelect('claude'));
  await expect(value.submitInChat()).resolves.toBe(false);
  expect(mocks.queued).not.toHaveBeenCalled();
 });
 it('keeps gateway models scoped to Codex even when a previous catalog is cached', () => {
  mocks.magpieCatalog = { modelsUpdatedAt: 1, models: [{ code: 'gateway-gpt', value: 'Gateway GPT' }] };
  mount({ ...session, metadata: { ...session.metadata, flavor: 'antigravity' } });
  expect(value.modeSelector.modelOptions.map((model: any) => model.key)).toEqual(['gpt-live']);
  act(() => value.modeSelector.onModelChange('magpie::gateway-gpt'));
  expect(value.pendingAgent).toBeNull();
  expect(value.modeSelector.agentSwitcher.id).toBe('antigravity');
  expect(mocks.update).not.toHaveBeenCalled();
  act(() => value.modeSelector.agentSwitcher.onSelect('claude'));
  expect(value.modeSelector.modelOptions.map((model: any) => model.key)).toEqual(['sonnet-native']);
  act(() => value.modeSelector.onModelChange('magpie::gateway-gpt'));
  expect(value.pendingAgent).toBe('claude');
 });
 it('cannot apply a model outside the selected Agent catalog', () => {
  mount();
  act(() => value.modeSelector.onModelChange('foreign-model'));
  expect(mocks.update).not.toHaveBeenCalled();
  act(() => value.modeSelector.onModelChange('gpt-live'));
  expect(mocks.update).toHaveBeenCalledWith('gpt-live');
 });
 it('switches directly without spawning or changing source settings and restores current selection', () => {
  mount();
  expect(value.pendingAgent).toBeNull();
  act(() => value.modeSelector.agentSwitcher.onSelect('opencode'));
  expect(value.pendingAgent).toBe('opencode');
  act(() => value.modeSelector.agentSwitcher.onSelect('claude'));
  expect(value.modeSelector.modelOptions[0].key).toBe('sonnet-native');
  expect(mocks.spawn).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
  act(() => value.modeSelector.agentSwitcher.onSelect('codex'));
  expect(value.pendingAgent).toBeNull();
  expect(value.modeSelector.model).toEqual(base.model);
 });
 it('spawns the selected Agent with native model and preserves the source draft', async () => {
  mount();
  act(() => value.modeSelector.agentSwitcher.onSelect('claude'));
  await act(async () => { await value.submit(); });
  expect(mocks.spawn).toHaveBeenCalledWith(expect.objectContaining({ machineId:'m',path:'/tmp/project',agent:'claude',prompt:'keep this draft',modelMode:'sonnet-native',continuationSourceSessionId:'s' }),false,expect.any(Function));
  expect(mocks.flush).toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
 });
 it('stages Antigravity explicitly and hands off the source with its native model', async () => {
  const configured = mocks.settings.codingAgentMachines;
  mocks.settings.codingAgentMachines = { m: ['codex', 'antigravity'] };
  mocks.sessions = [{ id: 'agy-catalog', metadata: { machineId: 'm', flavor: 'antigravity',
   models: [{ code: 'gemini-4-neon', value: 'Gemini 4 Neon' }] } }];
  try {
   mount();
   act(() => value.modeSelector.agentSwitcher.onSelect('antigravity'));
   expect(value.pendingAgent).toBe('antigravity');
   expect(value.permissionSelector.currentMode).toBe('bypassPermissions');
   expect(value.modeSelector.modelOptions.map((model: any) => model.key)).toEqual(['gemini-4-neon']);
   await act(async () => value.submit());
   expect(mocks.spawn).toHaveBeenCalledWith(expect.objectContaining({ agent: 'antigravity',
    permissionMode: 'bypassPermissions', modelMode: 'default', continuationSourceSessionId: 's' }), false, expect.any(Function));
   expect(mocks.update).not.toHaveBeenCalled();
  } finally { mocks.settings.codingAgentMachines = configured; }
 });
 it('keeps a staged Codex selection when returning from its Magpie connection to the account catalog', () => {
  mocks.magpieCatalog = { modelsUpdatedAt: 1, models: [{ code: 'gateway-gpt', value: 'Gateway GPT' }] };
  mocks.sessions = [{ id: 'codex-catalog', metadata: { machineId: 'm', flavor: 'codex',
   models: [{ code: 'native-gpt', value: 'Native GPT' }] } }];
  mount({ ...session, metadata: { ...session.metadata, flavor: 'claude' } });
  act(() => value.modeSelector.agentSwitcher.onSelect('codex'));
  act(() => value.modeSelector.onModelChange('magpie::gateway-gpt'));
  expect(value.modeSelector.modelOptions.map((model: any) => model.key)).toEqual(['native-gpt', 'magpie::gateway-gpt']);
  act(() => value.modeSelector.onModelChange('native-gpt'));
  expect(value.pendingAgent).toBe('codex');
  expect(value.modeSelector.agentSwitcher.id).toBe('codex');
  expect(value.modeSelector.model.key).toBe('native-gpt');
  expect(mocks.update).not.toHaveBeenCalled();
 });
 it('shows gateway and account routes together and stages a new Magpie session from managed Codex', async () => {
  mocks.magpieCatalog = { modelsUpdatedAt: 1, models: [
   { code: 'openrouter/google/gemini-4-argon', value: 'Gemini 4 Argon', supportedEffortLevels: ['high'] },
   { code: 'gpt-live', value: 'GPT Live', supportedEffortLevels: ['medium'] },
  ] };
  const source = { ...session, metadata: { ...session.metadata, codexAccountProfileId: 'bound' } };
  mount(source);
  expect(value.modeSelector.modelOptions.map(({ key }: any) => key)).toEqual([
   'gpt-live', 'magpie::openrouter/google/gemini-4-argon', 'magpie::gpt-live',
  ]);
  act(() => value.modeSelector.onModelChange('magpie::openrouter/google/gemini-4-argon'));
  expect(value.pendingAgent).toBe('codex');
  expect(value.modeSelector.model.name).toBe('Gemini 4 Argon');
  expect(mocks.update).not.toHaveBeenCalled();
  await act(async () => value.submit());
  expect(mocks.spawn).toHaveBeenCalledWith(expect.objectContaining({ agent: 'codex',
   modelMode: 'openrouter/google/gemini-4-argon', magpieModel: 'openrouter/google/gemini-4-argon',
   expectedCodexAccountProfileId: null,
  }), false, expect.any(Function));
 });
 it('does not send the previous Codex session model when switching agents', async () => {
  const stale = 'deepseek/DeepSeek-V4.1-Flash';
  mocks.sessions = [{ id: 'legacy', activeAt: 1, metadata: { machineId: 'm', flavor: 'codex',
   currentModelCode: stale, models: [{ code: stale, value: 'DeepSeek' }] } }];
  mount({ ...session, metadata: { ...session.metadata, flavor: 'claude' } });
  act(() => value.modeSelector.agentSwitcher.onSelect('codex'));
  expect(value.modeSelector.model.key).toBe('default');
  await act(async () => value.submit());
  expect(mocks.spawn).toHaveBeenCalledWith(expect.objectContaining({ agent: 'codex', modelMode: 'default' }), false, expect.any(Function));
 });
 it('preserves explicit Codex model and Ultra picks when staging a new session from Claude', async () => {
  mocks.settings.codingAgentMachines = { m: ['codex', 'claude', 'opencode'] };
  mocks.sessions = [{ id: 'codex-catalog', activeAt: 1, metadata: { machineId: 'm', flavor: 'codex',
   currentModelCode: 'gpt-6.1-sol', models: [{ code: 'gpt-6.1-sol', value: 'Sol', isDefault: true }, { code: 'gpt-6-astra', value: 'Astra' }],
   thoughtLevels: ['medium', 'high', 'ultra'].map(code => ({ code, value: code })) } }];
  const source = { ...session, metadata: { ...session.metadata, flavor: 'claude' } };
  mount(source);
  act(() => value.modeSelector.agentSwitcher.onSelect('codex'));
  expect(value.pendingAgent).toBe('codex');
  expect(value.modeSelector.model.key).toBe('gpt-6.1-sol');
  act(() => value.modeSelector.onModelChange('gpt-6-astra'));
  act(() => value.modeSelector.onEffortChange('ultra'));
  expect(value.modeSelector.model.key).toBe('gpt-6-astra');
  expect(value.modeSelector.effort.key).toBe('ultra');
  await act(async () => value.submit());
  expect(mocks.spawn).toHaveBeenCalledWith(expect.objectContaining({ agent: 'codex', modelMode: 'gpt-6-astra', effortLevel: 'ultra' }), false, expect.any(Function));
 });
 it('keeps a staged Codex model selected and blocks submission until it is available again', async () => {
  const source = { ...session, metadata: { ...session.metadata, flavor: 'claude' } };
  const catalog = { id: 'codex-catalog', activeAt: 1, metadata: { machineId: 'm', flavor: 'codex',
   models: [{ code: 'gpt-6.1-sol', value: 'Sol' }, { code: 'gpt-6-astra', value: 'Astra' }] } };
  mocks.sessions = [catalog];
  mount(source);
  act(() => value.modeSelector.agentSwitcher.onSelect('codex'));
  act(() => value.modeSelector.onModelChange('gpt-6-astra'));
  mocks.sessions = [{ ...catalog, metadata: { ...catalog.metadata, models: [catalog.metadata.models[0]] } }];
  act(() => renderer.update(<Harness source={source} />));
  expect(value.modeSelector.model.key).toBe('gpt-6-astra');
  expect(value.disabled).toBe(true);
  await expect(value.submit()).resolves.toBe(false);
  expect(mocks.spawn).not.toHaveBeenCalled();
  mocks.sessions = [catalog];
  act(() => renderer.update(<Harness source={source} />));
  expect(value.disabled).toBe(false);
  await act(async () => value.submit());
  expect(mocks.spawn).toHaveBeenCalledWith(expect.objectContaining({ modelMode: 'gpt-6-astra' }), false, expect.any(Function));
 });
 it('keeps staged Codex CLI reset visible and explicit when its concrete catalog arrives', async () => {
  const source = { ...session, metadata: { ...session.metadata, flavor: 'claude' } };
  mount(source);
  act(() => value.modeSelector.agentSwitcher.onSelect('codex'));
  act(() => value.modeSelector.onModelChange('default'));
  act(() => value.modeSelector.onEffortChange('default'));
  mocks.sessions = [{ id: 'codex-catalog', activeAt: 1, metadata: { machineId: 'm', flavor: 'codex',
   currentModelCode: 'gpt-6.1-sol', models: [{ code: 'gpt-6.1-sol', value: 'Sol' }],
   thoughtLevels: ['medium', 'ultra'].map(code => ({ code, value: code })) } }];
  await act(async () => renderer.update(<Harness source={source} />));
  expect(value.modeSelector.model).toEqual({ key: 'default', name: 'agentInput.model.cliAutomatic' });
  expect(value.modeSelector.effort.key).toBe('default');
  await act(async () => value.submit());
  expect(mocks.spawn).toHaveBeenCalledWith(expect.objectContaining({ agent: 'codex', modelMode: 'default', effortLevel: 'default' }), false, expect.any(Function));
 });
 it('follows changed Codex defaults without resurrecting obsolete staged choices when defaults change back', async () => {
  mocks.sessions = [{ id: 'codex-catalog', activeAt: 1, metadata: { machineId: 'm', flavor: 'codex',
   currentModelCode: 'gpt-6.1-sol', models: [{ code: 'gpt-6.1-sol', value: 'Sol', isDefault: true }, { code: 'gpt-6-astra', value: 'Astra' }],
   thoughtLevels: ['low', 'medium', 'high', 'ultra'].map(code => ({ code, value: code })) } }];
  const source = { ...session, metadata: { ...session.metadata, flavor: 'claude' } };
  mount(source);
  act(() => value.modeSelector.agentSwitcher.onSelect('codex'));
  expect(value.modeSelector.model.key).toBe('gpt-6.1-sol');
  act(() => value.modeSelector.onModelChange('gpt-6-astra'));
  act(() => value.modeSelector.onEffortChange('low'));
  mocks.settings.agentDefaultOverrides = { codex: { modelMode: 'gpt-6-astra', effortLevel: 'ultra' } };
  await act(async () => renderer.update(<Harness source={source} />));
  expect(value.modeSelector.model.key).toBe('gpt-6-astra');
  expect(value.modeSelector.effort.key).toBe('ultra');
  mocks.settings.agentDefaultOverrides = {};
  await act(async () => renderer.update(<Harness source={source} />));
  expect(value.modeSelector.model.key).toBe('gpt-6.1-sol');
  expect(value.modeSelector.effort.key).toBe('medium');
  await act(async () => value.submit());
  expect(mocks.spawn).toHaveBeenCalledWith(expect.objectContaining({ agent: 'codex', modelMode: 'gpt-6.1-sol', effortLevel: 'medium' }), false, expect.any(Function));
 });
 it('freezes the target during an in-flight spawn and retries hydration instead of spawning twice', async () => { mount();act(() => value.modeSelector.agentSwitcher.onSelect('claude'));mocks.sending=true;act(() => renderer.update(<Harness source={session}/>));act(() => value.modeSelector.agentSwitcher.onSelect('opencode'));expect(value.pendingAgent).toBe('claude');mocks.sending=false;mocks.hydrationError={sessionId:'new'};act(() => renderer.update(<Harness source={session}/>));await act(async () => value.submit());expect(mocks.retry).toHaveBeenCalledOnce();expect(mocks.spawn).not.toHaveBeenCalled(); });
 it('does not leak a staged Agent into another source session', () => { mount();act(() => value.modeSelector.agentSwitcher.onSelect('claude'));act(() => renderer.update(<Harness source={{...session,id:'s2',metadata:{...session.metadata,flavor:'claude'}}}/>));expect(value.pendingAgent).toBeNull(); });
 it('stages target permissions instead of writing source settings', async () => { mount();act(() => value.modeSelector.agentSwitcher.onSelect('claude'));await act(async () => value.permissionSelector.onLevelChange('confirm'));expect(mocks.update).not.toHaveBeenCalled();await act(async () => value.submit());expect(mocks.spawn).toHaveBeenCalledWith(expect.objectContaining({permissionMode:'acceptEdits'}),false,expect.any(Function)); });
 it('rejects unsupported target attachments before creating a session and lets the user recover', async () => { mount();act(() => value.modeSelector.agentSwitcher.onSelect('opencode'));mocks.images=[{id:'pdf',kind:'file',uri:'file.pdf'}];await act(async () => value.submit());expect(mocks.spawn).not.toHaveBeenCalled();expect(mocks.alert).toHaveBeenCalledOnce();mocks.images=[];await act(async () => value.submit());expect(mocks.spawn).toHaveBeenCalledOnce(); });
 it('allows image attachments and rejects non-image attachments when switching to Antigravity', async () => {
  const previous = mocks.settings.codingAgentMachines;
  mocks.settings.codingAgentMachines = { m: ['codex', 'claude', 'opencode', 'antigravity'] };
  try {
   mount();
   act(() => value.modeSelector.agentSwitcher.onSelect('antigravity'));
   mocks.images = [{ id: 'pdf', kind: 'file', uri: 'file.pdf' }];
   await act(async () => value.submit());
   expect(mocks.spawn).not.toHaveBeenCalled();
   expect(mocks.alert).toHaveBeenCalledOnce();
   mocks.images = [{ id: 'img', kind: 'image', uri: 'photo.png' }];
   await act(async () => value.submit());
   expect(mocks.spawn).toHaveBeenCalledWith(expect.objectContaining({ agent: 'antigravity', images: mocks.images }), false, expect.any(Function));
  } finally {
   mocks.settings.codingAgentMachines = previous;
  }
 });

 it('keeps the current brand as the sole option when only one Agent is enabled', () => { const previous=mocks.settings.codingAgentMachines;mocks.settings.codingAgentMachines={m:['codex']};try {mount();expect(value.modeSelector.agentSwitcher.id).toBe('codex');expect(value.modeSelector.agentSwitcher.options.map((agent: any) => agent.key)).toEqual(['codex']);} finally {mocks.settings.codingAgentMachines=previous;} });

});


describe('reply relay without editing or submitting the composer draft', () => {
 const reply: any = { kind: 'agent-text', id: 'answer', localId: null, createdAt: 5, text: 'Existing answer' };
 it('targets the clicked agent immediately, separates the short display message, and never reads or clears the draft', async () => {
  mocks.reply = reply;
  mocks.spawn.mockImplementationOnce(async (_args, _approved, accepted) => { await accepted(); return true; });
  mount();
  expect(value.pendingAgent).toBeNull();
  expect(value.replyRelay.agents.map((agent: any) => agent.key)).toEqual(['claude', 'antigravity']);
  expect(value.replyRelay.agents.find((agent: any) => agent.key === 'antigravity').available).toBe(false);
  const relay = value.replyRelay.onRelay;
  await act(async () => { expect(await relay('claude')).toBe(true); });
  expect(mocks.spawn).toHaveBeenCalledOnce();
  expect(mocks.spawn.mock.calls[0][0]).toMatchObject({ agent: 'claude', continuationSourceSessionId: 's', continueInCurrentConversation: true, displayText: 'session.replyRelayPrompt' });
  expect(mocks.spawn.mock.calls[0][0].prompt).toContain(reply.text);
  expect(mocks.spawn.mock.calls[0][0].prompt).not.toContain(mocks.prompt);
  expect(mocks.preserve.mock.calls[0][1].images).toBeUndefined();
  expect(mocks.queued).not.toHaveBeenCalled(); expect(mocks.flush).not.toHaveBeenCalled();
  expect(value.pendingAgent).toBeNull();
  await act(async () => { expect(await relay('claude')).toBe(false); });
  expect(mocks.spawn).toHaveBeenCalledOnce();
 });
 it('rejects unavailable agents and a retained handler after a newer turn replaces its answer', async () => {
  mocks.reply = reply; mount();
  const stale = value.replyRelay.onRelay;
  await act(async () => { expect(await stale('antigravity')).toBe(false); });
  mocks.reply = undefined;
  act(() => renderer.update(<Harness source={session} />));
  await act(async () => { expect(await stale('claude')).toBe(false); });
  expect(mocks.preserve).not.toHaveBeenCalled(); expect(mocks.spawn).not.toHaveBeenCalled();
 });
 it('locks a double tap during persistence, releases a failed attempt, and retries the explicit relay only', async () => {
  mocks.reply = reply;
  let reject!: (reason: Error) => void;
  mocks.preserve.mockImplementationOnce(() => new Promise((_resolve, r) => { reject = r; }));
  mount(); const relay = value.replyRelay.onRelay;
  let pending!: Promise<boolean>;
  await act(async () => { pending = relay('claude'); expect(await relay('claude')).toBe(false); });
  expect(value.replyRelay.busyAgent).toBe('claude');
  await act(async () => { reject(new Error('disk')); expect(await pending).toBe(false); });
  expect(mocks.spawn).not.toHaveBeenCalled(); expect(value.replyRelay.busyAgent).toBeNull();
  await act(async () => { expect(await value.replyRelay.onRelay('claude')).toBe(true); });
  expect(mocks.spawn).toHaveBeenCalledOnce(); expect(mocks.queued).not.toHaveBeenCalled();
 });
 it('uses the durable pipeline for a clicked Codex with its own defaults and short metadata', async () => {
  mocks.reply = reply; (mocks.machine.metadata as any).conversationInputDispatch = 1;
  mocks.preserve.mockResolvedValue({ id: 'relay-backup', accepted: mocks.recoveryAccepted, failed: mocks.recoveryFailed });
  mount({ ...session, metadata: { ...session.metadata, flavor: 'claude' } });
  await act(async () => { expect(await value.replyRelay.onRelay('codex')).toBe(true); });
  expect(mocks.durable).toHaveBeenCalledWith(expect.objectContaining({ agent: 'codex', displayText: 'session.replyRelayPrompt' }), 'relay-backup');
  expect(mocks.spawn).not.toHaveBeenCalled(); expect(mocks.queued).not.toHaveBeenCalled();
 });
 it('rejects a relay if the source becomes busy while its recovery is being saved', async () => {
  mocks.reply = reply;
  let release!: (receipt: any) => void;
  mocks.preserve.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  mount(); let pending!: Promise<boolean>;
  act(() => { pending = value.replyRelay.onRelay('claude'); });
  mocks.reply = undefined; act(() => renderer.update(<Harness source={session} />));
  await act(async () => { release({ accepted: mocks.recoveryAccepted, failed: mocks.recoveryFailed }); expect(await pending).toBe(false); });
  expect(mocks.spawn).not.toHaveBeenCalled(); expect(mocks.recoveryFailed).toHaveBeenCalledOnce();
 });
 it('does not expose a relay while the bottom selector has staged another destination', () => {
  mocks.reply = reply; mount(); act(() => value.modeSelector.agentSwitcher.onSelect('claude'));
  expect(value.replyRelay).toBeUndefined();
 });
 it('only selects the newest substantive answer, never old answers behind a user prompt or async question', () => {
  const user: any = { kind: 'user-text', id: 'next', text: 'Next question', createdAt: 6 };
  expect(latestRelayReply([user, reply])).toBeUndefined();
  expect(latestRelayReply([{ ...reply, id: 'question', asyncQuestion: { id: 'q', questions: [] } }, reply])).toBeUndefined();
  expect(latestRelayReply([{ kind: 'agent-event', id: 'done', createdAt: 6 } as any, reply])).toBe(reply);
  expect(latestRelayReply([{ ...reply, id: 'thinking', isThinking: true }, reply])).toBe(reply);
 });
});

it('rechecks target enablement after the recovery write before launching a relay', async () => {
 mocks.reply = { kind: 'agent-text', id: 'answer-live', localId: null, text: 'Answer', createdAt: 1 };
 let release!: (receipt: any) => void;
 mocks.preserve.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
 mount(); let pending!: Promise<boolean>;
 act(() => { pending = value.replyRelay.onRelay('claude'); });
 const configured = mocks.settings.codingAgentMachines;
 try {
  mocks.settings.codingAgentMachines = { m: ['codex'] };
  act(() => renderer.update(<Harness source={session} />));
  await act(async () => { release({ accepted: mocks.recoveryAccepted, failed: mocks.recoveryFailed }); expect(await pending).toBe(false); });
  expect(mocks.spawn).not.toHaveBeenCalled(); expect(mocks.recoveryFailed).toHaveBeenCalledOnce();
 } finally { mocks.settings.codingAgentMachines = configured; }
});

it('discovers Antigravity models and its native effort when staging without historical sessions', () => {
 mocks.settings.codingAgentMachines.m = ['codex', 'claude', 'opencode', 'antigravity'];
 mocks.agyCatalog = { source: 'antigravity-native', observedAt: Date.now(), currentModelCode: 'neon',
   currentThoughtLevelCode: 'high', models: [{ code: 'neon', value: 'Neon', supportedEffortLevels: ['low', 'high'] }],
   thoughtLevels: [{ code: 'low', value: 'Low' }, { code: 'high', value: 'High' }] };
 mount();
 act(() => value.modeSelector.agentSwitcher.onSelect('antigravity'));
 expect(mocks.agyRead).toHaveBeenLastCalledWith({ machineId: 'm', directory: '/tmp/project', enabled: true });
 expect(value.modeSelector.modelOptions.some((model: any) => model.key === 'neon')).toBe(true);
 expect(value.modeSelector.effort?.key).toBe('high');
});

it('uses native automatic launch while the staged Antigravity snapshot belongs to another directory', async () => {
 mocks.settings.codingAgentMachines.m = ['codex', 'antigravity'];
 mocks.agyCatalog = { source: 'antigravity-native', directory: '/other', observedAt: Date.now(),
   currentModelCode: 'old-default', currentThoughtLevelCode: 'high',
   models: [{ code: 'old-default', value: 'Old default', supportedEffortLevels: ['high'] }] };
 mount(); act(() => value.modeSelector.agentSwitcher.onSelect('antigravity'));
 await act(async () => { await value.submitInChat(); });
 expect(mocks.spawn).toHaveBeenCalledWith(expect.objectContaining({ agent: 'antigravity', modelMode: 'default', effortLevel: null }), false, expect.any(Function));
});

it('keeps reply relay native automatic when only another-directory Antigravity history exists', async () => {
 mocks.settings.codingAgentMachines.m = ['codex', 'antigravity'];
 mocks.reply = { id: 'answer', text: 'Completed answer', createdAt: 1 };
 mocks.sessions = [{ id: 'old-agy', activeAt: 1, metadata: { path: '/other', machineId: 'm', flavor: 'antigravity',
   currentModelCode: 'old-default', currentThoughtLevelCode: 'high',
   models: [{ code: 'old-default', value: 'Old default', supportedEffortLevels: ['high'] }] } }];
 mount();
 await act(async () => { await value.replyRelay.onRelay('antigravity'); });
 expect(mocks.spawn).toHaveBeenCalledWith(expect.objectContaining({ agent: 'antigravity', modelMode: 'default', effortLevel: null }), false, expect.any(Function));
});

it('discovers live Codex models, per-model efforts, Fast mode, and refresh when staging from another agent without historical sessions', async () => {
 (mocks.machine.metadata as any).codexModelCatalog = 1;
 mocks.bindings = [{ machineId: 'm', profileId: 'prof-1' }];
 mocks.codexCatalog = {
  source: 'codex-native',
  observedAt: Date.now(),
  profileId: 'prof-1',
  models: [{
   code: 'gpt-6.3-astra',
   value: 'GPT-6.3 Astra',
   isDefault: true,
   supportedEffortLevels: ['low', 'high', 'ultra'],
   serviceTiers: [{ id: 'priority', name: 'Fast' }],
  }],
 };
 mount({ ...session, metadata: { ...session.metadata, flavor: 'claude' } });
 expect(mocks.codexRead).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: false }));
 act(() => value.modeSelector.agentSwitcher.onSelect('codex'));
 expect(mocks.codexRead).toHaveBeenLastCalledWith(expect.objectContaining({
  machineId: 'm',
  directory: '/tmp/project',
  accountScopeKey: 'prof-1',
  expectedCodexAccountProfileId: 'prof-1',
  enabled: true,
 }));
 expect(value.modeSelector.modelOptions.map((m: any) => m.key)).toEqual(['gpt-6.3-astra']);
 expect(value.modeSelector.effortOptions.map((e: any) => e.key)).toContain('ultra');
 expect(value.modeSelector.supportsFast).toBe(true);
 await act(async () => { await value.modeSelector.onRefreshModels(); });
 expect(mocks.codexRefresh).toHaveBeenCalledOnce();
});
