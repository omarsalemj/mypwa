import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OrderDetailView } from "@/components/order-detail-view";

const ctx: Record<string, unknown> = {};
vi.mock("@/components/providers", async (original) => ({
  ...(await original<typeof import("@/components/providers")>()),
  useApp: () => ctx,
}));
const nav = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ back: vi.fn(), push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/orders/order-1",
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

// The exact shape of GET /api/v1/orders/{id} as the tenant API returns it
const detail = (over: Record<string, unknown> = {}) => ({
  orderId: "order-1",
  orderNumber: "#ORD-20261204-0005",
  displayOrderNumber: "0005",
  status: "Completed",
  fulfilmentType: "Delivery",
  isActiveOrder: false,
  isTerminal: true,
  canTrack: true,
  canReorder: true,
  canDownloadReceipt: true,
  requiresPaymentProofAction: false,
  rejectionReason: null,
  cancellationReason: null,
  createdAtUtc: "2026-12-04T00:48:53.41838+00:00",
  createdAtLocal: "2026-12-04T02:48:53.41838",
  estimatedDeliveryMinutes: null,
  actualFulfilmentMinutes: 27,
  restaurant: { nameAr: "بابلو", nameEn: "Pablo", logoUrl: null, contactPhone: "15178", whatsAppUrl: null },
  destination: {
    fulfilmentType: "Delivery",
    customerName: "omar salem",
    contactPhone: "+201021087077",
    address: "1، 1 - ك - 1 - ةو",
    addressLabel: null,
    placeType: null,
    customerNotes: null,
    branchNameAr: "محطة الرمل",
    branchNameEn: "Mahatet El Raml",
    branchAddress: "الإسكندرية: محطة الرمل",
  },
  totalItemsQuantity: 1,
  items: [
    {
      orderItemId: "item-1",
      menuItemId: "menu-1",
      itemSizeId: null,
      itemName: "طاسة بيض بالجبنة",
      sizeName: null,
      quantity: 1,
      unitPrice: 70,
      baseAndSizeUnitPrice: 70,
      lineTotal: 70,
      imageUrl: null,
      subtitleAr: null,
      subtitleEn: null,
      addOns: [],
    },
  ],
  bill: {
    originalSubTotal: 0,
    offerDiscountAmount: 0,
    subTotal: 70,
    deliveryFee: 0,
    productDiscountAmount: 0,
    deliveryDiscountAmount: 0,
    couponDiscountAmount: 0,
    loyaltyDiscountAmount: 0,
    discountAmount: 0,
    totalSavingsAmount: 0,
    appliedCouponCode: null,
    vatRate: null,
    vatBaseAmount: null,
    vatAmount: null,
    total: 70,
    currency: "EGP",
  },
  payment: {
    paymentId: "pay-1",
    paymentMethod: "InstaPay",
    paymentStatus: "PaymentConfirmed",
    nameAr: "إنستا باي",
    nameEn: "InstaPay",
    amount: 70,
    currency: "EGP",
  },
  ...over,
});

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify({ statusCode: status, isSuccess: status < 300, data, errors: null }), {
    status,
    headers: { "Content-Type": "application/json" },
  });

let payload: unknown = detail();

beforeEach(() => {
  payload = detail();
  nav.search = "";
  Object.assign(ctx, {
    authFetch: vi.fn(async (path: string) => (path.includes("/receipt") ? new Response("<html></html>") : json(payload))),
    lang: "ar",
    orders: [],
    ready: true,
    sessionStatus: "active",
    t: (text: string, vars?: Record<string, string | number>) =>
      Object.entries(vars ?? {}).reduce((out, [key, value]) => out.replaceAll(`{${key}}`, String(value)), text),
    toast: vi.fn(),
  });
});

describe("OrderDetailView — the receipt view, straight from the order payload", () => {
  it("renders the restaurant, order number, item and total from the API", async () => {
    render(<OrderDetailView orderId="order-1" />);

    expect(await screen.findByText("بابلو")).toBeInTheDocument();
    expect(screen.getByText("#ORD-20261204-0005")).toBeInTheDocument();
    expect(screen.getByText("طاسة بيض بالجبنة")).toBeInTheDocument();
    expect(screen.getByText("المبلغ الإجمالي")).toBeInTheDocument();
    expect(screen.getByText("إنستا باي")).toBeInTheDocument();
    expect(screen.getByText("27 دقيقة")).toBeInTheDocument();
  });

  it("hides the loyalty line and the VAT note when the bill carries neither", async () => {
    render(<OrderDetailView orderId="order-1" />);
    await screen.findByText("بابلو");

    expect(screen.queryByText(/خصم نقاط الولاء/)).not.toBeInTheDocument();
    expect(screen.queryByText(/ضريبة القيمة المضافة/)).not.toBeInTheDocument();
    // the mock's service-fee row has no field in the API, so it is never rendered
    expect(screen.queryByText(/رسوم الخدمة/)).not.toBeInTheDocument();
  });

  it("shows the loyalty discount and VAT only when the server sends them", async () => {
    payload = detail({
      bill: { ...(detail().bill as Record<string, unknown>), loyaltyDiscountAmount: 12, vatAmount: 10.75, vatRate: 14 },
    });
    render(<OrderDetailView orderId="order-1" />);

    expect(await screen.findByText(/خصم نقاط الولاء/)).toBeInTheDocument();
    expect(screen.getByText("الضريبة")).toBeInTheDocument();
    expect(screen.getByText(/شامل ضريبة القيمة المضافة 14%/)).toBeInTheDocument();
  });

  it("offers reorder and the receipt only when the payload allows them", async () => {
    payload = detail({ canReorder: false, canDownloadReceipt: false });
    render(<OrderDetailView orderId="order-1" />);

    await screen.findByText("بابلو");
    expect(screen.queryByRole("button", { name: /إعادة طلب هذه الوجبات/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /عرض الفاتورة الإلكترونية/ })).not.toBeInTheDocument();
  });

  it("sends the back control to the orders list when nothing says otherwise", async () => {
    render(<OrderDetailView orderId="order-1" />);
    await screen.findByText("بابلو");

    const back = screen.getAllByRole("link", { name: /العودة لطلباتي/ });
    expect(back.length).toBeGreaterThan(0);
    back.forEach((link) => expect(link).toHaveAttribute("href", "/orders"));
  });

  it("sends the back control to the loyalty hub when the ledger brought the user here", async () => {
    nav.search = "?from=loyalty";
    render(<OrderDetailView orderId="order-1" />);
    await screen.findByText("بابلو");

    const back = screen.getAllByRole("link", { name: /العودة لنقاطي/ });
    expect(back.length).toBeGreaterThan(0);
    back.forEach((link) => expect(link).toHaveAttribute("href", "/loyalty"));
    expect(screen.queryByRole("link", { name: /العودة لطلباتي/ })).not.toBeInTheDocument();
  });

  it("falls back to the orders list for an origin it does not know", async () => {
    nav.search = "?from=somewhere-else";
    render(<OrderDetailView orderId="order-1" />);
    await screen.findByText("بابلو");

    const back = screen.getAllByRole("link", { name: /العودة لطلباتي/ });
    back.forEach((link) => expect(link).toHaveAttribute("href", "/orders"));
  });

  it("offers tracking while the order is still live, tagged with where it came from", async () => {
    render(<OrderDetailView orderId="order-1" />);
    await screen.findByText("بابلو");

    expect(screen.getByRole("link", { name: /تتبع الطلب/ })).toHaveAttribute(
      "href",
      "/orders/order-1/tracking?from=details",
    );
  });

  it("drops the tracking door once the order can no longer be tracked", async () => {
    payload = detail({ canTrack: false });
    render(<OrderDetailView orderId="order-1" />);
    await screen.findByText("بابلو");

    expect(screen.queryByRole("link", { name: /تتبع الطلب/ })).not.toBeInTheDocument();
  });

  it("reorders in place: a button, never a link to a /reorder page", async () => {
    render(<OrderDetailView orderId="order-1" />);
    await screen.findByText("بابلو");

    const reorder = screen.getByRole("button", { name: /إعادة طلب هذه الوجبات/ });
    expect(reorder.closest("a")).toBeNull();
    expect(screen.queryByRole("link", { name: /إعادة طلب هذه الوجبات/ })).not.toBeInTheDocument();
  });

  it("shows the receipt in a frame that can print it but never run it", async () => {
    render(<OrderDetailView orderId="order-1" />);
    const button = await screen.findByRole("button", { name: /عرض الفاتورة الإلكترونية/ });
    button.click();

    const frame = await screen.findByTitle("الفاتورة الإلكترونية");
    const sandbox = frame.getAttribute("sandbox") ?? "";
    expect(sandbox).toContain("allow-same-origin");
    expect(sandbox).toContain("allow-modals");
    expect(sandbox).not.toContain("allow-scripts");
    expect(screen.getByRole("button", { name: "طباعة" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "إغلاق" })).toBeInTheDocument();
  });

  it("asks the server for the receipt as HTML when it is allowed", async () => {
    render(<OrderDetailView orderId="order-1" />);
    const button = await screen.findByRole("button", { name: /عرض الفاتورة الإلكترونية/ });
    button.click();
    await waitFor(() => {
      const paths = (ctx.authFetch as ReturnType<typeof vi.fn>).mock.calls.map((call) => call[0] as string);
      expect(paths.some((path) => path.includes("/receipt"))).toBe(true);
    });
  });
});
