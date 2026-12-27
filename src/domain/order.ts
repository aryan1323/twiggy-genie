export const ORDER_FLOW = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
export type OrderStatus = (typeof ORDER_FLOW)[number] | "CANCELLED";

const transitions: Record<OrderStatus, OrderStatus[]> = {
  PLACED: ["ACCEPTED", "CANCELLED"],
  ACCEPTED: ["PREPARING", "CANCELLED"],
  PREPARING: ["OUT_FOR_DELIVERY"],
  OUT_FOR_DELIVERY: ["DELIVERED"],
  DELIVERED: [],
  CANCELLED: [],
};
export const canMove = (from: OrderStatus, to: OrderStatus) => transitions[from].includes(to);
/** The next step on the happy path, or null when the order is finished. */
export const nextStatus = (s: OrderStatus): OrderStatus | null => transitions[s].find((t) => t !== "CANCELLED") ?? null;

export interface OrderItem { dish_id: string; name: string; veg_type: string; price: number; quantity: number }
export interface Order {
  id: string; status: OrderStatus; restaurant_id: string; restaurant_name: string; address: string;
  total: number; eta_minutes: number; placed_at: string; stars: number | null; note: string; items: OrderItem[];
  history: { status: OrderStatus; at: string }[];
}
export interface OrderEvent { id: number; order_id: string; status: OrderStatus; restaurant_name: string }
