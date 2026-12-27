import { browseSchema } from "@/application/catalog";
import { json, withUser } from "@/interfaces/http/api";
export const GET = (req: Request) => withUser(req, async (c, u) => json(await c.catalog.browse(u, browseSchema.parse(Object.fromEntries(new URL(req.url).searchParams)))));
