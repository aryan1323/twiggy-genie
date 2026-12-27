/** Runs once when the server starts: prepare the database, then start the order loop. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { container } = await import("./container");
  const { migrate } = await import("./infrastructure/migrate");
  const { startSimulator } = await import("./simulator");
  const c = container();
  await migrate(c.db);
  if (process.env.DEMO_LOGINS === "true") await c.accounts.seedDemo();
  const g = globalThis as { __twiggySim?: () => void };
  g.__twiggySim?.();
  g.__twiggySim = startSimulator(c);
}
