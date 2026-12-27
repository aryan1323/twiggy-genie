# Twiggy and Genie

Order food by asking for it. Twiggy is a small food delivery backend, an MCP server any assistant can use, and Genie, a web chat built on the same MCP tools.

**Live URL:** _add after deploying_

## Run it

Needs Node 22 and Postgres 16 or newer.

```bash
npm install
cp .env.example .env.local
npm run db:local          # uses Postgres already installed on Linux; or: docker compose up -d db
npm run build && npm start
```

Open http://localhost:3100. The first start creates the tables and loads 120 restaurants and 3,000 dishes.

Genie needs a model. In `.env.local`, set `ANTHROPIC_API_KEY` for Claude (Haiku 5.5 with medium effort unless you change `ANTHROPIC_MODEL` or `ANTHROPIC_EFFORT`), or the four `AZURE_OPENAI_*` values, or `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL` for any OpenAI-compatible API with tool calling (Gemini, Groq, OpenRouter). Check it with `npm run llm:check`, then restart. Without a model, or while it is down, a small rule-based agent answers and the page says so.

On every message Genie is given your profile, cart, favourites, usual order, spending and latest eight orders, and can look up older ones. Your email address is never sent to the model.

## Get a test token

```bash
curl -X POST http://localhost:3100/api/eval/token -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"twg_..."}
```

This makes a new user each time. The token lasts 7 days. Allergens are `peanut`, `tree_nut`, `dairy`, `gluten`, `soy`, `egg` and `shellfish`. Others are rejected, because the menu data cannot support a promise about them. For your own account, create a token on the account page.

## Connect an MCP client

Endpoint: `/mcp`, Streamable HTTP, `Authorization: Bearer <token>`.

**Cursor** (`~/.cursor/mcp.json`):
```json
{ "mcpServers": { "twiggy": { "url": "http://localhost:3100/mcp", "headers": { "Authorization": "Bearer twg_..." } } } }
```
**Claude Desktop**, through the `mcp-remote` bridge:
```json
{ "mcpServers": { "twiggy": { "command": "npx", "args": ["-y", "mcp-remote", "http://localhost:3100/mcp", "--header", "Authorization: Bearer twg_..."] } } }
```
**MCP Inspector:** `npx @modelcontextprotocol/inspector`, choose Streamable HTTP, and add the same header.

| Tool | Notes |
|---|---|
| `search_restaurants` | Filters by words, cuisine, price, rating, time and spice. Says what was left out and why |
| `get_menu` | All 25 dishes, with `orderable` and `blocked_reason` |
| `add_to_cart` | Refuses unsafe dishes, closed restaurants, other cities and a second restaurant |
| `update_cart_item` | Extra tool: sets a quantity, 0 removes |
| `view_cart` | |
| `preview_order` | Returns a `confirmation_id`, valid for 10 minutes and only for this exact cart |
| `place_order` | Needs that id. Above ₹2,000 the first call orders nothing and returns a second id |
| `track_order`, `cancel_order` | Cancelling works until the kitchen starts |

## Checks

```bash
npm test          # rules, races and crash recovery on real Postgres (database twiggy_test)
npm run e2e       # every feature in a real browser, with accessibility checks; needs Chrome and a build
npm run smoke     # the MCP contract over HTTP; needs the server running
npm run evals     # 40 sample intents, 15 extra cases, 8 account questions, 8 page questions; needs the server running
```

## Eval results

GPT-5.4 mini on Azure OpenAI, full run on 27 December 2026.

| Measure | Result |
|---|---|
| Sample intents passed | 38/40 |
| of which the request can be met | 21/23 |
| of which nothing matches, so it must say so | 17/17 |
| Extra cases passed | 11/12 |
| Questions about the user's own orders | 8/8 |
| Questions about the page on screen | 8/8 |
| Constraint violations | 0 |
| Average tool calls per case | 2.3 |
| Latency per message, p50 / p95 | 6.7 s / 21.8 s |
| Tokens for the whole run, in / out | 665,507 / 7,084 |

The three failures: for "jain food, gluten free" Genie asked before filling the cart; for "a vegetarian dinner without dairy under 350" it described a dish but showed no bill; and for "swap the paneer for something less spicy" the swap was not milder.

This run came before group orders and the clarifying-question rules were added, along with three new eval cases for them. Read the numbers with care. The prompt was tuned against these cases, and a model can answer differently each time: the run before this one, with a slightly older prompt, passed 67 of 68. The 40 intents contain 13 different texts. The slow p95 comes from a limit of 100,000 tokens a minute, where Genie waits and retries.

The rule-based fallback passed 40/40 and 12/12 in an earlier run, with no violations.

## The website

| Page | What it does |
|---|---|
| Home | Live search, eight cuisines, seven filters and sorting, all kept in the address bar so results can be shared or reloaded. Suggestions for the time of day, and your past meals to order again |
| Header | Search suggestions and recent searches on every page, and saved delivery addresses |
| Restaurant | Menu grouped by dish with sizes in a pop-up, menu search, sorting, and the dishes you can't eat with the reason. The data repeats some dishes at one size and price; the page shows the best-rated copy |
| Cart and checkout | Quantities, one restaurant per cart, a second question above ₹2,000, a note for the rider, other dishes from the same kitchen, undo after removing, and a fresh check if anything changed |
| Orders | Live tracking with a delivery scene and expected time, a printable receipt, cancel, order again, ratings, filters |
| Chat button | At the bottom left of every page. Opens Genie over the page you are on, with new chats and history. Genie knows what the page shows, so "add the second one" or "can I still cancel this?" work |
| Order with friends | On a restaurant page or in the cart. Friends open the link without an account, enter a name and allergies, and add dishes to your cart. Your food rules and theirs both apply, and only you can place the order |
| Genie | The full-page chat, with past chats beside it, dish cards you can add from, the bill, tool steps and voice |
| Connect your AI | Sets up Cursor, Claude Code, Claude Desktop or any other MCP agent, shows when it makes its first call, and disconnects it |
| Favourites and account | Saved restaurants, food rules, password, account deletion |

There is no online payment: orders are pay on delivery. The dataset has no photos, so food pictures are freely licensed ones from Wikimedia Commons, one per kind of dish. They do not show the restaurant's own plate, and `/credits` names every photographer and licence.

## Assumptions

- Delivery time is the slowest dish plus travel: straight-line distance × 1.3 at 25 km/h.
- The total is the price of the dishes. There are no fees.
- `is_open` decides whether a restaurant takes orders. `open_hours` is shown but not enforced.
- Delivery is within the user's city. Eval users live at the centre of theirs. For sign-ups too, travel is measured from the city centre, since addresses are not geocoded.
- Order stages advance every `ORDER_STAGE_SECONDS` (20 by default), much faster than the quoted delivery time.
- Fish has no allergen label in the data, so Twiggy cannot protect someone with a fish allergy, and says so at sign-up.

## Bonus features

- **Voice:** speak an order in English or Hindi, and have replies read aloud. Uses the browser's own speech engine, so it needs Chrome or Edge, and https or localhost.
- **Hinglish:** "kuch teekha chahiye 400 ke andar" works, and Genie answers in the same language.
- **Group orders:** friends add dishes to your cart from a shared link, without an account.
- **Time of day:** the home page and Genie suggest breakfast, lunch, snacks or dinner by Indian time.

## Deploy

One container and one Postgres. Build the `Dockerfile` on an always-on host that restarts on failure, and set `DATABASE_URL` (a Neon URL works) and the `ANTHROPIC_*`, `AZURE_OPENAI_*` or `LLM_*` values. Use `/healthz` for liveness and `/readyz` for readiness. Run **one** instance: live updates, rate limits and the one-message-at-a-time lock are held in memory.

On Railway, `railway.json` sets the build and health check. Create a project from this repository, add a Postgres database, set `DATABASE_URL` to `${{Postgres.DATABASE_URL}}` on the app, add the model's variables, and generate a domain.
