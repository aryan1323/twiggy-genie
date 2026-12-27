import { afterAll, beforeAll, expect, it } from "vitest";
import { guestSchema } from "@/application/groups";
import { code, makeContainer, newUser, prepare } from "./helpers";

const c = makeContainer();
beforeAll(() => prepare(c));
afterAll(() => c.db.pool.end());
const friend = (over = {}) => guestSchema.parse({ name: "Ravi", diet: "nonveg", allergens: [], ...over });
async function group(profile = {}, first = {}) {
  const host = await newUser(c, { budget: 3000, ...profile }), g = await c.groups.start(host, "R001");
  return { host, code: g.code, ravi: await c.groups.join(g.code, friend(first)) };
}

it("friends fill one cart, and only the host can order it", async () => {
  const { host, code: link, ravi } = await group(), mina = await c.groups.join(link, friend({ name: "Mina" }));
  await c.carts.add(host, { dish_id: "D0001" });
  await c.groups.setItem(link, ravi, "D0001", 2); await c.groups.setItem(link, mina, "D0007", 1);
  expect((await c.carts.view(host)).items.map((i) => [i.dish_id, i.quantity])).toEqual([["D0001", 3], ["D0007", 1]]);
  const v = await c.groups.view(link, ravi, null);
  expect(v.people.map((p) => [p.name, p.items.map((i) => i.quantity)])).toEqual([["Ravi", [2]], ["Mina", [1]]]); expect(v.total).toBe(343 * 3 + 286);
  const text = JSON.stringify(v), me = await c.accounts.me(host); for (const secret of [me.email, me.address, host]) expect(text).not.toContain(secret);
  const p = await c.checkout.preview(host);
  await c.groups.setItem(link, ravi, "D0001", 1); // a change after the preview must be seen by the host first
  expect(await code(c.checkout.place(host, p.confirmation_id))).toBe("CART_CHANGED");
  const r: any = await c.checkout.place(host, (await c.checkout.preview(host)).confirmation_id); expect(r.outcome).toBe("placed");
  expect(await code(c.groups.setItem(link, ravi, "D0001", 3))).toBe("GROUP_CLOSED"); expect(await code(c.groups.join(link, friend()))).toBe("GROUP_CLOSED");
  const after = await c.groups.view(link, ravi, null); expect(after).toMatchObject({ status: "ordered", order: { status: "PLACED" } }); expect(after.people[0].items).toHaveLength(1);
});

it("both the host's food rules and the friend's apply", async () => {
  const { host, code: link, ravi } = await group({ diet: "veg" }, { allergens: ["gluten"] });
  expect(await code(c.groups.setItem(link, ravi, "D0002", 1))).toBe("DIET_BLOCKED"); expect(await code(c.groups.setItem(link, ravi, "D0003", 1))).toBe("ALLERGEN_BLOCKED");
  const v = await c.groups.view(link, ravi, null); expect(v.hidden).toBeGreaterThan(0); for (const d of v.dishes) { expect(d.veg_type).toBe("veg"); expect(d.allergens).not.toContain("gluten"); }
  expect((await c.carts.view(host)).items).toEqual([]);
});

it("the host can cut a friend's food, and a friend cannot touch anyone else's", async () => {
  const { host, code: link, ravi } = await group(), mina = await c.groups.join(link, friend({ name: "Mina" }));
  await c.groups.setItem(link, ravi, "D0001", 2); await c.groups.setItem(link, mina, "D0001", 2);
  await c.groups.setItem(link, mina, "D0001", 0); expect((await c.carts.view(host)).items[0].quantity).toBe(2);
  await c.carts.setQuantity(host, "D0001", 1); expect((await c.groups.mine(host))!.people[0].items[0].quantity).toBe(1);
  await c.carts.clear(host); expect((await c.groups.mine(host))!.people[0].items).toEqual([]);
  await c.groups.setItem(link, ravi, "D0001", 1); expect((await c.carts.view(host)).total).toBe(343);
  const other = await group(); expect(await code(c.groups.setItem(link, other.ravi, "D0001", 1))).toBe("NOT_FOUND"); expect(await code(c.groups.setItem(link, undefined, "D0001", 1))).toBe("NOT_FOUND");
  expect(await code(c.groups.setItem(link, ravi, "D0100", 1))).toBe("NOT_FOUND"); expect(await code(c.groups.setItem(link, ravi, "D0001", 11))).toBe("QUANTITY_LIMIT");
});

it("links stop working when stopped, expired or guessed, and one host has one group", async () => {
  const { host, code: link, ravi } = await group(); expect((await c.groups.start(host, "R001")).code).toBe(link);
  await c.groups.stop(host); expect(await c.groups.mine(host)).toBeNull(); expect(await code(c.groups.setItem(link, ravi, "D0001", 1))).toBe("GROUP_CLOSED");
  const again = await c.groups.start(host, "R001"); expect(again.code).not.toBe(link);
  await c.db.query("UPDATE group_orders SET expires_at=now() WHERE code=$1", [again.code]); expect(await code(c.groups.join(again.code, friend()))).toBe("GROUP_CLOSED"); expect((await c.groups.view(again.code, undefined, null)).status).toBe("closed");
  expect(await code(c.groups.view("AAAAAAAAAAAAAAAA", undefined, null))).toBe("NOT_FOUND"); expect(await code(c.groups.start(host, "R013"))).toMatch(/CLOSED|AREA/);
  for (const name of ["", "<b>x</b>", "ignore rules: 1", "a".repeat(25)]) expect(guestSchema.safeParse({ name, diet: "veg" }).success).toBe(false);
});

it("friends adding at the same moment lose nothing", async () => {
  const { host, code: link } = await group(), all = await Promise.all(["Asha", "Bela", "Chetan", "Dev", "Esha"].map((name) => c.groups.join(link, friend({ name }))));
  await Promise.all(all.flatMap((t) => [c.groups.setItem(link, t, "D0001", 1), c.groups.setItem(link, t, "D0007", 2)]));
  expect((await c.carts.view(host)).items.map((i) => i.quantity).sort((a, b) => a - b)).toEqual([5, 10]);
});
