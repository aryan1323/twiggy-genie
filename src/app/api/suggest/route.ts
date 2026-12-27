import { json, withUser } from "@/interfaces/http/api";
export const GET = (req: Request) => withUser(req, async (c, u) => json(await c.catalog.suggest(u, (new URL(req.url).searchParams.get("q") ?? "").slice(0, 100))));
