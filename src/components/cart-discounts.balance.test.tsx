import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CartDiscounts } from "@/components/cart-discounts";

const ctx: Record<string, unknown> = {};
vi.mock("@/components/providers", async (original) => ({
  ...(await original<typeof import("@/components/providers")>()),
  useApp: () => ctx,
}));

const json = (data: unknown) =>
  new Response(JSON.stringify({ statusCode: 200, isSuccess: true, data, errors: null }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

// The shape the tenant returns for a reward he cannot afford yet
const reward = (over: Record<string, unknown> = {}) => ({
  id: "reward-600",
  titleAr: "خصم 1",
  titleEn: "1 EGP off",
  descriptionAr: null,
  descriptionEn: null,
  imageUrl: null,
  rewardType: "FixedDiscountVoucher",
  pointsCost: 600,
  menuItemId: null,
  itemSizeId: null,
  discountValue: 3,
  maxDiscountAmount: null,
  minOrderSubTotal: null,
  redemptionValidityDays: 30,
  isUnlocked: false,
  isCustomerLimitReached: false,
  pointsNeeded: 260,
  progressPercentage: 56,
  ...over,
});

const dashboard = (over: Record<string, unknown> = {}) => ({
  isLoyaltyEnabled: true,
  programNameAr: "برنامج الولاء",
  programNameEn: "Loyalty Program",
  currencyValuePerPoint: 0.1,
  minPointsToRedeem: 200,
  allowStackingWithCoupons: true,
  currentPointsBalance: 340,
  currencyEquivalentAmount: 34,
  lifetimePointsEarned: 340,
  availableVouchersCount: 0,
  referralCode: null,
  pointsExpireAtUtc: null,
  tier: null,
  nextRewardProgress: null,
  rewards: [reward()],
  howToEarnMethods: [],
  streak: null,
  recentTransactions: [],
  ...over,
});

const redeem = vi.fn(async () => json({ redemption: { id: "r-new" }, remainingPointsBalance: 40 }));

function context(over: Record<string, unknown> = {}) {
  Object.assign(ctx, {
    t: (text: string, vars?: Record<string, string | number>) =>
      Object.entries(vars ?? {}).reduce((out, [key, value]) => out.replaceAll(`{${key}}`, String(value)), text),
    lang: "ar",
    lines: [{ key: "k1", productId: "beef-burger", qty: 2, price: 120, size: "ساندوتش فقط" }],
    productById: () => undefined,
    fulfilment: "delivery",
    coupon: null,
    applyCoupon: vi.fn(async () => ({ ok: true })),
    clearCoupon: vi.fn(),
    subtotal: 360,
    loyaltyEnabled: true,
    loyaltyDashboard: dashboard(),
    loyaltyDashboardFailed: false,
    refreshLoyalty: vi.fn(async () => {}),
    loggedIn: true,
    sessionStatus: "active",
    customer: { customerId: "c1" },
    authFetch: vi.fn(async (path: string) => {
      if (path.includes("/redeem")) return redeem();
      if (path.includes("/loyalty/redemptions")) return json([]);
      if (path.includes("/loyalty/rewards")) return json({ items: [reward()], hasMore: false, nextCursor: null });
      return json({});
    }),
    rewardRedemptionId: null,
    setRewardRedemptionId: vi.fn(),
    checkoutTotals: { source: "server", deliveryFee: 20, couponDiscountAmount: 0, loyaltyDiscountAmount: 0 },
    ...over,
  });
}

beforeEach(() => {
  redeem.mockClear();
  context();
});

describe("CartDiscounts at 340 points against a 600-point reward", () => {
  it("offers nothing usable: no redeem control, and the gap is named", async () => {
    render(<CartDiscounts />);

    expect(await screen.findByText(/ناقصك 260 نقطة/)).toBeInTheDocument();
    const use = screen.queryByRole("button", { name: "استخدام" });
    if (use) expect(use).toBeDisabled();
  });

  it("never fires a redeem when the disabled control is clicked", async () => {
    const user = userEvent.setup();
    render(<CartDiscounts />);
    await screen.findByText(/ناقصك 260 نقطة/);

    const use = screen.queryByRole("button", { name: "استخدام" });
    if (use) await user.click(use);
    expect(redeem).not.toHaveBeenCalled();
  });

  it("stays unusable even when the catalog marks the reward unlocked", async () => {
    context({ loyaltyDashboard: dashboard({ rewards: [reward({ isUnlocked: true, pointsNeeded: 0 })] }) });
    render(<CartDiscounts />);

    expect(await screen.findByText(/ناقصك 260 نقطة/)).toBeInTheDocument();
    const use = screen.queryByRole("button", { name: "استخدام" });
    if (use) expect(use).toBeDisabled();
  });

  it("becomes usable the moment the balance covers it", async () => {
    context({ loyaltyDashboard: dashboard({ currentPointsBalance: 700 }) });
    render(<CartDiscounts />);

    const use = await screen.findByRole("button", { name: "استخدام" });
    expect(use).toBeEnabled();
    expect(screen.queryByText(/ناقصك/)).not.toBeInTheDocument();
  });

  it("does not let a stale selected id keep the row live", async () => {
    context({ rewardRedemptionId: "gone-voucher" });
    render(<CartDiscounts />);

    await waitFor(() => expect(screen.getByText(/ناقصك 260 نقطة/)).toBeInTheDocument());
    const use = screen.queryByRole("button", { name: "استخدام" });
    if (use) expect(use).toBeDisabled();
  });
});

// His real state on 21 Dec: 340 points, the 600-point reward still locked, and one
// voucher already claimed (600 points spent at 03:09) worth 3 EGP
const claimedVoucher = {
  id: "01a29625-b4fd-7ea2-b6b1-b825667354dc",
  rewardId: "01a29503-def1-7e34-a51d-b6d370faf707",
  titleAr: "خصم 1",
  titleEn: "discount 1",
  rewardType: "FixedDiscountVoucher" as const,
  pointsSpent: 600,
  menuItemId: null,
  itemSizeId: null,
  discountValue: 3,
  maxDiscountAmount: null,
  minOrderSubTotal: null,
  status: "Available" as const,
  expiresAtUtc: "2027-01-20T03:09:00+00:00",
  redeemedAtUtc: "2026-12-21T03:09:00+00:00",
};

function withClaimedVoucher(over: Record<string, unknown> = {}) {
  context({
    loyaltyDashboard: dashboard({ availableVouchersCount: 1 }),
    authFetch: vi.fn(async (path: string) => {
      if (path.includes("/redeem")) return redeem();
      if (path.includes("/loyalty/redemptions")) return json([claimedVoucher]);
      if (path.includes("/loyalty/rewards")) return json({ items: [reward()], hasMore: false, nextCursor: null });
      return json({});
    }),
    ...over,
  });
}

describe("a claimed voucher at 340 points", () => {
  it("reads as an owned voucher, never as a new redemption of points", async () => {
    withClaimedVoucher();
    render(<CartDiscounts />);

    expect(await screen.findByText(/عندك قسيمة: خصم 3 جنيه/)).toBeInTheDocument();
    expect(screen.queryByText(/استبدل 600 نقطة/)).not.toBeInTheDocument();
    expect(screen.queryByText(/600/)).not.toBeInTheDocument();
    expect(screen.queryByText(/ناقصك/)).not.toBeInTheDocument();
  });

  it("applies the owned voucher without calling redeem", async () => {
    const setRewardRedemptionId = vi.fn();
    withClaimedVoucher({ setRewardRedemptionId });
    const user = userEvent.setup();
    render(<CartDiscounts />);

    const apply = await screen.findByRole("button", { name: "تطبيق القسيمة" });
    expect(apply).toBeEnabled();
    await user.click(apply);

    expect(redeem).not.toHaveBeenCalled();
    expect(setRewardRedemptionId).toHaveBeenCalledWith(claimedVoucher.id, claimedVoucher);
  });

  it("shows the applied state with no points wording either", async () => {
    withClaimedVoucher({ rewardRedemptionId: claimedVoucher.id });
    render(<CartDiscounts />);

    expect(await screen.findByText(/خصم 1/)).toBeInTheDocument();
    expect(screen.queryByText(/نقطة/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "إزالة" })).toBeInTheDocument();
  });
});
