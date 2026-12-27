import { signupSchema } from "@/application/accounts";
import { container } from "@/container";
import { allow, clientIp, handle, json, setSession } from "@/interfaces/http/api";

export const POST = (req: Request) => handle(async () => {
  if (!allow(`signup:${clientIp(req)}`, 10)) return json({ error: { code: "RATE_LIMITED", message: "Too many attempts. Wait a minute." } }, 429);
  await setSession(await container().accounts.signup(signupSchema.parse(await req.json())));
  return json({ ok: true });
});
