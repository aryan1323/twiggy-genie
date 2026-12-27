import Anthropic from "@anthropic-ai/sdk";
import { LlmError, type ChatModel, type LlmMessage, type LlmTool, type Usage } from "./llm";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/** Adapter for Claude. Genie keeps one message format; this turns it into Claude's and back. */
export class Claude implements ChatModel {
  private readonly client: Anthropic;
  /**
   * Claude's thinking has to go back unchanged with the tool results of the same turn, and is only valid while everything
   * before it is unchanged. The system prompt is rebuilt for every user message, so thinking is remembered by message object:
   * it lives for one turn, and never reaches the database or a later turn.
   */
  private readonly raw = new WeakMap<LlmMessage, Anthropic.ContentBlock[]>();

  constructor(private readonly o: { apiKey: string; model: string; effort: Effort; timeoutMs: number }) {
    this.client = new Anthropic({ apiKey: o.apiKey, maxRetries: 3, timeout: o.timeoutMs });
  }
  get model() { return this.o.model; }

  async complete(messages: LlmMessage[], tools: LlmTool[], usage: Usage, onText: (t: string) => void): Promise<LlmMessage> {
    const [first, ...rest] = messages;
    const system = first?.role === "system" ? first.content ?? "" : undefined;
    let reply: Anthropic.Message;
    try {
      const stream = this.client.messages.stream({
        model: this.o.model, max_tokens: 16_000, thinking: { type: "adaptive" }, output_config: { effort: this.o.effort },
        cache_control: { type: "ephemeral" }, // each tool step resends the same prompt
        ...(system ? { system } : {}), messages: this.convert(system === undefined ? messages : rest),
        tools: tools.map((t) => ({ name: t.function.name, description: t.function.description, input_schema: t.function.parameters as Anthropic.Tool.InputSchema })),
      }, { signal: AbortSignal.timeout(this.o.timeoutMs) }); // covers the retries too
      stream.on("text", onText);
      reply = await stream.finalMessage();
    } catch (e) {
      if (e instanceof Anthropic.APIUserAbortError || e instanceof Anthropic.APIConnectionTimeoutError) throw new LlmError("The model timed out");
      if (e instanceof Anthropic.AuthenticationError) throw new LlmError("Anthropic rejected the API key. Check ANTHROPIC_API_KEY.");
      throw new LlmError((e as Error).message);
    }
    const u = reply.usage;
    usage.calls++; usage.output += u.output_tokens;
    usage.input += u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);

    const calls = reply.content.filter((b) => b.type === "tool_use");
    if (reply.stop_reason === "refusal") { // never run tools from a refused reply
      const sorry = "I can't help with that one. I can help you find or order food.";
      onText(sorry);
      return { role: "assistant", content: sorry };
    }
    if (calls.length && reply.stop_reason !== "tool_use") throw new LlmError(`The model stopped early: ${reply.stop_reason}`);
    const out: LlmMessage = {
      role: "assistant", content: reply.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("") || null,
      ...(calls.length ? { tool_calls: calls.map((b) => ({ id: b.id, type: "function" as const, function: { name: b.name, arguments: JSON.stringify(b.input) } })) } : {}),
    };
    this.raw.set(out, reply.content);
    return out;
  }

  private convert(messages: LlmMessage[]): Anthropic.MessageParam[] {
    const out: Anthropic.MessageParam[] = [], id = (s = "") => s.replace(/[^\w-]/g, "_");
    let results: Anthropic.ToolResultBlockParam[] | null = null;
    for (const m of messages) {
      if (m.role === "tool") {
        // All results of one step belong in a single message.
        if (!results) out.push({ role: "user", content: (results = []) });
        results.push({ type: "tool_result", tool_use_id: id(m.tool_call_id), content: m.content ?? "" });
        continue;
      }
      results = null;
      if (m.role !== "assistant") { if (m.content) out.push({ role: "user", content: m.content }); continue; }
      const content: Anthropic.ContentBlockParam[] = this.raw.get(m) ?? [
        ...(m.content?.trim() ? [{ type: "text" as const, text: m.content }] : []),
        ...(m.tool_calls ?? []).map((t) => ({ type: "tool_use" as const, id: id(t.id), name: t.function.name, input: parse(t.function.arguments) })),
      ];
      if (content.length) out.push({ role: "assistant", content });
    }
    return out;
  }
}
const parse = (s: string) => { try { return JSON.parse(s || "{}"); } catch { return {}; } };
