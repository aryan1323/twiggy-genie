"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { isLive, STATUS_TEXT } from "./CartPanel";
import { ConnectBand } from "./Connect";
import { DishAdd } from "./DishAdd";
import { useFlip } from "./motion";
import { arrives } from "./Orders";
import { cuisinePhoto, Photo } from "./Photo";
import { Failed, Grid, Rating, Skeleton, type Card } from "./RestaurantCard";
import { useLoad, useStore } from "./Shell";
import { rupees, VegMark } from "./shared";

const CUISINES = ["South Indian", "North Indian", "Biryani", "Chinese", "Street Food", "Healthy", "Seafood", "Desserts"];
const FILTERS: [key: string, value: string, label: string][] = [
  ["open", "1", "Open now"], ["favourites", "1", "Favourites"], ["veg", "1", "Veg only"], ["spicy", "1", "Spicy"], ["min_rating", "4.5", "Rated 4.5+"], ["max_eta", "45", "Under 45 min"], ["max_price", "250", "Dishes under ₹250"],
];
interface Hit { dish_id: string; name: string; veg_type: string; price: number; rating: number; eta_minutes: number; restaurant_id: string; restaurant_name: string }
export interface Browse { restaurants: Card[]; hidden_dishes: number; dishes: Hit[] }

export function Home() {
  const params = useSearchParams(), router = useRouter(), { me } = useStore(), grid = useFlip<HTMLDivElement>(), hits = useFlip<HTMLUListElement>();
  const { data, error, stale, reload } = useLoad<Browse>(`/api/browse?${params}`);
  const set = (key: string, value: string | null) => {
    const p = new URLSearchParams(params);
    if (value) p.set(key, value); else p.delete(key);
    router.replace(`/${p.size ? `?${p}` : ""}`, { scroll: false });
  };
  const q = params.get("q"), cuisine = params.get("cuisine"), filtered = [...params.keys()].some((k) => k !== "sort");
  const meat = me.diet === "nonveg", vegOnly = me.diet === "veg" || me.diet === "jain";
  return (
    <main className="page">
      {!q && <><OnTheWay /><Hero />{!filtered && <ConnectBand />}</>}
      <section className="cuisines" aria-label="Cuisines">{CUISINES.map((c) => <button key={c} aria-pressed={cuisine === c} onClick={() => set("cuisine", cuisine === c ? null : c)}><Photo name={cuisinePhoto(c, meat)} sizes="120px" eager />{c}</button>)}</section>
      {!filtered && <><Again /><Picks /></>}
      <div className="filters" role="group" aria-label="Filters">
        {FILTERS.filter(([k]) => !(k === "veg" && vegOnly)).map(([k, v, label]) => <button key={k} className="toggle" aria-pressed={params.get(k) === v} onClick={() => set(k, params.get(k) === v ? null : v)}>{label}</button>)}
        <label>Sort by <select value={params.get("sort") ?? "rating"} onChange={(e) => set("sort", e.target.value === "rating" ? null : e.target.value)}><option value="rating">Rating</option><option value="time">Delivery time</option><option value="price">Price, low to high</option></select></label>
      </div>
      {error && !data ? <Failed text={error} retry={reload} /> : !data ? <Skeleton /> : (
        <div className={stale ? "results busy" : "results"} aria-busy={stale}>
          <h2 role="status">{q ? `${data.restaurants.length} ${data.restaurants.length === 1 ? "restaurant" : "restaurants"} for “${q}”` : cuisine ? `${cuisine} in ${me.city}` : `Restaurants in ${me.city}`}</h2>
          {data.hidden_dishes > 0 && <p className="hint">{data.hidden_dishes} dishes don’t fit your <Link href="/account">food rules</Link>, so they aren’t counted here.</p>}
          {data.dishes.length > 0 && <ul className="dish-hits" ref={hits}>{data.dishes.map((d) => (
            <li key={d.dish_id} data-flip={d.dish_id}><Photo name={d.name} sizes="96px" /><div><b><VegMark type={d.veg_type} />{d.name}</b><Link href={`/restaurants/${d.restaurant_id}`}>{d.restaurant_name}</Link><span className="facts"><b>{rupees(d.price)}</b><Rating value={d.rating} /><span>{d.eta_minutes} min</span></span></div><DishAdd dish={d} /></li>
          ))}</ul>}
          {data.restaurants.length ? <Grid list={data.restaurants} box={grid} /> : (
            <div className="empty"><h2>Nothing matches</h2><p>{q ? `No dish or restaurant in ${me.city} fits “${q}” with these filters and your food rules.` : "Try removing a filter."}</p>
              <div>{filtered && <button className="primary" onClick={() => router.replace("/")}>Clear search and filters</button>}{q && <Link className="link" href={`/genie?ask=${encodeURIComponent(q)}`}>Ask Genie for “{q}”</Link>}</div></div>
          )}
        </div>
      )}
    </main>
  );
}

function Hero() {
  const { me, usual, add, showCart } = useStore(), router = useRouter(), [wish, setWish] = useState("");
  return (
    <section className="hero leaf">
      <Photo name={me.diet === "nonveg" ? "Hyderabadi Chicken Biryani" : "Masala Dosa"} sizes="(max-width: 980px) 100vw, 700px" eager />
      <div>
        <h1>What are you hungry for, {me.name.split(" ")[0]}?</h1>
        <form onSubmit={(e) => { e.preventDefault(); if (wish.trim()) router.push(`/genie?ask=${encodeURIComponent(wish.trim())}`); }}>
          <input aria-label="Tell Genie what you want" value={wish} onChange={(e) => setWish(e.target.value)} maxLength={1000} placeholder="Something light under ₹300" /><button className="primary">Ask Genie</button>
        </form>
        {usual && <button className="link" onClick={async () => { await add({ dish_id: usual.dish_id, name: usual.name }); showCart(true); }}>Add your usual: {usual.name} from {usual.restaurant_name}</button>}
      </div>
    </section>
  );
}

function OnTheWay() {
  const live = useStore().orders.filter(isLive);
  return live.map((o) => <Link key={o.id} className="on-the-way" href={`/orders/${o.id}`}><Photo name={o.items[0]?.name ?? ""} sizes="56px" /><span><b>{STATUS_TEXT[o.status]}</b>{o.restaurant_name}, expected by {arrives(o)}</span><em>Track order</em></Link>);
}

/** The last meal from each place you've ordered from. */
function Again() {
  const { orders, reorder } = useStore(), seen = new Set<string>();
  const list = orders.filter((o) => o.status === "DELIVERED" && !seen.has(o.restaurant_id) && seen.add(o.restaurant_id)).slice(0, 4);
  if (!list.length) return null;
  return <section className="shelf"><h2>Order again</h2><ul className="again">{list.map((o) => <li key={o.id}><Photo name={o.items[0].name} sizes="72px" /><div><b>{o.restaurant_name}</b><small>{o.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}</small></div><button className="add" onClick={() => reorder(o)} aria-label={`Order again from ${o.restaurant_name}`}>{rupees(o.total)}</button></li>)}</ul></section>;
}

function Picks() {
  const { data, error } = useLoad<{ meal: string; dishes: Hit[] }>("/api/picks");
  if (error || (data && data.dishes.length < 3)) return null; // a bonus, so it never gets in the way
  return (
    <section className="shelf"><h2>{data ? `Good for ${data.meal}` : "Picking dishes for you"}</h2>
      <div className="picks" tabIndex={0} role="group" aria-label="Suggested dishes">{data ? data.dishes.map((d) => (
        <article key={d.dish_id} className="pick"><Photo name={d.name} sizes="220px" /><h3><VegMark type={d.veg_type} />{d.name}</h3><Link href={`/restaurants/${d.restaurant_id}`}>{d.restaurant_name}</Link>
          <p className="facts"><Rating value={d.rating} /><span>{d.eta_minutes} min</span></p><p className="buy"><b>{rupees(d.price)}</b><DishAdd dish={d} /></p></article>
      )) : Array.from({ length: 6 }, (_, i) => <div key={i} className="pick"><div className="ghost" /></div>)}</div>
    </section>
  );
}
