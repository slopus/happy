// The Lean vectors replayed against happy-agent-client's own reduceMessageStream, so the model is
// checked against the reference as well as against the Kotlin:
//   bun proofs/reference/replay.ts <happy-agent checkout> app/src/test/resources/sync/message_stream_vectors.json
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const [checkout, file] = process.argv.slice(2) as [string, string];
const { reduceMessageStream, messageStreamRereadDue, MESSAGE_STREAM_BUFFER_LIMIT, MESSAGE_PARTIAL_GRACE_MS } = await import(
    resolve(checkout, "packages/happy-agent-client/sources/reduceMessageStream.ts")
);
const v = JSON.parse(readFileSync(file, "utf8"));
if (v.bufferLimit !== MESSAGE_STREAM_BUFFER_LIMIT || v.graceMs !== MESSAGE_PARTIAL_GRACE_MS) throw new Error("constants differ");
const ids = { agentId: "a", runId: "r" };
const msg = (m: any) => ({ id: m.id, role: "agent", createdAt: 0, metadata: {}, content: m.blocks.map((b: any) => b.type === "other" ? { type: "tool_call", id: "t", name: "x", status: "running" } : { type: b.type, text: b.text }) });
const unmsg = (m: any) => m === undefined ? null : { id: m.id, blocks: m.content.map((b: any) => b.type === "text" || b.type === "reasoning" ? { type: b.type, text: b.text } : { type: "other", text: "" }) };
const delta = (d: any) => { const o: any = { ...ids, messageId: d.messageId, blockIndex: d.blockIndex, offset: d.offset, append: d.append }; if (d.seq !== null) o.seq = d.seq; if (d.firstSeq !== null) o.firstSeq = d.firstSeq; return o; };
const undelta = (d: any) => ({ messageId: d.messageId, blockIndex: d.blockIndex, offset: d.offset, append: d.append, seq: d.seq ?? null, firstSeq: d.firstSeq ?? null });
function event(e: any): any {
  switch (e.type) {
    case "message.created": return { type: e.type, payload: { ...ids, message: msg(e.message) } };
    case "message.updated": { const p: any = { ...ids, message: msg(e.message) }; if (e.seq !== null) p.seq = e.seq; return { type: e.type, payload: p }; }
    case "message.partial": return { type: e.type, payload: { ...ids, message: msg(e.message), seq: e.seq } };
    case "message.delta": return { type: e.type, payload: delta(e.delta) };
    case "message.deleted": return { type: e.type, payload: { ...ids, messageId: "m1" } };
    case "run.finished": return { type: e.type };
  }
}
function json(s: any): any {
  if (s.status === "live") return { status: "live", message: unmsg(s.message), applied: s.applied, dirtySince: s.dirtySince, buffered: s.buffered.map(undelta) };
  if (s.status === "settled") return { status: "settled", message: unmsg(s.message), dirty: s.dirty };
  return { status: "deleted" };
}
let steps = 0, bad = 0;
for (const t of v.traces) {
  let st: any = undefined;
  t.steps.forEach((step: any, i: number) => {
    st = reduceMessageStream(st, event(step.event), step.now);
    if (!step.expect) return;
    steps++;
    const got = JSON.stringify(json(st)), want = JSON.stringify(step.expect);
    if (got !== want) { if (bad++ < 5) console.log(`${t.name} step ${i}\n got  ${got}\n want ${want}`); }
    for (const c of step.rereadDue) if (messageStreamRereadDue(st, c.now) !== c.due) { if (bad++ < 5) console.log(`${t.name} step ${i} rereadDue ${c.now}`); }
  });
}
console.log(`${v.traces.length} traces, ${steps} states, ${bad} differences from happy-agent-client`);
process.exit(bad ? 1 : 0);
