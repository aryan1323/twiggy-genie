/** How a menu is laid out. The page and Genie both use this, so "the second one" is the same dish for both. */
export const SIZE = / \((Combo|Large|Regular|Special)\)$/;
export const baseName = (dish: string) => dish.replace(SIZE, "");

export interface MenuEntry { dish_id: string; name: string; price: number; rating: number; eta_minutes: number; spice_level: number; orderable: boolean }
export const MENU_SORTS = ["menu", "price", "rating", "time"] as const;
export interface MenuView { find?: string; mild?: boolean; all?: boolean; sort?: (typeof MENU_SORTS)[number] }

/** The menu data lists some dishes several times at one size and price. Keep the best-rated, or the one already in the cart. */
export function dedupe<T extends MenuEntry>(dishes: T[], inCart: Set<string>): T[] {
  const best = new Map<string, T>(), extra: T[] = [];
  for (const d of dishes) {
    const key = `${d.name}|${d.price}|${d.orderable}`, old = best.get(key);
    if (!old) best.set(key, d);
    else if (inCart.has(d.dish_id) && inCart.has(old.dish_id)) extra.push(d);
    else if (inCart.has(d.dish_id) || (!inCart.has(old.dish_id) && d.rating > old.rating)) best.set(key, d);
  }
  const keep = new Set([...best.values(), ...extra]);
  return dishes.filter((d) => keep.has(d));
}

/** Filtered, sorted and grouped by dish, in the order shown. The first size in a group is the one on the card, unless another is in the cart. */
export function menuGroups<T extends MenuEntry>(dishes: T[], inCart: Set<string>, v: MenuView): Map<string, T[]> {
  const find = (v.find ?? "").trim().toLowerCase();
  const shown = dishes.filter((d) => (v.all || d.orderable) && (!v.mild || d.spice_level <= 2) && d.name.toLowerCase().includes(find));
  const order = { menu: () => 0, price: (a: T, b: T) => a.price - b.price, rating: (a: T, b: T) => b.rating - a.rating, time: (a: T, b: T) => a.eta_minutes - b.eta_minutes }[v.sort ?? "menu"];
  const groups = new Map<string, T[]>();
  for (const d of dedupe([...shown].sort(order), inCart)) { const base = baseName(d.name); groups.set(base, [...(groups.get(base) ?? []), d]); }
  return groups;
}
