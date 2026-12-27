import { DomainError, type Allergen, type Cart, type Diet, type Dish, type ErrorCode, type Profile, type Restaurant } from "./types";

export interface PolicyContext { city: string; diets: Diet[]; allergens: Set<Allergen> }
export interface Violation { code: ErrorCode; message: string }

/** Specification: one food-safety or availability rule. Add a rule by adding a class to the list below. */
export interface DishRule { check(dish: Dish, restaurant: Restaurant, ctx: PolicyContext): Violation | null }

export class AllergenRule implements DishRule {
  check(dish: Dish, _r: Restaurant, ctx: PolicyContext) {
    const hits = dish.allergens.filter((a) => ctx.allergens.has(a));
    return hits.length
      ? { code: "ALLERGEN_BLOCKED" as const, message: `${dish.name} contains ${hits.join(" and ").replaceAll("_", " ")}` }
      : null;
  }
}

const dietAllows: Record<Diet, (d: Dish) => boolean> = {
  nonveg: () => true,
  eggetarian: (d) => d.vegType !== "nonveg",
  veg: (d) => d.vegType === "veg",
  jain: (d) => d.vegType === "veg" && d.jainFriendly,
};
export class DietRule implements DishRule {
  check(dish: Dish, _r: Restaurant, ctx: PolicyContext) {
    const broken = ctx.diets.find((diet) => !dietAllows[diet](dish));
    return broken ? { code: "DIET_BLOCKED" as const, message: `${dish.name} does not fit a ${broken} diet` } : null;
  }
}
export class OpenRestaurantRule implements DishRule {
  check(_d: Dish, r: Restaurant) {
    return r.isOpen ? null : { code: "RESTAURANT_CLOSED" as const, message: `${r.name} is closed and cannot take orders` };
  }
}
export class DeliveryAreaRule implements DishRule {
  check(_d: Dish, r: Restaurant, ctx: PolicyContext) {
    return r.city === ctx.city ? null
      : { code: "OUT_OF_AREA" as const, message: `${r.name} is in ${r.city} and does not deliver to ${ctx.city}` };
  }
}

export class DishPolicy {
  constructor(private readonly rules: DishRule[]) {}
  check(dish: Dish, restaurant: Restaurant, ctx: PolicyContext): Violation[] {
    return this.rules.flatMap((r) => r.check(dish, restaurant, ctx) ?? []);
  }
  assert(dish: Dish, restaurant: Restaurant, ctx: PolicyContext) {
    const v = this.check(dish, restaurant, ctx);
    if (v.length) throw new DomainError(v[0].code, v.map((x) => x.message).join("; "), { dish_id: dish.id, violations: v });
  }
}

export const foodSafetyRules: DishRule[] = [new AllergenRule(), new DietRule()];
export const orderingRules: DishRule[] = [...foodSafetyRules, new OpenRestaurantRule(), new DeliveryAreaRule()];

/** Extras (from the chat or the cart) are added to the profile. Nothing can take a restriction away. */
export function policyContext(
  p: Profile, ...extras: { allergens?: Allergen[]; diet?: Diet | null }[]
): PolicyContext {
  return {
    city: p.city,
    diets: [p.diet, ...extras.flatMap((e) => (e.diet ? [e.diet] : []))],
    allergens: new Set([...p.allergens, ...extras.flatMap((e) => e.allergens ?? [])]),
  };
}
export const cartContext = (p: Profile, c: Cart) => policyContext(p, { allergens: c.extraAllergens, diet: c.extraDiet });

export const cartTotal = (c: Pick<Cart, "lines">) => c.lines.reduce((s, l) => s + l.dish.price * l.quantity, 0);
export const SECOND_CONFIRMATION_ABOVE = 2000;
