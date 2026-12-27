import type { Metadata } from "next";
import { Orders } from "@/components/Orders";

export const metadata: Metadata = { title: "Your orders, Twiggy" };
export default function Page() { return <Orders />; }
