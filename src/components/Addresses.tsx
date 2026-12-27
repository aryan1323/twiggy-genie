"use client";
import { useEffect, useRef, useState } from "react";
import type { SavedAddress } from "@/application/accounts";
import { CITIES } from "@/domain/cities";
import { Icon } from "./Icon";
import { useStore } from "./Shell";
import { api, fullAddress, type Me } from "./shared";

/** Where to deliver. Switching changes the profile, so search, Genie and every connected assistant follow. */
export function AddressDialog({ onClose }: { onClose: () => void }) {
  const { me, setMe, cart, toast } = useStore(), ref = useRef<HTMLDialogElement>(null);
  const [list, setList] = useState<SavedAddress[] | null>(null), [adding, setAdding] = useState(false), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => { ref.current?.showModal(); api("/api/addresses").then((d) => setList(d.addresses), (e) => setError(e.message)); }, []);
  async function run(fn: () => Promise<Me>) {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const next = await fn(), moved = next.city !== me.city;
      setMe(next); onClose();
      toast(moved && cart.items.length ? `Delivering in ${next.city} now. The food in your cart is from ${me.city}, so it can’t be ordered here.` : `Delivering to ${next.address}`, moved && cart.items.length > 0);
    } catch (e) { setError((e as Error).message); setBusy(false); }
  }
  return (
    <dialog ref={ref} className="ask sheet-form" aria-labelledby="address-title" onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <header><h2 id="address-title">Where should we deliver?</h2><button className="round" onClick={onClose} aria-label="Close"><Icon name="close" /></button></header>
      {!list && !error && <div className="ghost" style={{ height: "5rem" }} aria-label="Loading" />}
      <ul className="addresses">{list?.map((a) => (
        <li key={a.id}><button className="address" aria-pressed={a.current} disabled={busy} onClick={() => (a.current ? onClose() : run(() => api(`/api/addresses/${a.id}`, "PUT")))}><Icon name="pin" /><span><b>{a.label}</b><small>{fullAddress(a.address, a.city)}</small></span>{a.current && <em>Delivering here</em>}</button>
          {!a.current && <button className="link" aria-label={`Remove ${a.label}, ${a.address}`} onClick={() => api(`/api/addresses/${a.id}`, "DELETE").then((d) => setList(d.addresses), (e) => setError(e.message))}>Remove</button>}</li>
      ))}</ul>
      {adding ? (
        <form onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void run(() => api("/api/addresses", "POST", { label: f.get("label"), address: f.get("address"), city: f.get("city") })); }}>
          <label className="field">Address<input name="address" autoComplete="street-address" required minLength={5} maxLength={200} placeholder="Flat, building, street, area" autoFocus /></label>
          <div className="row"><label className="field">City<select name="city" defaultValue={me.city}>{Object.keys(CITIES).map((c) => <option key={c}>{c}</option>)}</select></label>
            <label className="field">Name it<input name="label" required maxLength={30} placeholder="Work" /></label></div>
          <button className="primary" disabled={busy}>Save and deliver here</button>
        </form>
      ) : list && <button className="quiet" onClick={() => setAdding(true)}>Add a new address</button>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </dialog>
  );
}
