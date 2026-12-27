import type { GeoPoint } from "./types";

/** Centre of each city's restaurants; the default delivery point when we only know the city. */
export const CITIES: Record<string, GeoPoint> = {
  Bengaluru: { lat: 12.96801, lng: 77.5871 }, Mumbai: { lat: 19.05897, lng: 72.87822 },
  Delhi: { lat: 28.62248, lng: 77.21457 }, Hyderabad: { lat: 17.38923, lng: 78.48036 },
  Pune: { lat: 18.51159, lng: 73.87447 }, Chennai: { lat: 13.06893, lng: 80.27467 },
};
const ALIASES: Record<string, string> = { bangalore: "Bengaluru", bombay: "Mumbai", "new delhi": "Delhi", madras: "Chennai" };
export function normaliseCity(raw: string): string | null {
  const key = raw.trim().toLowerCase();
  return ALIASES[key] ?? Object.keys(CITIES).find((c) => c.toLowerCase() === key) ?? null;
}
