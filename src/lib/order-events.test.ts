import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  emitOrderUpdate,
  parseOrderUpdate,
  resetOrderUpdates,
  subscribeOrderUpdates,
} from "@/lib/order-events";

beforeEach(() => resetOrderUpdates());

describe("order updates from the hub", () => {
  it("reads the payload the guide names", () => {
    const event = parseOrderUpdate({
      eventId: "evt-1",
      orderId: "ord-1",
      orderNumber: "#ORD-1",
      status: "Preparing",
      paymentStatus: "ProofRejected",
      requiresPaymentProofAction: true,
      rejectionReason: "الصورة مش واضحة",
    });
    expect(event).toMatchObject({
      eventId: "evt-1",
      orderId: "ord-1",
      status: "Preparing",
      paymentStatus: "ProofRejected",
      requiresPaymentProofAction: true,
      rejectionReason: "الصورة مش واضحة",
    });
  });

  it("tolerates PascalCase and a missing eventId without dropping the update", () => {
    const event = parseOrderUpdate({ OrderId: "ord-2", Status: "Completed", OrderNumber: "#ORD-2" });
    expect(event?.orderId).toBe("ord-2");
    expect(event?.status).toBe("Completed");
    expect(event?.eventId).toBeTruthy();
  });

  it("refuses a payload with no order to apply it to", () => {
    expect(parseOrderUpdate({ status: "Preparing" })).toBeNull();
    expect(parseOrderUpdate(null)).toBeNull();
  });

  it("hands each event to a listener once, however often the hub replays it", () => {
    const listener = vi.fn();
    subscribeOrderUpdates(listener);
    const event = parseOrderUpdate({ eventId: "evt-9", orderId: "ord-9", status: "Ready" })!;

    expect(emitOrderUpdate(event)).toBe(true);
    expect(emitOrderUpdate(event)).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("stops delivering after the screen unsubscribes", () => {
    const listener = vi.fn();
    const off = subscribeOrderUpdates(listener);
    off();
    emitOrderUpdate(parseOrderUpdate({ eventId: "evt-10", orderId: "ord-10" })!);
    expect(listener).not.toHaveBeenCalled();
  });
});
