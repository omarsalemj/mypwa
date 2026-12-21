import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OrdersView, orderDetailHref } from "@/components/orders-view";
import { customerOrders } from "@/lib/tenant-orders";
import { renderApp } from "@/test/render";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    back: vi.fn(),
    push: vi.fn(),
    replace: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string | { pathname?: string }; children: React.ReactNode }) => (
    <a href={typeof href === "string" ? href : String(href)} {...props}>
      {children}
    </a>
  ),
}));

describe("OrdersView", () => {
  it("renders the orders tab as a root screen without a back control", async () => {
    renderApp(<OrdersView />);

    expect(await screen.findByRole("heading", { name: "طلباتك" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "طلبك الحالي" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "الطلبات السابقة" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "رجوع" })).not.toBeInTheDocument();
  });

  // Orders is reached from the tab bar, so the desktop escape hatch points back // to the
  it("sends the desktop back link to home instead of the profile", async () => {
    renderApp(<OrdersView />);

    expect(await screen.findByRole("link", { name: /العودة للرئيسية/ })).toHaveAttribute("href", "/");
    expect(screen.queryByRole("link", { name: /العودة للملف الشخصي/ })).not.toBeInTheDocument();
  });

  it("gives every order a details link to its own page, and keeps tracking on the current one", async () => {
    renderApp(<OrdersView />);

    const details = await screen.findAllByRole("link", { name: /التفاصيل/ });
    expect(details.length).toBeGreaterThan(1);
    for (const link of details) {
      expect(link.getAttribute("href")).toMatch(/^\/orders\/[^/]+$/);
    }
    // tracking has its own route now, not the details page
expect(screen.getByRole("link", { name: /تتبع الطلب/ })).toHaveAttribute("href", "/orders/10248/tracking?from=orders");
  });

  it("keeps reorder as its own action that does not navigate to the order page", async () => {
    renderApp(<OrdersView />);

    const reorder = (await screen.findAllByRole("button", { name: /اطلب تاني/ }))[0];
    expect(reorder).toBeInTheDocument();
    expect(reorder.closest("a")).toBeNull();
    expect(reorder.getAttribute("aria-expanded")).toBeNull();
  });

  it("links an API order to its real id, not the order number it displays", () => {
    const [mapped] = customerOrders(
      [
        {
          orderId: "01a23e86-8683-78b2-8a55-5a12f81baaf2",
          orderNumber: "#ORD-20261204-0005",
          status: "Completed",
          fulfilmentType: "Delivery",
          total: 70,
          createdAtUtc: "2026-12-04T00:48:53.41838+00:00",
          paymentMethod: "InstaPay",
          paymentStatus: "PaymentConfirmed",
          branchId: null,
        } as never,
      ],
      "ar",
    );
    // The id is the reference without the printed marker, so it survives a URL
    expect(mapped.id).toBe("ORD-20261204-0005");
    // and the screen still shows the tenant's own form
    expect(mapped.description).toBe("#ORD-20261204-0005");
    expect(orderDetailHref(mapped)).toBe("/orders/01a23e86-8683-78b2-8a55-5a12f81baaf2");
    expect(orderDetailHref({ id: "10248" })).toBe("/orders/10248");
  });
});
