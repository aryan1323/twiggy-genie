"use client";
import Link from "next/link";
import { RECENT } from "./Search";
import { useStore } from "./Shell";
import { api, ProfileFields, readProfile } from "./shared";

const leave = () => { try { localStorage.removeItem(RECENT); } catch { /* private browsing */ } location.assign("/"); };
export function Account() {
  const { me, setMe, toast, confirm } = useStore();
  const attempt = async (fn: () => Promise<void>) => { try { await fn(); } catch (e) { toast((e as Error).message, true); } };
  const submit = (fn: (f: FormData, form: HTMLFormElement) => Promise<void>) => (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); const form = e.currentTarget; void attempt(() => fn(new FormData(form), form)); };
  return (
    <main className="page account">
      <h1>{me.name}<small>{me.email}</small></h1>
      <form onSubmit={submit(async (_, form) => { setMe(await api("/api/me", "PUT", readProfile(form))); toast("Changes saved"); })}>
        <h2>Food rules and delivery</h2><ProfileFields key={me.address + me.city} me={me} /><button className="primary">Save changes</button>
      </form>
      <section><h2>Your AI agents</h2><p>Order from Claude, Cursor or any agent that supports MCP, with the same food rules.</p><Link className="quiet" href="/connect">Connect or disconnect an agent</Link></section>
      <form onSubmit={submit(async (f, form) => { await api("/api/me/password", "POST", { current: f.get("current"), next: f.get("next") }); form.reset(); toast("Password changed. Other browsers are logged out."); })}>
        <h2>Password</h2><div className="row"><label className="field">Current password<input name="current" type="password" required autoComplete="current-password" /></label><label className="field">New password<input name="next" type="password" required minLength={8} autoComplete="new-password" /></label></div><button className="quiet">Change password</button>
      </form>
      <button className="quiet logout" onClick={() => attempt(async () => { await api("/api/auth/logout", "POST"); leave(); })}>Log out</button>
      <details><summary>Delete account</summary>
        <form className="inline" onSubmit={submit(async (f) => { if (!(await confirm({ title: "Delete your account?", body: "Your profile, orders and chats are erased for good.", yes: "Delete account", no: "Keep account", danger: true }))) return; await api("/api/me/delete", "POST", { password: f.get("password") }); leave(); })}>
          <label className="field">Your password<input name="password" type="password" required autoComplete="current-password" /></label><button className="quiet danger">Delete account</button></form></details>
    </main>
  );
}
