"use client";
import { ALLERGENS } from "@/domain/types";
import { CITIES } from "@/domain/cities";

export const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
/** "10:00-23:00" as people say it: "10 am to 11 pm". */
export const hours = (s: string) => s.split("-").map((t) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h % 24 < 12 ? "am" : "pm"}`; }).join(" to ");
/** Browsers offer crypto.randomUUID and the clipboard only on https and localhost. Twiggy also has to work on a plain network address. */
export const uuid = () => crypto.randomUUID?.() ?? "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (d) => (+d ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (+d / 4)))).toString(16));
export async function copyText(text: string) {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  const box = Object.assign(document.createElement("textarea"), { value: text }), back = document.activeElement as HTMLElement | null;
  document.body.append(box); box.select();
  const ok = document.execCommand("copy");
  box.remove(); back?.focus();
  if (!ok) throw new Error("Your browser blocked copying. Select the text and copy it yourself.");
}
export { baseName, SIZE } from "@/domain/menu";
/** Eval addresses already end with the city. */
export const fullAddress = (address: string, city: string) => (address.toLowerCase().includes(city.toLowerCase()) ? address : `${address}, ${city}`);
export interface Me { name: string; email: string; address: string; city: string; diet: string; allergens: string[]; budget: number }
export const DIET_LABEL: Record<string, string> = { veg: "Vegetarian", jain: "Jain", eggetarian: "Vegetarian and egg", nonveg: "Everything" };
export const allergenLabel = (a: string) => ({ tree_nut: "Tree nuts", peanut: "Peanuts", egg: "Eggs" })[a] ?? a[0].toUpperCase() + a.slice(1);

/** The mark printed on every food packet in India: green dot for veg, brown triangle for non-veg. */
export function VegMark({ type }: { type: string }) {
  const label = type === "veg" ? "Vegetarian" : type === "egg" ? "Contains egg" : "Non-vegetarian";
  const color = type === "veg" ? "#0a7a3b" : type === "egg" ? "#b87900" : "#8a3216";
  return (
    <svg className="vegmark" viewBox="0 0 16 16" role="img" aria-label={label}>
      <rect x="1" y="1" width="14" height="14" rx="2" fill="#fff" stroke={color} strokeWidth="1.6" />
      {type === "veg" || type === "egg" ? <circle cx="8" cy="8" r="3.6" fill={color} /> : <path d="M8 4l4.2 7.6H3.8z" fill={color} />}
    </svg>
  );
}

export class ApiError extends Error { constructor(message: string, readonly code: string, readonly details: any = {}) { super(message); } }
export async function api<T = any>(path: string, method = "GET", body?: unknown): Promise<T> {
  let res: Response;
  try { res = await fetch(path, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined }); }
  catch { throw new ApiError("Can't reach Twiggy. Check your connection and try again.", "OFFLINE"); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.error?.code === "UNAUTHENTICATED" && !path.startsWith("/api/auth")) location.reload(); // the session ended
  if (!res.ok) throw new ApiError(data.error?.message ?? "Twiggy had a problem. Try again.", data.error?.code ?? "INTERNAL", data.error);
  return data;
}

/** Food rules and delivery details, shared by sign-up and account. */
export function ProfileFields({ me }: { me?: Me }) {
  return (
    <>
      <fieldset>
        <legend>What do you eat?</legend>
        <div className="chips">
          {Object.entries(DIET_LABEL).map(([v, label]) => (
            <label key={v} className="chip"><input type="radio" name="diet" value={v} defaultChecked={(me?.diet ?? "veg") === v} />{label}</label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>Allergies</legend>
        <div className="chips">
          {ALLERGENS.map((a) => (
            <label key={a} className="chip warn"><input type="checkbox" name="allergens" value={a} defaultChecked={me?.allergens.includes(a)} />{allergenLabel(a)}</label>
          ))}
        </div>
        <p className="hint">Twiggy blocks dishes listing these. Restaurants don't label fish, sesame or mustard, so we can't check for them.</p>
      </fieldset>
      <div className="row">
        <label className="field">City
          <select name="city" defaultValue={me?.city ?? "Bengaluru"}>{Object.keys(CITIES).map((c) => <option key={c}>{c}</option>)}</select>
        </label>
        <label className="field">Usual budget per meal, ₹
          <input name="budget" type="number" inputMode="numeric" min={50} max={100000} required defaultValue={me?.budget ?? 500} />
        </label>
      </div>
      <label className="field">Delivery address
        <input name="address" autoComplete="street-address" required minLength={5} maxLength={200} defaultValue={me?.address} placeholder="Flat, building, street, area" />
      </label>
    </>
  );
}
export function readProfile(form: HTMLFormElement) {
  const f = new FormData(form);
  return { diet: f.get("diet"), allergens: f.getAll("allergens"), city: f.get("city"), budget: Number(f.get("budget")), address: f.get("address") };
}
