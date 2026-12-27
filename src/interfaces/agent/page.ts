import { z } from "zod";
import { browseSchema } from "@/application/catalog";
import type { Container } from "@/container";
import type { SpokenConstraints } from "@/domain/language";
import { MENU_SORTS, menuGroups } from "@/domain/menu";
import { isDomainError } from "@/domain/types";

/** Sent with each message: the address and what is set on the page. Never the contents. */
export const pageSchema = z.object({
  path: z.string().startsWith("/").max(400),
  view: z.object({
    find: z.string().max(100), mild: z.boolean(), all: z.boolean(), sort: z.enum(MENU_SORTS), dish: z.string().max(80), show: z.enum(["all", "live", "DELIVERED", "CANCELLED"]), note: z.string().max(200),
  }).partial().default({}),
});
export type PageInput = z.output<typeof pageSchema>;

/** The page as the person sees it, read again from the database, in the order shown. Null when there is nothing to add. */
export async function pageContext(c: Container, userId: string, page: PageInput, said: SpokenConstraints): Promise<string | null> {
  const url = new URL(page.path, "http://page"), [, section, rawId] = url.pathname.split("/"), v = page.view;
  /** Limits said only in chat are not part of the page, so they are marked here. */
  const unsafe = (d: any) => {
    const has = d.allergens.filter((a: any) => said.allergens.includes(a));
    if (has.length) return `contains ${has.join(", ")}, which the user said to avoid`;
    if ((said.diet === "jain" && !d.jain_friendly) || (said.diet === "veg" && d.veg_type !== "veg") || (said.diet === "eggetarian" && d.veg_type === "nonveg")) return `not ${said.diet}`;
    return d.blocked_reason ?? null;
  };
  const dish = (d: any) => ({ dish_id: d.dish_id, name: d.name, price: d.price, rating: d.rating, spice_level: d.spice_level, eta_minutes: d.eta_minutes, veg_type: d.veg_type, jain: d.jain_friendly, allergens: d.allergens, ...(d.restaurant_name ? { from: d.restaurant_name, restaurant_id: d.restaurant_id } : {}), ...(unsafe(d) ? { blocked: unsafe(d) } : {}) });
  /** Worked out here, because models misread long lists. Ties are all named. */
  const answers = (list: any[]) => {
    const ok = list.filter((d) => !unsafe(d));
    if (!ok.length) return {};
    const top = (key: string, pick: (...n: number[]) => number) => { const best = pick(...ok.map((d) => d[key])); const all = ok.filter((d) => d[key] === best); return { [key]: best, dishes: all.slice(0, 4).map((d) => `${d.name}, ₹${d.price}${d.restaurant_name ? `, ${d.restaurant_name}` : ""} (${d.dish_id})`), ...(all.length > 4 ? { and_more: all.length - 4 } : {}) }; };
    return { computed_for_this_user: { cheapest: top("price", Math.min), best_rated: top("rating", Math.max), quickest: top("eta_minutes", Math.min), mildest: top("spice_level", Math.min) } };
  };
  const numbered = (list: object[]) => list.map((x, i) => ({ n: i + 1, ...x }));
  const say = (what: string, data?: object) => `${what}${data ? `\n${JSON.stringify(data)}` : ""}`;
  const menuPage = async (id: string) => {
    const [m, cart] = await Promise.all([c.catalog.menu(userId, id), c.carts.view(userId)]);
    const inCart = new Set(cart.items.map((i) => i.dish_id));
    /** One card per dish, showing one size. The others are behind "more options". */
    const card = ([, sizes]: [string, typeof m.dishes]) => { const main = sizes.find((d) => inCart.has(d.dish_id)) ?? sizes[0], others = sizes.filter((d) => d !== main); return { ...dish(main), ...(others.length ? { other_options: others.map(dish) } : {}) }; };
    const groups = menuGroups(m.dishes, inCart, { ...v, all: v.all || !m.is_open });
    const shown = [...groups].map(card);
    const rest = [...menuGroups(m.dishes, new Set(), { all: true })].filter(([name]) => !groups.has(name)).map(card);
    return { m, shown, rest, facts: answers(m.dishes) };
  };
  try {
    switch (section) {
      case "restaurants": {
        if (!rawId) return null;
        const { m, shown, rest, facts } = await menuPage(decodeURIComponent(rawId));
        return say(`The restaurant page of ${m.name}, with its full menu.${v.dish ? ` The user is looking at ${JSON.stringify(v.dish)}, so "this" and "it" mean that dish.` : ""}`, {
          restaurant: { restaurant_id: m.restaurant_id, name: m.name, cuisine: m.cuisine, rating: m.rating, is_open: m.is_open, open_hours: m.open_hours, distance_km: m.distance_km },
          ...facts, filters: { search: v.find || undefined, mild_only: v.mild, sorted_by: v.sort ?? "menu" }, dishes_shown_in_order: numbered(shown), on_the_menu_but_not_shown: rest,
        });
      }
      case "": {
        const f = browseSchema.parse(Object.fromEntries(url.searchParams)), plain = ![...url.searchParams.keys()].some((k) => k !== "sort");
        const hour = Number(new Date().toLocaleString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hour12: false })) % 24;
        const [found, picks] = await Promise.all([c.catalog.browse(userId, f), plain ? c.catalog.picks(userId, hour) : null]);
        return say(plain ? "The home page: suggestions for the time of day, then the restaurants." : "The home page with a search or filters.", {
          ...answers([...(picks?.dishes ?? []), ...found.dishes]), filters: Object.fromEntries(url.searchParams), ...(picks ? { [`good_for_${picks.meal.replaceAll(" ", "_")}`]: numbered(picks.dishes.map(dish)) } : {}),
          ...(found.dishes.length ? { dishes_shown_in_order: numbered(found.dishes.map(dish)) } : {}), hidden_by_food_rules: found.hidden_dishes, restaurants_total: found.restaurants.length,
          restaurants_shown_in_order: numbered(found.restaurants.slice(0, 15).map((r) => ({ restaurant_id: r.restaurant_id, name: r.name, cuisine: r.cuisine, rating: r.rating, is_open: r.is_open, eta_minutes: r.eta_minutes, from_price: r.from_price, distance_km: r.distance_km, best_dishes: r.top_dishes }))),
        });
      }
      case "checkout": {
        const cart = await c.carts.view(userId);
        if (!cart.restaurant) return say("The checkout page. The cart is empty.");
        const { shown } = await menuPage(cart.restaurant.restaurant_id);
        return say("The checkout page, showing the cart above. Delivery is free and payment is on delivery. The user can press Place order there.", { note_for_rider: v.note || "none", also_from_this_restaurant: shown });
      }
      case "orders": {
        if (!rawId) return say("The list of the user's orders, newest first. The account data above has them.", { showing: v.show ?? "all" });
        const o = await c.orders.track(userId, decodeURIComponent(rawId));
        const at = (d: string | Date) => new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
        return say(`The page of order ${o.id}. "This order" means this one.`, { ...o, placed_at: at(o.placed_at), expected_by: at(new Date(+new Date(o.placed_at) + o.eta_minutes * 60_000)), can_cancel: ["PLACED", "ACCEPTED"].includes(o.status) });
      }
      case "favourites": return say("The page of the user's favourite restaurants, newest first. They are listed above under Favourites.");
      case "account": return say("The account page: food rules, budget, delivery address, password and deleting the account.", { saved_addresses: (await c.accounts.addresses(userId)).map(({ id: _, ...a }: any) => a) });
      case "connect": return say("The page for connecting another AI agent (Cursor, Claude Code, Claude Desktop, others) to Twiggy over MCP. The user picks an agent, presses Connect, and copies the setup shown.",
        { connected_agents: (await c.accounts.listMcpTokens(userId)).map((t: any) => ({ name: t.label, last_used_at: t.last_used_at ?? "never" })) });
      default: return null;
    }
  } catch (e) {
    if (isDomainError(e) || e instanceof z.ZodError || e instanceof URIError) return null; // a page that does not exist, or is someone else's
    throw e;
  }
}
