import { z } from "zod";
import { json, withUser } from "@/interfaces/http/api";
const add = z.object({ dish_id: z.string(), quantity: z.number().int().min(1).max(50).default(1), replace_cart: z.boolean().optional(), idempotency_key: z.string().max(100).optional() });
const set = z.object({ dish_id: z.string(), quantity: z.number().int().min(0).max(50) });
export const GET = (req: Request) => withUser(req, async (c, u) => json(await c.carts.view(u)));
export const POST = (req: Request) => withUser(req, async (c, u) => json(await c.carts.add(u, add.parse(await req.json()))));
export const DELETE = (req: Request) => withUser(req, async (c, u) => json(await c.carts.clear(u)));
export const PATCH = (req: Request) => withUser(req, async (c, u) => {
  const b = set.parse(await req.json());
  return json(await c.carts.setQuantity(u, b.dish_id, b.quantity));
});
