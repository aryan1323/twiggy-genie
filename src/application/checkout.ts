import { etaMinutes } from "@/domain/eta";
import { cartContext, cartTotal, DishPolicy, orderingRules, SECOND_CONFIRMATION_ABOVE } from "@/domain/policy";
import type { Order } from "@/domain/order";
import { DomainError, type Cart, type Profile } from "@/domain/types";
import { newOrderId } from "@/infrastructure/crypto";
import type { Database } from "@/infrastructure/db";
import type { OrderSignals } from "@/infrastructure/events";
import { cartRepo, confirmationRepo, groupRepo, orderRepo, profileRepo } from "@/infrastructure/repositories";
import { cartView } from "./carts";

export type PlaceResult =
  | { outcome: "placed"; order: Order }
  | { outcome: "second_confirmation"; confirmation_id: string; expires_at: string; total: number };

export interface CheckoutOptions { confirmationTtlSeconds: number; stageSeconds: number }
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Every lock is taken in the same order: cart, confirmation, profile, dishes. That is what prevents deadlocks. */
export class Checkout {
  private readonly policy = new DishPolicy(orderingRules);
  constructor(private readonly db: Database, private readonly signals: OrderSignals, private readonly opts: CheckoutOptions) {}

  private assertCart(cart: Cart, profile: Profile) {
    if (!cart.restaurant) throw new DomainError("CART_EMPTY", "The cart is empty");
    const ctx = cartContext(profile, cart);
    for (const line of cart.lines) this.policy.assert(line.dish, cart.restaurant, ctx);
  }

  async preview(userId: string, maxTotal?: number) {
    return this.db.transaction(async (tx) => {
      await cartRepo.lock(tx, userId);
      const profile = await profileRepo.get(tx, userId, true);
      const cart = await cartRepo.get(tx, userId, true);
      this.assertCart(cart, profile);
      const total = cartTotal(cart);
      if (maxTotal !== undefined && total > maxTotal)
        throw new DomainError("OVER_LIMIT", `The total is ₹${total}, above the ₹${maxTotal} limit. Remove something or ask the user.`, { total, max_total: maxTotal });
      const c = await confirmationRepo.create(tx, userId, cart, total, 1, this.opts.confirmationTtlSeconds);
      return {
        confirmation_id: c.id, expires_at: c.expiresAt.toISOString(), ...cartView(cart, profile), address: profile.address,
        over_budget: total > profile.budget, budget: profile.budget,
        needs_second_confirmation: total > SECOND_CONFIRMATION_ABOVE,
        next_step: "Show this to the user and wait for a clear yes before calling place_order.",
      };
    });
  }

  async place(userId: string, confirmationId: string, note = ""): Promise<PlaceResult> {
    if (!UUID.test(confirmationId)) throw new DomainError("CONFIRMATION_INVALID", "That confirmation id is not valid. Call preview_order first.");
    const orderId = newOrderId();
    const result = await this.db.transaction(async (tx): Promise<PlaceResult> => {
      await cartRepo.lock(tx, userId);
      const conf = await confirmationRepo.lock(tx, confirmationId, userId); // another user's id looks like no id at all
      if (!conf) throw new DomainError("CONFIRMATION_INVALID", "That confirmation id is not valid. Call preview_order first.");
      if (conf.usedAt) {
        const order = await orderRepo.load(tx, "confirmation_id", conf.id, userId);
        if (order?.id === orderId) return { outcome: "placed", order }; // our own commit, whose reply was lost
        if (order) throw new DomainError("ALREADY_PLACED", `This was already ordered as ${order.id}. No second order was placed.`, { order_id: order.id });
        throw new DomainError("CONFIRMATION_USED", "That confirmation id was already used. Call preview_order again.");
      }
      if (conf.expired) throw new DomainError("CONFIRMATION_EXPIRED", "That confirmation has expired. Call preview_order again.");

      const profile = await profileRepo.get(tx, userId, true);
      const cart = await cartRepo.get(tx, userId, true);
      if (conf.cartVersion !== cart.version) throw new DomainError("CART_CHANGED", "The cart changed after the preview. Call preview_order again.");
      this.assertCart(cart, profile);
      const total = cartTotal(cart);
      if (total !== conf.total) throw new DomainError("PRICE_CHANGED", `The total is now ₹${total}, not ₹${conf.total}. Call preview_order again.`);

      await confirmationRepo.use(tx, conf.id);
      if (total > SECOND_CONFIRMATION_ABOVE && conf.stage === 1) {
        // Returned rather than thrown: the first id must stay used, so this has to commit.
        const c = await confirmationRepo.create(tx, userId, cart, total, 2, this.opts.confirmationTtlSeconds);
        return { outcome: "second_confirmation", confirmation_id: c.id, expires_at: c.expiresAt.toISOString(), total };
      }
      await orderRepo.create(tx, {
        id: orderId, userId, confirmationId: conf.id, cart, total, address: profile.address, note, stageSeconds: this.opts.stageSeconds,
        eta: etaMinutes(cart.lines.map((l) => l.dish.prepMinutes), cart.restaurant!, profile),
      });
      await groupRepo.ordered(tx, userId, cart.restaurant!.id, orderId);
      await cartRepo.clear(tx, cart.id); // bumps the version, so other open previews of this cart die too
      return { outcome: "placed", order: (await orderRepo.load(tx, "id", orderId, userId))! };
    });
    if (result.outcome === "placed") this.signals.notify(userId); // only after the commit
    return result;
  }
}
