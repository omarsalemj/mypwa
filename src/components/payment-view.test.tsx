import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PaymentView } from "@/components/payment-view";
import { renderApp } from "@/test/render";
import { seedCart } from "@/lib/data";
import { storageKeys } from "@/lib/storage";

const router = vi.hoisted(() => ({ push: vi.fn() }));
const writeText = vi.hoisted(() => vi.fn());
const codes = vi.hoisted(() => ({ fetchPaymentMethodCodes: vi.fn() }));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  fetchPaymentMethodCodes: codes.fetchPaymentMethodCodes,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: router.push,
    replace: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: {
    href: string | { pathname?: string };
    children: React.ReactNode;
  }) => (
    <a href={typeof href === "string" ? href : String(href)} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("next/image", () => ({
  default: ({ src, alt }: { src: string; alt: string }) => (
    <img src={src} alt={alt} />
  ),
}));

beforeEach(() => {
  codes.fetchPaymentMethodCodes.mockRejectedValue(new Error("offline"));
  writeText.mockResolvedValue(undefined);
});

describe("PaymentView", () => {
  beforeEach(() => {
    localStorage.setItem(storageKeys.cart, JSON.stringify(seedCart));
  });

  it("places an InstaPay order and hands the receipt over to its own page", async () => {
    const user = userEvent.setup();
    renderApp(<PaymentView />);

    await user.click(
      await screen.findByRole("button", { name: /انستا باي/ }),
    );
    await user.click(screen.getByRole("button", { name: /تأكيد الطلب/ }));

    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith(
        expect.stringMatching(/^\/orders\/[^/]+\/upload-proof$/),
      ),
    );
    // The order exists before the proof does, and the basket is empty
    expect(JSON.parse(localStorage.getItem(storageKeys.cart)!)).toEqual([]);
    expect(JSON.parse(localStorage.getItem(storageKeys.orders)!)[0]).toMatchObject({
      paymentMethod: "instapay",
    });
  });

  it("carries no upload control at all: the proof has its own page", async () => {
    const user = userEvent.setup();
    renderApp(<PaymentView />);

    await user.click(
      await screen.findByRole("button", { name: /انستا باي/ }),
    );
    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(screen.queryByText("إثبات الدفع")).not.toBeInTheDocument();
    expect(screen.queryByText(/ارفع صورة/)).not.toBeInTheDocument();
  });


  it("finalizes a cash order without a receipt", async () => {
    const user = userEvent.setup();
    renderApp(<PaymentView />);

    await user.click(
      await screen.findByRole("button", { name: /الدفع عند الاستلام/ }),
    );
    expect(screen.queryByText("إثبات الدفع")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /تأكيد الطلب/ }));

    // A placed order lands on its own tracking screen, not back on the home feed
    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith(
        expect.stringMatching(/^\/orders\/[^/]+\/tracking$/),
      ),
    );
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem(storageKeys.cart)!)).toEqual([]),
    );
    await waitFor(() =>
      expect(
        JSON.parse(localStorage.getItem(storageKeys.orders)!)[0],
      ).toMatchObject({
        paymentMethod: "cash",
        status: "preparing",
      }),
    );
  });

  it("hides payment methods the tenant does not offer and picks one that is offered", async () => {
    codes.fetchPaymentMethodCodes.mockResolvedValue(["Cash", "MobileWallet"]);
    renderApp(<PaymentView />);

    expect(await screen.findByText("الدفع عند الاستلام")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByText("انستا باي")).not.toBeInTheDocument(),
    );
    expect(screen.getByText("محفظة إلكترونية")).toBeInTheDocument();
    expect(
      screen.getByText("الدفع عند الاستلام").closest("button"),
    ).toHaveAttribute("aria-pressed", "true");
  });

});
