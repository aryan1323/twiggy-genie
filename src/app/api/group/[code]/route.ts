import { cookies } from "next/headers";
import { z } from "zod";
import { guestSchema } from "@/application/groups";
import { container, type Container } from "@/container";
import { allow, clientIp, handle, json, sameOrigin, SESSION } from "@/interfaces/http/api";

type Ctx = { params: Promise<{ code: string }> };
/** The friends' side: no account, only the link and a cookie that says which friend this is. */
const guest = (req: Request, ctx: Ctx, fn: (c: Container, code: string, cookie: string, token?: string) => Promise<unknown>) => handle(async () => {
  const { code } = await ctx.params, c = container(), jar = await cookies();
  if (req.method !== "GET" && !sameOrigin(req)) return json({ error: { code: "FORBIDDEN", message: "Cross-site request refused" } }, 403);
  if (!/^[\w-]{16}$/.test(code)) return json({ error: { code: "NOT_FOUND", message: "This group link does not exist. Ask your friend for a new one." } }, 404);
  if (!allow(`group:${req.method}:${clientIp(req)}`, req.method === "GET" ? 300 : 60)) return json({ error: { code: "RATE_LIMITED", message: "Too many requests. Wait a minute." } }, 429);
  const cookie = `twiggy_guest_${code}`, before = jar.get(cookie)?.value, token = (await fn(c, code, cookie, before) as string | undefined) ?? before;
  return json(await c.groups.view(code, token, await c.accounts.authenticate(jar.get(SESSION)?.value)));
});
export const GET = (req: Request, ctx: Ctx) => guest(req, ctx, async () => undefined);
export const POST = (req: Request, ctx: Ctx) => guest(req, ctx, async (c, code, cookie) => {
  const token = await c.groups.join(code, guestSchema.parse(await req.json()));
  (await cookies()).set(cookie, token, { httpOnly: true, sameSite: "lax", secure: process.env.COOKIE_SECURE === "true", path: "/api/group", maxAge: 86400 });
  return token;
});
export const PATCH = (req: Request, ctx: Ctx) => guest(req, ctx, async (c, code, _, token) => {
  const b = z.object({ dish_id: z.string().max(20), quantity: z.number().int().min(0).max(50) }).parse(await req.json());
  await c.groups.setItem(code, token, b.dish_id, b.quantity);
});
