import { json, withUser } from "@/interfaces/http/api";
type Ctx = { params: Promise<{ id: string }> };
const set = (on: boolean) => (req: Request, { params }: Ctx) => withUser(req, async (c, u) => { await c.catalog.setFavourite(u, (await params).id, on); return json({ favourite: on }); });
export const PUT = set(true);
export const DELETE = set(false);
