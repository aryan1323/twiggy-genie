import { cookies } from "next/headers";
import { z } from "zod";
import { container, type Container } from "@/container";
import { isDomainError } from "@/domain/types";

export const SESSION = "twiggy_session";
export const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const statusFor: Partial<Record<string, number>> = { NOT_FOUND: 404, INVALID_INPUT: 400 };

export const bearer = (req: Request) => req.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];

/** Fixed-window limiter in memory. One process, so one counter. */
const hits = new Map<string, { n: number; until: number }>();
export function allow(key: string, max: number, seconds = 60) {
  const now = Date.now();
  if (hits.size > 5000) for (const [k, v] of hits) if (v.until < now) hits.delete(k);
  const h = hits.get(key);
  if (!h || h.until < now) { hits.set(key, { n: 1, until: now + seconds * 1000 }); return true; }
  return ++h.n <= max;
}
/** The last hop is the one our own proxy added; earlier entries can be made up by the caller. */
export const clientIp = (req: Request) => req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() ?? "local";

/** Cookies are sent by browsers automatically, so cookie requests that change data must come from our own pages. */
export function sameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  return !origin || new URL(origin).host === (req.headers.get("x-forwarded-host") ?? req.headers.get("host"));
}

export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try { return await fn(); } catch (e) {
    if (isDomainError(e)) return json({ error: { code: e.code, message: e.message, ...e.details } }, statusFor[e.code] ?? 409);
    if (e instanceof z.ZodError) return json({ error: { code: "INVALID_INPUT", message: e.issues.map((i) => i.message).join(". "), fields: e.issues.map((i) => i.path.join(".")) } }, 400);
    if (e instanceof SyntaxError) return json({ error: { code: "INVALID_INPUT", message: "The request body is not valid JSON" } }, 400);
    console.error(JSON.stringify({ level: "error", at: "http", message: (e as Error).message, stack: (e as Error).stack }));
    return json({ error: { code: "INTERNAL", message: "Twiggy had a problem. Try again." } }, 500);
  }
}
export async function withUser(req: Request, fn: (c: Container, userId: string) => Promise<Response>): Promise<Response> {
  return handle(async () => {
    const c = container(), header = bearer(req);
    if (!header && req.method !== "GET" && !sameOrigin(req)) return json({ error: { code: "FORBIDDEN", message: "Cross-site request refused" } }, 403);
    const userId = await c.accounts.authenticate(header ?? (await cookies()).get(SESSION)?.value);
    if (!userId) return json({ error: { code: "UNAUTHENTICATED", message: "Log in first" } }, 401);
    return fn(c, userId);
  });
}
export async function setSession(token: string) {
  (await cookies()).set(SESSION, token, { httpOnly: true, sameSite: "lax", secure: process.env.COOKIE_SECURE === "true", path: "/", maxAge: 14 * 86400 });
}
