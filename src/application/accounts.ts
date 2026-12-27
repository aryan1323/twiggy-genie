import { z } from "zod";
import { CITIES, normaliseCity } from "@/domain/cities";
import { distanceKm } from "@/domain/eta";
import { normaliseAllergen } from "@/domain/language";
import { DIETS, DomainError, type Allergen } from "@/domain/types";
import { hashPassword, newToken, sha256, verifyPassword } from "@/infrastructure/crypto";
import type { Database } from "@/infrastructure/db";
import { profileRepo } from "@/infrastructure/repositories";
import { DEMO_PASSWORD, DEMO_USERS, isDemo } from "./demo";

const diet = z.string().transform((s) => s.trim().toLowerCase().replace(/[\s_-]/g, ""))
  .transform((s) => ({ vegetarian: "veg", nonvegetarian: "nonveg", egg: "eggetarian" })[s] ?? s).pipe(z.enum(DIETS));
/** An allergen we cannot enforce is rejected. Silently dropping one would be dangerous. */
const allergens = z.array(z.string()).default([]).transform((list, ctx): Allergen[] => {
  const out = new Set<Allergen>();
  for (const raw of list) {
    const hit = normaliseAllergen(raw);
    if (hit) hit.forEach((a) => out.add(a));
    else ctx.addIssue({ code: "custom", message: `Unknown allergen "${raw}". Twiggy tracks peanut, tree_nut, dairy, gluten, soy, egg and shellfish.` });
  }
  return [...out];
});
const city = z.string().transform((s, ctx) => {
  const c = normaliseCity(s);
  if (!c) { ctx.addIssue({ code: "custom", message: `Twiggy delivers in ${Object.keys(CITIES).join(", ")}.` }); return z.NEVER; }
  return c;
});
const budget = z.coerce.number().int().min(50).max(100_000);

export const evalProfileSchema = z.object({
  diet: diet.default("nonveg"), allergens, city: city.default("Bengaluru"), budget: budget.nullish().transform((b) => b ?? 500),
});
export const profileSchema = z.object({
  address: z.string().trim().min(5, "Enter your full delivery address").max(200), city, diet, allergens, budget,
  lat: z.number().optional(), lng: z.number().optional(),
});
export const signupSchema = profileSchema.extend({
  name: z.string().trim().min(1, "Enter your name").max(60),
  email: z.email("Enter a valid email address").transform((s) => s.toLowerCase()),
  password: z.string().min(8, "Use at least 8 characters").max(200),
});
export const addressSchema = z.object({
  label: z.string().trim().min(1, "Name this address").max(30), address: z.string().trim().min(5, "Enter your full delivery address").max(200), city,
});
export interface SavedAddress { id: string; label: string; address: string; city: string; current: boolean }
export type TokenKind = "session" | "mcp" | "eval";
const TTL_DAYS: Record<TokenKind, number> = { session: 14, mcp: 90, eval: 7 };

export class Accounts {
  constructor(private readonly db: Database) {}

  private place(p: { city: string; lat?: number; lng?: number }) {
    const centre = CITIES[p.city];
    if (p.lat === undefined || p.lng === undefined) return centre;
    const point = { lat: p.lat, lng: p.lng };
    if (distanceKm(point, centre) > 40) throw new DomainError("INVALID_INPUT", `That location is not in ${p.city}`);
    return point;
  }
  private async create(u: { email: string; name: string; hash: string | null }, p: z.output<typeof profileSchema>) {
    const at = this.place(p);
    return this.db.transaction(async (tx) => {
      const r = await tx.query("INSERT INTO users (email,name,password_hash) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id", [u.email, u.name, u.hash]);
      if (!r.rowCount) throw new DomainError("INVALID_INPUT", "An account with this email already exists. Log in instead.");
      await tx.query("INSERT INTO profiles VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        [r.rows[0].id, p.address, p.city, at.lat, at.lng, p.diet, p.allergens, p.budget]);
      return r.rows[0].id as string;
    });
  }
  async signup(input: z.output<typeof signupSchema>) {
    const id = await this.create({ email: input.email, name: input.name, hash: await hashPassword(input.password) }, input);
    return this.issueToken(id, "session");
  }
  /** Creates the public test logins, and puts back any food rules a visitor changed. */
  async seedDemo() {
    for (const { email, name, ...rules } of DEMO_USERS) {
      const p = { ...rules, address: `City centre, ${rules.city}` };
      const [u] = await this.db.query("SELECT id FROM users WHERE email=$1", [email]);
      if (u) await this.updateProfile(u.id, p); else await this.create({ email, name, hash: await hashPassword(DEMO_PASSWORD) }, p);
    }
  }
  /** Anyone can use these logins, so nobody may lock the others out. */
  private async notDemo(userId: string) {
    const [u] = await this.db.query("SELECT email FROM users WHERE id=$1", [userId]);
    if (u && isDemo(u.email)) throw new DomainError("INVALID_INPUT", "This is a shared test login, so its password and account can't be changed.");
  }
  async login(email: string, password: string) {
    const [u] = await this.db.query("SELECT id,password_hash FROM users WHERE email=$1", [email.trim().toLowerCase()]);
    if (!(await verifyPassword(password, u?.password_hash ?? null))) return null;
    return this.issueToken(u.id, "session");
  }
  async createEvalUser(p: z.output<typeof evalProfileSchema>) {
    const id = await this.create(
      { email: `eval-${newToken().slice(4, 24).toLowerCase()}@eval.invalid`, name: "Eval user", hash: null },
      { ...p, address: `City centre, ${p.city}` });
    return this.issueToken(id, "eval");
  }
  async issueToken(userId: string, kind: TokenKind, label = "") { return (await this.addToken(userId, kind, label)).token; }
  /** The id lets the page show which key is waiting, connected or being disconnected. */
  connectAgent(userId: string, label: string) { return this.addToken(userId, "mcp", label); }
  private async addToken(userId: string, kind: TokenKind, label: string): Promise<{ id: string; token: string }> {
    const token = newToken();
    const [row] = await this.db.query("INSERT INTO tokens (user_id,hash,kind,label,expires_at) VALUES ($1,$2,$3,$4,now()+make_interval(days=>$5)) RETURNING id",
      [userId, sha256(token), kind, label.slice(0, 60), TTL_DAYS[kind]]);
    return { id: row.id, token };
  }
  async authenticate(token: string | null | undefined): Promise<string | null> {
    if (!token) return null;
    const [t] = await this.db.query("SELECT id,user_id,kind='mcp' AND (last_used_at IS NULL OR last_used_at<now()-interval '1 minute') AS note FROM tokens WHERE hash=$1 AND expires_at>now()", [sha256(token)]);
    if (t?.note) await this.db.query("UPDATE tokens SET last_used_at=now() WHERE id=$1", [t.id]);
    return t?.user_id ?? null;
  }
  revoke(token: string) { return this.db.query("DELETE FROM tokens WHERE hash=$1", [sha256(token)]); }
  revokeById(userId: string, id: string) { return this.db.query("DELETE FROM tokens WHERE id=$1 AND user_id=$2 AND kind='mcp'", [id, userId]); }
  listMcpTokens(userId: string) {
    return this.db.query("SELECT id,label,created_at,expires_at,last_used_at FROM tokens WHERE user_id=$1 AND kind='mcp' AND expires_at>now() ORDER BY created_at DESC", [userId]);
  }
  async me(userId: string) {
    const [u] = await this.db.query("SELECT name,email FROM users WHERE id=$1", [userId]);
    const p = await profileRepo.get(this.db, userId);
    return { name: u.name as string, email: u.email as string, address: p.address, city: p.city, diet: p.diet, allergens: p.allergens, budget: p.budget };
  }
  private async checkPassword(userId: string, password: string) {
    const [u] = await this.db.query("SELECT password_hash FROM users WHERE id=$1", [userId]);
    if (!(await verifyPassword(password, u?.password_hash ?? null))) throw new DomainError("WRONG_PASSWORD", "Your current password is not right");
  }
  /** Signs out every other browser. Connected assistants keep working; they are managed separately. */
  async changePassword(userId: string, current: string, next: string, keepToken?: string) {
    await this.notDemo(userId);
    await this.checkPassword(userId, current);
    const hash = await hashPassword(next);
    await this.db.transaction(async (tx) => {
      await tx.query("UPDATE users SET password_hash=$2 WHERE id=$1", [userId, hash]);
      await tx.query("DELETE FROM tokens WHERE user_id=$1 AND kind='session' AND hash<>$2", [userId, sha256(keepToken ?? "")]);
    });
  }
  async deleteAccount(userId: string, password: string) {
    await this.notDemo(userId);
    await this.checkPassword(userId, password);
    await this.db.query("DELETE FROM users WHERE id=$1", [userId]); // everything the user owns goes with it
  }
  /** The address in use lives on the profile, so every assistant and check sees the same one. This list is what it can be switched to. */
  async addresses(userId: string): Promise<SavedAddress[]> {
    const p = await profileRepo.get(this.db, userId);
    await this.keepAddress(userId, p);
    return (await this.db.query("SELECT id,label,address,city FROM addresses WHERE user_id=$1 ORDER BY added_at", [userId]))
      .map((a) => ({ ...a, current: a.address === p.address && a.city === p.city })) as SavedAddress[];
  }
  private keepAddress(userId: string, p: { address: string; city: string }) {
    return this.db.query(`INSERT INTO addresses (user_id,label,address,city)
      SELECT $1, CASE WHEN EXISTS (SELECT 1 FROM addresses WHERE user_id=$1) THEN 'Other' ELSE 'Home' END, $2, $3 ON CONFLICT DO NOTHING`, [userId, p.address, p.city]);
  }
  /** Saves an address and delivers there from now on. */
  async addAddress(userId: string, a: z.output<typeof addressSchema>) {
    await this.addresses(userId); // keeps the one in use now
    const [{ n }] = await this.db.query("SELECT count(*)::int n FROM addresses WHERE user_id=$1", [userId]);
    if (n >= 10) throw new DomainError("INVALID_INPUT", "You can save 10 addresses. Remove one first.");
    const [x] = await this.db.query(`INSERT INTO addresses (user_id,label,address,city) VALUES ($1,$2,$3,$4)
      ON CONFLICT (user_id,city,address) DO UPDATE SET label=excluded.label RETURNING id`, [userId, a.label, a.address, a.city]);
    await this.useAddress(userId, x.id as string);
  }
  async useAddress(userId: string, id: string) {
    const [a] = await this.db.query("SELECT address,city FROM addresses WHERE id::text=$1 AND user_id=$2", [id, userId]);
    if (!a) throw new DomainError("NOT_FOUND", "That address is no longer saved");
    const at = CITIES[a.city as string];
    // Unchanged when it is already in use, which keeps an exact saved point.
    await this.db.query("UPDATE profiles SET address=$2,city=$3,lat=$4,lng=$5 WHERE user_id=$1 AND (address,city) IS DISTINCT FROM ($2,$3)", [userId, a.address, a.city, at.lat, at.lng]);
  }
  async removeAddress(userId: string, id: string) {
    if ((await this.addresses(userId)).find((a) => a.id === id)?.current) throw new DomainError("INVALID_INPUT", "This is where your orders go now. Switch to another address first.");
    await this.db.query("DELETE FROM addresses WHERE id::text=$1 AND user_id=$2", [id, userId]);
  }
  async updateProfile(userId: string, p: z.output<typeof profileSchema>) {
    const old = await profileRepo.get(this.db, userId);
    // Keep the saved point when only other fields changed.
    const at = p.lat === undefined && p.city === old.city && p.address === old.address ? old : this.place(p);
    await this.db.query("UPDATE profiles SET address=$2,city=$3,lat=$4,lng=$5,diet=$6,allergens=$7,budget=$8 WHERE user_id=$1",
      [userId, p.address, p.city, at.lat, at.lng, p.diet, p.allergens, p.budget]);
  }
}
