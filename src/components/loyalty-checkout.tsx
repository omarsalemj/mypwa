"use client";

import { Coins, Ticket } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/components/providers";
import { useCartPointsPreview } from "@/hooks/use-cart-points-preview";
import { formatPrice } from "@/lib/data";
import { rewardDiscountText } from "@/lib/loyalty-copy";
import {
  checkVoucherEligibility,
  localized,
  loyaltyApi,
  type Redemption,
} from "@/lib/loyalty";

// Cart points estimate, upsell nudge and the checkout voucher picker.
// The chosen voucher lives in the app's own persisted state, so a reload on any
// checkout step keeps it and the server quote keeps pricing it.
export function LoyaltyCheckout({ delivery }: { delivery: boolean }) {
  const {
    authFetch, loyaltyEnabled, loggedIn, lang, t, subtotal, lines, productById, coupon, couponDiscount,
    deliveryFee, rewardRedemptionId, setRewardRedemptionId, loyaltyDashboard, loyaltyDashboardFailed, addItem,
  } = useApp();
  const preview = useCartPointsPreview();
  const [vouchers, setVouchers] = useState<Redemption[]>([]);
  const [listed, setListed] = useState(false);
  // Production gates the voucher reconciliation on a loaded dashboard; the shared
  // source is that dashboard now, so the flag is derived from it rather than fetched.
  const allowStacking = loyaltyDashboard?.allowStackingWithCoupons === true;
  const dashboardLoaded = loyaltyDashboard !== null || loyaltyDashboardFailed;
  const active = loyaltyEnabled && loggedIn && subtotal > 0;

  useEffect(() => {
    if (!active) {
      setVouchers([]);
      setListed(false);
      return;
    }
    let stale = false;
    loyaltyApi
      .redemptions(authFetch, "Available")
      .then((list) => {
        if (stale) return;
        setVouchers(list);
        setListed(true);
      })
      .catch(() => {
        if (stale) return;
        setVouchers([]);
        setListed(false);
      });

    return () => {
      stale = true;
    };
  }, [active, authFetch]);

  const cartItems = useMemo(
    () => lines.map((line) => ({
      menuItemId: line.productId,
      itemSizeId: productById(line.productId)?.sizes?.find((size) => size.label === line.size)?.id ?? null,
    })),
    [lines, productById],
  );

  // The free item a voucher names, resolved to the size label the cart stores
  const freeItemFor = (voucher: Redemption) => {
    const product = voucher.menuItemId ? productById(voucher.menuItemId) : undefined;
    if (!product) return null;
    const size = voucher.itemSizeId
      ? product.sizes?.find((entry) => entry.id === voucher.itemSizeId)?.label
      : undefined;
    if (voucher.itemSizeId && !size) return null;
    return { product, size };
  };

  // A free-item voucher whose item is not in the basket yet: the one thing the
  // customer can fix with a tap instead of hunting the menu
  const itemMissing = (voucher: Redemption) =>
    voucher.rewardType === "FreeMenuItem" &&
    !cartItems.some(
      (item) =>
        item.menuItemId === voucher.menuItemId &&
        (voucher.itemSizeId == null || item.itemSizeId === voucher.itemSizeId),
    );

  const addFreeItem = (voucher: Redemption) => {
    const free = freeItemFor(voucher);
    if (!free || !voucher.menuItemId) return;
    addItem(voucher.menuItemId, { price: free.product.price, size: free.size }, free.product);
    setRewardRedemptionId(voucher.id);
  };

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

  // A selected voucher that stopped being valid (coupon added, item removed) is
  // dropped once dashboard stacking policy is known; one the server no longer
  // lists is dropped as soon as the list itself is known.
  useEffect(() => {
    if (!rewardRedemptionId || !dashboardLoaded) return;
    const found = checks.find((entry) => entry.voucher.id === rewardRedemptionId);
    if (listed && (!found || !found.result.ok)) setRewardRedemptionId(null);
  }, [checks, listed, dashboardLoaded, rewardRedemptionId, setRewardRedemptionId]);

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
          <div className="flex items-center justify-between gap-2">
            <legend className="flex items-center gap-2 text-xs font-extrabold">
              <Ticket className="size-4" />
              {t("اختر قسيمة ولاء")}
            </legend>
            <span className="text-[10px] font-semibold text-muted">{t("محفوظة حتى مع Refresh")}</span>
          </div>
          <div className="mt-2 space-y-2">
            {checks.map(({ voucher, result }) => {
              const picked = rewardRedemptionId === voucher.id;
              return (
                <label
                  key={voucher.id}
                  className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-start text-xs ${
                    picked ? "border-brand bg-brand-soft/60" : "border-line"
                  } ${result.ok ? "" : "opacity-60"}`}
                >
                  <input
                    type="radio"
                    name="loyalty-voucher"
                    checked={picked}
                    disabled={!result.ok}
                    onChange={() => setRewardRedemptionId(voucher.id)}
                    className="mt-0.5"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate font-bold">{localized(lang, voucher.titleAr, voucher.titleEn)}</span>
                      <span className="shrink-0 text-[11px] font-extrabold text-success" dir="ltr">
                        {rewardDiscountText(voucher, t, lang)}
                      </span>
                    </span>
                    <span className="mt-0.5 block text-[11px] text-muted">
                      {result.ok
                        ? picked
                          ? t("مطبّقة على طلبك")
                          : t("متاحة للاستخدام")
                        : !result.ok && result.shortfall != null
                          ? t("باقي {amount} جنيه للحد الأدنى", { amount: formatPrice(result.shortfall) })
                          : t(result.reason)}
                    </span>
                    {!result.ok && !picked && itemMissing(voucher) && freeItemFor(voucher) ? (
                      <button
                        type="button"
                        onClick={() => addFreeItem(voucher)}
                        className="mt-1.5 inline-flex h-8 items-center rounded-full bg-brand-soft px-3 text-[11px] font-extrabold text-brand"
                      >
                        {t("أضف الصنف المجاني للسلة وطبّق")}
                      </button>
                    ) : null}
                  </span>
                </label>
              );
            })}
            {rewardRedemptionId ? (
              <button type="button" onClick={() => setRewardRedemptionId(null)} className="text-[11px] font-bold text-brand">
                {t("إلغاء القسيمة")}
              </button>
            ) : null}
          </div>
        </fieldset>
      ) : null}
    </div>
  );
}
