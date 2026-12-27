import { cookies } from "next/headers";
import { json, SESSION, withUser } from "@/interfaces/http/api";
export const POST = (req: Request) => withUser(req, async (c) => {
  const jar = await cookies(), token = jar.get(SESSION)?.value;
  if (token) await c.accounts.revoke(token);
  jar.delete(SESSION);
  return json({ ok: true });
});
