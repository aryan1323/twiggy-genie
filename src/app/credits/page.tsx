import type { Metadata } from "next";
import Link from "next/link";
import photos from "@/components/photos.json";

export const metadata: Metadata = { title: "Photo credits, Twiggy" };
/** The licences ask for the photographer, the licence and a link, so this page is open to everyone. */
export default function Page() {
  return (
    <main className="page credits">
      <Link href="/" className="wordmark">Twiggy</Link>
      <h1>Photo credits</h1>
      <p>These photos come from Wikimedia Commons. They show the kind of dish, not a plate from any restaurant listed here. Each one was cropped and resized.</p>
      <ul>{Object.entries(photos as Record<string, { dish: string; title: string; by: string; license: string; licenseUrl: string; page: string }>).map(([key, p]) => (
        <li key={key}><img src={`/food/${key}-480.webp`} alt="" loading="lazy" /><span><b>{p.dish}</b><small><a href={p.page}>{p.title}</a> by {p.by}, {p.licenseUrl ? <a href={p.licenseUrl}>{p.license}</a> : p.license}</small></span></li>
      ))}</ul>
    </main>
  );
}
