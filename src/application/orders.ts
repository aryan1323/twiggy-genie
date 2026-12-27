import { canMove, nextStatus, type OrderStatus } from "@/domain/order";
import { DomainError } from "@/domain/types";
import type { Database } from "@/infrastructure/db";
import type { OrderSignals } from "@/infrastructure/events";
import { orderRepo } from "@/infrastructure/repositories";

export interface HistoryFilter { restaurant?: string; dish?: string; status?: OrderStatus; days?: number; limit?: number }

export class Orders {
  constructor(private readonly db: Database, private readonly signals: OrderSignals, private readonly stageSeconds: number) {}

  list(userId: string, limit = 20) { return orderRepo.list(this.db, userId, "", [], limit); }
  eventsAfter(userId: string, id: number) { return orderRepo.eventsAfter(this.db, userId, id); }
  lastEventId(userId: string) { return orderRepo.lastEventId(this.db, userId); }

  async track(userId: string, orderId?: string) {
    const order = orderId ? await orderRepo.load(this.db, "id", orderId.trim().toUpperCase(), userId) : (await orderRepo.list(this.db, userId, "", [], 1))[0];
    if (!order) throw new DomainError("NOT_FOUND", orderId ? `You have no order ${orderId}` : "You have no orders yet");
    return order;
  }

  async cancel(userId: string, orderId: string) {
    const id = orderId.trim().toUpperCase();
    await this.db.transaction(async (tx) => {
      const r = await tx.query("SELECT status FROM orders WHERE id=$1 AND user_id=$2 FOR UPDATE", [id, userId]);
      if (!r.rowCount) throw new DomainError("NOT_FOUND", `You have no order ${orderId}`);
      const status: OrderStatus = r.rows[0].status;
      if (status === "CANCELLED") return;
      if (!canMove(status, "CANCELLED"))
        throw new DomainError("NOT_CANCELLABLE", `This order is already ${status.toLowerCase().replaceAll("_", " ")}, so it can't be cancelled`);
      await tx.query("UPDATE orders SET status='CANCELLED', next_transition_at=NULL WHERE id=$1", [id]);
      await orderRepo.appendEvent(tx, id, "CANCELLED");
    });
    this.signals.notify(userId);
    return this.track(userId, id);
  }

  /** Past orders with totals. The totals cover every matching order, not just the ones listed. Cancelled orders cost nothing. */
  async history(userId: string, f: HistoryFilter = {}) {
    const like = (s?: string) => (s?.trim() ? `%${s.trim().replace(/[\\%_]/g, "\\$&")}%` : null);
    const args = [like(f.restaurant), like(f.dish), f.status ?? null, f.days ?? null];
    const where = (n: number) => `AND ($${n}::text IS NULL OR o.restaurant_name ILIKE $${n})
      AND ($${n + 1}::text IS NULL OR EXISTS (SELECT 1 FROM order_items x WHERE x.order_id=o.id AND x.name ILIKE $${n + 1}))
      AND ($${n + 2}::text IS NULL OR o.status=$${n + 2}) AND ($${n + 3}::int IS NULL OR o.placed_at>now()-make_interval(days=>$${n + 3}))`;
    const [orders, [sum], restaurants, dishes] = await Promise.all([
      orderRepo.list(this.db, userId, where(2), args, f.limit ?? 10),
      this.db.query(`SELECT count(*)::int orders, count(*) FILTER (WHERE status='CANCELLED')::int cancelled,
        coalesce(sum(total) FILTER (WHERE status<>'CANCELLED'),0)::int spent, min(placed_at) first_at FROM orders o WHERE user_id=$1 ${where(2)}`, [userId, ...args]),
      this.db.query(`SELECT restaurant_id, restaurant_name name, count(*)::int orders, sum(total)::int spent FROM orders o
        WHERE user_id=$1 AND status<>'CANCELLED' ${where(2)} GROUP BY 1,2 ORDER BY 3 DESC, 4 DESC LIMIT 5`, [userId, ...args]),
      this.db.query(`SELECT i.dish_id, i.name, sum(i.quantity)::int quantity FROM orders o JOIN order_items i ON i.order_id=o.id
        WHERE user_id=$1 AND status<>'CANCELLED' ${where(2)} GROUP BY 1,2 ORDER BY 3 DESC, 2 LIMIT 5`, [userId, ...args]),
    ]);
    const paid = sum.orders - sum.cancelled;
    return {
      totals: { orders: sum.orders as number, cancelled: sum.cancelled as number, spent: sum.spent as number, average: paid ? Math.round(sum.spent / paid) : 0, first_order_at: (sum.first_at?.toISOString() ?? null) as string | null },
      top_restaurants: restaurants as { restaurant_id: string; name: string; orders: number; spent: number }[],
      top_dishes: dishes as { dish_id: string; name: string; quantity: number }[], orders,
    };
  }

  async rate(userId: string, orderId: string, stars: number) {
    const order = await this.track(userId, orderId);
    if (order.status !== "DELIVERED") throw new DomainError("NOT_RATEABLE", "You can rate an order once it has been delivered");
    await this.db.query("UPDATE orders SET stars=$3 WHERE id=$1 AND user_id=$2", [order.id, userId, stars]);
    return { ...order, stars };
  }

  /** Moves one overdue order one step. Returns false when nothing is due. `skip` holds orders that already failed this round. */
  async advanceOne(skip: string[]): Promise<boolean> {
    let current: string | undefined;
    try {
      const userId = await this.db.transaction(async (tx) => {
        const r = await tx.query(`SELECT id,user_id,status FROM orders WHERE next_transition_at<=clock_timestamp() AND NOT id=ANY($1)
          ORDER BY next_transition_at LIMIT 1 FOR UPDATE SKIP LOCKED`, [skip]);
        if (!r.rowCount) return null;
        const o = r.rows[0]; current = o.id;
        const to = nextStatus(o.status);
        if (to) await orderRepo.appendEvent(tx, o.id, to);
        // Counting from the due time, not from now, lets orders catch up after downtime.
        await tx.query(`UPDATE orders SET status=$2, next_transition_at=CASE WHEN $3 THEN next_transition_at+make_interval(secs=>$4) END WHERE id=$1`,
          [o.id, to ?? o.status, !!to && !!nextStatus(to), this.stageSeconds]);
        return o.user_id as string;
      });
      if (userId) this.signals.notify(userId);
      return userId !== null;
    } catch (e) {
      if (!current) throw e;
      console.error(JSON.stringify({ level: "error", at: "simulator", order: current, message: (e as Error).message }));
      skip.push(current);
      return true;
    }
  }

  /** What this user orders most, for "your usual". Only from restaurants still open. */
  async usual(userId: string) {
    const [x] = await this.db.query(`SELECT i.dish_id,i.name,o.restaurant_name,count(*)::int times FROM orders o
      JOIN order_items i ON i.order_id=o.id JOIN restaurants r ON r.id=o.restaurant_id AND r.is_open
      WHERE o.user_id=$1 AND o.status<>'CANCELLED' GROUP BY 1,2,3 ORDER BY times DESC, max(o.placed_at) DESC LIMIT 1`, [userId]);
    return (x ?? null) as { dish_id: string; name: string; restaurant_name: string; times: number } | null;
  }

  async cleanup() {
    await this.db.query("DELETE FROM idempotency_keys WHERE created_at<now()-interval '1 day'");
    await this.db.query("DELETE FROM confirmations WHERE expires_at<now()-interval '1 day'");
    await this.db.query("DELETE FROM tokens WHERE expires_at<now()");
  }
}
