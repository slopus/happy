import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage, RequestId } from '@modelcontextprotocol/sdk/types.js';

export type HappyMcpSchemaProfile = 'antigravity';

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

/** AGY enforces an eager per-server MCP tool-definition budget and silently
 * drops the largest tools once the catalog overflows. Under the antigravity
 * STDIO profile we:
 *  1) compact the three heaviest complex-schema tools into bounded JSON payload
 *     wrappers (unwrapped before the unchanged canonical MCP SDK/Zod validators),
 *  2) strip JSON Schema validation keywords that AGY counts toward its raw JSON
 *     budget even though Gemini tool declarations ignore them, and
 *  3) cap verbose top-level tool descriptions so all Happy tools (including
 *     delegation and session mail) fit comfortably inside AGY's eager budget. */
/** Hard CI ceiling to keep the entire AGY STDIO catalog comfortably inside Antigravity's ~15-16 KB eager budget. */
export const AGY_EAGER_CATALOG_BUDGET_BYTES = 14_800;

const COMPACT_PAYLOAD_TOOLS: Record<string, { description: string; payloadDescription: string }> = {
  delegate_task: {
    description:
      'Delegate work to a saved roleId, temporary route {agent,model?,effort?}, or taskId revision. Returns immediately; child wakes parent on completion.',
    payloadDescription:
      'JSON delegate_task args (requestId, intent, prompt, roleId|taskId|route; optional title, context, attachParentHistory, pinnedItemIds, workspaceIsolation, maxRevisions, severityGate).',
  },
  delegation_batch: {
    description:
      'Run/manage 2-5 read-only blind reviewers on a frozen artifact with atomic seal and optional anonymous judge.',
    payloadDescription:
      'JSON: {action:"start",requestId,intent:"explicit",title,artifact,reviewers[2..5],mode?,judge?,deadlineMs?,minCompleted?} | {action:"read"|"seal"|"cancel",batchId,slotId?}.',
  },
  agent_roles: {
    description:
      'List, create, update, or delete saved Paws agent roles (never runs tasks). Null clears defaults.',
    payloadDescription:
      'JSON: {action:"list"|"create"|"update"|"save"|"delete", role?, roleId?, patch?}.',
  },
  project_canvas_change: {
    description:
      'Apply one atomic batch of category or asset edits using the revision from project_canvas_list.',
    payloadDescription:
      'JSON: {revision, changes}.',
  },
  schedule_task: {
    description:
      'Create, update, or pause a Paws scheduled or webhook task.',
    payloadDescription:
      'JSON: {taskId?,title?,prompt?,scheduleType?,intervalMinutes?,time?,weekdays?,runAt?,timezone?,enabled?,bindToCurrentSession?,newChatEachRun?,silentWhenNoop?,directory?,agent?,permissionMode?,webhookFilters?}.',
  },
  report_bot_milestone: {
    description:
      'Push a non-blocking progress milestone card into the linked parent Bot chat.',
    payloadDescription:
      'JSON: {requestId,stage,summary,status?:"running"|"done"|"blocked",details?,notify?,toSessionId?}.',
  },
  html_preview: {
    description:
      'Preview self-contained HTML before html_render; returns PNG, heights, console.',
    payloadDescription:
      'JSON: {html?|path?, width?, appearance?:"light"|"dark"}.',
  },
  html_render: {
    description:
      'Render self-contained HTML inline above reply (transparent body, CSS vars, no vh).',
    payloadDescription:
      'JSON: {title, height, html?|path?, heights?}.',
  },
  report_browser_step: {
    description:
      'Report one browser step frame to Skills progress timeline.',
    payloadDescription:
      'JSON: {path, label, runId, skillName:"ego-browser"|"ego-ops"}.',
  },
  project_canvas_save_scene: {
    description:
      'Save edited tldraw project scene with scene revision.',
    payloadDescription:
      'JSON: {revision, document, placements?:[{id,x,y}]}.',
  },
  send_image: {
    description:
      'Send a local PNG/JPEG image inline into the current chat.',
    payloadDescription:
      'JSON: {path, prompt?, batchId?}.',
  },
  send_file: {
    description:
      'Send a local audio/video file into the current chat.',
    payloadDescription:
      'JSON: {path, mimeType?}.',
  },
  motion_project_context: {
    description:
      'Read the selected MotionHarness film document, build, and annotations.',
    payloadDescription:
      'JSON: {projectPath, bindingId?}.',
  },
  watch_pr: {
    description:
      'Bind, unbind, or check GitHub PR CI watch for this session.',
    payloadDescription:
      'JSON: {action:"bind"|"unbind"|"status", prUrl?, autoFixCi?, maxFixRounds?}.',
  },
  workflow_run: {
    description:
      'Drive handoff/council/goal flowchart, insert extra reviews, human gates & GFT rollover.',
    payloadDescription:
      'JSON: {action,mode?,title?,featurePath?,resumeTaskId?,nodeId?,afterNodeId?,engine?,contextMode?,goalTaskId?,status?,summary?,output?,delegatedTaskId?,batchId?,delegationBatchId?,checkpoint?,kind?,prompt?}.',
  },
};

const MAX_AGY_DESCRIPTION_CHARS = 104;
const STRIPPED_SCHEMA_KEYS = new Set([
  '$schema',
  'format',
  'minLength',
  'maxLength',
  'pattern',
  'minimum',
  'maximum',
  'minItems',
  'maxItems',
  'default',
]);

function compactDescription(description: unknown): unknown {
  if (typeof description !== 'string' || description.length <= MAX_AGY_DESCRIPTION_CHARS) return description;
  const slice = description.slice(0, MAX_AGY_DESCRIPTION_CHARS);
  const lastPeriod = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('。'));
  if (lastPeriod >= 80) return slice.slice(0, lastPeriod + 1).trimEnd();
  return `${slice.slice(0, MAX_AGY_DESCRIPTION_CHARS - 1).trimEnd()}…`;
}

function compactSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(compactSchema);
  const obj = record(node);
  if (!obj) return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (STRIPPED_SCHEMA_KEYS.has(key)) continue;
    out[key] = compactSchema(value);
  }
  return out;
}

function normalizeProfileTool(tool: unknown): unknown {
  const entry = record(tool);
  if (!entry) return tool;
  const name = typeof entry.name === 'string' ? entry.name : undefined;
  if (name && Object.hasOwn(COMPACT_PAYLOAD_TOOLS, name)) {
    const spec = COMPACT_PAYLOAD_TOOLS[name];
    return {
      ...entry,
      description: spec.description,
      inputSchema: {
        type: 'object',
        properties: {
          payload: {
            type: 'string',
            description: spec.payloadDescription,
          },
        },
        required: ['payload'],
        additionalProperties: false,
      },
    };
  }
  return {
    ...entry,
    ...(typeof entry.description === 'string' ? { description: compactDescription(entry.description) } : {}),
    ...(entry.inputSchema !== undefined ? { inputSchema: compactSchema(entry.inputSchema) } : {}),
  };
}

function normalizeToolList(message: JSONRPCMessage): JSONRPCMessage {
  if (!('result' in message)) return message;
  const result = record(message.result);
  if (!result || !Array.isArray(result.tools)) return message;
  return { ...message, result: { ...result, tools: result.tools.map(normalizeProfileTool) } };
}

function unwrapProfilePayload(message: JSONRPCMessage): JSONRPCMessage {
  if (!('method' in message) || message.method !== 'tools/call' || !('id' in message)
    || (typeof message.id !== 'string' && typeof message.id !== 'number')) return message;
  const params = record(message.params);
  const name = typeof params?.name === 'string' ? params.name : undefined;
  const args = record(params?.arguments);
  if (!name || !Object.hasOwn(COMPACT_PAYLOAD_TOOLS, name) || !args || Reflect.ownKeys(args).length !== 1
    || !Object.hasOwn(args, 'payload') || typeof args.payload !== 'string'
    || Buffer.byteLength(args.payload, 'utf8') > 2 * 1024 * 1024) return message;
  try {
    const canonical = record(JSON.parse(args.payload));
    return canonical ? { ...message, params: { ...params, arguments: canonical } } : message;
  } catch {
    // Malformed wrappers reach the original strict validator unchanged. Its
    // normal error response keeps the connection alive; no defaults or merging.
    return message;
  }
}

/** Decorates only AGY STDIO. The payload adapter precedes the unchanged SDK/Zod
 * validators; registration, HTTP and default bridges use the canonical contract. */
export function withHappyMcpSchemaProfile(inner: Transport, profile?: HappyMcpSchemaProfile): Transport {
  if (profile === undefined) return inner;
  if (profile !== 'antigravity') throw new Error('Unknown MCP schema profile');
  const pending = new Set<RequestId>();
  const wrapper: Transport = {
    get sessionId() { return inner.sessionId; },
    setProtocolVersion(version) { inner.setProtocolVersion?.(version); },
    async start() {
      inner.onmessage = (message, extra) => {
        if ('method' in message) {
          if ('id' in message) {
            pending.delete(message.id);
            if (message.method === 'tools/list') {
              // Bound memory even if a peer sends requests faster than replies.
              if (pending.size >= 64) {
                void inner.send({ jsonrpc: '2.0', id: message.id, error: {
                  code: -32603, message: 'Too many outstanding tools/list requests',
                } }).catch(error => wrapper.onerror?.(error));
                return;
              }
              pending.add(message.id);
            }
          }
          if (message.method === 'notifications/cancelled') {
            const id = record(message.params)?.requestId;
            if (typeof id === 'string' || typeof id === 'number') pending.delete(id);
          }
        }
        wrapper.onmessage?.(unwrapProfilePayload(message), extra);
      };
      inner.onerror = error => wrapper.onerror?.(error);
      inner.onclose = () => { pending.clear(); wrapper.onclose?.(); };
      try { await inner.start(); } catch (error) { pending.clear(); throw error; }
    },
    async send(message, options) {
      // Consume both success and error responses before I/O, including failures.
      const id = 'id' in message ? message.id : undefined;
      const listed = !('method' in message) && (typeof id === 'string' || typeof id === 'number') && pending.delete(id);
      await inner.send(listed ? normalizeToolList(message) : message, options);
    },
    async close() { pending.clear(); await inner.close(); },
  };
  return wrapper;
}
