"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { Order } from "@/domain/order";
import { isLive, STATUS_TEXT } from "./CartPanel";
import { usePageView } from "./pageView";
import { Photo } from "./Photo";
import { Failed } from "./RestaurantCard";
import { useLoad, useStore } from "./Shell";
import { rupees } from "./shared";

export const when = (s: string) => new Date(s).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
/** Clock time the food is expected. */
export const arrives = (o: Order) => new Date(+new Date(o.placed_at) + o.eta_minutes * 60_000).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
export function Orders() {
  const { orders: recent, reorder } = useStore(), [limit, setLimit] = useState(20), [show, setShow] = useState("all");
  const { data, error, reload } = useLoad<{ orders: Order[] }>(`/api/orders?limit=${limit}`);
  useEffect(() => { void reload(); }, [recent, reload]); // a live update arrived
  usePageView({ title: "your orders", show });
  const all = data?.orders ?? recent, list = all.filter((o) => show === "all" || (show === "live" ? isLive(o) : o.status === show));
  return (
    <main className="page"><h1>Your orders</h1>
      <div className="filters" role="group" aria-label="Show">{[["all", "All"], ["live", "On the way"], ["DELIVERED", "Delivered"], ["CANCELLED", "Cancelled"]].map(([v, l]) => <button key={v} className="toggle" aria-pressed={show === v} onClick={() => setShow(v)}>{l}</button>)}</div>
      {error && !data && !recent.length ? <Failed text={error} retry={reload} /> : !list.length ? <div className="empty"><h2>{show === "all" ? "No orders yet" : "None here"}</h2><p>{show === "all" ? "Your orders will be listed here." : "Try another filter."}</p>{show === "all" && <Link className="primary" href="/">Browse restaurants</Link>}</div> : (
        <ul className="order-list">{list.map((o) => (
          <li key={o.id}><Photo name={o.items[0]?.name ?? ""} sizes="96px" /><div><h2><Link href={`/orders/${o.id}`}>{o.restaurant_name}</Link></h2><p>{o.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}</p><small>{when(o.placed_at)}{o.stars ? `, you gave it ${o.stars} of 5` : ""}</small></div>
            <div className="end"><b>{rupees(o.total)}</b><span className={`state ${o.status.toLowerCase()}`}>{STATUS_TEXT[o.status]}</span>{isLive(o) ? <Link className="link" href={`/orders/${o.id}`}>Track</Link> : <button className="link" onClick={() => reorder(o)}>Order again</button>}</div></li>
        ))}</ul>)}
      {data && data.orders.length === limit && limit < 200 && <button className="quiet" onClick={() => setLimit(Math.min(200, limit + 20))}>Show older orders</button>}
    </main>
  );
}
