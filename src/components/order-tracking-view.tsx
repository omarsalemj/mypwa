"use client";

import Image from "next/image";
import { bypassImageOptimizer } from "@/lib/tenant-menu";
import Link from "next/link";
import {
  Bike,
  Check,
  ChevronLeft,
  Clock3,
  CreditCard,
  Home,
  MapPin,
  Phone,
  Store,
  UploadCloud,
  type LucideProps,
} from "lucide-react";
import { LeafletMap, type MapMarker } from "@/components/leaflet-map";
import { useApp } from "@/components/providers";
import { Breadcrumbs, MobilePageHeader } from "@/components/ui";
import { isTerminalOrderStatus } from "@/lib/orders-types";
import { orderStatusLabel, orderStatusTone } from "@/lib/order-status";
import { itemsLabel } from "@/lib/plural";
import { formatPrice, paymentMethodLabels, type Order } from "@/lib/data";
import type { CustomerOrderTracking, TrackingItem } from "@/lib/orders-types";
import { canonicalOrderRef, displayOrderRef, sameOrderRef } from "@/lib/order-ref";

const TRACK_INSET = 12.5;
const TRACK_SPAN = 100 - TRACK_INSET * 2;

const stepIcons: Record<string, React.ComponentType<LucideProps>> = {
  check: Check,
  store: Store,
  bike: Bike,
  home: Home,
};

// The tracking payload carries the tenant's wall clock: print it, never re-zone it
function stepTime(value: string | null, lang: "ar" | "en"): string {
  const match = /T(\d{2}):(\d{2})/.exec((value ?? "").slice(0, 16));
  if (!match) return "";
  const [, hours, minutes] = match;
  const stamp = `${hours}:${minutes}`;
  if (lang !== "ar") return stamp;
  return stamp.replace(/\d/g, (digit) => "٠١٢٣٤٥٦٧٨٩"[Number(digit)]);
}

function localized(lang: "ar" | "en", ar: string | null | undefined, en: string | null | undefined): string {
  const value = lang === "ar" ? ar ?? en : en ?? ar;
  return value ?? "";
}

export function OrderTrackingView({
  order,
  tracking,
  detailItems,
  backHref = "/orders",
  backLabel,
}: {
  order: Order;
  tracking: CustomerOrderTracking;
  /** Line items from GET /orders/{id}, used only when the tracking payload carries none */
  detailItems?: TrackingItem[] | null;
  /** Where the user came from: the loyalty hub, the details page, or the orders list */
  backHref?: string;
  backLabel?: string;
}) {
  const { t, lang } = useApp();
  const pickup = tracking.fulfilmentType === "Pickup";
  // The payload's own flag, backed by the status enum: a Completed order is finished
  // even on a response that still reports isTerminal false.
  const terminal = tracking.isTerminal || isTerminalOrderStatus(tracking.status);
  const status = tracking.status;
  const statusLabel = orderStatusLabel(status) ?? orderStatusLabel(order.apiStatus as never);
  const statusTone = orderStatusTone(status);

  const steps = tracking.steps ?? [];
  const completed = steps.filter((step) => step.isCompleted).length;
  const progress = steps.length > 1 ? Math.min(completed / (steps.length - 1), 1) * TRACK_SPAN : 0;

  const route = tracking.mapRoute;
  const markers: MapMarker[] = [];
  if (route?.branchLatitude != null && route?.branchLongitude != null) {
    markers.push({
      id: "kitchen",
      lat: route.branchLatitude,
      lng: route.branchLongitude,
      variant: "pin",
      glyph: "fork",
      label: localized(lang, route.branchNameAr, route.branchNameEn),
    });
  }
  if (route?.deliveryLatitude != null && route?.deliveryLongitude != null) {
    markers.push({
      id: "home",
      lat: route.deliveryLatitude,
      lng: route.deliveryLongitude,
      variant: "pin",
      glyph: "home",
      label: route.addressLabel ?? route.deliveryAddress ?? "",
    });
  }
  const hasMap = markers.length > 0;
  const routeLine =
    markers.length === 2 ? [{ id: "route", positions: markers.map((marker) => [marker.lat, marker.lng] as [number, number]), width: 5 }] : [];

  const eta =
    tracking.estimatedArrivalMinMinutes != null && tracking.estimatedArrivalMaxMinutes != null
      ? `${tracking.estimatedArrivalMinMinutes} - ${tracking.estimatedArrivalMaxMinutes}`
      : tracking.remainingMinutes != null
        ? String(tracking.remainingMinutes)
        : tracking.estimatedDeliveryMinutes != null
          ? String(tracking.estimatedDeliveryMinutes)
          : null;

  const items = tracking.items?.length ? tracking.items : detailItems ?? [];
  const paymentTitle = tracking.paymentBanner
    ? localized(lang, tracking.paymentBanner.titleAr, tracking.paymentBanner.titleEn)
    : "";
  const paymentName = tracking.paymentBanner?.paymentMethod
    ? t(paymentMethodLabels[tracking.paymentBanner.paymentMethod as never] ?? "")
    : "";
  const restaurantPhone = tracking.restaurantContactPhone ?? tracking.branchPhone ?? null;
  const proofNeeded = Boolean(tracking.paymentBanner?.requiresPaymentProofAction);

  return (
    <div className="pb-10">
      <MobilePageHeader title="تتبع الطلب" backHref={backHref} />
      <div className="shell lg:pt-8">
        <div className="hidden flex-col gap-4 lg:flex lg:flex-row lg:items-center lg:justify-between">
          <Breadcrumbs
            items={[
              { label: "الرئيسية", href: "/" },
              { label: "حسابي", href: "/profile" },
              { label: "طلباتي", href: "/orders" },
            ]}
          />
          <Link
            href={backHref}
            className="flex items-center gap-1.5 text-sm font-bold text-brand transition hover:text-brand-dark"
          >
            {backLabel ?? t("العودة لطلباتي")}
            <ChevronLeft className="size-4 ltr:rotate-180" />
          </Link>
        </div>

        <div className="mt-1 lg:mt-3">
          <h1 className="hidden text-[32px] font-extrabold lg:block">{t("تتبع الطلب")}</h1>
          <p className="text-sm text-muted lg:mt-2">{t("تابع طلبك الحالي وارجع لكل طلباتك السابقة في مكان واحد.")}</p>
        </div>

        <div className="motion-stagger mt-5 space-y-4 lg:mt-7 lg:space-y-5">
          {/* The delivery time, straight from the payload's arrival window */}
          <div className="card flex items-center justify-between gap-3 px-5 py-4">
            <span className="text-sm font-bold text-ink lg:text-base">
              {terminal
                ? t("حالة الطلب")
                : pickup
                  ? t("وقت الاستلام المتوقع")
                  : t("وقت الوصول المتوقع")}
            </span>
            <span className="motion-fade text-xl font-extrabold text-brand lg:text-2xl">
              {terminal
                ? t(statusLabel ?? (pickup ? "تم الاستلام" : "تم التوصيل"))
                : eta
                  ? t("{count} دقيقة", { count: eta })
                  : "—"}
            </span>
          </div>

          {hasMap ? (
            <div className="card overflow-hidden p-2.5 lg:p-3">
              <div className="relative h-[240px] overflow-hidden rounded-[22px] lg:h-[320px]">
                <LeafletMap
                  ariaLabel={t("خريطة تتبع مسار الطلب")}
                  center={[markers[0].lat, markers[0].lng]}
                  zoom={14}
                  theme="light"
                  markers={markers}
                  routes={routeLine}
                  fitToContent
                  className="absolute inset-0"
                />
              </div>
            </div>
          ) : null}

          {proofNeeded ? (
            <div className="card flex flex-wrap items-center justify-between gap-3 border border-brand/30 bg-brand-soft/40 p-4 lg:p-5">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-extrabold text-brand">
                  {t("في انتظار رفع إثبات الدفع لتأكيد الطلب")}
                </p>
                <p className="mt-1 text-[11px] leading-5 text-muted">
                  {t("ارفع صورة إيصال التحويل واضحة عشان المطعم يراجع الدفع ويبدأ تجهيز طلبك.")}
                </p>
              </div>
              <Link
                href={`/orders/${encodeURIComponent(canonicalOrderRef(order.orderId ?? order.id))}/upload-proof`}
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-brand px-5 text-xs font-extrabold text-white transition hover:bg-brand-dark"
              >
                <UploadCloud className="size-4" />
                {t("ارفع إيصال الدفع")}
              </Link>
            </div>
          ) : null}

          {/* The status strip: the tenant's own steps, in its own order */}
          <div className="card p-4 lg:p-5">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-extrabold lg:text-base">
                {t("طلب رقم")} <bdi dir="ltr">{tracking.orderNumber ?? order.id}</bdi>
              </span>
              {statusLabel ? (
                <span className={`rounded-full px-3 py-1 text-[10px] font-bold ${statusTone}`}>{t(statusLabel)}</span>
              ) : null}
            </div>

            {steps.length > 0 ? (
              <div className="relative mt-7">
                <span
                  className="absolute top-5 h-[3px] rounded-full bg-line lg:top-[22px]"
                  style={{ insetInlineStart: `${TRACK_INSET}%`, width: `${TRACK_SPAN}%` }}
                />
                <span
                  className="motion-progress absolute top-5 h-[3px] rounded-full bg-brand transition-[width] duration-500 lg:top-[22px]"
                  style={{ insetInlineStart: `${TRACK_INSET}%`, width: `${progress}%` }}
                />
                <ol className="relative flex">
                  {steps.map((step, index) => {
                    const Icon = stepIcons[["check", "store", "bike", "home"][index] ?? "check"];
                    const done = step.isCompleted;
                    const current = step.isCurrent && !terminal;
                    return (
                      <li key={`${step.stepNumber}-${step.key ?? index}`} className="flex flex-1 flex-col items-center gap-2 text-center">
                        <span
                          className={`grid size-10 place-items-center rounded-full border-2 transition lg:size-11 ${
                            done
                              ? "border-brand bg-brand text-white"
                              : current
                                ? "border-brand bg-white text-brand"
                                : "border-[#d8c9bc] bg-white text-muted"
                          }`}
                        >
                          <Icon className="size-[18px]" strokeWidth={1.9} />
                        </span>
                        <span className={`text-[11px] font-bold ${done || current ? "text-ink" : "text-muted"}`}>
                          {localized(lang, step.titleAr, step.titleEn)}
                        </span>
                        <span className="text-[10px] text-muted" dir="ltr">
                          {stepTime(step.completedAtLocal, lang)}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              </div>
            ) : null}
          </div>

          {/* The real line items, from the tracking payload or the details endpoint */}
          {items.length > 0 ? (
            <div className="card p-4 lg:p-5">
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-extrabold lg:text-base">{t("ملخص الوجبات والطلبات")}</span>
                <span className="text-[11px] text-muted">{itemsLabel(tracking.totalItemsQuantity, t)}</span>
              </div>
              <ul className="mt-4 space-y-3">
                {items.map((item) => (
                  <li key={item.orderItemId} className="flex items-start gap-3">
                    <div className="relative size-14 shrink-0 overflow-hidden rounded-2xl bg-peach">
                      {item.imageUrl ? (
                        <Image
                          src={item.imageUrl}
                          unoptimized={bypassImageOptimizer(item.imageUrl)}
                          alt={item.itemName ?? ""}
                          fill
                          sizes="56px"
                          className="object-cover"
                        />
                      ) : (
                        <span className="grid size-full place-items-center text-brand">
                          <Store className="size-5" strokeWidth={1.7} />
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-extrabold">{item.itemName ?? ""}</p>
                      {item.sizeName ? <p className="mt-0.5 text-[11px] text-muted">{item.sizeName}</p> : null}
                      <p className="mt-0.5 text-[11px] text-muted">
                        {t("الكمية")}: {item.quantity}
                      </p>
                    </div>
                    <span className="whitespace-nowrap text-sm font-extrabold text-brand">
                      {formatPrice(item.lineTotal)} <span className="text-[10px]">{t("جنيه")}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {/* Money, exactly as the tracking payload totals it */}
          <div className="card p-4 lg:p-5">
            <dl className="space-y-2 text-[12px]">
              <div className="flex items-center justify-between gap-4">
                <dt className="text-muted">{t("المجموع الفرعي")}</dt>
                <dd className="font-bold">{formatPrice(tracking.subTotal)}</dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-muted">{t("رسوم التوصيل")}</dt>
                <dd className="font-bold">{formatPrice(tracking.deliveryFee)}</dd>
              </div>
              {tracking.discountAmount > 0 ? (
                <div className="flex items-center justify-between gap-4 text-success">
                  <dt>{t("الخصم")}</dt>
                  <dd className="font-bold">- {formatPrice(tracking.discountAmount)}</dd>
                </div>
              ) : null}
              {tracking.vatAmount != null && tracking.vatAmount > 0 ? (
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-muted">{t("ضريبة القيمة المضافة")}</dt>
                  <dd className="font-bold">{formatPrice(tracking.vatAmount)}</dd>
                </div>
              ) : null}
            </dl>
            <div className="mt-4 flex items-center justify-between border-t border-line pt-4">
              <span className="text-xs text-muted">{t("إجمالي الطلب")}</span>
              <span className="text-lg font-extrabold">
                {formatPrice(tracking.total)} <span className="text-[11px] font-bold">{t("ج.م")}</span>
              </span>
            </div>
          </div>

          {paymentTitle || paymentName ? (
            <div className="card flex items-center justify-between gap-3 p-4 lg:p-5">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-extrabold lg:text-base">{t("طريقة الدفع")}</p>
                <p className="mt-0.5 text-[11px] leading-5 text-muted">{paymentTitle || paymentName}</p>
              </div>
              <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-cream text-brand">
                <CreditCard className="size-5" strokeWidth={1.9} />
              </span>
            </div>
          ) : null}

          {route?.deliveryAddress || route?.branchAddress ? (
            <div className="card flex items-center gap-3 p-4 lg:p-5">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-extrabold lg:text-base">
                  {t(pickup ? "الاستلام من الفرع" : "التوصيل لعنوانك المحدد")}
                </p>
                <p className="mt-1 text-[11px] leading-5 text-muted">
                  {pickup
                    ? `${localized(lang, route?.branchNameAr, route?.branchNameEn)} — ${route?.branchAddress ?? ""}`
                    : route?.deliveryAddress ?? ""}
                </p>
              </div>
              <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-cream text-brand">
                <MapPin className="size-5" strokeWidth={1.9} />
              </span>
            </div>
          ) : null}

          {terminal ? null : (
            <div className="card flex items-center gap-2 px-4 py-3.5 text-[11px] font-semibold text-muted">
              <Clock3 className="size-4 text-brand" />
              {t("لو الطلب اتأخر أكتر من 15 دقيقة، كلمنا وهنتدخل فوراً.")}
            </div>
          )}

          {restaurantPhone ? (
            <a
              href={`tel:${restaurantPhone}`}
              className="btn-gradient flex h-14 w-full items-center justify-center gap-2 rounded-2xl text-base font-extrabold text-white shadow-[0_18px_34px_-18px_color-mix(in_srgb,var(--color-brand)_95%,transparent)]"
            >
              <Phone className="size-5" strokeWidth={2} />
              {t("اتصل بالمطعم")}
            </a>
          ) : null}

          <Link href={backHref} className="flex items-center justify-center gap-1.5 pt-1 text-[11px] font-bold text-muted">
            <Home className="size-3.5" />
            {backLabel ?? t("العودة لطلباتي")}
          </Link>
        </div>
      </div>
    </div>
  );
}
