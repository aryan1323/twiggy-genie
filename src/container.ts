import { Accounts } from "./application/accounts";
import { Carts } from "./application/carts";
import { Catalog } from "./application/catalog";
import { Checkout } from "./application/checkout";
import { Groups } from "./application/groups";
import { Orders } from "./application/orders";
import { Database } from "./infrastructure/db";
import { OrderSignals } from "./infrastructure/events";

export interface Config { databaseUrl: string; stageSeconds: number; confirmationTtlSeconds: number }

/** Composition root: the only place that decides which pieces are used together. */
export function createContainer(c: Config) {
  const db = new Database(c.databaseUrl), signals = new OrderSignals(), carts = new Carts(db);
  return {
    db, signals, accounts: new Accounts(db), catalog: new Catalog(db), carts, groups: new Groups(db, carts),
    checkout: new Checkout(db, signals, c), orders: new Orders(db, signals, c.stageSeconds),
  };
}
export type Container = ReturnType<typeof createContainer>;

// Next.js bundles each route separately; globalThis keeps one pool and one event bus per process.
const g = globalThis as typeof globalThis & { __twiggy?: Container };
export function container(): Container {
  if (!g.__twiggy) {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set. Copy .env.example to .env.local.");
    g.__twiggy = createContainer({
      databaseUrl: process.env.DATABASE_URL,
      stageSeconds: Number(process.env.ORDER_STAGE_SECONDS ?? 20),
      confirmationTtlSeconds: Number(process.env.CONFIRMATION_TTL_SECONDS ?? 600),
    });
  }
  return g.__twiggy;
}
