import { json, withUser } from "@/interfaces/http/api";
export const GET = (req: Request, { params }: { params: Promise<{ id: string }> }) => withUser(req, async (c, u) => {
  const { id } = await params;
  const [menu, favourite] = await Promise.all([c.catalog.menu(u, id), c.catalog.isFavourite(u, id)]);
  return json({ ...menu, favourite });
});
