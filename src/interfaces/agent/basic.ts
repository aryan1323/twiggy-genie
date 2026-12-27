import type { SpokenConstraints } from "@/domain/language";
import type { CartView } from "@/application/carts";
import type { GenieTools, ToolResult } from "./tools";

/**
 * A small rule-based agent. It runs when no model is configured, and when the model is down,
 * so ordering still works. It understands common requests only.
 */
const NUM: Record<string, number> = { one: 1, a: 1, an: 1, two: 2, do: 2, three: 3, teen: 3, four: 4, five: 5, six: 6, ten: 10, ek: 1 };
const DISH_WORDS = `aloo paratha bhel puri butter chicken chettinad kathi roll chilli paneer chocolate brownie chole bhature crab masala dabeli dal makhani egg biryani
 fried rice fish fry fruit custard grilled bowl gulab jamun hyderabadi idli sambar jeera kadai kung pao lemon dosa medu vada millet khichdi mutton mysore salad pani pav bhaji
 peanut chikki prawn curry quinoa rasmalai rava upma rogan josh schezwan sprouts chaat tikka hakka noodle manchurian thali dessert light`.split(/\s+/);
const CUISINES = ["south indian", "north indian", "chinese", "street food", "seafood", "healthy"];
const stem = (w: string) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);
const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const itemList = (c: CartView) => c.items.map((i) => `${i.quantity} × ${i.name}`).join(", ");

export function readRequest(text: string) {
  // Allergy phrases are handled by parseConstraints; remove them so "no peanuts" is not read as a craving.
  const t = text.toLowerCase().replace(/\b(?:no|without|allergic to|allergy to|avoid|bina)\s+[a-z ]+?(?=,|\.|$| under| below| in | and i| please)/g, " ").replace(/\b\w+[ -]free\b/g, " ");
  const words = t.split(/[^a-z0-9]+/).filter(Boolean).map(stem);
  const from = text.match(/\b(?:from|at)\s+((?:[A-Z][\w']*\s*)+\d*)/)?.[1]?.trim();
  const cuisine = CUISINES.find((c) => t.includes(c));
  const dishes = [...new Set(words.map((w) => (/^(sweet|mithai|meetha)$/.test(w) ? "dessert" : w)).filter((w) => DISH_WORDS.includes(w)))];
  const spicy = /\b(spicy|teekha|tikha|hot)\b/.test(t) && !/\b(less|not|non|no) (?:too )?spicy\b/.test(t);
  const veg = /\b(veg|vegetarian|veggie)\b/.test(t) && !/\bnon[ -]?veg/.test(t), jain = /\bjain\b/.test(t);
  const q = t.match(/\bfor (two|three|four|five|six|ten|\d{1,2})\b(?! ?(?:min|rs|rupee))/)?.[1] ?? t.match(/\b(\d{1,2}|two|three|four|five|six|ten)\s+(?!min|rs|rupee|people)[a-z]/)?.[1];
  const quantity = q ? (NUM[q] ?? Number(q)) : 1;
  return { from, cuisine, dishes, spicy, veg, jain, quantity, hasAnchor: !!(from || cuisine || dishes.length || spicy || jain || veg) };
}

export async function basicAgent(text: string, tools: GenieTools, cart: CartView, said: SpokenConstraints, favourites: { name: string }[] = []): Promise<string> {
  const t = text.toLowerCase();
  const failed = (r: ToolResult) => (r.ok ? "" : r.error.message + ".");
  const preview = async (lead: string) => {
    const p = await tools.call("preview_order", {});
    if (!p.ok) return `${lead} ${failed(p)}`.trim();
    const d = p.data;
    return `${lead} That's ${rupees(d.total)}, arriving in about ${d.eta_minutes} minutes.${d.warning ? " That is slower than you asked for." : ""}${
      d.over_budget ? ` It is over your usual ${rupees(d.budget)} budget.` : ""} Shall I place the order?`;
  };

  if (/\bcancel\b/.test(t) && /\border\b|^cancel( it)?\W*$/.test(t) && !cart.items.length) {
    const o = await tools.call("track_order");
    if (!o.ok) return failed(o);
    const r = await tools.call("cancel_order", { order_id: o.data.id });
    return r.ok ? `Order ${r.data.id} is cancelled.` : failed(r);
  }
  const stars = t.match(/\b(?:rate|rating|give)\b.*?\b([1-5])\b/)?.[1];
  if (stars) {
    const h = await tools.call("get_order_history", { status: "DELIVERED", limit: 1 });
    if (!h.ok || !h.data.orders.length) return "You have no delivered order to rate yet.";
    const r = await tools.call("rate_order", { order_id: h.data.orders[0].id, stars: Number(stars) });
    return r.ok ? `Saved ${stars} of 5 for ${r.data.restaurant_name}.` : failed(r);
  }
  if (/\b(order again|reorder|repeat|same (?:order|as last|again))\b/.test(t)) {
    const h = await tools.call("get_order_history", { limit: 1 });
    if (!h.ok || !h.data.orders.length) return "You have no past orders to repeat yet. What would you like?";
    if (cart.items.length) return `Your cart has ${itemList(cart)}. Empty it first if you want to repeat your last order instead. Shall I show the bill for what's there?`;
    const r = await tools.call("reorder", { order_id: h.data.orders[0].id });
    return r.ok ? preview(`Your last order again, from ${r.data.cart.restaurant.name}: ${itemList(r.data.cart)}.${r.data.skipped.length ? ` I left out ${r.data.skipped.map((s: any) => s.name).join(", ")}.` : ""}`) : failed(r);
  }
  if (/\bfavou?rites?\b/.test(t)) return favourites.length ? `Your favourites are ${favourites.map((f) => f.name).join(", ")}.` : "You have no favourites yet. Press the heart on a restaurant to save it.";
  if (/\b(spen[dt]|spending|kharch\w*)\b/.test(t) || /\b(last|past|previous|recent|my|history|pichl\w+)\b.*\borders?\b|\bwhat did i (?:order|eat|have)\b/.test(t) && !/\b(where|track|status|cancel)\b/.test(t)) {
    const days = /\bmonth\b/.test(t) ? 30 : /\bweek\b/.test(t) ? 7 : /\btoday\b/.test(t) ? 1 : undefined;
    const h = await tools.call("get_order_history", { days, limit: 3 });
    if (!h.ok) return failed(h);
    const { totals, orders, top_restaurants: top } = h.data;
    if (!totals.orders) return "I can't see any orders for that time.";
    return `You've placed ${totals.orders} ${totals.orders === 1 ? "order" : "orders"}${days ? ` in the last ${days === 1 ? "day" : `${days} days`}` : ""} and spent ${rupees(totals.spent)}. ${top[0] ? `Most were from ${top[0].name}. ` : ""}The latest was ${
      orders[0].items.map((i: any) => `${i.quantity} × ${i.name}`).join(", ")} from ${orders[0].restaurant_name}, ${orders[0].status.toLowerCase().replaceAll("_", " ")}.`;
  }
  if (/\b(track|where|status|kahan|kaha)\b/.test(t)) {
    const o = await tools.call("track_order");
    return o.ok ? `Your order from ${o.data.restaurant_name} is ${o.data.status.toLowerCase().replaceAll("_", " ")}.` : failed(o);
  }
  if (/^(no|nahi|nope|not now|cancel|cancel it)\W*$/.test(t)) return "Okay, nothing has been ordered. What would you like to change?";
  if (/\b(clear|empty)\b.*\bcart\b/.test(t)) {
    for (const i of cart.items) await tools.call("update_cart_item", { dish_id: i.dish_id, quantity: 0 });
    return "Your cart is empty. What are you in the mood for?";
  }
  const find = (words: string) => cart.items.find((i) => words.split(/[^a-z]+/).some((w) => w.length > 2 && i.name.toLowerCase().includes(stem(w))));

  const count = t.match(/\bmake (?:it|that|them) (\d{1,2}|[a-z]+)/)?.[1];
  if (count) {
    const n = NUM[count] ?? Number(count), last = cart.items.at(-1);
    if (!last) return "Your cart is empty, so I'm not sure what to change. Which dish would you like, and how many?";
    if (!n) return `How many ${last.name} would you like?`;
    const r = await tools.call("update_cart_item", { dish_id: last.dish_id, quantity: n });
    return r.ok ? preview(`Done, ${itemList(r.data)}.`) : failed(r);
  }
  const swap = t.match(/\b(?:swap|replace|change)\s+(?:the |my )?(.+?)\s+(?:for|with|to)\s+(.+)/);
  if (swap) {
    const old = find(swap[1]);
    if (!old) return cart.items.length ? `I can't see that in your cart. You have ${itemList(cart)}. Which one should I swap?` : "Your cart is empty. Which dish would you like?";
    const milder = /\b(less spicy|milder|not (?:so |too )?spicy)\b/.test(swap[2]);
    const want = readRequest(swap[2]);
    const m = await tools.call("get_menu", { restaurant_id: cart.restaurant!.restaurant_id });
    if (!m.ok) return failed(m);
    const base = (n: string) => n.replace(/ \((Combo|Large|Regular|Special)\)$/, "");
    const next = m.data.dishes.filter((d: any) => d.orderable && base(d.name) !== base(old.name) && !d.allergens.some((a: any) => said.allergens.includes(a))
      && (!said.diet || d.veg_type === "veg") && (!milder || d.spice_level < old.spice_level) && want.dishes.every((w) => d.name.toLowerCase().includes(w)))
      .sort((a: any, b: any) => b.rating - a.rating)[0];
    if (!next) return `${cart.restaurant!.name} has nothing else that fits. Shall I look at other restaurants?`;
    const added = await tools.call("add_to_cart", { dish_id: next.dish_id, quantity: old.quantity });
    if (!added.ok) return failed(added);
    await tools.call("update_cart_item", { dish_id: old.dish_id, quantity: 0 });
    return preview(`Swapped ${old.name} for ${next.name}, spice level ${next.spice_level} instead of ${old.spice_level}.`);
  }
  const drop = t.match(/\b(?:remove|delete|take out|hatao)\s+(?:the |my )?(.+)/);
  if (drop) {
    const item = find(drop[1]);
    if (!item) return cart.items.length ? `Which one should I remove? You have ${itemList(cart)}.` : "Your cart is already empty.";
    const r = await tools.call("update_cart_item", { dish_id: item.dish_id, quantity: 0 });
    return !r.ok ? failed(r) : r.data.items.length ? preview(`Removed ${item.name}.`) : `Removed ${item.name}. Your cart is empty now.`;
  }

  const want = readRequest(text);
  if (!want.hasAnchor) return "Happy to help. Do you want something specific, like a dosa or biryani, or shall I look for something spicy, light or sweet?";
  const base = { veg_only: want.veg || undefined, diet: want.jain ? "jain" : undefined, min_spice: want.spicy ? 3 : undefined, limit: 20 };
  const query = [want.from, ...want.dishes].filter(Boolean).join(" ") || undefined;
  const r = await tools.call("search_restaurants", { ...base, query, cuisine: want.cuisine });
  if (!r.ok) return failed(r);
  const flat = (x: any) => x.restaurants.flatMap((s: any) => s.matching_dishes.map((d: any) => ({ ...d, restaurant: s.name }))).sort((a: any, b: any) => b.rating - a.rating);
  const found = flat(r.data);
  const pick = found.find((d: any) => !said.maxTotal || d.price * want.quantity <= said.maxTotal);
  if (pick) {
    const other = cart.items.length > 0 && cart.restaurant?.name !== pick.restaurant;
    if (other) return `The best match is ${pick.name} from ${pick.restaurant}, but your cart has food from ${cart.restaurant!.name}, and an order can only come from one place. Shall I clear the cart first?`;
    const added = await tools.call("add_to_cart", { dish_id: pick.dish_id, quantity: want.quantity });
    return added.ok ? preview(`I picked ${want.quantity > 1 ? `${want.quantity} × ` : ""}${pick.name} from ${pick.restaurant}, rated ${pick.rating}.`) : failed(added);
  }

  const out = r.data.left_out, asked = query ?? want.cuisine ?? "that";
  const why = found.length ? `${want.quantity} of those would go over ${rupees(said.maxTotal!)}.`
    : out.unsafe_for_user.length ? `I can't order ${asked} for you: ${out.unsafe_for_user.slice(0, 2).map((u: any) => u.reason).join(", and ")}.`
    : out.closed_restaurants.length ? `${out.closed_restaurants.join(" and ")} is closed right now.`
    : out.over_price ? `I found ${asked}, but nothing within ${rupees(r.data.applied.max_price_per_dish)}.`
    : out.too_slow ? `I found ${asked}, but nothing that arrives that quickly.`
    : `I couldn't find ${asked} in ${r.data.applied.city}.`;
  const alt = await tools.call("search_restaurants", { ...base, limit: 10 });
  const names = alt.ok ? [...new Set(flat(alt.data).map((d: any) => `${d.name} from ${d.restaurant} (${rupees(d.price)})`))].slice(0, 3) : [];
  return names.length ? `${why} These would be safe for you instead: ${names.join(", ")}. Would you like one of them?` : `${why} Would you like to change something, such as the price?`;
}
