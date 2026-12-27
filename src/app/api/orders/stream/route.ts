import { withUser } from "@/interfaces/http/api";
export const dynamic = "force-dynamic";

/** Live order updates. Events come from the database by id, so a reconnecting browser misses nothing. */
export const GET = (req: Request) => withUser(req, async (c, userId) => {
  const url = new URL(req.url);
  let last = Number(req.headers.get("last-event-id") ?? url.searchParams.get("after") ?? 0) || 0;
  const enc = new TextEncoder();
  let stop = () => {};
  const body = new ReadableStream({
    start(ctl) {
      let running = false, again = false, closed = false;
      const flush = async () => {
        if (running) { again = true; return; }
        running = true;
        try {
          do {
            again = false;
            for (const e of await c.orders.eventsAfter(userId, last)) {
              if (closed) return;
              ctl.enqueue(enc.encode(`id: ${e.id}\ndata: ${JSON.stringify(e)}\n\n`)); last = e.id;
            }
          } while (again);
        } catch { /* the next signal or heartbeat tries again */ } finally { running = false; }
      };
      const off = c.signals.subscribe(userId, flush);
      const beat = setInterval(() => { if (!closed) { ctl.enqueue(enc.encode(": ping\n\n")); void flush(); } }, 15_000);
      stop = () => { if (closed) return; closed = true; off(); clearInterval(beat); try { ctl.close(); } catch { /* already closed */ } };
      req.signal.addEventListener("abort", stop);
      ctl.enqueue(enc.encode("retry: 2000\n\n"));
      void flush();
    },
    cancel() { stop(); },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" } });
});
