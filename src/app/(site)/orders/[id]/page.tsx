import type { Metadata } from "next";
import { OrderPage } from "@/components/OrderPage";

export const metadata: Metadata = { title: "Order, Twiggy" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <OrderPage id={id} key={id} />;
}
