import { cookies } from "next/headers";
import { z } from "zod";
import { allow, json, SESSION, withUser } from "@/interfaces/http/api";
export const POST = (req: Request) => withUser(req, async (c, u) => {
  const { password } = z.object({ password: z.string().max(200) }).parse(await req.json());
  if (!allow(`password:${u}`, 8)) return json({ error: { code: "RATE_LIMITED", message: "Too many attempts. Wait a minute." } }, 429);
  await c.accounts.deleteAccount(u, password);
  (await cookies()).delete(SESSION);
  return json({ ok: true });
});
