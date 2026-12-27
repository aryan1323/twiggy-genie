import { profileSchema } from "@/application/accounts";
import { json, withUser } from "@/interfaces/http/api";
export const GET = (req: Request) => withUser(req, async (c, u) => json(await c.accounts.me(u)));
export const PUT = (req: Request) => withUser(req, async (c, u) => {
  await c.accounts.updateProfile(u, profileSchema.parse(await req.json()));
  return json(await c.accounts.me(u));
});
