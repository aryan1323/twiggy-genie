import { json, withUser } from "@/interfaces/http/api";
export const GET = (req: Request) => withUser(req, async (c, u) => json(await c.catalog.picks(u, Number(new Date().toLocaleString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hour12: false })) % 24)));
