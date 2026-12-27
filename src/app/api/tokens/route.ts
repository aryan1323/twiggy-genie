import { z } from "zod";
import { json, withUser } from "@/interfaces/http/api";
export const GET = (req: Request) => withUser(req, async (c, u) => json({ tokens: await c.accounts.listMcpTokens(u) }));
export const POST = (req: Request) => withUser(req, async (c, u) => {
  const { label } = z.object({ label: z.string().trim().min(1, "Name this connection").max(60) }).parse(await req.json());
  return json(await c.accounts.connectAgent(u, label));
});
export const DELETE = (req: Request) => withUser(req, async (c, u) => {
  await c.accounts.revokeById(u, z.uuid().parse(new URL(req.url).searchParams.get("id")));
  return json({ ok: true });
});
