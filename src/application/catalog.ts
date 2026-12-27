import { z } from "zod";
import { distanceKm, etaMinutes } from "@/domain/eta";
import { normaliseAllergen, parseConstraints } from "@/domain/language";
import { SIZE } from "@/domain/menu";
import { DishPolicy, foodSafetyRules, orderingRules, policyContext } from "@/domain/policy";
import { DomainError, type Allergen, type Diet, type Dish, type Profile, type Restaurant } from "@/domain/types";
import type { Database } from "@/infrastructure/db";
import { catalogRepo, profileRepo } from "@/infrastructure/repositories";

export interface SearchInput {
  query?: string; cuisine?: string; veg_only?: boolean; max_price?: number; min_rating?: number; max_eta_minutes?: number;
  min_spice?: number; max_spice?: number; exclude_allergens?: Allergen[]; diet?: Diet; limit?: number;
}
export interface BrowseInput {
  q?: string; cuisine?: string; veg?: boolean; spicy?: boolean; open?: boolean; favourites?: boolean;
  min_rating?: number; max_price?: number; max_eta?: number; sort?: "rating" | "time" | "price";
}
const flag = z.literal("1").optional().transform(Boolean), num = z.coerce.number().min(0).optional();
/** The filters in the home page's address. */
export const browseSchema = z.object({
  q: z.string().max(100).optional(), cuisine: z.string().max(40).optional(), veg: flag, spicy: flag, open: flag, favourites: flag,
  min_rating: num, max_price: num, max_eta: num, sort: z.enum(["rating", "time", "price"]).optional().catch(undefined),
});
type Sortable = { rating: number; eta: number; price: number };
const STOP = new Set("a an and the for of with some any me my i want get order food please dish dishes something from in to restaurant near on eat meal".split(" "));
const SWEET = /custard|jamun|brownie|rasmalai|chikki/i;
/** What people usually eat when. Used for the picks on the home page. */
const MEALS: { until: number; name: string; dishes: RegExp }[] = [
  { until: 5, name: "a late night", dishes: /roll|noodle|fried rice|brownie|pav bhaji|khichdi/i },
  { until: 11, name: "breakfast", dishes: /idli|vada$|dosa|upma|paratha|custard/i },
  { until: 16, name: "lunch", dishes: /thali|biryani|rice|bowl|salad|khichdi|dal|bhature|curry/i },
  { until: 19, name: "a snack", dishes: /puri|chaat|vada pav|dabeli|pav bhaji|roll|brownie|chikki|jamun/i },
  { until: 24, name: "dinner", dishes: /biryani|butter|paneer|rogan|chettinad|masala$|curry|noodle|kung|manchurian|makhani/i },
];
const km = (a: Profile, b: Restaurant) => Math.round(distanceKm(a, b) * 10) / 10;
const LIGHT = /salad|idli|khichdi|sprouts|upma/i;

const stem = (w: string) => (w.length > 3 && w.endsWith("ies") ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
export const tokens = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !STOP.has(w)).map(stem);
const tags = (d: Dish) => [SWEET.test(d.name) ? "dessert sweet mithai" : "", LIGHT.test(d.name) ? "light healthy" : "", d.spiceLevel >= 3 ? "spicy" : ""].join(" ");

/** Words assistants put in a search that describe the meal or the eater, not the dish. */
const GENERIC = new Set("breakfast brunch lunch dinner supper snack snacks veg vegetarian veggie jain eggetarian free no without allergy cheap quick fast best good nice tasty option options anything today tonight now safe".split(" ").map(stem));
/** If the words match nothing as written, reads "vegetarian dinner" or "jain, gluten free" as limits instead of dish names. */
function readQuery(all: Entry[], query: string) {
  const words = tokens(query), { allergens } = parseConstraints(query);
  const asWritten = matchText(all, words);
  if (asWritten.length) return { matches: asWritten, allergens, diet: null };
  const limits = allergens.length ? new Set(tokens(query).filter((w) => normaliseAllergen(w))) : new Set<string>();
  const rest = words.filter((w) => !GENERIC.has(w) && !limits.has(w));
  if (rest.length === words.length) return { matches: asWritten, allergens, diet: null };
  const diet: Diet | null = words.includes("jain") ? "jain" : words.includes("eggetarian") ? "eggetarian" : words.some((w) => ["veg", "vegetarian", "veggie"].includes(w)) ? "veg" : null;
  return { matches: matchText(all, rest), allergens, diet };
}

type Entry = { dish: Dish; restaurant: Restaurant };
/**
 * Tries the dish name, then dish plus cuisine, then a named restaurant. Restaurant names contain food words
 * ("Biryani Express"), so they only count when the whole name was asked for.
 */
export function matchText(all: Entry[], wanted: string[]): Entry[] {
  if (!wanted.length) return all;
  const has = (text: string, words: string[]) => { const hay = new Set(tokens(text)); return words.every((w) => hay.has(w)); };
  const byDish = all.filter((x) => has(`${x.dish.name} ${tags(x.dish)}`, wanted));
  if (byDish.length) return byDish;
  const byCuisine = all.filter((x) => has(`${x.dish.name} ${tags(x.dish)} ${x.restaurant.cuisine}`, wanted));
  if (byCuisine.length) return byCuisine;
  return all.filter(({ dish, restaurant }) => {
    const name = tokens(restaurant.name);
    if (!name.every((w) => /^\d+$/.test(w) || wanted.includes(w))) return false;
    return has(`${dish.name} ${tags(dish)}`, wanted.filter((w) => !name.includes(w)));
  });
}

export const summarise = (r: Restaurant) => `${r.cuisine} restaurant in ${r.city}`;
export const dishView = (d: Dish) => ({
  dish_id: d.id, name: d.name, veg_type: d.vegType, jain_friendly: d.jainFriendly, spice_level: d.spiceLevel,
  allergens: d.allergens as string[], price: d.price, prep_minutes: d.prepMinutes, rating: d.rating,
});

export class Catalog {
  private readonly safety = new DishPolicy(foodSafetyRules);
  private readonly ordering = new DishPolicy(orderingRules);
  constructor(private readonly db: Database) {}

  async search(userId: string, input: SearchInput) {
    const profile = await profileRepo.get(this.db, userId);
    const all = await catalogRepo.byCity(this.db, profile.city);
    const asked = readQuery(all, input.query ?? "");
    const ctx = policyContext(profile, { allergens: [...(input.exclude_allergens ?? []), ...asked.allergens], diet: input.diet }, { diet: asked.diet ?? (input.veg_only ? "veg" : null) });
    const maxPrice = input.max_price ?? profile.budget;
    const cuisine = input.cuisine?.trim().toLowerCase();

    const matches = asked.matches.filter((x) => (!cuisine || x.restaurant.cuisine.toLowerCase().includes(cuisine))
      && x.dish.spiceLevel >= (input.min_spice ?? 0) && x.dish.spiceLevel <= (input.max_spice ?? 5));

    const blocked = new Map<string, number>(), closed = new Set<string>();
    let overPrice = 0, tooSlow = 0, lowRated = 0;
    const groups = new Map<string, { restaurant: Restaurant; dishes: Dish[] }>();
    for (const { dish, restaurant } of matches) {
      const violations = this.safety.check(dish, restaurant, ctx);
      if (violations.length) { const m = violations[0].message.replace(/ \((?:Combo|Large|Regular|Special)\)/, ""); blocked.set(m, (blocked.get(m) ?? 0) + 1); continue; }
      if (!restaurant.isOpen) { closed.add(restaurant.name); continue; }
      if (restaurant.rating < (input.min_rating ?? 0)) { lowRated++; continue; }
      if (dish.price > maxPrice) { overPrice++; continue; }
      if (input.max_eta_minutes && etaMinutes([dish.prepMinutes], restaurant, profile) > input.max_eta_minutes) { tooSlow++; continue; }
      const g = groups.get(restaurant.id) ?? { restaurant, dishes: [] };
      g.dishes.push(dish); groups.set(restaurant.id, g);
    }
    const best = (g: { dishes: Dish[] }) => Math.max(...g.dishes.map((d) => d.rating));
    const ranked = [...groups.values()].sort((a, b) => best(b) + b.restaurant.rating - best(a) - a.restaurant.rating);
    const restaurants = ranked.slice(0, input.limit ?? 5).map(({ restaurant: r, dishes }) => ({
      restaurant_id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, summary: summarise(r), rating: r.rating, price_band: r.priceBand,
      is_open: r.isOpen, open_hours: r.openHours,
      eta_minutes: etaMinutes([Math.min(...dishes.map((d) => d.prepMinutes))], r, profile),
      matching_dishes: dishes.sort((a, b) => b.rating - a.rating || a.price - b.price).slice(0, 5)
        .map((d) => ({ ...dishView(d), eta_minutes: etaMinutes([d.prepMinutes], r, profile) })),
    }));
    return {
      total_restaurants: groups.size, restaurants,
      applied: { city: profile.city, max_price_per_dish: maxPrice, diets: [...new Set(ctx.diets)], excluded_allergens: [...ctx.allergens] as string[] },
      left_out: {
        unsafe_for_user: [...blocked].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([reason, count]) => ({ reason, count })),
        closed_restaurants: [...closed], over_price: overPrice, too_slow: tooSlow, low_rated: lowRated,
      },
      note: restaurants.length ? null : this.explainEmpty(profile, matches.length, input),
    };
  }
  /** The browse pages: every restaurant in the city, closed ones last, counting only dishes this user can eat. */
  async browse(userId: string, f: BrowseInput) {
    const [profile, favs] = await Promise.all([profileRepo.get(this.db, userId), this.favouriteIds(userId)]);
    const all = await catalogRepo.byCity(this.db, profile.city);
    const ctx = policyContext(profile, { diet: f.veg ? "veg" : null });
    const wanted = tokens(f.q ?? ""), cuisine = f.cuisine?.toLowerCase();
    // While typing, the last word is usually unfinished. Dish names still come first, then cuisines, then restaurants.
    let hits = matchText(all, wanted);
    const prefixed = (text: (x: Entry) => string) => all.filter((x) => {
      const hay = tokens(text(x));
      return wanted.every((w, i) => hay.some((h) => (i === wanted.length - 1 ? h.startsWith(w) : h === w)));
    });
    for (const text of [(x: Entry) => x.dish.name, (x: Entry) => `${x.dish.name} ${x.restaurant.cuisine}`, (x: Entry) => x.restaurant.name])
      if (!hits.length) hits = prefixed(text);
    const groups = new Map<string, { r: Restaurant; dishes: Dish[] }>(), dishes: { dish: Dish; r: Restaurant; eta: number }[] = [];
    let hidden = 0;
    for (const { dish, restaurant: r } of hits) {
      if (cuisine && r.cuisine.toLowerCase() !== cuisine) continue;
      if (f.favourites && !favs.has(r.id)) continue;
      if (r.rating < (f.min_rating ?? 0) || (f.open && !r.isOpen)) continue;
      const eta = etaMinutes([dish.prepMinutes], r, profile);
      if (dish.price > (f.max_price ?? Infinity) || eta > (f.max_eta ?? Infinity) || (f.spicy && dish.spiceLevel < 3)) continue;
      if (this.safety.check(dish, r, ctx).length) { hidden++; continue; }
      const g = groups.get(r.id) ?? { r, dishes: [] };
      g.dishes.push(dish); groups.set(r.id, g);
      if (r.isOpen) dishes.push({ dish, r, eta });
    }
    const card = ({ r, dishes: d }: { r: Restaurant; dishes: Dish[] }) => {
      const top = [...d].sort((a, b) => b.rating - a.rating);
      return {
        restaurant_id: r.id, name: r.name, cuisine: r.cuisine, rating: r.rating, is_open: r.isOpen, open_hours: r.openHours, favourite: favs.has(r.id), distance_km: km(profile, r),
        eta_minutes: etaMinutes([Math.min(...d.map((x) => x.prepMinutes))], r, profile), from_price: Math.min(...d.map((x) => x.price)),
        dish_count: d.length, top_dishes: [...new Set(top.map((x) => x.name.replace(SIZE, "")))].slice(0, 3),
      };
    };
    const by = {
      rating: (a: Sortable, b: Sortable) => b.rating - a.rating || a.eta - b.eta,
      time: (a: Sortable, b: Sortable) => a.eta - b.eta || b.rating - a.rating,
      price: (a: Sortable, b: Sortable) => a.price - b.price || b.rating - a.rating,
    }[f.sort ?? "rating"];
    const restaurants = [...groups.values()].map(card).sort((a, b) => Number(b.is_open) - Number(a.is_open)
      || by({ rating: a.rating, eta: a.eta_minutes, price: a.from_price }, { rating: b.rating, eta: b.eta_minutes, price: b.from_price }));
    return {
      restaurants, hidden_dishes: hidden,
      dishes: wanted.length ? dishes.sort((a, b) => by({ rating: a.dish.rating, eta: a.eta, price: a.dish.price }, { rating: b.dish.rating, eta: b.eta, price: b.dish.price }))
        .slice(0, 12).map(({ dish, r, eta }) => ({ ...dishView(dish), eta_minutes: eta, restaurant_id: r.id, restaurant_name: r.name })) : [],
    };
  }
  /** What the search box offers while someone types. Only dishes this user can order right now. */
  async suggest(userId: string, q: string) {
    const wanted = tokens(q);
    if (!wanted.length) return { dishes: [], restaurants: [] };
    const profile = await profileRepo.get(this.db, userId), all = await catalogRepo.byCity(this.db, profile.city), ctx = policyContext(profile);
    const fits = (text: string) => { const hay = tokens(text); return wanted.every((w, i) => hay.some((h) => (i === wanted.length - 1 ? h.startsWith(w) : h === w))); };
    const dishes = new Map<string, { name: string; veg_type: string; from_price: number; places: Set<string> }>(), restaurants = new Map<string, { restaurant_id: string; name: string; cuisine: string; is_open: boolean }>();
    for (const { dish, restaurant: r } of all) {
      if (fits(r.name)) restaurants.set(r.id, { restaurant_id: r.id, name: r.name, cuisine: r.cuisine, is_open: r.isOpen });
      const name = dish.name.replace(SIZE, "");
      if (!fits(name) || this.ordering.check(dish, r, ctx).length) continue;
      const d = dishes.get(name) ?? { name, veg_type: dish.vegType, from_price: dish.price, places: new Set<string>() };
      d.from_price = Math.min(d.from_price, dish.price); d.places.add(r.id); dishes.set(name, d);
    }
    return {
      dishes: [...dishes.values()].sort((a, b) => b.places.size - a.places.size || a.name.localeCompare(b.name)).slice(0, 5).map((d) => ({ ...d, places: d.places.size })),
      restaurants: [...restaurants.values()].sort((a, b) => Number(b.is_open) - Number(a.is_open) || a.name.localeCompare(b.name)).slice(0, 4),
    };
  }
  /** The best-rated safe dishes for this hour within the usual budget, one per dish name, spread over restaurants. */
  async picks(userId: string, hour: number) {
    const profile = await profileRepo.get(this.db, userId), ctx = policyContext(profile), meal = MEALS.find((m) => hour < m.until) ?? MEALS[0];
    const fine = (await catalogRepo.byCity(this.db, profile.city)).filter(({ dish, restaurant }) => dish.price <= profile.budget && !this.ordering.check(dish, restaurant, ctx).length)
      .sort((a, b) => b.dish.rating - a.dish.rating || a.dish.price - b.dish.price);
    const names = new Set<string>(), used = new Map<string, number>(), out: Entry[] = [];
    for (const x of fine) {
      const name = x.dish.name.replace(SIZE, "");
      if (out.length === 10 || !meal.dishes.test(name) || names.has(name) || (used.get(x.restaurant.id) ?? 0) >= 2) continue;
      names.add(name); used.set(x.restaurant.id, (used.get(x.restaurant.id) ?? 0) + 1); out.push(x);
    }
    return { meal: meal.name, dishes: out.map(({ dish, restaurant: r }) => ({ ...dishView(dish), eta_minutes: etaMinutes([dish.prepMinutes], r, profile), restaurant_id: r.id, restaurant_name: r.name })) };
  }
  private async favouriteIds(userId: string) {
    return new Set((await this.db.query("SELECT restaurant_id FROM favourites WHERE user_id=$1", [userId])).map((x) => x.restaurant_id as string));
  }
  async setFavourite(userId: string, rawId: string, on: boolean) {
    const restaurantId = rawId.trim().toUpperCase();
    if (!(await this.db.query("SELECT 1 FROM restaurants WHERE id=$1", [restaurantId])).length) throw new DomainError("NOT_FOUND", `No restaurant has the id ${restaurantId}`);
    await this.db.query(on ? "INSERT INTO favourites (user_id,restaurant_id) VALUES ($1,$2) ON CONFLICT DO NOTHING" : "DELETE FROM favourites WHERE user_id=$1 AND restaurant_id=$2", [userId, restaurantId]);
  }
  async favourites(userId: string) {
    return (await this.db.query("SELECT r.id restaurant_id,r.name,r.city,r.cuisine,r.is_open FROM favourites f JOIN restaurants r ON r.id=f.restaurant_id WHERE f.user_id=$1 ORDER BY f.added_at DESC LIMIT 50", [userId])) as { restaurant_id: string; name: string; city: string; cuisine: string; is_open: boolean }[];
  }
  async isFavourite(userId: string, restaurantId: string) { return (await this.favouriteIds(userId)).has(restaurantId.toUpperCase()); }

  private explainEmpty(p: Profile, matched: number, input: SearchInput) {
    return matched
      ? "Dishes matched the words but none passed the limits. See left_out. Tell the user why; never drop an allergy or diet limit."
      : `Nothing in ${p.city} matches "${input.query ?? input.cuisine ?? ""}". Tell the user it was not found before suggesting something else.`;
  }

  /** All dishes are listed, with the ones this user cannot order marked, so an assistant can explain why. */
  async menu(userId: string, restaurantId: string) {
    const [profile, found] = await Promise.all([profileRepo.get(this.db, userId), catalogRepo.menu(this.db, restaurantId.trim().toUpperCase())]);
    if (!found) throw new DomainError("NOT_FOUND", `No restaurant has the id ${restaurantId}`);
    const { restaurant: r, dishes } = found, ctx = policyContext(profile);
    return {
      restaurant_id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, summary: summarise(r), rating: r.rating,
      is_open: r.isOpen, open_hours: r.openHours, distance_km: km(profile, r),
      dishes: dishes.map((d) => {
        const v = this.ordering.check(d, r, ctx);
        return { ...dishView(d), eta_minutes: etaMinutes([d.prepMinutes], r, profile), orderable: !v.length, blocked_reason: v.map((x) => x.message).join("; ") || null };
      }).sort((a, b) => Number(b.orderable) - Number(a.orderable)),
    };
  }
}
