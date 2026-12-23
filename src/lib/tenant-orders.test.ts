import { describe, expect, it, vi } from "vitest";
import {
  couponApi,
  customerOrders,
  orderApi,
  checkoutErrorMessage,
  placeOrderErrorMessage,
  couponErrorMessage,
} from "@/lib/tenant-orders";
import { TenantApiError } from "@/lib/tenant-menu";
import {
  invalidDiscountKind,
  isActiveOrderStatus,
  isTerminalOrderStatus,
  normalizeFulfilmentType,
  normalizeOrderStatus,
  normalizePaymentMethod,
  normalizePaymentStatus,
  paymentMethodFor,
  paymentMethodIdOf,
} from "@/lib/orders-types";

type Call = { path: string; init: RequestInit };

// Answers the envelope shape every JSON endpoint uses, and records the call
function stubAuthFetch(
  data: unknown = {},
  options: { status?: number; errors?: Record<string, string> } = {},
) {
  const calls: Call[] = [];
  const authFetch = vi.fn(async (path: string, init: RequestInit = {}) => {
    calls.push({ path, init });
    const status = options.status ?? 200;
    return new Response(
      JSON.stringify({
        statusCode: status,
        isSuccess: status < 400,
        data: status < 400 ? data : null,
        errors: options.errors ?? null,
        timestamp: "2026-12-20T15:00:00Z",
      }),
      { status, headers: { "Content-Type": "application/json" } },
    );
  });
  return { authFetch: authFetch as never, calls, spy: authFetch };
}

function header(call: Call, name: string): string | null {
  return new Headers(call.init.headers).get(name);
}

describe("orderApi — paths, verbs and headers", () => {
  it("quotes the cart with POST /orders/preview, no Idempotency-Key, and forwards the abort signal", async () => {
    const { authFetch, calls } = stubAuthFetch({ payableAmount: 290 });
    const controller = new AbortController();
    const quote = await orderApi.previewQuote(
      {
        fulfilmentType: "Delivery",
        branchId: null,
        latitude: 29.96,
        longitude: 31.27,
        items: [{ menuItemId: "m1", itemSizeId: null, quantity: 2, addOnIds: [] }],
        couponCode: "SAVE50",
        rewardRedemptionId: null,
      },
      authFetch,
      controller.signal,
    );

    expect(quote).toMatchObject({ payableAmount: 290 });
    expect(calls).toHaveLength(1);
    expect(calls[0].path).toBe("/api/v1/orders/preview");
    expect(calls[0].init.method).toBe("POST");
    expect(header(calls[0], "Content-Type")).toBe("application/json");
    expect(header(calls[0], "Idempotency-Key")).toBeNull();
    expect(calls[0].init.signal).toBe(controller.signal);
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({
      fulfilmentType: "Delivery",
      couponCode: "SAVE50",
      items: [{ menuItemId: "m1", quantity: 2 }],
    });
  });

  it("places the order with POST /orders and the caller's Idempotency-Key", async () => {
    const { authFetch, calls } = stubAuthFetch({ orderId: "o1" });
    await orderApi.place(
      {
        fulfilmentType: "Pickup",
        branchId: "b1",
        address: null,
        latitude: null,
        longitude: null,
        items: [{ menuItemId: "m1", itemSizeId: null, quantity: 1, addOnIds: [] }],
        customerNotes: null,
        paymentMethod: "InstaPay",
        couponCode: null,
        rewardRedemptionId: null,
      },
      authFetch,
      "key-1",
    );
    expect(calls[0].path).toBe("/api/v1/orders");
    expect(calls[0].init.method).toBe("POST");
    expect(header(calls[0], "Idempotency-Key")).toBe("key-1");
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({
      fulfilmentType: "Pickup",
      paymentMethod: "InstaPay",
    });
  });

  it("validates a coupon anonymously, or with the customer's token, including the offer discount", async () => {
    const anonymous: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit = {}) => {
        anonymous.push({ url, init });
        return new Response(
          JSON.stringify({ isSuccess: true, data: { code: "SAVE50", totalDiscountAmount: 50 } }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );
    const { authFetch, calls } = stubAuthFetch({ code: "SAVE50", totalDiscountAmount: 50 });
    await couponApi.validate("SAVE50", 360, 20, { offerDiscountAmount: 90 });
    await couponApi.validate("SAVE50", 360, 20, { authFetch, offerDiscountAmount: 90 });
    vi.unstubAllGlobals();

    // The guest call is anonymous: it never carries the customer's token
    expect(anonymous).toHaveLength(1);
    expect(anonymous[0].url).toContain("/api/v1/coupons/validate");
    expect(calls).toHaveLength(1);
    expect(calls[0].path).toBe("/api/v1/coupons/validate");
    expect(calls[0].init.method).toBe("POST");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      code: "SAVE50",
      subTotal: 360,
      deliveryFee: 20,
      offerDiscountAmount: 90,
    });
  });

  it("asks for the delivery fee and the enabled payment methods", async () => {
    const calls: Call[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path: string, init: RequestInit = {}) => {
        calls.push({ path: String(path), init });
        return new Response(JSON.stringify({ isSuccess: true, data: {} }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );
    await orderApi.deliveryFee({ lat: 29.9627, lng: 31.2769 });
    await orderApi.paymentMethods();
    vi.unstubAllGlobals();

    expect(calls.map((call) => call.path.replace(/^https?:\/\/[^/]+/, ""))).toEqual([
      "/api/v1/delivery/fees?lat=29.9627&lng=31.2769",
      "/api/v1/payment-methods",
    ]);
    expect(calls[0].init.method).toBeUndefined();
    expect(calls[1].init.method).toBeUndefined();
  });

  it("pages my-orders with only the query parameters the API accepts", async () => {
    const { authFetch, calls } = stubAuthFetch({ items: [], totalCount: 0 });
    await orderApi.myOrdersPage(authFetch, {
      pageNumber: 2,
      pageSize: 10,
      fromDate: "2026-12-01",
      toDate: "2026-12-20",
    });
    expect(calls[0].path).toBe(
      "/api/v1/orders/my-orders?fromDate=2026-12-01&toDate=2026-12-20&pageNumber=2&pageSize=10",
    );
  });

  it("reads one order, its tracking, and its reorder preview", async () => {
    const { authFetch, calls } = stubAuthFetch({ orderId: "o1" });
    await orderApi.details("o1", authFetch);
    await orderApi.tracking("o1", authFetch);
    await orderApi.reorder("o1", authFetch);
    expect(calls.map((call) => call.path)).toEqual([
      "/api/v1/orders/o1",
      "/api/v1/orders/o1/tracking",
      "/api/v1/orders/o1/reorder",
    ]);
  });

  it("fetches the receipt as HTML, not through the JSON envelope", async () => {
    const calls: Call[] = [];
    const authFetch = vi.fn(async (path: string, init: RequestInit = {}) => {
      calls.push({ path, init });
      return new Response("<html><body>invoice</body></html>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      });
    }) as never;

    const html = await orderApi.receiptHtml("o1", authFetch);
    expect(html).toContain("invoice");
    expect(calls[0].path).toBe("/api/v1/orders/o1/receipt?format=html");
    expect(header(calls[0], "Accept")).toContain("text/html");
  });

  it("turns a refused receipt into a TenantApiError with its error keys", async () => {
    const authFetch = vi.fn(async () =>
      new Response(JSON.stringify({ isSuccess: false, errors: { "Order.NotFound": "no" } }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      }),
    ) as never;

    await expect(orderApi.receiptHtml("missing", authFetch)).rejects.toMatchObject({
      status: 404,
      errors: { "Order.NotFound": "no" },
    });
  });

  it("asks for proof eligibility, upload URL and completion on the guide's paths", async () => {
    const { authFetch, calls } = stubAuthFetch({ canUpload: true });
    await orderApi.proofEligibility("o1", authFetch, "blurry photo");
    await orderApi.proofUploadUrl(
      "o1",
      { fileName: "receipt.jpg", contentType: "image/jpeg", sizeBytes: 2048 },
      authFetch,
    );
    await orderApi.proofComplete("o1", { objectKey: "k" }, authFetch, "key-2");

    expect(calls.map((call) => call.path)).toEqual([
      "/api/v1/orders/o1/payment-proof/eligibility?retryReason=blurry%20photo",
      "/api/v1/orders/o1/payment-proof/upload-url",
      "/api/v1/orders/o1/payment-proof/complete",
    ]);
    expect(calls[1].init.method).toBe("POST");
    expect(header(calls[1], "Idempotency-Key")).toBeNull();
    expect(calls[2].init.method).toBe("POST");
    expect(header(calls[2], "Idempotency-Key")).toBe("key-2");
  });

  it("completes the profile on the live /account/profile path", async () => {
    const { authFetch, calls } = stubAuthFetch({});
    await orderApi.completeProfile({ firstName: "Omar", lastName: "Salem" }, authFetch);
    expect(calls[0].path).toBe("/api/v1/account/profile");
    expect(calls[0].init.method).toBe("POST");
  });

  it("surfaces a refused call as a TenantApiError carrying the envelope's errors", async () => {
    const { authFetch } = stubAuthFetch(null, {
      status: 422,
      errors: { "Coupon.MinSubTotalNotMet": "below minimum" },
    });
    await expect(
      orderApi.previewQuote(
        {
          fulfilmentType: "Pickup",
          branchId: "b1",
          latitude: null,
          longitude: null,
          items: [{ menuItemId: "m1", quantity: 1 }],
        },
        authFetch,
      ),
    ).rejects.toBeInstanceOf(TenantApiError);
  });
});

describe("enum normalizers", () => {
  it("reads the names the live API sends", () => {
    expect(normalizeOrderStatus("OutForDelivery")).toBe("OutForDelivery");
    expect(normalizeFulfilmentType("Pickup")).toBe("Pickup");
    expect(normalizePaymentMethod("MobileWallet")).toBe("MobileWallet");
    expect(normalizePaymentStatus("AwaitingProof")).toBe("AwaitingProof");
  });

  it("still reads the ordinals an older build sent", () => {
    expect(normalizeOrderStatus(6)).toBe("Completed");
    expect(normalizeOrderStatus("3")).toBe("Preparing");
    expect(normalizeFulfilmentType(1)).toBe("Pickup");
    expect(normalizePaymentMethod(2)).toBe("MobileWallet");
    expect(normalizePaymentStatus(0)).toBe("CashDue");
  });

  it("returns null instead of guessing at an unknown value", () => {
    expect(normalizeOrderStatus("Burned")).toBeNull();
    expect(normalizeOrderStatus(null)).toBeNull();
    expect(normalizeOrderStatus(99)).toBeNull();
    expect(normalizePaymentMethod("")).toBeNull();
  });

  it("splits the statuses the UI treats as finished from the ones still moving", () => {
    expect(isTerminalOrderStatus("Completed")).toBe(true);
    expect(isTerminalOrderStatus("Closed")).toBe(true);
    expect(isTerminalOrderStatus(7)).toBe(true); // CancelledByRestaurant
    expect(isActiveOrderStatus("Preparing")).toBe(true);
    expect(isActiveOrderStatus("OutForDelivery")).toBe(true);
    expect(isActiveOrderStatus("Completed")).toBe(false);
  });

  it("maps between the storefront's payment ids and the API's names", () => {
    expect(paymentMethodFor("cash")).toBe("Cash");
    expect(paymentMethodFor("wallet")).toBe("MobileWallet");
    expect(paymentMethodIdOf("InstaPay")).toBe("instapay");
    expect(paymentMethodIdOf(0)).toBe("cash");
  });
});

describe("error mapping", () => {
  it("names the discount a refused quote points at", () => {
    expect(invalidDiscountKind(422, { "Coupon.MinSubTotalNotMet": "x" })).toBe("coupon");
    expect(invalidDiscountKind(422, { "Loyalty.RewardTargetItemNotInOrder": "x" })).toBe("loyalty");
    expect(invalidDiscountKind(422, { "Delivery.OutOfDeliveryRange": "x" })).toBeNull();
    expect(invalidDiscountKind(409, { "Coupon.Expired": "x" })).toBeNull();
    expect(invalidDiscountKind(422, null)).toBeNull();
  });

  it("explains the guide's refusals in the customer's words", () => {
    expect(checkoutErrorMessage(new TenantApiError(422, { "Coupon.Expired": "x" }))).toContain("انتهت");
    expect(
      checkoutErrorMessage(new TenantApiError(422, { "Loyalty.CouponStackingNotAllowed": "x" })),
    ).toContain("قسيمة");
    expect(
      checkoutErrorMessage(new TenantApiError(422, { "Delivery.OutOfDeliveryRange": "x" })),
    ).toContain("خارج نطاق التوصيل");
    expect(
      checkoutErrorMessage(new TenantApiError(409, { "PlaceOrder.BranchClosed": "x" })),
    ).toContain("مقفول");
    expect(checkoutErrorMessage(new TenantApiError(403))).toContain("بيانات حسابك");
    expect(checkoutErrorMessage(new Error("network"))).toContain("تعذر");
  });

  it("keeps the place-order refusals distinct from the quote's", () => {
    expect(
      placeOrderErrorMessage(new TenantApiError(409, { "PlaceOrder.ItemNotAvailableForBranch": "x" })),
    ).toContain("خلص من الفرع");
    expect(placeOrderErrorMessage(new TenantApiError(500))).toContain("تعذر إتمام الطلب");
  });

  it("covers the coupon codes the guide added", () => {
    expect(
      couponErrorMessage(new TenantApiError(422, { "Coupon.NotAllowedOnDiscountedOffers": "x" })),
    ).toContain("العروض");
    expect(
      couponErrorMessage(new TenantApiError(422, { "Coupon.MinSubTotalNotMet": "x" })),
    ).toContain("الحد الأدنى");
  });
});

describe("customerOrders — what the history card shows", () => {
  const row = {
    orderId: "ord-1",
    orderNumber: "#ORD-5521",
    displayOrderNumber: "#ORD-5521",
    status: "OutForDelivery",
    fulfilmentType: "Delivery",
    branchId: "b1",
    total: 312,
    deliveryFee: 30,
    paymentMethod: "Cash",
    paymentStatus: "CashDue",
    createdAtUtc: "2026-12-22T18:05:00Z",
    createdAtLocal: "2026-12-22T20:05:00",
    leadItemTitleAr: "طاسة بيض بالجبنة",
    leadItemTitleEn: "Cheese egg skillet",
    leadImageUrl: "https://cdn.example/egg.jpg",
    itemsSummaryAr: "٢ طاسة بيض + ١ جبنة قريش",
    itemsSummaryEn: "2 egg skillets + 1 cottage cheese",
    totalItemsQuantity: 3,
    estimatedArrivalMinMinutes: 25,
    estimatedArrivalMaxMinutes: 40,
    isActiveOrder: true,
    canTrack: true,
    canReorder: false,
    requiresPaymentProofAction: false,
    paymentExpiresAtUtc: null,
  };

  it("takes the lead item, its image, the summary and the flags from the row", () => {
    const [order] = customerOrders([row as never], "ar");
    expect(order.id).toBe("ORD-5521");
    expect(order.title).toBe("طاسة بيض بالجبنة");
    expect(order.image).toBe("https://cdn.example/egg.jpg");
    expect(order.description).toBe("٢ طاسة بيض + ١ جبنة قريش");
    expect(order.isActive).toBe(true);
    expect(order.canTrack).toBe(true);
    expect(order.canReorder).toBe(false);
    expect(order.estimatedArrivalMinutes).toBe(40);
  });

  it("prints the tenant's own local time instead of shifting it again", () => {
    const [order] = customerOrders([row as never], "en");
    expect(order.createdAtLocal).toBe("2026-12-22T20:05:00");
    expect(order.date).toContain("22");
    expect(order.date).toContain("20:05");
  });

  it("falls back to the fulfilment label when the row has no lead item", () => {
    const [order] = customerOrders([{ ...row, leadItemTitleAr: null, itemsSummaryAr: null, leadImageUrl: null } as never], "ar");
    expect(order.title).toBe("توصيل");
    expect(order.image).toBe("/images/burger.webp");
    expect(order.description).toBe("#ORD-5521");
  });
});
