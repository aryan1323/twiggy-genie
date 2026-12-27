import { z } from "zod";
import { json, withUser } from "@/interfaces/http/api";
/** The host's side. The cart comes along, because friends change it. */
export const GET = (req: Request) => withUser(req, async (c, u) => { const [group, cart] = await Promise.all([c.groups.mine(u), c.carts.view(u)]); return json({ group, cart }); });
export const POST = (req: Request) => withUser(req, async (c, u) => json(await c.groups.start(u, z.object({ restaurant_id: z.string().max(20) }).parse(await req.json()).restaurant_id)));
export const DELETE = (req: Request) => withUser(req, async (c, u) => { await c.groups.stop(u); return json({ ok: true }); });
