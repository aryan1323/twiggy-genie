import { z } from "zod";
import { json, withUser } from "@/interfaces/http/api";
export const GET = (req: Request) => withUser(req, async (c, u) => {
  const limit = z.coerce.number().int().min(1).max(200).default(20).parse(new URL(req.url).searchParams.get("limit") ?? undefined);
  return json({ orders: await c.orders.list(u, limit) });
});
export const POST = (req: Request) => withUser(req, async (c, u) => {
  const b = z.object({ confirmation_id: z.string(), note: z.string().trim().max(200, "Keep the note under 200 characters").default("") }).parse(await req.json());
  const r = await c.checkout.place(u, b.confirmation_id, b.note);
  return r.outcome === "placed" ? json(r.order, 201) : json({ error: { code: "NEEDS_SECOND_CONFIRMATION", message: "Above ₹2,000. Ask the user again.", ...r } }, 409);
});
