import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const derive = promisify(scrypt) as (p: string, s: Buffer, n: number) => Promise<Buffer>;
export const newToken = () => `twg_${randomBytes(32).toString("base64url")}`;
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const newOrderId = () => `TW${randomBytes(5).toString("hex").toUpperCase()}`;

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString("base64")}.${(await derive(password, salt, 64)).toString("base64")}`;
}
export async function verifyPassword(password: string, stored: string | null) {
  // Always do the work, so response time does not reveal which emails exist.
  const [salt, hash] = (stored ?? `${Buffer.alloc(16).toString("base64")}.${Buffer.alloc(64).toString("base64")}`).split(".");
  const ok = timingSafeEqual(await derive(password, Buffer.from(salt, "base64"), 64), Buffer.from(hash, "base64"));
  return ok && stored !== null;
}
