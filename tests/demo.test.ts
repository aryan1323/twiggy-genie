import { afterAll, beforeAll, expect, it } from "vitest";
import { DEMO_PASSWORD, DEMO_USERS } from "@/application/demo";
import { code, makeContainer, prepare } from "./helpers";

const c = makeContainer();
beforeAll(() => prepare(c));
afterAll(() => c.db.pool.end());

it("test logins work, survive restarts, and cannot be taken over", async () => {
  await c.accounts.seedDemo();
  for (const u of DEMO_USERS) {
    const id = (await c.accounts.authenticate(await c.accounts.login(u.email, DEMO_PASSWORD)))!;
    expect(await c.accounts.me(id)).toMatchObject({ name: u.name, diet: u.diet, allergens: u.allergens, city: u.city, budget: u.budget });
  }
  const id = (await c.accounts.authenticate(await c.accounts.login("veg@twiggy.example", DEMO_PASSWORD)))!;
  expect(await code(c.accounts.changePassword(id, DEMO_PASSWORD, "something-else"))).toBe("INVALID_INPUT");
  expect(await code(c.accounts.deleteAccount(id, DEMO_PASSWORD))).toBe("INVALID_INPUT");
  await c.accounts.updateProfile(id, { address: "Somewhere else", city: "Delhi", diet: "nonveg", allergens: [], budget: 100 });
  await c.accounts.seedDemo();
  expect(await c.accounts.me(id)).toMatchObject({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
});
