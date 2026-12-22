import { afterEach, describe, expect, it, vi } from "vitest";
import { customerOrders, proofErrorMessage, uploadPaymentProof } from "@/lib/tenant-orders";
import { TenantApiError } from "@/lib/tenant-menu";
import type { CustomerOrderListItem } from "@/lib/orders-types";

const MY_ORDERS: { items: CustomerOrderListItem[] } = {
  items: [
    {
      orderId: "ord-1",
      orderNumber: "1001",
      displayOrderNumber: "1001",
      status: "Accepted",
      fulfilmentType: "Pickup",
      branchId: "b",
      total: 0,
      deliveryFee: 0,
      paymentMethod: "InstaPay",
      paymentStatus: "AwaitingProof",
      createdAtUtc: "2026-11-28T00:00:00Z",
      createdAtLocal: "2026-11-28T02:00:00",
      leadItemTitleAr: null,
      leadItemTitleEn: null,
      leadImageUrl: null,
      itemsSummaryAr: null,
      itemsSummaryEn: null,
      totalItemsQuantity: 0,
      estimatedArrivalMinMinutes: null,
      estimatedArrivalMaxMinutes: null,
      isActiveOrder: true,
      canTrack: true,
      canReorder: false,
      requiresPaymentProofAction: true,
      paymentExpiresAtUtc: null,
    },
  ],
};

function stubAuthFetch(routes: Record<string, (init?: RequestInit) => unknown>) {
  return vi.fn(async (path: string, init?: RequestInit) => {
    const handler = routes[path];
    if (!handler) return { ok: false, status: 404, json: async () => null };
    return { ok: true, status: 200, json: async () => ({ isSuccess: true, data: handler(init) }) };
  }) as never;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("uploadPaymentProof", () => {
  it("resolves the order id, uploads the bytes and completes the proof with Idempotency-Key", async () => {
    const putCalls: Array<{ url: string; body: unknown; contentType: string | null }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        putCalls.push({
          url,
          body: init?.body,
          contentType: new Headers(init?.headers).get("Content-Type"),
        });
        return new Response(null, { status: 200 });
      }),
    );
    const completeCalls: Array<{ body: string; idempotencyKey: string | null }> = [];
    const authFetch = stubAuthFetch({
      "/api/v1/orders/my-orders?pageNumber=1&pageSize=10": () => MY_ORDERS,
      "/api/v1/orders/ord-1/payment-proof/upload-url": (init) => {
        expect(JSON.parse(String(init?.body))).toMatchObject({
          fileName: "receipt.jpg",
          contentType: "image/jpeg",
          sizeBytes: 5,
        });
        return {
          objectKey: "proofs/ord-1/abc.jpg",
          uploadUrl: "https://uploads.example/abc.jpg?sig=1",
          contentType: "image/jpeg",
          maximumSizeBytes: 5_000_000,
        };
      },
      "/api/v1/orders/ord-1/payment-proof/complete": (init) => {
        completeCalls.push({
          body: String(init?.body),
          idempotencyKey: new Headers(init?.headers).get("Idempotency-Key"),
        });
        return {};
      },
    });

    await uploadPaymentProof(authFetch, "1001", new Blob(["BYTES"]), "receipt.jpg", "image/jpeg");

    expect(putCalls).toHaveLength(1);
    expect(putCalls[0].url).toBe("https://uploads.example/abc.jpg?sig=1");
    expect(putCalls[0].contentType).toBe("image/jpeg");
    expect(JSON.parse(completeCalls[0].body)).toEqual({ objectKey: "proofs/ord-1/abc.jpg" });
    expect(completeCalls[0].idempotencyKey).toBeTruthy();
  });

  it("uses a known orderId directly without re-querying my-orders and forwards retryReason", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200 })));
    const completeCalls: Array<{ body: string; idempotencyKey: string | null }> = [];
    const authFetch = stubAuthFetch({
      "/api/v1/orders/ord-uuid-9/payment-proof/upload-url": (init) => {
        expect(JSON.parse(String(init?.body))).toMatchObject({
          fileName: "receipt.png",
          contentType: "image/png",
          sizeBytes: 5,
          retryReason: "Blurry screenshot",
        });
        return {
          objectKey: "proofs/ord-uuid-9/xyz.png",
          uploadUrl: "https://uploads.example/xyz.png?sig=2",
          contentType: "image/png",
          maximumSizeBytes: 5_000_000,
        };
      },
      "/api/v1/orders/ord-uuid-9/payment-proof/complete": (init) => {
        completeCalls.push({
          body: String(init?.body),
          idempotencyKey: new Headers(init?.headers).get("Idempotency-Key"),
        });
        return {};
      },
    });

    await uploadPaymentProof(authFetch, "ORD-9", new Blob(["BYTES"]), "receipt.png", "image/png", {
      orderId: "ord-uuid-9",
      retryReason: "Blurry screenshot",
    });

    expect(authFetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(completeCalls[0].body)).toEqual({
      objectKey: "proofs/ord-uuid-9/xyz.png",
      retryReason: "Blurry screenshot",
    });
    expect(completeCalls[0].idempotencyKey).toBeTruthy();
  });

  it("rejects files above the server limit before uploading", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const authFetch = stubAuthFetch({
      "/api/v1/orders/my-orders?pageNumber=1&pageSize=10": () => MY_ORDERS,
      "/api/v1/orders/ord-1/payment-proof/upload-url": () => ({
        objectKey: "k",
        uploadUrl: "https://uploads.example/k",
        contentType: "image/jpeg",
        maximumSizeBytes: 4,
      }),
    });

    await expect(
      uploadPaymentProof(authFetch, "1001", new Blob(["01234567890"]), "big.jpg", "image/jpeg"),
    ).rejects.toThrow("proof:too-large");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("throws when the order number is unknown to the customer", async () => {
    const authFetch = stubAuthFetch({
      "/api/v1/orders/my-orders?pageNumber=1&pageSize=10": () => MY_ORDERS,
    });
    await expect(
      uploadPaymentProof(authFetch, "9999", new Blob(["BYTES"]), "receipt.jpg", "image/jpeg"),
    ).rejects.toThrow("proof:order-not-found");
  });

  it("fails when the upload itself fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 403 })));
    const authFetch = stubAuthFetch({
      "/api/v1/orders/my-orders?pageNumber=1&pageSize=10": () => MY_ORDERS,
      "/api/v1/orders/ord-1/payment-proof/upload-url": () => ({
        objectKey: "k",
        uploadUrl: "https://uploads.example/k",
        contentType: "image/jpeg",
        maximumSizeBytes: 5_000_000,
      }),
    });
    await expect(
      uploadPaymentProof(authFetch, "1001", new Blob(["BYTES"]), "receipt.jpg", "image/jpeg"),
    ).rejects.toThrow("proof:upload-403");
  });

  it("preserves orderId and paymentStatus in customerOrders mapping", () => {
    const mapped = customerOrders(MY_ORDERS.items, "ar");
    expect(mapped[0]).toMatchObject({
      id: "1001",
      orderId: "ord-1",
      paymentMethod: "instapay",
      paymentStatus: 1,
      fulfilment: "pickup",
      status: "preparing",
    });
  });

  it("still reads the numeric enums a stale build used to send", () => {
    const stale = {
      ...MY_ORDERS.items[0],
      status: 6,
      fulfilmentType: 0,
      paymentMethod: 2,
      paymentStatus: 3,
    } as unknown as CustomerOrderListItem;
    const [mapped] = customerOrders([stale], "en");
    expect(mapped).toMatchObject({
      status: "delivered",
      fulfilment: "delivery",
      paymentMethod: "wallet",
      paymentStatus: 3,
    });
  });

  it("maps proof upload errors to Arabic messages", () => {
    expect(proofErrorMessage(new Error("proof:too-large"))).toContain("حجم الصورة");
    expect(proofErrorMessage(new TenantApiError(409, { "Payment.NotInSubmittableState": "no" }))).toContain("ما ينفعش");
    expect(proofErrorMessage(new TenantApiError(422, { ContentType: "invalid" }))).toContain("صيغة الصورة");
    expect(proofErrorMessage(new Error("unknown"))).toContain("تعذر رفع إثبات الدفع");
  });
});

describe("uploadPaymentProof — retries the server can decide", () => {
  it("treats a completion the server already recorded as success", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200 })));
    const auth = vi.fn(async (path: string) => {
      if (path.endsWith("/payment-proof/upload-url")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            isSuccess: true,
            data: {
              objectKey: "proofs/ord-7/a.jpg",
              uploadUrl: "https://uploads.example/a.jpg",
              contentType: "image/jpeg",
              maximumSizeBytes: 5_000_000,
            },
          }),
        };
      }
      // The completion answers 409 AlreadyConsumed: the proof is already in
      return {
        ok: false,
        status: 409,
        json: async () => ({ isSuccess: false, errors: { "Payment.AlreadyConsumed": "done" } }),
      };
    }) as never;

    await expect(
      uploadPaymentProof(auth, "ord-7", new Blob(["B"]), "a.jpg", "image/jpeg", { orderId: "ord-7" }),
    ).resolves.toBeUndefined();
  });

  it("re-requests a presigned URL once when the PUT comes back 403", async () => {
    const statuses = [403, 200];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: statuses.shift() ?? 200 })),
    );
    let urlRequests = 0;
    const authFetch = stubAuthFetch({
      "/api/v1/orders/ord-8/payment-proof/upload-url": () => {
        urlRequests += 1;
        return {
          objectKey: `proofs/ord-8/${urlRequests}.jpg`,
          uploadUrl: `https://uploads.example/${urlRequests}.jpg`,
          contentType: "image/jpeg",
          maximumSizeBytes: 5_000_000,
        };
      },
      "/api/v1/orders/ord-8/payment-proof/complete": () => ({}),
    });

    await uploadPaymentProof(authFetch, "ord-8", new Blob(["B"]), "a.jpg", "image/jpeg", {
      orderId: "ord-8",
    });
    expect(urlRequests).toBe(2);
  });

  it("keeps one completion key per object and a new one for a new object", async () => {
    const keys: Array<string | null> = [];
    let counter = 0;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200 })));
    const authFetch = stubAuthFetch({
      "/api/v1/orders/ord-9/payment-proof/upload-url": () => {
        counter += 1;
        return {
          objectKey: `proofs/ord-9/${counter}.jpg`,
          uploadUrl: `https://uploads.example/${counter}.jpg`,
          contentType: "image/jpeg",
          maximumSizeBytes: 5_000_000,
        };
      },
      "/api/v1/orders/ord-9/payment-proof/complete": (init) => {
        keys.push(new Headers(init?.headers).get("Idempotency-Key"));
        return {};
      },
    });

    await uploadPaymentProof(authFetch, "ord-9", new Blob(["B"]), "a.jpg", "image/jpeg", { orderId: "ord-9" });
    await uploadPaymentProof(authFetch, "ord-9", new Blob(["B"]), "a.jpg", "image/jpeg", { orderId: "ord-9" });
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).not.toBe(keys[0]);
  });
});

