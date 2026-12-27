/**
 * Clicks through every feature in a real browser:  npm run build && npm run e2e [-- name]
 * Starts its own server on port 3101 with the test database, so it never touches your data.
 * Animations are off by default so a failure means a broken feature; E2E_MOTION=1 runs everything with them on.
 * Uses the Chrome already installed; set CHROME_PATH if it is somewhere else.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { chromium, type BrowserContext, type Page } from "playwright-core";

const PORT = Number(process.env.E2E_PORT ?? 3101), base = `http://localhost:${PORT}`, shots = process.env.E2E_SHOTS;
const only = process.argv[2];
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(PORT)], {
  stdio: ["ignore", "ignore", "inherit"],
  env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://twiggy@127.0.0.1:5544/twiggy_test", ORDER_STAGE_SECONDS: "2", ANTHROPIC_API_KEY: "", LLM_BASE_URL: "", LLM_API_KEY: "", LLM_MODEL: "", AZURE_OPENAI_API_KEY: "", COOKIE_SECURE: "false" },
});
process.on("exit", () => server.kill());
for (let i = 0; ; i++) { if (await fetch(`${base}/readyz`).then((r) => r.ok, () => false)) break; assert(i < 60, "server did not start"); await new Promise((r) => setTimeout(r, 250)); }
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }), args: ["--host-resolver-rules=MAP twiggy.test 127.0.0.1"] });
const axe = await readFile(new URL("../node_modules/axe-core/axe.min.js", import.meta.url), "utf8");
if (shots) await mkdir(shots, { recursive: true });

interface T { p: Page; ctx: BrowserContext; token: string; api: (path: string, method?: string, body?: unknown) => Promise<any>; shot: (n: string) => Promise<void>; a11y: () => Promise<void> }
const cases: { name: string; profile: object | null; mobile?: boolean; motion?: boolean; init?: string; run: (t: T) => Promise<void> }[] = [];
const veg = { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 }, any = { diet: "nonveg", allergens: [], city: "Bengaluru", budget: 5000 };
const test = (name: string, profile: object | null, run: (t: T) => Promise<void>, extra = {}) => cases.push({ name, profile, run, ...extra });
const see = (p: Page, text: string | RegExp) => p.getByText(text).first().waitFor({ timeout: 8000 });
const url = (p: Page, re: RegExp) => p.waitForURL(re, { timeout: 8000 });
const button = (p: Page, name: string | RegExp, exact = true) => p.getByRole("button", typeof name === "string" ? { name, exact } : { name }).first();
const until = async (fn: () => Promise<boolean>, what: string, seconds = 8) => { for (let i = 0; i < seconds * 10; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail(`never happened: ${what}`); };
const total = (p: Page) => p.locator(".panel .sum span").innerText();

test("sign up, log out, log in, deep link", null, async ({ p, shot, a11y }) => {
  await p.goto(`${base}/orders`); await see(p, "Set up your table"); await a11y(); await shot("welcome");
  const email = `e2e${Date.now()}@example.com`;
  await p.getByLabel("Name").fill("Asha Rao"); await p.getByLabel("Email").fill(email); await p.getByLabel("Password").fill("short");
  await p.getByLabel("Delivery address").fill("12 Lake Road, Indiranagar"); await button(p, "Create account").click();
  assert.equal(await p.getByLabel("Password").evaluate((e: HTMLInputElement) => e.validity.tooShort), true);
  await p.getByLabel("Password").fill("longenough1"); await p.getByText("Peanuts", { exact: true }).click(); await button(p, "Create account").click();
  await see(p, "Your orders"); assert.match(p.url(), /\/orders$/); await see(p, "No orders yet");
  await p.getByRole("link", { name: /Asha/ }).click(); await see(p, email); assert(await p.getByLabel("Peanuts").isChecked());
  await button(p, "Log out").click(); await see(p, "Set up your table");
  await p.getByRole("button", { name: "Log in" }).last().click(); await p.getByLabel("Email").fill(email); await p.getByLabel("Password").fill("wrong-password");
  await p.locator("form .primary").click(); await see(p, "That email and password don't match");
  await p.getByLabel("Password").fill("longenough1"); await p.locator("form .primary").click(); await see(p, /What are you hungry for, Asha/);
});

test("search, filters, sorting and cuisines", any, async ({ p, shot, a11y }) => {
  await p.goto(base); await p.locator(".card").first().waitFor(); await p.waitForTimeout(200); await shot("home"); await a11y();
  assert.equal(await p.locator(".card").count(), 20);
  const box = p.getByRole("combobox", { name: /Search dishes/ });
  await box.pressSequentially("masala dos", { delay: 25 }); await see(p, /restaurants? for “masala dos”/); await p.locator(".results:not(.busy) .dish-hits li").first().waitFor(); await shot("search");
  for (const t of await p.locator(".dish-hits li").allInnerTexts()) assert.match(t, /Masala Dosa/);
  await p.getByLabel("Sort by").selectOption("price"); await url(p, /sort=price/); await p.locator(".results:not(.busy)").waitFor();
  const prices = async () => (await p.locator(".dish-hits .facts > b").allInnerTexts()).map((t) => Number(t.replace(/\D/g, "")));
  await until(async () => { const x = await prices(); return x.length > 0 && x.every((v, i) => !i || v >= x[i - 1]); }, "sorted by price");
  await button(p, "Dishes under ₹250").click(); await until(async () => (await prices()).every((v) => v <= 250), "price filter");
  await p.reload(); assert.equal(await box.inputValue(), "masala dos"); assert.equal(await button(p, "Dishes under ₹250").getAttribute("aria-pressed"), "true");
  await box.fill("pizza"); await see(p, "Nothing matches"); await see(p, "Ask Genie for “pizza”"); await button(p, "Clear search and filters").click();
  await until(async () => (await p.locator(".card").count()) === 20, "filters cleared"); assert.equal(await box.inputValue(), "");
  await button(p, "Open now").click(); await until(async () => (await p.locator(".card").count()) === 18, "closed hidden"); await button(p, "Open now").click();
  await button(p, "Desserts").click(); await see(p, "Desserts in Bengaluru");
  await button(p, "Veg only").click(); await button(p, "Rated 4.5+").click(); await button(p, "Under 45 min").click(); await button(p, "Spicy").click(); await see(p, "Nothing matches");
});

test("favourites", any, async ({ p }) => {
  await p.goto(`${base}/favourites`); await see(p, /No favourites in your city/);
  await p.goto(base); const card = p.locator(".card").first(), name = await card.locator("h3 a").innerText();
  await card.getByRole("button", { name: /Favourite/ }).click(); await until(async () => (await card.locator(".heart").getAttribute("aria-pressed")) === "true", "heart on");
  await p.waitForTimeout(150); await p.getByRole("link", { name: "Favourites" }).first().click(); await url(p, /favourites/); await see(p, name);
  await p.locator(".card h3 a").click(); await url(p, /restaurants\/R/); await p.locator(".place .heart[aria-pressed=true]").click(); await p.waitForTimeout(150);
  await p.goto(`${base}/favourites`); await see(p, /No favourites in your city/);
});

test("restaurant menu, cart and quantities", veg, async ({ p, shot, a11y }) => {
  await p.goto(`${base}/restaurants/R001`); await see(p, "Chaat Hub 1"); await p.locator(".dish-group").first().waitFor(); await shot("menu"); await a11y();
  assert.equal(await p.getByText("Chettinad Chicken").count(), 0);
  await button(p, /can’t eat/).click(); await see(p, /does not fit a veg diet/); await see(p, /contains peanut/);
  await p.getByRole("searchbox", { name: /Search the menu/ }).fill("dosa"); for (const t of await p.locator(".dish-group h2").allInnerTexts()) assert.match(t, /Dosa/);
  await button(p, "Mild only").click(); await button(p, "Mild only").click(); await p.getByLabel("Sort by").selectOption("price");
  await button(p, /^Add /).click(); await see(p, /^Added /); const one = await total(p), price = Number(one.replace(/\D/g, ""));
  const more = p.locator(".panel").getByRole("button", { name: /One more/ }); for (let i = 0; i < 5; i++) await more.click({ delay: 0 });
  await until(async () => Number((await total(p)).replace(/\D/g, "")) === price * 6, "five fast clicks count");
  await p.waitForTimeout(400); assert.equal(Number((await total(p)).replace(/\D/g, "")), price * 6);
  await p.reload(); await p.locator(".panel .sum").waitFor(); assert.equal(Number((await total(p)).replace(/\D/g, "")), price * 6); await shot("menu-cart");
  await button(p, "Empty cart").click(); await button(p, "Keep it").click(); assert.equal(await p.locator(".panel li").count(), 1);
  await button(p, "Empty cart").click(); await p.locator("dialog").getByRole("button", { name: "Empty cart" }).click(); await see(p, "Your cart is empty");
});

test("addresses: add one, switch, and food from the old city is stopped", any, async ({ p, api, a11y, shot }) => {
  await api("/api/cart", "POST", { dish_id: "D0001" }); await p.goto(`${base}/checkout`); await until(async () => button(p, "Place order").isEnabled(), "preview ready");
  await button(p, "Change").click(); await see(p, "Delivering here"); await button(p, "Add a new address").click(); await p.waitForTimeout(300); await a11y(); await shot("address");
  const d = p.locator("dialog"); await d.getByLabel("Address").fill("9 Office Park, Baner"); await d.getByLabel("City").selectOption("Pune"); await d.getByLabel("Name it").fill("Work"); await button(p, "Save and deliver here").click();
  await see(p, /can’t be ordered here/); await p.locator(".form-error").waitFor(); assert.equal(await button(p, "Place order").isEnabled(), false); assert.equal((await api("/api/me")).city, "Pune");
  await p.locator(".deliver").click(); await d.getByRole("button", { name: /^Home/ }).click(); await until(async () => button(p, "Place order").isEnabled(), "orderable again");
  await p.goto(base); await p.locator(".deliver").click(); await button(p, /^Remove Work/).click(); await until(async () => (await d.locator("li").count()) === 1, "removed"); await p.keyboard.press("Escape"); await d.waitFor({ state: "detached" });
  await p.locator(".deliver").click(); await button(p, "Add a new address").click(); await d.getByLabel("Address").fill("4 Marine Drive"); await d.getByLabel("City").selectOption("Mumbai"); await d.getByLabel("Name it").fill("Trip"); await button(p, "Save and deliver here").click(); await see(p, "Restaurants in Mumbai");
});

test("search suggestions, recent searches", any, async ({ p, a11y, shot }) => {
  await p.goto(`${base}/orders`); const box = p.getByRole("combobox", { name: /Search dishes/ }); await box.fill("dos"); await p.getByRole("option").first().waitFor(); await a11y(); await shot("suggestions");
  assert.match((await p.getByRole("option").allInnerTexts()).join(), /Masala Dosa/); await box.press("ArrowDown"); await box.press("Enter"); await url(p, /\/\?q=.*Dosa/); await see(p, /restaurants? for “.*Dosa”/);
  await p.goto(`${base}/orders`); await box.click(); await see(p, "Recent searches"); await p.keyboard.press("Escape"); assert.equal(await p.getByRole("option").count(), 0);
  await box.fill("chaat hub"); await p.getByRole("option", { name: /Chaat Hub/ }).first().click(); await p.locator(".place h1", { hasText: /Chaat Hub/ }).waitFor(); await p.locator(".dish-group").first().waitFor(); assert.match(p.url(), /restaurants\/R/);
});

test("picks for the hour, order again and photos", any, async ({ p, api }) => {
  await p.goto(base); await p.locator(".pick .photo").first().waitFor(); await see(p, /^Good for /); assert.equal(await p.getByText("Order again").count(), 0);
  await p.locator(".pick").first().getByRole("button", { name: /^Add / }).click(); await see(p, /^Added /); const c = await api("/api/orders/preview", "POST"); await api("/api/orders", "POST", { confirmation_id: c.confirmation_id });
  await p.goto(base); await see(p, /expected by \d+:\d\d/); await until(async () => (await api("/api/orders")).orders[0].status === "DELIVERED", "delivered", 20);
  await p.goto(base); await button(p, /^Order again from/).click(); await url(p, /checkout/); assert.equal((await api("/api/cart")).items.length, 1);
  for (const path of ["/", "/restaurants/R001", "/restaurants/R005"]) {
    await p.goto(base + path); await p.locator(".photo").first().waitFor(); await p.evaluate(() => document.querySelectorAll("img").forEach((i) => (i.loading = "eager"))); await p.waitForLoadState("networkidle");
    const notLoaded = () => p.evaluate(() => [...document.querySelectorAll<HTMLImageElement>("img")].filter((i) => { i.loading = "eager"; return !i.complete || !i.naturalWidth; }).map((i) => i.src));
    for (let i = 0; i < 50 && (await notLoaded()).length; i++) await p.waitForTimeout(100);
    assert.deepEqual(await notLoaded(), [], "broken photos"); assert.equal(await p.locator("span.photo").count(), 0, "a dish has no photo");
  }
});

test("dish sheet, undo and extras", any, async ({ p, api, a11y, shot }) => {
  await p.goto(`${base}/restaurants/R001`); await button(p, /more options? for/).click(); const d = p.locator("dialog"); await d.locator("li").nth(1).waitFor(); await p.waitForTimeout(300); await a11y(); await shot("dish-sheet");
  await d.getByRole("button", { name: /^Add / }).last().click(); await d.getByRole("button", { name: /^One more/ }).click(); await button(p, "Close").click(); await until(async () => (await api("/api/cart")).items[0]?.quantity === 2, "two");
  await p.locator(".panel").getByRole("button", { name: /^One less/ }).click(); await p.locator(".panel").getByRole("button", { name: /^Remove/ }).click(); await button(p, "Undo").click(); await until(async () => (await api("/api/cart")).items[0]?.quantity === 1, "undone");
  await p.getByRole("link", { name: "Go to checkout" }).click(); await see(p, "Add something else"); await p.locator(".extras").getByRole("button", { name: /^Add / }).first().click(); await until(async () => (await api("/api/cart")).items.length === 2, "extra added");
  await button(p, "Leave it at the gate").click(); await until(async () => button(p, "Place order").isEnabled(), "preview ready"); await button(p, "Place order").click(); await url(p, /orders\/TW/); await see(p, "Note for the rider: Leave it at the gate"); await see(p, /Expected by \d+:\d\d/);
});

test("photo credits are public", null, async ({ p, a11y }) => { await p.goto(`${base}/credits`); await see(p, "Photo credits"); assert(await p.locator(".credits li").count() >= 46); await a11y(); });

test("closed restaurant", any, async ({ p }) => {
  await p.goto(`${base}/restaurants/R013`); await see(p, /isn’t taking orders/); await p.locator(".dish-group").first().waitFor();
  assert.equal(await p.getByRole("button", { name: /^Add / }).count(), 0);
});

test("one restaurant per cart", any, async ({ p, api }) => {
  await api("/api/cart", "POST", { dish_id: "D0001" }); const other = (await api("/api/browse?open=1")).restaurants.find((r: any) => r.restaurant_id !== "R001");
  await p.goto(`${base}/restaurants/${other.restaurant_id}`); await button(p, /^Add /).click(); await see(p, "Start a new cart?"); await p.keyboard.press("Escape");
  assert.equal((await api("/api/cart")).restaurant.name, "Chaat Hub 1");
  await button(p, /^Add /).click(); await button(p, "Start new cart").click(); await see(p, /^Added /); assert.equal((await api("/api/cart")).restaurant.name, other.name);
});

test("checkout, live tracking, rating and reorder", any, async ({ p, api, shot, a11y }) => {
  await api("/api/cart", "POST", { dish_id: "D0001" }); await p.goto(base); await button(p, /^Cart, 1/).click(); await p.locator(".panel.open").waitFor(); await p.keyboard.press("Escape"); await p.locator(".panel:not(.open)").waitFor({ state: "attached" });
  await button(p, /^Cart, 1/).click(); await p.getByRole("link", { name: "Go to checkout" }).click(); await url(p, /checkout/); await see(p, /About \d+ minutes/); await p.waitForTimeout(350); await shot("checkout"); await a11y();
  await button(p, /One more/).click(); await until(async () => /686/.test(await p.locator(".bill .total").innerText()), "total follows quantity");
  await until(async () => button(p, "Place order").isEnabled(), "preview ready"); await button(p, "Place order").dblclick(); await url(p, /orders\/TW/); await see(p, "Order placed"); await shot("order"); await a11y();
  assert.equal((await api("/api/orders")).orders.length, 1); assert.equal((await api("/api/cart")).items.length, 0);
  await p.locator(".status-leaf h1", { hasText: "Delivered" }).waitFor({ timeout: 20000 });
  await button(p, "4 out of 5").click(); await see(p, "Your rating"); await button(p, "Order again").click(); await url(p, /checkout/); assert.equal((await api("/api/cart")).items[0].quantity, 2);
  await p.goto(`${base}/orders`); await see(p, /you gave it 4 of 5/); await shot("orders"); await a11y();
  await button(p, "Cancelled").click(); await see(p, "None here"); await button(p, "Delivered").click(); assert.equal(await p.locator(".order-list li").count(), 1);
  await button(p, "Order again").click(); await see(p, "Replace your cart?"); await button(p, "Keep my cart").click(); assert.match(p.url(), /orders$/);
  await p.goto(base); await button(p, /Add your usual/).click(); await p.locator(".panel.open").waitFor();
});

test("cancel an order", any, async ({ p, api }) => {
  await api("/api/cart", "POST", { dish_id: "D0001" }); const c = await api("/api/orders/preview", "POST"); const o = await api("/api/orders", "POST", { confirmation_id: c.confirmation_id });
  await p.goto(`${base}/orders/${o.id}`); await button(p.locator(".status-leaf") as any, "Cancel order").click(); await p.locator("dialog").getByRole("button", { name: "Cancel order" }).click();
  await p.locator(".status-leaf h1", { hasText: "Cancelled" }).waitFor(); assert.equal((await api(`/api/orders/${o.id}`)).status, "CANCELLED");
});

test("above ₹2,000 asks twice", any, async ({ p, api }) => {
  await api("/api/cart", "POST", { dish_id: "D0001", quantity: 7 }); await p.goto(`${base}/checkout`);
  const go = async () => { await until(async () => button(p, "Place order").isEnabled(), "preview ready"); await button(p, "Place order").click(); await see(p, /Order for ₹2,401/); };
  await go(); await button(p, "Go back").click(); assert.equal((await api("/api/orders")).orders.length, 0);
  await go(); await button(p, "Yes, place order").click(); await url(p, /orders\/TW/); assert.equal((await api("/api/orders")).orders.length, 1);
});

test("cart changed in another tab", any, async ({ p, api }) => {
  await api("/api/cart", "POST", { dish_id: "D0001" }); await p.goto(`${base}/checkout`); await until(async () => button(p, "Place order").isEnabled(), "preview ready");
  await api("/api/cart", "PATCH", { dish_id: "D0001", quantity: 3 }); await button(p, "Place order").click(); await see(p, /Something changed, so nothing was ordered/);
  await until(async () => /1,029/.test(await p.locator(".bill .total").innerText()), "new total"); assert.equal((await api("/api/orders")).orders.length, 0);
});

test("Genie: ask, edit, order, history", veg, async ({ p, api, shot, a11y }) => {
  await p.goto(base); await p.getByLabel("Tell Genie what you want").fill("masala dosa please"); await button(p, "Ask Genie").click(); await url(p, /genie/);
  await p.locator(".bill").waitFor(); assert.equal(await p.locator(".user").count(), 1); await a11y();
  const say = async (t: string) => { await p.getByLabel("Ask Genie").fill(t); await button(p, "Send").click(); await p.locator(".running").waitFor({ state: "detached" }); };
  await say("make it two"); await until(async () => (await api("/api/cart")).items[0].quantity === 2, "two"); await p.locator(".trace summary").last().click(); await see(p, /update_cart_item\(/); await shot("genie");
  await p.locator(".panel").getByRole("button", { name: /One more/ }).click(); await p.locator(".bill").waitFor({ state: "detached" });
  await button(p, /Show the bill/).click(); await p.locator(".bill").waitFor(); await p.locator(".bill .primary").click(); await see(p, /Your order is placed/); await p.locator(".status").first().waitFor({ timeout: 8000 });
  await say("chicken biryani"); assert.equal((await api("/api/cart")).items.length, 0);
  await p.reload(); await see(p, "make it two"); await button(p, "New chat").click(); await see(p, /Ask in English, Hindi or a mix/); await say("chaat"); await until(async () => (await p.locator(".chat-list li").count()) === 2, "two chats"); await a11y(); await shot("genie-history");
  await p.locator(".chat-list").getByRole("button", { name: /^masala dosa please/ }).click(); await see(p, "make it two");
  await button(p, "Delete chat: masala dosa please").click(); await p.locator("dialog").getByRole("button", { name: "Delete chat" }).click(); await see(p, "Chat deleted"); assert.equal(await p.locator(".chat-list li").count(), 1); await see(p, /Ask in English, Hindi or a mix/);
});

test("chat button on every page", veg, async ({ p, shot, a11y }) => {
  for (const path of ["/restaurants/R001", "/checkout", "/orders", "/favourites", "/account", "/connect", "/"]) { await p.goto(base + path); const b = await p.locator(".chat-button").boundingBox(); assert(b && b.x < 60 && b.y + b.height > 700, `${path} has no chat button at the bottom left`); }
  const box = p.locator(".chat-box"); await button(p, "Chat").click(); await box.getByLabel("Ask Genie").fill("masala dosa please"); await box.getByRole("button", { name: "Send" }).click(); await box.locator(".bill").waitFor(); await p.waitForTimeout(400); await a11y(); await shot("chat-button");
  await box.getByLabel("Ask Genie").press("Escape"); await box.waitFor({ state: "hidden" }); await p.locator(".nav").getByRole("link", { name: "Orders" }).click(); await url(p, /orders/); await button(p, "Chat").click(); await box.locator(".bill").waitFor();
  await box.getByRole("button", { name: "New chat" }).click(); await box.locator(".about-page").waitFor(); await box.getByLabel("Ask Genie").fill("chaat"); await box.getByRole("button", { name: "Send" }).click(); await box.locator(".running").waitFor({ state: "detached" });
  await box.getByRole("button", { name: "History" }).click(); await until(async () => (await box.locator(".chat-list li").count()) === 2, "two chats"); await a11y(); await shot("chat-history"); await box.getByRole("button", { name: /^masala dosa please/ }).click(); await box.locator(".bill").waitFor();
  await box.getByRole("link", { name: "Open full page" }).click(); await url(p, /genie/); await p.locator("main .bill").waitFor(); assert.equal(await p.locator(".chat-button").count(), 0);
});

test("voice", veg, async ({ p }) => {
  await p.goto(`${base}/genie`); await button(p, "Read aloud").click(); await button(p, /Voice language: English/).click(); await button(p, "Speak your order").click();
  await see(p, "masala dosa"); await p.locator(".bill").waitFor(); const r: any = await p.evaluate(() => ({ lang: (window as any).recLang, said: (window as any).said }));
  assert.equal(r.lang, "hi-IN"); assert.match(r.said, /\d+ rupees/);
}, { init: `window.SpeechRecognition = window.webkitSpeechRecognition = class { start() { window.recLang = this.lang; setTimeout(() => { this.onresult({ results: [[{ transcript: "masala dosa" }]] }); this.onend(); }, 50); } stop() {} abort() {} };
  speechSynthesis.speak = (u) => { window.said = u.text; };` });

test("account: food rules, assistants, password, delete", null, async ({ p, a11y, shot }) => {
  const email = `acc${Date.now()}@example.com`;
  await p.request.post(`${base}/api/auth/signup`, { data: { name: "Ravi", email, password: "first-pass", address: "1 Test Street", city: "Pune", diet: "nonveg", allergens: [], budget: 500 } });
  await p.goto(`${base}/account`); await see(p, email); await a11y(); await shot("account");
  await p.getByText("Jain", { exact: true }).click(); await p.getByText("Dairy", { exact: true }).click(); await p.getByLabel("City").selectOption("Mumbai"); await button(p, "Save changes").click(); await see(p, "Changes saved");
  await p.getByRole("link", { name: "Restaurants" }).first().click(); await see(p, "Restaurants in Mumbai"); await see(p, /don’t fit your/); await p.goBack();
  await p.locator(".connect-link").click(); await button(p, "Connect Cursor").click(); await see(p, "Waiting for its first message"); await a11y(); await shot("connect"); assert.match(await p.getByRole("link", { name: "Add to Cursor" }).getAttribute("href") ?? "", /^cursor:/); const cfg = JSON.parse(await p.locator(".token pre").innerText()).mcpServers.twiggy;
  const mcp = () => fetch(cfg.url, { method: "POST", headers: { ...cfg.headers, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' }).then((r) => r.status);
  assert.equal(await mcp(), 200); await see(p, "Cursor is connected"); await see(p, "Connected, used just now"); await button(p, "Disconnect Cursor").click(); await see(p, "Disconnected Cursor"); assert.equal(await mcp(), 401);
  await button(p, "Claude Code").click(); await button(p, "Connect Claude Code").click(); assert.match(await p.locator(".token pre").innerText(), /^claude mcp add --transport http twiggy http.*\/mcp --header "Authorization: Bearer twg_/); await p.getByRole("link", { name: /Account/ }).click();
  await p.getByLabel("Current password").fill("nope"); await p.getByLabel("New password").fill("second-pass"); await button(p, "Change password").click(); await see(p, /current password is not right/);
  await p.getByLabel("Current password").fill("first-pass"); await button(p, "Change password").click(); await see(p, /Password changed/);
  await p.getByText("Delete account").first().click(); await p.getByLabel("Your password").fill("second-pass"); await p.locator("details button").click(); await p.locator("dialog").getByRole("button", { name: "Delete account" }).click(); await see(p, "Set up your table");
  assert.equal((await p.request.post(`${base}/api/auth/login`, { data: { email, password: "second-pass" } })).status(), 401);
});

test("errors: failed load, missing pages, other people's orders", any, async ({ p }) => {
  await p.route("**/api/browse?*", (r) => r.abort()); await p.goto(base); await see(p, "This didn’t load"); await p.unroute("**/api/browse?*"); await button(p, "Try again").click(); await p.locator(".card").first().waitFor();
  await p.goto(`${base}/restaurants/R999`); await see(p, "No restaurant has the id R999"); await p.goto(`${base}/orders/TW0000000000`); await see(p, "You have no order TW0000000000");
  await p.goto(`${base}/nowhere`); await see(p, "There’s nothing on this page");
});

test("the chat opens on the page you are on", veg, async ({ p, api, shot, a11y }) => {
  const sent: any[] = []; p.on("request", (r) => { if (r.url().endsWith("/api/chat") && r.method() === "POST") sent.push(r.postDataJSON()); });
  const box = p.locator(".chat-box"), about = box.locator(".about-page"), asks = () => about.getByRole("button").allInnerTexts(), title = (t: string) => about.getByRole("heading", { name: `Ask about ${t}` }).waitFor();
  const ask = async (t: string) => { await box.getByLabel("Ask Genie").fill(t); await box.getByRole("button", { name: "Send" }).click(); await box.locator(".running").waitFor({ state: "detached" }); };
  await p.goto(`${base}/restaurants/R001`); await see(p, "Chaat Hub 1"); await p.getByLabel("Sort by").selectOption("price"); await button(p, "Chat").click(); await title("Chaat Hub 1"); await p.waitForTimeout(350); await a11y(); await shot("chat-page");
  assert.equal(await box.locator(".idea").count(), 0, "general suggestions are mixed in"); assert((await asks()).every((t) => /here|this menu/.test(t)));
  await ask("chaat"); assert.equal(sent[0].page.path, "/restaurants/R001"); assert.equal(sent[0].page.view.sort, "price"); assert.equal(await about.count(), 0);
  await p.locator(".nav").getByRole("link", { name: "Orders" }).click(); await title("your orders"); await until(async () => { const [a, b] = [await about.boundingBox(), await box.locator(".thread").boundingBox()]; return !!a && !!b && a.y >= b.y - 2 && a.y < b.y + 40; }, "the page's questions are in view"); await shot("chat-orders");
  await ask("chaat"); assert.equal(sent[1].page.path, "/orders"); assert.equal(sent[1].page.view.sort, undefined);
  await p.goto(`${base}/restaurants/R001`); await button(p, "See Medu Vada").click(); await button(p, "Ask Genie about this").click(); await title("Medu Vada"); await ask("chaat"); assert.equal(sent[2].page.view.dish, "Medu Vada");
  await p.goto(`${base}/?q=dosa`); await button(p, "Chat").click(); await title("“dosa”");
  await p.goto(`${base}/checkout`); await button(p, "Chat").click(); await about.getByText("Your cart is empty.").waitFor();
  await api("/api/cart", "POST", { dish_id: "D0001" }); await p.goto(`${base}/checkout`); await button(p, "Chat").click(); await about.getByText("1 × Mysore Masala Dosa from Chaat Hub 1.").waitFor();
  for (const [path, t] of [["/favourites", "your favourites"], ["/account", "your account"], ["/connect", "connecting your agent"], ["/", "what’s on this page"]]) { await p.goto(base + path); await button(p, "Chat").click(); await title(t); }
});

test("works on a plain http address, not only localhost", null, async ({ p }) => {
  const site = `http://twiggy.test:${PORT}`, errors: string[] = []; p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(site); assert.equal(await p.evaluate(() => isSecureContext), false);
  await p.getByLabel("Name").fill("Net Work"); await p.getByLabel("Email").fill(`lan${Date.now()}@example.com`); await p.getByLabel("Password").fill("longenough1"); await p.getByLabel("Delivery address").fill("12 Lake Road"); await button(p, "Create account").click(); await see(p, /What are you hungry for, Net/);
  await p.goto(`${site}/restaurants/R001`); await button(p, /^Add /, false).click(); await until(async () => /343|286|228/.test(await total(p).catch(() => "")), "added to the cart");
  await button(p, "Chat").click(); const box = p.locator(".chat-box"); assert.equal(await box.locator(".mic").count(), 0);
  await box.getByLabel("Ask Genie").fill("masala dosa"); await box.getByRole("button", { name: "Send" }).click(); await box.getByText(/Shall I place the order/).waitFor({ timeout: 8000 });
  await box.getByRole("button", { name: "New chat" }).click(); await box.getByLabel("Ask Genie").fill("chaat"); await box.getByRole("button", { name: "Send" }).click(); await box.locator(".running").waitFor({ state: "detached" }); assert.equal(await box.locator(".user").count(), 1);
  await p.goto(`${site}/connect`); await button(p, /^Connect /).click(); await button(p, "Copy").click(); await see(p, "Copied");
  assert.deepEqual(errors, []);
});

test("group order: a friend without an account adds dishes from the link", veg, async ({ p, shot, a11y }) => {
  await p.goto(`${base}/restaurants/R001`); await button(p, "Order with friends").click(); const box = p.locator(".panel .group-box"); await see(p, "Nobody has joined yet."); const link = await box.locator("code").innerText(); await button(p, "Copy link").click().catch(() => {});
  const other = await browser.newContext({ viewport: { width: 390, height: 844 } }), f = await other.newPage(); f.setDefaultTimeout(8000);
  await f.goto(link); await see(f, /is ordering from Chaat Hub 1/); assert.equal(await f.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "sideways scroll"); if (shots) await f.screenshot({ path: `${shots}/group-join.png` });
  await f.getByLabel("Your name").fill("Mina"); await f.getByText("Gluten", { exact: true }).click(); await button(f, "Join the order").click(); await see(f, "Add your dishes, Mina");
  const names = await f.locator(".dish-hits li").allInnerTexts(); assert(names.length > 3); assert(!names.some((t) => /Lemon Rice|Chettinad|Rava Upma/.test(t)), "a blocked dish is offered");
  await button(f, "Add Medu Vada").click(); await button(f, "One more Medu Vada").click(); await see(f, "2 dishes added for you"); await f.waitForTimeout(300); if (shots) await f.screenshot({ path: `${shots}/group-friend.png` });
  await box.getByText("2 × Medu Vada").waitFor(); assert.match(await total(p), /\d/); await p.waitForTimeout(300); await a11y(); await shot("group-host");
  await p.locator(".panel").getByRole("link", { name: "Go to checkout" }).click(); await p.locator(".checkout .group-box").getByText("2 × Medu Vada").waitFor();
  await until(async () => p.locator(".bill .primary").isEnabled(), "bill ready"); const before = await p.locator(".bill .total b").innerText();
  await button(f, "One more Medu Vada").click(); await until(async () => (await p.locator(".bill .total b").innerText()) !== before && (await p.locator(".bill .primary").isEnabled()), "the bill follows the friend"); await p.locator(".bill .primary").click(); await url(p, /orders\/TW/);
  await see(f, /placed the order/); await other.close();
});

test("phone", veg, async ({ p, api, shot }) => {
  await api("/api/cart", "POST", { dish_id: "D0001" });
  for (const path of ["/", "/?q=dosa", "/restaurants/R001", "/checkout", "/orders", "/favourites", "/genie", "/account", "/connect"]) {
    await p.goto(base + path); await p.waitForTimeout(450);
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${path} scrolls sideways`);
    await shot(`phone${path.replace(/\W+/g, "-")}`);
  }
  await api("/api/favourites/R001", "PUT"); await p.goto(base); await button(p, "Favourites").click(); await until(async () => (await p.locator(".card").count()) === 1, "favourites on a phone");
  await p.goto(base); await p.locator(".tabs button").click(); await p.locator(".panel.open").waitFor(); await p.waitForTimeout(350); await shot("phone-cart"); await button(p, "Close cart").click(); await button(p, "Chat").click(); await p.locator(".chat-box .about-page").waitFor(); await p.waitForTimeout(350); await shot("phone-chat"); await button(p, "Close chat").last().click(); await p.locator(".chat-box").waitFor({ state: "hidden" });
  await p.locator(".tabs").getByRole("link", { name: "Genie" }).click(); await url(p, /genie/); assert(await p.getByLabel("Ask Genie").isVisible());
  const [input, tabs] = [await p.locator(".composer").boundingBox(), await p.locator(".tabs").boundingBox()]; assert(input!.y + input!.height <= tabs!.y + 1, "composer is hidden behind the tabs");
}, { mobile: true });

test("motion: dish flies to the cart, things leave smoothly, no dropped frames", any, async ({ p, shot }) => {
  await p.goto(`${base}/?q=masala`); await p.locator(".dish-hits li").first().waitFor(); await p.waitForTimeout(700);
  await p.evaluate(() => { const w = window as any; w.frames = []; let last = performance.now(); const f = (t: number) => { w.frames.push(t - last); last = t; requestAnimationFrame(f); }; requestAnimationFrame(f); });
  await button(p, /^Add /, false).click(); await p.locator(".flyer").waitFor({ state: "attached" }); await p.waitForTimeout(250); await shot("motion-fly");
  await p.locator(".flyer").waitFor({ state: "detached" });
  await p.locator(".cart-button").click(); await p.locator(".panel.open").waitFor(); await p.waitForTimeout(500);
  await p.locator(".panel").getByRole("button", { name: /^One more/ }).click(); await p.locator(".panel .roll.up").first().waitFor();
  await p.locator(".panel").getByRole("button", { name: /^One less/ }).click(); await p.locator(".panel").getByRole("button", { name: /^Remove/ }).click();
  await p.locator(".leaving").waitFor({ state: "attached" }); await p.locator(".leaving").waitFor({ state: "detached" }); await see(p, "Your cart is empty");
  await button(p, "Close cart").click(); await until(() => p.locator(".backdrop").evaluate((e) => getComputedStyle(e).visibility === "hidden"), "backdrop fades out");
  const first = await p.locator(".dish-hits li").first().innerText(); await p.getByLabel("Sort by").selectOption("price");
  await until(async () => (await p.locator(".dish-hits li").first().innerText()) !== first, "sorted"); assert(await p.evaluate(() => document.getAnimations().length > 0), "nothing moved after sorting");
  await p.waitForTimeout(600);
  const f: number[] = await p.evaluate(() => (window as any).frames.slice(2)), slow = f.filter((x) => x > 50).length / f.length;
  if (process.env.E2E_FRAMES) { const o = [...f].sort((a, b) => a - b); console.log(`      frames ${f.length}, median ${o[f.length >> 1].toFixed(1)} ms, p95 ${o[Math.floor(f.length * .95)].toFixed(1)} ms, over 50 ms ${(slow * 100).toFixed(1)}%`); }
  assert(slow < 0.05, `${(slow * 100).toFixed(1)}% of frames took over 50 ms`);
}, { motion: true });

test("motion: the scooter leaves, arrives and the text always matches", any, async ({ p, api, shot }) => {
  await api("/api/cart", "POST", { dish_id: "D0001" }); const c = await api("/api/orders/preview", "POST", {}), o = await api("/api/orders", "POST", { confirmation_id: c.confirmation_id });
  await p.goto(`${base}/orders/${o.id}`); const at = () => p.locator(".trip").evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).e);
  await p.locator(".ride.placed, .ride.accepted").waitFor(); assert.equal(await at(), 0);
  await p.locator(".ride.preparing").waitFor(); await p.waitForTimeout(500); await shot("motion-kitchen");
  await p.locator(".ride.out_for_delivery").waitFor(); const a = await at(); await p.waitForTimeout(900); const b = await at(); assert(b > a, `scooter did not move: ${a} to ${b}`); await shot("motion-ride");
  await p.locator(".ride.delivered").waitFor(); await see(p, "Delivered"); await until(async () => (await at()) > 400, "scooter arrives"); await p.waitForTimeout(900); await shot("motion-delivered");
}, { motion: true });

const queue = cases.filter((c) => !only || c.name.includes(only)), n = queue.length; let failed = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let c; (c = queue.shift());) {
    const ctx = await browser.newContext({ viewport: c.mobile ? { width: 390, height: 844 } : { width: 1360, height: 860 }, reducedMotion: c.motion || process.env.E2E_MOTION ? "no-preference" : "reduce" }), p = await ctx.newPage(), bad: string[] = [];
    p.setDefaultTimeout(8000);
    await ctx.addInitScript("window.__name = (f) => f");
    p.on("pageerror", (e) => bad.push(e.message));
    // Failed requests are part of several tests; anything else in the console is a bug.
    p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) bad.push(m.text()); });
    if (c.init) await ctx.addInitScript(c.init);
    let token = "";
    const started = Date.now();
    try {
      if (c.profile) {
        token = (await (await fetch(`${base}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(c.profile) })).json()).token;
        await ctx.addCookies([{ name: "twiggy_session", value: token, url: base }]);
      }
      const api = async (path: string, method = "GET", body?: unknown) => (await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })).json();
      const shot = async (name: string) => { if (shots) await p.screenshot({ path: `${shots}/${name}.png` }); };
      const settle = () => p.evaluate(() => Promise.all(document.getAnimations().filter((a) => Number(a.effect?.getComputedTiming().endTime) < 3000).map((a) => a.finished.catch(() => {}))));
      const a11y = async () => { await settle(); await p.evaluate(axe); const v: any[] = await p.evaluate(async () => (await (window as any).axe.run(document, { runOnly: ["wcag2a", "wcag2aa"] })).violations.map((x: any) => `${x.id}: ${x.nodes.slice(0, 3).map((k: any) => k.target.join(" ")).join(", ")}`)); if (v.length) bad.push(`accessibility ${v.join("; ")}`); };
      await c.run({ p, ctx, token, api, shot, a11y });
      assert.deepEqual(bad, []);
      console.log(`ok    ${c.name} (${Date.now() - started} ms)`);
    } catch (e) { failed++; console.log(`FAIL  ${c.name} at ${p.url()}\n      ${(e as Error).message.split("\n").slice(0, 12).join("\n      ")}`); if (shots) await p.screenshot({ path: `${shots}/FAIL-${c.name.replace(/\W+/g, "-")}.png` }).catch(() => {}); }
    await ctx.close();
  }
}));
await browser.close(); server.kill();
console.log(`\n${n - failed}/${n} browser tests passed`);
process.exit(failed ? 1 : 0);
