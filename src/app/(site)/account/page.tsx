import type { Metadata } from "next";
import { Account } from "@/components/Account";

export const metadata: Metadata = { title: "Account, Twiggy" };
export default function Page() { return <Account />; }
