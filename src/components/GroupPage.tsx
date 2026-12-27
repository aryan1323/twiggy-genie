"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { GroupView } from "@/application/groups";
import type { OrderStatus } from "@/domain/order";
import { menuGroups } from "@/domain/menu";
import { ALLERGENS } from "@/domain/types";
import { STATUS_TEXT } from "./CartPanel";
import { People } from "./GroupBox";
import { Photo } from "./Photo";
import { allergenLabel, api, ApiError, DIET_LABEL, rupees, SIZE, VegMark } from "./shared";

/** What a friend sees after opening a shared link. No account needed. */
export function GroupPage({ code }: { code: string }) {
  const url = `/api/group/${encodeURIComponent(code)}`;
  const [v, setV] = useState<GroupView | null>(null), [error, setError] = useState(""), [gone, setGone] = useState(""), [busy, setBusy] = useState(false), [find, setFind] = useState(""), run = useRef(0), working = useRef(false);
  const load = useCallback(async () => {
    if (working.current) return;
    const id = ++run.current;
    try { const r = await api<GroupView>(url); if (id === run.current) { setV(r); setGone(""); } } catch (e) { if (id === run.current && e instanceof ApiError && e.code === "NOT_FOUND") setGone(e.message); }
  }, [url]);
  useEffect(() => { void load(); const t = setInterval(() => { if (!document.hidden) void load(); }, 4000); return () => { run.current++; clearInterval(t); }; }, [load]);
  async function send(method: string, body: unknown) {
    if (working.current) return;
    working.current = true; run.current++; setBusy(true); setError("");
    try { setV(await api<GroupView>(url, method, body)); } catch (e) { setError((e as Error).message); } finally { working.current = false; setBusy(false); void load(); }
  }
  const top = <Link href="/" className="wordmark">Twiggy</Link>;
  if (gone) return <main className="page group-page">{top}<header><h1>This link doesn’t work</h1><p>{gone}</p></header></main>;
  if (!v) return <main className="page group-page">{top}<div className="ghost tall" aria-label="Loading" /></main>;
  const mine = new Map(v.people.find((p) => p.id === v.you?.id)?.items.map((i) => [i.dish_id, i.quantity])), count = [...mine.values()].reduce((a, b) => a + b, 0);
  const alert = error && <p className="form-error" role="alert">{error}</p>, people = v.people.length > 0 && <section className="group-box"><h2>Who’s in</h2><People people={v.people} you={v.you?.id} /></section>;
  if (v.status !== "open") return (
    <main className="page group-page">{top}<header><h1>{v.order ? `${v.host} placed the order` : "This group order is closed"}</h1>
      <p role="status">{v.order ? `${v.restaurant.name}: ${STATUS_TEXT[v.order.status as OrderStatus].toLowerCase()}.` : `Nothing more can be added. Ask ${v.host} for a new link.`}</p></header>{people}</main>
  );
  if (!v.you) return (
    <main className="page group-page">{top}<header><h1>{v.host} is ordering from {v.restaurant.name}</h1><p>Add what you’d like to {v.host}’s cart. Only {v.host} can place the order.</p>{v.is_host && <p><b>This is your own group.</b> <Link href={`/restaurants/${v.restaurant.restaurant_id}`}>Go back to your cart</Link>, or join below as another person.</p>}</header>
      <form onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void send("POST", { name: f.get("name"), diet: f.get("diet"), allergens: f.getAll("allergens") }); }}>
        <label className="field">Your name<input name="name" required maxLength={24} autoComplete="given-name" /></label>
        <label className="field">What you eat<select name="diet" defaultValue="nonveg">{Object.entries(DIET_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <fieldset><legend>Your allergies</legend><div className="chips">{ALLERGENS.map((a) => <label key={a} className="chip warn"><input type="checkbox" name="allergens" value={a} />{allergenLabel(a)}</label>)}</div><p className="hint">You’ll only see dishes that don’t list these. Restaurants don’t label fish, sesame or mustard.</p></fieldset>
        {alert}<button className="primary" disabled={busy}>Join the order</button>
      </form>{people}</main>
  );
  const groups = menuGroups(v.dishes, new Set(mine.keys()), { find });
  return (
    <main className="page group-page">{top}<header><h1>Add your dishes, {v.you.name}</h1><p>From {v.restaurant.name}, for {v.host}’s order.{v.hidden > 0 && ` ${v.hidden} dishes are hidden because they don’t fit your food rules or ${v.host}’s.`}</p></header>
      {people}
      <input type="search" aria-label="Search this menu" placeholder="Search this menu" value={find} onChange={(e) => setFind(e.target.value)} />
      {alert}
      {!groups.size && <p>Nothing on this menu matches.</p>}
      <ul className="dish-hits">{[...groups.values()].flat().map((d) => { const n = mine.get(d.dish_id) ?? 0, set = (q: number) => send("PATCH", { dish_id: d.dish_id, quantity: q }); return (
        <li key={d.dish_id}><Photo name={d.name.replace(SIZE, "")} sizes="80px" /><div><b><VegMark type={d.veg_type} />{d.name}</b><span className="facts"><b>{rupees(d.price)}</b><span>Rated {d.rating.toFixed(1)}</span><span>{d.spice_level ? `Spice ${d.spice_level} of 5` : "Not spicy"}</span></span><small className="hint">{d.allergens.length ? `Contains ${d.allergens.map((a) => allergenLabel(a).toLowerCase()).join(", ")}` : "No listed allergens"}</small></div>
          {n ? <span className="qty"><button disabled={busy} onClick={() => set(n - 1)} aria-label={n === 1 ? `Remove ${d.name}` : `One less ${d.name}`}>−</button><output aria-label={`Quantity of ${d.name}`}>{n}</output><button disabled={busy || n >= 10} onClick={() => set(n + 1)} aria-label={`One more ${d.name}`}>+</button></span> : <button className="add" disabled={busy} aria-label={`Add ${d.name}`} onClick={() => set(1)}>Add</button>}</li>); })}</ul>
      {count > 0 && <p className="sum-up" role="status">{count} {count === 1 ? "dish" : "dishes"} added for you. {v.host} will place the order.</p>}
    </main>
  );
}
