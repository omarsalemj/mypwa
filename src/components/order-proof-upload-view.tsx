"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, Clock, FileText, UploadCloud } from "lucide-react";
import { useApp } from "@/components/providers";
import { LoadingIndicator } from "@/components/loading-indicator";
import { Breadcrumbs, Button, MobilePageHeader } from "@/components/ui";
import { authTransport } from "@/lib/api";
import { formatPrice, toArabicDigits } from "@/lib/data";
import { compressReceiptImage, RECEIPT_IMAGE_TYPES, validateImageFile } from "@/lib/media";
import { canonicalOrderRef, displayOrderRef, sameOrderRef } from "@/lib/order-ref";
import { orderApi, proofErrorMessage } from "@/lib/tenant-orders";
import { TenantApiError } from "@/lib/tenant-menu";
import type { PaymentProofEligibility } from "@/lib/orders-types";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Receipt = { name: string; size: number; url: string; file: Blob };

// Why the upload page is closed, as the tenant's own answer says
type Blocked = "submitted" | "confirmed" | "attempts" | "expired" | "state";

function blockedReason(eligibility: PaymentProofEligibility): Blocked | null {
  if (eligibility.canUpload) return null;
  if (eligibility.paymentStatus === "ProofSubmitted") return "submitted";
  if (eligibility.paymentStatus === "PaymentConfirmed" || eligibility.paymentStatus === "CashDue") {
    return "confirmed";
  }
  if (eligibility.maxAttempts > 0 && eligibility.attemptCount >= eligibility.maxAttempts) {
    return "attempts";
  }
  if (eligibility.paymentStatus === "Voided" || eligibility.paymentStatus === "Refunded") return "state";
  return "state";
}

// Seconds left before the tenant stops accepting a proof, refreshed once a second
function useCountdown(deadline: string | null): number | null {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    if (!deadline) {
      setLeft(null);
      return;
    }
    const end = Date.parse(deadline);
    if (!Number.isFinite(end)) {
      setLeft(null);
      return;
    }
    const tick = () => setLeft(Math.max(0, Math.round((end - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [deadline]);
  return left;
}

function clockText(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

export function OrderProofUploadView({ orderRef }: { orderRef: string }) {
  const router = useRouter();
  const { orders, ready, lang, t, customer, authFetch, submitOrderProof } = useApp();
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [eligibility, setEligibility] = useState<PaymentProofEligibility | null>(null);
  const [checking, setChecking] = useState(true);
  const [checkFailed, setCheckFailed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const decodedRef = canonicalOrderRef(orderRef);
  const matchedOrder =
    orders.find(
      (item) => sameOrderRef(item.id, decodedRef) || sameOrderRef(item.orderId, decodedRef),
    ) ?? null;
  // The route can be opened for an order this browser never placed
  const apiOrderId = matchedOrder?.orderId
    ?? (UUID_PATTERN.test(decodedRef) ? decodedRef : null);

  const live = authTransport() === "live" && customer !== null;

  const check = useCallback(async () => {
    if (!live || !apiOrderId) {
      // Without a live session there is nothing to ask; the local order carries on
      setChecking(false);
      return;
    }
    setChecking(true);
    try {
      const answer = await orderApi.proofEligibility(apiOrderId, authFetch);
      setEligibility(answer);
      setCheckFailed(false);
    } catch (failure) {
      // A refusal is the server saying this order cannot take a proof right now
      if (failure instanceof TenantApiError && failure.status === 422) {
        setEligibility({
          orderId: apiOrderId,
          canUpload: false,
          paymentStatus: null,
          attemptCount: 0,
          maxAttempts: 0,
          paymentExpiresAtUtc: matchedOrder?.paymentExpiresAtUtc ?? null,
          lastRejectionReason: null,
          requiresVerificationProof: true,
        });
      } else {
        setCheckFailed(true);
      }
    } finally {
      setChecking(false);
    }
  }, [apiOrderId, authFetch, live, matchedOrder?.paymentExpiresAtUtc]);

  useEffect(() => {
    void check();
  }, [check]);

  const deadline = eligibility?.paymentExpiresAtUtc ?? matchedOrder?.paymentExpiresAtUtc ?? null;
  const secondsLeft = useCountdown(deadline);
  const blocked = eligibility ? blockedReason(eligibility) : null;
  const attemptsLeft =
    eligibility && eligibility.maxAttempts > 0
      ? Math.max(0, eligibility.maxAttempts - eligibility.attemptCount)
      : null;
  const retryReason = eligibility?.lastRejectionReason?.trim() || undefined;

  useEffect(() => {
    return () => {
      if (receipt?.url) URL.revokeObjectURL(receipt.url);
    };
  }, [receipt]);

  if (!ready) {
    return (
      <div className="shell flex min-h-[60vh] items-center justify-center py-8">
        <LoadingIndicator className="size-16" />
      </div>
    );
  }

  const pickFile = async (file?: File) => {
    if (!file) return;
    const check = validateImageFile(file, RECEIPT_IMAGE_TYPES);
    if (!check.ok) {
      setError(
        check.reason === "type"
          ? "ارفع صورة بصيغة JPG أو PNG."
          : "حجم الصورة أكبر من 5 ميجا، اختار صورة أصغر.",
      );
      return;
    }
    setError("");
    try {
      // The server checks magic bytes, so the browser sends one it decoded itself
      const compressed = await compressReceiptImage(file);
      if (receipt?.url) URL.revokeObjectURL(receipt.url);
      setReceipt({
        name: compressed.name,
        size: compressed.blob.size,
        url: URL.createObjectURL(compressed.blob),
        file: compressed.blob,
      });
    } catch {
      // A browser that cannot decode this file at all cannot send it either;
      // HEIC outside Safari is the case that reaches a customer
      if (/hei[cf]/i.test(file.type)) {
        setError("الصورة دي مش مقروءة هنا. لو بصيغة HEIC حوّلها لـ JPG وجرب تاني.");
        return;
      }
      if (receipt?.url) URL.revokeObjectURL(receipt.url);
      setReceipt({ name: file.name, size: file.size, url: URL.createObjectURL(file), file });
    }
  };

  const submit = async () => {
    if (!receipt) {
      setError("ارفع صورة إثبات الدفع الأول قبل تأكيد الطلب.");
      return;
    }
    if (submitting) return;
    setSubmitting(true);
    setProgress(0);
    const target = matchedOrder ?? {
      id: decodedRef,
      orderId: apiOrderId ?? undefined,
    };
    const ok = await submitOrderProof(
      target,
      new File([receipt.file], receipt.name, { type: "image/webp" }),
      retryReason,
      setProgress,
    );
    setSubmitting(false);
    setProgress(null);
    if (ok) {
      router.push(
        matchedOrder
          ? `/orders/${encodeURIComponent(canonicalOrderRef(matchedOrder.id))}/payment`
          : "/orders",
      );
    }
  };

  // An order number is a Latin identifier: print it as-is, isolated from the RTL line
  const displayOrderNumber = matchedOrder ? displayOrderRef(matchedOrder.id) : null;
  const total = matchedOrder?.total ?? null;

  return (
    <div className="pb-10">
      <MobilePageHeader title="رفع إثبات الدفع" backHref="/orders" />

      <div className="shell lg:pt-8">
        <div className="hidden items-center justify-between lg:flex">
          <Breadcrumbs
            items={[
              { label: "الرئيسية", href: "/" },
              { label: "طلباتي", href: "/orders" },
              { label: "إثبات الدفع" },
            ]}
          />
          <Link
            href="/orders"
            className="flex items-center gap-1.5 text-sm font-bold text-brand transition hover:text-brand-dark"
          >
            {t("العودة لطلباتي")}
            <ChevronLeft className="size-4 ltr:rotate-180" />
          </Link>
        </div>

        <div className="mx-auto mt-4 max-w-xl lg:mt-8">
          <div className="card p-5 lg:p-6">
            <div className="flex items-center justify-between gap-3">
              <h1 className="flex items-center gap-2 text-lg font-extrabold">
                <FileText className="size-5 text-brand" />
                {t("إثبات الدفع")}
              </h1>
              {displayOrderNumber ? (
                <span className="rounded-full bg-brand-soft px-3 py-1 text-xs font-bold text-brand">
                  {t("طلب رقم")} {displayOrderNumber}
                </span>
              ) : null}
            </div>

            {total !== null ? (
              <div className="mt-4 flex items-center justify-between rounded-2xl bg-cream-50 px-4 py-3 text-xs">
                <span className="font-bold text-ink">
                  {matchedOrder ? t(matchedOrder.title) : t("إجمالي الطلب")}
                </span>
                <span className="font-extrabold text-brand">
                  {lang === "ar" ? toArabicDigits(formatPrice(total)) : formatPrice(total)}{" "}
                  {t("ج.م")}
                </span>
              </div>
            ) : null}

            {checking ? (
              <div className="mt-6 flex items-center justify-center py-10">
                <LoadingIndicator className="size-12" />
              </div>
            ) : blocked ? (
              <BlockedPanel
                reason={blocked}
                t={t}
                orderHref={
                  matchedOrder ? `/orders/${encodeURIComponent(canonicalOrderRef(matchedOrder.id))}` : "/orders"
                }
              />
            ) : (
              <>
                {retryReason ? (
                  <p className="mt-4 rounded-xl bg-pink-soft px-3 py-2 text-[11px] font-semibold text-brand-dark">
                    {t("الإيصال اللي قبل كده اترفض:")} {retryReason}
                  </p>
                ) : null}

                <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-semibold text-muted">
                  {attemptsLeft !== null ? (
                    <span>
                      {t("محاولات متبقية")}: {lang === "ar" ? toArabicDigits(String(attemptsLeft)) : attemptsLeft}
                    </span>
                  ) : null}
                  {secondsLeft !== null ? (
                    <span className="flex items-center gap-1">
                      <Clock className="size-3.5" />
                      {secondsLeft > 0
                        ? `${t("متبقي لرفع الإيصال")} ${clockText(secondsLeft)}`
                        : t("انتهت مدة رفع الإيصال")}
                    </span>
                  ) : null}
                </div>

                <p className="mt-4 text-xs leading-6 text-muted">
                  {t("ارفع صورة إيصال التحويل واضحة عشان المطعم يراجع الدفع ويبدأ تجهيز طلبك.")}
                </p>

                <input
                  ref={inputRef}
                  type="file"
                  accept="image/png,image/jpeg"
                  className="hidden"
                  onChange={(event) => void pickFile(event.target.files?.[0])}
                />

                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className={`mt-4 flex min-h-[200px] w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed bg-brand-soft/20 px-4 py-6 transition ${
                    receipt ? "border-success/50" : "border-brand/40 hover:bg-brand-soft/35"
                  }`}
                >
                  {receipt ? (
                    <>
                      <span className="relative h-28 w-24 overflow-hidden rounded-lg border border-line bg-white">
                        <Image
                          src={receipt.url}
                          alt={t("إيصال الدفع")}
                          fill
                          sizes="96px"
                          className="object-cover"
                          unoptimized
                        />
                      </span>
                      <span className="line-1 max-w-[240px] text-xs font-bold">{receipt.name}</span>
                      <span className="flex items-center gap-1 text-[10px] font-semibold text-success">
                        <Check className="size-3.5" />
                        {t("تم اختيار الصورة")} — {(receipt.size / 1024 / 1024).toFixed(1)} {t("ميجابايت")}
                      </span>
                      <span className="text-[10px] font-bold text-brand underline underline-offset-2">
                        {t("تغيير الصورة")}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="grid size-14 place-items-center rounded-full bg-brand text-white shadow-soft">
                        <UploadCloud className="size-7" />
                      </span>
                      <span className="text-sm font-extrabold">{t("ارفع إيصال الدفع")}</span>
                      <span className="text-[10px] text-muted">{t("بحد أقصى 5 ميجا — JPG، PNG")}</span>
                    </>
                  )}
                </button>

                {error ? (
                  <p className="mt-3 rounded-xl bg-pink-soft px-3 py-2 text-[11px] font-semibold text-brand-dark">
                    {t(error)}
                  </p>
                ) : null}
                {checkFailed ? (
                  <p className="mt-3 rounded-xl bg-pink-soft px-3 py-2 text-[11px] font-semibold text-brand-dark">
                    {t("مقدرناش نتأكد من حالة الدفع، جرّب تاني.")}
                  </p>
                ) : null}

                {progress !== null ? (
                  <div className="mt-4">
                    <div
                      className="h-2 w-full overflow-hidden rounded-full bg-brand-soft"
                      role="progressbar"
                      aria-valuenow={progress}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <div
                        className="h-full rounded-full bg-brand transition-all"
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                    <p className="mt-1 text-center text-[10px] font-bold text-brand">
                      {lang === "ar" ? toArabicDigits(String(progress)) : progress}%
                    </p>
                  </div>
                ) : null}

                <Button
                  block
                  className="mt-5"
                  disabled={submitting || secondsLeft === 0}
                  onClick={() => void submit()}
                >
                  <Check className="size-4" />
                  {submitting ? t("جاري رفع الإيصال...") : t("إرسال إثبات الدفع")}
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// The closed states, each naming what the customer can do next
function BlockedPanel({
  reason,
  t,
  orderHref,
}: {
  reason: Blocked;
  t: (key: string) => string;
  orderHref: string;
}) {
  const copy: Record<Blocked, { title: string; body: string }> = {
    submitted: {
      title: "إيصالك وصل ومستني مراجعة المطعم",
      body: "مش محتاج ترفع حاجة تانية، هيتأكد الدفع وتقدر تتابع الطلب من صفحته.",
    },
    confirmed: {
      title: "الدفع متأكد بالفعل",
      body: "الطلب ده مش محتاج إيصال، تقدر تتابع حالته من صفحته.",
    },
    attempts: {
      title: "خلاص استنفدت محاولات رفع الإيصال",
      body: "الحد الأقصى للمحاولات خلص. اعمل طلب جديد أو كلم المطعم.",
    },
    expired: {
      title: "انتهت مدة رفع الإيصال",
      body: "الوقت المخصص للدفع خلص، اعمل طلب جديد عشان تكمل.",
    },
    state: {
      title: "الطلب ده مش بياخد إيصال دلوقتي",
      body: "حالة الطلب أو الدفع مش بتسمح برفع إيصال. تابع الطلب من صفحته.",
    },
  };
  const text = copy[reason];
  return (
    <div className="mt-5 rounded-2xl bg-cream-50 p-4">
      <p className="text-sm font-extrabold text-ink">{t(text.title)}</p>
      <p className="mt-1 text-[11px] leading-6 text-muted">{t(text.body)}</p>
      <Link
        href={orderHref}
        className="mt-3 inline-flex items-center gap-1.5 text-xs font-bold text-brand underline underline-offset-2"
      >
        {t("العودة لطلباتي")}
        <ChevronLeft className="size-3.5 ltr:rotate-180" />
      </Link>
    </div>
  );
}
