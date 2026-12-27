import { randomUUID } from "node:crypto";
import { etaMinutes } from "@/domain/eta";
import { cartContext, cartTotal, DishPolicy, orderingRules, policyContext } from "@/domain/policy";
import { DomainError, type Allergen, type Cart, type Diet, type Profile } from "@/domain/types";
import type { Database } from "@/infrastructure/db";
import { cartRepo, catalogRepo, groupRepo, orderRepo, profileRepo } from "@/infrastructure/repositories";
import { dishView } from "./catalog";

export function cartView(cart: Cart, profile: Profile) {
  return {
    restaurant: cart.restaurant && { restaurant_id: cart.restaurant.id, name: cart.restaurant.name },
    items: cart.lines.map((l) => ({ ...dishView(l.dish), quantity: l.quantity, line_total: l.dish.price * l.quantity })),
    total: cartTotal(cart),
    eta_minutes: cart.restaurant ? etaMinutes(cart.lines.map((l) => l.dish.prepMinutes), cart.restaurant, profile) : null,
    also_avoiding: [...cart.extraAllergens, ...(cart.extraDiet ? [`non-${cart.extraDiet}`] : [])] as string[],
  };
}
export type CartView = ReturnType<typeof cartView>;
const MAX_QTY = 50;

export class Carts {
  private readonly policy = new DishPolicy(orderingRules);
  constructor(private readonly db: Database) {}

  async view(userId: string) {
    const [cart, profile] = await Promise.all([cartRepo.get(this.db, userId), profileRepo.get(this.db, userId)]);
    return cartView(cart, profile);
  }

  /** Locks the cart, applies `change` once per key, and returns the new cart. */
  async edit(userId: string, key: string | undefined, change: (tx: any, cart: Cart, profile: Profile) => Promise<void>) {
    const once = key ?? randomUUID(); // chosen before any retry, so an unclear COMMIT cannot apply the change twice
    return this.db.transaction(async (tx) => {
      const cart = await cartRepo.lock(tx, userId);
      const profile = await profileRepo.get(tx, userId, true);
      const first = await tx.query("INSERT INTO idempotency_keys (user_id,key) VALUES ($1,$2) ON CONFLICT DO NOTHING", [userId, once]);
      if (first.rowCount) {
        await change(tx, cart, profile);
        await cartRepo.bump(tx, cart.id);
        await groupRepo.reconcile(tx, userId);
      }
      return cartView(await cartRepo.get(tx, userId), profile);
    });
  }

  async add(userId: string, input: {
    dish_id: string; quantity?: number; exclude_allergens?: Allergen[]; diet?: Diet; replace_cart?: boolean; idempotency_key?: string;
  }) {
    const dishId = input.dish_id.trim().toUpperCase(), quantity = input.quantity ?? 1;
    return this.edit(userId, input.idempotency_key, async (tx, cart, profile) => {
      const found = await catalogRepo.dish(tx, dishId);
      if (!found) throw new DomainError("NOT_FOUND", `No dish has the id ${input.dish_id}`);
      const ctx = policyContext(profile, { allergens: cart.extraAllergens, diet: cart.extraDiet }, { allergens: input.exclude_allergens, diet: input.diet });
      this.policy.assert(found.dish, found.restaurant, ctx);

      if (cart.restaurant && cart.restaurant.id !== found.restaurant.id) {
        if (!input.replace_cart) throw new DomainError("RESTAURANT_CONFLICT",
          `The cart has items from ${cart.restaurant.name}. An order can only come from one restaurant. Ask the user, then use replace_cart to start over with ${found.restaurant.name}.`);
        await tx.query("DELETE FROM cart_items WHERE cart_id=$1", [cart.id]);
        cart.lines = [];
      }
      const next = quantity + (cart.lines.find((l) => l.dish.id === dishId)?.quantity ?? 0);
      if (next > MAX_QTY) throw new DomainError("QUANTITY_LIMIT", `You can order at most ${MAX_QTY} of one dish`);
      await cartRepo.setItem(tx, cart.id, dishId, next);
      if (input.exclude_allergens?.length || input.diet) {
        await cartRepo.tighten(tx, cart.id, [...new Set([...cart.extraAllergens, ...(input.exclude_allergens ?? [])])],
          cart.extraDiet === "jain" ? "jain" : (input.diet ?? cart.extraDiet));
      }
    });
  }

  async clear(userId: string) {
    return this.edit(userId, undefined, (tx, cart) => cartRepo.clear(tx, cart.id));
  }

  /** Replaces the cart with a past order at today's prices. Dishes that are no longer allowed are left out and reported. */
  async reorder(userId: string, orderId: string, replace = true) {
    const order = await orderRepo.load(this.db, "id", orderId.trim().toUpperCase(), userId);
    if (!order) throw new DomainError("NOT_FOUND", `You have no order ${orderId}`);
    let skipped: { name: string; reason: string }[] = [];
    const cart = await this.edit(userId, undefined, async (tx, old, profile) => {
      skipped = [];
      if (!replace && old.lines.length) throw new DomainError("CART_NOT_EMPTY", `The cart already has food from ${old.restaurant!.name}. Ask the user before replacing it, then use replace_cart.`);
      await cartRepo.clear(tx, old.id);
      const ctx = policyContext(profile);
      for (const item of order.items) {
        const found = await catalogRepo.dish(tx, item.dish_id);
        const v = found ? this.policy.check(found.dish, found.restaurant, ctx) : [{ message: `${item.name} is no longer on the menu` }];
        if (v.length) skipped.push({ name: item.name, reason: v[0].message });
        else await cartRepo.setItem(tx, old.id, item.dish_id, item.quantity);
      }
      // Thrown inside the transaction, so the old cart comes back.
      if (skipped.length === order.items.length) throw new DomainError("NOTHING_TO_REORDER", `${skipped[0].reason}. Your cart is unchanged.`);
    });
    return { cart, skipped };
  }

  async setQuantity(userId: string, dishIdRaw: string, quantity: number) {
    const dishId = dishIdRaw.trim().toUpperCase();
    return this.edit(userId, undefined, async (tx, cart, profile) => {
      const line = cart.lines.find((l) => l.dish.id === dishId);
      if (!line) throw new DomainError("NOT_FOUND", `${dishId} is not in the cart. Use add_to_cart to add it.`);
      if (quantity > MAX_QTY) throw new DomainError("QUANTITY_LIMIT", `You can order at most ${MAX_QTY} of one dish`);
      if (quantity > line.quantity) this.policy.assert(line.dish, cart.restaurant!, cartContext(profile, cart));
      if (quantity === 0 && cart.lines.length === 1) await cartRepo.clear(tx, cart.id);
      else await cartRepo.setItem(tx, cart.id, dishId, quantity);
    });
  }
}
