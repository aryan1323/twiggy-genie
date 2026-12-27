import { listChats } from "@/interfaces/agent/genie";
import { json, withUser } from "@/interfaces/http/api";
export const GET = (req: Request) => withUser(req, async (c, u) => json({ chats: await listChats(c, u) }));
