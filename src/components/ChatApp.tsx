"use client";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { CartView } from "@/application/carts";
import type { Order } from "@/domain/order";
import type { ChatEvent } from "@/interfaces/agent/genie";
import type { DishCard, TraceItem } from "@/interfaces/agent/tools";
import { STATUS_TEXT } from "./CartPanel";
import { DishAdd } from "./DishAdd";
import { calm, Roll, SmoothText } from "./motion";
import { ChatHistory, type SavedChat } from "./ChatHistory";
import { Icon } from "./Icon";
import { pageNow, useCurrentView, type PageView } from "./pageView";
import { Photo } from "./Photo";
import { Rating } from "./RestaurantCard";
import { useLoad, useStore } from "./Shell";
import { api, rupees, uuid, VegMark } from "./shared";
import { useVoice } from "./useVoice";

interface Msg { id: string; role: "user" | "assistant" | "status"; text: string; trace: TraceItem[]; running?: string | null }
const RUNNING: Record<string, string> = {
  search_restaurants: "Looking around", get_menu: "Reading the menu", add_to_cart: "Adding to your cart", update_cart_item: "Updating your cart",
  view_cart: "Checking the cart", preview_order: "Adding it up", place_order: "Placing your order", track_order: "Checking your order", cancel_order: "Cancelling",
  get_account: "Checking your account", get_order_history: "Looking through your orders", reorder: "Repeating that order", rate_order: "Saving your rating", set_favourite: "Updating favourites",
};
function ideas(hour: number, diet: string): [text: string, photo: string][] {
  if (hour >= 5 && hour < 11) return [["Idli sambar for breakfast", "Idli Sambar"], ["A light upma under ₹300", "Rava Upma"], ["Masala dosa, quickly", "Masala Dosa"]];
  if (hour >= 11 && hour < 16) return [diet === "nonveg" ? ["Chicken biryani for two", "Hyderabadi Chicken Biryani"] : ["A light lunch under ₹300", "Millet Khichdi"], ["Something spicy in 40 minutes", "Mysore Masala Dosa"], ["Kuch halka, 250 ke andar", "Quinoa Salad"]];
  if (hour >= 16 && hour < 19) return [["Sprouts chaat", "Sprouts Chaat"], ["Something sweet under ₹200", "Gulab Jamun"], ["Kuch teekha mangwa do", "Pani Puri"]];
  return [["Something spicy under ₹400", "Kadai Paneer"], ["A light khichdi", "Millet Khichdi"], ["Dessert under ₹250", "Rasmalai"]];
}

interface About { title: string; line: string; asks: string[] }
/** What the panel opens with: only questions about the page behind it, from what is on it right now. */
function aboutPage(path: string, query: string | null, view: PageView, cart: CartView, orders: Order[]): About | null {
  if (path.startsWith("/restaurants/")) {
    if (!view.title) return { title: "this restaurant", line: "Loading its menu.", asks: [] };
    if (view.dish) return { title: view.dish, line: `From the menu at ${view.title}.`, asks: [`Is the ${view.dish} spicy?`, "What allergens does it have?", "Which size is the best value?", "Add this to my cart"] };
    return { title: view.title, line: "I can see the whole menu.", asks: ["What’s best rated here?", "What’s the cheapest dish here?", "What’s mild on this menu?", "Which dish here is quickest?", "What can’t I eat here, and why?"] };
  }
  if (path === "/checkout") return cart.items.length
    ? { title: "your checkout", line: `${cart.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")} from ${cart.restaurant?.name}.`, asks: ["Is this within my budget?", "What goes well with this from the same place?", "How long will it take?", "Does anything here have allergens?"] }
    : { title: "your checkout", line: "Your cart is empty.", asks: ["What should I order right now?"] };
  if (path.startsWith("/orders/")) {
    const o = orders.find((x) => x.id === path.split("/")[2]), from = o ? `Your order from ${o.restaurant_name}.` : "One of your orders.";
    if (o?.status === "DELIVERED") return { title: "this order", line: from, asks: ["What was in this order?", "Order this again", "How much did I pay?"] };
    if (o?.status === "CANCELLED") return { title: "this order", line: from, asks: ["What was in this order?", "Do I have to pay anything?", "Order this again"] };
    return { title: "this order", line: from, asks: ["When will this arrive?", "Can I still cancel it?", "What’s in this order?"] };
  }
  if (path === "/orders") return { title: "your orders", line: orders.length ? "I can see everything you’ve ordered." : "You haven’t ordered yet.", asks: orders.length ? ["What did I order last?", "How much have I spent this month?", "Which restaurant do I order from most?", "Repeat my last order"] : ["What should I try first?"] };
  if (path === "/favourites") return { title: "your favourites", line: "The restaurants you’ve saved.", asks: ["Which of my favourites are open?", "Which favourite has the best rated dish?", "Which favourite is quickest?"] };
  if (path === "/connect") return { title: "connecting your agent", line: "Order from Claude, Cursor or another assistant.", asks: ["How do I connect Claude?", "Which agents are connected?", "What can a connected agent do?"] };
  if (path === "/account") return { title: "your account", line: "Your food rules, budget and addresses.", asks: ["What are my food rules?", "What is my usual budget?", "Which addresses have I saved?"] };
  if (path !== "/") return null;
  return query ? { title: `“${query}”`, line: "I can see these search results.", asks: ["Which of these is cheapest?", "Which of these is quickest?", "Which is best rated?"] }
    : { title: "what’s on this page", line: "I can see the suggestions and restaurants here.", asks: ["Which restaurant here is best rated?", "Which of these is quickest?", "What’s cheapest right now?", "Pick one of these suggestions for me"] };
}

/** The full page: every chat on the left, the open one beside it. */
export function ChatPage() {
  const ask = useSearchParams().get("ask"), router = useRouter();
  return <ChatApp ask={ask} onAsked={() => router.replace("/genie")} />;
}

/** One chat, on its own page or in the panel that opens from the chat button. `onClose` means it is the panel. */
export function ChatApp({ ask, onAsked, onClose, shown = true }: { ask?: string | null; onAsked?: () => void; onClose?: () => void; shown?: boolean }) {
  const { chat, setChat, me, usual, cart, setCart, edits, onEvent, orders, reloadOrders, toast, confirm } = useStore(), history = useLoad<{ chats: SavedChat[] }>("/api/chats"), panel = !!onClose, path = usePathname(), view = useCurrentView(), query = useSearchParams().get("q"), about = panel ? aboutPage(path, query, view, cart, orders) : null, place = `${path}|${view.dish ?? ""}`, [askedOn, setAskedOn] = useState<string | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]), [pending, setPending] = useState<string | null>(null), [ready, setReady] = useState(false), [smart, setSmart] = useState(true);
  const [listing, setListing] = useState(false), [draft, setDraft] = useState(""), [busy, setBusy] = useState(false), [notice, setNotice] = useState("");
  const end = useRef<HTMLDivElement>(null), sending = useRef(false), asked = useRef(false);
  const voice = useVoice((t) => void send(t), setNotice);
  const hour = Number(new Date().toLocaleString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hour12: false }));

  const thread = useRef<HTMLDivElement>(null), seen = useRef(0);
  /** Follows new text, but not while the reader has scrolled up. */
  function follow() { const t = thread.current; if (t && t.scrollHeight - t.scrollTop - t.clientHeight < 160) t.scrollTop = t.scrollHeight; }
  useEffect(() => {
    if (messages.length !== seen.current) end.current?.scrollIntoView({ block: "end", behavior: seen.current && !calm() ? "smooth" : "instant" });
    else follow();
    seen.current = messages.length;
  }, [messages]);
  const loaded = useRef<string | null>(null); // the chat on screen
  useEffect(() => {
    if (chat && loaded.current === chat) return;
    let live = true, timer: ReturnType<typeof setTimeout>;
    const load = () => api(`/api/chat${chat ? `?id=${chat}` : ""}`).then((c) => {
      if (!live) return;
      seen.current = 0; setPending(c.pending); setSmart(c.smart); setBusy(c.busy);
      setMessages(c.busy ? [...c.messages, { id: "waiting", role: "assistant", text: "", trace: [], running: "Thinking" }] : c.messages);
      if (c.busy) { timer = setTimeout(load, 1200); return; } // the reply was started elsewhere and is still being written
      loaded.current = c.id; setReady(true); setChat(c.id);
    }, (e) => { if (live) { setNotice(e.message); setReady(true); } });
    setReady(false); void load();
    return () => { live = false; clearTimeout(timer); };
  }, [chat, setChat]);
  function startNew() {
    const id = uuid();
    loaded.current = id; setMessages([]); setPending(null); setNotice(""); setDraft(""); setListing(false); setReady(true); setChat(id);
    requestAnimationFrame(() => field.current?.focus());
  }
  const open = (id: string) => { setAskedOn(place); setListing(false); setNotice(""); if (id !== chat) setChat(id); };
  async function remove(c: SavedChat) {
    if (!(await confirm({ title: "Delete this chat?", body: `“${c.title}” will be gone for good. Your cart, orders and account stay.`, yes: "Delete chat", no: "Keep it", danger: true }))) return;
    try { await api(`/api/chat?id=${c.id}`, "DELETE"); if (c.id === chat) { const back = listing; startNew(); setListing(back); } await history.reload(); toast("Chat deleted"); } catch (e) { toast((e as Error).message, true); }
  }
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (panel && shown) { field.current?.focus(); end.current?.scrollIntoView({ block: "end" }); } if (!shown) voice.hush(); }, [panel, shown]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // arrived from the home page with a request
    if (!ready || !ask || asked.current) return;
    asked.current = true; onAsked?.(); void send(ask);
  }); // eslint-disable-line react-hooks/exhaustive-deps
  const seenEdits = useRef(edits);
  useEffect(() => { if (edits !== seenEdits.current) { seenEdits.current = edits; setPending(null); } }, [edits]); // the bill no longer matches the cart
  useEffect(() => onEvent((e) => { if (e.status !== "PLACED") setMessages((l) => [...l, { id: `event-${e.id}`, role: "status", text: `${e.restaurant_name}: ${STATUS_TEXT[e.status]}`, trace: [] }]); }), [onEvent]);

  async function send(text: string, action?: "preview") {
    text = text.trim();
    if (!text || sending.current) return;
    if (!ready) { setDraft(text); return; } // the saved chat is still loading and would replace this message
    const id = uuid();
    sending.current = true; setAskedOn(place); setBusy(true); setNotice(""); setDraft("");
    const patch = (fn: (m: Msg) => Msg) => setMessages((l) => l.map((m) => (m.id === id ? fn(m) : m)));
    setMessages((l) => [...l, { id: `${id}-u`, role: "user", text, trace: [] }, { id, role: "assistant", text: "", trace: [], running: "Thinking" }]);
    let reply = "", finished = false;
    const on = (e: ChatEvent) => {
      if (e.type === "text") { reply += e.delta; patch((m) => ({ ...m, text: m.text + e.delta, running: null })); }
      else if (e.type === "tool_start") patch((m) => ({ ...m, running: RUNNING[e.name] ?? "Working" }));
      else if (e.type === "tool_end") { if (["rate_order", "cancel_order"].includes(e.item.name)) void reloadOrders(); patch((m) => ({ ...m, trace: [...m.trace, e.item], running: "Thinking" })); }
      else if (e.type === "cart") setCart(e.cart);
      else if (e.type === "notice") setNotice(e.text);
      else if (e.type === "error") { finished = true; patch((m) => ({ ...m, text: e.text, running: null })); }
      else { finished = true; setPending(e.pending); }
    };
    try {
      const res = await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, action, chat: chat ?? undefined, page: pageNow() }) });
      if (res.status === 401) { location.reload(); return; }
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error?.message);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const parts = (buffer + value).split("\n\n");
        buffer = parts.pop()!;
        for (const p of parts) if (p.startsWith("data: ")) on(JSON.parse(p.slice(6)));
      }
      if (!finished) throw new Error();
      voice.say(reply);
    } catch (e) {
      patch((m) => ({ ...m, running: null, text: m.text || (e as Error).message || "The connection dropped. Check your orders before trying again." }));
      void reloadOrders();
      api("/api/cart").then(setCart).catch(() => {});
    } finally { void history.reload(); sending.current = false; setBusy(false); patch((m) => ({ ...m, running: null })); }
  }

  /** The panel opens on the page you are on. A bill that is waiting for an answer comes first. */
  const opening = ready && !!about && !busy && !pending && (messages.length === 0 || askedOn !== place), intro = useRef<HTMLElement>(null);
  useEffect(() => { if (opening && shown) intro.current?.scrollIntoView({ block: "start" }); }, [opening, shown, path, about?.title]);
  const list = <ChatHistory chats={history.data?.chats} error={history.error} current={chat} busy={busy} onOpen={open} onDelete={remove} />;
  const Box = panel ? "section" : "main";
  return (
    <>
      {!panel && <aside className="chat-side" aria-label="Chats">{list}<button className="primary" disabled={busy} onClick={startNew}><Icon name="plus" />New chat</button></aside>}
      <Box className={`chat${listing ? " listing" : ""}`} aria-label={panel ? "Chat with Genie" : undefined}>
        <div className="chat-tools">
          {panel && <h2><Icon name="genie" />Genie</h2>}
          <button className="tool fresh" disabled={busy || (ready && !messages.length && !listing)} onClick={startNew}><Icon name="plus" />New chat</button>
          <button className="tool past" aria-pressed={listing} onClick={() => setListing(!listing)}><Icon name="recent" />History</button>
          <button className="quiet" aria-pressed={voice.speaking} onClick={voice.toggleSpeaking} hidden={!voice.canSpeak}>{voice.speaking ? "Reading aloud" : "Read aloud"}</button>
          {panel && <><Link href="/genie" className="round" aria-label="Open full page" title="Open full page"><Icon name="grow" /></Link><button className="round" aria-label="Close chat" title="Close" onClick={onClose}><Icon name="close" /></button></>}
        </div>
        {listing && list}
        {ready && !smart && <p className="simple" role="note">Genie is in simple mode and only understands short requests, because no AI model is connected. The README explains how to add one.</p>}
        <div className="thread" ref={thread} role="log" aria-live="polite">
          {ready && messages.length === 0 && !ask && !about && (
            <div className="hello">
              <h1>{hour >= 5 && hour < 11 ? "What’s for breakfast" : hour < 16 && hour >= 11 ? "What’s for lunch" : hour >= 16 && hour < 19 ? "Snack time" : "What’s for dinner"}, {me.name.split(" ")[0]}?</h1>
              <p>Ask in English, Hindi or a mix. I’ll show you the bill before anything is ordered.</p>
              {(history.data?.chats.length ?? 0) > 0 && <p className="fresh-note">A new chat starts fresh. If you mentioned an allergy in another chat, <Link href="/account">save it to your account</Link> so it always applies.</p>}
              <div className="ideas">
                {ideas(hour, me.diet).map(([t, photo]) => <button key={t} className="idea" onClick={() => send(t)}><Photo name={photo} sizes="200px" eager />{t}</button>)}
                {usual && <button onClick={() => send("My usual, please")}>Your usual: {usual.name} from {usual.restaurant_name}</button>}
                {orders.length > 0 && <><button onClick={() => send("What did I order last?")}>What did I order last?</button><button onClick={() => send("How much have I spent this month?")}>How much have I spent this month?</button></>}
              </div>
            </div>
          )}
          {messages.map((m) => m.role === "status" ? <p key={m.id} className="status">{m.text}</p> : (
            <article key={m.id} className={m.role} aria-label={m.role === "user" ? "You" : "Genie"}>
              {m.trace.length > 0 && <Trace items={m.trace} />}
              {m.text && (m.role === "assistant" ? <SmoothText text={m.text} onGrow={follow} /> : <p className="say">{m.text}</p>)}
              {m.trace.map((t) => t.name === "preview_order" && t.data?.confirmation_id === pending && pending
                ? <Bill key={t.id} d={t.data} busy={busy} onYes={() => send("Yes, place the order")} /> : null)}
              {!m.running && !m.trace.some((t) => t.ok && ["add_to_cart", "preview_order", "reorder"].includes(t.name)) && <Found trace={m.trace} text={m.text} />}
              {m.running && <p className="running"><span key={m.running} className="swap">{m.running}</span><i /><i /><i /></p>}
            </article>
          ))}
          {opening && about && <section className="about-page" aria-label={`About ${about.title}`} ref={intro}><h1>Ask about {about.title}</h1><p>{about.line}</p>
            <div>{about.asks.map((t) => <button key={t} onClick={() => send(t)}>{t}</button>)}</div>{messages.length > 0 ? <small>Your earlier messages are above.</small> : (history.data?.chats.length ?? 0) > 0 && <small>A new chat starts fresh. If you mentioned an allergy in another chat, <Link href="/account">save it to your account</Link>.</small>}</section>}
          <div ref={end} />
        </div>
        {notice && <p className="notice" role="alert">{notice}<button className="link" onClick={() => setNotice("")}>Dismiss</button></p>}
        {cart.items.length > 0 && !pending && !busy && <button className="bill-chip" onClick={() => send("Show me the bill", "preview")}>Show the bill for <Roll value={cart.total}>{rupees(cart.total)}</Roll></button>}
        <form className="composer" onSubmit={(e) => { e.preventDefault(); void send(draft); }}>
          <label className="sr" htmlFor="ask">Ask Genie</label>
          <input id="ask" ref={field} value={voice.heard || draft} onChange={(e) => setDraft(e.target.value)} maxLength={1000} autoComplete="off" placeholder={voice.listening ? "Listening" : about ? `Ask about ${about.title}` : "Something spicy, no peanuts"} />
          {voice.canListen && <>
            <button type="button" className="quiet lang" onClick={voice.switchLang} aria-label={`Voice language: ${voice.lang === "en-IN" ? "English" : "Hindi"}. Switch`}>{voice.lang === "en-IN" ? "EN" : "हि"}</button>
            <button type="button" className={`mic${voice.listening ? " on" : ""}`} disabled={!ready} onClick={voice.toggleListening} aria-label={voice.listening ? "Stop listening" : "Speak your order"}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg></button></>}
          <button className="primary" disabled={busy || !ready || !draft.trim()}>Send</button>
        </form>
      </Box>
    </>
  );
}

/** Dishes Genie found and talked about, ready to add. Skipped once something is in the cart, because then the bill is what matters. */
function Found({ trace, text }: { trace: TraceItem[]; text: string }) {
  const all = new Map<string, DishCard>();
  for (const t of trace) for (const d of (t.data?.dishes ?? []) as DishCard[]) all.set(d.dish_id, d);
  const said = text.toLowerCase(), named = [...all.values()].filter((d) => said.includes(d.name.toLowerCase())), seen = new Set<string>();
  const list = named.filter((d) => { const k = `${d.name}|${d.price}|${d.restaurant_id}`; return !seen.has(k) && seen.add(k); }).slice(0, 4);
  if (!list.length) return null;
  return <ul className="dish-hits">{list.map((d) => <li key={d.dish_id}><Photo name={d.name} sizes="96px" /><div><b><VegMark type={d.veg_type} />{d.name}</b><Link href={`/restaurants/${d.restaurant_id}`}>{d.restaurant_name}</Link><span className="facts"><b>{rupees(d.price)}</b><Rating value={d.rating} /><span>{d.eta_minutes} min</span></span></div><DishAdd dish={d} /></li>)}</ul>;
}

function Trace({ items }: { items: TraceItem[] }) {
  return (
    <details className="trace">
      <summary>{items.at(-1)!.summary}{items.length > 1 && <small>{items.length} steps</small>}</summary>
      <ol>{items.map((t) => <li key={t.id} className={t.ok ? "" : "bad"}><span>{t.summary}</span><code>{t.name}({Object.entries(t.args).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(", ")})</code></li>)}</ol>
    </details>
  );
}

function Bill({ d, busy, onYes }: { d: any; busy: boolean; onYes: () => void }) {
  return (
    <div className="bill">
      <h2>{d.restaurant.name}</h2>
      <ul>{d.items.map((i: any) => <li key={i.dish_id}><Photo name={i.name} sizes="56px" /><span><VegMark type={i.veg_type} />{i.name}<small>{i.quantity} × {rupees(i.price)}</small></span><b>{rupees(i.line_total)}</b></li>)}</ul>
      <p className="total"><span>Total</span><b>{rupees(d.total)}</b></p>
      <p className="where">About {d.eta_minutes} minutes to {d.address}</p>
      {d.over_budget && <p className="heads-up">This is over your usual {rupees(d.budget)}.</p>}
      {d.needs_second_confirmation && <p className="heads-up">Orders above ₹2,000 need a second yes.</p>}
      <button className="primary" disabled={busy} onClick={onYes}>Place order</button>
    </div>
  );
}
