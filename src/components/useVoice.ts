"use client";
import { useEffect, useRef, useState } from "react";

/** Speech in and out with the browser's own engine. Hidden where the browser has no support. */
export function useVoice(onFinal: (text: string) => void, onProblem: (text: string) => void) {
  const [canListen, setCanListen] = useState(false), [canSpeak, setCanSpeak] = useState(false);
  const [listening, setListening] = useState(false), [speaking, setSpeaking] = useState(false);
  const [heard, setHeard] = useState(""), [lang, setLang] = useState<"en-IN" | "hi-IN">("en-IN");
  const rec = useRef<any>(null), final = useRef(onFinal);
  final.current = onFinal;
  useEffect(() => {
    setCanListen(isSecureContext && !!((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition));
    setCanSpeak("speechSynthesis" in window);
    return () => { rec.current?.abort(); window.speechSynthesis?.cancel(); };
  }, []);
  function toggleListening() {
    if (listening) { rec.current?.stop(); return; }
    window.speechSynthesis?.cancel();
    const r = new ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition)();
    rec.current = r; r.lang = lang; r.interimResults = true;
    let text = "";
    r.onresult = (e: any) => { text = [...e.results].map((x: any) => x[0].transcript).join(""); setHeard(text); };
    r.onerror = (e: any) => { if (e.error === "not-allowed") onProblem("Allow microphone access in your browser to speak your order."); else if (e.error === "network") onProblem("This browser's speech service isn't available. Type your order instead."); };
    r.onend = () => { setListening(false); setHeard(""); if (text.trim()) final.current(text); };
    r.start(); setListening(true);
  }
  function say(text: string) {
    if (!speaking || !canSpeak) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text.replace(/₹\s?(\d+(?:,\d+)*)/g, "$1 rupees"));
    u.lang = lang; window.speechSynthesis.speak(u);
  }
  /** Closing the chat ends any speech in either direction. */
  const hush = () => { rec.current?.abort(); window.speechSynthesis?.cancel(); };
  return {
    hush, canListen, canSpeak, listening, speaking, heard, lang, say, toggleListening,
    switchLang: () => setLang((l) => (l === "en-IN" ? "hi-IN" : "en-IN")),
    toggleSpeaking: () => { if (speaking) window.speechSynthesis.cancel(); setSpeaking(!speaking); },
  };
}
