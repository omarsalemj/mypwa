import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CartDiscounts } from "@/components/cart-discounts";
import { TenantApiError } from "@/lib/tenant-menu";

// The component reads everything from the app context; each test states the
// loyalty facts it wants and asserts the row the customer sees.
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

const reward = (over: Record<string, unknown> = {}) => ({
  id: "reward-1",
  titleAr: "خصم 40 جنيه",
  titleEn: "40 EGP off",
  descriptionAr: null,
  descriptionEn: null,
  imageUrl: null,
  rewardType: "FixedDiscountVoucher",
  pointsCost: 400,
  menuItemId: null,
  itemSizeId: null,
  discountValue: 40,
  maxDiscountAmount: null,
  minOrderSubTotal: null,
  redemptionValidityDays: 30,
  isUnlocked: true,
  isCustomerLimitReached: false,
  pointsNeeded: 0,
  progressPercentage: 100,
  ...over,
});

const dashboard = (over: Record<string, unknown> = {}) => ({
  isLoyaltyEnabled: true,
  programNameAr: "نقاطي",
  programNameEn: "My points",
  currencyValuePerPoint: 0.1,
  minPointsToRedeem: 200,
  allowStackingWithCoupons: true,
  currentPointsBalance: 450,
  currencyEquivalentAmount: 45,
  lifetimePointsEarned: 900,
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

const redemption = (over: Record<string, unknown> = {}) => ({
  id: "redemption-old",
  rewardId: "reward-1",
  titleAr: "قسيمة خصم 30 جنيه",
  titleEn: "30 EGP voucher",
  rewardType: "FixedDiscountVoucher",
  pointsSpent: 300,
  menuItemId: null,
  itemSizeId: null,
  discountValue: 30,
  maxDiscountAmount: null,
  minOrderSubTotal: null,
  status: "Available",
  expiresAtUtc: null,
  redeemedAtUtc: "2026-12-20T00:00:00Z",
  ...over,
});

const setRewardRedemptionId = vi.fn();
let redeemCalls: Array<{ path: string; key: string | null }> = [];

function loyaltyFetch(options: {
  dashboardBody?: unknown;
  vouchers?: unknown[];
  redeemBody?: unknown;
  redeemStatus?: number;
  dashboardRejects?: boolean;
  catalog?: unknown[];
}) {
  const fn = vi.fn(async (path: string, init?: RequestInit) => {
    if (path.includes("/loyalty/dashboard")) {
      if (options.dashboardRejects) throw new TenantApiError(500, { "Loyalty.Unavailable": "boom" });
      return json(options.dashboardBody);
    }
    if (path.includes("/loyalty/redemptions")) return json(options.vouchers ?? []);
    if (path.includes("/redeem")) {
      redeemCalls.push({ path, key: new Headers(init?.headers).get("Idempotency-Key") });
      if (options.redeemStatus && options.redeemStatus >= 400) {
        return new Response(
          JSON.stringify({ isSuccess: false, errors: { "Loyalty.InsufficientPoints": "no" } }),
          { status: options.redeemStatus, headers: { "Content-Type": "application/json" } },
        );
      }
      return json({
        redemption: redemption({ id: "redemption-new" }),
        remainingPointsBalance: 50,
      });
    }
    if (path.includes("/loyalty/rewards")) {
      return json({ items: options.catalog ?? [], nextCursor: null, hasMore: false });
    }
    return json({});
  });
  // The dashboard itself now comes from the app's shared source; carry its body there
  (fn as unknown as { dashboardBody?: unknown }).dashboardBody = options.dashboardBody;
  return fn;
}

function context(over: Record<string, unknown> = {}) {
  const carried = (over.authFetch as { dashboardBody?: unknown } | undefined)?.dashboardBody;
  Object.assign(ctx, {
    t: (text: string, vars?: Record<string, string | number>) =>
      Object.entries(vars ?? {}).reduce(
        (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
        text,
      ),
    lang: "ar",
    lines: [{ key: "k1", productId: "beef-burger", qty: 2, price: 120, size: "ساندوتش فقط" }],
    productById: () => undefined,
    fulfilment: "delivery",
    coupon: null,
    applyCoupon: vi.fn(async () => ({ ok: true })),
    clearCoupon: vi.fn(),
    subtotal: 360,
    loyaltyEnabled: true,
    loggedIn: true,
    sessionStatus: "active",
    customer: { customerId: "c1" },
    authFetch: loyaltyFetch({ dashboardBody: dashboard() }),
    loyaltyDashboard: carried === undefined ? dashboard() : carried,
    loyaltyDashboardFailed: false,
    refreshLoyalty: vi.fn(async () => {}),
    rewardRedemptionId: null,
    setRewardRedemptionId,
    checkoutTotals: {
      source: "server",
      deliveryFee: 20,
      couponDiscountAmount: 0,
      loyaltyDiscountAmount: 0,
    },
    ...over,
  });
}

beforeEach(() => {
  redeemCalls = [];
  setRewardRedemptionId.mockClear();
  context();
});

describe("CartDiscounts — using points from the cart", () => {
  it("offers the exchange when the balance covers the program's reward", async () => {
    render(<CartDiscounts />);
    expect(await screen.findByText(/استبدل 400 نقطة لخصم/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "استخدام" })).toBeInTheDocument();
  });

  it("never offers a reward the balance cannot cover, and names the shortfall", async () => {
    context({
      loyaltyDashboard: dashboard({
        currentPointsBalance: 340,
        rewards: [reward({ pointsCost: 600, pointsNeeded: 260, isUnlocked: true })],
      }),
    });
    render(<CartDiscounts />);

    expect(await screen.findByText(/رصيدك الحالي: 340 نقطة/)).toBeInTheDocument();
    expect(screen.getByText(/ناقصك 260 نقطة/)).toBeInTheDocument();
    const use = screen.getByRole("button", { name: "استخدام" });
    expect(use).toBeDisabled();
  });

  it("updates to the disabled shortfall row when the shared balance lands after the cart mounts", async () => {
    context({ loyaltyDashboard: null, loyaltyDashboardFailed: true });
    const { rerender } = render(<CartDiscounts />);
    expect(screen.queryByRole("button", { name: "استخدام" })).not.toBeInTheDocument();

    Object.assign(ctx, {
      loyaltyDashboard: dashboard({
        currentPointsBalance: 340,
        rewards: [reward({ pointsCost: 600, pointsNeeded: 260, isUnlocked: true })],
      }),
      loyaltyDashboardFailed: false,
    });
    rerender(<CartDiscounts />);

    expect(await screen.findByText(/ناقصك 260 نقطة/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "استخدام" })).toBeDisabled();
  });

  it("offers a retry when the shared balance is unknown", async () => {
    const refresh = vi.fn(async () => {});
    context({ loyaltyDashboard: null, loyaltyDashboardFailed: true, refreshLoyalty: refresh });
    const user = userEvent.setup();
    render(<CartDiscounts />);

    expect(await screen.findByText(/مش قادرين نجيب نقاطك دلوقتي/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "جرّب تاني" }));
    expect(refresh).toHaveBeenCalled();
  });

  it("treats an unknown balance as unusable instead of assuming it is enough", async () => {
    context({ loyaltyDashboard: null, loyaltyDashboardFailed: true });
    render(<CartDiscounts />);

    expect(await screen.findByText(/مش قادرين نجيب نقاطك دلوقتي/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "استخدام" })).not.toBeInTheDocument();
    expect(screen.queryByText(/استبدل 400 نقطة/)).not.toBeInTheDocument();
  });

  it("does not fire a redeem when the balance cannot cover it", async () => {
    const user = userEvent.setup();
    context({
      loyaltyDashboard: dashboard({
        currentPointsBalance: 340,
        rewards: [reward({ pointsCost: 600, pointsNeeded: 260, isUnlocked: true })],
      }),
    });
    render(<CartDiscounts />);

    const use = await screen.findByRole("button", { name: "استخدام" });
    await user.click(use);
    expect(redeemCalls).toHaveLength(0);
  });

  it("redeems the points with an Idempotency-Key and applies the new voucher", async () => {
    const user = userEvent.setup();
    render(<CartDiscounts />);

    await user.click(await screen.findByRole("button", { name: "استخدام" }));

    await waitFor(() => expect(redeemCalls).toHaveLength(1));
    expect(redeemCalls[0].path).toContain("/loyalty/rewards/reward-1/redeem");
    expect(redeemCalls[0].key).toBeTruthy();
    await waitFor(() => expect(setRewardRedemptionId).toHaveBeenCalledWith("redemption-new", expect.anything()));
  });

  it("shows the real gap instead of a dead offer when the balance is below the reward", async () => {
    context({
      authFetch: loyaltyFetch({
        dashboardBody: dashboard({
          currentPointsBalance: 120,
          rewards: [reward({ isUnlocked: false, pointsNeeded: 280 })],
        }),
      }),
    });
    render(<CartDiscounts />);

    expect(await screen.findByText(/رصيدك الحالي: 120 نقطة/)).toBeInTheDocument();
    expect(screen.getByText(/ناقصك 280 نقطة/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "استخدام" })).toBeDisabled();
  });

  it("asks a signed-out customer to sign in, with no redeem control", async () => {
    context({ loggedIn: false });
    render(<CartDiscounts />);

    expect(await screen.findByText("سجّل دخولك لاستخدام نقاط الولاء")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "تسجيل الدخول" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "استخدام" })).not.toBeInTheDocument();
  });

  it("does not offer points on top of a coupon when the program forbids stacking", async () => {
    context({
      coupon: "SAVE50",
      authFetch: loyaltyFetch({
        dashboardBody: dashboard({ allowStackingWithCoupons: false }),
      }),
    });
    render(<CartDiscounts />);

    expect(
      await screen.findByText("ما ينفعش تستخدم نقاط مع كود خصم في نفس الطلب"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/استبدل 400 نقطة لخصم/)).not.toBeInTheDocument();
  });

  it("takes the applied voucher off the order when a coupon forbids stacking", async () => {
    context({
      coupon: "SAVE50",
      rewardRedemptionId: "redemption-old",
      authFetch: loyaltyFetch({
        dashboardBody: dashboard({ allowStackingWithCoupons: false }),
        vouchers: [redemption()],
      }),
    });
    render(<CartDiscounts />);

    await waitFor(() => expect(setRewardRedemptionId).toHaveBeenCalledWith(null));
  });

  it("shows the claimed voucher with its discount and removes it on request", async () => {
    const user = userEvent.setup();
    context({
      rewardRedemptionId: "redemption-old",
      checkoutTotals: {
        source: "server",
        deliveryFee: 20,
        couponDiscountAmount: 0,
        loyaltyDiscountAmount: 30,
      },
      authFetch: loyaltyFetch({ dashboardBody: dashboard(), vouchers: [redemption()] }),
    });
    render(<CartDiscounts />);

    expect(await screen.findByText(/قسيمة خصم 30 جنيه/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "إزالة" }));
    expect(setRewardRedemptionId).toHaveBeenCalledWith(null);
  });

  it("keeps the row honest when the redemption call fails", async () => {
    const user = userEvent.setup();
    context({ authFetch: loyaltyFetch({ dashboardBody: dashboard(), redeemStatus: 422 }) });
    render(<CartDiscounts />);

    await user.click(await screen.findByRole("button", { name: "استخدام" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("رصيد نقاطك مش كفاية"),
    );
    expect(setRewardRedemptionId).not.toHaveBeenCalled();
  });

  it("shows the balance and the gap to the next reward when nothing is redeemable yet", async () => {
    context({
      authFetch: loyaltyFetch({
        dashboardBody: dashboard({
          currentPointsBalance: 415,
          rewards: [],
          nextRewardProgress: {
            targetTitleAr: "قهوة مجانية",
            targetTitleEn: "Free coffee",
            currentPoints: 415,
            targetPointsCost: 500,
            pointsRemaining: 85,
            progressPercentage: 83,
            allRewardsUnlocked: false,
          },
        }),
      }),
    });
    render(<CartDiscounts />);

    expect(
      await screen.findByText("رصيدك 415 نقطة، فاضل 85 عشان قهوة مجانية"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "استخدام" })).not.toBeInTheDocument();
  });

  it("says the points could not be loaded instead of hiding the row when the dashboard call fails", async () => {
    context({ loyaltyDashboard: null, loyaltyDashboardFailed: true });
    render(<CartDiscounts />);

    expect(
      await screen.findByText("مش قادرين نجيب نقاطك دلوقتي، جرّب تحدّث الصفحة"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "استخدام" })).not.toBeInTheDocument();
  });

  it("hides the points block entirely when the tenant has loyalty off", async () => {
    context({ loyaltyEnabled: false });
    render(<CartDiscounts />);
    await waitFor(() => expect(screen.queryByText(/نقطة/)).not.toBeInTheDocument());
  });
});
