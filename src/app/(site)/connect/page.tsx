import type { Metadata } from "next";
import { Connect } from "@/components/Connect";

export const metadata: Metadata = { title: "Connect your AI agent, Twiggy" };
export default function Page() { return <Connect />; }
