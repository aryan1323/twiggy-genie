import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Container } from "@/container";
import { normaliseAllergen, unclear, type SpokenConstraints } from "@/domain/language";
import { createMcpServer } from "../mcp/server";
import type { LlmTool } from "./llm";

export interface TraceItem { id: string; name: string; args: Record<string, any>; ok: boolean; summary: string; data?: any }
export type ToolResult = { ok: true; data: any } | { ok: false; error: { code: string; message: string; [k: string]: any } };

const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
function summarise(name: string, a: Record<string, any>, r: ToolResult): string {
  if (!r.ok) return r.error.message;
  const d = r.data;
  switch (name) {
    case "search_restaurants": {
      const n = d.restaurants.reduce((s: number, x: any) => s + x.matching_dishes.length, 0);
      const what = [a.query, a.cuisine].filter(Boolean).join(", ") || "anything safe for you";
      return n ? `Looked for ${what}: found ${n} dishes at ${d.restaurants.length} restaurants` : `Looked for ${what}: nothing fits`;
    }
    case "get_menu": return `Read the menu at ${d.name}`;
    case "add_to_cart": { const i = d.items.find((x: any) => x.dish_id === String(a.dish_id).toUpperCase()); return `Added ${i?.name ?? a.dish_id}`; }
    case "update_cart_item": return a.quantity ? `Set quantity to ${a.quantity}` : "Removed a dish";
    case "view_cart": return d.items.length ? `Checked the cart: ${rupees(d.total)}` : "Checked the cart: empty";
    case "preview_order": return `Prepared the order: ${rupees(d.total)}, about ${d.eta_minutes} min`;
    case "place_order": return `Placed order ${d.order.id}`;
    case "track_order": return `Checked order ${d.id}`;
    case "cancel_order": return `Cancelled order ${d.id}`;
    case "get_account": return "Checked your account";
    case "get_order_history": return d.totals.orders ? `Looked through ${d.totals.orders} ${d.totals.orders === 1 ? "order" : "orders"}` : "Looked for past orders: none match";
    case "reorder": return `Refilled the cart from order ${String(a.order_id).toUpperCase()}`;
    case "rate_order": return `Rated ${d.restaurant_name} ${d.stars} of 5`;
    case "set_favourite": return a.favourite ? "Saved to favourites" : "Removed from favourites";
    default: return name;
  }
}

export interface DishCard { dish_id: string; name: string; veg_type: string; price: number; rating: number; eta_minutes: number; restaurant_id: string; restaurant_name: string }
/** Dishes the page can show as cards beside the reply. Only ones that passed this user's food rules. */
function dishCards(name: string, d: any): { dishes: DishCard[] } | undefined {
  const card = (x: any, r: any): DishCard => ({ dish_id: x.dish_id, name: x.name, veg_type: x.veg_type, price: x.price, rating: x.rating, eta_minutes: x.eta_minutes, restaurant_id: r.restaurant_id, restaurant_name: r.name });
  if (name === "search_restaurants") return { dishes: d.restaurants.flatMap((r: any) => r.matching_dishes.map((x: any) => card(x, r))) };
  if (name === "get_menu") return { dishes: d.dishes.filter((x: any) => x.orderable).map((x: any) => card(x, d)) };
}

/** Genie's hands: the same MCP server every other assistant uses, plus limits the user has stated in this chat. */
export class GenieTools {
  readonly trace: TraceItem[] = [];
  /** Set by a successful preview, cleared by any later cart change. */
  confirmation: string | null = null;
  cartTouched = false;
  /** Why the dish the user asked for is unsafe for them. While set, the model may offer something else but not add it. */
  private blocked: string | null = null;
  private constructor(
    private readonly client: Client, private readonly said: SpokenConstraints, private readonly userText: string,
    private readonly emit: (e: { type: "tool_start"; id: string; name: string } | { type: "tool_end"; item: TraceItem }) => void,
  ) {}

  static async open(c: Container, userId: string, said: SpokenConstraints, userText: string, emit: GenieTools["emit"]) {
    const [near, far] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "genie", version: "1.0.0" });
    await createMcpServer(c, userId).connect(far);
    await client.connect(near);
    return new GenieTools(client, said, userText, emit);
  }
  close() { return this.client.close(); }

  /** Tools the model may use. place_order is missing on purpose: only the code in genie.ts can place an order. */
  async forModel(): Promise<LlmTool[]> {
    const { tools } = await this.client.listTools();
    return tools.filter((t) => t.name !== "place_order").map((t) => {
      const { $schema, ...parameters } = t.inputSchema as Record<string, unknown>;
      return { type: "function", function: { name: t.name, description: t.description, parameters } };
    });
  }

  /** Did the user ask for this dish by name? If not, the model picked it, and may simply pick again. */
  private named(message: string) {
    const said = this.userText.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 3 && !normaliseAllergen(w)), about = new Set(message.toLowerCase().split(/[^a-z]+/));
    return said.some((w) => about.has(w));
  }

  private limit(name: string, raw: Record<string, any>): Record<string, any> {
    const a = { ...raw }, s = this.said;
    if (name === "search_restaurants" || name === "add_to_cart") {
      if (s.allergens.length) a.exclude_allergens = [...new Set([...(a.exclude_allergens ?? []), ...s.allergens])];
      if (s.diet) a.diet = a.diet === "jain" ? "jain" : s.diet;
    }
    if (name === "search_restaurants") {
      if (s.maxTotal) a.max_price = Math.min(a.max_price ?? s.maxTotal, s.maxTotal);
      if (s.maxEta) a.max_eta_minutes = Math.min(a.max_eta_minutes ?? s.maxEta, s.maxEta);
    }
    // Models invent a cap from the usual budget. Only a limit the user stated can stop a preview; the budget is just a warning.
    if (name === "preview_order") { if (s.maxTotal) a.max_total = s.maxTotal; else delete a.max_total; }
    return a;
  }

  async call(name: string, raw: Record<string, any> = {}, byModel = false): Promise<ToolResult> {
    const id = crypto.randomUUID(), args = this.limit(name, raw);
    this.emit({ type: "tool_start", id, name });
    let result: ToolResult;
    if (byModel && name === "place_order") {
      result = { ok: false, error: { code: "NOT_ALLOWED", message: "Orders are placed by Twiggy when the user replies yes to a preview." } };
    } else if (byModel && name === "cancel_order" && !/\b(cancel|call off|radd|rad kar)/i.test(this.userText)) {
      result = { ok: false, error: { code: "NOT_ALLOWED", message: "The user did not ask to cancel. Ask them first." } };
    } else if (byModel && ["add_to_cart", "reorder"].includes(name) && unclear(this.userText)) {
      result = { ok: false, error: { code: "ASK_FIRST", message: unclear(this.userText) === "headcount"
        ? "This is for a group and the user has not said how many people. Ask how many, and whether anyone has an allergy or diet. Do not change the cart yet."
        : "The user has not said what they want. Ask one short question about what they feel like, offering two or three directions. Do not change the cart yet." } };
    } else if (byModel && this.blocked && ["add_to_cart", "reorder"].includes(name)) {
      result = { ok: false, error: { code: "ASK_FIRST", message: `What the user asked for is blocked: ${this.blocked}. Tell them that, name one or two alternatives with prices, and ask. Do not add a substitute yet.` } };
    } else if (byModel && name === "rate_order" && !/[1-5]|\b(one|two|three|four|five|ek|do|teen|char|chaar|paanch)\b/i.test(this.userText)) {
      result = { ok: false, error: { code: "NOT_ALLOWED", message: "The user has not said how many stars. Ask them." } };
    } else {
      try {
        const r: any = await this.client.callTool({ name, arguments: args });
        const text = r.content?.[0]?.text ?? "";
        if (!r.isError) result = { ok: true, data: r.structuredContent };
        else {
          let error; try { error = JSON.parse(text).error; } catch { error = { code: "INVALID_INPUT", message: text.slice(0, 400) }; }
          result = { ok: false, error };
        }
      } catch (e) { result = { ok: false, error: { code: "INVALID_INPUT", message: (e as Error).message } }; }
    }
    if (result.ok && ["add_to_cart", "update_cart_item", "reorder"].includes(name)) { this.confirmation = null; this.cartTouched = true; }
    if (!result.ok && byModel && name === "add_to_cart" && ["ALLERGEN_BLOCKED", "DIET_BLOCKED"].includes(result.error.code) && this.named(result.error.message)) this.blocked = result.error.message;
    if (result.ok && name === "search_restaurants" && args.query && !result.data.restaurants.length) {
      const l = result.data.left_out;
      if (l.unsafe_for_user.length && !l.over_price && !l.too_slow && !l.low_rated && !l.closed_restaurants.length) this.blocked = l.unsafe_for_user[0].reason;
    }
    if (result.ok && name === "preview_order") {
      this.confirmation = result.data.confirmation_id;
      if (this.said.maxEta && result.data.eta_minutes > this.said.maxEta)
        result.data = { ...result.data, warning: `Takes ${result.data.eta_minutes} min; the user asked for ${this.said.maxEta}. Tell them.` };
    }
    const keep = ["preview_order", "place_order"].includes(name);
    const item: TraceItem = { id, name, args, ok: result.ok, summary: summarise(name, args, result), ...(result.ok ? keep ? { data: result.data } : { data: dishCards(name, result.data) } : {}) };
    this.trace.push(item);
    this.emit({ type: "tool_end", item });
    return result;
  }
}
