import { z } from "zod";
import { normaliseAllergen } from "@/domain/language";
import { DomainError } from "@/domain/types";
import { json, withUser } from "@/interfaces/http/api";

const num = z.coerce.number().min(0).optional();
const query = z.object({
  query: z.string().max(100).optional(), cuisine: z.string().max(40).optional(), veg: z.enum(["true", "false"]).optional(),
  max_price: num, min_rating: num, max_eta: num, min_spice: num, max_spice: num, limit: z.coerce.number().int().min(1).max(20).optional(), exclude: z.string().optional(),
});
export const GET = (req: Request) => withUser(req, async (c, u) => {
  const q = query.parse(Object.fromEntries(new URL(req.url).searchParams));
  return json(await c.catalog.search(u, {
    query: q.query, cuisine: q.cuisine, veg_only: q.veg === "true", max_price: q.max_price, min_rating: q.min_rating, max_eta_minutes: q.max_eta,
    min_spice: q.min_spice, max_spice: q.max_spice, limit: q.limit,
    exclude_allergens: q.exclude?.split(",").flatMap((a) => {
      const hit = normaliseAllergen(a);
      if (!hit) throw new DomainError("INVALID_INPUT", `Unknown allergen "${a}"`);
      return hit;
    }),
  }));
});
