vi.mock('./useAntigravityModelCatalog', () => ({ useAntigravityModelCatalog: (args: any) => { mocks.agyRead(args); return { catalog: args.enabled ? mocks.agyCatalog : null, verified: !!mocks.agyCatalog, loading: false, error: false, refresh: async () => {}, ensureFresh: async () => {} }; } }));
vi.mock('./useCodexModelCatalog', () => ({ useCodexModelCatalog: (args: any) => { mocks.codexRead(args); return { catalog: args.enabled ? mocks.codexCatalog : null, fresh: !!mocks.codexCatalog, loading: false, error: false, refresh: mocks.codexRefresh }; } }));
import React from 'react';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error renderer declarations are not installed
import TestRenderer from 'react-test-renderer';
import { useSessionAgentComposer } from './useSessionAgentComposer';
import { useSessionAgentComposer as useWebSessionAgentComposer } from './useSessionAgentComposer.web';
vi.mock('./useMagpieModelCatalog', () => ({ useMagpieModelCatalog: () => ({ catalog: mocks.magpieCatalog, refresh: vi.fn() }) }));
const mocks = vi.hoisted(() => ({ spawn: vi.fn(), retry: vi.fn(), sending: false, hydrationError: null as any, flush: vi.fn(), update: vi.fn(),
    preserve: vi.fn(), jobs: [] as any[], durable: vi.fn(), append: vi.fn(), recoveryAccepted: vi.fn(), recoveryFailed: vi.fn(), submissionContext: {} as any,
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
}));
vi.mock('@/sync/messageStagingQueueRuntime', () => ({ preserveConversationSwitchDraft: (...args: any[]) => mocks.preserve(...args) }));
vi.mock('@/modal', () => ({ Modal: { alert: mocks.alert, confirm: vi.fn().mockResolvedValue(true) } }));
vi.mock('@/text', () => ({ t: (key: string) => key }));
const session: any = { id: 's', metadata: { machineId: 'm', path: '/tmp/project', flavor: 'codex' } };
const base: any = { online: true, model: { key: 'gpt-live', name: 'GPT Live' }, modelOptions: [{ key: 'gpt-live', name: 'GPT Live' }], effort: { key: 'high', name: 'High' }, effortOptions: [], onModelChange: mocks.update, onEffortChange: vi.fn() };
let value: any;let renderer: any;
function mount(source = session) { act(() => { renderer = TestRenderer.create(<Harness source={source} />); }); expect(value, 'Native must expose the existing Agent selector controller').toBeDefined(); }
function Harness({ source }: any) { value = useSessionAgentComposer({ session: source, base, readSubmission: () => ({ ...mocks.submissionContext, prompt: mocks.prompt, images: mocks.images, onQueued: mocks.queued }), flushDraft: mocks.flush });return null; }
beforeEach(() => { renderer?.unmount(); vi.clearAllMocks(); mocks.jobs=[]; mocks.durable.mockReset().mockResolvedValue(undefined); mocks.append.mockReset().mockResolvedValue(true); delete (mocks.machine.metadata as any).conversationInputDispatch; delete (mocks.machine.metadata as any).codexModelCatalog; mocks.spawn.mockReset(); mocks.preserve.mockReset(); mocks.recoveryAccepted.mockReset(); mocks.recoveryFailed.mockReset(); mocks.sending=false;mocks.hydrationError=null;mocks.images=[];mocks.sessions=[];mocks.bindings=[];mocks.magpieCatalog=null;mocks.agyCatalog=null;mocks.codexCatalog=null;mocks.codexRefresh.mockReset().mockResolvedValue(undefined);mocks.prompt='keep this draft';mocks.submissionContext={};mocks.settings.agentDefaultOverrides={};mocks.spawn.mockResolvedValue(true); mocks.recoveryAccepted.mockResolvedValue(true); mocks.preserve.mockResolvedValue({ accepted: mocks.recoveryAccepted, failed: mocks.recoveryFailed }); });
describe('Native composer Agent switch entry', () => {
 it('uses the same hook implementation as Web so preparation, ACK and recovery gates cannot drift', () => {
  expect(useSessionAgentComposer).toBe(useWebSessionAgentComposer);
 });
 it('stages an Agent in the existing selector without mutating the source and keeps target permission defaults', async () => {
  mocks.settings.agentDefaultOverrides = { claude: { permissionMode: 'default' } };
  mount({ ...session, permissionMode: 'yolo', modelMode: 'source-only-model', effortLevel: 'ultra' });
  expect(value.pendingAgent).toBeNull();
  expect(value.modeSelector.agentSwitcher.id).toBe('codex');
  act(() => value.modeSelector.agentSwitcher.onSelect('claude'));
  expect(value.pendingAgent).toBe('claude');
  expect(value.permissionSelector.currentMode).toBe('bypassPermissions');
  expect(value.modeSelector.modelOptions.map((model: any) => model.key)).toEqual(['sonnet-native']);
  expect(mocks.update).not.toHaveBeenCalled();
  expect(mocks.spawn).not.toHaveBeenCalled();
  await act(async () => { await value.submitInChat(); });
  expect(mocks.preserve).toHaveBeenCalledExactlyOnceWith('s', expect.objectContaining({ prompt: 'keep this draft' }));
  expect(mocks.spawn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ agent: 'claude', permissionMode: 'bypassPermissions',
   modelMode: 'sonnet-native', continuationSourceSessionId: 's', continueInCurrentConversation: true }), false, expect.any(Function));
  expect(mocks.flush).not.toHaveBeenCalled();
 });
 it('cannot prepare a native switch until its independent original draft is durable and locks a second tap', async () => {
  let release!: (receipt: any) => void;
  mocks.preserve.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  mount(); act(() => value.modeSelector.agentSwitcher.onSelect('claude'));
  const submit = value.submitInChat;
  let pending!: Promise<boolean>;
  await act(async () => { pending = submit(); expect(await submit()).toBe(false); });
  expect(value.sending).toBe(true);
  expect(mocks.preserve).toHaveBeenCalledOnce();
  expect(mocks.spawn).not.toHaveBeenCalled();
  await act(async () => { release({ accepted: mocks.recoveryAccepted, failed: mocks.recoveryFailed }); await pending; });
  expect(mocks.spawn).toHaveBeenCalledOnce();
 });
 it('fails closed and keeps the native composer if preserving original input fails', async () => {
  mocks.preserve.mockRejectedValueOnce(new Error('Synthetic native disk full'));
  mount(); act(() => value.modeSelector.agentSwitcher.onSelect('claude'));
  await act(async () => { expect(await value.submitInChat()).toBe(false); });
  expect(mocks.spawn).not.toHaveBeenCalled(); expect(mocks.queued).not.toHaveBeenCalled();
  expect(mocks.flush).not.toHaveBeenCalled(); expect(mocks.alert).toHaveBeenCalled();
 });
 it('does not spawn after a native effective-session remount while recovery persistence is pending', async () => {
  let release!: (receipt: any) => void;
  mocks.preserve.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  mount(); act(() => value.modeSelector.agentSwitcher.onSelect('claude'));
  let pending!: Promise<boolean>;
  await act(async () => { pending = value.submitInChat(); });
  act(() => renderer.unmount());
  mount({ ...session, id: 'synthetic-new-active-member' });
  await act(async () => { release({ accepted: mocks.recoveryAccepted, failed: mocks.recoveryFailed }); expect(await pending).toBe(false); });
  expect(mocks.spawn).not.toHaveBeenCalled(); expect(mocks.recoveryFailed).toHaveBeenCalledOnce();
 });
 it('settles the actual native first-prompt ACK once even if the later result is false', async () => {
  mocks.spawn.mockImplementationOnce(async (_args, _approval, onQueued) => { await onQueued(); return false; });
  mount(); act(() => value.modeSelector.agentSwitcher.onSelect('claude'));
  await act(async () => { expect(await value.submitInChat()).toBe(false); });
  expect(mocks.recoveryAccepted).toHaveBeenCalledOnce(); expect(mocks.recoveryFailed).not.toHaveBeenCalled();
  expect(mocks.queued).toHaveBeenCalledOnce(); expect(mocks.spawn).toHaveBeenCalledOnce();
 });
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

it('discovers live Codex models on native when staging from Claude without historical sessions', () => {
 (mocks.machine.metadata as any).codexModelCatalog = 1;
 mocks.codexCatalog = { source: 'codex-native', observedAt: Date.now(),
   models: [{ code: 'gpt-6.3-astra', value: 'GPT-6.3 Astra', isDefault: true, supportedEffortLevels: ['low', 'ultra'] }] };
 mount({ ...session, metadata: { ...session.metadata, flavor: 'claude' } });
 act(() => value.modeSelector.agentSwitcher.onSelect('codex'));
 expect(mocks.codexRead).toHaveBeenLastCalledWith(expect.objectContaining({ machineId: 'm', directory: '/tmp/project', enabled: true }));
 expect(value.modeSelector.modelOptions.map((model: any) => model.key)).toEqual(['gpt-6.3-astra']);
 expect(value.modeSelector.effortOptions.map((level: any) => level.key)).toContain('ultra');
});
