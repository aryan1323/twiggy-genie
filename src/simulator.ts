import type { Container } from "./container";

/** Background loop. All its state is in Postgres, so a restart simply carries on. */
export function startSimulator(c: Container, everyMs = 1000) {
  let ticks = 0, stopped = false, timer: NodeJS.Timeout;
  const tick = async () => {
    try {
      const failed: string[] = [];
      for (let i = 0; i < 500 && !stopped; i++) if (!(await c.orders.advanceOne(failed))) break;
      if (ticks++ % 600 === 0) await c.orders.cleanup();
    } catch (e) {
      console.error(JSON.stringify({ level: "error", at: "simulator", message: (e as Error).message }));
    }
    if (!stopped) timer = setTimeout(tick, everyMs);
  };
  timer = setTimeout(tick, everyMs);
  return () => { stopped = true; clearTimeout(timer); };
}
