"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { Photo } from "./Photo";
import { useLoad, useStore } from "./Shell";
import { api, copyText, VegMark } from "./shared";

interface Token { id: string; label: string; expires_at: string; last_used_at: string | null }
const AGENTS = ["Cursor", "Claude Code", "Claude Desktop", "Another agent"] as const;
type Agent = (typeof AGENTS)[number];
const HOW: Record<Agent, string> = {
  Cursor: "Press the button to add Twiggy, or paste this into ~/.cursor/mcp.json.",
  "Claude Code": "Run this in your terminal, then start Claude Code.",
  "Claude Desktop": "In Claude, open Settings, Developer, Edit Config. Paste this in, save, and restart Claude. It needs Node.js on your computer.",
  "Another agent": "Add this to your agent’s MCP settings. It must support Streamable HTTP.",
};
function setup(agent: Agent, url: string, token: string) {
  const server = { url, headers: { Authorization: `Bearer ${token}` } };
  if (agent === "Claude Code") return `claude mcp add --transport http twiggy ${url} --header "Authorization: Bearer ${token}"`;
  if (agent === "Claude Desktop") return JSON.stringify({ mcpServers: { twiggy: { command: "npx", args: ["-y", "mcp-remote", url, "--header", "Authorization:${AUTH}"], env: { AUTH: `Bearer ${token}` } } } }, null, 2);
  return JSON.stringify({ mcpServers: { twiggy: server } }, null, 2);
}
const ago = (s: string) => { const m = Math.floor((Date.now() - +new Date(s)) / 60000); return m < 2 ? "Connected, used just now" : m < 60 ? `Last used ${m} minutes ago` : m < 1440 ? `Last used ${Math.floor(m / 60)} ${m < 120 ? "hour" : "hours"} ago` : `Last used ${new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "long", timeZone: "Asia/Kolkata" })}`; };

export function Connect() {
  const { toast } = useStore(), { data, reload } = useLoad<{ tokens: Token[] }>("/api/tokens");
  const [agent, setAgent] = useState<Agent>("Cursor"), [fresh, setFresh] = useState<{ id: string; token: string; agent: Agent } | null>(null), [copied, setCopied] = useState(false), [busy, setBusy] = useState(false);
  const attempt = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e) { toast((e as Error).message, true); } setBusy(false); };
  const waiting = data?.tokens.some((t) => !t.last_used_at) ?? false;
  useEffect(() => { // the page notices when the agent makes its first call
    if (!waiting) return;
    const timer = setInterval(() => { if (!document.hidden) void reload(); }, 3000);
    return () => clearInterval(timer);
  }, [waiting, reload]);
  const url = typeof location === "undefined" ? "" : `${location.origin}/mcp`, local = typeof location !== "undefined" && ["localhost", "127.0.0.1"].includes(location.hostname);
  const code = fresh && setup(fresh.agent, url, fresh.token), mine = fresh && data?.tokens.find((t) => t.id === fresh.id);
  const cursor = fresh?.agent === "Cursor" ? `cursor://anysphere.cursor-deeplink/mcp/install?name=twiggy&config=${encodeURIComponent(btoa(JSON.stringify({ url, headers: { Authorization: `Bearer ${fresh.token}` } })))}` : null;
  return (
    <main className="page connect">
      <header><h1>Connect your AI agent</h1><p>Use Twiggy from Claude, Cursor or any agent that supports MCP. It searches, fills your cart and tracks orders on this account, and your food rules always apply.</p></header>
      <div className="two">
        <section className="setup">
          <h2>Which agent do you use?</h2>
          <div className="agents" role="group" aria-label="Agent">{AGENTS.map((a) => <button key={a} aria-pressed={agent === a} onClick={() => setAgent(a)}><Icon name="agent" />{a}</button>)}</div>
          {fresh?.agent !== agent && <button className="primary" disabled={busy} onClick={() => attempt(async () => { const label = agent === "Another agent" ? "My agent" : agent, r = await api("/api/tokens", "POST", { label }); setFresh({ id: r.id, token: r.token, agent }); setCopied(false); await reload(); })}>Connect {agent === "Another agent" ? "my agent" : agent}</button>}
          {code && fresh.agent === agent && <div className="token">
            <p>{HOW[agent]}</p><pre tabIndex={0}>{code}</pre>
            <p className="cart-actions">{cursor && <a className="primary" href={cursor}>Add to Cursor</a>}<button className="quiet" onClick={() => attempt(async () => { await copyText(code); setCopied(true); })}>{copied ? "Copied" : "Copy"}</button></p>
            <p className={`link-state${mine?.last_used_at ? " on" : ""}`} role="status"><i />{mine?.last_used_at ? `${agent === "Another agent" ? "Your agent" : agent} is connected` : "Waiting for its first message to Twiggy"}</p>
            <p className="hint">This contains a private key to your account. It is shown once, so copy it now, and don’t share it.{local && " Twiggy is running on this computer, so only agents on this computer can reach it."}</p></div>}
        </section>
        <section className="bill"><h2>Your agents</h2>
          {data?.tokens.length ? <ul className="tokens">{data.tokens.map((t) => <li key={t.id}><span className={`link-state${t.last_used_at ? " on" : ""}`}><i /><span>{t.label}<small>{t.last_used_at ? ago(t.last_used_at) : "Not used yet"}</small></span></span>
            <button className="link danger" aria-label={`Disconnect ${t.label}`} onClick={() => attempt(async () => { await api(`/api/tokens?id=${t.id}`, "DELETE"); if (fresh?.id === t.id) setFresh(null); await reload(); toast(`Disconnected ${t.label}`); })}>Disconnect</button></li>)}</ul> : <p className="where">None yet. Agents you connect are listed here, and you can disconnect them at any time.</p>}
        </section>
      </div>
      <section className="shelf"><h2>Then just ask</h2><ul className="asks">
        {[["Find me something spicy under ₹400 and get it ready to order", "Kadai Paneer"], ["Reorder what I had last time", "Masala Dosa"], ["Where is my order?", "Vada Pav"]].map(([t, photo]) => <li key={t}><Photo name={photo} sizes="72px" /><span>{t}</span></li>)}</ul></section>
      <section className="shelf"><h2>What an agent can and can’t do</h2><ul className="rules">
        <li>It can search, read menus, change your cart, place, track and cancel orders, and see your past orders.</li>
        <li>It can’t order without preparing a bill first, and orders above ₹2,000 need a second confirmation.</li>
        <li>It can’t add food that breaks your diet or allergy rules, or change your address or password.</li></ul>
        <p>No agent of your own? <Link href="/genie">Genie</Link> is built in and uses the same tools.</p></section>
    </main>
  );
}

/** The invitation on the home page. */
export function ConnectBand() {
  return (
    <section className="connect-band">
      <div><h2>Connect your AI agent</h2><p>Order from Claude, Cursor or any agent that supports MCP. Your diet and allergy rules go with it.</p><Link className="primary" href="/connect">Connect your agent</Link></div>
      <div className="demo" aria-hidden="true"><p>Get me a dosa under ₹350, no peanuts</p><div><Photo name="Masala Dosa" sizes="64px" /><span><b><VegMark type="veg" />Masala Dosa</b><small>In your cart. Shall I place the order?</small></span></div></div>
    </section>
  );
}
