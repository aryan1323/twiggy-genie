import type { Metadata } from "next";
import { RestaurantPage } from "@/components/RestaurantPage";

export const metadata: Metadata = { title: "Menu, Twiggy" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <RestaurantPage id={id} key={id} />;
}
