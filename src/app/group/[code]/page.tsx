import type { Metadata } from "next";
import { GroupPage } from "@/components/GroupPage";
export const metadata: Metadata = { title: "Group order, Twiggy", robots: { index: false }, referrer: "no-referrer" };
export default async function Page({ params }: { params: Promise<{ code: string }> }) { return <GroupPage code={(await params).code} />; }
