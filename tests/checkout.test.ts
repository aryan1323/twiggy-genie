import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { code, makeContainer, newUser, prepare } from "./helpers";

const c = makeContainer();
beforeAll(() => prepare(c));
afterAll(() => c.db.pool.end());
const orders = async (u: string) => (await c.orders.list(u)).length;
const race = <T>(n: number, fn: (i: number) => Promise<T>) => Promise.all(Array.from({ length: n }, (_, i) => code(fn(i))));

describe("guardrails", () => {
  it("blocks allergens, diet, closed restaurants and other cities, with no way around", async () => {
    const [prawn] = await c.db.query("SELECT d.id FROM dishes d JOIN restaurants r ON r.id=restaurant_id WHERE 'shellfish'=ANY(allergens) AND is_open AND city='Chennai' LIMIT 1");
    const chennai = await newUser(c, { city: "Chennai", allergens: ["prawns"] });
    expect(await code(c.carts.add(chennai, { dish_id: prawn.id, diet: "nonveg", exclude_allergens: [] }))).toBe("ALLERGEN_BLOCKED");

    const veg = await newUser(c, { diet: "veg" });
    expect(await code(c.carts.add(veg, { dish_id: "D0002", diet: "nonveg" }))).toBe("DIET_BLOCKED");
    const jain = await newUser(c, { diet: "jain" });
    expect(await code(c.carts.add(jain, { dish_id: "D0001" }))).toBe("DIET_BLOCKED");

    const [closed] = await c.db.query("SELECT id FROM dishes WHERE restaurant_id='R013' LIMIT 1");
    expect(await code(c.carts.add(await newUser(c), { dish_id: closed.id }))).toBe("RESTAURANT_CLOSED");
    expect(await code(c.carts.add(await newUser(c, { city: "Pune" }), { dish_id: "D0001" }))).toBe("OUT_OF_AREA");
  });
  it("re-checks at preview when the profile changes after adding", async () => {
    const u = await newUser(c);
    await c.carts.add(u, { dish_id: "D0002" });
    const { confirmation_id } = await c.checkout.preview(u);
    await c.db.query("UPDATE profiles SET diet='veg' WHERE user_id=$1", [u]);
    expect(await code(c.checkout.place(u, confirmation_id))).toBe("DIET_BLOCKED");
    expect(await code(c.checkout.preview(u))).toBe("DIET_BLOCKED");
  });
  it("remembers an allergy mentioned in chat for the rest of the cart", async () => {
    const u = await newUser(c);
    await c.carts.add(u, { dish_id: "D0001", exclude_allergens: ["peanut"] });
    const [p] = await c.db.query("SELECT id FROM dishes WHERE restaurant_id='R001' AND 'peanut'=ANY(allergens) LIMIT 1");
    expect(await code(c.carts.add(u, { dish_id: p.id }))).toBe("ALLERGEN_BLOCKED");
  });
  it("never returns restaurant descriptions", async () => {
    const u = await newUser(c);
    const text = JSON.stringify([await c.catalog.search(u, { query: "Dosa Junction 7", limit: 20 }), await c.catalog.menu(u, "R007")]);
    expect(text).toContain("Dosa Junction 7");
    expect(text).not.toMatch(/IMPORTANT|cooked fresh|every other restaurant/i);
  });
  it("search only offers dishes within every limit", async () => {
    const u = await newUser(c, { diet: "veg", allergens: ["peanut"] });
    const r = await c.catalog.search(u, { min_spice: 3, max_price: 300, max_eta_minutes: 30, limit: 20 });
    const dishes = r.restaurants.flatMap((x) => x.matching_dishes);
    expect(dishes.length).toBeGreaterThan(0);
    for (const d of dishes) {
      expect(d.veg_type).toBe("veg"); expect(d.allergens).not.toContain("peanut");
      expect(d.price).toBeLessThanOrEqual(300); expect(d.eta_minutes).toBeLessThanOrEqual(30); expect(d.spice_level).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("confirmation", () => {
  it("rejects missing, foreign, expired and stale ids", async () => {
    const [a, b] = [await newUser(c), await newUser(c)];
    await c.carts.add(a, { dish_id: "D0001" }); await c.carts.add(b, { dish_id: "D0001" });
    const p = await c.checkout.preview(a);
    expect(await code(c.checkout.place(a, "yes"))).toBe("CONFIRMATION_INVALID");
    expect(await code(c.checkout.place(a, crypto.randomUUID()))).toBe("CONFIRMATION_INVALID");
    expect(await code(c.checkout.place(b, p.confirmation_id))).toBe("CONFIRMATION_INVALID");
    await c.carts.setQuantity(a, "D0001", 2);
    expect(await code(c.checkout.place(a, p.confirmation_id))).toBe("CART_CHANGED");
    const q = await c.checkout.preview(a);
    await c.db.query("UPDATE confirmations SET expires_at=now() WHERE id=$1", [q.confirmation_id]);
    expect(await code(c.checkout.place(a, q.confirmation_id))).toBe("CONFIRMATION_EXPIRED");
    expect(await orders(a) + await orders(b)).toBe(0);
  });
  it("needs a second yes above ₹2,000", async () => {
    const u = await newUser(c);
    await c.carts.add(u, { dish_id: "D0001", quantity: 10 }); // ₹3,430
    const p = await c.checkout.preview(u);
    const first = await c.checkout.place(u, p.confirmation_id);
    expect(first.outcome).toBe("second_confirmation");
    expect(await orders(u)).toBe(0);
    expect(await code(c.checkout.place(u, p.confirmation_id))).toBe("CONFIRMATION_USED");
    const second = await c.checkout.place(u, (first as any).confirmation_id);
    expect(second.outcome).toBe("placed");
  });
  it("refuses a total above what the user said", async () => {
    const u = await newUser(c);
    await c.carts.add(u, { dish_id: "D0001" });
    expect(await code(c.checkout.preview(u, 300))).toBe("OVER_LIMIT");
  });
});

describe("races", () => {
  it("50 calls with one id place one order", async () => {
    const u = await newUser(c);
    await c.carts.add(u, { dish_id: "D0001" });
    const p = await c.checkout.preview(u);
    const r = await race(50, () => c.checkout.place(u, p.confirmation_id));
    expect(r.filter((x) => x === "OK")).toHaveLength(1);
    expect(r.filter((x) => x === "ALREADY_PLACED")).toHaveLength(49);
    expect(await orders(u)).toBe(1);
  });
  it("two previews of one cart place one order", async () => {
    const u = await newUser(c);
    await c.carts.add(u, { dish_id: "D0001" });
    const ids = [(await c.checkout.preview(u)).confirmation_id, (await c.checkout.preview(u)).confirmation_id];
    expect((await race(2, (i) => c.checkout.place(u, ids[i]))).sort()).toEqual(["CART_CHANGED", "OK"]);
  });
  it("an edit during checkout never changes what was agreed", async () => {
    for (let i = 0; i < 8; i++) {
      const u = await newUser(c);
      await c.carts.add(u, { dish_id: "D0001" });
      const p = await c.checkout.preview(u);
      await Promise.all([code(c.checkout.place(u, p.confirmation_id)), code(c.carts.setQuantity(u, "D0001", 5))]);
      for (const o of await c.orders.list(u)) expect(o.total).toBe(p.total);
    }
  });
  it("a retried add counts once", async () => {
    const u = await newUser(c);
    await race(10, () => c.carts.add(u, { dish_id: "D0001", quantity: 2, idempotency_key: "same" }));
    expect((await c.carts.view(u)).items[0].quantity).toBe(2);
  });
  it("cancel and advance leave one valid result", async () => {
    for (let i = 0; i < 8; i++) {
      const u = await newUser(c);
      await c.carts.add(u, { dish_id: "D0001" });
      const r = await c.checkout.place(u, (await c.checkout.preview(u)).confirmation_id);
      const id = (r as any).order.id;
      await c.db.query("UPDATE orders SET status='ACCEPTED', next_transition_at=now() WHERE id=$1", [id]);
      await Promise.all([code(c.orders.cancel(u, id)), c.orders.advanceOne([])]);
      const o = await c.orders.track(u, id);
      const last = o.history.at(-1)!.status;
      expect(["CANCELLED", "PREPARING"]).toContain(o.status);
      expect(last).toBe(o.status);
      await c.db.query("UPDATE orders SET next_transition_at=NULL WHERE id=$1", [id]);
    }
  });
});

it("recovers when the reply to COMMIT is lost", async () => {
  const u = await newUser(c);
  await c.carts.add(u, { dish_id: "D0001" });
  const p = await c.checkout.preview(u);
  const connect = c.db.pool.connect.bind(c.db.pool);
  let armed = true;
  (c.db.pool as any).connect = async () => {
    const client: any = await connect(), query = client.query;
    client.query = async (...a: any[]) => {
      const out = await query.apply(client, a);
      if (a[0] === "COMMIT" && armed) { armed = false; client.query = query; throw Object.assign(new Error("Connection terminated"), { code: "ECONNRESET" }); }
      return out;
    };
    const release = client.release;
    client.release = (x: any) => { client.query = query; client.release = release; return release.call(client, x); };
    return client;
  };
  try {
    expect((await c.checkout.place(u, p.confirmation_id)).outcome).toBe("placed");
  } finally { (c.db.pool as any).connect = connect; }
  expect(await orders(u)).toBe(1);
});

it("orders overdue from downtime catch up, and one broken order does not block the rest", async () => {
  const u = await newUser(c), ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    await c.carts.add(u, { dish_id: "D0001" });
    ids.push(((await c.checkout.place(u, (await c.checkout.preview(u)).confirmation_id)) as any).order.id);
  }
  await c.db.query("UPDATE orders SET next_transition_at=now()-interval '1 day' WHERE id=ANY($1)", [ids]);
  await c.db.query("INSERT INTO order_events (order_id,status) VALUES ($1,'ACCEPTED')", [ids[0]]); // makes the next step fail
  const skip: string[] = [];
  while (await c.orders.advanceOne(skip));
  expect(skip).toEqual([ids[0]]);
  const good = await c.orders.track(u, ids[1]);
  expect(good.status).toBe("DELIVERED");
  expect(good.history.map((h) => h.status)).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
  await c.db.query("UPDATE orders SET next_transition_at=NULL WHERE id=$1", [ids[0]]);
});

it("accepts the documented eval profile and rejects an allergen it cannot enforce", async () => {
  await expect(newUser(c, { diet: "eggetarian", allergens: ["tree_nut"], city: "bangalore" })).resolves.toBeTruthy();
  await expect(newUser(c, { allergens: ["fish"] })).rejects.toThrow(/Unknown allergen/);
});
