import { z } from "zod";
import { json, withUser } from "@/interfaces/http/api";
export const POST = (req: Request, { params }: { params: Promise<{ id: string }> }) => withUser(req, async (c, u) =>
  json(await c.orders.rate(u, (await params).id, z.object({ stars: z.number().int().min(1).max(5) }).parse(await req.json()).stars)));
