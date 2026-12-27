import { json, withUser } from "@/interfaces/http/api";
type Ctx = { params: Promise<{ id: string }> };
/** Deliver here from now on. */
export const PUT = (req: Request, { params }: Ctx) => withUser(req, async (c, u) => { await c.accounts.useAddress(u, (await params).id); return json(await c.accounts.me(u)); });
export const DELETE = (req: Request, { params }: Ctx) => withUser(req, async (c, u) => { await c.accounts.removeAddress(u, (await params).id); return json({ addresses: await c.accounts.addresses(u) }); });
