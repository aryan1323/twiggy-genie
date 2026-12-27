import type { GeoPoint } from "./types";

const ROAD_FACTOR = 1.3; // streets are longer than straight lines
const SPEED_KMH = 25;

export function distanceKm(a: GeoPoint, b: GeoPoint): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
export const travelMinutes = (from: GeoPoint, to: GeoPoint) =>
  Math.ceil(((distanceKm(from, to) * ROAD_FACTOR) / SPEED_KMH) * 60);
/** Dishes cook in parallel, so an order waits for its slowest dish. */
export const etaMinutes = (prep: number[], from: GeoPoint, to: GeoPoint) => Math.max(0, ...prep) + travelMinutes(from, to);
