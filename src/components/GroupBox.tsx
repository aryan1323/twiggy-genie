"use client";
import { useState } from "react";
import type { Person } from "@/application/groups";
import { useStore } from "./Shell";
import { copyText } from "./shared";

export function People({ people, you }: { people: Person[]; you?: string }) {
  return <ul className="people">{people.map((p) => <li key={p.id}><b>{p.name}{p.id === you && " (you)"}</b><small>{p.items.length ? p.items.map((i) => `${i.quantity} × ${i.name}`).join(", ") : "Still choosing"}</small></li>)}</ul>;
}

/** Beside the host's cart: start a group order, share its link, and see who added what. */
export function GroupBox() {
  const { cart, group, startGroup, stopGroup, toast } = useStore(), [copied, setCopied] = useState(false);
  if (!group) return cart.restaurant ? (
    <section className="group-box"><h2>Eating with others?</h2><p>Share a link and let friends add their own dishes to this cart. They don’t need an account.</p>
      <button className="quiet" onClick={() => startGroup(cart.restaurant!.restaurant_id)}>Order with friends</button></section>
  ) : null;
  const link = typeof location === "undefined" ? "" : `${location.origin}/group/${group.code}`, local = typeof location !== "undefined" && ["localhost", "127.0.0.1"].includes(location.hostname);
  const copy = async () => { try { await copyText(link); setCopied(true); } catch (e) { toast((e as Error).message, true); } };
  return (
    <section className="group-box" aria-label="Group order"><h2>Ordering with friends</h2>
      <p>Anyone with this link can add dishes until you order. Your food rules apply to theirs too.</p>
      <code suppressHydrationWarning>{link}</code>
      <p className="cart-actions"><button className="primary" onClick={copy}>{copied ? "Link copied" : "Copy link"}</button><button className="link" onClick={stopGroup}>Stop link</button></p>
      {local && <p>Twiggy is running on this computer, so this link only opens here.</p>}
      <div role="status" style={{ width: "100%" }}>{group.people.length ? <People people={group.people} /> : <p>Nobody has joined yet.</p>}</div>
    </section>
  );
}
