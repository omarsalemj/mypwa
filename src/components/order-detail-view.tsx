"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useState, useRef } from "react";
import {
  ArrowRight,
  Bike,
  CheckCircle2,
  Clock3,
  CreditCard,
  FileText,
  Loader2,
  MapPin,
  PackageSearch,
  Phone,
  RotateCcw,
  Store,
  Truck,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useApp } from "@/components/providers";
import { orderStatusLabel, orderStatusTone } from "@/lib/order-status";
import { itemsLabel } from "@/lib/plural";
import { orderBackHref, orderBackLabelKey, orderTrackingHref } from "@/lib/order-links";
import { useReorder } from "@/components/use-reorder";
import { useDialogFocus } from "@/hooks/use-dialog-focus";
import { LoadingIndicator } from "@/components/loading-indicator";
import { MobilePageHeader } from "@/components/ui";
import { formatPrice } from "@/lib/data";
import { safeImageUrl } from "@/lib/loyalty";
import { localized } from "@/lib/loyalty";
import { orderApi } from "@/lib/tenant-orders";
import type { CustomerOrderDetails, OrderStatus } from "@/lib/orders-types";
import { canonicalOrderRef, sameOrderRef } from "@/lib/order-ref";

// The order's own status, in the customer's words and the mock's tint
// createdAtLocal is the tenant's wall clock: print it, never re-zone it
function localStamp(value: string | null | undefined, lang: "ar" | "en"): string {
  const raw = (value ?? "").slice(0, 16);
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(raw);
  if (!match) return "";
  const [, , month, day, hours, minutes] = match;
  const months =
    lang === "ar"
      ? ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"]
      : ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const name = months[Number(month) - 1] ?? "";
  return `${Number(day)} ${name} · ${hours}:${minutes}`;
}

function MoneyRow({
  label,
  value,
  tone = "plain",
}: {
  label: string;
  value: string;
  tone?: "plain" | "discount";
}) {
  return (
    <div className={`flex items-center justify-between gap-4 ${tone === "discount" ? "text-success" : ""}`}>
      <dt className={tone === "discount" ? "" : "text-muted"}>{label}</dt>
      <dd className="font-bold">{value}</dd>
    </div>
  );
}

export function OrderDetailView({ orderId }: { orderId: string }) {
  const { authFetch, lang, orders, ready, sessionStatus, t, toast } = useApp();
  const reorderOrder = useReorder();
  const [order, setOrder] = useState<CustomerOrderDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [receiptBusy, setReceiptBusy] = useState(false);
  // The invoice is tenant-authored HTML: it is shown, never executed
  const [receiptHtml, setReceiptHtml] = useState<string | null>(null);

  // Where the user came from: the loyalty ledger tags its rows with ?from=loyalty.
  // A direct visit, a reload or an unknown value falls back to the orders list.
  const searchParams = useSearchParams();
  const from = searchParams.get("from");
  const backHref = orderBackHref(from, orderId);
  const backLabel = t(orderBackLabelKey(from));

  // The route may carry the printed "#ORD-..." form, percent-encoded
  const ref = canonicalOrderRef(orderId);
  const local = orders.find((item) => sameOrderRef(item.id, ref) || sameOrderRef(item.orderId, ref)) ?? null;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const detail = await orderApi.details(local?.orderId ?? ref, authFetch);
      setOrder(detail);
      setFailed(false);
    } catch {
      setOrder(null);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [authFetch, local?.orderId, ref]);

  useEffect(() => {
    if (!ready) return;
    void load();
  }, [load, ready]);


  async function openReceipt() {
    if (receiptBusy) return;
    setReceiptBusy(true);
    try {
      const html = await orderApi.receiptHtml(local?.orderId ?? ref, authFetch);
      setReceiptHtml(html);
    } catch {
      toast(t("مش قادرين نجيب الفاتورة دلوقتي"), "error");
    } finally {
      setReceiptBusy(false);
    }
  }

  if (!ready || loading) {
    return (
      <div className="shell flex min-h-[60vh] items-center justify-center py-8">
        <LoadingIndicator className="size-16" />
      </div>
    );
  }

  if (!order) {
    if (failed && local) {
      return (
        <div className="pb-10">
          <MobilePageHeader title="تفاصيل الطلب" backHref={backHref} />
          <div className="shell px-4 lg:px-0">
            <div className="card mx-auto mt-5 max-w-xl p-6 text-center">
              <p className="text-sm font-extrabold">{t("طلبك رقم {number}", { number: local.id })}</p>
              <p className="mt-1 text-xs text-muted">{local.date}</p>
              <p className="mt-3 text-lg font-extrabold text-brand">
                {formatPrice(local.total)} {t("جنيه")}
              </p>
              <p className="mt-3 text-[11px] leading-5 text-muted">
                {t("تفاصيل الطلب الكاملة محتاجة اتصال بالسيرفر، جرّب تاني.")}
              </p>
              <button
                type="button"
                onClick={() => void load()}
                className="mt-4 h-10 rounded-full bg-brand px-5 text-xs font-bold text-white"
              >
                {t("إعادة المحاولة")}
              </button>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="pb-10">
        <MobilePageHeader title="تفاصيل الطلب" backHref={backHref} />
        <div className="shell px-4 lg:px-0">
          <div className="card mx-auto mt-5 w-full max-w-xl px-6 py-10 text-center">
            <span className="mx-auto grid size-16 place-items-center rounded-full bg-brand-soft text-brand">
              <PackageSearch className="size-8" strokeWidth={1.7} />
            </span>
            <h1 className="mt-5 text-xl font-extrabold">{t("الطلب غير موجود")}</h1>
            <p className="mt-2 text-sm leading-6 text-muted">
              {t("مفيش طلب بالرقم ده، يمكن يكون اتحذف أو الرابط غلط.")}
            </p>
            <Link
              href={backHref}
              className="btn-gradient mt-6 inline-flex h-11 items-center justify-center rounded-full px-7 text-sm font-bold text-white"
            >
              {backLabel}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const bill = order.bill ?? null;
  const status = order.status;
  const statusLabel = orderStatusLabel(status) ?? "";
  const statusTone = orderStatusTone(status);
  const restaurantName = localized(lang, order.restaurant?.nameAr, order.restaurant?.nameEn);
  const logo = safeImageUrl(order.restaurant?.logoUrl);
  const destination = order.destination;
  const pickup = order.fulfilmentType === "Pickup";
  const paymentName = localized(lang, order.payment?.nameAr, order.payment?.nameEn);
  const etaMinutes = order.actualFulfilmentMinutes ?? order.estimatedDeliveryMinutes ?? null;

  return (
    <div className="pb-10">
      <MobilePageHeader title="تفاصيل الطلب" backHref={backHref} />

      <div className="shell px-4 lg:px-0">
        <div className="mx-auto max-w-[720px] space-y-3">
          <div className="mt-5 hidden items-center justify-between lg:flex">
            <div>
              <h1 className="text-[28px] font-extrabold">{t("تفاصيل الطلب")}</h1>
              <p className="mt-1 text-xs text-muted">{t("سجل الطلبات والمدفوعات")}</p>
            </div>
            {statusLabel ? (
              <span className={`rounded-full px-3 py-1.5 text-[11px] font-extrabold ${statusTone}`}>{t(statusLabel)}</span>
            ) : null}
          </div>

          {statusLabel ? (
            <span className={`inline-flex rounded-full px-3 py-1.5 text-[11px] font-extrabold lg:hidden ${statusTone}`}>
              {t(statusLabel)}
            </span>
          ) : null}

          {/* The restaurant, the order number and when it was placed */}
          <section className="card p-4">
            <div className="flex items-start gap-3">
              <span className="relative grid size-12 shrink-0 place-items-center overflow-hidden rounded-2xl bg-brand-soft text-brand">
                {logo ? (
                  <Image src={logo} alt="" fill sizes="48px" className="object-cover" unoptimized />
                ) : (
                  <Store className="size-5" />
                )}
              </span>
              <div className="min-w-0 flex-1 text-start">
                <p className="truncate text-sm font-extrabold">{restaurantName || t("المطعم")}</p>
                <p className="mt-0.5 text-[11px] text-muted">
                  {localStamp(order.createdAtLocal ?? order.createdAtUtc, lang)}
                </p>
              </div>
              <div className="shrink-0 text-end">
                <p className="text-[10px] text-muted">{t("رقم الطلب")}</p>
                <p className="mt-0.5 text-[12px] font-extrabold" dir="ltr">
                  {order.orderNumber ?? order.displayOrderNumber ?? "—"}
                </p>
              </div>
            </div>
          </section>

          {/* Where it went: the delivery address, or the branch for a pickup */}
          <section className="card p-4">
            <div className="flex items-start gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-soft text-brand">
                <MapPin className="size-5" />
              </span>
              <div className="min-w-0 flex-1 text-start">
                <p className="flex items-center gap-2 text-sm font-extrabold">
                  {pickup ? t("الاستلام من الفرع") : destination?.addressLabel || t("عنوان التوصيل")}
                </p>
                <p className="mt-1 text-xs font-bold">{pickup ? localized(lang, destination?.branchNameAr, destination?.branchNameEn) : destination?.customerName ?? "—"}</p>
                <p className="mt-1 text-[11px] leading-5 text-muted">
                  {pickup ? destination?.branchAddress ?? "—" : destination?.address ?? "—"}
                </p>
                {destination?.customerNotes ? (
                  <p className="mt-1 text-[11px] text-muted">{destination.customerNotes}</p>
                ) : null}
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3 text-[11px]">
              <span className="text-muted">{t("رقم الهاتف")}</span>
              <a href={`tel:${destination?.contactPhone ?? ""}`} className="flex items-center gap-1.5 font-extrabold" dir="ltr">
                <Phone className="size-3.5" />
                {destination?.contactPhone ?? "—"}
              </a>
            </div>
          </section>

          {/* Every line the order carried, with its add-ons */}
          <section className="card p-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-extrabold">{t("ملخص الوجبات والطلبات")}</h2>
              <span className="text-[11px] text-muted">
                {itemsLabel(order.totalItemsQuantity, t)}
              </span>
            </div>
            <ul className="mt-3 divide-y divide-line">
              {order.items.map((item) => (
                <li key={item.orderItemId} className="flex items-start gap-3 py-3">
                  <span className="shrink-0 rounded-lg bg-cream-100 px-2 py-1 text-[11px] font-extrabold" dir="ltr">
                    ×{item.quantity}
                  </span>
                  <div className="min-w-0 flex-1 text-start">
                    <p className="text-[13px] font-extrabold">
                      {item.itemName ?? "—"}
                      {item.sizeName ? <span className="text-muted"> · {item.sizeName}</span> : null}
                    </p>
                    {localized(lang, item.subtitleAr, item.subtitleEn) ? (
                      <p className="mt-0.5 text-[11px] leading-5 text-muted">
                        {localized(lang, item.subtitleAr, item.subtitleEn)}
                      </p>
                    ) : null}
                    {item.addOns.length > 0 ? (
                      <p className="mt-0.5 text-[11px] leading-5 text-muted">
                        {item.addOns
                          .map((addOn) => localized(lang, addOn.nameAr, addOn.nameEn))
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    ) : null}
                  </div>
                  <span className="shrink-0 text-[12px] font-extrabold">
                    {formatPrice(item.lineTotal)} {t("جنيه")}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          {/* The money, straight from the server's own bill */}
          {bill ? (
            <section className="card p-4">
              <dl className="space-y-2.5 text-[12px]">
                <MoneyRow label={t("المجموع الفرعي")} value={`${formatPrice(bill.subTotal)} ${t("جنيه")}`} />
                {bill.offerDiscountAmount > 0 ? (
                  <MoneyRow label={t("خصم العروض")} value={`- ${formatPrice(bill.offerDiscountAmount)} ${t("جنيه")}`} tone="discount" />
                ) : null}
                {bill.productDiscountAmount > 0 ? (
                  <MoneyRow label={t("خصم الأصناف")} value={`- ${formatPrice(bill.productDiscountAmount)} ${t("جنيه")}`} tone="discount" />
                ) : null}
                {bill.couponDiscountAmount > 0 ? (
                  <MoneyRow
                    label={bill.appliedCouponCode ? t("كود الخصم ({code})", { code: bill.appliedCouponCode }) : t("خصم الكوبون")}
                    value={`- ${formatPrice(bill.couponDiscountAmount)} ${t("جنيه")}`}
                    tone="discount"
                  />
                ) : null}
                {bill.loyaltyDiscountAmount > 0 ? (
                  <MoneyRow label={`✦ ${t("خصم نقاط الولاء")}`} value={`- ${formatPrice(bill.loyaltyDiscountAmount)} ${t("جنيه")}`} tone="discount" />
                ) : null}
                <MoneyRow
                  label={pickup ? t("الاستلام من الفرع") : t("رسوم التوصيل")}
                  value={`${formatPrice(bill.deliveryFee)} ${t("جنيه")}`}
                />
                {bill.vatAmount != null && bill.vatAmount > 0 ? (
                  <MoneyRow label={t("الضريبة")} value={`${formatPrice(bill.vatAmount)} ${t("جنيه")}`} />
                ) : null}
                <div className="flex items-center justify-between gap-4 border-t border-line pt-3">
                  <dt className="text-sm font-extrabold">{t("المبلغ الإجمالي")}</dt>
                  <dd className="text-xl font-extrabold text-brand">
                    {formatPrice(bill.total)} <span className="text-[11px] font-bold">{t("جنيه")}</span>
                  </dd>
                </div>
              </dl>
              {bill.vatRate != null ? (
                <p className="mt-2 text-end text-[10px] text-muted">
                  {t("شامل ضريبة القيمة المضافة {rate}%", { rate: bill.vatRate })}
                </p>
              ) : null}
            </section>
          ) : null}

          {/* How it was paid, and how long it took */}
          <section className="card divide-y divide-line px-4">
            <div className="flex items-center justify-between gap-3 py-3 text-[12px]">
              <span className="flex items-center gap-2 text-muted">
                <CreditCard className="size-4" />
                {t("طريقة الدفع")}
              </span>
              <span className="font-extrabold">{paymentName || order.payment?.paymentMethod || "—"}</span>
            </div>
            <div className="flex items-center justify-between gap-3 py-3 text-[12px]">
              <span className="flex items-center gap-2 text-muted">
                {pickup ? <Clock3 className="size-4" /> : <Bike className="size-4" />}
                {t("مدة التوصيل الفعلية")}
              </span>
              <span className="font-extrabold">
                {etaMinutes != null ? t("{count} دقيقة", { count: etaMinutes }) : "—"}
              </span>
            </div>
          </section>

          {/* The doors out: track it while it is live, order it again, or read the invoice */}
          <div className="space-y-2.5 pt-1">
            {order.canTrack ? (
              <Link
                href={orderTrackingHref({ id: orderId, orderId: order.orderId }, "details")}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-brand text-sm font-extrabold text-white transition hover:bg-brand-dark"
              >
                <Truck className="size-4" />
                {t("تتبع الطلب")}
              </Link>
            ) : null}
            {order.canReorder ? (
              <button
                type="button"
                onClick={() => void reorderOrder({ id: orderId, orderId: order.orderId })}
                className="btn-gradient flex h-12 w-full items-center justify-center gap-2 rounded-2xl text-sm font-extrabold text-white"
              >
                <RotateCcw className="size-4" />
                {t("إعادة طلب هذه الوجبات")}
              </button>
            ) : null}
            {order.canDownloadReceipt ? (
              <button
                type="button"
                onClick={() => void openReceipt()}
                disabled={receiptBusy}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-line bg-white text-sm font-extrabold text-ink transition hover:bg-cream-50 disabled:opacity-60"
              >
                {receiptBusy ? <Loader2 className="size-4 animate-spin" /> : <FileText className="size-4" />}
                {t("عرض الفاتورة الإلكترونية")}
              </button>
            ) : null}
            {sessionStatus === "active" && !order.canReorder && !order.canDownloadReceipt ? (
              <p className="text-center text-[11px] text-muted">{t("مفيش إجراءات متاحة للطلب ده دلوقتي.")}</p>
            ) : null}
          </div>

          <Link href={backHref} className="flex items-center justify-center gap-1.5 pt-1 text-[11px] font-bold text-muted">
            <ArrowRight className="size-3.5 ltr:rotate-180" />
            {backLabel}
          </Link>
        </div>
      </div>

      {receiptHtml ? (
        <ReceiptDialog html={receiptHtml} onClose={() => setReceiptHtml(null)} t={t} />
      ) : null}
    </div>
  );
}

// The tenant writes the invoice; the frame may lay it out and print it, never run it
function ReceiptDialog({
  html,
  onClose,
  t,
}: {
  html: string;
  onClose: () => void;
  t: (key: string) => string;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const dialogRef = useDialogFocus<HTMLDivElement>(true, onClose);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 p-0 sm:items-center sm:p-6">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("الفاتورة الإلكترونية")}
        className="flex h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-[26px] bg-white shadow-pop sm:h-[80vh] sm:rounded-[26px]"
      >
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="flex items-center gap-2 text-sm font-extrabold">
            <FileText className="size-4 text-brand" />
            {t("الفاتورة الإلكترونية")}
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => frameRef.current?.contentWindow?.print()}
              className="h-9 rounded-full bg-brand-soft px-4 text-[11px] font-bold text-brand"
            >
              {t("طباعة")}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-full bg-cream-50 px-4 text-[11px] font-bold text-ink/70"
            >
              {t("إغلاق")}
            </button>
          </div>
        </div>
        <iframe
          ref={frameRef}
          title={t("الفاتورة الإلكترونية")}
          srcDoc={html}
          sandbox="allow-same-origin allow-modals"
          className="min-h-0 flex-1 border-0 bg-white"
        />
      </div>
    </div>
  );
}
