"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, FileText, UploadCloud } from "lucide-react";
import { useApp } from "@/components/providers";
import { LoadingIndicator } from "@/components/loading-indicator";
import { Breadcrumbs, Button, MobilePageHeader } from "@/components/ui";
import { formatPrice, toArabicDigits } from "@/lib/data";
import { RECEIPT_IMAGE_TYPES, validateImageFile } from "@/lib/media";
import { canonicalOrderRef, displayOrderRef, sameOrderRef } from "@/lib/order-ref";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Receipt = { name: string; size: number; url: string; file: File };

export function OrderProofUploadView({ orderRef }: { orderRef: string }) {
  const router = useRouter();
  const { orders, ready, lang, t, submitOrderProof } = useApp();
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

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

  const decodedRef = canonicalOrderRef(orderRef);
  const matchedOrder =
    orders.find(
      (item) => sameOrderRef(item.id, decodedRef) || sameOrderRef(item.orderId, decodedRef),
    ) ?? null;

  const pickFile = (file?: File) => {
    if (!file) return;
    const check = validateImageFile(file, RECEIPT_IMAGE_TYPES);
    if (!check.ok) {
      setError(
        check.reason === "type"
          ? "ارفع صورة بصيغة JPG أو PNG أو HEIC."
          : "حجم الصورة أكبر من 5 ميجا، اختار صورة أصغر.",
      );
      return;
    }
    setReceipt({
      name: file.name || "إيصال الدفع.jpg",
      size: file.size,
      url: URL.createObjectURL(file),
      file,
    });
    setError("");
  };

  const submit = async () => {
    if (!receipt) {
      setError("ارفع صورة إثبات الدفع الأول قبل تأكيد الطلب.");
      return;
    }
    if (submitting) return;
    setSubmitting(true);
    const target = matchedOrder ?? {
      id: decodedRef,
      orderId: UUID_PATTERN.test(decodedRef) ? decodedRef : undefined,
    };
    const ok = await submitOrderProof(target, receipt.file);
    setSubmitting(false);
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

            {matchedOrder ? (
              <div className="mt-4 flex items-center justify-between rounded-2xl bg-cream-50 px-4 py-3 text-xs">
                <span className="font-bold text-ink">{t(matchedOrder.title)}</span>
                <span className="font-extrabold text-brand">
                  {lang === "ar"
                    ? toArabicDigits(formatPrice(matchedOrder.total))
                    : formatPrice(matchedOrder.total)}{" "}
                  {t("ج.م")}
                </span>
              </div>
            ) : null}

            <p className="mt-4 text-xs leading-6 text-muted">
              {t("ارفع صورة إيصال التحويل واضحة عشان المطعم يراجع الدفع ويبدأ تجهيز طلبك.")}
            </p>

            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/heic,image/heif"
              className="hidden"
              onChange={(event) => pickFile(event.target.files?.[0])}
            />

            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className={`mt-4 flex min-h-[200px] w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed bg-brand-soft/20 px-4 py-6 transition ${
                receipt
                  ? "border-success/50"
                  : "border-brand/40 hover:bg-brand-soft/35"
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
                  <span className="line-1 max-w-[240px] text-xs font-bold">
                    {receipt.name === "إيصال الدفع.jpg"
                      ? t(receipt.name)
                      : receipt.name}
                  </span>
                  <span className="flex items-center gap-1 text-[10px] font-semibold text-success">
                    <Check className="size-3.5" />
                    {t("تم اختيار الصورة")} —{" "}
                    {(receipt.size / 1024 / 1024).toFixed(1)} {t("ميجابايت")}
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
                  <span className="text-sm font-extrabold">
                    {t("ارفع إيصال الدفع")}
                  </span>
                  <span className="text-[10px] text-muted">
                    {t("بحد أقصى 5 ميجا — JPG، PNG")}
                  </span>
                </>
              )}
            </button>

            {error ? (
              <p className="mt-3 rounded-xl bg-pink-soft px-3 py-2 text-[11px] font-semibold text-brand-dark">
                {t(error)}
              </p>
            ) : null}

            <Button
              block
              className="mt-5"
              disabled={submitting}
              onClick={() => void submit()}
            >
              <Check className="size-4" />
              {submitting ? t("جاري رفع الإيصال...") : t("إرسال إثبات الدفع")}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
