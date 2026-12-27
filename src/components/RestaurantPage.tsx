"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { MENU_SORTS, menuGroups } from "@/domain/menu";
import { DishAdd } from "./DishAdd";
import { Icon } from "./Icon";
import { openChat, useChatEvent, usePageView } from "./pageView";
import { Photo } from "./Photo";
import { Failed, Heart, Rating } from "./RestaurantCard";
import { useLoad, useStore } from "./Shell";
import { allergenLabel, baseName, hours, rupees, SIZE, VegMark } from "./shared";

export interface MenuDish { dish_id: string; name: string; veg_type: string; jain_friendly: boolean; spice_level: number; allergens: string[]; price: number; prep_minutes: number; rating: number; eta_minutes: number; orderable: boolean; blocked_reason: string | null }
export interface Menu { restaurant_id: string; name: string; city: string; cuisine: string; rating: number; is_open: boolean; open_hours: string; distance_km: number; favourite: boolean; dishes: MenuDish[] }
const spice = (n: number) => (n === 0 ? "Not spicy" : `Spice ${n} of 5`);
const contains = (d: MenuDish) => (d.allergens.length ? `Contains ${d.allergens.map((a) => allergenLabel(a).toLowerCase()).join(", ")}` : "No listed allergens");

export function RestaurantPage({ id }: { id: string }) {
  const { data: m, error, reload } = useLoad<Menu>(`/api/restaurants/${encodeURIComponent(id)}/menu`), { cart, group, startGroup, showCart } = useStore();
  const [find, setFind] = useState(""), [all, setAll] = useState(false), [mild, setMild] = useState(false), [sort, setSort] = useState<(typeof MENU_SORTS)[number]>("menu"), [viewing, setViewing] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null); // the dish the chat was opened for
  usePageView({ title: m?.name, find, mild, all, sort, dish: viewing ?? asking ?? undefined });
  useChatEvent("closed", () => setAsking(null));
  if (error && !m) return <main className="page"><Failed text={error} retry={reload} /></main>;
  if (!m) return <main className="page"><div className="ghost tall" aria-label="Loading" /></main>;
  const inCart = new Set(cart.items.map((i) => i.dish_id));
  const blocked = new Set(m.dishes.filter((d) => !d.orderable).map((d) => baseName(d.name))).size, showAll = all || !m.is_open;
  const groups = menuGroups(m.dishes, inCart, { find, mild, all: showAll, sort });
  const usable = m.dishes.filter((d) => d.orderable), names = [...new Set((usable.length ? usable : m.dishes).map((d) => baseName(d.name)))], quickest = usable.length ? Math.min(...usable.map((d) => d.eta_minutes)) : null;
  return (
    <main className="page menu">
      <header className="place">
        <div className="banner-photos">{names.slice(0, 3).map((n) => <Photo key={n} name={n} sizes="(max-width: 980px) 50vw, 420px" eager />)}</div>
        <div><h1>{m.name}</h1><p className="facts"><Rating value={m.rating} /><span>{m.cuisine}</span><span>{m.distance_km} km away</span>{quickest && <span>from {quickest} min</span>}<span>{hours(m.open_hours)}</span></p>{m.is_open && <button className="quiet with-friends" onClick={() => (group?.restaurant_id === m.restaurant_id ? showCart(true) : startGroup(m.restaurant_id))}><Icon name="group" />{group?.restaurant_id === m.restaurant_id ? "See your group order" : "Order with friends"}</button>}</div><Heart id={m.restaurant_id} name={m.name} on={m.favourite} />
      </header>
      {!m.is_open && <p className="banner">Closed. You can read the menu, but {m.name} isn’t taking orders.</p>}
      <div className="filters">
        <input type="search" aria-label={`Search the menu at ${m.name}`} placeholder="Search this menu" value={find} onChange={(e) => setFind(e.target.value)} />
        <button className="toggle" aria-pressed={mild} onClick={() => setMild(!mild)}>Mild only</button>
        {blocked > 0 && m.is_open && <button className="toggle" aria-pressed={all} onClick={() => setAll(!all)}>Show {blocked} {blocked === 1 ? "dish" : "dishes"} I can’t eat</button>}
        <label>Sort by <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}><option value="menu">Menu order</option><option value="price">Price</option><option value="rating">Rating</option><option value="time">Fastest</option></select></label>
      </div>
      {!groups.size && <div className="empty"><h2>No dishes to show</h2><p>{find || mild ? "Nothing here matches your search." : <>Nothing on this menu fits your <Link href="/account">food rules</Link>.</>}</p>{(find || mild) && <button className="primary" onClick={() => { setFind(""); setMild(false); }}>Clear search</button>}</div>}
      {[...groups].map(([name, dishes]) => {
        const main = dishes.find((d) => inCart.has(d.dish_id)) ?? dishes[0], others = dishes.length - 1, size = main.name.match(SIZE)?.[1];
        return (
          <section key={name} className={`dish-group${main.orderable ? "" : " no"}`}>
            <div><h2><VegMark type={main.veg_type} />{name}</h2>
              <p className="price">{rupees(main.price)}{size && <small>{size}</small>}</p>
              <p className="facts"><Rating value={main.rating} /><span>{spice(main.spice_level)}</span><span>{main.eta_minutes} min</span></p>
              <p className="hint">{contains(main)}</p>
              {main.blocked_reason && m.is_open && <p className="why">{main.blocked_reason}</p>}
              {others > 0 && <button className="link" onClick={() => setViewing(name)} aria-label={`${others} more ${others === 1 ? "option" : "options"} for ${name}`}>{others} more {others === 1 ? "option" : "options"}</button>}</div>
            <div className="shot"><button className="zoom" onClick={() => setViewing(name)} aria-label={`See ${name}`}><Photo name={name} sizes="(max-width: 560px) 130px, 190px" /></button>{main.orderable ? <DishAdd dish={main} /> : <span className="cannot">Unavailable</span>}</div>
          </section>
        );
      })}
      {viewing && groups.has(viewing) && <DishSheet name={viewing} dishes={groups.get(viewing)!} onClose={() => setViewing(null)} onAsk={() => { setAsking(viewing); setViewing(null); openChat(); }} />}
    </main>
  );
}

function DishSheet({ name, dishes, onClose, onAsk }: { name: string; dishes: MenuDish[]; onClose: () => void; onAsk: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className="ask dish-sheet" aria-labelledby="dish-title" onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <Photo name={name} sizes="(max-width: 560px) 100vw, 480px" eager />
      <button className="round" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
      <div><h2 id="dish-title"><VegMark type={dishes[0].veg_type} />{name}</h2><p>{contains(dishes[0])}{dishes.every((d) => d.jain_friendly) ? ". Suitable for Jain diets" : ""}</p>
        <ul>{dishes.map((d) => <li key={d.dish_id}><span><b>{d.name.match(SIZE)?.[1] ?? "Standard"}</b><small>Rated {d.rating.toFixed(1)}, {spice(d.spice_level).toLowerCase()}, {d.eta_minutes} min</small></span><b>{rupees(d.price)}</b>{d.orderable ? <DishAdd dish={d} /> : <span className="cannot">Unavailable</span>}</li>)}</ul><button className="quiet" onClick={onAsk}>Ask Genie about this</button></div>
    </dialog>
  );
}
