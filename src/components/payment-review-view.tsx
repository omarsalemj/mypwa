"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { canonicalOrderRef, displayOrderRef, sameOrderRef } from "@/lib/order-ref";
import { CheckCircle2, Clock, FileWarning, Home, ReceiptText, Wallet } from "lucide-react";
import { useApp } from "@/components/providers";
import { BackButton } from "@/components/ui";
import { LoadingIndicator } from "@/components/loading-indicator";
import { formatPrice } from "@/lib/data";
import { orderApi, type CustomerOrderDetails } from "@/lib/tenant-orders";

type ReviewState = "pending" | "confirmed" | "rejected" | "awaiting" | "cash" | "other";

const CODE_STATUS: Record<number, string> = {
  0: "CashDue",
  1: "AwaitingProof",
  2: "ProofSubmitted",
  3: "PaymentConfirmed",
  4: "ProofRejected",
  5: "RefundRequired",
  6: "Refunded",
  7: "Voided",
};

/** The tenant's own payment status, as the screen that explains it. */
function reviewState(status: string | null | undefined, isCash: boolean): ReviewState {
  switch (status) {
    case "ProofSubmitted":
      return "pending";
    case "PaymentConfirmed":
      return "confirmed";
    case "ProofRejected":
      return "rejected";
    case "AwaitingProof":
      return "awaiting";
    case "CashDue":
      return "cash";
    case null:
    case undefined:
    case "":
      // Older local orders carry no status at all; a cash order needs no receipt
      return isCash ? "cash" : "other";
    default:
      return "other";
  }
}

const ART: Record<"pending" | "confirmed" | "rejected" | "awaiting", { wallet: string; instapay: string }> = {
  pending: { wallet: "/payment/wallet-pending.svg", instapay: "/payment/instapay-pending.svg" },
  confirmed: { wallet: "/payment/wallet-confirmed.png", instapay: "/payment/instapay-confirmed.svg" },
  rejected: { wallet: "/payment/wallet-rejected.svg", instapay: "/payment/instapay-rejected.svg" },
  awaiting: { wallet: "/payment/wallet-pending.svg", instapay: "/payment/instapay-pending.svg" },
};

function methodName(method: string | null | undefined): string {
  switch ((method ?? "").toLowerCase()) {
    case "cash":
      return "الدفع عند الاستلام";
    case "instapay":
      return "انستا باي";
    case "wallet":
    case "mobilewallet":
      return "محفظة إلكترونية";
    default:
      return "طريقة الدفع";
  }
}

/**
 * The review screen: what the tenant says about this order's payment, in the
 * customer's words, with the illustration that matches the method and the state.
 */
export function PaymentReviewView({ orderId }: { orderId: string }) {
  const { authFetch, lang, orders, ready, sessionStatus, t } = useApp();
  // The route may carry the printed "#ORD-..." form, percent-encoded
  const ref = canonicalOrderRef(orderId);
  const local =
    orders.find((entry) => sameOrderRef(entry.id, ref) || sameOrderRef(entry.orderId, ref)) ?? null;
  const [live, setLive] = useState<CustomerOrderDetails | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setLive(await orderApi.details(local?.orderId ?? ref, authFetch));
    } catch {
      setLive(null);
    } finally {
      setLoading(false);
    }
  }, [authFetch, local?.orderId, ref]);

  useEffect(() => {
    if (!ready || sessionStatus !== "active") return;
    void load();
  }, [load, ready, sessionStatus]);

  const method = (live?.payment?.paymentMethod ?? local?.paymentMethod ?? null) as string | null;
  const isCash = (method ?? "").toLowerCase() === "cash";
  const status =
    live?.payment?.paymentStatus ?? (local?.paymentStatus != null ? CODE_STATUS[local.paymentStatus] : null);
  const state = reviewState(status, isCash);
  const isWallet = ["wallet", "mobilewallet"].includes((method ?? "").toLowerCase());
  const art = state === "cash" || state === "other" ? null : ART[state][isWallet ? "wallet" : "instapay"];
  const total = live?.payment?.amount ?? local?.total ?? 0;
  const number = displayOrderRef(live?.displayOrderNumber ?? live?.orderNumber ?? local?.id ?? ref);
  const createdAt = live?.createdAtLocal ?? live?.createdAtUtc ?? local?.createdAt;

  const copy: Record<ReviewState, { title: string; body: string }> = {
    pending: {
      title: "جاري مراجعة إيصال الدفع",
      body: "تم استلام إيصال الدفع بنجاح! فريقنا يراجع بيانات الدفع دلوقتي، وهنحدّث حالة طلبك بمجرد التأكد من العملية",
    },
    confirmed: {
      title: "تم تأكيد الدفع",
      body: "تم التحقق من إيصال الدفع بنجاح وتم تأكيد عملية الطلب",
    },
    rejected: {
      title: "تعذر تأكيد الدفع",
      body: "لم نتمكن من تأكيد عملية الدفع. راجع بيانات التحويل وتأكد من صحة الإيصال ثم ارفعه مرة أخرى",
    },
    awaiting: {
      title: "مستنيين إيصال الدفع",
      body: "الطلب محتاج إيصال التحويل عشان نبدأ نجهزه. ارفع صورة الإيصال من صفحة الإثبات.",
    },
    cash: {
      title: "الدفع عند الاستلام",
      body: "هتدفع نقداً للمندوب عند وصول الطلب.",
    },
    other: {
      title: "حالة الدفع",
      body: "حالة الدفع على الطلب ده اتغيرت، راجع تفاصيل الطلب.",
    },
  };

  const chip =
    state === "pending"
      ? { label: "قيد المراجعة", tone: "bg-brand-soft text-brand", Icon: Clock }
      : state === "confirmed"
        ? { label: "تم التأكيد", tone: "bg-success-soft text-success", Icon: CheckCircle2 }
        : state === "rejected"
          ? { label: "تم رفض الإيصال", tone: "bg-danger-soft text-danger", Icon: FileWarning }
          : state === "awaiting"
            ? { label: "مستني الإيصال", tone: "bg-cream-100 text-ink", Icon: ReceiptText }
            : { label: "الدفع عند الاستلام", tone: "bg-cream-100 text-ink", Icon: Wallet };

  if (!ready || (loading && !local && !live)) {
    return (
      <div className="shell flex min-h-[60vh] items-center justify-center py-8">
        <LoadingIndicator className="size-16" />
      </div>
    );
  }

  return (
    <div className="pb-24 lg:pb-10">
      <div className="shell px-4 lg:px-0">
        <div className="mx-auto max-w-[560px]">
          <div className="flex items-center justify-between gap-3 pt-4">
            <BackButton href="/orders" label="رجوع" className="size-11 rounded-full bg-white text-ink shadow-soft" />
            <h1 className="min-w-0 flex-1 text-center text-lg font-extrabold">{t("مراجعة الدفع")}</h1>
            <span aria-hidden className="size-11 shrink-0" />
          </div>

          {!local && !live ? (
            <div className="card mt-4 p-6 text-center">
              <p className="text-sm font-extrabold">{t("مش لاقيين الطلب ده")}</p>
              <p className="mt-1 text-[11px] text-muted">{t("افتح الطلب من صفحة طلباتي.")}</p>
              <Link
                href="/orders"
                className="mt-4 inline-flex h-11 items-center justify-center rounded-2xl bg-brand px-5 text-xs font-extrabold text-brand-contrast"
              >
                {t("طلباتي")}
              </Link>
            </div>
          ) : (
            <>
              {art ? (
                <div className="relative mx-auto mt-2 aspect-[298/230] w-[86%]">
                  <Image src={art} alt="" fill sizes="(max-width: 640px) 86vw, 480px" className="object-contain" unoptimized priority />
                </div>
              ) : (
                <div className="mx-auto mt-6 grid size-20 place-items-center rounded-full bg-brand-soft text-brand">
                  <ReceiptText className="size-8" />
                </div>
              )}

              <h2
                className={`mt-3 text-center text-xl font-extrabold ${
                  state === "confirmed" ? "text-success" : state === "rejected" ? "text-danger" : "text-brand"
                }`}
              >
                {t(copy[state].title)}
              </h2>
              <p className="mt-2 text-center text-[12px] leading-6 text-muted">{t(copy[state].body)}</p>

              <section className="card mt-4 p-4">
                <h3 className="flex items-center gap-2 text-sm font-extrabold">
                  <ReceiptText className="size-4 text-brand" />
                  {t("ملخص الطلب")}
                </h3>
                <dl className="mt-3 space-y-2.5 text-[12px]">
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-muted">{t("رقم الطلب")}</dt>
                    <dd className="font-extrabold" dir="ltr">
                      {number}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-muted">{t("المبلغ المدفوع")}</dt>
                    <dd className="font-extrabold text-brand" dir="ltr">
                      {`${formatPrice(total)} ${t("جنيه")}`}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-muted">{t("طريقة الدفع")}</dt>
                    <dd className="font-extrabold">{t(methodName(method))}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-muted">{t("حالة الدفع")}</dt>
                    <dd>
                      <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-extrabold ${chip.tone}`}>
                        <chip.Icon className="size-3" />
                        {t(chip.label)}
                      </span>
                    </dd>
                  </div>
                  {createdAt ? (
                    <div className="flex items-center justify-between gap-3">
                      <dt className="text-muted">{t("وقت الإرسال")}</dt>
                      <dd className="font-extrabold">
                        {new Date(createdAt).toLocaleString(lang === "ar" ? "ar-EG" : "en-GB", {
                          day: "2-digit",
                          month: "short",
                          year: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </dd>
                    </div>
                  ) : null}
                </dl>
              </section>

              {state === "confirmed" ? (
                <Link
                  href={`/orders/${encodeURIComponent(canonicalOrderRef(local?.id ?? ref))}`}
                  className="mt-4 flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-brand text-sm font-extrabold text-brand-contrast"
                >
                  {t("متابعة حالة الطلب")}
                </Link>
              ) : state === "rejected" || state === "awaiting" ? (
                <Link
                  href={`/checkout/payment/proof?order=${encodeURIComponent(canonicalOrderRef(local?.id ?? ref))}`}
                  className="mt-4 flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-brand text-sm font-extrabold text-brand-contrast"
                >
                  {t(state === "rejected" ? "إعادة رفع الإيصال" : "ارفع إيصال الدفع")}
                </Link>
              ) : null}

              <Link
                href="/"
                className="mt-2.5 flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-brand/30 text-sm font-extrabold text-brand"
              >
                <Home className="size-4" />
                {t("العودة للرئيسية")}
              </Link>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
