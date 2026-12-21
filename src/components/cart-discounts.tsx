"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { BadgePercent, Ticket } from "lucide-react";
import { useApp } from "@/components/providers";
import { authTransport } from "@/lib/api";
import { formatPrice } from "@/lib/data";
import {
  checkVoucherEligibility,
  localized,
  loyaltyApi,
  loyaltyErrorMessage,
  type LoyaltyDashboard,
  type Redemption,
  type RewardCard,
} from "@/lib/loyalty";
import { idempotencyKey } from "@/lib/tenant-orders";

type DiscountSpec = Pick<
  Redemption,
  "rewardType" | "discountValue" | "maxDiscountAmount" | "titleAr" | "titleEn"
>;

// What a voucher or reward takes off, formatted with a leading minus for monetary discounts
function discountValueText(
  item: DiscountSpec,
  t: (text: string, vars?: Record<string, string | number>) => string,
  lang: "ar" | "en",
): string {
  if (item.rewardType === "FreeDeliveryVoucher") return t("توصيل مجاني");
  if (item.rewardType === "PercentageDiscountVoucher") {
    const percent = item.discountValue ?? 0;
    return item.maxDiscountAmount
      ? `-${percent}% (${t("بحد أقصى {amount} جنيه", { amount: formatPrice(item.maxDiscountAmount) })})`
      : `-${percent}%`;
  }
  if (item.rewardType === "FreeMenuItem") return localized(lang, item.titleAr, item.titleEn);
  return `-${formatPrice(item.discountValue ?? 0)} ${t("جنيه")}`;
}

function voucherValueText(
  item: DiscountSpec,
  t: (text: string, vars?: Record<string, string | number>) => string,
  lang: "ar" | "en",
): string {
  if (item.rewardType === "FreeDeliveryVoucher") return t("توصيل مجاني");
  if (item.rewardType === "PercentageDiscountVoucher") {
    const percent = item.discountValue ?? 0;
    return item.maxDiscountAmount
      ? `-${percent}% (${t("بحد أقصى {amount} جنيه", { amount: formatPrice(item.maxDiscountAmount) })})`
      : `-${percent}%`;
  }
  if (item.rewardType === "FreeMenuItem") return localized(lang, item.titleAr, item.titleEn);
  return t("خصم {amount} جنيه", { amount: formatPrice(item.discountValue ?? 0) });
}

function freeItemBlockedReason(
  reward: Pick<RewardCard, "rewardType" | "menuItemId" | "itemSizeId" | "minOrderSubTotal">,
  subtotal: number,
  cartItems: { menuItemId: string; itemSizeId: string | null }[],
  fulfilment: "delivery" | "pickup",
  deliveryFee: number,
  quoteSource: "server" | "local",
): "min-order" | "missing-item" | "delivery-only" | null {
  if (reward.minOrderSubTotal != null && subtotal < reward.minOrderSubTotal) {
    return "min-order";
  }
  if (reward.rewardType === "FreeMenuItem") {
    const present = cartItems.some(
      (item) =>
        item.menuItemId === reward.menuItemId &&
        (reward.itemSizeId == null || item.itemSizeId === reward.itemSizeId),
    );
    if (!present) return "missing-item";
  }
  if (
    reward.rewardType === "FreeDeliveryVoucher" &&
    (fulfilment !== "delivery" || (quoteSource === "server" && !(Number(deliveryFee) > 0)))
  ) {
    return "delivery-only";
  }
  return null;
}

// The cart's unified discount card: promo code, loyalty points redemption, and active discount status
export function CartDiscounts() {
  const {
    t,
    lang,
    lines,
    productById,
    fulfilment: mode,
    coupon,
    applyCoupon,
    clearCoupon,
    subtotal,
    loyaltyEnabled,
    loyaltyDashboard,
    loyaltyDashboardFailed,
    refreshLoyalty,
    loggedIn,
    sessionStatus,
    customer,
    authFetch,
    rewardRedemptionId,
    setRewardRedemptionId,
    checkoutTotals,
  } = useApp();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [vouchers, setVouchers] = useState<Redemption[]>([]);
  const [rewardsList, setRewardsList] = useState<RewardCard[]>([]);
  const [loyaltyError, setLoyaltyError] = useState("");
  const [redeeming, setRedeeming] = useState(false);

  const active = loyaltyEnabled && loggedIn;
  const sessionReady = authTransport() !== "live" || sessionStatus === "active";
  const fulfilment = mode === "delivery" ? "delivery" : "pickup";

  // The balance is the app's shared loyalty dashboard, not this page's own fetch:
  // one good load serves the profile, the hub and the cart alike.
  const dashboard = loyaltyDashboard;
  const dashboardFailed = loyaltyDashboardFailed;

  // Vouchers are the cart's own business: only this row lists claimed ones
  useEffect(() => {
    if (!active) {
      setVouchers([]);
      setRewardsList([]);
      setLoyaltyError("");
      return;
    }
    if (!sessionReady) return;
    let stale = false;
    loyaltyApi
      .redemptions(authFetch, "Available")
      .then((list) => {
        if (!stale) setVouchers(list);
      })
      .catch(() => {
        if (!stale) setVouchers([]);
      });
    return () => {
      stale = true;
    };
  }, [active, sessionReady, authFetch]);

  // Rewards come from the dashboard's own catalog, with the public catalog as fallback
  useEffect(() => {
    if (!active || !sessionReady) return;
    if (dashboard?.rewards && dashboard.rewards.length > 0) {
      setRewardsList(dashboard.rewards);
      return;
    }
    let stale = false;
    loyaltyApi
      .rewards(authFetch)
      .then((catalog) => {
        if (!stale) setRewardsList(catalog.items ?? []);
      })
      .catch(() => {
        if (!stale) setRewardsList([]);
      });
    return () => {
      stale = true;
    };
  }, [active, sessionReady, authFetch, dashboard]);

  const cartItems = useMemo(
    () =>
      lines.map((line) => ({
        menuItemId: line.productId,
        itemSizeId:
          productById(line.productId)?.sizes?.find((size) => size.label === line.size)?.id ?? null,
      })),
    [lines, productById],
  );

  // Sync voucher metadata into context when selected id matches a fetched redemption
  const selected = useMemo(
    () => vouchers.find((voucher) => voucher.id === rewardRedemptionId) ?? null,
    [vouchers, rewardRedemptionId],
  );

  // When delivery address isn't picked on /cart yet, allow FreeDeliveryVoucher (fee isn't quoted yet)
  const checkDeliveryFee =
    fulfilment === "delivery" && checkoutTotals.source === "local" && !(checkoutTotals.deliveryFee > 0)
      ? 1
      : checkoutTotals.deliveryFee;

  // Check already-claimed Available vouchers compatible with the basket (ignoring stacking until click so row stays visible)
  const usableVoucher = useMemo(
    () =>
      vouchers.find((voucher) => {
        const check = checkVoucherEligibility({
          voucher,
          cartSubTotal: subtotal,
          cartItems,
          fulfilment,
          deliveryFee: checkDeliveryFee,
          couponApplied: false,
          allowStackingWithCoupons: true,
        });
        return check.ok;
      }) ?? null,
    [vouchers, subtotal, cartItems, fulfilment, checkDeliveryFee],
  );

  // Rewards from dashboard (or catalog fallback) so customers can redeem points directly on /cart
  const availableRewards = useMemo(
    () => rewardsList.filter((reward) => !reward.isCustomerLimitReached),
    [rewardsList],
  );

  // The API's own balance, not a cached number: a reward the balance cannot cover
  // is never usable, whatever the catalog says about it.
  const balance = dashboard?.currentPointsBalance ?? null;
  // An unknown balance is never treated as affordable: a failed dashboard fetch
  // must not turn every reward back into a usable one.
  const shortfallOf = (reward: RewardCard) =>
    balance == null ? null : Math.max(0, reward.pointsCost - balance);
  const affordable = (reward: RewardCard) => balance != null && reward.pointsCost <= balance;

  const compatibleRewards = useMemo(
    () =>
      availableRewards.filter(
        (reward) =>
          affordable(reward) &&
          freeItemBlockedReason(
            reward,
            subtotal,
            cartItems,
            fulfilment,
            checkoutTotals.deliveryFee,
            checkoutTotals.source,
          ) === null,
      ),
    [availableRewards, subtotal, cartItems, fulfilment, checkoutTotals.deliveryFee, checkoutTotals.source, balance],
  );

  const unlockedReward = useMemo(
    () => compatibleRewards.find((reward) => affordable(reward)) ?? null,
    [compatibleRewards],
  );

  // Unlocked reward blocked by cart conditions (e.g. minOrderSubTotal) gets its own clear hint
  const blockedUnlockedReward = useMemo(() => {
    if (usableVoucher || unlockedReward) return null;
    return availableRewards.find((reward) => reward.isUnlocked && affordable(reward)) ?? null;
  }, [usableVoucher, unlockedReward, availableRewards]);

  const blockedUnlockedReason = useMemo(() => {
    if (!blockedUnlockedReward) return null;
    return freeItemBlockedReason(
      blockedUnlockedReward,
      subtotal,
      cartItems,
      fulfilment,
      checkoutTotals.deliveryFee,
      checkoutTotals.source,
    );
  }, [blockedUnlockedReward, subtotal, cartItems, fulfilment, checkoutTotals.deliveryFee, checkoutTotals.source]);

  const lockedReward = useMemo(() => {
    if (balance == null) return null;
    if (usableVoucher || unlockedReward || blockedUnlockedReward) return null;
    return compatibleRewards[0] ?? availableRewards[0] ?? null;
  }, [usableVoucher, unlockedReward, blockedUnlockedReward, compatibleRewards, availableRewards, balance]);

  const allowStacking = dashboard?.allowStackingWithCoupons ?? true;
  // A coupon on a program that forbids stacking leaves nothing to offer, and says why
  const blockedByCoupon = Boolean(coupon) && !allowStacking;

  // A coupon that forbids stacking takes the applied voucher off the order, so the
  // summary can never show both at once
  useEffect(() => {
    if (!active || !rewardRedemptionId || !coupon) return;
    if (dashboard && dashboard.allowStackingWithCoupons === false) setRewardRedemptionId(null);
  }, [active, coupon, dashboard, rewardRedemptionId, setRewardRedemptionId]);

  const applyCode = async () => {
    if (checking) return;
    setChecking(true);
    const result = await applyCoupon(code);
    setChecking(false);
    if (result.ok) {
      setCode("");
      setError("");
      setLoyaltyError("");
    } else {
      setError(result.message);
    }
  };

  const handleUseLoyalty = async () => {
    if (redeeming) return;
    setLoyaltyError("");
    // Without the live balance nothing can be redeemed safely
    if (balance == null) {
      setLoyaltyError(t("مش قادرين نتأكد من رصيد نقاطك دلوقتي، جرّب تحدّث الصفحة"));
      return;
    }

    if (usableVoucher) {
      const check = checkVoucherEligibility({
        voucher: usableVoucher,
        cartSubTotal: subtotal,
        cartItems,
        fulfilment,
        deliveryFee: checkDeliveryFee,
        couponApplied: Boolean(coupon),
        allowStackingWithCoupons: allowStacking,
      });
      if (!check.ok) {
        setLoyaltyError(check.reason);
        return;
      }
      setRewardRedemptionId(usableVoucher.id, usableVoucher);
      return;
    }

    if (unlockedReward) {
      // Never fire a redeem the balance cannot cover
      if (!affordable(unlockedReward)) {
        setLoyaltyError(
          t("رصيدك مش كافي للمكافأة دي، ناقصك {points} نقطة", { points: shortfallOf(unlockedReward) ?? 0 }),
        );
        return;
      }
      if (coupon && !allowStacking) {
        setLoyaltyError("اختار كود خصم أو قسيمة نقاط، مش الاتنين مع بعض");
        return;
      }
      setRedeeming(true);
      try {
        const res = await loyaltyApi.redeem(authFetch, unlockedReward.id, idempotencyKey());
        setVouchers((prev) => [
          res.redemption,
          ...prev.filter((item) => item.id !== res.redemption.id),
        ]);
        // Every surface reads the same source, so refresh it once after the spend
        await refreshLoyalty();
        setRewardRedemptionId(res.redemption.id, res.redemption);
      } catch (err) {
        setLoyaltyError(loyaltyErrorMessage(err));
      } finally {
        setRedeeming(false);
      }
    }
  };

  // A balance we could not load outranks every suggestion: an unknown balance must
  // never render as a normal offer with a dead button.
  const balanceUnknown = active && dashboardFailed;
  const suggestedSpec = balanceUnknown
    ? null
    : selected ?? usableVoucher ?? unlockedReward ?? blockedUnlockedReward ?? lockedReward;
  const isDisabled = Boolean(blockedUnlockedReward || lockedReward || balance == null);
  // Only a real redemption shows a points cost; a claimed voucher shows no points at all
  const rewardPointsCost = (unlockedReward ?? blockedUnlockedReward ?? lockedReward)?.pointsCost ?? 0;

  return (
    <section aria-label={t("كود الخصم والقسائم")}>
      <div className="card space-y-2.5 p-3.5 lg:p-4">
        {/* Row 1: Promo code input */}
        <div className="flex items-center gap-2 rounded-2xl border border-line/80 bg-cream-50/70 p-1.5 ps-3 transition focus-within:border-brand/45 focus-within:bg-white">
          <Ticket className="size-4 shrink-0 text-brand" />
          <input
            value={code}
            onChange={(event) => {
              setCode(event.target.value);
              setError("");
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") applyCode();
            }}
            placeholder={t("عندك كود خصم؟")}
            aria-label={t("كود الخصم")}
            className="h-9 min-w-0 flex-1 bg-transparent text-xs font-medium text-ink placeholder:text-muted outline-none"
          />
          <button
            type="button"
            onClick={applyCode}
            disabled={checking || !code.trim()}
            className="h-9 shrink-0 rounded-xl bg-brand-soft px-4 text-xs font-extrabold text-brand transition hover:bg-brand/15 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {checking ? t("جارٍ التحقق") : t("تطبيق")}
          </button>
        </div>

        {error ? (
          <p role="alert" className="px-1 text-[11px] font-semibold text-brand">
            {t(error)}
          </p>
        ) : null}

        {/* Row 2: Loyalty points exchange / voucher row (from real tenant loyalty API) */}
        {loyaltyEnabled && !loggedIn ? (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-gold/25 bg-gold/15 px-3.5 py-2.5">
            <p className="flex min-w-0 items-center gap-2 text-[12px] font-extrabold text-cocoa">
              <BadgePercent className="size-4 shrink-0 text-gold" />
              <span className="truncate">{t("سجّل دخولك لاستخدام نقاط الولاء")}</span>
            </p>
            <Link
              href="/login"
              className="shrink-0 rounded-xl bg-gold px-4 py-2 text-[11px] font-extrabold text-cocoa transition hover:opacity-90"
            >
              {t("تسجيل الدخول")}
            </Link>
          </div>
        ) : active && blockedByCoupon && !selected ? (
          <p className="rounded-2xl border border-gold/25 bg-cream-50 px-3.5 py-2.5 text-[12px] font-semibold text-muted">
            {t("ما ينفعش تستخدم نقاط مع كود خصم في نفس الطلب")}
          </p>
        ) : balanceUnknown ? (
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-line bg-cream-50 px-3.5 py-2.5 text-[12px] font-semibold text-muted">
            <span>{t("مش قادرين نجيب نقاطك دلوقتي، جرّب تحدّث الصفحة")}</span>
            <button
              type="button"
              onClick={() => void refreshLoyalty()}
              className="shrink-0 rounded-xl bg-white px-3 py-1.5 text-[11px] font-extrabold text-brand shadow-soft"
            >
              {t("جرّب تاني")}
            </button>
          </div>
        ) : active && !suggestedSpec && dashboard ? (
          <p className="rounded-2xl border border-line bg-cream-50 px-3.5 py-2.5 text-[12px] font-semibold text-muted">
            {dashboard.nextRewardProgress &&
            (dashboard.nextRewardProgress.targetTitleAr || dashboard.nextRewardProgress.targetTitleEn)
              ? t("رصيدك {balance} نقطة، فاضل {missing} عشان {target}", {
                  balance: dashboard.currentPointsBalance,
                  missing: Math.max(0, dashboard.nextRewardProgress.pointsRemaining),
                  target: localized(
                    lang,
                    dashboard.nextRewardProgress.targetTitleAr,
                    dashboard.nextRewardProgress.targetTitleEn,
                  ),
                })
              : t("رصيدك الحالي: {points} نقطة", {
                  points: dashboard.currentPointsBalance,
                })}
          </p>
        ) : active && suggestedSpec ? (
          <div>
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-gold/25 bg-gold/15 px-3.5 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="flex min-w-0 items-center gap-2 text-[12px] font-extrabold text-cocoa">
                  <BadgePercent className="size-4 shrink-0 text-gold" />
                  <span className="truncate">
                    {selected
                      ? // An applied voucher keeps the tenant's own title: it already
                        // reads as something he owns, with no points wording
                        `${localized(lang, selected.titleAr, selected.titleEn)}${
                          checkoutTotals.loyaltyDiscountAmount > 0
                            ? ` (-${formatPrice(checkoutTotals.loyaltyDiscountAmount)} ${t("جنيه")})`
                            : ""
                        }`
                      : usableVoucher
                        ? // A voucher he already claimed: its points were spent when he
                          // claimed it, so it must never read as if redeeming points now
                          t("عندك قسيمة: {value}", {
                            value: voucherValueText(usableVoucher, t, lang),
                          })
                        : t("استبدل {points} نقطة لخصم ({amount})", {
                            points: rewardPointsCost,
                            amount: discountValueText(suggestedSpec, t, lang),
                          })}
                  </span>
                </p>
                {blockedUnlockedReward && blockedUnlockedReason === "min-order" ? (
                  <p className="mt-0.5 ps-6 text-[10px] font-semibold text-muted">
                    {t("الحد الأدنى للطلب {amount} جنيه", {
                      amount: formatPrice(blockedUnlockedReward.minOrderSubTotal ?? 0),
                    })}
                  </p>
                ) : blockedUnlockedReward && blockedUnlockedReason === "missing-item" ? (
                  <p className="mt-0.5 ps-6 text-[10px] font-semibold text-muted">
                    {t("أضف الصنف المشمول للسلة أولاً")}
                  </p>
                ) : lockedReward && balance != null && (shortfallOf(lockedReward) ?? 0) > 0 ? (
                  <p className="mt-0.5 ps-6 text-[10px] font-semibold text-muted">
                    {t("رصيدك الحالي: {points} نقطة", { points: balance })}
                    {" · "}
                    {t("ناقصك {points} نقطة", { points: shortfallOf(lockedReward) ?? 0 })}
                  </p>
                ) : null}
              </div>
              {selected ? (
                <button
                  type="button"
                  onClick={() => {
                    setLoyaltyError("");
                    setRewardRedemptionId(null);
                  }}
                  className="shrink-0 rounded-xl bg-white px-4 py-2 text-[11px] font-extrabold text-ink shadow-soft transition hover:bg-cream-100"
                >
                  {t("إزالة")}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleUseLoyalty}
                  disabled={redeeming || isDisabled}
                  className={`shrink-0 rounded-xl px-4 py-2 text-[11px] font-extrabold transition ${
                    isDisabled
                      ? "cursor-not-allowed border border-line bg-cream-100 text-muted"
                      : "bg-gold text-cocoa hover:opacity-90"
                  }`}
                >
                  {redeeming
                    ? t("جاري الاستبدال…")
                    : usableVoucher && !unlockedReward
                      ? t("تطبيق القسيمة")
                      : t("استخدام")}
                </button>
              )}
            </div>
            {loyaltyError ? (
              <p role="alert" className="mt-1.5 px-1 text-[11px] font-semibold text-brand">
                {loyaltyError}
              </p>
            ) : null}
          </div>
        ) : null}

        {/* Row 3: Applied promo code row */}
        {coupon ? (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-brand/15 bg-brand-soft px-3.5 py-2.5">
            <p className="flex min-w-0 items-center gap-2 text-[12px] font-extrabold text-brand">
              <Ticket className="size-4 shrink-0" />
              <span className="truncate">
                {t("الكود {code} مطبق", { code: coupon })}
                {checkoutTotals.couponDiscountAmount > 0
                  ? ` (-${formatPrice(checkoutTotals.couponDiscountAmount)} ${t("جنيه")})`
                  : ""}
              </span>
            </p>
            <button
              type="button"
              onClick={() => clearCoupon()}
              aria-label={t("إزالة الكود")}
              className="shrink-0 rounded-xl bg-brand px-4 py-2 text-[11px] font-extrabold text-brand-contrast transition hover:bg-brand-dark"
            >
              {t("إزالة")}
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
