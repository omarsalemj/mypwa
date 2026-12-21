"use client";

import Image from "next/image";
import { bypassImageOptimizer } from "@/lib/tenant-menu";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { ArrowLeft, Star, Tag } from "lucide-react";
import { useApp } from "@/components/providers";
import { itemsLabel } from "@/lib/plural";
import { formatPrice } from "@/lib/data";
import { LoyaltyCheckout } from "@/components/loyalty-checkout";

// The checkout summary: every line is the server's own waterfall (checkoutTotals)
export function CartSummary({
  ctaLabel,
  ctaAmount,
  ctaHref,
  onCta,
  ctaDisabled: ctaDisabledProp = false,
  showCta = true,
  showItems = false,
  delivery = true,
  showCoupon = true,
  showLoyalty = true,
  note,
  children,
  className = "",
}: {
  ctaLabel: string;
  /** The same total the summary shows, on the button that commits it */
  ctaAmount?: number;
  ctaHref?: string;
  onCta?: () => void;
  ctaDisabled?: boolean;
  showCta?: boolean;
  showItems?: boolean;
  delivery?: boolean;
  /** The cart screen renders its own discount rows above the summary. */
  showCoupon?: boolean;
  showLoyalty?: boolean;
  note?: string;
  children?: ReactNode;
  className?: string;
}) {
  const {
    lines,
    count,
    t,
    coupon,
    applyCoupon,
    orderNote,
    productById,
    checkoutTotals,
    quoteLoading,
  } = useApp();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  // A line the selected branch does not sell blocks the next step until the // customer
  const hasUnavailable = lines.some((line) => productById(line.productId)?.isAvailable === false);
  const ctaDisabled = ctaDisabledProp || hasUnavailable;

  const fee = delivery ? checkoutTotals.deliveryFee : 0;
  const total = checkoutTotals.total;
  // The button carries the amount it commits, taken from the same server total
  const ctaButtonLabel =
    typeof ctaAmount === "number" ? `${t(ctaLabel)} · ${formatPrice(ctaAmount)} ${t("جـ")}` : t(ctaLabel);
  const pointsEarned = checkoutTotals.estimatedLoyaltyPoints;

  const [checking, setChecking] = useState(false);
  const applyCode = async () => {
    if (checking) return;
    setChecking(true);
    const result = await applyCoupon(code);
    setChecking(false);
    if (result.ok) {
      setCode("");
      setError("");
    } else {
      setError(result.message);
    }
  };

  const ctaClasses = `motion-press mt-4 flex h-14 w-full items-center justify-center gap-2 rounded-full text-base font-extrabold transition ${
    ctaDisabled
      ? "cursor-not-allowed bg-line text-muted"
      : "bg-brand text-brand-contrast shadow-[0_16px_30px_-18px_color-mix(in_srgb,var(--color-brand)_90%,transparent)] hover:bg-brand-dark"
  }`;

  return (
    <div className={`card p-5 ${className}`}>
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-extrabold">{t("ملخص الطلب")}</h2>
        <span className="text-[11px] text-muted">{itemsLabel(count, t)}</span>
      </div>

      {showItems ? (
        <ul className="mt-4 space-y-3.5">
          {lines.map((line) => {
            const product = productById(line.productId);
            if (!product) return null;
            return (
              <li key={line.key} className="flex items-center gap-3">
                <div className="relative size-14 shrink-0 overflow-hidden rounded-xl bg-peach">
                  <Image src={product.image} unoptimized={bypassImageOptimizer(product.image)} alt={t(product.name)} fill sizes="56px" className="object-cover" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">{t(product.name)}</p>
                  <p className="text-[11px] text-muted">{t("الكمية: {qty}", { qty: line.qty })}</p>
                </div>
                <span className="whitespace-nowrap text-sm font-extrabold text-brand">
                  {formatPrice(line.price * line.qty)} {t("جنيه")}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}

      {orderNote ? (
        <p className="mt-3 rounded-xl bg-cream-50 px-3 py-2 text-[11px] leading-5 text-muted">
          <span className="font-bold text-ink">{t("ملاحظات على الطلب")}: </span>
          {orderNote}
        </p>
      ) : null}

      {children}

      {showCoupon ? (
        <div className="mt-4">
          <p className="text-xs font-bold">{t("عندك كود خصم؟")}</p>
          <div className="mt-2 flex gap-2">
            <div className="relative flex-1">
              <Tag className="absolute end-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
              <input
                value={code}
                onChange={(event) => {
                  setCode(event.target.value);
                  setError("");
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") applyCode();
                }}
                placeholder={t("أدخل كود الخصم")}
                aria-label={t("كود الخصم")}
                className="h-11 w-full rounded-xl border border-line bg-cream-50 pe-9 ps-3 text-xs outline-none transition focus:border-brand/50"
              />
            </div>
            <button
              type="button"
              onClick={applyCode}
              disabled={checking}
              className="h-11 rounded-xl bg-brand-soft px-4 text-xs font-bold text-brand transition hover:bg-brand/15"
            >
              {checking ? t("جارٍ التحقق") : t("تطبيق")}
            </button>
          </div>
          {error ? <p className="mt-1.5 text-[11px] font-semibold text-brand">{t(error)}</p> : null}
          {coupon ? (
            <p className="motion-fade mt-1.5 text-[11px] font-semibold text-success">
              {t("تم تطبيق كود {code} — خصم {amount} جنيه", { code: coupon, amount: formatPrice(checkoutTotals.couponDiscountAmount) })}
            </p>
          ) : null}
        </div>
      ) : null}

      {showLoyalty ? <LoyaltyCheckout delivery={delivery} /> : null}

      <dl className="mt-5 space-y-3.5 border-t border-line pt-5 text-sm">
        <div className="flex items-center justify-between gap-4">
          <dt className="text-muted">{t("المجموع الفرعي ({items})", { items: itemsLabel(count, t) })}</dt>
          <dd className="font-bold">{formatPrice(checkoutTotals.originalSubTotal)} {t("جنيه")}</dd>
        </div>
        {checkoutTotals.offerDiscountAmount > 0 ? (
          <div className="flex items-center justify-between gap-4 text-success">
            <dt>{t("خصم العروض")}</dt>
            <dd className="font-bold">- {formatPrice(checkoutTotals.offerDiscountAmount)} {t("جنيه")}</dd>
          </div>
        ) : null}
        {checkoutTotals.couponDiscountAmount > 0 ? (
          <div className="flex items-center justify-between gap-4 text-success">
            <dt>{t("خصم الكوبون ({code})", { code: checkoutTotals.appliedCoupon?.code ?? coupon ?? "" })}</dt>
            <dd className="font-bold">- {formatPrice(checkoutTotals.couponDiscountAmount)} {t("جنيه")}</dd>
          </div>
        ) : null}
        {checkoutTotals.loyaltyDiscountAmount > 0 ? (
          <div className="flex items-center justify-between gap-4 text-success">
            <dt>
              {checkoutTotals.appliedLoyaltyReward?.pointsSpent
                ? t("خصم نقاط الولاء ({points} نقطة)", { points: checkoutTotals.appliedLoyaltyReward.pointsSpent })
                : t("قسيمة النقاط")}
            </dt>
            <dd className="font-bold">- {formatPrice(checkoutTotals.loyaltyDiscountAmount)} {t("جنيه")}</dd>
          </div>
        ) : null}
        {checkoutTotals.vatAmount && checkoutTotals.vatAmount > 0 ? (
          <div className="flex items-center justify-between gap-4">
            <dt className="text-muted">{t("الضريبة")}</dt>
            <dd className="font-bold">{formatPrice(checkoutTotals.vatAmount)} {t("جنيه")}</dd>
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-4">
          <dt className="text-muted">{t("رسوم التوصيل")}</dt>
          <dd className="font-bold">
            {delivery ? `${formatPrice(fee)} ${t("جنيه")}` : t("استلام من الفرع")}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-4 border-t border-line pt-4">
          <dt className="text-base font-extrabold">{t("الإجمالي")}</dt>
          <dd className="text-2xl font-extrabold text-brand">
            {formatPrice(total)} <span className="text-xs font-bold">{t("جنيه")}</span>
          </dd>
        </div>
      </dl>

      {checkoutTotals.totalSavingsAmount > 0 || pointsEarned > 0 ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-brand-soft/65 px-4 py-3">
          {checkoutTotals.totalSavingsAmount > 0 ? (
            <p className="text-[12px] font-extrabold text-ink">
              {t("وفّرت {amount} جنيه", { amount: formatPrice(checkoutTotals.totalSavingsAmount) })}
            </p>
          ) : <span />}
          {pointsEarned > 0 ? (
            <p className="flex items-center gap-1.5 text-[12px] font-extrabold text-brand">
              <Star className="size-4 text-gold" fill="currentColor" strokeWidth={0} />
              {t("كسبت +{points} نقطة", { points: pointsEarned })}
            </p>
          ) : null}
        </div>
      ) : null}

      {quoteLoading ? (
        <p className="mt-2 text-[11px] text-muted">{t("جاري تحديث الإجمالي…")}</p>
      ) : null}

      {hasUnavailable ? (
        <p role="alert" className="mt-3 rounded-2xl bg-red-50 px-3 py-2 text-[11px] font-semibold leading-5 text-red-700">
          {t("في أصناف في السلة مش متاحة في الفرع ده. احذفها أو اختار فرع تاني عشان تكمل.")}
        </p>
      ) : null}

      {showCta ? (
        ctaHref && !ctaDisabled ? (
          <Link href={ctaHref} className={ctaClasses}>
            {ctaButtonLabel}
            <ArrowLeft className="size-4 ltr:rotate-180" />
          </Link>
        ) : (
          <button type="button" onClick={onCta} disabled={ctaDisabled} className={ctaClasses}>
            {ctaButtonLabel}
            <ArrowLeft className="size-4 ltr:rotate-180" />
          </button>
        )
      ) : null}

      <p className="mt-3 text-center text-[10px] leading-5 text-muted">
        {t(note ?? "هتراجع بيانات التوصيل والدفع قبل تأكيد الطلب.")}
      </p>
    </div>
  );
}
