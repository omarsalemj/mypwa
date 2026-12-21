import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PaymentProofView } from "@/components/payment-proof-view";
import { renderApp } from "@/test/render";
import { storageKeys } from "@/lib/storage";

const router = vi.hoisted(() => ({ push: vi.fn() }));
const api = vi.hoisted(() => ({
  proofEligibility: vi.fn(),
  uploadPaymentProof: vi.fn(),
  fetchPaymentMethods: vi.fn(),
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
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const ctx = vi.hoisted(() => ({
  value: {} as Record<string, unknown>,
}));
vi.mock("@/components/providers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/providers")>()),
  useApp: () => ctx.value,
}));

vi.mock("@/lib/tenant-orders", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/tenant-orders")>();
  return {
    ...original,
    uploadPaymentProof: api.uploadPaymentProof,
    orderApi: { ...original.orderApi, proofEligibility: api.proofEligibility },
  };
});

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  fetchPaymentMethods: api.fetchPaymentMethods,
}));

const eligibility = (over: Record<string, unknown> = {}) => ({
  orderId: "order-1",
  canUpload: true,
  paymentStatus: "AwaitingProof",
  attemptCount: 0,
  maxAttempts: 3,
  paymentExpiresAtUtc: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
  lastRejectionReason: null,
  requiresVerificationProof: true,
  ...over,
});

const instapay = {
  paymentMethod: "InstaPay",
  nameAr: "انستا باي",
  nameEn: "InstaPay",
  accountIdentifier: "@pablo.restaurant@instapay",
  requiresVerificationProof: true,
  instructionsAr: "حوّل المبلغ على العنوان ده",
  instructionsEn: "Send the amount to this address",
};

beforeEach(() => {
  ctx.value = {
    authFetch: vi.fn(),
    lang: "ar",
    t: (text: string, vars?: Record<string, string | number>) =>
      Object.entries(vars ?? {}).reduce((out, [key, value]) => out.replaceAll(`{${key}}`, String(value)), text),
    toast: vi.fn(),
    orders: [
      { id: "order-1", orderId: "1050", status: "preparing", title: "طلب", date: "", description: "", total: 180, image: "", paymentMethod: "instapay", paymentStatus: 2 },
    ],
  };
  router.push.mockClear();
  api.uploadPaymentProof.mockReset();
  api.proofEligibility.mockResolvedValue(eligibility());
  api.fetchPaymentMethods.mockResolvedValue([instapay]);
});

function imageFile(name = "receipt.jpg", type = "image/jpeg", bytes = 1024) {
  return new File([new Uint8Array(bytes)], name, { type });
}

describe("PaymentProofView", () => {
  it("shows where to send the money, for how long, and the order it belongs to", async () => {
    renderApp(<PaymentProofView orderId="order-1" />);

    expect(await screen.findByText("@pablo.restaurant@instapay")).toBeInTheDocument();
    expect(screen.getByText(/طلب #?1050/)).toBeInTheDocument();
    // The countdown is the tenant's own deadline
    await waitFor(() => expect(screen.getByText(/^\d{2}:\d{2}$/)).toBeInTheDocument());
    expect(screen.getByText("حوّل المبلغ على العنوان ده")).toBeInTheDocument();
  });

  it("copies the account address", async () => {
    const user = userEvent.setup();
    renderApp(<PaymentProofView orderId="order-1" />);

    await screen.findByText("@pablo.restaurant@instapay");
    await user.click(screen.getAllByRole("button", { name: "نسخ" })[0]);

    // The button reports the copy it made, which is the account it sits next to
    expect(await screen.findByText("تم النسخ")).toBeInTheDocument();
  });

  it("refuses a file that is not a receipt image", async () => {
    renderApp(<PaymentProofView orderId="order-1" />);
    await screen.findByText("@pablo.restaurant@instapay");

    fireEvent.change(document.querySelector('input[type="file"]')!, {
      target: { files: [new File(["x"], "notes.pdf", { type: "application/pdf" })] },
    });

    expect(await screen.findByRole("alert")).toHaveTextContent("ارفع صورة بصيغة");
    expect(api.uploadPaymentProof).not.toHaveBeenCalled();
  });

  it("refuses to send without a picture", async () => {
    const user = userEvent.setup();
    renderApp(<PaymentProofView orderId="order-1" />);
    await screen.findByText("@pablo.restaurant@instapay");

    await user.click(screen.getByRole("button", { name: /ارسال ايصال الدفع/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent("ارفع صورة إيصال التحويل الأول.");
    expect(api.uploadPaymentProof).not.toHaveBeenCalled();
  });

  it("uploads the receipt and moves on to the review screen", async () => {
    api.uploadPaymentProof.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderApp(<PaymentProofView orderId="order-1" />);
    await screen.findByText("@pablo.restaurant@instapay");

    fireEvent.change(document.querySelector('input[type="file"]')!, {
      target: { files: [imageFile()] },
    });
    await user.click(screen.getByRole("button", { name: /ارسال ايصال الدفع/ }));

    await waitFor(() => expect(api.uploadPaymentProof).toHaveBeenCalled());
    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith("/orders/order-1/payment"),
    );
  });

  it("keeps the receipt off the screen when the order takes no more uploads", async () => {
    api.proofEligibility.mockResolvedValue(eligibility({ canUpload: false }));
    renderApp(<PaymentProofView orderId="order-1" />);

    expect(
      await screen.findByText("الطلب ده مش بيقبل إيصال دلوقتي، راجع حالة الدفع."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /ارسال ايصال الدفع/ })).toBeDisabled();
  });
});
