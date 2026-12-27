import { z } from "zod";
import { container } from "@/container";
import { allow, clientIp, handle, json, setSession } from "@/interfaces/http/api";

const body = z.object({ email: z.string().max(200), password: z.string().max(200) });
export const POST = (req: Request) => handle(async () => {
  const { email, password } = body.parse(await req.json());
  if (!allow(`login:${clientIp(req)}`, 20) || !allow(`login:${email.toLowerCase()}`, 8))
    return json({ error: { code: "RATE_LIMITED", message: "Too many attempts. Wait a minute." } }, 429);
  const token = await container().accounts.login(email, password);
  if (!token) return json({ error: { code: "UNAUTHENTICATED", message: "That email and password don't match" } }, 401);
  await setSession(token);
  return json({ ok: true });
});
