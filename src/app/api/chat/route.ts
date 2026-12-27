import { z } from "zod";
import { BusyError, chatState, deleteChat, runTurn, type ChatEvent } from "@/interfaces/agent/genie";
import { pageSchema } from "@/interfaces/agent/page";
import { isDomainError } from "@/domain/types";
import { allow, json, withUser } from "@/interfaces/http/api";
export const dynamic = "force-dynamic";

const body = z.object({ text: z.string().trim().min(1, "Type a message").max(1000, "Keep it under 1,000 characters"), action: z.literal("preview").optional(), chat: z.uuid().optional(), page: pageSchema.optional().catch(undefined) });
const idIn = (req: Request) => new URL(req.url).searchParams.get("id") ?? undefined;
export const GET = (req: Request) => withUser(req, async (c, u) => json(await chatState(c, u, z.uuid().optional().parse(idIn(req)))));
export const DELETE = (req: Request) => withUser(req, async (c, u) => {
  try { await deleteChat(c, u, z.uuid().parse(idIn(req))); } catch (e) { if (e instanceof BusyError) return json({ error: { code: "BUSY", message: e.message } }, 409); throw e; }
  return json({ ok: true });
});

export const POST = (req: Request) => withUser(req, async (c, userId) => {
  const input = body.parse(await req.json());
  if (!allow(`chat:${userId}`, 30)) return json({ error: { code: "RATE_LIMITED", message: "That's a lot of messages. Wait a minute." } }, 429);
  const enc = new TextEncoder();
  let open = true;
  const stream = new ReadableStream({
    async start(ctl) {
      // If the browser leaves, the turn still finishes and is saved.
      const emit = (e: ChatEvent) => { if (open) try { ctl.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`)); } catch { open = false; } };
      try { await runTurn(c, userId, input, emit); } catch (e) {
        if (!(e instanceof BusyError) && !isDomainError(e)) console.error(JSON.stringify({ level: "error", at: "chat", message: (e as Error).message }));
        emit({ type: "error", text: e instanceof BusyError || isDomainError(e) ? e.message : "Something went wrong and nothing was ordered. Send that again." });
      }
      if (open) try { ctl.close(); } catch { /* browser left */ }
    },
    cancel() { open = false; },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" } });
});
