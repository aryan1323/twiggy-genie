import { container } from "@/container";
export const dynamic = "force-dynamic";
export async function GET() {
  try { await container().db.query("SELECT 1 FROM dishes LIMIT 1"); return Response.json({ ok: true }); }
  catch { return Response.json({ ok: false, reason: "database unavailable" }, { status: 503 }); }
}
