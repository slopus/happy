import { describe, expect, it, vi } from 'vitest';
import { AcpBackend } from './AcpBackend';
import type { AgentMessage } from '@/agent/core';

const nativeId = '153e54cb-2218-472d-bc49-c8ac0a1bfc45';

// Exercise the SDK and transport. The mock agent will happily create a session
// on session/new, so a silent fallback to an empty thread fails these tests.
function fixture(scenario: 'new' | 'load' | 'missing' | 'unsupported' | 'different' | 'no-echo') {
  const script = `
    const scenario = ${JSON.stringify(scenario)}, sessionId = ${JSON.stringify(nativeId)};
    let requestId;
    const send = value => process.stdout.write(JSON.stringify({jsonrpc:'2.0', ...value})+'\\n');
    const update = (text) => send({ method:'session/update', params: {sessionId, update:{
      sessionUpdate:'agent_message_chunk', content:{type:'text',text}
    }}});
    require('node:readline').createInterface({input:process.stdin}).on('line', line => {
      const {id,method,params,result} = JSON.parse(line);
      if (id === 'permission') {
        if (result?.outcome?.outcome !== 'cancelled') return send({id:requestId,error:{code:-32000,message:'replayed permission'}});
        return send({id:requestId,result:scenario === 'no-echo' ? {} : {sessionId: scenario === 'different' ? 'different' : sessionId}});
      }
      if (method==='initialize') send({id,result:{protocolVersion:1,agentCapabilities:{loadSession:scenario!=='unsupported'}}});
      else if (method==='session/new') send({id,result:{sessionId}});
      else if (method==='session/load') {
        if (params.sessionId !== sessionId || params.cwd !== process.cwd() || params.mcpServers[0]?.name !== 'happy') {
          return send({id,error:{code:-32000,message:'wrong session or MCP bridge'}});
        }
        if (scenario==='missing') return send({id,error:{code:-32002,message:'Session not found'}});
        requestId=id;
        update('historic answer');
        send({id:'permission',method:'session/request_permission',params:{sessionId,
          toolCall:{toolCallId:'old',kind:'execute',title:'historical'},options:[{optionId:'once',kind:'allow_once',name:'once'}]}});
      } else if (method==='session/prompt') {
        update(params.sessionId === sessionId ? 'new answer' : 'wrong session');
        send({id,result:{stopReason:'end_turn'}});
      } else if (id !== undefined) send({id,result:{}});
    });`;
  const handleToolCall = vi.fn(async () => ({ decision: 'denied' as const }));
  const backend = new AcpBackend({ agentName: 'antigravity', command: process.execPath, args: ['-e', script],
    cwd: process.cwd(), mcpServers: { happy: { command: 'happy-mcp', args: ['--url', 'test'] } },
    resumeSessionId: scenario === 'new' ? undefined : nativeId, permissionHandler: { handleToolCall } });
  const messages: AgentMessage[] = [];
  backend.onMessage(message => messages.push(message));
  return { backend, messages, handleToolCall };
}

describe('Antigravity native session/load', () => {
  it.each(['new', 'load', 'no-echo'] as const)('keeps the native ID and only forwards new output (%s)', async scenario => {
    const { backend, messages, handleToolCall } = fixture(scenario);
    try {
      const started = await backend.startSession();
      expect(started.resumableSessionId).toBe(nativeId);
      expect(messages.some(m => m.type === 'model-output' || m.type === 'permission-request')).toBe(false);
      expect(handleToolCall).not.toHaveBeenCalled();
      await backend.sendPrompt(started.sessionId, 'follow up');
      expect(messages.filter(m => m.type === 'model-output').map(m => m.textDelta)).toEqual(['new answer']);
    } finally { await backend.dispose(); }
  });
  it.each([['missing', /not found/i], ['unsupported', /unavailable/], ['different', /different session/]] as const)(
    'fails closed on %s without session/new', async (scenario, error) => {
      const { backend } = fixture(scenario);
      try { await expect(backend.startSession()).rejects.toThrow(error); }
      finally { await backend.dispose(); }
    });
});
