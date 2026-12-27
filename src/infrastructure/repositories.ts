import type { Allergen, Cart, Confirmation, Dish, Profile, Restaurant } from "@/domain/types";
import type { Order, OrderEvent, OrderStatus } from "@/domain/order";

/** Anything that can run SQL: the pool for reads, or a transaction. */
export interface Sql { query(sql: string, args?: unknown[]): Promise<any> }
const rows = async (q: Sql, sql: string, args: unknown[] = []): Promise<any[]> => {
  const r = await q.query(sql, args);
  return Array.isArray(r) ? r : r.rows;
};

const R = "r.id r_id,r.name r_name,r.city,r.cuisine,r.lat,r.lng,r.rating r_rating,r.open_hours,r.is_open,r.price_band";
const D = "d.id d_id,d.restaurant_id,d.name d_name,d.veg_type,d.jain_friendly,d.spice_level,d.allergens,d.price,d.prep_minutes,d.rating d_rating";
const round1 = (n: number) => Math.round(n * 10) / 10;
const toRestaurant = (x: any): Restaurant => ({
  id: x.r_id, name: x.r_name, city: x.city, cuisine: x.cuisine, lat: x.lat, lng: x.lng, rating: round1(x.r_rating),
  openHours: x.open_hours, isOpen: x.is_open, priceBand: x.price_band,
});
const toDish = (x: any): Dish => ({
  id: x.d_id, restaurantId: x.restaurant_id, name: x.d_name, vegType: x.veg_type, jainFriendly: x.jain_friendly,
  spiceLevel: x.spice_level, allergens: x.allergens, price: x.price, prepMinutes: x.prep_minutes, rating: round1(x.d_rating),
});

export const catalogRepo = {
  async byCity(q: Sql, city: string): Promise<{ dish: Dish; restaurant: Restaurant }[]> {
    return (await rows(q, `SELECT ${R},${D} FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.city=$1`, [city]))
      .map((x) => ({ dish: toDish(x), restaurant: toRestaurant(x) }));
  },
  async menu(q: Sql, restaurantId: string) {
    const x = await rows(q, `SELECT ${R},${D} FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.id=$1 ORDER BY d.id`, [restaurantId]);
    return x.length ? { restaurant: toRestaurant(x[0]), dishes: x.map(toDish) } : null;
  },
  async dish(q: Sql, dishId: string) {
    const [x] = await rows(q, `SELECT ${R},${D} FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE d.id=$1`, [dishId]);
    return x ? { dish: toDish(x), restaurant: toRestaurant(x) } : null;
  },
};

export const profileRepo = {
  async get(q: Sql, userId: string, lock = false): Promise<Profile> {
    const [x] = await rows(q, `SELECT * FROM profiles WHERE user_id=$1 ${lock ? "FOR SHARE" : ""}`, [userId]);
    if (!x) throw new Error("profile missing");
    return { userId, address: x.address, city: x.city, lat: x.lat, lng: x.lng, diet: x.diet, allergens: x.allergens, budget: x.budget };
  },
};

export const cartRepo = {
  /** Always the first lock taken in a transaction, so cart operations and checkout queue up behind each other. */
  async lock(tx: Sql, userId: string): Promise<Cart> {
    await tx.query("INSERT INTO carts (user_id) VALUES ($1) ON CONFLICT DO NOTHING", [userId]);
    await tx.query("SELECT 1 FROM carts WHERE user_id=$1 FOR UPDATE", [userId]);
    return this.get(tx, userId);
  },
  /** `lockCatalog` holds prices and opening status still until the transaction ends. */
  async get(q: Sql, userId: string, lockCatalog = false): Promise<Cart> {
    const [c] = await rows(q, "SELECT * FROM carts WHERE user_id=$1", [userId]);
    if (!c) return { id: "", version: 0, extraAllergens: [], extraDiet: null, lines: [], restaurant: null };
    const items = await rows(q,
      `SELECT ${R},${D},i.quantity FROM cart_items i JOIN dishes d ON d.id=i.dish_id JOIN restaurants r ON r.id=d.restaurant_id
       WHERE i.cart_id=$1 ORDER BY i.added_at ${lockCatalog ? "FOR SHARE OF d,r" : ""}`, [c.id]);
    return {
      id: c.id, version: c.version, extraAllergens: c.extra_allergens, extraDiet: c.extra_diet,
      lines: items.map((x) => ({ dish: toDish(x), quantity: x.quantity })), restaurant: items[0] ? toRestaurant(items[0]) : null,
    };
  },
  setItem: (tx: Sql, cartId: string, dishId: string, quantity: number) => quantity > 0
    ? tx.query(`INSERT INTO cart_items (cart_id,dish_id,quantity) VALUES ($1,$2,$3)
                ON CONFLICT (cart_id,dish_id) DO UPDATE SET quantity=$3`, [cartId, dishId, quantity])
    : tx.query("DELETE FROM cart_items WHERE cart_id=$1 AND dish_id=$2", [cartId, dishId]),
  tighten: (tx: Sql, cartId: string, allergens: Allergen[], diet: string | null) =>
    tx.query("UPDATE carts SET extra_allergens=$2, extra_diet=$3 WHERE id=$1", [cartId, allergens, diet]),
  /** Every change bumps the version, which cancels any preview the user has already seen. */
  bump: (tx: Sql, cartId: string) => tx.query("UPDATE carts SET version=version+1 WHERE id=$1", [cartId]),
  async clear(tx: Sql, cartId: string) {
    await tx.query("DELETE FROM cart_items WHERE cart_id=$1", [cartId]);
    await tx.query("UPDATE carts SET version=version+1, extra_allergens='{}', extra_diet=NULL WHERE id=$1", [cartId]);
  },
};

export const groupRepo = {
  setItem: (tx: Sql, guestId: string, dishId: string, quantity: number) => quantity > 0
    ? tx.query("INSERT INTO group_items (guest_id,dish_id,quantity) VALUES ($1,$2,$3) ON CONFLICT (guest_id,dish_id) DO UPDATE SET quantity=$3", [guestId, dishId, quantity])
    : tx.query("DELETE FROM group_items WHERE guest_id=$1 AND dish_id=$2", [guestId, dishId]),
  /** After any cart change: if the host took food out, friends' shares shrink to match, newest first. A cart from another restaurant ends the group. */
  async reconcile(tx: Sql, userId: string) {
    const [g] = await rows(tx, "SELECT id,restaurant_id FROM group_orders WHERE user_id=$1 AND status='open'", [userId]);
    if (!g) return;
    const cart = await rows(tx, "SELECT i.dish_id,i.quantity,d.restaurant_id FROM cart_items i JOIN carts c ON c.id=i.cart_id JOIN dishes d ON d.id=i.dish_id WHERE c.user_id=$1", [userId]);
    if (cart.length && cart[0].restaurant_id !== g.restaurant_id) { await tx.query("UPDATE group_orders SET status='closed' WHERE id=$1", [g.id]); return; }
    const left = new Map<string, number>(cart.map((i) => [i.dish_id, i.quantity]));
    for (const i of await rows(tx, "SELECT i.* FROM group_items i JOIN group_guests p ON p.id=i.guest_id WHERE p.group_id=$1 ORDER BY i.added_at", [g.id])) {
      const have = left.get(i.dish_id) ?? 0, keep = Math.min(i.quantity, have);
      left.set(i.dish_id, have - keep);
      if (keep !== i.quantity) await this.setItem(tx, i.guest_id, i.dish_id, keep);
    }
  },
  ordered: (tx: Sql, userId: string, restaurantId: string, orderId: string) =>
    tx.query("UPDATE group_orders SET status='ordered', order_id=$3 WHERE user_id=$1 AND restaurant_id=$2 AND status='open'", [userId, restaurantId, orderId]),
};

export const confirmationRepo = {
  async create(tx: Sql, userId: string, cart: Cart, total: number, stage: 1 | 2, ttlSeconds: number) {
    const [x] = await rows(tx, `INSERT INTO confirmations (user_id,cart_version,total,stage,expires_at)
      VALUES ($1,$2,$3,$4,clock_timestamp()+make_interval(secs=>$5)) RETURNING id,expires_at`, [userId, cart.version, total, stage, ttlSeconds]);
    return { id: x.id as string, expiresAt: x.expires_at as Date };
  },
  async lock(tx: Sql, id: string, userId: string): Promise<(Confirmation & { expired: boolean }) | null> {
    // clock_timestamp() is read after the lock is granted; now() would be the transaction's start.
    const [x] = await rows(tx, "SELECT * FROM confirmations WHERE id=$1 AND user_id=$2 FOR UPDATE", [id, userId]);
    if (!x) return null;
    const [{ expired }] = await rows(tx, "SELECT clock_timestamp() >= $1::timestamptz AS expired", [x.expires_at]);
    return { id, cartVersion: x.cart_version, total: x.total, stage: x.stage, expiresAt: x.expires_at, usedAt: x.used_at, expired };
  },
  use: (tx: Sql, id: string) => tx.query("UPDATE confirmations SET used_at=clock_timestamp() WHERE id=$1", [id]),
};

export const orderRepo = {
  async load(q: Sql, where: "id" | "confirmation_id", key: string, userId: string): Promise<Order | null> {
    return (await this.list(q, userId, `AND o.${where}=$2`, [key]))[0] ?? null;
  },
  async list(q: Sql, userId: string, extra = "", args: unknown[] = [], limit = 20): Promise<Order[]> {
    const x = await rows(q, `SELECT o.*,
        (SELECT json_agg(json_build_object('dish_id',dish_id,'name',name,'veg_type',veg_type,'price',price,'quantity',quantity) ORDER BY dish_id)
           FROM order_items WHERE order_id=o.id) items,
        (SELECT json_agg(json_build_object('status',status,'at',at) ORDER BY id) FROM order_events WHERE order_id=o.id) history
      FROM orders o WHERE o.user_id=$1 ${extra} ORDER BY o.placed_at DESC LIMIT ${Math.trunc(limit)}`, [userId, ...args]);
    return x.map((o) => ({
      id: o.id, status: o.status, restaurant_id: o.restaurant_id, restaurant_name: o.restaurant_name, address: o.address,
      total: o.total, eta_minutes: o.eta_minutes, placed_at: o.placed_at.toISOString(), stars: o.stars, note: o.note, items: o.items ?? [], history: o.history ?? [],
    }));
  },
  async create(tx: Sql, o: {
    id: string; userId: string; confirmationId: string; cart: Cart; total: number; eta: number; address: string; note: string; stageSeconds: number;
  }) {
    await tx.query(`INSERT INTO orders (id,user_id,confirmation_id,restaurant_id,restaurant_name,address,total,eta_minutes,note,status,next_transition_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'PLACED',clock_timestamp()+make_interval(secs=>$10))`,
      [o.id, o.userId, o.confirmationId, o.cart.restaurant!.id, o.cart.restaurant!.name, o.address, o.total, o.eta, o.note, o.stageSeconds]);
    await tx.query(`INSERT INTO order_items SELECT $1,* FROM unnest($2::text[],$3::text[],$4::text[],$5::int[],$6::int[])`,
      [o.id, o.cart.lines.map((l) => l.dish.id), o.cart.lines.map((l) => l.dish.name), o.cart.lines.map((l) => l.dish.vegType),
        o.cart.lines.map((l) => l.dish.price), o.cart.lines.map((l) => l.quantity)]);
    await this.appendEvent(tx, o.id, "PLACED");
  },
  appendEvent: (tx: Sql, orderId: string, status: OrderStatus) =>
    tx.query("INSERT INTO order_events (order_id,status) VALUES ($1,$2)", [orderId, status]),
  async eventsAfter(q: Sql, userId: string, afterId: number): Promise<OrderEvent[]> {
    return (await rows(q, `SELECT e.id,e.order_id,e.status,o.restaurant_name FROM order_events e JOIN orders o ON o.id=e.order_id
      WHERE o.user_id=$1 AND e.id>$2 ORDER BY e.id LIMIT 200`, [userId, afterId])).map((e) => ({ ...e, id: Number(e.id) }));
  },
  async lastEventId(q: Sql, userId: string): Promise<number> {
    const [x] = await rows(q, "SELECT max(e.id) id FROM order_events e JOIN orders o ON o.id=e.order_id WHERE o.user_id=$1", [userId]);
    return Number(x.id ?? 0);
  },
};
