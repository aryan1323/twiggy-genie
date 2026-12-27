import { afterAll, beforeAll, expect, it } from "vitest";
import { addressSchema, profileSchema, signupSchema } from "@/application/accounts";
import { code, makeContainer, newUser, prepare } from "./helpers";

const c = makeContainer();
beforeAll(() => prepare(c));
afterAll(() => c.db.pool.end());
const order = async (u: string, dish = "D0001", quantity = 1) => {
  await c.carts.add(u, { dish_id: dish, quantity });
  return ((await c.checkout.place(u, (await c.checkout.preview(u)).confirmation_id)) as any).order.id as string;
};

it("browse applies every filter, and never counts unsafe dishes", async () => {
  const u = await newUser(c, { diet: "veg", allergens: ["dairy"] });
  const all = await c.catalog.browse(u, {});
  expect(all.hidden_dishes).toBeGreaterThan(0);
  expect(all.restaurants.findIndex((r) => !r.is_open)).toBeGreaterThan(all.restaurants.findLastIndex((r) => r.is_open) - 1);
  const f = await c.catalog.browse(u, { q: "dosa", max_price: 300, max_eta: 45, min_rating: 4, open: true, sort: "price" });
  expect(f.dishes.length).toBeGreaterThan(0);
  for (const d of f.dishes) { expect(d.price).toBeLessThanOrEqual(300); expect(d.eta_minutes).toBeLessThanOrEqual(45); expect(d.allergens).not.toContain("dairy"); }
  expect(f.dishes.map((d) => d.price)).toEqual(f.dishes.map((d) => d.price).sort((a, b) => a - b));
  for (const r of f.restaurants) { expect(r.rating).toBeGreaterThanOrEqual(4); expect(r.is_open).toBe(true); }
  expect((await c.catalog.browse(u, { q: "dos" })).dishes.length).toBeGreaterThan(0); // half-typed word
  const any = await newUser(c);
  for (const d of (await c.catalog.browse(any, { q: "masala dos" })).dishes) expect(d.name).toMatch(/Masala Dosa/); // not Butter Masala from "Dosa Co"
  expect((await c.catalog.browse(u, { q: "zzzz" })).restaurants).toEqual([]);
});
it("favourites belong to one user", async () => {
  const [a, b] = [await newUser(c), await newUser(c)];
  await c.catalog.setFavourite(a, "R001", true); await c.catalog.setFavourite(a, "R001", true);
  expect((await c.catalog.browse(a, { favourites: true })).restaurants.map((r) => r.restaurant_id)).toEqual(["R001"]);
  expect((await c.catalog.browse(b, { favourites: true })).restaurants).toEqual([]);
  await c.catalog.setFavourite(a, "R001", false);
  expect(await c.catalog.isFavourite(a, "R001")).toBe(false);
  expect(await code(c.catalog.setFavourite(a, "R999", true))).toBe("NOT_FOUND");
});
it("reorder re-checks today's rules and keeps the cart when nothing is left", async () => {
  const u = await newUser(c), id = await order(u, "D0002", 2);
  await c.carts.add(u, { dish_id: "D0001" });
  const r = await c.carts.reorder(u, id);
  expect(r.cart.items.map((i) => [i.dish_id, i.quantity])).toEqual([["D0002", 2]]);
  await c.carts.clear(u); await c.carts.add(u, { dish_id: "D0001" });
  await c.db.query("UPDATE profiles SET diet='veg' WHERE user_id=$1", [u]);
  expect(await code(c.carts.reorder(u, id))).toBe("NOTHING_TO_REORDER");
  expect((await c.carts.view(u)).items.map((i) => i.dish_id)).toEqual(["D0001"]);
  expect(await code(c.carts.reorder(await newUser(c), id))).toBe("NOT_FOUND");
});
it("only your own delivered orders can be rated", async () => {
  const u = await newUser(c), id = await order(u);
  expect(await code(c.orders.rate(u, id, 5))).toBe("NOT_RATEABLE");
  await c.db.query("UPDATE orders SET status='DELIVERED', next_transition_at=NULL WHERE id=$1", [id]);
  expect(await code(c.orders.rate(await newUser(c), id, 1))).toBe("NOT_FOUND");
  await c.orders.rate(u, id, 4);
  expect((await c.orders.track(u, id)).stars).toBe(4);
});
it("changing the password signs out other browsers; deleting needs the password", async () => {
  const email = `p${Date.now()}@example.com`, base = { address: "1 Test Street", city: "Pune", diet: "veg", allergens: [], budget: 500 };
  const mine = await c.accounts.signup(signupSchema.parse({ ...base, name: "P", email, password: "first-pass" }));
  const other = (await c.accounts.login(email, "first-pass"))!, u = (await c.accounts.authenticate(mine))!;
  expect(await code(c.accounts.changePassword(u, "wrong", "second-pass", mine))).toBe("WRONG_PASSWORD");
  await c.accounts.changePassword(u, "first-pass", "second-pass", mine);
  expect(await c.accounts.authenticate(mine)).toBe(u); expect(await c.accounts.authenticate(other)).toBeNull();
  expect(await c.accounts.login(email, "first-pass")).toBeNull();
  await c.accounts.updateProfile(u, profileSchema.parse({ ...base, city: "Delhi" }));
  expect((await c.accounts.me(u)).city).toBe("Delhi");
  expect(await code(c.accounts.deleteAccount(u, "nope"))).toBe("WRONG_PASSWORD");
  await c.accounts.deleteAccount(u, "second-pass");
  expect(await c.accounts.authenticate(mine)).toBeNull();
});
it("saved addresses: switching moves the profile, keeps the old one, and stays private", async () => {
  const u = await newUser(c), other = await newUser(c);
  expect((await c.accounts.addresses(u)).map((a) => [a.label, a.current])).toEqual([["Home", true]]);
  await c.accounts.addAddress(u, addressSchema.parse({ label: "Work", address: "9 Office Park", city: "mumbai" }));
  expect(await c.accounts.me(u)).toMatchObject({ address: "9 Office Park", city: "Mumbai" });
  expect((await c.catalog.browse(u, {})).restaurants.length).toBeGreaterThan(0);
  const [home, work] = await c.accounts.addresses(u);
  expect([home.current, work.current]).toEqual([false, true]);
  expect(await code(c.accounts.removeAddress(u, work.id))).toBe("INVALID_INPUT");
  expect(await code(c.accounts.useAddress(other, home.id))).toBe("NOT_FOUND");
  await c.accounts.removeAddress(other, home.id);
  await c.accounts.useAddress(u, home.id); expect((await c.accounts.me(u)).city).toBe("Bengaluru");
  await c.accounts.removeAddress(u, work.id); expect(await c.accounts.addresses(u)).toHaveLength(1);
  expect(await code(c.accounts.useAddress(u, "not-an-id"))).toBe("NOT_FOUND");
  // Moving city with food in the cart must not let that food be ordered.
  await c.carts.add(u, { dish_id: "D0001" }); const p = await c.checkout.preview(u);
  await c.accounts.addAddress(u, addressSchema.parse({ label: "Trip", address: "1 Hotel Road", city: "Delhi" }));
  expect(await code(c.checkout.place(u, p.confirmation_id))).toBe("OUT_OF_AREA");
});
it("the rider's note is saved with the order", async () => {
  const u = await newUser(c); await c.carts.add(u, { dish_id: "D0001" });
  const r: any = await c.checkout.place(u, (await c.checkout.preview(u)).confirmation_id, "Leave it at the gate");
  expect((await c.orders.track(u, r.order.id)).note).toBe("Leave it at the gate");
  expect((await c.orders.track(u, await order(u))).note).toBe("");
});
it("suggestions and picks only offer food this user can order", async () => {
  const u = await newUser(c, { diet: "jain", allergens: ["dairy"], budget: 300 });
  const s = await c.catalog.suggest(u, "chick"); expect(s.dishes).toEqual([]);
  expect((await c.catalog.suggest(await newUser(c), "masala do")).dishes.map((d) => d.name).sort()).toEqual(["Masala Dosa", "Mysore Masala Dosa"]);
  expect((await c.catalog.suggest(u, "chaat hub")).restaurants.length).toBeGreaterThan(0);
  expect(await c.catalog.suggest(u, "  ")).toEqual({ dishes: [], restaurants: [] });
  for (const hour of [2, 8, 13, 17, 21]) for (const d of (await c.catalog.picks(u, hour)).dishes) {
    expect(d.jain_friendly).toBe(true); expect(d.allergens).not.toContain("dairy"); expect(d.price).toBeLessThanOrEqual(300);
  }
  const any = await newUser(c); expect((await c.catalog.picks(any, 8)).meal).toBe("breakfast");
  const names = (await c.catalog.picks(any, 21)).dishes.map((d) => d.name.replace(/ \(.*/, "")); expect(names.length).toBeGreaterThan(3); expect(new Set(names).size).toBe(names.length);
});
