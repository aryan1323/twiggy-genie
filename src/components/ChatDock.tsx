"use client";
import { useEffect, useRef, useState } from "react";
import { ChatApp } from "./ChatApp";
import { Icon } from "./Icon";
import { chatEvents, useChatEvent } from "./pageView";

/** The chat button that stays at the bottom left. The chat stays loaded once opened, so closing it never cuts off a reply. */
export function ChatDock() {
  const [used, setUsed] = useState(false), [open, setOpen] = useState(false), button = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null);
  const close = () => { setOpen(false); chatEvents?.dispatchEvent(new Event("closed")); button.current?.focus(); };
  useChatEvent("open", () => { setUsed(true); setOpen(true); });
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && box.current?.contains(document.activeElement)) close(); };
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [open]);
  return (
    <>
      {used && <div className="chat-box" ref={box} hidden={!open}><ChatApp onClose={close} shown={open} /></div>}
      <button ref={button} className={open ? "chat-button on" : "chat-button"} aria-expanded={open} onClick={() => { if (open) return close(); setUsed(true); setOpen(true); }}><Icon name={open ? "close" : "chat"} /><span>{open ? "Close chat" : "Chat"}</span></button>
    </>
  );
}
