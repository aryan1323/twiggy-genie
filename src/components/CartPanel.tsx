"use client";
import Link from "next/link";
import type { Order, OrderStatus } from "@/domain/order";
import { GroupBox } from "./GroupBox";
import { Icon } from "./Icon";
import { LeafVeins } from "./Leaf";
import { Roll, useFlip } from "./motion";
import { Photo } from "./Photo";
import { useStore } from "./Shell";
import { allergenLabel, rupees, VegMark } from "./shared";

export const STATUS_TEXT: Record<OrderStatus, string> = {
  PLACED: "Order placed", ACCEPTED: "Restaurant accepted", PREPARING: "In the kitchen", OUT_FOR_DELIVERY: "On the way", DELIVERED: "Delivered", CANCELLED: "Cancelled",
};
const FLOW: OrderStatus[] = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
export const isLive = (o: Order) => o.status !== "DELIVERED" && o.status !== "CANCELLED";
export const canCancel = (o: Order) => o.status === "PLACED" || o.status === "ACCEPTED";
const time = (s: string) => new Date(s).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });

export function Steps({ order }: { order: Order }) {
  const at = FLOW.indexOf(order.status);
  return <ol className="steps">{FLOW.map((s, n) => {
    const event = order.history.find((h) => h.status === s);
    return <li key={s} className={n < at || order.status === "DELIVERED" ? "done" : n === at ? "now" : ""} aria-current={n === at ? "step" : undefined}>{STATUS_TEXT[s]}<time>{event ? time(event.at) : ""}</time></li>;
  })}</ol>;
}
export function Stepper({ id, name, quantity }: { id: string; name: string; quantity: number }) {
  const { setQuantity } = useStore();
  return (
    <span className="qty">
      <button onClick={() => setQuantity(id, quantity - 1)} aria-label={quantity === 1 ? `Remove ${name}` : `One less ${name}`}>−</button>
      <output aria-label={`Quantity of ${name}`}><Roll value={quantity} /></output>
      <button disabled={quantity >= 50} onClick={() => setQuantity(id, quantity + 1)} aria-label={`One more ${name}`}>+</button>
    </span>
  );
}

export function CartPanel({ open, docked, onClose }: { open: boolean; docked: boolean; onClose: () => void }) {
  const { cart, orders, clearCart, cancelOrder } = useStore(), live = orders.filter(isLive), list = useFlip<HTMLUListElement>(true);
  return (
    <aside className={`panel${open ? " open" : ""}${docked ? " docked" : ""}`} aria-label="Your cart">
      <header className="leaf"><LeafVeins /><h2 data-cart>{cart.restaurant ? <Link href={`/restaurants/${cart.restaurant.restaurant_id}`}>{cart.restaurant.name}</Link> : "Your cart is empty"}</h2>
        <button className="round close" onClick={onClose} aria-label="Close cart"><Icon name="close" /></button></header>
      <div className="panel-body">
        {!cart.items.length && <div className="bare">{!live.length && <Photo name="Masala Dosa" sizes="140px" />}<p>Add a dish, or ask Genie to find one.</p></div>}
        <section className="cart" hidden={!cart.items.length}>
          <ul ref={list}>{cart.items.map((i) => (
            <li key={i.dish_id} data-flip={i.dish_id}>
              <Photo name={i.name} sizes="56px" />
              <span className="dish">{i.name}<small><VegMark type={i.veg_type} />{i.allergens.length ? `Contains ${i.allergens.map((a) => allergenLabel(a).toLowerCase()).join(", ")}` : "No listed allergens"}</small></span>
              <b><Roll value={i.line_total}>{rupees(i.line_total)}</Roll></b><Stepper id={i.dish_id} name={i.name} quantity={i.quantity} />
            </li>
          ))}</ul>
          <button className="link" onClick={clearCart}>Empty cart</button>
        </section>
        <GroupBox />
        {live.map((o) => (
          <section key={o.id} className="tracker leaf">
            <h2 key={o.status} className="swap">{STATUS_TEXT[o.status]}</h2>
            <p>{o.restaurant_name}, {o.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}</p>
            <Steps order={o} />
            <p className="cart-actions"><Link className="link" href={`/orders/${o.id}`} onClick={onClose}>Order details</Link>{canCancel(o) && <button className="link" onClick={() => cancelOrder(o)}>Cancel order</button>}</p>
          </section>
        ))}
      </div>
      {cart.items.length > 0 && <footer><p className="sum"><span><Roll value={cart.total}>{rupees(cart.total)}</Roll></span>about {cart.eta_minutes} minutes</p><Link className="primary" href="/checkout" onClick={onClose}>Go to checkout</Link></footer>}
    </aside>
  );
}
