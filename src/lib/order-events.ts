// Order updates that arrive on the customer hub, handed to the screens that show
// orders. The hub lives in the notifications provider; the order state lives in
// the app provider, so the two talk through this small bus instead of each
// owning half of the other's data.

export type OrderUpdateEvent = {
  /** The server's id for this event: the same one is never applied twice. */
  eventId: string;
  orderId: string;
  orderNumber: string | null;
  status: string | null;
  paymentStatus: string | null;
  requiresPaymentProofAction: boolean;
  rejectionReason: string | null;
};

type Listener = (event: OrderUpdateEvent) => void;

const listeners = new Set<Listener>();
// A reconnect can replay the tail of the stream; the same event must land once
const seen = new Set<string>();
const SEEN_LIMIT = 200;

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Reads the hub payload tolerantly: the guide names the fields, casing may vary. */
export function parseOrderUpdate(raw: unknown): OrderUpdateEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const pick = (...keys: string[]) => {
    for (const key of keys) {
      if (key in record) return record[key];
    }
    return undefined;
  };
  const orderId = text(pick("orderId", "OrderId"));
  if (!orderId) return null;
  const eventId =
    text(pick("eventId", "EventId")) ??
    `${orderId}:${text(pick("status", "Status")) ?? ""}:${text(pick("paymentStatus", "PaymentStatus")) ?? ""}`;
  return {
    eventId,
    orderId,
    orderNumber: text(pick("orderNumber", "OrderNumber", "displayOrderNumber")),
    status: text(pick("status", "Status", "orderStatus")),
    paymentStatus: text(pick("paymentStatus", "PaymentStatus")),
    requiresPaymentProofAction:
      pick("requiresPaymentProofAction", "RequiresPaymentProofAction") === true,
    rejectionReason: text(pick("rejectionReason", "RejectionReason", "lastRejectionReason")),
  };
}

export function subscribeOrderUpdates(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True when this event had not been applied before. */
export function markOrderUpdateSeen(eventId: string): boolean {
  if (seen.has(eventId)) return false;
  seen.add(eventId);
  if (seen.size > SEEN_LIMIT) seen.clear();
  return true;
}

export function emitOrderUpdate(event: OrderUpdateEvent): boolean {
  if (!markOrderUpdateSeen(event.eventId)) return false;
  listeners.forEach((listener) => listener(event));
  return true;
}

// Tests need a clean slate between cases
export function resetOrderUpdates(): void {
  seen.clear();
  listeners.clear();
}
