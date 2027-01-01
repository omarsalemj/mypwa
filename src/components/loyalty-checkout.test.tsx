import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LoyaltyCheckout } from "@/components/loyalty-checkout";

const ctx: Record<string, unknown> = {};
vi.mock("@/components/providers", async (original) => ({
  ...(await original<typeof import("@/components/providers")>()),
  useApp: () => ctx,
}));

const json = (data: unknown) => new Response(JSON.stringify({ statusCode: 200, isSuccess: true, data, errors: null }), { status: 200 });
const voucher = (over: Record<string, unknown> = {}) => ({
  id: "v1", rewardId: "w1", titleAr: "خصم 20", titleEn: "20 off", rewardType: "FixedDiscountVoucher", pointsSpent: 100,
  menuItemId: null, itemSizeId: null, discountValue: 20, maxDiscountAmount: null, minOrderSubTotal: null, status: "Available",
  expiresAtUtc: null, redeemedAtUtc: "2026-11-01T00:00:00Z", ...over,
});
const preview = (over: Record<string, unknown> = {}) => ({
  isLoyaltyEnabled: true, redemptionStackingBlockedByCoupon: false, estimatedPoints: 42, currentPointsBalance: 10, projectedPointsBalance: 52,
  unlocksNextReward: false, unlockedRewardTitleAr: null, unlockedRewardTitleEn: null, upsellNudge: null, ...over,
});

let vouchers: unknown[];
let previewBody: unknown;
const setRedemption = vi.fn();
const previews: unknown[] = [];

beforeEach(() => {
  vi.useRealTimers();
  setRedemption.mockClear();
  previews.length = 0;
  vouchers = [voucher()];
  previewBody = preview();
  Object.assign(ctx, {
    authFetch: vi.fn(async (path: string, init?: RequestInit) => {
      if (path.includes("preview-cart-points")) { previews.push(JSON.parse(String(init?.body))); return json(previewBody); }
      if (path.includes("/redemptions")) return json(vouchers);
      return json({ allowStackingWithCoupons: false });
    }),
    loyaltyEnabled: true, loggedIn: true, lang: "ar",
    t: (text: string, vars?: Record<string, string | number>) => Object.entries(vars ?? {}).reduce((o, [k, v]) => o.replaceAll(`{${k}}`, String(v)), text),
    subtotal: 150, lines: [{ productId: "m1", size: null, qty: 1, key: "k" }], productById: () => ({ sizes: [] }),
    coupon: null, couponDiscount: 0, deliveryFee: 20, rewardRedemptionId: null, setRewardRedemptionId: setRedemption,
  });
});

describe("LoyaltyCheckout", () => {
  it.each([
    ["loyalty off", { loyaltyEnabled: false }],
    ["signed out", { loggedIn: false }],
    ["empty cart", { subtotal: 0 }],
  ])("renders nothing and calls nothing when %s", async (_name, patch) => {
    Object.assign(ctx, patch);
    const { container } = render(<LoyaltyCheckout delivery />);
    await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
    expect(container).toBeEmptyDOMElement();
    expect(ctx.authFetch).not.toHaveBeenCalled();
  });

  it("shows estimated points and the upsell message from the server, debounced to one preview", async () => {
    previewBody = preview({ upsellNudge: { nudgeType: "SpendRatioBlock", additionalSpendNeeded: 10, extraPointsGain: 5, messageAr: "زوّد 10 جنيه واكسب 5 نقاط", messageEn: "x" } });
    render(<LoyaltyCheckout delivery />);
    expect(await screen.findByText("هتكسب حوالي 42 نقطة بالطلب ده")).toBeInTheDocument();
    expect(screen.getByText("زوّد 10 جنيه واكسب 5 نقاط")).toBeInTheDocument();
    expect(previews).toEqual([{ subTotal: 150, productDiscountAmount: 0, hasCouponApplied: false }]);
  });

  it("lets the customer pick an eligible voucher by redemption id (not reward id)", async () => {
    render(<LoyaltyCheckout delivery />);
    fireEvent.click(await screen.findByRole("radio"));
    expect(setRedemption).toHaveBeenCalledWith("v1");
  });

  it("disables an ineligible voucher and names the amount still needed", async () => {
    vouchers = [voucher({ minOrderSubTotal: 300 })];
    render(<LoyaltyCheckout delivery />);
    expect(await screen.findByRole("radio")).toBeDisabled();
    // 300 minimum against a 150 basket
    expect(screen.getByText("باقي 150 جنيه للحد الأدنى")).toBeInTheDocument();
  });

  it("drops the free item into the basket and applies its voucher in one tap", async () => {
    const addItem = vi.fn();
    const product = { id: "m9", price: 60, sizes: [{ id: "s9", label: "وسط" }] };
    Object.assign(ctx, { addItem, productById: () => product });
    vouchers = [voucher({ rewardType: "FreeMenuItem", menuItemId: "m9", itemSizeId: "s9" })];
    render(<LoyaltyCheckout delivery />);
    fireEvent.click(await screen.findByRole("button", { name: "أضف الصنف المجاني للسلة وطبّق" }));
    expect(addItem).toHaveBeenCalledWith("m9", { price: 60, size: "وسط" }, product);
    expect(setRedemption).toHaveBeenCalledWith("v1");
  });

  it("free delivery voucher is disabled for pickup", async () => {
    vouchers = [voucher({ rewardType: "FreeDeliveryVoucher" })];
    render(<LoyaltyCheckout delivery={false} />);
    expect(await screen.findByRole("radio")).toBeDisabled();
  });

  it("a coupon in the cart blocks vouchers when stacking is not allowed", async () => {
    Object.assign(ctx, { coupon: "SAVE10", couponDiscount: 10 });
    render(<LoyaltyCheckout delivery />);
    expect(await screen.findByRole("radio")).toBeDisabled();
    await waitFor(() => expect(previews[0]).toMatchObject({ hasCouponApplied: true, productDiscountAmount: 10 }));
  });

  it("drops a selected voucher that stopped being valid so it is never sent with the order", async () => {
    Object.assign(ctx, { rewardRedemptionId: "v1", coupon: "SAVE10", couponDiscount: 10 });
    render(<LoyaltyCheckout delivery />);
    await waitFor(() => expect(setRedemption).toHaveBeenCalledWith(null));
  });

  it("drops a selected voucher the server no longer lists", async () => {
    Object.assign(ctx, { rewardRedemptionId: "gone" });
    render(<LoyaltyCheckout delivery />);
    await waitFor(() => expect(setRedemption).toHaveBeenCalledWith(null));
  });

  it("survives a failing preview and a failing voucher list", async () => {
    ctx.authFetch = vi.fn(async () => new Response("boom", { status: 500 }));
    const { container } = render(<LoyaltyCheckout delivery />);
    await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
    expect(container.querySelector("[data-testid=loyalty-checkout]")).not.toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
  });
});
