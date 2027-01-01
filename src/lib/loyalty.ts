// Customer loyalty client for the tenant API (/api/v1/loyalty/*)

import type { AuthFetch } from "@/lib/session";
import { TenantApiError, tenantRequest } from "@/lib/tenant-menu";

export type LoyaltyRewardType =
  | "FreeMenuItem"
  | "FixedDiscountVoucher"
  | "PercentageDiscountVoucher"
  | "FreeDeliveryVoucher";

export type RedemptionStatus = "Available" | "AppliedToOrder" | "Consumed" | "Refunded";
export type TransactionDirection = "Credit" | "Debit";
export type TransactionType =
  | "OrderEarned"
  | "SignupBonus"
  | "ReferralBonus"
  | "StreakMilestoneBonus"
  | "RewardRedeemed"
  | "RewardRefunded"
  | "PointsExpired"
  | "AdminAdjustment";

export const TRANSACTION_DIRECTIONS: readonly ("ALL" | TransactionDirection)[] = ["ALL", "Credit", "Debit"];
const REDEMPTION_STATUSES: readonly RedemptionStatus[] = ["Available", "AppliedToOrder", "Consumed", "Refunded"];
const TRANSACTION_TYPES: readonly ("ALL" | TransactionType)[] = [
  "ALL", "OrderEarned", "SignupBonus", "ReferralBonus", "StreakMilestoneBonus",
  "RewardRedeemed", "RewardRefunded", "PointsExpired", "AdminAdjustment",
];

export type RewardCard = {
  id: string;
  titleAr: string;
  titleEn: string;
  descriptionAr: string | null;
  descriptionEn: string | null;
  imageUrl: string | null;
  rewardType: LoyaltyRewardType;
  pointsCost: number;
  menuItemId: string | null;
  itemSizeId: string | null;
  discountValue: number | null;
  maxDiscountAmount: number | null;
  minOrderSubTotal: number | null;
  redemptionValidityDays: number | null;
  isUnlocked: boolean;
  isCustomerLimitReached: boolean;
  pointsNeeded: number;
  progressPercentage: number;
};

export type Redemption = {
  id: string;
  rewardId: string;
  titleAr: string;
  titleEn: string;
  rewardType: LoyaltyRewardType;
  pointsSpent: number;
  menuItemId: string | null;
  itemSizeId: string | null;
  discountValue: number | null;
  maxDiscountAmount: number | null;
  minOrderSubTotal: number | null;
  status: RedemptionStatus;
  expiresAtUtc: string | null;
  redeemedAtUtc: string;
};

export type LoyaltyTransaction = {
  id: string;
  direction: TransactionDirection;
  type: TransactionType;
  pointsDelta: number;
  balanceAfter: number;
  titleAr: string;
  titleEn: string;
  orderNumber: string | null;
  createdAtUtc: string;
  /** The tenant's own wall-clock stamp: render it as-is, never through Date. */
  createdAtLocal?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
};

type TierInfo = { code: string; nameAr: string; nameEn: string; minLifetimePoints: number; multiplier: number };

export type LoyaltyDashboard = {
  isLoyaltyEnabled: boolean;
  programNameAr: string;
  programNameEn: string;
  currencyValuePerPoint: number;
  minPointsToRedeem: number;
  allowStackingWithCoupons: boolean;
  currentPointsBalance: number;
  currencyEquivalentAmount: number;
  lifetimePointsEarned: number;
  availableVouchersCount: number;
  referralCode: string | null;
  pointsExpireAtUtc: string | null;
  tier: {
    currentTier: TierInfo | null;
    nextTier: TierInfo | null;
    pointsNeededForNextTier: number;
    progressPercentage: number;
    lifetimePointsEarned?: number;
  } | null;
  nextRewardProgress: {
    targetTitleAr: string | null;
    targetTitleEn: string | null;
    currentPoints: number;
    targetPointsCost: number;
    pointsRemaining: number;
    progressPercentage: number;
    allRewardsUnlocked: boolean;
  } | null;
  rewards: RewardCard[];
  howToEarnMethods: { code: string; titleAr: string; titleEn: string; descriptionAr: string; descriptionEn: string; pointsHighlight: number | null }[];
  streak: {
    isEnabled: boolean;
    currentStreakCount: number;
    currentBadgeNameAr: string | null;
    currentBadgeNameEn: string | null;
    longestStreakCount?: number | null;
    freezeShieldsCount?: number | null;
    currentMultiplier?: number | null;
    currentWindowDeadlineUtc?: string | null;
    nextMilestone: {
      requiredStreak: number;
      ordersRemaining: number;
      bonusPoints: number;
      /** Sent once the API exposes the milestone's shield; absent today. */
      grantFreezeShield?: boolean | null;
    } | null;
  } | null;
  recentTransactions: LoyaltyTransaction[];
};

export type RewardsPage = {
  isLoyaltyEnabled: boolean;
  currentPointsBalance: number;
  minPointsToRedeem: number;
  items: RewardCard[];
  nextCursor: string | null;
  hasMore: boolean;
};

export type TransactionsPage = {
  isLoyaltyEnabled: boolean;
  currentPointsBalance: number;
  items: LoyaltyTransaction[];
  nextCursor: string | null;
  hasMore: boolean;
};

export type CartPointsPreview = {
  isLoyaltyEnabled: boolean;
  redemptionStackingBlockedByCoupon: boolean;
  estimatedPoints: number;
  currentPointsBalance: number;
  projectedPointsBalance: number;
  unlocksNextReward: boolean;
  unlockedRewardTitleAr: string | null;
  unlockedRewardTitleEn: string | null;
  upsellNudge: {
    nudgeType: "PriceRangeBracket" | "SpendRatioBlock";
    additionalSpendNeeded: number;
    extraPointsGain: number;
    messageAr: string;
    messageEn: string;
  } | null;
};

export type RedeemResult = { redemption: Redemption; remainingPointsBalance: number };

const PAGE_SIZE_MAX = 50;

function pageSize(value: number | undefined): number {
  const n = Math.floor(Number(value ?? 20));
  return Number.isFinite(n) ? Math.min(Math.max(n, 1), PAGE_SIZE_MAX) : 20;
}

export const loyaltyApi = {
  // 204 No Content means the tenant answered without a program body: treat it as
  // "not available yet" so the caller shows the unknown-balance state and retries,
  // instead of surfacing it as a hard failure.
  dashboard: async (authFetch: AuthFetch) => {
    try {
      return await tenantRequest<LoyaltyDashboard>("/api/v1/loyalty/dashboard", undefined, authFetch);
    } catch (error) {
      if (error instanceof TenantApiError && error.status === 204) return null;
      throw error;
    }
  },

  rewards: (authFetch: AuthFetch, cursor?: string | null, size?: number) => {
    const params = new URLSearchParams({ pageSize: String(pageSize(size)) });
    if (cursor) params.set("cursor", cursor);
    return tenantRequest<RewardsPage>(`/api/v1/loyalty/rewards?${params}`, undefined, authFetch);
  },

  previewCart: (
    authFetch: AuthFetch,
    body: { subTotal: number; productDiscountAmount?: number; hasCouponApplied?: boolean },
  ) =>
    tenantRequest<CartPointsPreview>(
      "/api/v1/loyalty/preview-cart-points",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subTotal: Math.max(0, Number(body.subTotal) || 0),
          productDiscountAmount: Math.max(0, Number(body.productDiscountAmount) || 0),
          hasCouponApplied: body.hasCouponApplied === true,
        }),
      },
      authFetch,
    ),

  // One idempotency key per user intent: pass the same key when retrying the same tap
  redeem: (authFetch: AuthFetch, rewardId: string, idempotencyKey: string) => {
    if (!idempotencyKey || idempotencyKey.length > 128) throw new Error("loyalty:bad-idempotency-key");
    return tenantRequest<RedeemResult>(
      `/api/v1/loyalty/rewards/${encodeURIComponent(rewardId)}/redeem`,
      { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey }, body: "{}" },
      authFetch,
    );
  },

  redemptions: (authFetch: AuthFetch, status?: RedemptionStatus) => {
    if (status && !REDEMPTION_STATUSES.includes(status)) throw new Error("loyalty:bad-status");
    return tenantRequest<Redemption[]>(
      `/api/v1/loyalty/redemptions${status ? `?status=${status}` : ""}`,
      undefined,
      authFetch,
    ).then((list) => list ?? []);
  },

  transactions: (
    authFetch: AuthFetch,
    params: { cursor?: string | null; pageSize?: number; direction?: "ALL" | TransactionDirection; type?: "ALL" | TransactionType } = {},
  ) => {
    const direction = params.direction ?? "ALL";
    const type = params.type ?? "ALL";
    if (!TRANSACTION_DIRECTIONS.includes(direction) || !TRANSACTION_TYPES.includes(type)) {
      throw new Error("loyalty:bad-filter");
    }
    const query = new URLSearchParams({ pageSize: String(pageSize(params.pageSize)), direction, type });
    if (params.cursor) query.set("cursor", params.cursor);
    return tenantRequest<TransactionsPage>(`/api/v1/loyalty/transactions?${query}`, undefined, authFetch);
  },
};

// The server's error key (Loyalty.X) the customer-facing message hangs on
export function loyaltyErrorKey(error: unknown): string | null {
  if (!(error instanceof TenantApiError)) return null;
  const key = Object.keys(error.errors ?? {}).find((k) => k.startsWith("Loyalty.") || k.startsWith("Idempotency."));
  return key ?? null;
}

const ERROR_MESSAGES: Record<string, string> = {
  "Loyalty.ProgramDisabled": "برنامج النقاط اتوقف دلوقتي",
  "Loyalty.RewardNotFound": "المكافأة دي مش متاحة تاني",
  "Loyalty.RewardInactive": "المكافأة دي مش متاحة تاني",
  "Loyalty.InsufficientPoints": "رصيد نقاطك مش كفاية للمكافأة دي",
  "Loyalty.MinPointsToRedeemNotReached": "لازم توصل للحد الأدنى من النقاط عشان تبدأ تستبدل",
  "Loyalty.RewardCustomerLimitReached": "وصلت للحد الأقصى لاستبدال المكافأة دي",
  "Loyalty.RedemptionNotAvailable": "القسيمة دي اتستخدمت قبل كده",
  "Loyalty.RedemptionExpired": "القسيمة دي انتهت صلاحيتها",
  "Loyalty.CouponStackingNotAllowed": "اختار كود خصم أو قسيمة نقاط، مش الاتنين مع بعض",
  "Loyalty.RewardMinOrderNotMet": "الطلب أقل من الحد الأدنى للقسيمة دي",
  "Loyalty.RewardTargetItemNotInOrder": "الصنف المجاني مش موجود في السلة",
  "Loyalty.FreeDeliveryRequiresDeliveryOrder": "قسيمة التوصيل المجاني للتوصيل بس، وبرسوم توصيل",
  "Idempotency.InProgress": "الطلب لسه بيتنفذ، استنى لحظة",
};

// Arabic source text for a failed loyalty call; never the raw server string
export function loyaltyErrorMessage(error: unknown): string {
  const key = loyaltyErrorKey(error);
  if (key && ERROR_MESSAGES[key]) return ERROR_MESSAGES[key];
  return "حصلت مشكلة في النقاط، جرّب تاني";
}

export type VoucherCheckInput = {
  voucher: Redemption;
  cartSubTotal: number;
  /** Menu item / size ids currently in the basket. */
  cartItems: { menuItemId: string; itemSizeId: string | null }[];
  fulfilment: "delivery" | "pickup";
  deliveryFee: number | null;
  couponApplied: boolean;
  allowStackingWithCoupons: boolean;
  now?: number;
};

export type VoucherCheck =
  | { ok: true }
  /** shortfall: how much more the basket needs before a minimum-order voucher applies */
  | { ok: false; reason: string; code: string; shortfall?: number };

/** The guide's §4.4 pre-flight checklist, in the same order. */
export function checkVoucherEligibility(input: VoucherCheckInput): VoucherCheck {
  const { voucher } = input;
  const now = input.now ?? Date.now();
  if (voucher.status !== "Available") return { ok: false, code: "Loyalty.RedemptionNotAvailable", reason: ERROR_MESSAGES["Loyalty.RedemptionNotAvailable"] };
  if (voucher.expiresAtUtc) {
    const expires = Date.parse(voucher.expiresAtUtc);
    if (!Number.isFinite(expires) || expires <= now) return { ok: false, code: "Loyalty.RedemptionExpired", reason: ERROR_MESSAGES["Loyalty.RedemptionExpired"] };
  }
  if (input.couponApplied && !input.allowStackingWithCoupons) {
    return { ok: false, code: "Loyalty.CouponStackingNotAllowed", reason: ERROR_MESSAGES["Loyalty.CouponStackingNotAllowed"] };
  }
  if (voucher.minOrderSubTotal != null && input.cartSubTotal < voucher.minOrderSubTotal) {
    return {
      ok: false,
      code: "Loyalty.RewardMinOrderNotMet",
      reason: ERROR_MESSAGES["Loyalty.RewardMinOrderNotMet"],
      shortfall: voucher.minOrderSubTotal - input.cartSubTotal,
    };
  }
  if (voucher.rewardType === "FreeMenuItem") {
    const present = input.cartItems.some(
      (item) => item.menuItemId === voucher.menuItemId && (voucher.itemSizeId == null || item.itemSizeId === voucher.itemSizeId),
    );
    if (!present) return { ok: false, code: "Loyalty.RewardTargetItemNotInOrder", reason: ERROR_MESSAGES["Loyalty.RewardTargetItemNotInOrder"] };
  }
  if (voucher.rewardType === "FreeDeliveryVoucher" && (input.fulfilment !== "delivery" || !(Number(input.deliveryFee) > 0))) {
    return { ok: false, code: "Loyalty.FreeDeliveryRequiresDeliveryOrder", reason: ERROR_MESSAGES["Loyalty.FreeDeliveryRequiresDeliveryOrder"] };
  }
  return { ok: true };
}

/** Language pick with fallback to the other language, then empty. */
export function localized(lang: "ar" | "en", ar: string | null | undefined, en: string | null | undefined): string {
  return ((lang === "ar" ? ar : en) || en || ar || "").trim();
}

/** Only an https image may be rendered from server data. */
export function safeImageUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export { normalizeReferralCode } from "@/lib/referral";
