import { cookies } from "next/headers";
import { z } from "zod";
import { allow, json, SESSION, withUser } from "@/interfaces/http/api";
const body = z.object({ current: z.string().max(200), next: z.string().min(8, "Use at least 8 characters").max(200) });
export const POST = (req: Request) => withUser(req, async (c, u) => {
  const b = body.parse(await req.json());
  if (!allow(`password:${u}`, 8)) return json({ error: { code: "RATE_LIMITED", message: "Too many attempts. Wait a minute." } }, 429);
  await c.accounts.changePassword(u, b.current, b.next, (await cookies()).get(SESSION)?.value);
  return json({ ok: true });
});
