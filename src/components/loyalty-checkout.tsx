"use client";

import { Coins, Ticket } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/components/providers";
import {
  checkVoucherEligibility,
  loyaltyApi,
  localized,
  type CartPointsPreview,
  type Redemption,
} from "@/lib/loyalty";

// Cart points estimate, upsell nudge and the checkout voucher picker
export function LoyaltyCheckout({ delivery }: { delivery: boolean }) {
  const {
    authFetch, loyaltyEnabled, loggedIn, lang, t, subtotal, lines, productById, coupon, couponDiscount,
    deliveryFee, rewardRedemptionId, setRewardRedemptionId, loyaltyDashboard, loyaltyDashboardFailed,
  } = useApp();
  const [preview, setPreview] = useState<CartPointsPreview | null>(null);
  const [vouchers, setVouchers] = useState<Redemption[]>([]);
  // Production gates the voucher reconciliation on a loaded dashboard; the shared
  // source is that dashboard now, so the flag is derived from it rather than fetched.
  const allowStacking = loyaltyDashboard?.allowStackingWithCoupons === true;
  const dashboardLoaded = loyaltyDashboard !== null || loyaltyDashboardFailed;
  const active = loyaltyEnabled && loggedIn && subtotal > 0;

  // The estimate is debounced: typing in the cart must not fire a request per tap
  useEffect(() => {
    if (!active) return;
    let stale = false;
    const timer = setTimeout(() => {
      loyaltyApi
        .previewCart(authFetch, { subTotal: subtotal, productDiscountAmount: coupon ? couponDiscount : 0, hasCouponApplied: Boolean(coupon) })
        .then((data) => { if (!stale) setPreview(data); })
        .catch(() => { if (!stale) setPreview(null); });
    }, 400);
    return () => { stale = true; clearTimeout(timer); };
  }, [active, authFetch, subtotal, coupon, couponDiscount]);

  useEffect(() => {
    if (!active) return;
    let stale = false;
    loyaltyApi.redemptions(authFetch, "Available").then((list) => { if (!stale) setVouchers(list); }).catch(() => { if (!stale) setVouchers([]); });

    return () => { stale = true; };
  }, [active, authFetch]);

  const cartItems = useMemo(
    () => lines.map((line) => ({
      menuItemId: line.productId,
      itemSizeId: productById(line.productId)?.sizes?.find((size) => size.label === line.size)?.id ?? null,
    })),
    [lines, productById],
  );

  const checks = useMemo(
    () => vouchers.map((voucher) => ({
      voucher,
      result: checkVoucherEligibility({
        voucher,
        cartSubTotal: subtotal,
        cartItems,
        fulfilment: delivery ? "delivery" : "pickup",
        deliveryFee: delivery ? deliveryFee : 0,
        couponApplied: Boolean(coupon),
        allowStackingWithCoupons: allowStacking && !preview?.redemptionStackingBlockedByCoupon,
      }),
    })),
    [vouchers, subtotal, cartItems, delivery, deliveryFee, coupon, allowStacking, preview?.redemptionStackingBlockedByCoupon],
  );

  // A selected voucher that stopped being valid (coupon added, item removed) is dropped once dashboard stacking policy is known
  useEffect(() => {
    if (!rewardRedemptionId || !dashboardLoaded) return;
    const found = checks.find((entry) => entry.voucher.id === rewardRedemptionId);
    if (vouchers.length > 0 && (!found || !found.result.ok)) setRewardRedemptionId(null);
  }, [checks, vouchers.length, dashboardLoaded, rewardRedemptionId, setRewardRedemptionId]);

  if (!active) return null;

  return (
    <div className="mt-4 space-y-3 border-t border-line pt-4" data-testid="loyalty-checkout">
      {preview?.isLoyaltyEnabled && preview.estimatedPoints > 0 ? (
        <p className="flex items-center gap-2 text-xs font-bold text-brand">
          <Coins className="size-4" />
          {t("هتكسب حوالي {points} نقطة بالطلب ده", { points: preview.estimatedPoints })}
        </p>
      ) : null}
      {preview?.unlocksNextReward ? (
        <p className="text-[11px] font-bold text-success">
          {t("الطلب ده هيفتحلك: {title}", { title: localized(lang, preview.unlockedRewardTitleAr, preview.unlockedRewardTitleEn) })}
        </p>
      ) : null}
      {preview?.upsellNudge ? (
        <p className="rounded-xl bg-brand-soft px-3 py-2 text-[11px] font-semibold leading-5 text-brand">
          {localized(lang, preview.upsellNudge.messageAr, preview.upsellNudge.messageEn)}
        </p>
      ) : null}

      {checks.length > 0 ? (
        <fieldset>
          <legend className="flex items-center gap-2 text-xs font-extrabold"><Ticket className="size-4" />{t("استخدم قسيمة نقاط")}</legend>
          <div className="mt-2 space-y-2">
            {checks.map(({ voucher, result }) => (
              <label key={voucher.id} className={`flex items-start gap-2 rounded-xl border border-line px-3 py-2 text-start text-xs ${result.ok ? "" : "opacity-60"}`}>
                <input
                  type="radio"
                  name="loyalty-voucher"
                  checked={rewardRedemptionId === voucher.id}
                  disabled={!result.ok}
                  onChange={() => setRewardRedemptionId(voucher.id)}
                  className="mt-0.5"
                />
                <span>
                  <span className="font-bold">{localized(lang, voucher.titleAr, voucher.titleEn)}</span>
                  {!result.ok ? <span className="block text-[11px] text-muted">{t(result.reason)}</span> : null}
                </span>
              </label>
            ))}
            {rewardRedemptionId ? (
              <button type="button" onClick={() => setRewardRedemptionId(null)} className="text-[11px] font-bold text-brand">{t("إلغاء القسيمة")}</button>
            ) : null}
          </div>
        </fieldset>
      ) : null}
    </div>
  );
}
