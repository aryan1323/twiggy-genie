"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Stepper } from "./CartPanel";
import { DishAdd } from "./DishAdd";
import { GroupBox } from "./GroupBox";
import { Icon } from "./Icon";
import { Photo } from "./Photo";
import { dedupe } from "@/domain/menu";
import { usePageView } from "./pageView";
import type { Menu, MenuDish } from "./RestaurantPage";
import { useLoad, useStore } from "./Shell";
import { api, ApiError, baseName, fullAddress, rupees, VegMark } from "./shared";

interface Preview { confirmation_id: string; total: number; eta_minutes: number; address: string; over_budget: boolean; budget: number }
const NOTES = ["Leave it at the gate", "Don’t ring the bell", "Call when you arrive"];
const REFRESH = ["CART_CHANGED", "PRICE_CHANGED", "CONFIRMATION_EXPIRED", "CONFIRMATION_USED", "CONFIRMATION_INVALID"];

/** The same two steps as every assistant: a preview gives an id, and only that id can place the order. */
export function Checkout() {
  const { cart, setCart, edits, me, confirm, toast, reloadOrders, pickAddress } = useStore(), router = useRouter();
  const [preview, setPreview] = useState<Preview | null>(null), [problem, setProblem] = useState(""), [placing, setPlacing] = useState(false), [note, setNote] = useState(""), run = useRef(0), done = useRef(false);
  const empty = !cart.items.length;
  usePageView({ title: "your checkout", note });
  const refresh = useCallback(async () => {
    const id = ++run.current; setPreview(null); setProblem("");
    try { const p = await api<Preview>("/api/orders/preview", "POST"); if (id === run.current) setPreview(p); } catch (e) { if (id === run.current) setProblem((e as Error).message); }
  }, []);
  useEffect(() => { if (!empty && !done.current) void refresh(); }, [empty, edits, me.address, me.city, refresh]);

  async function place() {
    if (!preview || placing) return;
    setPlacing(true);
    const finish = async (id: string) => { done.current = true; router.push(`/orders/${id}`); setCart(await api("/api/cart")); void reloadOrders(); };
    const send = (confirmation_id: string) => api("/api/orders", "POST", { confirmation_id, note });
    try {
      try { await finish((await send(preview.confirmation_id)).id); } catch (e) {
        if (!(e instanceof ApiError) || e.code !== "NEEDS_SECOND_CONFIRMATION") throw e;
        if (await confirm({ title: `Order for ${rupees(e.details.total)}?`, body: "This is above ₹2,000, so we check twice. Nothing has been ordered yet.", yes: "Yes, place order", no: "Go back" })) await finish((await send(e.details.confirmation_id)).id);
        else await refresh();
      }
    } catch (e) {
      const x = e as ApiError;
      if (x.code === "ALREADY_PLACED") await finish(x.details.order_id);
      else if (REFRESH.includes(x.code)) { toast("Something changed, so nothing was ordered. Check the new total.", true); setCart(await api("/api/cart")); await refresh(); }
      else if (x.code === "OFFLINE") toast("The connection dropped. Press Place order again; you won't be charged for two.", true);
      else { setProblem(x.message); setPreview(null); }
    } finally { setPlacing(false); }
  }
  if (empty && !placing && !done.current) return <main className="page"><div className="empty"><h1>Your cart is empty</h1><p>Add something to eat first.</p><Link className="primary" href="/">Browse restaurants</Link></div></main>;
  return (
    <main className="page checkout"><h1>Checkout</h1>
      <div className="two">
        <div className="stack">
          <section className="block"><Icon name="pin" /><div><h2>Deliver to</h2><p>{fullAddress(me.address, me.city)}</p><p className="where">{preview ? `About ${preview.eta_minutes} minutes` : problem ? "" : "Working out the time"}</p></div><button className="link" onClick={pickAddress}>Change</button></section>
          <section className="block"><Icon name="note" /><div><h2>Note for the rider</h2>
            <input className="line" aria-label="Note for the rider" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Anything that helps them find you" />
            <div className="chips">{NOTES.map((n) => <button key={n} className="toggle" aria-pressed={note === n} onClick={() => setNote(note === n ? "" : n)}>{n}</button>)}</div></div></section>
          <section className="block"><Icon name="cash" /><div><h2>Pay</h2><p>Pay on delivery.</p></div></section>
          <GroupBox />
          {cart.restaurant && <Extras id={cart.restaurant.restaurant_id} />}
        </div>
        <section className="bill">
          <h2>{cart.restaurant && <Link href={`/restaurants/${cart.restaurant.restaurant_id}`}>{cart.restaurant.name}</Link>}</h2>
          <ul className="lines">{cart.items.map((i) => <li key={i.dish_id}><VegMark type={i.veg_type} /><span>{i.name}<small>{rupees(i.price)} each</small></span><Stepper id={i.dish_id} name={i.name} quantity={i.quantity} /><b>{rupees(i.line_total)}</b></li>)}</ul>
          <p className="fee"><span>Dishes</span><span>{rupees(cart.total)}</span></p><p className="fee"><span>Delivery</span><span>Free</span></p>
          <p className="total"><span>Total</span><b>{rupees(preview?.total ?? cart.total)}</b></p>
          {preview?.over_budget && <p className="heads-up">This is over your usual {rupees(preview.budget)}.</p>}
          {problem && <p className="form-error" role="alert">{problem}</p>}
          <button className="primary" disabled={!preview || placing} onClick={place}>{placing ? "Placing order" : "Place order"}</button>
        </section>
      </div>
    </main>
  );
}

/** Other dishes from the same kitchen, since an order comes from one restaurant. */
function Extras({ id }: { id: string }) {
  const { cart } = useStore(), { data } = useLoad<Menu>(`/api/restaurants/${id}/menu`);
  if (!data) return null;
  const inCart = new Set(cart.items.map((i) => i.dish_id)), have = new Set(cart.items.map((i) => baseName(i.name))), avoid = cart.also_avoiding, best = new Map<string, MenuDish>();
  const ok = (d: MenuDish) => d.orderable && !d.allergens.some((a) => avoid.includes(a)) && (!avoid.includes("non-veg") || d.veg_type === "veg") && (!avoid.includes("non-eggetarian") || d.veg_type !== "nonveg") && (!avoid.includes("non-jain") || d.jain_friendly);
  for (const d of dedupe(data.dishes, inCart)) { const b = baseName(d.name); if (ok(d) && !have.has(b) && d.rating > (best.get(b)?.rating ?? 0)) best.set(b, d); }
  const list = [...best.values()].sort((a, b) => b.rating - a.rating).slice(0, 4);
  if (!list.length) return null;
  return <section className="extras"><h2>Add something else</h2><ul className="dish-hits">{list.map((d) => <li key={d.dish_id}><Photo name={d.name} sizes="72px" /><div><b><VegMark type={d.veg_type} />{d.name}</b><span className="facts"><b>{rupees(d.price)}</b></span></div><DishAdd dish={d} /></li>)}</ul><Link className="link" href={`/restaurants/${id}`}>See the full menu</Link></section>;
}
