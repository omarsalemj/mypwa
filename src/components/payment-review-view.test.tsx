import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PaymentReviewView } from "@/components/payment-review-view";
import { renderApp } from "@/test/render";

const api = vi.hoisted(() => ({ details: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const ctx = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock("@/components/providers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/providers")>()),
  useApp: () => ctx.value,
}));

vi.mock("@/lib/tenant-orders", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/tenant-orders")>();
  return { ...original, orderApi: { ...original.orderApi, details: api.details } };
});

// id is the reference the customer reads, orderId is the tenant's own id
const order = (over: Record<string, unknown> = {}) => ({
  id: "1050",
  orderId: "01a23e86-8683-78b2-8a55-5a12f81baaf2",
  status: "preparing",
  title: "طلب",
  date: "",
  description: "",
  total: 250,
  image: "",
  paymentMethod: "instapay",
  paymentStatus: 2,
  createdAt: 1766000000000,
  ...over,
});

const live = (paymentStatus: string, paymentMethod = "InstaPay") => ({
  orderId: "order-1",
  orderNumber: "#1050",
  displayOrderNumber: "#1050",
  createdAtUtc: "2026-06-20T10:00:00Z",
  createdAtLocal: "2026-06-20T12:00:00",
  payment: { paymentId: "p1", paymentMethod, paymentStatus, amount: 250, currency: "EGP", requiresVerificationProof: true },
});

beforeEach(() => {
  ctx.value = {
    authFetch: vi.fn(),
    lang: "ar",
    ready: true,
    sessionStatus: "anonymous",
    t: (text: string, vars?: Record<string, string | number>) =>
      Object.entries(vars ?? {}).reduce((out, [key, value]) => out.replaceAll(`{${key}}`, String(value)), text),
    orders: [order()],
  };
  api.details.mockReset();
  api.details.mockRejectedValue(new Error("offline"));
});

describe("PaymentReviewView — the state the tenant reports", () => {
  it("shows a submitted receipt as under review, with the pending artwork", async () => {
    renderApp(<PaymentReviewView orderId="1050" />);

    expect(await screen.findByText("جاري مراجعة إيصال الدفع")).toBeInTheDocument();
    expect(screen.getByText("قيد المراجعة")).toBeInTheDocument();
    expect(screen.getByText("#1050")).toBeInTheDocument();
    expect(screen.getByAltText("")).toHaveAttribute("src", "/payment/instapay-pending.svg");
  });

  it("asks for a new receipt when the proof was rejected", async () => {
    ctx.value.orders = [order({ paymentStatus: 4 })];
    renderApp(<PaymentReviewView orderId="1050" />);

    expect(await screen.findByText("تعذر تأكيد الدفع")).toBeInTheDocument();
    const retry = screen.getByRole("link", { name: "إعادة رفع الإيصال" });
    expect(retry).toHaveAttribute("href", "/checkout/payment/proof?order=1050");
    expect(screen.getByAltText("")).toHaveAttribute("src", "/payment/instapay-rejected.svg");
  });

  it("picks the wallet artwork for a wallet order", async () => {
    ctx.value.orders = [order({ paymentMethod: "wallet", paymentStatus: 2 })];
    renderApp(<PaymentReviewView orderId="1050" />);

    expect(await screen.findByAltText("")).toHaveAttribute("src", "/payment/wallet-pending.svg");
  });

  it("says the money is paid on delivery for a cash order", async () => {
    ctx.value.orders = [order({ paymentMethod: "cash", paymentStatus: 0 })];
    renderApp(<PaymentReviewView orderId="1050" />);

    // The heading and the method row both say it, and there is no receipt artwork
    expect(await screen.findAllByText("الدفع عند الاستلام")).toHaveLength(3);
    expect(screen.queryByAltText("")).not.toBeInTheDocument();
  });

  it("prefers the live order status over the stored one", async () => {
    ctx.value.sessionStatus = "active";
    api.details.mockResolvedValue(live("PaymentConfirmed", "MobileWallet"));
    renderApp(<PaymentReviewView orderId="1050" />);

    expect(await screen.findByText("تم تأكيد الدفع")).toBeInTheDocument();
    expect(screen.getByText("تم التأكيد")).toBeInTheDocument();
    expect(screen.getByAltText("")).toHaveAttribute("src", "/payment/wallet-confirmed.png");
  });

  it("points an unknown order back at the orders list", async () => {
    ctx.value.orders = [];
    renderApp(<PaymentReviewView orderId="order-404" />);

    expect(await screen.findByText("مش لاقيين الطلب ده")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "طلباتي" })).toHaveAttribute("href", "/orders");
  });
});
