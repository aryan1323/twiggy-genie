import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { Llm, type ChatModel, type LlmMessage, type LlmTool } from "@/interfaces/agent/llm";

/** A fake Claude API that streams the next scripted reply. */
type Reply = { status?: number; stop?: string; blocks?: any[] };
let script: Reply[] = [], requests: any[] = [], server: Server, llm: ChatModel;
beforeAll(async () => {
  server = createServer((req, res) => {
    let body = ""; req.on("data", (d) => (body += d)).on("end", () => {
      requests.push({ url: req.url, ...JSON.parse(body) });
      const r = script.shift()!;
      if (r.status) { res.writeHead(r.status, { "content-type": "application/json" }).end('{"type":"error","error":{"type":"x","message":"no"}}'); return; }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const send = (e: any) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
      send({ type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "x", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, cache_read_input_tokens: 90, cache_creation_input_tokens: 5, output_tokens: 1 } } });
      r.blocks!.forEach((b, index) => {
        const start = b.type === "text" ? { type: "text", text: "" } : b.type === "thinking" ? { type: "thinking", thinking: "", signature: "" } : { ...b, input: {} };
        send({ type: "content_block_start", index, content_block: start });
        if (b.type === "text") send({ type: "content_block_delta", index, delta: { type: "text_delta", text: b.text } });
        if (b.type === "thinking") send({ type: "content_block_delta", index, delta: { type: "signature_delta", signature: b.signature } });
        if (b.type === "tool_use") { const s = JSON.stringify(b.input); for (const p of [s.slice(0, 4), s.slice(4)]) send({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: p } }); }
        send({ type: "content_block_stop", index });
      });
      send({ type: "message_delta", delta: { stop_reason: r.stop ?? "end_turn", stop_sequence: null }, usage: { output_tokens: 7 } });
      send({ type: "message_stop" }); res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  Object.assign(process.env, { ANTHROPIC_API_KEY: "x", ANTHROPIC_BASE_URL: `http://127.0.0.1:${(server.address() as any).port}` });
  llm = Llm.fromEnv()!;
});
beforeEach(() => { script = []; requests = []; });
afterAll(() => { delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_BASE_URL; server.close(); });

const tools: LlmTool[] = [{ type: "function", function: { name: "find", description: "Find", parameters: { type: "object", properties: {} } } }];
const usage = () => ({ calls: 0, input: 0, output: 0 });
const thinking = { type: "thinking", thinking: "", signature: "sig" }, use = (id: string) => ({ type: "tool_use", id, name: "find", input: { q: id } });

it("asks Haiku with medium effort, and sends thinking back with grouped tool results", async () => {
  script = [{ stop: "tool_use", blocks: [thinking, use("a"), use("b")] }, { blocks: [{ type: "text", text: "Found it." }] }];
  const messages: LlmMessage[] = [{ role: "system", content: "Be Genie" }, { role: "user", content: "dosa" }], u = usage();
  const reply = await llm.complete(messages, tools, u, () => {});
  expect(requests[0]).toMatchObject({ model: "claude-haiku-5-5", thinking: { type: "adaptive" }, output_config: { effort: "medium" }, system: "Be Genie", messages: [{ role: "user", content: "dosa" }] });
  expect(requests[0].tools[0]).toMatchObject({ name: "find", input_schema: { type: "object" } });
  expect(reply.tool_calls!.map((t) => JSON.parse(t.function.arguments))).toEqual([{ q: "a" }, { q: "b" }]);
  expect(u).toEqual({ calls: 1, input: 100, output: 7 });
  let said = "";
  const results: LlmMessage[] = ["a", "b"].map((id) => ({ role: "tool", tool_call_id: id, content: `r${id}` }));
  await llm.complete([...messages, reply, ...results], tools, u, (t) => (said += t));
  expect(said).toBe("Found it.");
  expect(requests[1].messages[1].content[0]).toMatchObject(thinking);
  expect(requests[1].messages[2].content.map((r: any) => r.tool_use_id)).toEqual(["a", "b"]);
});
it("leaves thinking out once a message was saved and loaded again", async () => {
  script = [{ stop: "tool_use", blocks: [thinking, use("a")] }, { blocks: [{ type: "text", text: "ok" }] }];
  const reply = await llm.complete([{ role: "user", content: "dosa" }], tools, usage(), () => {});
  await llm.complete([{ role: "user", content: "dosa" }, JSON.parse(JSON.stringify(reply)), { role: "tool", tool_call_id: "a", content: "r" }, { role: "user", content: "more" }], tools, usage(), () => {});
  expect(JSON.stringify(requests[1].messages)).not.toContain("thinking");
  expect(requests[1].messages[1].content).toEqual([use("a")]);
});
it("runs no tools from a refused or cut-off reply, and explains a bad key", async () => {
  script = [{ stop: "refusal", blocks: [use("a")] }, { stop: "max_tokens", blocks: [use("a")] }, { status: 401 }];
  const ask = () => llm.complete([{ role: "user", content: "x" }], tools, usage(), () => {});
  expect((await ask()).tool_calls).toBeUndefined();
  await expect(ask()).rejects.toThrow(/stopped early/);
  await expect(ask()).rejects.toThrow(/rejected the API key/);
});
