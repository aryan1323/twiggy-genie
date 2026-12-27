import { EventEmitter } from "node:events";

/**
 * Observer: tells open browser streams that a user's orders changed. It carries no data on purpose.
 * Streams read the actual events from order_events, so a missed signal delays an update but never loses it.
 */
export class OrderSignals {
  private readonly bus = new EventEmitter().setMaxListeners(0);
  notify(userId: string) { this.bus.emit(userId); }
  subscribe(userId: string, fn: () => void) {
    this.bus.on(userId, fn);
    return () => { this.bus.off(userId, fn); };
  }
}
