"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** Movement shared by the whole site. Only transform and opacity are animated, so the browser can run it off the main thread. */
export const EASE = "cubic-bezier(.32,.72,0,1)";
export const calm = () => typeof matchMedia === "undefined" || matchMedia("(prefers-reduced-motion: reduce)").matches;
const useIsoLayout = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Throws a copy of the dish into the cart along an arc, then the cart takes the hit. */
export function flyToCart(from: Element | null | undefined) {
  if (!from || calm()) return;
  const target = [...document.querySelectorAll<HTMLElement>("[data-cart]")].find((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight && getComputedStyle(el).visibility !== "hidden";
  });
  if (!target) return;
  const a = from.getBoundingClientRect(), b = target.getBoundingClientRect(), size = Math.min(a.width, 96);
  const x0 = a.left + a.width / 2 - size / 2, y0 = a.top + a.height / 2 - size / 2;
  const dx = b.left + Math.min(b.width / 2, 80) - size / 2 - x0, dy = b.top + b.height / 2 - size / 2 - y0;
  const lift = Math.min(140, 50 + Math.hypot(dx, dy) * 0.14);
  const flyer = document.createElement("div");
  flyer.className = "flyer"; flyer.ariaHidden = "true";
  flyer.style.cssText = `left:${x0}px;top:${y0}px;width:${size}px;height:${size}px`;
  flyer.append(from.cloneNode(true));
  (from.closest("dialog") ?? document.body).append(flyer); // an open dialog covers everything outside it
  // Sideways speed is constant and the height is a parabola, which is how a thrown thing moves.
  const frames = Array.from({ length: 21 }, (_, i) => {
    const t = i / 20;
    return { transform: `translate3d(${dx * t}px,${dy * t - 4 * lift * t * (1 - t)}px,0) rotate(${(dx < 0 ? -1 : 1) * 200 * t}deg) scale(${1 - 0.74 * t * t})`, opacity: t > 0.9 ? 1 - (t - 0.9) * 7 : 1 };
  });
  const flight = flyer.animate(frames, { duration: Math.min(780, 460 + Math.hypot(dx, dy) * 0.28), easing: "cubic-bezier(.35,.1,.65,.95)" });
  const land = () => flyer.remove();
  flight.oncancel = land;
  flight.onfinish = () => { land(); target.animate([{ scale: "1" }, { scale: "1.09 .93", offset: 0.25 }, { scale: ".97 1.05", offset: 0.55 }, { scale: "1" }], { duration: 420, easing: "ease-out" }); };
}

/**
 * Children with data-flip slide to their new place when the list changes. With `leaving`, removed ones fade out where they were.
 * Offsets ignore running transforms, and moves add up, so interrupting one with another stays smooth.
 */
export function useFlip<T extends HTMLElement>(leaving = false) {
  const ref = useRef<T>(null), before = useRef(new Map<string, { el: HTMLElement; x: number; y: number; w: number }>());
  useIsoLayout(() => {
    const box = ref.current, now = new Map<string, { el: HTMLElement; x: number; y: number; w: number }>();
    for (const el of box?.querySelectorAll<HTMLElement>(":scope > [data-flip]") ?? []) now.set(el.dataset.flip!, { el, x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth });
    if (box && !calm()) {
      for (const [id, n] of now) {
        const o = before.current.get(id);
        if (o && (o.x !== n.x || o.y !== n.y)) n.el.animate([{ transform: `translate(${o.x - n.x}px,${o.y - n.y}px)` }, { transform: "translate(0,0)" }], { duration: 420, easing: EASE, composite: "add" });
      }
      if (leaving) for (const [id, o] of before.current) {
        if (now.has(id)) continue;
        const ghost = document.createElement("div");
        ghost.className = "leaving"; ghost.inert = true; ghost.ariaHidden = "true"; ghost.innerHTML = o.el.innerHTML;
        ghost.style.cssText = `left:${o.x}px;top:${o.y}px;width:${o.w}px`;
        box.parentElement!.append(ghost);
        ghost.animate([{ opacity: 1 }, { opacity: 0, transform: "translateX(28px) scale(.96)" }], { duration: 220, easing: "ease-in", fill: "forwards" }).finished.finally(() => ghost.remove());
      }
    }
    before.current = now;
  });
  return ref;
}

/** A number that rolls up or down when it changes. The text itself is always the real value. */
export function Roll({ value, children }: { value: number; children?: React.ReactNode }) {
  const last = useRef(value), way = useRef("");
  if (value !== last.current) { way.current = value > last.current ? "up" : "down"; last.current = value; }
  return <i key={value} className={`roll ${way.current}`}>{children ?? value}</i>;
}

/** Models send text in lumps. This lets it out at an even pace that speeds up when it falls behind. */
export function SmoothText({ text, onGrow }: { text: string; onGrow: () => void }) {
  const [shown, setShown] = useState(text.length > 40 || calm() ? text.length : 0), at = useRef(shown);
  const grow = useRef(onGrow); grow.current = onGrow;
  useEffect(() => {
    if (calm()) { at.current = text.length; setShown(text.length); return; }
    let frame = 0, last = performance.now();
    const tick = (now: number) => {
      const left = text.length - at.current;
      if (left <= 0) return;
      at.current = Math.min(text.length, at.current + Math.max(0.09, left * 0.008) * (now - last)); last = now;
      setShown(Math.floor(at.current)); grow.current();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [text]);
  return <p className="say">{text.slice(0, shown)}</p>;
}
