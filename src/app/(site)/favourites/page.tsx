import type { Metadata } from "next";
import { Favourites } from "@/components/Favourites";

export const metadata: Metadata = { title: "Favourites, Twiggy" };
export default function Page() { return <Favourites />; }
