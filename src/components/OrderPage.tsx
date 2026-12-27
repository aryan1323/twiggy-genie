"use client";
import Link from "next/link";
import { useEffect } from "react";
import type { Order } from "@/domain/order";
import { canCancel, isLive, STATUS_TEXT, Steps } from "./CartPanel";
import { usePageView } from "./pageView";
import { Photo } from "./Photo";
import { arrives, when } from "./Orders";
import { Failed } from "./RestaurantCard";
import { Ride } from "./Ride";
import { useLoad, useStore } from "./Shell";
import { api, rupees, VegMark } from "./shared";

export function OrderPage({ id }: { id: string }) {
  const { orders, reorder, cancelOrder, toast, reloadOrders } = useStore(), { data, error, reload } = useLoad<Order>(`/api/orders/${encodeURIComponent(id)}`);
  useEffect(() => { void reload(); }, [orders, reload]);
  const o = data ?? orders.find((x) => x.id === id);
  usePageView({ title: o && "this order" });
  if (!o) return <main className="page">{error ? <Failed text={error} retry={reload} /> : <div className="ghost tall" aria-label="Loading" />}</main>;
  const rate = async (stars: number) => { try { await api(`/api/orders/${o.id}/rating`, "POST", { stars }); await reloadOrders(); toast("Rating saved"); } catch (e) { toast((e as Error).message, true); } };
  return (
    <main className="page order"><Link className="link" href="/orders">All orders</Link>
      <div className="two">
        <section className="leaf status-leaf"><h1 key={o.status} className="swap">{STATUS_TEXT[o.status]}</h1>
          <p>{isLive(o) ? `Expected by ${arrives(o)}, about ${o.eta_minutes} minutes after ordering` : o.status === "CANCELLED" ? "Nothing will be delivered and there is nothing to pay" : `From ${o.restaurant_name}`}</p>
          {o.status !== "CANCELLED" && <Ride order={o} />}
          {o.status !== "CANCELLED" && <Steps order={o} />}
          {canCancel(o) && <button className="link" onClick={() => cancelOrder(o)}>Cancel order</button>}
          {isLive(o) && !canCancel(o) && <p>The kitchen has started, so this can’t be cancelled.</p>}
        </section>
        <section className="bill"><h2><Link href={`/restaurants/${o.restaurant_id}`}>{o.restaurant_name}</Link></h2>
          <ul>{o.items.map((i) => <li key={i.dish_id}><Photo name={i.name} sizes="56px" /><span><VegMark type={i.veg_type} />{i.name}<small>{i.quantity} × {rupees(i.price)}</small></span><b>{rupees(i.price * i.quantity)}</b></li>)}</ul>
          <p className="total"><span>Total</span><b>{rupees(o.total)}</b></p><p className="where">To {o.address}</p>{o.note && <p className="where">Note for the rider: {o.note}</p>}<p className="where">Order {o.id}, {when(o.placed_at)}</p>
          {o.status === "DELIVERED" && <fieldset className="stars"><legend>{o.stars ? "Your rating" : "How was it?"}</legend>{[1, 2, 3, 4, 5].map((n) => <button key={n} aria-label={`${n} out of 5`} aria-pressed={n === o.stars} className={n <= (o.stars ?? 0) ? "on" : ""} onClick={() => rate(n)}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1.800l2.500 5.300 5.700.7-4.200 4 1.100 5.800L10 14.700l-5.100 2.900L6 11.800l-4.200-4 5.700-.7z" /></svg></button>)}</fieldset>}
          {!isLive(o) && <button className="primary" onClick={() => reorder(o)}>Order again</button>}
          <button className="quiet print" onClick={() => window.print()}>Print receipt</button>
        </section>
      </div>
    </main>
  );
}
