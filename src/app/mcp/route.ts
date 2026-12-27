import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { container } from "@/container";
import { bearer } from "@/interfaces/http/api";
import { createMcpServer } from "@/interfaces/mcp/server";

const cors = {
  "access-control-allow-origin": "*", "access-control-allow-methods": "POST, GET, DELETE, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id",
  "access-control-expose-headers": "mcp-session-id, www-authenticate",
};
const rpcError = (status: number, code: number, message: string, headers = {}) =>
  Response.json({ jsonrpc: "2.0", id: null, error: { code, message } }, { status, headers: { ...cors, ...headers } });

/** Stateless Streamable HTTP. Only the bearer token identifies the user; cookies are ignored here, so any origin is safe. */
export async function POST(req: Request) {
  try {
    const c = container(), userId = await c.accounts.authenticate(bearer(req));
    if (!userId) return rpcError(401, -32001, "Send a valid Twiggy token as: Authorization: Bearer <token>", { "www-authenticate": 'Bearer realm="twiggy"' });
    const server = createMcpServer(c, userId);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    const res = await transport.handleRequest(req);
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(cors)) headers.set(k, v);
    return new Response(res.body, { status: res.status, headers });
  } catch (e) {
    console.error(JSON.stringify({ level: "error", at: "mcp", message: (e as Error).message }));
    return rpcError(500, -32603, "Internal error");
  }
}
const notAllowed = () => rpcError(405, -32000, "This server is stateless. Use POST.", { allow: "POST, OPTIONS" });
export const GET = notAllowed;
export const DELETE = notAllowed;
export const OPTIONS = () => new Response(null, { status: 204, headers: cors });
