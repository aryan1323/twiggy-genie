import { json, withUser } from "@/interfaces/http/api";
export const POST = (req: Request, { params }: { params: Promise<{ id: string }> }) => withUser(req, async (c, u) => json(await c.carts.reorder(u, (await params).id)));
