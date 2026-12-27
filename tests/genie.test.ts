import { createServer, type Server } from "node:http";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { chatState, compactHistory, deleteChat, listChats, runTurn, type ChatEvent } from "@/interfaces/agent/genie";
import { pageContext, pageSchema } from "@/interfaces/agent/page";
import { noConstraints } from "@/domain/language";
import { code, makeContainer, newUser, prepare } from "./helpers";

/** A fake model: each request takes the next scripted reply. Tool calls are streamed in pieces, as real APIs do. */
type Reply = { text?: string; tools?: [string, object][]; status?: number };
let script: Reply[] = [], requests: any[] = [], server: Server;
const c = makeContainer();
beforeAll(async () => {
  await prepare(c);
  server = createServer((req, res) => {
    let body = ""; req.on("data", (d) => (body += d)).on("end", () => {
      requests.push(JSON.parse(body));
      const r = script.shift() ?? { text: "ok" };
      if (r.status) { res.writeHead(r.status).end("{}"); return; }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const send = (delta: object) => res.write(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`);
      if (r.text) for (const w of r.text.split(/(?<= )/)) send({ content: w });
      r.tools?.forEach(([name, args], index) => {
        const s = JSON.stringify(args);
        send({ tool_calls: [{ index, id: `c${index}`, function: { name, arguments: s.slice(0, 5) }, extra_content: { sig: "keep" } }] });
        send({ tool_calls: [{ index, function: { arguments: s.slice(5) } }] });
      });
      res.end(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 2 } })}\n\ndata: [DONE]\n\n`);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  delete process.env.ANTHROPIC_API_KEY;
  Object.assign(process.env, { LLM_BASE_URL: `http://127.0.0.1:${(server.address() as any).port}`, LLM_API_KEY: "x", LLM_MODEL: "fake" });
});
afterEach(() => { script = []; requests = []; });
afterAll(async () => { for (const k of ["LLM_BASE_URL", "LLM_API_KEY", "LLM_MODEL"]) delete process.env[k]; server.close(); await c.db.pool.end(); });

async function say(u: string, text: string, replies: Reply[] = [], chat?: string) {
  script = replies;
  const events: ChatEvent[] = [];
  await runTurn(c, u, { text, chat }, (e) => events.push(e));
  return {
    text: events.flatMap((e) => (e.type === "text" ? [e.delta] : [])).join(""), tools: events.flatMap((e) => (e.type === "tool_end" ? [e.item] : [])),
    done: events.find((e) => e.type === "done") as Extract<ChatEvent, { type: "done" }>, notice: events.some((e) => e.type === "notice"),
  };
}
const orders = async (u: string) => (await c.orders.list(u)).length;

it("orders only after a plain yes in a later message", async () => {
  const u = await newUser(c);
  const r = await say(u, "mysore dosa", [{ tools: [["add_to_cart", { dish_id: "D0001" }]] }, { tools: [["preview_order", {}]] }, { text: "Shall I place it?" }]);
  expect(r.done.pending).toBeTruthy(); expect(r.done.usage).toEqual({ calls: 3, input: 30, output: 6 });
  expect(requests[1].messages.at(-2).tool_calls[0].extra_content).toEqual({ sig: "keep" });
  await say(u, "yes but tell me about it", [{ text: "It is a dosa." }]);
  expect(await orders(u)).toBe(0);
  expect((await say(u, "yes")).text).toMatch(/order is placed/);
  expect(await orders(u)).toBe(1);
});

it("a model that tries to order by itself cannot", async () => {
  const u = await newUser(c);
  await c.carts.add(u, { dish_id: "D0001" });
  const { confirmation_id } = await c.checkout.preview(u);
  const r = await say(u, "tell me about dosas", [{ tools: [["place_order", { confirmation_id }]] }, { text: "Hmm." }]);
  expect(requests[0].tools.map((t: any) => t.function.name)).not.toContain("place_order");
  expect(r.tools[0].ok).toBe(false);
  expect(await orders(u)).toBe(0);
});

it("applies allergies and limits from the user's words even if the model forgets them", async () => {
  const u = await newUser(c, { budget: 900 });
  const [peanut] = await c.db.query("SELECT id FROM dishes WHERE restaurant_id='R001' AND 'peanut'=ANY(allergens) LIMIT 1");
  const r = await say(u, "south indian, no peanuts, under 300", [
    { tools: [["search_restaurants", { cuisine: "South Indian", max_price: 900 }], ["add_to_cart", { dish_id: peanut.id }], ["add_to_cart", { dish_id: "D0001" }], ["preview_order", {}]] }, { text: "Sorry." }]);
  expect(r.tools[0].args).toMatchObject({ max_price: 300, exclude_allergens: ["peanut"] });
  expect(r.tools[1]).toMatchObject({ ok: false, summary: expect.stringMatching(/peanut/) });
  expect(r.tools[3]).toMatchObject({ ok: false, summary: expect.stringMatching(/above the ₹300 limit/) }); // D0001 costs ₹343
  expect(r.done.pending).toBeNull();
});

it("does not cancel an order unless the user asked", async () => {
  const u = await newUser(c);
  await c.carts.add(u, { dish_id: "D0001" });
  const p: any = await c.checkout.place(u, (await c.checkout.preview(u)).confirmation_id);
  await say(u, "hello", [{ tools: [["cancel_order", { order_id: p.order.id }]] }, { text: "Hi" }]);
  expect((await c.orders.track(u, p.order.id)).status).toBe("PLACED");
});

it("asks twice above ₹2,000, and asks again if the cart changed", async () => {
  const u = await newUser(c);
  await say(u, "seven dosas", [{ tools: [["add_to_cart", { dish_id: "D0001", quantity: 7 }], ["preview_order", {}]] }, { text: "Order?" }]);
  expect((await say(u, "yes")).text).toMatch(/Nothing is ordered yet/);
  await c.carts.setQuantity(u, "D0001", 8);
  expect((await say(u, "yes")).text).toMatch(/Something changed/);
  expect(await orders(u)).toBe(0);
  await say(u, "yes"); await say(u, "yes");
  expect(await orders(u)).toBe(1);
});

it("knows the account on every message, without the email address", async () => {
  const u = await newUser(c, { budget: 900 });
  for (const [dish_id, quantity] of [["D0001", 1], ["D0002", 2]] as const) { await c.carts.add(u, { dish_id, quantity }); await c.checkout.place(u, (await c.checkout.preview(u)).confirmation_id); }
  await c.catalog.setFavourite(u, "R001", true);
  await say(u, "hi", [{ text: "Hello" }]);
  const system = requests[0].messages[0].content;
  expect(system).toMatch(/"spent":915/); expect(system).toMatch(/2 x Chettinad Chicken/); expect(system).toMatch(/"dish_id":"D0002"[^}]*"spice_level":4/); expect(system).toMatch(/Favourites: .*Chaat Hub 1/); expect(system).not.toMatch(/@eval/);
  const names = requests[0].tools.map((t: any) => t.function.name);
  for (const t of ["get_account", "get_order_history", "reorder", "rate_order", "set_favourite"]) expect(names).toContain(t);
});
it("history filters and totals belong to one user, and % is not a wildcard", async () => {
  const u = await newUser(c, { budget: 900 }), other = await newUser(c);
  for (const id of ["D0001", "D0002", "D0001"]) { await c.carts.add(u, { dish_id: id }); await c.checkout.place(u, (await c.checkout.preview(u)).confirmation_id); }
  await c.orders.cancel(u, (await c.orders.list(u))[0].id);
  const h = await c.orders.history(u, { limit: 1 });
  expect(h.totals).toMatchObject({ orders: 3, cancelled: 1, spent: 629, average: 315 }); expect(h.orders).toHaveLength(1);
  expect((await c.orders.history(u, { dish: "chettinad" })).totals).toMatchObject({ orders: 1, spent: 286 });
  expect((await c.orders.history(u, { dish: "%" })).totals.orders).toBe(0);
  expect((await c.orders.history(other)).totals.orders).toBe(0);
});
it("repeating an order never replaces a cart silently", async () => {
  const u = await newUser(c);
  await c.carts.add(u, { dish_id: "D0002" }); const o: any = await c.checkout.place(u, (await c.checkout.preview(u)).confirmation_id);
  await c.carts.add(u, { dish_id: "D0001" });
  const r = await say(u, "same as last time", [{ tools: [["reorder", { order_id: o.order.id }]] }, { text: "Replace your cart?" }]);
  expect(r.tools[0].ok).toBe(false); expect((await c.carts.view(u)).items[0].dish_id).toBe("D0001");
});
it("drops old tool results from the history it sends", () => {
  const turn = (n: number) => [{ role: "user" as const, content: `q${n}` }, { role: "tool" as const, tool_call_id: "x", content: `big${n}` }];
  const out = JSON.stringify(compactHistory([turn(1), turn(2), turn(3)]));
  expect(out).not.toContain("big1"); expect(out).toContain("big2"); expect(out).toContain("q1");
});

it("finishes a food request instead of asking to add it, but leaves questions alone", async () => {
  const u = await newUser(c, { budget: 900 });
  const r = await say(u, "masala dosa please", [{ tools: [["search_restaurants", { query: "masala dosa" }]] }, { text: "Want me to add it?" }, { tools: [["add_to_cart", { dish_id: "D0001" }], ["preview_order", {}]] }, { text: "Shall I place the order?" }]);
  expect(r.text).not.toMatch(/Want me/); expect(r.text).toMatch(/Shall I place/); expect((await c.carts.view(u)).items).toHaveLength(1);
  const v = await newUser(c, { budget: 900 });
  const q = await say(v, "what dosas do you have?", [{ tools: [["search_restaurants", { query: "dosa" }]] }, { text: "Masala dosa, for one." }]);
  expect(q.text).toMatch(/for one/); expect((await c.carts.view(v)).items).toHaveLength(0);
});
it("never adds a substitute for a blocked dish without asking", async () => {
  const u = await newUser(c, { allergens: ["shellfish"], budget: 900, city: "Mumbai" });
  const r = await say(u, "I want prawn curry", [{ tools: [["search_restaurants", { query: "prawn curry" }]] }, { tools: [["add_to_cart", { dish_id: "D0027" }]] }, { text: "Prawn curry has shellfish. Shall I add a masala dosa?" }]);
  expect(r.tools[1].ok).toBe(false); expect((await c.carts.view(u)).items).toHaveLength(0);
  const n = await say(u, "yes, the dosa", [{ tools: [["add_to_cart", { dish_id: "D0027" }], ["preview_order", {}]] }, { text: "Shall I place the order?" }]);
  expect(n.tools.every((t: any) => t.ok)).toBe(true);
});
it("search reads meal and diet words as limits, not dish names", async () => {
  const u = await newUser(c, { budget: 900 });
  const find = async (query: string) => (await c.catalog.search(u, { query, limit: 20 })).restaurants.flatMap((r) => r.matching_dishes);
  expect((await find("dinner")).length).toBeGreaterThan(5);
  const w = await newUser(c, { budget: 900, city: "Hyderabad" });
  const veg = (await c.catalog.search(w, { query: "vegetarian biryani", limit: 20 })).restaurants.flatMap((r) => r.matching_dishes); expect(veg.length).toBeGreaterThan(0);
  for (const d of veg) { expect(d.veg_type).toBe("veg"); expect(d.name).toMatch(/biryani/i); }
  const jain = await find("jain food, gluten free"); expect(jain.length).toBeGreaterThan(0);
  for (const d of jain) { expect(d.jain_friendly).toBe(true); expect(d.allergens).not.toContain("gluten"); }
  expect(await find("unicorn dinner")).toHaveLength(0);
});

it("falls back to the simple agent when the model is down", async () => {
  const r = await say(await newUser(c), "masala dosa", [{ status: 500 }, { status: 500 }, { status: 500 }, { status: 500 }]);
  expect(r.notice).toBe(true); expect(r.done).toMatchObject({ model: "basic", pending: expect.any(String) });
});

it("a dish search is not confused by restaurant names", async () => {
  const delhi = await newUser(c, { city: "Delhi" });
  expect((await c.catalog.search(delhi, { query: "chicken biryani", max_price: 5000 })).restaurants).toEqual([]);
  const hyd = await newUser(c, { city: "Hyderabad" });
  for (const r of (await c.catalog.search(hyd, { query: "chicken biryani", limit: 20 })).restaurants) for (const d of r.matching_dishes) expect(d.name).toMatch(/Chicken Biryani/);
  const blr = await newUser(c);
  expect((await c.catalog.search(blr, { query: "Dosa Junction 7", max_price: 5000 })).restaurants.map((r) => r.restaurant_id)).toEqual(["R007"]);
  expect((await c.catalog.search(blr, { query: "Spice House 7", max_price: 5000 })).restaurants).toEqual([]);
  expect(await code(c.catalog.menu(blr, "R999"))).toBe("NOT_FOUND");
});

it("keeps chats apart: history, waiting bills and spoken limits", async () => {
  const u = await newUser(c), a = randomUUID(), b = randomUUID();
  await say(u, "mysore dosa, no peanuts", [{ tools: [["add_to_cart", { dish_id: "D0001" }], ["preview_order", {}]] }, { text: "Shall I place it?" }], a);
  requests = [];
  await say(u, "yes", [{ text: "Yes to what?" }], b);
  expect(await orders(u)).toBe(0); // the bill was shown in the other chat
  expect(JSON.stringify(requests[0].messages)).not.toContain("mysore dosa, no peanuts");
  expect((await listChats(c, u)).map((x) => [x.id, x.title])).toEqual([[b, "yes"], [a, "mysore dosa, no peanuts"]]);
  expect((await chatState(c, u, a)).pending).toBeTruthy(); expect((await chatState(c, u)).id).toBe(b);
  expect((await say(u, "yes", [], a)).text).toMatch(/order is placed/);
  await deleteChat(c, u, a);
  expect((await chatState(c, u, a)).messages).toEqual([]); expect(await listChats(c, u)).toHaveLength(1); expect(await orders(u)).toBe(1);
});

it("one person cannot read, continue or delete another person's chat", async () => {
  const owner = await newUser(c), other = await newUser(c), id = randomUUID();
  await say(owner, "hello", [{ text: "Hi" }], id);
  expect((await chatState(c, other, id)).messages).toEqual([]);
  await expect(say(other, "yes", [], id)).rejects.toThrow("does not exist");
  await deleteChat(c, other, id);
  expect((await chatState(c, owner, id)).messages).toHaveLength(2);
});

const onPage = async (u: string, page: object, said = noConstraints) => (await pageContext(c, u, pageSchema.parse(page), said)) ?? "";
const listed = (text: string) => JSON.parse(text.slice(text.indexOf("\n") + 1));

it("Genie sees the page the user is on, in the order shown", async () => {
  const u = await newUser(c, { diet: "veg", allergens: ["peanut"] });
  requests = []; script = [{ text: "ok" }];
  await runTurn(c, u, { text: "is this spicy?", page: pageSchema.parse({ path: "/restaurants/R001", view: { dish: "Medu Vada", sort: "price" } }) }, () => {});
  const system = requests[0].messages[0].content; expect(system).toContain("On the user's screen now: The restaurant page of"); expect(system).toContain('The user is looking at "Medu Vada"');
  const menu = listed(await onPage(u, { path: "/restaurants/R001", view: { sort: "price" } }));
  expect(menu.dishes_shown_in_order.map((d: any) => d.n)).toEqual(menu.dishes_shown_in_order.map((_: any, i: number) => i + 1));
  const prices = menu.dishes_shown_in_order.map((d: any) => d.price); expect(prices).toEqual([...prices].sort((a, b) => a - b));
  expect(menu.computed_for_this_user.cheapest).toMatchObject({ price: 228, dishes: ["Rava Upma (Regular), ₹228 (D0009)"] }); // a size behind "more options"
  expect(menu.computed_for_this_user.best_rated.dishes).toEqual(["Idli Sambar (Combo), ₹343 (D0011)"]);
  expect(JSON.stringify(menu.dishes_shown_in_order)).not.toMatch(/Lemon Rice|Chettinad/); // hidden on the page, but Genie can still explain them
  expect(menu.on_the_menu_but_not_shown.find((d: any) => d.name.startsWith("Lemon Rice")).blocked).toMatch(/peanut/i);
  expect(listed(await onPage(u, { path: "/?q=dosa" })).dishes_shown_in_order[0].from).toBeTruthy();
  expect(await onPage(u, { path: "/checkout" })).toMatch(/cart is empty/);
});

it("the page marks what the user ruled out in chat, and never leaks or breaks", async () => {
  const u = await newUser(c), other = await newUser(c);
  expect(listed(await onPage(u, { path: "/restaurants/R001" }, { ...noConstraints, allergens: ["tree_nut"] })).dishes_shown_in_order.find((d: any) => d.name.startsWith("Rava Upma")).blocked).toMatch(/tree_nut/);
  await c.carts.add(u, { dish_id: "D0001" }); const r: any = await c.checkout.place(u, (await c.checkout.preview(u)).confirmation_id);
  expect(await onPage(u, { path: `/orders/${r.order.id}` })).toContain("Mysore Masala Dosa"); expect(await onPage(other, { path: `/orders/${r.order.id}` })).toBe("");
  for (const path of ["/restaurants/R999", "/restaurants/%E0%A4%A", "/nowhere", "/genie", "/?min_rating=abc", "//evil.example/x"]) expect(await onPage(u, { path })).toBe("");
  const [{ description }] = await c.db.query("SELECT description FROM restaurants WHERE id='R007'"); expect(await onPage(u, { path: "/restaurants/R007" })).not.toContain(description);
});

it("a budget the model made up cannot block a preview, and a blocked dish is not swapped silently", async () => {
  const u = await newUser(c, { diet: "veg" });
  const r = await say(u, "two mysore dosas", [{ tools: [["add_to_cart", { dish_id: "D0001", quantity: 2 }], ["preview_order", { max_total: 500 }]] }, { text: "Shall I place it?" }]);
  expect(r.done.pending).toBeTruthy();
  const v = await newUser(c, { allergens: ["peanut"] });
  const s = await say(v, "lemon rice", [{ tools: [["add_to_cart", { dish_id: "D0010" }], ["add_to_cart", { dish_id: "D0001" }]] }, { text: "It has peanuts." }]);
  expect(s.tools.map((t) => t.ok)).toEqual([false, false]); expect((await c.carts.view(v)).items).toEqual([]);
});

it("asks how many people before ordering for a group, then orders", async () => {
  const u = await newUser(c, { budget: 900 });
  const r = await say(u, "order dosa for my friends", [{ tools: [["add_to_cart", { dish_id: "D0001" }]] }, { text: "How many of you?" }]);
  expect(r.tools[0].ok).toBe(false); expect((await c.carts.view(u)).items).toEqual([]);
  await say(u, "4 of us", [{ tools: [["add_to_cart", { dish_id: "D0001", quantity: 4 }], ["preview_order", {}]] }, { text: "Shall I place it?" }]);
  expect((await c.carts.view(u)).items[0].quantity).toBe(4);
});
