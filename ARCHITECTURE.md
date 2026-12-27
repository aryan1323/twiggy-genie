# Architecture

One Next.js process and one Postgres. The process can die at any time without losing or duplicating an order.

```
  Claude, Cursor, Inspector         Genie web
            | bearer token              | session cookie
+-----------v---------------------------v----------+
|  /mcp        REST        /api/chat     SSE       |  src/app, src/interfaces
|    ^                         |                   |
|    +---- MCP in memory ------+                   |
|  Catalog  Carts  Checkout  Orders  Accounts      |  src/application
|  policy  state machine  ETA  language            |  src/domain
|  background loop: order status, cleanup          |  src/simulator.ts
+-----------------------+--------------------------+
                        v
                    Postgres
```

## Structure

| Principle | Where |
|---|---|
| Single responsibility | A route or MCP tool validates, calls one service, formats the result |
| Open/closed | Food rules are `DishRule` classes in a list. A new rule does not touch the cart or checkout |
| Interface segregation | Separate repositories for catalogue, cart, confirmations and orders |
| Dependency inversion | Services receive the database and signals through constructors, wired in `container.ts`. The domain imports nothing outside itself |

The website holds shared state (cart, orders, live updates) in one place, `components/Shell.tsx`. Cart changes show at once, run one after another, and settle on the server's answer. Checkout uses the same preview and confirmation id as every MCP client.

With each message the browser sends the page's address and what is set on it (filters, sort order, open dish, rider note), never its contents. `interfaces/agent/page.ts` reads that page again from the database for this user, in the order shown, so "add the second one" works and a forged page reveals nothing. The menu page and Genie share one ordering function, `domain/menu.ts`.

Group orders (`application/groups.ts`) reuse the host's cart. A friend is a name, food rules and a cookie, not a user, and can only change their own share of dishes at one restaurant. Their change runs through the same locked cart edit as everyone else's: the host's rules and the friend's are both checked, the cart version goes up, and a bill the host was looking at stops being valid. When the host takes food out, friends' shares shrink to match in the same transaction. Placing the order closes the link.

Each chat has its own messages, spoken limits and waiting bill, so a yes in one chat cannot place an order shown in another. The browser picks the id of a new chat, and nothing is stored until its first message. One reply runs at a time per user.

Genie's context is one `snapshot()` read from the database per message. Rules the model tends to break are enforced in code: it never gets `place_order`, it can't add a substitute for a dish blocked by an allergy or diet before asking, can't cancel or rate unless the message says so, and a reply that only asks "shall I add it?" is sent back once.

Animation lives in `components/motion.tsx` and the Motion block of `globals.css`. Travel uses transform and opacity, and everything respects the reduced-motion setting.

Patterns: Specification (rules), State machine (orders), Repository, Unit of Work (`Database.transaction`), Optimistic locking (cart version), Observer (`OrderSignals`), Adapter (`Llm` and `Claude` behind `ChatModel`).

Services use the Postgres repositories directly rather than through interfaces. There is one database, and tests run on a real one because locking is what they need to prove.

## Why the confirmation id lives in code

A prompt asks a model to behave; it cannot make it. `place_order` needs a row that only `preview_order` creates, tied to one user, cart version and total. Without it no order can exist, whatever the model was told or tricked into.

The server can prove a preview happened and nothing changed since. It cannot prove a person said yes inside someone else's assistant. Genie closes that gap: the model never receives `place_order`. Code calls it, only when the whole message is a plain yes and the preview is from an earlier turn.

## Placing an order

In one transaction, always locking in this order: cart, confirmation, profile, dishes and restaurant.

1. The id exists, belongs to this user, is unused, has not expired, and matches the cart version.
2. Allergies, diet, opening status, city and price are checked again on live data.
3. Above ₹2,000 on a first id: mark it used, issue a second, order nothing.
4. Otherwise create the order, its items and first event, then clear the cart.

`orders.confirmation_id` is unique, so even a bug cannot create two orders. If the connection drops during COMMIT, the retry finds its own order and returns it.

| Case | Result |
|---|---|
| 50 calls with one id | One order; the rest get `ALREADY_PLACED` |
| Two previews of one cart | One order, because clearing the cart changes its version |
| Cart, price, profile or restaurant changes after preview | Refused |
| Retried `add_to_cart` with the same key | Counted once |
| Cancel races the kitchen | One valid status |
| Server down | Overdue orders catch up on restart; browsers resume from their last event id |

Not covered: losing the database (use backups and test a restore), and downtime while the one instance restarts.

## Guardrails

- **Diet and allergies** are checked when adding, previewing and placing. No argument turns them off. Limits said in chat can only add to the profile.
- **Genie reads limits from the user's words in code** (`domain/language.ts`) and applies them to tool calls, so a forgetful model still cannot exceed them.
- **Hidden instructions:** restaurant descriptions are stored but never selected. No tool can set an address.
- **Cancelling:** the model can cancel only when the user's message asks for it.

## Act or ask

Act when there is something to search for: a dish, cuisine, restaurant, taste or diet. Ask one question when there is not ("something nice") or when the message refers to something missing ("make it two" with an empty cart). The model gets this rule along with the current cart, which is what makes the second case detectable.

## Security

Passwords use scrypt. Tokens are random and stored only as SHA-256 hashes. The user always comes from the token, never from an argument. Cookies are HttpOnly and SameSite, and cookie requests that change data must be same-origin. `/mcp` accepts only bearer tokens.

## Scaling later

Move signals, rate limits and the per-user lock to Redis, then run more copies: orders and carts are already safe with several. After that, cache the catalogue and add read replicas. Temporal becomes worth it when there are real payments and refunds.
