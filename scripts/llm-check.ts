/** Checks that the model in .env.local answers and can call tools:  npm run llm:check */
import { Llm, type Usage } from "../src/interfaces/agent/llm";

const llm = Llm.fromEnv();
if (!llm) { console.error("Set the ANTHROPIC_API_KEY, LLM_* or AZURE_OPENAI_* values in .env.local first."); process.exit(1); }
const usage: Usage = { calls: 0, input: 0, output: 0 }, started = Date.now();
const tool = { type: "function" as const, function: { name: "search_restaurants", description: "Find dishes", parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } } };
try {
  const ask = { role: "user" as const, content: "Find me a masala dosa. Use the tool." };
  const first = await llm.complete([ask], [tool], usage, () => {});
  if (!first.tool_calls) throw new Error(`${llm.model} answered without calling the tool. Pick a model that supports tool calling.`);
  JSON.parse(first.tool_calls[0].function.arguments);
  const reply = await llm.complete([ask, first, { role: "tool", tool_call_id: first.tool_calls[0].id, content: '{"dishes":[{"name":"Masala Dosa","price":272}]}' }], [tool], usage, () => {});
  console.log(`${llm.model} works. ${Date.now() - started} ms, ${usage.input} tokens in, ${usage.output} out.\nIt said: ${reply.content}`);
} catch (e) { console.error(`It didn't work: ${(e as Error).message}`); process.exit(1); }
