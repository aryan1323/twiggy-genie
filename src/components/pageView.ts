"use client";
import { useEffect, useSyncExternalStore } from "react";

/** What the person has set on the page they are on: filters, an open dish, a typed note. Genie gets it with each message. */
export interface PageView { title?: string; find?: string; mild?: boolean; all?: boolean; sort?: string; dish?: string; show?: string; note?: string }
const NONE: PageView = {};
let current = NONE;
const listeners = new Set<() => void>();
const publish = (v: PageView) => { current = v; listeners.forEach((fn) => fn()); };

export function usePageView(view: PageView) {
  const key = JSON.stringify(view);
  useEffect(() => { publish(JSON.parse(key)); return () => publish(NONE); }, [key]);
}
export const useCurrentView = () => useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => current, () => NONE);
/** Where the person is, for the server to look up. The server never trusts page contents from the browser. */
export const pageNow = () => { const { title: _, ...view } = current; return { path: (location.pathname + location.search).slice(0, 400), view }; };

/** Lets a page open the chat, and hear when it closes. */
export const chatEvents = typeof window === "undefined" ? null : new EventTarget();
export const openChat = () => chatEvents?.dispatchEvent(new Event("open"));
export function useChatEvent(name: "open" | "closed", fn: () => void) {
  useEffect(() => { chatEvents?.addEventListener(name, fn); return () => chatEvents?.removeEventListener(name, fn); });
}
