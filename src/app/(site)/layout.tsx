import { cookies, headers } from "next/headers";
import { Shell } from "@/components/Shell";
import { Welcome } from "@/components/Welcome";
import { container } from "@/container";
import { SESSION } from "@/interfaces/http/api";

export const dynamic = "force-dynamic";

/** Every page needs an account, because results depend on the city and food rules. Signed out, any link shows the login page. */
export default async function SiteLayout({ children }: { children: React.ReactNode }) {
  await headers();
  const c = container(), userId = await c.accounts.authenticate((await cookies()).get(SESSION)?.value);
  if (!userId) return <Welcome />;
  // Read the event position first, so nothing that happens during the other reads is skipped.
  const lastEvent = await c.orders.lastEventId(userId);
  const [me, cart, orders, usual, group] = await Promise.all([c.accounts.me(userId), c.carts.view(userId), c.orders.list(userId), c.orders.usual(userId), c.groups.mine(userId)]);
  return <Shell me={me} group={group} cart={cart} orders={orders} usual={usual} lastEvent={lastEvent}>{children}</Shell>;
}
