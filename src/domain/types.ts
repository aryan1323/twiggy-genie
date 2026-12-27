export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"] as const;
export type Allergen = (typeof ALLERGENS)[number];

export interface GeoPoint { lat: number; lng: number }

export interface Profile extends GeoPoint {
  userId: string; address: string; city: string; diet: Diet; allergens: Allergen[]; budget: number;
}
/** Deliberately has no `description`: that column is untrusted text and never leaves the database. */
export interface Restaurant extends GeoPoint {
  id: string; name: string; city: string; cuisine: string; rating: number;
  openHours: string; isOpen: boolean; priceBand: number;
}
export interface Dish {
  id: string; restaurantId: string; name: string; vegType: "veg" | "egg" | "nonveg"; jainFriendly: boolean;
  spiceLevel: number; allergens: Allergen[]; price: number; prepMinutes: number; rating: number;
}
export interface CartLine { dish: Dish; quantity: number }
export interface Cart {
  id: string; version: number; extraAllergens: Allergen[]; extraDiet: Diet | null;
  lines: CartLine[]; restaurant: Restaurant | null;
}
export interface Confirmation {
  id: string; cartVersion: number; total: number; stage: 1 | 2; expiresAt: Date; usedAt: Date | null;
}

export type ErrorCode =
  | "NOT_FOUND" | "INVALID_INPUT" | "ALLERGEN_BLOCKED" | "DIET_BLOCKED" | "RESTAURANT_CLOSED" | "OUT_OF_AREA"
  | "RESTAURANT_CONFLICT" | "QUANTITY_LIMIT" | "CART_EMPTY" | "OVER_LIMIT"
  | "CONFIRMATION_INVALID" | "CONFIRMATION_EXPIRED" | "CONFIRMATION_USED" | "ALREADY_PLACED"
  | "CART_CHANGED" | "PRICE_CHANGED" | "NEEDS_SECOND_CONFIRMATION" | "NOT_CANCELLABLE" | "NOT_RATEABLE" | "NOTHING_TO_REORDER" | "WRONG_PASSWORD" | "CART_NOT_EMPTY" | "GROUP_CLOSED";

/** A business rule said no. Expected, safe to show, and never retried. */
export class DomainError extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly details: Record<string, unknown> = {}) {
    super(message);
    this.name = "DomainError";
  }
}
/** Next.js bundles this file more than once, so `instanceof` can fail between copies. Compare the name instead. */
export const isDomainError = (e: unknown): e is DomainError => e instanceof Error && e.name === "DomainError";
