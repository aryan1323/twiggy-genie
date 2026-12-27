"use client";
import { useState } from "react";
import { Photo } from "./Photo";
import { api, ProfileFields, readProfile, VegMark } from "./shared";

export function Welcome() {
  const [mode, setMode] = useState<"signup" | "login">("signup");
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget, f = new FormData(form);
    setBusy(true); setError("");
    try {
      const who = { email: f.get("email"), password: f.get("password") };
      await api(`/api/auth/${mode}`, "POST", mode === "login" ? who : { ...who, name: f.get("name"), ...readProfile(form) });
      location.reload();
    } catch (x) { setError((x as Error).message); setBusy(false); }
  }
  return (
    <main className="welcome">
      <section className="pitch leaf">
        <Photo name="Veg Thali" sizes="(max-width: 860px) 100vw, 55vw" eager />
        <p className="wordmark">Twiggy</p>
        <div className="pitch-body">
          <h1>Say what you can’t eat once. Then just ask for dinner.</h1>
          <figure className="sample">
            <blockquote>Something spicy under ₹300 in 30 minutes. No peanuts, I’m vegetarian.</blockquote>
            <figcaption>
              <Photo name="Mysore Masala Dosa" sizes="64px" /><span><VegMark type="veg" />Mysore Masala Dosa</span>
              <span>Nothing is ordered until you say yes.</span>
            </figcaption>
          </figure>
        </div>
      </section>
      <section className="entry">
        <form onSubmit={submit} key={mode}>
          <h2>{mode === "signup" ? "Set up your table" : "Log in"}</h2>
          {mode === "signup" && <label className="field">Name<input name="name" autoComplete="name" required maxLength={60} /></label>}
          <div className="row">
            <label className="field">Email<input name="email" type="email" autoComplete="email" required /></label>
            <label className="field">Password<input name="password" type="password" required minLength={mode === "signup" ? 8 : 1} autoComplete={mode === "signup" ? "new-password" : "current-password"} /></label>
          </div>
          {mode === "signup" && <ProfileFields />}
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="primary" disabled={busy}>{mode === "signup" ? "Create account" : "Log in"}</button>
          <p className="switch">{mode === "signup" ? "Already have an account?" : "New to Twiggy?"}{" "}
            <button type="button" className="link" onClick={() => { setMode(mode === "signup" ? "login" : "signup"); setError(""); }}>{mode === "signup" ? "Log in" : "Create an account"}</button></p>
        </form>
      </section>
    </main>
  );
}
