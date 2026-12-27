/** Checks the public contract over real HTTP with the official MCP client:  npm run smoke [base-url] */
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const base = process.argv[2] ?? "http://localhost:3100";
async function connect(profile: object) {
  const res = await fetch(`${base}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(profile) });
  assert.equal(res.status, 200);
  const { token } = await res.json(), client = new Client({ name: "smoke", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  return { client, token, call: async (name: string, args = {}) => {
    const r: any = await client.callTool({ name, arguments: args });
    return r.isError ? { code: JSON.parse(r.content[0].text).error.code, ...JSON.parse(r.content[0].text).error } : { code: "OK", ...r.structuredContent };
  } };
}
const unauthenticated = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' });
assert.equal(unauthenticated.status, 401);

const a = await connect({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
const names = (await a.client.listTools()).tools.map((t) => t.name);
for (const t of ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"]) assert(names.includes(t), t);
assert.equal((await a.call("get_menu", { restaurant_id: "R001" })).dishes.length, 25);
assert.equal((await a.call("add_to_cart", { dish_id: "D0002" })).code, "DIET_BLOCKED");
assert.equal((await a.call("place_order", { confirmation_id: "yes" })).code, "CONFIRMATION_INVALID");
assert.equal((await a.call("add_to_cart", { dish_id: "D0001", quantity: 7 })).total, 2401);
const preview = await a.call("preview_order");
const again = await a.call("place_order", { confirmation_id: preview.confirmation_id });
assert.equal(again.code, "NEEDS_SECOND_CONFIRMATION");
const b = await connect({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500 });
assert.equal((await b.call("place_order", { confirmation_id: again.confirmation_id })).code, "CONFIRMATION_INVALID");
assert.equal((await b.call("view_cart")).items.length, 0);
const placed = await a.call("place_order", { confirmation_id: again.confirmation_id });
assert.equal(placed.placed, true);
assert.equal((await a.call("place_order", { confirmation_id: again.confirmation_id })).code, "ALREADY_PLACED");
assert.equal((await b.call("track_order", { order_id: placed.order.id })).code, "NOT_FOUND");
assert.equal((await a.call("cancel_order", { order_id: placed.order.id })).status, "CANCELLED");
await Promise.all([a.client.close(), b.client.close()]);
console.log("Smoke test passed");
