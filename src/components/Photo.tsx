import credits from "./photos.json";

/** "Veg Thali (Coastal) (Combo)" and "Veg Thali" are the same picture. */
export const photoKey = (name: string) => name.replace(/\s*\([^)]*\)/g, "").trim().toLowerCase().replace(/[^a-z]+/g, "-");
export const hasPhoto = (name: string) => photoKey(name) in credits;
const CUISINE: Record<string, string> = {
  "South Indian": "Masala Dosa", "North Indian": "Butter Chicken", Biryani: "Hyderabadi Chicken Biryani", Chinese: "Veg Hakka Noodles",
  "Street Food": "Pani Puri", Healthy: "Quinoa Salad", Seafood: "Prawn Curry", Desserts: "Gulab Jamun",
};
/** Someone who eats no meat should not have to browse by a picture of it. */
const CUISINE_VEG: Record<string, string> = { "North Indian": "Paneer Butter Masala", Biryani: "Veg Dum Biryani", Seafood: "Veg Thali" };
export const cuisinePhoto = (c: string, meat = true) => (!meat && CUISINE_VEG[c]) || CUISINE[c] || "Veg Thali";

/** A real photo of this kind of dish. The name is always written next to it, so screen readers skip the picture. */
export function Photo({ name, sizes, eager = false }: { name: string; sizes: string; eager?: boolean }) {
  const key = photoKey(name);
  if (!(key in credits)) return <span className="photo" aria-hidden="true" />;
  return <img className="photo" src={`/food/${key}-480.webp`} srcSet={`/food/${key}-480.webp 480w, /food/${key}-1200.webp 1200w`} sizes={sizes} alt="" loading={eager ? "eager" : "lazy"} decoding="async" draggable={false} />;
}
