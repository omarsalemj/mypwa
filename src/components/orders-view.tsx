"use client";

import Image from "next/image";
import { bypassImageOptimizer } from "@/lib/tenant-menu";
import Link from "next/link";
import { ChevronLeft, ReceiptText, RotateCcw, Truck, UploadCloud } from "lucide-react";
import { useApp } from "@/components/providers";
import { formatPrice, toArabicDigits, type Order } from "@/lib/data";
import { orderStatusLabel, orderStatusTone } from "@/lib/order-status";
import { orderDetailsHref, orderTrackingHref } from "@/lib/order-links";
import { useReorder } from "@/components/use-reorder";
import { canonicalOrderRef, displayOrderRef, sameOrderRef } from "@/lib/order-ref";

export function orderDetailHref(order: Pick<Order, "id" | "orderId">): string {
  // The API-mapped orders keep the order number as their display id, so the page
  // link has to use the real id the details endpoint expects.
  return orderDetailsHref(order);
}

export function OrdersView() {
  const { t, lang, orders, orderHistory, loadMoreOrders } = useApp();
  const reorderOrder = useReorder();

  // The tenant decides which orders are live; only a local demo order falls back
  // to the two states the demo data has
  const isActive = (order: Order) => order.isActive ?? order.status === "preparing";
  const current = orders.filter(isActive);
  const previous = orders.filter((order) => !isActive(order));
  // A screen rendered without the provider's counts still says something true
  const activeCount = orderHistory?.active || current.length;
  const pastCount = orderHistory?.past || previous.length;
  const display = (value: string | number) => (lang === "ar" ? toArabicDigits(value) : String(value));

  const reorder = (order: Order) => {
    // Same action as the details page: the order's items go straight into the cart
    void reorderOrder(order);
  };

  const renderOrder = (order: Order, index: number) => {
    const key = `${order.id}-${index}`;
    const isCurrent = isActive(order);
    // An API order carries the tenant's own status; a local demo order only has the two states
    const statusLabel = orderStatusLabel(order.apiStatus as never) ?? t(isCurrent ? "قيد التحضير" : "تم التوصيل");
    const statusTone = order.apiStatus
      ? orderStatusTone(order.apiStatus as never)
      : isCurrent
        ? "bg-brand-soft text-brand"
        : "bg-success-soft text-success";

    return (
      <article key={key} className="rounded-[26px] bg-white p-4 shadow-soft transition duration-300 hover:shadow-pop lg:p-5">
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm font-extrabold">
            {t("طلب رقم")} <bdi dir="ltr">{order.id}</bdi>
          </span>
          <span className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[11px] font-bold ${statusTone}`}>
            <span
              aria-hidden="true"
              className={`size-1.5 rounded-full bg-current ${isCurrent ? "animate-pulse-soft" : ""}`}
            />
            {t(statusLabel)}
          </span>
        </div>

        <div className="mt-4 flex items-start gap-3.5">
          <div className="relative size-20 shrink-0 overflow-hidden rounded-2xl bg-peach">
            <Image src={order.image} unoptimized={bypassImageOptimizer(order.image)} alt={t(order.title)} fill sizes="96px" className="object-cover" />
          </div>
          <div className="min-w-0 flex-1 pt-1">
            <h3 className="text-[15px] font-extrabold leading-6">{t(order.title)}</h3>
            <p className="mt-1 text-[11px] leading-5 text-muted">{display(t(order.date))}</p>
            <p className="mt-0.5 line-2 text-[11px] leading-5 text-muted"><bdi dir="ltr">{order.description}</bdi></p>
          </div>
        </div>

        {(order.requiresPaymentProofAction ?? (isCurrent && order.paymentStatus === 1)) ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-brand-soft/60 px-3.5 py-2.5 text-[11px]">
            <span className="font-bold text-brand">
              {t("في انتظار رفع إثبات الدفع لتأكيد الطلب")}
            </span>
            <Link
              href={`/orders/${encodeURIComponent(canonicalOrderRef(order.id))}/upload-proof`}
              className="inline-flex items-center gap-1.5 rounded-full bg-brand px-3.5 py-1.5 text-[11px] font-bold text-white transition hover:bg-brand-dark"
            >
              <UploadCloud className="size-3.5" />
              {t("ارفع إيصال الدفع")}
            </Link>
          </div>
        ) : null}

        {isCurrent && order.eta ? (
          <p className="mt-3 rounded-xl bg-[#fbf4ec] px-3 py-2.5 text-center text-[11px] font-semibold text-muted">
            {t("وقت الوصول المتوقع")}: {display(t(order.eta))}
          </p>
        ) : null}

        <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-4">
          <span className="whitespace-nowrap text-base font-extrabold">
            {display(formatPrice(order.total))} <span className="text-xs font-bold">{t("ج.م")}</span>
          </span>
          <div className="flex items-center gap-2">
            <Link
              href={orderDetailHref(order)}
              className="flex h-9 items-center gap-1.5 rounded-full px-2 text-[11px] font-bold text-ink/70 transition hover:text-brand"
            >
              {t("التفاصيل")}
              <ReceiptText className="size-4" strokeWidth={1.7} />
            </Link>
            {(order.canTrack ?? isCurrent) ? (
              <Link
                href={orderTrackingHref(order, "orders")}
                className="flex h-9 items-center gap-1.5 rounded-full bg-brand px-4 text-[11px] font-bold text-white transition hover:bg-brand-dark"
              >
                <Truck className="size-3.5" />
                {t("تتبع الطلب")}
              </Link>
            ) : (order.canReorder ?? true) ? (
              <button
                type="button"
                onClick={() => reorder(order)}
                className="flex h-9 items-center gap-1.5 rounded-full bg-brand-soft px-4 text-[11px] font-bold text-brand transition hover:bg-brand/15"
              >
                <RotateCcw className="size-3.5" />
                {t("اطلب تاني")}
              </button>
            ) : null}
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="pb-10">
      <h1 className="motion-header px-4 pb-4 pt-6 text-center text-lg font-extrabold lg:hidden">{t("طلباتك")}</h1>

      <div className="shell">
        <div className="mx-auto max-w-3xl">
          <div className="hidden items-center justify-between lg:flex lg:pt-8">
            <div className="text-start">
              <h1 className="text-[32px] font-extrabold">{t("سجل الطلبات")}</h1>
              <p className="mt-2 text-sm text-muted">{t("تابع طلبك الحالي واطلب تاني أطباقك المفضلة.")}</p>
            </div>
            <Link
              href="/"
              className="flex items-center gap-1.5 text-sm font-bold text-brand transition hover:text-brand-dark"
            >
              {t("العودة للرئيسية")}
              <ChevronLeft className="size-4 ltr:rotate-180" />
            </Link>
          </div>

          <div className="space-y-7 pt-2 lg:mt-7">
            <section>
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-extrabold">{t("طلبك الحالي")}</h2>
                <span className="text-xs text-muted">
                  {activeCount === 1
                    ? t("طلب واحد")
                    : t("{count} طلبات", { count: display(activeCount) })}
                </span>
              </div>
              <div className="motion-stagger mt-3 space-y-3">
                {current.length > 0 ? (
                  current.map(renderOrder)
                ) : (
                  <p className="rounded-2xl bg-white px-4 py-6 text-center text-xs text-muted shadow-soft">
                    {t("مفيش طلبات جارية حالياً")}
                  </p>
                )}
              </div>
            </section>

            <section>
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-extrabold">{t("الطلبات السابقة")}</h2>
                <span className="text-xs text-muted">{t("آخر {count} طلبات", { count: display(pastCount) })}</span>
              </div>
              <div className="motion-stagger mt-3 space-y-3">
                {previous.length > 0 ? (
                  previous.map(renderOrder)
                ) : (
                  <p className="rounded-2xl bg-white px-4 py-6 text-center text-xs text-muted shadow-soft">
                    {t("مفيش طلبات سابقة")}
                  </p>
                )}
              </div>
            </section>

            {orderHistory?.hasMore ? (
              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={loadMoreOrders}
                  disabled={orderHistory?.loading}
                  className="inline-flex h-11 items-center gap-2 rounded-full bg-white px-6 text-xs font-bold text-brand shadow-soft transition hover:bg-brand-soft disabled:opacity-60"
                >
                  {orderHistory?.loading ? t("جاري التحميل...") : t("اعرض طلبات أقدم")}
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
