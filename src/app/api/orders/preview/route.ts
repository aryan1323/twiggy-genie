import { json, withUser } from "@/interfaces/http/api";
export const POST = (req: Request) => withUser(req, async (c, u) => json(await c.checkout.preview(u)));
