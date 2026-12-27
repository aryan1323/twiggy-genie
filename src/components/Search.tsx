"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import { Photo } from "./Photo";
import { api, rupees, VegMark } from "./shared";

interface Suggestions { dishes: { name: string; veg_type: string; from_price: number; places: number }[]; restaurants: { restaurant_id: string; name: string; cuisine: string; is_open: boolean }[] }
type Row = { key: string; go: () => void; body: React.ReactNode };
export const RECENT = "twiggy-searches";
const none: Suggestions = { dishes: [], restaurants: [] };
const readRecent = (): string[] => { try { const x = JSON.parse(localStorage.getItem(RECENT) ?? "[]"); return Array.isArray(x) ? x.filter((s) => typeof s === "string").slice(0, 5) : []; } catch { return []; } };

/** On the home page results change as you type. Everywhere else, a list of dishes and restaurants opens under the box. */
export function Search() {
  const params = useSearchParams(), path = usePathname(), router = useRouter(), home = path === "/", fromUrl = home ? params.get("q") ?? "" : "";
  const [text, setText] = useState(fromUrl), [open, setOpen] = useState(false), [found, setFound] = useState(none), [recent, setRecent] = useState<string[]>([]), [at, setAt] = useState(-1);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined), mine = useRef(fromUrl), run = useRef(0);
  useEffect(() => { if (fromUrl !== mine.current) { mine.current = fromUrl; setText(fromUrl); } }, [fromUrl]);
  useEffect(() => { setOpen(false); }, [path]);
  function remember(q: string) {
    q = q.trim();
    if (q.length < 3) return;
    const next = [q, ...readRecent().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 5);
    try { localStorage.setItem(RECENT, JSON.stringify(next)); } catch { /* private browsing */ }
  }
  function go(q: string) {
    clearTimeout(timer.current); mine.current = q.trim();
    const p = new URLSearchParams(home ? params : undefined);
    if (q.trim()) p.set("q", q.trim()); else p.delete("q");
    router[home ? "replace" : "push"](`/${p.size ? `?${p}` : ""}`, { scroll: false });
  }
  const pick = (q: string) => { setText(q); remember(q); setOpen(false); go(q); };
  function type(v: string) {
    setText(v); setAt(-1); clearTimeout(timer.current);
    if (home) { setOpen(false); timer.current = setTimeout(() => go(v), 250); return; }
    setOpen(true);
    const id = ++run.current;
    if (!v.trim()) { setFound(none); setRecent(readRecent()); return; }
    timer.current = setTimeout(() => api<Suggestions>(`/api/suggest?q=${encodeURIComponent(v)}`).then((d) => { if (id === run.current) setFound(d); }, () => {}), 150);
  }
  const rows: Row[] = !text.trim() ? recent.map((q) => ({ key: `q${q}`, go: () => pick(q), body: <><Icon name="recent" /><span>{q}</span></> })) : home ? [] : [
    ...found.dishes.map((d) => ({ key: d.name, go: () => pick(d.name), body: <><Photo name={d.name} sizes="48px" /><span><b><VegMark type={d.veg_type} />{d.name}</b><small>from {rupees(d.from_price)} at {d.places} {d.places === 1 ? "restaurant" : "restaurants"}</small></span></> })),
    ...found.restaurants.map((r) => ({ key: r.restaurant_id, go: () => { setText(""); setOpen(false); router.push(`/restaurants/${r.restaurant_id}`); }, body: <><Icon name="shop" /><span><b>{r.name}</b><small>{r.cuisine}{r.is_open ? "" : ", closed"}</small></span></> })),
  ];
  const shown = open && rows.length > 0;
  return (
    <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); if (shown && at >= 0) rows[at].go(); else { remember(text); setOpen(false); go(text); } }}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) { setOpen(false); if (home) remember(text); } }}>
      <Icon name="search" />
      <input type="search" role="combobox" aria-autocomplete="list" aria-label="Search dishes and restaurants" placeholder="Search food" value={text} maxLength={100} autoComplete="off"
        aria-expanded={shown} aria-controls="suggestions" aria-activedescendant={shown && at >= 0 ? `suggestion-${at}` : undefined}
        onFocus={() => { if (!text.trim()) { setRecent(readRecent()); setOpen(true); } }} onChange={(e) => type(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && shown) { e.preventDefault(); setOpen(false); }
          if (!shown || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
          e.preventDefault(); setAt((n) => (n + (e.key === "ArrowDown" ? 1 : n < 0 ? 0 : -1) + rows.length) % rows.length);
        }} />
      <div id="suggestions" className="suggestions" hidden={!shown}>
        {!text.trim() && <p>Recent searches</p>}
        <ul role="listbox" aria-label="Suggestions">{rows.map((r, i) => <li key={r.key} id={`suggestion-${i}`} role="option" aria-selected={i === at} onMouseDown={(e) => e.preventDefault()} onClick={r.go}>{r.body}</li>)}</ul>
      </div>
    </form>
  );
}
