"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, CloudUpload, Copy, Info, Timer } from "lucide-react";
import { useApp } from "@/components/providers";
import { BackButton } from "@/components/ui";
import { LoadingIndicator } from "@/components/loading-indicator";
import { RECEIPT_IMAGE_TYPES, MAX_UPLOAD_BYTES, validateImageFile } from "@/lib/media";
import { orderApi } from "@/lib/tenant-orders";
import { uploadPaymentProof } from "@/lib/tenant-orders";
import { fetchPaymentMethods, type StorefrontPaymentMethod } from "@/lib/api";
import type { PaymentProofEligibility } from "@/lib/orders-types";
import { formatPrice } from "@/lib/data";
import { canonicalOrderRef, displayOrderRef, sameOrderRef } from "@/lib/order-ref";

/** mm:ss from the tenant's own expiry, or null when it never said. */
function clock(seconds: number): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  return `${String(minutes).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}

/**
 * The proof has its own page: the method screen only picks a method, and this
 * screen shows where to send the money, takes the receipt and uploads it
 * straight to the tenant's storage.
 */
export function PaymentProofView({ orderId }: { orderId: string }) {
  const router = useRouter();
  const { authFetch, lang, orders, t, toast } = useApp();
  const ref = canonicalOrderRef(orderId);
  const order =
    orders.find((entry) => sameOrderRef(entry.id, ref) || sameOrderRef(entry.orderId, ref)) ?? null;

  const [eligibility, setEligibility] = useState<PaymentProofEligibility | null>(null);
  const [methods, setMethods] = useState<StorefrontPaymentMethod[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<"account" | "amount" | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Where to send the money, and whether this order may still take a receipt
  useEffect(() => {
    let stale = false;
    orderApi
      .proofEligibility(orderId, authFetch)
      .then((data) => {
        if (!stale) setEligibility(data);
      })
      .catch(() => {
        if (!stale) setEligibility(null);
      });
    fetchPaymentMethods()
      .then((list) => {
        if (!stale) setMethods(list);
      })
      .catch(() => {
        if (!stale) setMethods([]);
      });
    return () => {
      stale = true;
    };
  }, [authFetch, orderId]);

  // The countdown is the tenant's own deadline, never a guess
  useEffect(() => {
    const expires = eligibility?.paymentExpiresAtUtc;
    if (!expires) {
      setSecondsLeft(null);
      return;
    }
    const tick = () => {
      const left = Math.round((Date.parse(expires) - Date.now()) / 1000);
      setSecondsLeft(Number.isFinite(left) ? left : null);
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [eligibility?.paymentExpiresAtUtc]);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  const method = order?.paymentMethod ?? null;
  const meta = methods.find((entry) => entry.paymentMethod.toLowerCase() === String(method ?? "").toLowerCase()) ?? null;
  const accountIdentifier = meta?.accountIdentifier?.trim() || null;
  const instructions = (lang === "en" ? meta?.instructionsEn : meta?.instructionsAr)?.trim() || null;
  const amount = order?.total ?? null;

  const copy = async (value: string, which: "account" | "amount") => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(which);
      setTimeout(() => setCopied(null), 1800);
    } catch {
      setError(t("مقدرناش ننسخ، انسخ القيمة يدوياً: {value}", { value }));
    }
  };

  const pick = (picked?: File) => {
    if (!picked) return;
    const check = validateImageFile(picked, RECEIPT_IMAGE_TYPES, MAX_UPLOAD_BYTES);
    if (!check.ok) {
      setError(
        check.reason === "type"
          ? t("ارفع صورة بصيغة JPG أو PNG أو HEIC.")
          : t("حجم الصورة أكبر من الحد المسموح، اختار صورة أصغر."),
      );
      return;
    }
    if (preview) URL.revokeObjectURL(preview);
    setPreview(URL.createObjectURL(picked));
    setFile(picked);
    setError("");
  };

  const submit = async () => {
    if (busy) return;
    if (!file) {
      setError(t("ارفع صورة إيصال التحويل الأول."));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await uploadPaymentProof(authFetch, orderId, file, file.name || "receipt.jpg", file.type || "image/jpeg", {
        ...(order?.orderId ? { orderId: order.orderId } : {}),
        ...(eligibility?.lastRejectionReason ? { retryReason: eligibility.lastRejectionReason } : {}),
      });
      router.push(`/orders/${encodeURIComponent(canonicalOrderRef(order?.id ?? ref))}/payment`);
    } catch {
      setError(t("مقدرناش نرفع الإيصال، جرّب تاني."));
      toast(t("مقدرناش نرفع الإيصال، جرّب تاني."), "info");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pb-24 lg:pb-10">
      <div className="shell px-4 lg:px-0">
        <div className="mx-auto max-w-[560px]">
          <div className="flex items-center justify-between gap-3 pt-4">
            <BackButton href="/checkout/payment" label="رجوع" className="size-11 rounded-full bg-white text-ink shadow-soft" />
            <div className="min-w-0 flex-1 text-center">
              <h1 className="text-lg font-extrabold">{t("اثبات التحويل ورفع الايصال")}</h1>
              <p className="mt-0.5 text-[11px] font-semibold text-muted">{t("صفحة مستقلة")}</p>
            </div>
            <span aria-hidden className="size-11 shrink-0" />
          </div>

          <div className="mt-3 flex items-center justify-between gap-2">
            {order ? (
              <span className="rounded-full border border-brand/25 bg-white px-3 py-1.5 text-[11px] font-extrabold text-brand">
                {t("طلب {number}", { number: order.orderId ?? order.id })}
              </span>
            ) : (
              <span />
            )}
            {secondsLeft !== null ? (
              <span
                className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[12px] font-extrabold ${
                  secondsLeft <= 60 ? "bg-danger-soft text-danger" : "bg-brand-soft text-brand"
                }`}
                dir="ltr"
              >
                <Timer className="size-3.5" />
                {clock(secondsLeft)}
              </span>
            ) : null}
          </div>

          <section className="card mt-3 p-4">
            <h2 className="flex items-center gap-2 text-sm font-extrabold">
              <span className="grid size-6 place-items-center rounded-full bg-brand-soft text-[11px] text-brand">1</span>
              {t("بيانات التحويل")}
            </h2>
            <div className="mt-3 space-y-2.5">
              <div className="rounded-2xl border border-line bg-cream-50 p-3">
                <p className="text-[10px] font-semibold text-muted">{t("عنوان الحساب")}</p>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <p className="min-w-0 flex-1 truncate text-sm font-extrabold" dir="ltr">
                    {accountIdentifier ?? t("هيظهر هنا بعد ما الطلب يتأكد")}
                  </p>
                  {accountIdentifier ? (
                    <button
                      type="button"
                      onClick={() => void copy(accountIdentifier, "account")}
                      className="flex shrink-0 items-center gap-1 rounded-lg bg-brand px-2.5 py-1.5 text-[10px] font-extrabold text-brand-contrast"
                    >
                      {copied === "account" ? <Check className="size-3" /> : <Copy className="size-3" />}
                      {copied === "account" ? t("تم النسخ") : t("نسخ")}
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="rounded-2xl border border-line bg-cream-50 p-3">
                <p className="text-[10px] font-semibold text-muted">{t("المبلغ المطلوب تحويله")}</p>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <p className="text-sm font-extrabold" dir="ltr">
                    {amount == null ? "—" : `${formatPrice(amount)} ${t("جنيه")}`}
                  </p>
                  {amount != null ? (
                    <button
                      type="button"
                      onClick={() => void copy(String(amount), "amount")}
                      className="flex shrink-0 items-center gap-1 rounded-lg border border-brand/30 px-2.5 py-1.5 text-[10px] font-extrabold text-brand"
                    >
                      {copied === "amount" ? <Check className="size-3" /> : <Copy className="size-3" />}
                      {copied === "amount" ? t("تم النسخ") : t("نسخ")}
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
            {instructions ? (
              <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-5 text-muted">
                <Info className="mt-0.5 size-3.5 shrink-0" />
                {instructions}
              </p>
            ) : null}
          </section>

          <section className="card mt-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-extrabold">
                <span className="grid size-6 place-items-center rounded-full bg-brand-soft text-[11px] text-brand">2</span>
                {t("إرفاق لقطة شاشة الإيصال")}
              </h2>
              <span className="rounded-full bg-cream-100 px-2 py-1 text-[10px] font-bold text-muted" dir="ltr">
                ≤ {Math.round((MAX_UPLOAD_BYTES) / (1024 * 1024))}MB
              </span>
            </div>

            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/heic,image/heif"
              className="hidden"
              onChange={(event) => pick(event.target.files?.[0])}
            />
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className={`mt-3 flex min-h-[170px] w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-4 py-6 transition ${
                file ? "border-success/50 bg-success-soft/30" : "border-brand/40 bg-brand-soft/20 hover:bg-brand-soft/35"
              }`}
            >
              {file && preview ? (
                <>
                  <span className="text-[12px] font-extrabold text-success">{file.name}</span>
                  <span className="text-[10px] font-semibold text-muted">{t("اضغط لتغيير الصورة")}</span>
                </>
              ) : (
                <>
                  <span className="grid size-12 place-items-center rounded-full bg-brand text-brand-contrast">
                    <CloudUpload className="size-5" />
                  </span>
                  <span className="text-sm font-extrabold text-brand">{t("اضغط لرفع صورة إيصال الدفع")}</span>
                  <span className="text-[10px] font-semibold text-muted">{t("يتم ضغط الصورة تلقائياً قبل الرفع")}</span>
                </>
              )}
            </button>
            {eligibility && !eligibility.canUpload ? (
              <p role="alert" className="mt-3 rounded-xl bg-danger-soft px-3 py-2 text-[11px] font-bold text-danger">
                {t("الطلب ده مش بيقبل إيصال دلوقتي، راجع حالة الدفع.")}
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="mt-3 rounded-xl bg-danger-soft px-3 py-2 text-[11px] font-bold text-danger">
                {error}
              </p>
            ) : null}
          </section>

          <button
            type="button"
            onClick={() => void submit()}
            disabled={busy || (eligibility ? !eligibility.canUpload : false)}
            className="mt-4 flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-brand text-sm font-extrabold text-brand-contrast transition hover:bg-brand-dark disabled:opacity-60"
          >
            {busy ? (
              <LoadingIndicator className="size-6" />
            ) : (
              <>
                <ArrowLeft className="size-4 ltr:rotate-180" />
                {t("ارسال ايصال الدفع ومتابعة الطلب")}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
