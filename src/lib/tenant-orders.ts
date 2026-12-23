import type { Order } from "@/lib/data";
import type { AuthFetch } from "@/lib/session";
import { canonicalOrderRef, displayOrderRef, sameOrderRef } from "@/lib/order-ref";
import { TenantApiError, tenantRequest } from "@/lib/tenant-menu";
import {
  fulfilmentOf,
  isTerminalOrderStatus,
  normalizeFulfilmentType,
  normalizeOrderStatus,
  normalizePaymentMethod,
  normalizePaymentStatus,
  paymentMethodIdOf,
  type CouponValidationRequest,
  type CouponValidationResponse,
  type CustomerOrderDetails,
  type CustomerOrderListItem,
  type CustomerOrderTracking,
  type DeliveryFeeEstimate,
  type MyOrdersQuery,
  type MyOrdersResponse,
  type PaymentProofCompleteRequest,
  type PaymentProofEligibility,
  type PaymentProofUploadRequest,
  type PaymentProofUploadTarget,
  type PlaceOrderRequest,
  type PlaceOrderResponse,
  type PreviewOrderRequest,
  type PreviewOrderResponse,
  type ReorderPreview,
  type StorefrontPaymentMethodOption,
} from "@/lib/orders-types";

// Orders: the tenant owns the order, so the storefront writes it and reads it
// back instead of keeping a private list in the browser.
//
// The contract lives in orders-types.ts; this module is the only place that
// knows the paths, verbs and headers the guide requires.

export type {
  CheckoutArrivalEta,
  CheckoutLineItem,
  CheckoutLoyaltyPoints,
  CouponValidationRequest,
  CouponValidationResponse,
  CustomerOrderDetails,
  CustomerOrderListItem,
  CustomerOrderTracking,
  DeliveryFeeEstimate,
  MyOrdersQuery,
  MyOrdersResponse,
  OrderItemInput,
  PaymentProofEligibility,
  PaymentProofUploadRequest,
  PaymentProofUploadTarget,
  PlaceOrderRequest,
  PlaceOrderResponse,
  PreviewOrderRequest,
  PreviewOrderResponse,
  ReorderPreview,
  StorefrontPaymentMethodOption,
} from "@/lib/orders-types";

/** One cart line, in the ids the tenant's menu actually uses. */
export type PlaceOrderLine = {
  menuItemId: string;
  itemSizeId: string | null;
  quantity: number;
  addOnIds?: string[];
};

export type PlaceOrderPayload = PlaceOrderRequest;

// POST /api/v1/orders, the tenant's own answer, including its totals
export type PlacedOrder = PlaceOrderResponse;

// GET /api/v1/orders/my-orders item
export type CustomerOrderDto = CustomerOrderListItem;

// POST /payment-proof/upload-url answer: where to PUT the receipt image
export type ProofUploadTarget = PaymentProofUploadTarget;

export type Paged<T> = {
  items: T[] | null;
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

function orderQuery(query: MyOrdersQuery = {}): string {
  const params = new URLSearchParams();
  if (query.fromDate) params.set("fromDate", query.fromDate);
  if (query.toDate) params.set("toDate", query.toDate);
  params.set("pageNumber", String(query.pageNumber ?? 1));
  params.set("pageSize", String(query.pageSize ?? 20));
  return `?${params.toString()}`;
}

function orderPath(orderId: string, suffix = ""): string {
  return `/api/v1/orders/${encodeURIComponent(orderId)}${suffix}`;
}

// The receipt is HTML, so it cannot go through the JSON envelope unwrapper
async function htmlRequest(
  path: string,
  authFetch: AuthFetch,
): Promise<string> {
  const response = await authFetch(path, {
    headers: { Accept: "text/html, application/json" },
  });
  if (!response.ok) {
    let errors: Record<string, string> | undefined;
    try {
      const body = (await response.json()) as { errors?: Record<string, string> } | null;
      errors = body?.errors ?? undefined;
    } catch {
      errors = undefined;
    }
    throw new TenantApiError(response.status, errors);
  }
  return response.text();
}

export const orderApi = {
  // GET /api/v1/delivery/fees?lat=&lng= (anonymous)
  deliveryFee: (coords: { lat: number; lng: number }) =>
    tenantRequest<DeliveryFeeEstimate>(
      `/api/v1/delivery/fees?lat=${encodeURIComponent(String(coords.lat))}&lng=${encodeURIComponent(String(coords.lng))}`,
    ),
  // GET /api/v1/payment-methods (anonymous)
  paymentMethods: () =>
    tenantRequest<StorefrontPaymentMethodOption[]>("/api/v1/payment-methods"),
  // POST /api/v1/orders/preview: the authoritative quote. No Idempotency-Key:
  // it mutates nothing, and a key here would be wrong on the next cart edit.
  previewQuote: (
    body: PreviewOrderRequest,
    authFetch: AuthFetch,
    signal?: AbortSignal,
  ) =>
    tenantRequest<PreviewOrderResponse>(
      "/api/v1/orders/preview",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        ...(signal ? { signal } : {}),
      },
      authFetch,
    ),
  // POST /api/v1/orders refuses a request without an Idempotency-Key header
  place: (payload: PlaceOrderPayload, authFetch: AuthFetch, key: string) =>
    tenantRequest<PlacedOrder>(
      "/api/v1/orders",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": key,
        },
        body: JSON.stringify(payload),
      },
      authFetch,
    ),
  // GET /api/v1/orders/my-orders
  myOrdersPage: (authFetch: AuthFetch, query: MyOrdersQuery = {}) =>
    tenantRequest<MyOrdersResponse>(
      `/api/v1/orders/my-orders${orderQuery(query)}`,
      undefined,
      authFetch,
    ),
  myOrders: (authFetch: AuthFetch, pageSize = 50) =>
    orderApi
      .myOrdersPage(authFetch, { pageNumber: 1, pageSize: Math.min(Math.max(pageSize, 1), 100) })
      .then((page) => page.items ?? []),
  // GET /api/v1/orders/{id}/tracking
  tracking: (orderId: string, authFetch: AuthFetch) =>
    tenantRequest<CustomerOrderTracking>(
      orderPath(orderId, "/tracking"),
      undefined,
      authFetch,
    ),
  // GET /api/v1/orders/{id}
  details: (orderId: string, authFetch: AuthFetch) =>
    tenantRequest<CustomerOrderDetails>(orderPath(orderId), undefined, authFetch),
  // GET /api/v1/orders/{id}/receipt?format=html: the invoice as HTML
  receiptHtml: (orderId: string, authFetch: AuthFetch, format: "html" = "html") =>
    htmlRequest(`${orderPath(orderId, "/receipt")}?format=${format}`, authFetch),
  // GET /api/v1/orders/{id}/reorder
  reorder: (orderId: string, authFetch: AuthFetch) =>
    tenantRequest<ReorderPreview>(orderPath(orderId, "/reorder"), undefined, authFetch),
  // GET /api/v1/orders/{id}/payment-proof/eligibility
  proofEligibility: (
    orderId: string,
    authFetch: AuthFetch,
    retryReason?: string,
  ) =>
    tenantRequest<PaymentProofEligibility>(
      `${orderPath(orderId, "/payment-proof/eligibility")}${
        retryReason ? `?retryReason=${encodeURIComponent(retryReason)}` : ""
      }`,
      undefined,
      authFetch,
    ),
  proofUploadUrl: (
    orderId: string,
    body: PaymentProofUploadRequest,
    authFetch: AuthFetch,
  ) =>
    tenantRequest<ProofUploadTarget>(
      orderPath(orderId, "/payment-proof/upload-url"),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      authFetch,
    ),
  // POST /api/v1/orders/{id}/payment-proof/complete requires an Idempotency-Key header
  proofComplete: (
    orderId: string,
    body: PaymentProofCompleteRequest,
    authFetch: AuthFetch,
    key: string = idempotencyKey(),
  ) =>
    tenantRequest<unknown>(
      orderPath(orderId, "/payment-proof/complete"),
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": key,
        },
        body: JSON.stringify(body),
      },
      authFetch,
    ),
  // POST /api/v1/account/profile completes the profile POST /orders requires
  completeProfile: (
    body: { firstName?: string | null; lastName?: string | null; email?: string | null; referralCode?: string | null },
    authFetch: AuthFetch,
  ) =>
    tenantRequest<unknown>(
      "/api/v1/account/profile",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      authFetch,
    ),
};

// POST /api/v1/coupons/validate, the server's own discount preview. Guests can
// call it anonymously; a signed-in customer's token lets the server apply
// per-customer caps and first-order-only rules.
export const couponApi = {
  validate: (
    code: string,
    subTotal: number,
    deliveryFee: number,
    options: { offerDiscountAmount?: number; authFetch?: AuthFetch } = {},
  ) => {
    const body: CouponValidationRequest = {
      code,
      subTotal,
      deliveryFee,
      ...(options.offerDiscountAmount !== undefined
        ? { offerDiscountAmount: options.offerDiscountAmount }
        : {}),
    };
    return tenantRequest<CouponValidationResponse>(
      "/api/v1/coupons/validate",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      options.authFetch,
    );
  },
};

// A v4 uuid for one checkout attempt, with a fallback for older browsers
export function idempotencyKey(): string {
  const uuid = globalThis.crypto?.randomUUID;
  if (typeof uuid === "function") return uuid.call(globalThis.crypto);
  return `ab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function formatOrderDate(createdAtUtc: string, lang: "ar" | "en"): string {
  const created = Date.parse(createdAtUtc);
  if (!Number.isFinite(created)) return "";
  return new Intl.DateTimeFormat(lang === "ar" ? "ar-EG" : "en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(created));
}

// Maps the customer's server-side history into the rows the orders screen renders
export function customerOrders(items: CustomerOrderListItem[], lang: "ar" | "en"): Order[] {
  return items.map((item) => {
    // The tenant prints "#ORD-..."; the app's id is that reference without the
    // marker, and the display form is built back for the screen.
    const printed = item.orderNumber?.trim() || item.orderId.slice(0, 8);
    const id = canonicalOrderRef(printed) || item.orderId.slice(0, 8);
    const fulfilment = fulfilmentOf(item.fulfilmentType);
    const created = Date.parse(item.createdAtUtc);
    const status = normalizeOrderStatus(item.status);
    const cancelled = status === "Rejected" || status === "CancelledByRestaurant";
    const label =
      fulfilment === "pickup"
        ? lang === "ar"
          ? "استلام من الفرع"
          : "Branch pickup"
        : lang === "ar"
          ? "توصيل"
          : "Delivery";
    // The tenant names the lead item and writes the line under it; only a card
    // with neither falls back to the fulfilment label
    const leadTitle = (lang === "ar" ? item.leadItemTitleAr : item.leadItemTitleEn)?.trim() || "";
    const summary = (lang === "ar" ? item.itemsSummaryAr : item.itemsSummaryEn)?.trim() || "";
    const localDate = item.createdAtLocal?.trim() || "";
    return {
      id,
      orderId: item.orderId,
      status: isTerminalOrderStatus(item.status) ? "delivered" : "preparing",
      ...(status ? { apiStatus: status } : {}),
      title: cancelled
        ? `${leadTitle || label}${lang === "ar" ? " · ملغي" : " · Cancelled"}`
        : leadTitle || label,
      date: localDate ? formatLocalStamp(localDate, lang) : formatOrderDate(item.createdAtUtc, lang),
      description: summary || displayOrderRef(printed),
      total: item.total,
      image: item.leadImageUrl?.trim() || "/images/burger.webp",
      items: [],
      paymentMethod: paymentMethodIdOf(item.paymentMethod),
      ...(item.paymentStatus ? { paymentStatus: paymentStatusCodeOf(item.paymentStatus) } : {}),
      fulfilment,
      branchId: item.branchId ?? undefined,
      createdAt: Number.isFinite(created) ? created : undefined,
      // The card follows the tenant's own flags rather than guessing from status
      isActive: item.isActiveOrder,
      canTrack: item.canTrack,
      canReorder: item.canReorder,
      requiresPaymentProofAction: item.requiresPaymentProofAction,
      ...(item.paymentExpiresAtUtc ? { paymentExpiresAtUtc: item.paymentExpiresAtUtc } : {}),
      ...(item.estimatedArrivalMinMinutes !== null && item.estimatedArrivalMaxMinutes !== null
        ? { estimatedArrivalMinutes: item.estimatedArrivalMaxMinutes }
        : {}),
      ...(summary ? { itemsSummary: summary } : {}),
      ...(localDate ? { createdAtLocal: localDate } : {}),
    };
  });
}

// The tenant's createdAtLocal is already the restaurant's wall clock: show it as
// written instead of shifting it into the reader's zone a second time
export function formatLocalStamp(value: string, lang: "ar" | "en"): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(value.trim());
  if (!match) return value;
  const [, year, month, day, hour, minute] = match;
  const stamp = new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
  if (Number.isNaN(stamp.getTime())) return value;
  return new Intl.DateTimeFormat(lang === "ar" ? "ar-EG" : "en-GB", {
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
  }).format(stamp);
}

// The local screens still speak the old payment-status codes
export const PAYMENT_STATUS_CODES = {
  CashDue: 0,
  AwaitingProof: 1,
  ProofSubmitted: 2,
  PaymentConfirmed: 3,
  ProofRejected: 4,
  RefundRequired: 5,
  Refunded: 6,
  Voided: 7,
} as const;

export function paymentStatusCodeOf(raw: string | null | undefined): number {
  const status = normalizePaymentStatus(raw);
  return status ? PAYMENT_STATUS_CODES[status] : 0;
}

// Why a coupon was refused, in the customer's words (Arabic source text)
export function couponErrorMessage(error: unknown): string {
  if (error instanceof TenantApiError) {
    const keys = Object.keys(error.errors ?? {}).join(" ");
    if (keys.includes("NotFound")) return "كود الخصم غير صحيح";
    if (keys.includes("Expired")) return "كود الخصم ده انتهت صلاحيته";
    if (keys.includes("NotStarted")) return "كود الخصم ده لسه ما بدأش";
    if (keys.includes("Inactive") || keys.includes("NotActive")) return "كود الخصم ده مش مفعّل دلوقتي";
    if (keys.includes("Minimum") || keys.includes("MinOrder") || keys.includes("MinSubTotal"))
      return "الطلب أقل من الحد الأدنى لكود الخصم ده";
    if (keys.includes("Limit") || keys.includes("Usage") || keys.includes("Exhausted"))
      return "كود الخصم ده وصل للحد الأقصى للاستخدام";
    if (keys.includes("FirstOrder")) return "كود الخصم ده للطلب الأول بس";
    if (keys.includes("NotAllowedOnDiscountedOffers"))
      return "كود الخصم ده ما ينفعش مع العروض المخفضة في السلة";
    if (error.status === 404) return "كود الخصم غير صحيح";
  }
  return "تعذر التحقق من كود الخصم، جرّب تاني";
}

/** Why a loyalty voucher no longer fits the cart. */
export function loyaltyErrorMessage(error: unknown): string {
  if (error instanceof TenantApiError) {
    const keys = Object.keys(error.errors ?? {}).join(" ");
    if (keys.includes("CouponStackingNotAllowed"))
      return "ما ينفعش تستخدم كود خصم وقسيمة نقاط مع بعض في نفس الطلب";
    if (keys.includes("RewardTargetItemNotInOrder"))
      return "القسيمة دي محتاجة صنف مش موجود في السلة";
    if (keys.includes("MinOrderNotMet")) return "الطلب أقل من الحد الأدنى لاستخدام القسيمة";
    if (keys.includes("NotFound")) return "القسيمة دي مش متاحة دلوقتي";
  }
  return "القسيمة دي ما ينفعش تتطبق على السلة الحالية";
}

/**
 * The guide's error matrix in one place: whatever refused the call, the customer
 * reads one sentence about it. The first error key decides, then the status.
 */
export function orderErrorMessage(
  error: unknown,
  fallback = "تعذر إتمام الطلب، جرّب تاني",
): string {
  if (!(error instanceof TenantApiError)) return fallback;
  const keys = Object.keys(error.errors ?? {});
  const key = keys[0] ?? "";
  const all = keys.join(" ");
  if (key.startsWith("Coupon.") || all.includes("Coupon.")) return couponErrorMessage(error);
  if (key.startsWith("Loyalty.") || all.includes("Loyalty.")) return loyaltyErrorMessage(error);
  if (all.includes("OutOfDeliveryRange") || all.includes("NoServingBranchAvailable")) {
    return "العنوان ده خارج نطاق التوصيل، اختار عنوان تاني أو استلم من الفرع";
  }
  if (all.includes("BranchClosed") || all.includes("BranchTemporarilyClosed")) {
    return "الفرع مقفول دلوقتي، جرّب تاني بعدين";
  }
  if (all.includes("ItemNotAvailableForBranch")) return "في صنف في السلة خلص من الفرع، احذفه وكمّل";
  if (all.includes("MinSubTotal") || all.includes("Minimum") || all.includes("MinOrder")) {
    return "الطلب أقل من الحد الأدنى للطلب ده";
  }
  if (all.includes("MaxAttemptsExceeded")) return "استنفدت عدد محاولات رفع الإثبات، اعمل طلب جديد.";
  if (all.includes("AlreadyConsumed") || all.includes("NotInSubmittableState")) {
    return "الإيصال ده اترفع أو اتأكد بالفعل.";
  }
  if (all.includes("Idempotency.RequestInFlight")) return "طلبك بيتبعت، استنى لحظة";
  if (error.status === 401) return "سجّل دخولك تاني عشان نكمّل";
  if (error.status === 403) return "لازم تكمّل بيانات حسابك الأول";
  if (error.status === 409) return "حصل تعارض في الطلب، حدّث الصفحة وجرّب تاني";
  return fallback;
}

/** What the cart and the quote say when they are refused. */
export function checkoutErrorMessage(error: unknown): string {
  return orderErrorMessage(error, "تعذر تحديث ملخص الطلب، جرّب تاني");
}

/** What the customer reads when placing the order fails. */
export function placeOrderErrorMessage(error: unknown): string {
  return orderErrorMessage(error, "تعذر إتمام الطلب، جرّب تاني");
}

/** The tenant refused the order because the customer's profile is incomplete. */
export class ProfileIncompleteError extends Error {
  constructor() {
    super("profile-incomplete");
    this.name = "ProfileIncompleteError";
  }
}

export function proofErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    if (error.message === "proof:too-large") {
      return "حجم الصورة أكبر من الحد المسموح، اختار صورة أصغر.";
    }
    if (error.message === "proof:order-not-found") {
      return "تعذر العثور على الطلب، حدّث الصفحة وجرّب تاني";
    }
  }
  if (error instanceof TenantApiError) {
    if (error.status === 401) return "سجّل دخولك الأول قبل رفع الإثبات";
    const keys = Object.keys(error.errors ?? {}).join(" ");
    if (error.status === 422 && keys.includes("ContentType")) {
      return "صيغة الصورة غير مدعومة، ارفع صورة JPG أو PNG أو WebP.";
    }
    if (error.status === 422 && keys.includes("MaxAttemptsExceeded")) {
      return "استنفدت عدد محاولات رفع الإثبات، اعمل طلب جديد.";
    }
    if (error.status === 422 && keys.includes("NotInSubmittableState")) {
      return "الإيصال ده اترفع أو اتأكد بالفعل.";
    }
    if (error.status === 409) {
      return "الطلب ده ما ينفعش يترفعله إثبات دفع دلوقتي";
    }
  }
  return "تعذر رفع إثبات الدفع، جرّب تاني";
}

// Sends the receipt image to the order (resolves the UUID from my-orders when needed)
// One completion key per uploaded object: a retry of the same object reuses it,
// a new upload gets a new one
const proofKeys = new Map<string, string>();

export function proofCompletionKey(objectKey: string): string {
  const existing = proofKeys.get(objectKey);
  if (existing) return existing;
  const key = idempotencyKey();
  if (proofKeys.size > 50) proofKeys.clear();
  proofKeys.set(objectKey, key);
  return key;
}

// The presigned PUT cannot carry a token, so it goes out as XHR to report progress
function putToStorage(
  url: string,
  body: Blob,
  contentType: string,
  onProgress?: (percent: number) => void,
): Promise<number> {
  // Progress needs XHR; a caller that does not ask for it keeps the plain fetch
  if (onProgress && typeof XMLHttpRequest === "function") {
    return new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open("PUT", url, true);
      request.setRequestHeader("Content-Type", contentType);
      request.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          onProgress?.(Math.min(100, Math.round((event.loaded / event.total) * 100)));
        }
      };
      request.onload = () => resolve(request.status);
      request.onerror = () => reject(new Error("proof:upload-network"));
      request.onabort = () => reject(new Error("proof:upload-network"));
      request.send(body);
    });
  }
  return fetch(url, { method: "PUT", headers: { "Content-Type": contentType }, body }).then(
    (response) => response.status,
  );
}

function alreadyConsumed(error: unknown): boolean {
  if (!(error instanceof TenantApiError)) return false;
  const keys = Object.keys(error.errors ?? {}).join(" ");
  return /AlreadyConsumed/i.test(keys) || error.status === 409;
}

export async function uploadPaymentProof(
  authFetch: AuthFetch,
  orderNumber: string,
  file: Blob,
  fileName: string,
  contentType: string,
  options?: {
    orderId?: string;
    retryReason?: string;
    onProgress?: (percent: number) => void;
  },
): Promise<void> {
  let orderId = options?.orderId;
  if (!orderId) {
    let mine = await orderApi.myOrders(authFetch, 10);
    let row = mine.find(
      (order) => sameOrderRef(order.orderNumber, orderNumber) || sameOrderRef(order.orderId, orderNumber),
    );
    if (!row && mine.length >= 10) {
      mine = await orderApi.myOrders(authFetch, 50);
      row = mine.find(
        (order) => sameOrderRef(order.orderNumber, orderNumber) || sameOrderRef(order.orderId, orderNumber),
      );
    }
    if (!row) throw new Error("proof:order-not-found");
    orderId = row.orderId;
  }

  // A presigned URL is single-use and short-lived: one silent re-request covers
  // the case where it expired between issuing it and the PUT
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const target = await orderApi.proofUploadUrl(
      orderId,
      {
        fileName,
        contentType,
        sizeBytes: file.size,
        ...(options?.retryReason ? { retryReason: options.retryReason } : {}),
      },
      authFetch,
    );
    if (!target.uploadUrl || !target.objectKey) throw new Error("proof:no-upload-url");
    if (target.maximumSizeBytes && file.size > target.maximumSizeBytes) {
      throw new Error("proof:too-large");
    }
    const status = await putToStorage(
      target.uploadUrl,
      file,
      target.contentType ?? contentType,
      options?.onProgress,
    );
    if (status === 403 && attempt === 0) continue;
    if (status < 200 || status >= 300) throw new Error(`proof:upload-${status}`);
    options?.onProgress?.(100);
    try {
      await orderApi.proofComplete(
        orderId,
        {
          objectKey: target.objectKey,
          ...(options?.retryReason ? { retryReason: options.retryReason } : {}),
        },
        authFetch,
        proofCompletionKey(target.objectKey),
      );
    } catch (error) {
      // A completion the server already recorded is the success this call wanted
      if (!alreadyConsumed(error)) throw error;
    }
    return;
  }
  throw new Error("proof:upload-403");
}

// Re-exported for the screens that only need to read a status name
export { normalizeFulfilmentType, normalizeOrderStatus, normalizePaymentMethod };
