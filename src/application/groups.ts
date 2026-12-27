import { randomBytes } from "node:crypto";
import { z } from "zod";
import { etaMinutes } from "@/domain/eta";
import { cartTotal, DishPolicy, orderingRules, policyContext } from "@/domain/policy";
import { ALLERGENS, DIETS, DomainError, type Allergen, type Diet } from "@/domain/types";
import { newToken, sha256 } from "@/infrastructure/crypto";
import type { Database } from "@/infrastructure/db";
import { cartRepo, catalogRepo, groupRepo, orderRepo, profileRepo } from "@/infrastructure/repositories";
import type { Carts } from "./carts";
import { dishView } from "./catalog";

export const guestSchema = z.object({
  name: z.string().trim().min(1, "Enter your name").max(24, "Use a shorter name").regex(/^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u, "Use only letters in your name"),
  diet: z.enum(DIETS), allergens: z.array(z.enum(ALLERGENS)).default([]),
});
const HOURS = 6, MAX_GUESTS = 20, MAX_EACH = 10;
interface Group { id: string; code: string; user_id: string; restaurant_id: string; status: "open" | "ordered" | "closed"; order_id: string | null }
interface Guest { id: string; name: string; diet: Diet; allergens: Allergen[] }
export interface Person { id: string; name: string; items: { dish_id: string; name: string; quantity: number }[] }

/**
 * Friends add dishes to the host's cart from a link, without an account. Everything still goes through that one cart,
 * so the host's food rules apply to every dish, a change cancels an open preview, and only the host can order.
 */
export class Groups {
  private readonly policy = new DishPolicy(orderingRules);
  constructor(private readonly db: Database, private readonly carts: Carts) {}

  /** Opens the host's group for one restaurant, or returns the one already open. */
  async start(userId: string, restaurantIdRaw: string) {
    const restaurantId = restaurantIdRaw.trim().toUpperCase();
    await this.db.transaction(async (tx) => {
      const cart = await cartRepo.lock(tx, userId), profile = await profileRepo.get(tx, userId), menu = await catalogRepo.menu(tx, restaurantId);
      if (!menu) throw new DomainError("NOT_FOUND", `No restaurant has the id ${restaurantIdRaw}`);
      const r = menu.restaurant;
      if (!r.isOpen) throw new DomainError("RESTAURANT_CLOSED", `${r.name} is closed and cannot take orders`);
      if (r.city !== profile.city) throw new DomainError("OUT_OF_AREA", `${r.name} does not deliver to ${profile.city}`);
      if (cart.restaurant && cart.restaurant.id !== r.id) throw new DomainError("RESTAURANT_CONFLICT", `Your cart has food from ${cart.restaurant.name}. Order or empty it first.`);
      await tx.query("UPDATE group_orders SET status='closed' WHERE user_id=$1 AND status='open' AND (restaurant_id<>$2 OR expires_at<now())", [userId, r.id]);
      await tx.query(`INSERT INTO group_orders (code,user_id,restaurant_id,expires_at) VALUES ($1,$2,$3,now()+make_interval(hours=>$4))
        ON CONFLICT (user_id) WHERE status='open' DO NOTHING`, [randomBytes(12).toString("base64url"), userId, r.id, HOURS]);
    });
    return (await this.mine(userId))!;
  }

  /** What the host sees beside the cart. */
  async mine(userId: string) {
    const [g] = await this.db.query("SELECT * FROM group_orders WHERE user_id=$1 AND status='open' AND expires_at>now()", [userId]) as Group[];
    return g ? { code: g.code, restaurant_id: g.restaurant_id, people: await this.people(g.id) } : null;
  }
  /** Stops the link. What friends added stays in the cart. */
  async stop(userId: string) { await this.db.query("UPDATE group_orders SET status='closed' WHERE user_id=$1 AND status='open'", [userId]); }

  async join(code: string, input: z.output<typeof guestSchema>) {
    const token = newToken();
    await this.db.transaction(async (tx) => {
      const g = await this.open(tx, code);
      if ((await tx.query("SELECT count(*)::int n FROM group_guests WHERE group_id=$1", [g.id])).rows[0].n >= MAX_GUESTS) throw new DomainError("QUANTITY_LIMIT", `This group is full. ${MAX_GUESTS} friends can join.`);
      await tx.query("INSERT INTO group_guests (group_id,hash,name,diet,allergens) VALUES ($1,$2,$3,$4,$5)", [g.id, sha256(token), input.name, input.diet, input.allergens]);
    });
    return token;
  }

  /** Sets how many of a dish this friend wants. 0 removes their share and leaves everyone else's. */
  async setItem(code: string, token: string | undefined, dishIdRaw: string, quantity: number) {
    const dishId = dishIdRaw.trim().toUpperCase(), g = await this.find(code), guest = await this.guest(g.id, token);
    if (!guest) throw new DomainError("NOT_FOUND", "Join the group first");
    await this.carts.edit(g.user_id, undefined, async (tx, cart, profile) => {
      await this.open(tx, code);
      const found = await catalogRepo.dish(tx, dishId);
      if (!found || found.restaurant.id !== g.restaurant_id) throw new DomainError("NOT_FOUND", "That dish is not on this menu");
      if (cart.restaurant && cart.restaurant.id !== g.restaurant_id) throw new DomainError("RESTAURANT_CONFLICT", "The host has started another order");
      const had = (await tx.query("SELECT quantity FROM group_items WHERE guest_id=$1 AND dish_id=$2", [guest.id, dishId])).rows[0]?.quantity ?? 0;
      if (quantity > had) this.policy.assert(found.dish, found.restaurant, policyContext(profile, { allergens: cart.extraAllergens, diet: cart.extraDiet }, guest));
      const total = (cart.lines.find((l) => l.dish.id === dishId)?.quantity ?? 0) + quantity - had;
      if (quantity > MAX_EACH || total > 50) throw new DomainError("QUANTITY_LIMIT", `You can add at most ${MAX_EACH} of one dish`);
      await cartRepo.setItem(tx, cart.id, dishId, Math.max(0, total));
      await groupRepo.setItem(tx, guest.id, dishId, quantity);
    });
  }

  /** The shared page. It never shows the host's address, email or food rules, only which dishes are off the table. */
  async view(code: string, token: string | undefined, viewerId: string | null) {
    const g = await this.find(code), [guest, people, [host], menu, profile, cart] = await Promise.all([
      this.guest(g.id, token), this.people(g.id), this.db.query("SELECT name FROM users WHERE id=$1", [g.user_id]),
      catalogRepo.menu(this.db, g.restaurant_id), profileRepo.get(this.db, g.user_id), cartRepo.get(this.db, g.user_id)]);
    const { restaurant: r, dishes } = menu!, ctx = policyContext(profile, { allergens: cart.extraAllergens, diet: cart.extraDiet }, ...(guest ? [guest] : []));
    const order = g.order_id ? await orderRepo.load(this.db, "id", g.order_id, g.user_id) : null, open = g.status === "open";
    return {
      status: g.status, host: String(host.name).split(" ")[0], is_host: viewerId === g.user_id, restaurant: { restaurant_id: r.id, name: r.name, cuisine: r.cuisine, rating: r.rating },
      you: guest && { id: guest.id, name: guest.name }, people, total: open && cart.restaurant?.id === r.id ? cartTotal(cart) : null,
      order: order && { status: order.status, eta_minutes: order.eta_minutes, placed_at: order.placed_at },
      dishes: open && guest ? dishes.filter((d) => !this.policy.check(d, r, ctx).length).map((d) => ({ ...dishView(d), eta_minutes: etaMinutes([d.prepMinutes], r, profile), orderable: true })) : [],
      hidden: open && guest ? dishes.filter((d) => this.policy.check(d, r, ctx).length).length : 0,
    };
  }

  private async people(groupId: string): Promise<Person[]> {
    return await this.db.query(`SELECT g.id,g.name,coalesce(json_agg(json_build_object('dish_id',d.id,'name',d.name,'quantity',i.quantity) ORDER BY i.added_at) FILTER (WHERE d.id IS NOT NULL),'[]') items
      FROM group_guests g LEFT JOIN group_items i ON i.guest_id=g.id LEFT JOIN dishes d ON d.id=i.dish_id WHERE g.group_id=$1 GROUP BY g.id ORDER BY g.joined_at`, [groupId]) as Person[];
  }
  private async guest(groupId: string, token: string | undefined): Promise<Guest | null> {
    return token ? ((await this.db.query("SELECT id,name,diet,allergens FROM group_guests WHERE group_id=$1 AND hash=$2", [groupId, sha256(token)]))[0] as Guest ?? null) : null;
  }
  private async find(code: string): Promise<Group> {
    const [g] = await this.db.query("SELECT id,code,user_id,restaurant_id,order_id,CASE WHEN status='open' AND expires_at<now() THEN 'closed' ELSE status END status FROM group_orders WHERE code=$1", [code]) as Group[];
    if (!g) throw new DomainError("NOT_FOUND", "This group link does not exist. Ask your friend for a new one.");
    return g;
  }
  /** Locked, so a friend cannot join or add while the host is ordering or stopping the link. */
  private async open(tx: any, code: string): Promise<Group> {
    const g = (await tx.query("SELECT * FROM group_orders WHERE code=$1 AND status='open' AND expires_at>now() FOR UPDATE", [code])).rows[0];
    if (!g) throw new DomainError("GROUP_CLOSED", "This group order is closed, so nothing more can be added");
    return g;
  }
}
export type GroupView = Awaited<ReturnType<Groups["view"]>>;
export type MyGroup = Awaited<ReturnType<Groups["mine"]>>;
