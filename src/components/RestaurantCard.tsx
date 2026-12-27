"use client";
import Link from "next/link";
import { useState } from "react";
import { cuisinePhoto, Photo } from "./Photo";
import { useStore } from "./Shell";
import { api, rupees } from "./shared";

export interface Card { restaurant_id: string; name: string; cuisine: string; rating: number; is_open: boolean; open_hours: string; favourite: boolean; distance_km: number; eta_minutes: number; from_price: number; dish_count: number; top_dishes: string[] }

export function Heart({ id, name, on: initial, onChange }: { id: string; name: string; on: boolean; onChange?: (on: boolean) => void }) {
  const { toast } = useStore(), [on, setOn] = useState(initial);
  async function toggle() {
    const next = !on; setOn(next);
    try { await api(`/api/favourites/${id}`, next ? "PUT" : "DELETE"); onChange?.(next); } catch (e) { setOn(!next); toast((e as Error).message, true); }
  }
  return <button className="heart" aria-pressed={on} aria-label={`Favourite ${name}`} onClick={toggle}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5C5 15.5 2.5 12 2.5 8.4 2.5 5.500 4.700 3.500 7.300 3.500c2 0 3.700 1.100 4.700 3 1-1.900 2.700-3 4.700-3 2.600 0 4.800 2 4.800 4.900 0 3.600-2.500 7.100-9.500 12.100z" /></svg></button>;
}
export const Rating = ({ value }: { value: number }) => <span className="rating" aria-label={`Rated ${value} out of 5`}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1.800l2.500 5.300 5.700.7-4.200 4 1.100 5.800L10 14.700l-5.100 2.900L6 11.800l-4.200-4 5.700-.7z" /></svg>{value.toFixed(1)}</span>;

/** One picture per card, avoiding the ones just used, so neighbours don't look the same. */
export function cardPhotos(list: Card[]): string[] {
  const out: string[] = [];
  for (const r of list) {
    const near = out.slice(-5), options = r.top_dishes.length ? r.top_dishes : [cuisinePhoto(r.cuisine)];
    out.push(options.find((d) => !near.includes(d)) ?? options[out.length % options.length]);
  }
  return out;
}
export function RestaurantCard({ r, photo, i = 0, onFavourite }: { r: Card; photo?: string; i?: number; onFavourite?: (on: boolean) => void }) {
  return (
    <article className={`card${r.is_open ? "" : " shut"}`} data-flip={r.restaurant_id} style={{ "--i": Math.min(i, 8) } as React.CSSProperties}>
      <div className="frame"><Photo name={photo ?? r.top_dishes[0] ?? cuisinePhoto(r.cuisine)} sizes="(max-width: 560px) 92vw, 400px" eager={i < 4} />{r.is_open ? <span className="tag">{r.eta_minutes} min</span> : <span className="tag closed">Closed</span>}</div>
      <Heart id={r.restaurant_id} name={r.name} on={r.favourite} onChange={onFavourite} />
      <h3><Link href={`/restaurants/${r.restaurant_id}`}>{r.name}</Link><Rating value={r.rating} /></h3>
      <p>{r.top_dishes.join(", ")}</p>
      <p className="facts"><span>{r.cuisine}</span><span>{r.distance_km} km</span><span>from {rupees(r.from_price)}</span></p>
    </article>
  );
}
export const Grid = ({ list, onFavourite, box }: { list: Card[]; onFavourite?: (id: string, on: boolean) => void; box?: React.Ref<HTMLDivElement> }) => {
  const photos = cardPhotos(list);
  return <div className="grid" ref={box}>{list.map((r, i) => <RestaurantCard key={r.restaurant_id} r={r} i={i} photo={photos[i]} onFavourite={onFavourite && ((on) => onFavourite(r.restaurant_id, on))} />)}</div>;
};
export const Skeleton = ({ n = 6 }: { n?: number }) => <div className="grid" aria-label="Loading">{Array.from({ length: n }, (_, i) => <div key={i} className="ghost" />)}</div>;
export const Failed = ({ text, retry }: { text: string; retry: () => void }) => <div className="empty"><h2>This didn’t load</h2><p>{text}</p><button className="primary" onClick={retry}>Try again</button></div>;
