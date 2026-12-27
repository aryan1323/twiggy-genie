import { json, withUser } from "@/interfaces/http/api";
export const GET = (req: Request, { params }: { params: Promise<{ id: string }> }) => withUser(req, async (c, u) => json(await c.orders.track(u, (await params).id)));
