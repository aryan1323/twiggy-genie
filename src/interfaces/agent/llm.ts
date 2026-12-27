import { Claude, type Effort } from "./claude";

/** Adapter for Azure OpenAI and any OpenAI-compatible chat API (Gemini, Groq, OpenRouter). Configured by env only. */
export interface ToolCall { id: string; type: "function"; function: { name: string; arguments: string }; [extra: string]: unknown }
export interface LlmMessage { role: "system" | "user" | "assistant" | "tool"; content: string | null; tool_calls?: ToolCall[]; tool_call_id?: string }
export interface LlmTool { type: "function"; function: { name: string; description?: string; parameters: unknown } }
export interface Usage { calls: number; input: number; output: number }

/** What Genie needs from a model, whoever makes it. */
export interface ChatModel {
  readonly model: string;
  complete(messages: LlmMessage[], tools: LlmTool[], usage: Usage, onText: (t: string) => void): Promise<LlmMessage>;
}

const MAX_WAIT_MS = 15_000;
export class LlmError extends Error {}

export class Llm implements ChatModel {
  constructor(private readonly o: { url: string; headers: Record<string, string>; model: string; timeoutMs: number; extra?: Record<string, unknown> }) {}
  get model() { return this.o.model; }

  /** Claude first, then any OpenAI-compatible API, then Azure. */
  static fromEnv(): ChatModel | null {
    const e = process.env, timeoutMs = Number(e.LLM_TIMEOUT_MS ?? 45_000), trim = (s: string) => s.replace(/\/+$/, "");
    if (e.ANTHROPIC_API_KEY)
      return new Claude({ apiKey: e.ANTHROPIC_API_KEY, model: e.ANTHROPIC_MODEL || "claude-haiku-5-5", effort: (e.ANTHROPIC_EFFORT || "medium") as Effort, timeoutMs });
    if (e.LLM_BASE_URL && e.LLM_API_KEY && e.LLM_MODEL)
      return new Llm({ url: `${trim(e.LLM_BASE_URL)}/chat/completions`, headers: { authorization: `Bearer ${e.LLM_API_KEY}` }, model: e.LLM_MODEL, timeoutMs });
    // Azure names the deployment in the URL and uses its own key header.
    if (e.AZURE_OPENAI_ENDPOINT && e.AZURE_OPENAI_API_KEY && e.AZURE_OPENAI_DEPLOYMENT_NAME)
      return new Llm({
        url: `${trim(e.AZURE_OPENAI_ENDPOINT)}/openai/deployments/${encodeURIComponent(e.AZURE_OPENAI_DEPLOYMENT_NAME)}/chat/completions?api-version=${encodeURIComponent(e.AZURE_OPENAI_API_VERSION ?? "2024-10-21")}`,
        headers: { "api-key": e.AZURE_OPENAI_API_KEY }, model: e.AZURE_OPENAI_DEPLOYMENT_NAME, timeoutMs,
        extra: { max_completion_tokens: 2000 }, // Azure reserves this much of the per-minute quota for every call
      });
    return null;
  }

  /** One streamed reply. Retries only while connecting, so the user never sees text twice. */
  async complete(messages: LlmMessage[], tools: LlmTool[], usage: Usage, onText: (t: string) => void): Promise<LlmMessage> {
    const signal = AbortSignal.timeout(this.o.timeoutMs);
    let res: Response | undefined, wait = 0;
    for (let attempt = 0; attempt < 4; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, wait));
      wait = 600 * 2 ** attempt;
      try {
        res = await fetch(this.o.url, {
          method: "POST", signal, headers: { "content-type": "application/json", ...this.o.headers },
          body: JSON.stringify({ model: this.o.model, messages, tools, stream: true, stream_options: { include_usage: true }, ...this.o.extra }),
        });
      } catch (e) {
        if (signal.aborted) throw new LlmError("The model timed out");
        continue;
      }
      if (res.ok || (res.status !== 429 && res.status < 500)) break;
      // Busy: wait as long as the provider asks, unless that is longer than a person would.
      const asked = Number(res.headers.get("retry-after"));
      if (asked * 1000 > MAX_WAIT_MS) break;
      if (asked > 0) wait = asked * 1000 + Math.random() * 500;
    }
    if (!res?.ok || !res.body) throw new LlmError(`The model returned ${res?.status ?? "no response"}: ${(await res?.text().catch(() => ""))?.slice(0, 300)}`);

    usage.calls++;
    let text = "", buffer = "", counted: any;
    const calls: ToolCall[] = [];
    const decoder = new TextDecoder();
    const line = (raw: string) => {
      if (!raw.startsWith("data:")) return;
      const data = raw.slice(5).trim();
      if (!data || data === "[DONE]") return;
      const chunk = JSON.parse(data);
      if (chunk.error) throw new LlmError(chunk.error.message ?? "The model failed");
      if (chunk.usage) counted = chunk.usage;
      const delta = chunk.choices?.[0]?.delta;
      if (delta?.content) { text += delta.content; onText(delta.content); }
      for (const t of delta?.tool_calls ?? []) {
        const { index, function: f, ...rest } = t;
        const slot = (calls[index ?? calls.length] ??= { id: "", type: "function", function: { name: "", arguments: "" } });
        // Keep unknown fields: some Gemini models need their thought signature sent back.
        for (const [k, v] of Object.entries(rest)) if (v) slot[k] = v;
        if (f?.name) slot.function.name = f.name;
        if (f?.arguments) slot.function.arguments += f.arguments;
      }
    };
    try {
      for await (const part of res.body as any) {
        buffer += decoder.decode(part, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop()!;
        lines.forEach((l) => line(l.trim()));
      }
      line(buffer.trim());
    } catch (e) {
      throw e instanceof LlmError ? e : new LlmError(signal.aborted ? "The model timed out" : (e as Error).message);
    }
    usage.input += counted?.prompt_tokens ?? 0; usage.output += counted?.completion_tokens ?? 0;
    const made = calls.filter(Boolean).map((t, i) => ({ ...t, id: t.id || `call_${Date.now()}_${i}` }));
    return { role: "assistant", content: text || null, ...(made.length ? { tool_calls: made } : {}) };
  }
}
