import { evalProfileSchema } from "@/application/accounts";
import { container } from "@/container";
import { allow, clientIp, handle, json } from "@/interfaces/http/api";

/** Creates a throwaway user for automated tests. It can never return a token for a real account. */
export const POST = (req: Request) => handle(async () => {
  if (!allow(`eval:${clientIp(req)}`, 300)) return json({ error: { code: "RATE_LIMITED", message: "Too many test users. Wait a minute." } }, 429);
  return json({ token: await container().accounts.createEvalUser(evalProfileSchema.parse(await req.json())) });
});
