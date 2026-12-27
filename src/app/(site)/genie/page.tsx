import type { Metadata } from "next";
import { ChatPage } from "@/components/ChatApp";

export const metadata: Metadata = { title: "Genie, Twiggy" };
export default function Page() { return <ChatPage />; }
