import { addressSchema } from "@/application/accounts";
import { json, withUser } from "@/interfaces/http/api";
export const GET = (req: Request) => withUser(req, async (c, u) => json({ addresses: await c.accounts.addresses(u) }));
export const POST = (req: Request) => withUser(req, async (c, u) => {
  await c.accounts.addAddress(u, addressSchema.parse(await req.json()));
  return json(await c.accounts.me(u), 201);
});
