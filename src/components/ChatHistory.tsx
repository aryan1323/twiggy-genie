"use client";
import { Icon } from "./Icon";

export interface SavedChat { id: string; title: string; updated_at: string }
const IST = { timeZone: "Asia/Kolkata" } as const, day = (d: Date) => d.toLocaleDateString("en-CA", IST);
/** Today shows the time, other days show the date. */
function when(s: string) {
  const d = new Date(s), now = new Date();
  if (day(d) === day(now)) return d.toLocaleTimeString("en-IN", { ...IST, hour: "numeric", minute: "2-digit" });
  return day(d) === day(new Date(+now - 86400000)) ? "Yesterday" : d.toLocaleDateString("en-IN", { ...IST, day: "numeric", month: "short" });
}
export function ChatHistory({ chats, error, current, busy, onOpen, onDelete }: { chats?: SavedChat[]; error?: string; current: string | null; busy: boolean; onOpen: (id: string) => void; onDelete: (c: SavedChat) => void }) {
  if (!chats) return <p className="no-chats">{error ?? "Loading your chats"}</p>;
  if (!chats.length) return <p className="no-chats">Your chats are kept here, so you can come back to them.</p>;
  return (
    <ul className="chat-list">{chats.map((c) => <li key={c.id}>
      <button disabled={busy} aria-current={c.id === current ? "true" : undefined} onClick={() => onOpen(c.id)}><span>{c.title}</span><small>{when(c.updated_at)}</small></button>
      <button className="bin" disabled={busy} aria-label={`Delete chat: ${c.title}`} title="Delete" onClick={() => onDelete(c)}><Icon name="trash" /></button>
    </li>)}</ul>
  );
}
