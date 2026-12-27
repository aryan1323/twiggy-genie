"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { CartView } from "@/application/carts";
import type { MyGroup } from "@/application/groups";
import type { Order, OrderEvent } from "@/domain/order";
import { AddressDialog } from "./Addresses";
import { ChatDock } from "./ChatDock";
import { CartPanel, isLive, STATUS_TEXT } from "./CartPanel";
import { Icon } from "./Icon";
import { Roll } from "./motion";
import { Search } from "./Search";
import { api, ApiError, rupees, uuid, type Me } from "./shared";

interface Question { title: string; body: string; yes: string; no?: string; danger?: boolean }
interface Action { label: string; run: () => void }
interface Store {
  me: Me; setMe: (m: Me) => void; usual: { dish_id: string; name: string; restaurant_name: string } | null;
  cart: CartView; setCart: (c: CartView) => void; edits: number; count: number;
  add: (dish: { dish_id: string; name: string }) => Promise<boolean>; setQuantity: (dishId: string, n: number) => void; clearCart: () => Promise<void>;
  orders: Order[]; reloadOrders: () => Promise<void>; reorder: (o: Order) => Promise<void>; cancelOrder: (o: Order) => Promise<void>;
  onEvent: (fn: (e: OrderEvent) => void) => () => void;
  toast: (text: string, bad?: boolean, action?: Action) => void; confirm: (q: Question) => Promise<boolean>; showCart: (open: boolean) => void; pickAddress: () => void;
  group: MyGroup; startGroup: (restaurantId: string) => Promise<void>; stopGroup: () => Promise<void>;
  chat: string | null; setChat: (id: string) => void;
}
const Context = createContext<Store | null>(null);
export const useStore = () => useContext(Context)!;

/** Loads JSON for a page, and again when the address or food rules change. Old answers never overwrite newer ones. */
export function useLoad<T>(path: string) {
  const [state, set] = useState<{ data?: T; error?: string; key?: string }>({}), run = useRef(0), { me } = useStore(), key = [path, me.city, me.address, me.diet, me.allergens, me.budget].join("|");
  const load = useCallback(async () => {
    const id = ++run.current;
    try { const data = await api<T>(path); if (id === run.current) set({ data, key }); }
    catch (e) { if (id === run.current) set((s) => ({ ...s, error: (e as Error).message, key })); }
  }, [path, key]);
  useEffect(() => { void load(); return () => { run.current++; }; }, [load]);
  return { ...state, stale: state.key !== key, reload: load };
}

export function Shell({ children, ...init }: { children: React.ReactNode; me: Me; group: MyGroup; cart: CartView; orders: Order[]; usual: Store["usual"]; lastEvent: number }) {
  const path = usePathname(), router = useRouter();
  const [me, setMe] = useState(init.me), [cart, show] = useState(init.cart), [orders, setOrders] = useState(init.orders), [edits, setEdits] = useState(0);
  const [toasts, setToasts] = useState<{ id: number; text: string; bad?: boolean; gone?: boolean; action?: Action }[]>([]), [open, setOpen] = useState(false), [offline, setOffline] = useState(false), [moving, setMoving] = useState(false), [chat, setChat] = useState<string | null>(null);
  const [question, setQuestion] = useState<(Question & { answer: (yes: boolean) => void; gone?: boolean }) | null>(null);
  const latest = useRef(init.cart), queue = useRef<Promise<unknown>>(Promise.resolve()), waiting = useRef(0), nextId = useRef(0);
  const listeners = useRef(new Set<(e: OrderEvent) => void>());

  const setCart = useCallback((c: CartView) => { latest.current = c; show(c); }, []);
  const toast = useCallback((text: string, bad?: boolean, action?: Action) => {
    const id = ++nextId.current;
    setToasts((l) => [...l.slice(-2), { id, text, bad, action }]);
    const stay = bad || action ? 7000 : 4000;
    setTimeout(() => setToasts((l) => l.map((t) => (t.id === id ? { ...t, gone: true } : t))), stay);
    setTimeout(() => setToasts((l) => l.filter((t) => t.id !== id)), stay + 220);
  }, []);
  const confirm = useCallback((q: Question) => new Promise<boolean>((resolve) => {
    const asked = { ...q, answer: (y: boolean) => {
      resolve(y);
      const closing = { ...asked, gone: true };
      setQuestion((now) => (now === asked ? closing : now)); // plays the exit, unless another question is already open
      setTimeout(() => setQuestion((now) => (now === closing ? null : now)), 170);
    } };
    setQuestion(asked);
  }), []);

  /** Cart changes run one after another. The screen follows the server once the last one is done. */
  const change = useCallback((fn: () => Promise<CartView>) => {
    waiting.current++;
    const job = queue.current.then(fn);
    queue.current = job.catch(() => {});
    return job.then((c) => { if (--waiting.current === 0) setCart(c); setEdits((n) => n + 1); }, async (e) => {
      if (--waiting.current === 0) await api<CartView>("/api/cart").then(setCart).catch(() => {});
      throw e;
    });
  }, [setCart]);

  const add = useCallback(async (dish: { dish_id: string; name: string }) => {
    const post = (replace_cart?: boolean) => { const idempotency_key = uuid(); return change(() => api("/api/cart", "POST", { dish_id: dish.dish_id, replace_cart, idempotency_key })); };
    try { await post(); toast(`Added ${dish.name}`); return true; } catch (e) {
      if (!(e instanceof ApiError) || e.code !== "RESTAURANT_CONFLICT") { toast((e as Error).message, true); return false; }
      const yes = await confirm({ title: "Start a new cart?", body: `Your cart has food from ${latest.current.restaurant?.name}. An order can only come from one restaurant.`, yes: "Start new cart", no: "Keep my cart" });
      if (yes) try { await post(true); toast(`Added ${dish.name}`); return true; } catch (x) { toast((x as Error).message, true); }
      return false;
    }
  }, [change, confirm, toast]);

  const setQuantity = useCallback((id: string, n: number) => {
    const c = latest.current, items = c.items.map((i) => (i.dish_id === id ? { ...i, quantity: n, line_total: i.price * n } : i)).filter((i) => i.quantity > 0);
    setCart({ ...c, items, total: items.reduce((s, i) => s + i.line_total, 0), restaurant: items.length ? c.restaurant : null });
    const gone = n === 0 ? c.items.find((i) => i.dish_id === id) : undefined;
    change(() => api("/api/cart", "PATCH", { dish_id: id, quantity: n })).catch((e) => toast(e.message, true));
    if (gone) toast(`Removed ${gone.name}`, false, { label: "Undo", run: () => { change(() => api("/api/cart", "POST", { dish_id: id, quantity: gone.quantity })).catch((e) => toast(e.message, true)); } });
  }, [change, setCart, toast]);
  const clearCart = useCallback(async () => {
    if (await confirm({ title: "Empty your cart?", body: "This removes every dish in it.", yes: "Empty cart", no: "Keep it", danger: true }))
      await change(() => api("/api/cart", "DELETE")).catch((e) => toast(e.message, true));
  }, [change, confirm, toast]);

  const reloadOrders = useCallback(async () => { try { setOrders((await api("/api/orders")).orders); } catch { /* the next event retries */ } }, []);
  const reorder = useCallback(async (o: Order) => {
    if (latest.current.items.length && !(await confirm({ title: "Replace your cart?", body: `Your cart will be replaced with this order from ${o.restaurant_name}.`, yes: "Replace cart", no: "Keep my cart" }))) return;
    try {
      let skipped: { name: string; reason: string }[] = [];
      await change(async () => { const r = await api(`/api/orders/${o.id}/reorder`, "POST"); skipped = r.skipped; return r.cart; });
      if (skipped.length) toast(`Left out ${skipped.map((s) => s.name).join(", ")}: ${skipped[0].reason}`, true);
      router.push("/checkout");
    } catch (e) { toast((e as Error).message, true); }
  }, [change, confirm, router, toast]);
  const cancelOrder = useCallback(async (o: Order) => {
    if (!(await confirm({ title: "Cancel this order?", body: `${o.restaurant_name}, ${rupees(o.total)}. You can't undo this.`, yes: "Cancel order", no: "Keep order", danger: true }))) return;
    try { await api(`/api/orders/${o.id}/cancel`, "POST"); await reloadOrders(); } catch (e) { toast((e as Error).message, true); void reloadOrders(); }
  }, [confirm, reloadOrders, toast]);

  const [group, setGroup] = useState(init.group), groupOpen = !!group;
  const startGroup = useCallback(async (restaurant_id: string) => { try { setGroup(await api("/api/group", "POST", { restaurant_id })); setOpen(true); } catch (e) { toast((e as Error).message, true); } }, [toast]);
  const stopGroup = useCallback(async () => {
    if (!(await confirm({ title: "Stop the group link?", body: "Friends can’t add anything more. What they added stays in your cart.", yes: "Stop link", no: "Keep it open" }))) return;
    try { await api("/api/group", "DELETE"); setGroup(null); } catch (e) { toast((e as Error).message, true); }
  }, [confirm, toast]);
  // While a group is open, friends change this cart from their own phones.
  useEffect(() => {
    if (!groupOpen) return;
    const look = async () => {
      if (document.hidden || waiting.current) return;
      try {
        const r = await api<{ group: MyGroup; cart: CartView }>("/api/group");
        if (waiting.current) return;
        setGroup(r.group);
        const items = (c: CartView) => c.items.map((i) => `${i.dish_id}:${i.quantity}`).join();
        if (items(r.cart) !== items(latest.current)) { setCart(r.cart); setEdits((n) => n + 1); }
      } catch { /* the next look tries again */ }
    };
    const timer = setInterval(look, 3000);
    return () => clearInterval(timer);
  }, [groupOpen, setCart]);

  const pathRef = useRef(path); pathRef.current = path;
  useEffect(() => { setOpen(false); }, [path]);
  useEffect(() => {
    const seen = new Set<number>(), es = new EventSource(`/api/orders/stream?after=${init.lastEvent}`);
    es.onopen = () => setOffline(false);
    es.onerror = () => setOffline(true);
    es.onmessage = (m) => {
      const e: OrderEvent = JSON.parse(m.data);
      if (seen.has(e.id)) return;
      seen.add(e.id);
      void reloadOrders();
      listeners.current.forEach((fn) => fn(e));
      if (e.status !== "PLACED" && pathRef.current !== "/genie") toast(`${e.restaurant_name}: ${STATUS_TEXT[e.status]}`);
    };
    return () => es.close();
  }, [init.lastEvent, reloadOrders, toast]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    addEventListener("keydown", esc);
    document.querySelector<HTMLElement>(".panel .close")?.focus();
    return () => removeEventListener("keydown", esc);
  }, [open]);

  const count = cart.items.reduce((s, i) => s + i.quantity, 0);
  const onEvent = useCallback((fn: (e: OrderEvent) => void) => { listeners.current.add(fn); return () => { listeners.current.delete(fn); }; }, []);
  const store = useMemo<Store>(() => ({ me, setMe, usual: init.usual, cart, setCart, edits, count, add, setQuantity, clearCart, orders, reloadOrders, reorder, cancelOrder, onEvent, toast, confirm, showCart: setOpen, pickAddress: () => setMoving(true), group, startGroup, stopGroup, chat, setChat }),
    [me, init.usual, cart, setCart, edits, count, add, setQuantity, clearCart, orders, reloadOrders, reorder, cancelOrder, onEvent, toast, confirm, chat, group, startGroup, stopGroup]);
  const docked = path === "/genie" || path.startsWith("/restaurants/"), live = orders.filter(isLive).length;
  const links = [["/", "Restaurants", "home"], ["/genie", "Genie", "genie"], ["/orders", "Orders", "orders"], ["/favourites", "Favourites", "home"]] as const;
  const here = (href: string) => (href === "/" ? path === "/" || path.startsWith("/restaurants") : path.startsWith(href)) ? "page" as const : undefined;
  const dismiss = (id: number) => setToasts((l) => l.filter((t) => t.id !== id));

  return (
    <Context.Provider value={store}>
      <div className={`shell${docked ? " docked" : ""}${path === "/genie" ? " fixed" : ""}`}>
        <a className="skip" href="#main">Skip to content</a>
        <header className="nav">
          <Link href="/" className="wordmark">Twiggy</Link>
          <button className="deliver" onClick={() => setMoving(true)} aria-label={`Delivering to ${me.address}, ${me.city}. Change address`}><Icon name="pin" /><span><b>{me.city}</b><small>{me.address}</small></span><Icon name="down" /></button>
          <Suspense><Search /></Suspense>
          <nav aria-label="Main">{links.slice(0, 3).map(([href, label]) => <Link key={href} href={href} aria-current={here(href)}>{label}{href === "/orders" && live > 0 && <b className="badge" aria-label={`${live} on the way`}>{live}</b>}</Link>)}</nav>
          <Link href="/connect" className="connect-link" aria-current={here("/connect")}><Icon name="agent" />Connect your AI</Link>
          <Link href="/favourites" className="round faves" aria-label="Favourites" title="Favourites" aria-current={here("/favourites")}><Icon name="heart" /></Link>
          <Link href="/account" className="who" aria-label={`Account, ${me.name.split(" ")[0]}`} aria-current={here("/account")}><i aria-hidden="true">{me.name[0].toUpperCase()}</i></Link>
          {!docked && <button className="cart-button" data-cart onClick={() => setOpen(true)} aria-label={`Cart, ${count} items`}><Icon name="cart" />Cart{count > 0 && <b className="badge"><Roll value={count} /></b>}</button>}
        </header>
        <div id="main" className="content" tabIndex={-1}>
          {offline && <p className="offline" role="status">Reconnecting. Live order updates will catch up.</p>}
          {children}
          {path !== "/genie" && <footer className="foot"><p className="wordmark">Twiggy</p><Link href="/connect">Connect your AI agent</Link><Link href="/favourites">Favourites</Link><p>Photos show the kind of dish, not the restaurant’s own plate. <a href="/credits">Photo credits</a></p></footer>}
        </div>
        <div className={open ? "backdrop open" : "backdrop"} onClick={() => setOpen(false)} />
        <CartPanel open={open} docked={docked} onClose={() => setOpen(false)} />
        <nav className="tabs" aria-label="Main, small screens">
          {links.slice(0, 3).map(([href, label, icon]) => <Link key={href} href={href} aria-current={here(href)}><Icon name={icon} />{label}{href === "/orders" && live > 0 && <b className="badge">{live}</b>}</Link>)}
          <button data-cart onClick={() => setOpen(true)} aria-label={`Cart, ${count} items`}><Icon name="cart" />{count ? <Roll value={cart.total}>{rupees(cart.total)}</Roll> : "Cart"}{count > 0 && <b className="badge"><Roll value={count} /></b>}</button>
        </nav>
        {path !== "/genie" && <ChatDock />}
        <div className="toasts" role="status">{toasts.map((t) => <p key={t.id} className={`${t.bad ? "bad" : ""}${t.gone ? " gone" : ""}`}>{t.text}{t.action && <button className="link" onClick={() => { t.action!.run(); dismiss(t.id); }}>{t.action.label}</button>}</p>)}</div>
        {moving && <AddressDialog onClose={() => setMoving(false)} />}
        {question && <Ask q={question} />}
      </div>
    </Context.Provider>
  );
}

function Ask({ q }: { q: Question & { answer: (y: boolean) => void; gone?: boolean } }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className={q.gone ? "ask gone" : "ask"} aria-labelledby="ask-title" onCancel={(e) => { e.preventDefault(); q.answer(false); }}>
      <h2 id="ask-title">{q.title}</h2><p>{q.body}</p>
      <div><button className="quiet" onClick={() => q.answer(false)}>{q.no ?? "Not now"}</button><button className={q.danger ? "primary danger-fill" : "primary"} onClick={() => q.answer(true)}>{q.yes}</button></div>
    </dialog>
  );
}
