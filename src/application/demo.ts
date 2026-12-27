import type { Allergen, Diet } from "@/domain/types";

/** Public test logins, listed in the README. Created at start when DEMO_LOGINS=true. */
export const DEMO_PASSWORD = "Twiggy-demo-2026";
export const DEMO_USERS: { email: string; name: string; diet: Diet; allergens: Allergen[]; city: string; budget: number }[] = [
  { email: "veg@twiggy.example", name: "Asha", diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 },
  { email: "jain@twiggy.example", name: "Jinal", diet: "jain", allergens: [], city: "Mumbai", budget: 400 },
  { email: "egg@twiggy.example", name: "Esha", diet: "eggetarian", allergens: ["dairy"], city: "Delhi", budget: 500 },
  { email: "nonveg@twiggy.example", name: "Rahul", diet: "nonveg", allergens: ["shellfish"], city: "Chennai", budget: 2500 },
];
export const isDemo = (email: string) => DEMO_USERS.some((u) => u.email === email);
