"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import {
  Banknote,
  Check,
  Copy,
  FileSearch,
  FileText,
  Info,
  ShieldCheck,
  UploadCloud,
  Wallet,
  X,
} from "lucide-react";
import { apiPaymentMethod, useApp } from "@/components/providers";
import { ProfileIncompleteError } from "@/lib/tenant-orders";
import {
  apiConfigured,
  fetchPaymentMethodCodes,
  fetchPaymentMethods,
  type StorefrontPaymentMethod,
} from "@/lib/api";
import { CartSummary } from "@/components/cart-summary";
import { LoadingIndicator } from "@/components/loading-indicator";
import { CheckoutShell, Button } from "@/components/ui";
import { useDialogFocus } from "@/hooks/use-dialog-focus";

type MethodId = "cash" | "instapay" | "wallet";

const methods: {
  id: MethodId;
  title: string;
  subtitle: string;
  tile: string;
  icon: React.ReactNode;
}[] = [
  {
    id: "cash",
    title: "الدفع عند الاستلام",
    subtitle: "ادفع نقداً عند وصول الطلب",
    tile: "bg-success-soft text-success",
    icon: <Banknote className="size-5" />,
  },
  {
    id: "instapay",
    title: "انستا باي",
    subtitle: "تحويل فوري عبر انستا باي",
    tile: "bg-[#fbe7f0] text-[#b11b64]",
    icon: <span className="text-[11px] font-extrabold tracking-tight">IP</span>,
  },
  {
    id: "wallet",
    title: "محفظة إلكترونية",
    subtitle: "فودافون كاش وغيرها",
    tile: "bg-[#fff2d6] text-[#c98a04]",
    icon: <Wallet className="size-5" />,
  },
];

export function PaymentView() {
  const router = useRouter();
  const { toast, t, lang, fulfilment, clearCart, lines, placeOrder, checkoutTotals } = useApp();
  const [method, setMethod] = useState<MethodId>("instapay");
  // Codes the tenant accepts; null until known, then the list is filtered to match.
  const [allowedCodes, setAllowedCodes] = useState<string[] | null>(null);
  const [methodDetails, setMethodDetails] = useState<StorefrontPaymentMethod[] | null>(null);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [copied, setCopied] = useState(false);
  const submittedRef = useRef(false);

  useEffect(() => {
    let alive = true;
    const load = apiConfigured()
      ? fetchPaymentMethods().then((items) => {
          if (!alive || items.length === 0) return;
          setAllowedCodes(items.map((item) => item.paymentMethod));
          setMethodDetails(items);
        })
      : fetchPaymentMethodCodes().then((codes) => {
          if (alive && codes.length > 0) setAllowedCodes(codes);
        });
    load.catch(() => {
      // Keep every method when the tenant list can't be read.
    });
    return () => {
      alive = false;
    };
  }, []);

  const visibleMethods = allowedCodes
    ? methods.filter((item) => allowedCodes.includes(apiPaymentMethod(item.id)))
    : methods;
  const activeMethod = visibleMethods.some((item) => item.id === method)
    ? method
    : (visibleMethods[0]?.id ?? method);
  useEffect(() => {
    if (activeMethod !== method) setMethod(activeMethod);
  }, [activeMethod, method]);

  const selectedMeta =
    methodDetails?.find((item) => item.paymentMethod === apiPaymentMethod(activeMethod)) ?? null;
  const requiresProof = selectedMeta
    ? Boolean(selectedMeta.requiresVerificationProof)
    : activeMethod === "instapay";
  const accountIdentifier = selectedMeta?.accountIdentifier?.trim() || "01010010010";
  const instructions =
    (lang === "en" ? selectedMeta?.instructionsEn : selectedMeta?.instructionsAr)?.trim() || null;

  const finalize = async () => {
    if (submittedRef.current) return;
    submittedRef.current = true;
    setSubmitting(true);

    let order = null;
    try {
      order = await placeOrder(activeMethod, null);
    } catch (error) {
      // The profile gate keeps the attempt and its key, so finishing the profile
      // and coming back places this order instead of starting a second one
      if (error instanceof ProfileIncompleteError) {
        router.push(`/profile/edit?next=${encodeURIComponent("/checkout/payment")}`);
        return;
      }
      submittedRef.current = false;
      setSubmitting(false);
      toast(t("تعذر إتمام الطلب، جرّب تاني"), "error");
      return;
    }
    if (!order) {
      submittedRef.current = false;
      setSubmitting(false);
      // placeOrder already toasted the real reason (branch closed
      if (lines.length === 0) {
        toast(t("سلتك فاضية"), "info");
        router.push("/cart");
      }
      return;
    }

    clearCart(true);
    // The proof is uploaded on its own page, never on the method screen; the
    // server's own answer wins over the method's when it gave one
    if (order.requiresPaymentProof ?? requiresProof) {
      router.push(`/orders/${encodeURIComponent(order.id)}/upload-proof`);
      return;
    }
    if (order.paymentStatus === 1) {
      router.push("/orders");
      return;
    }
    toast(t("تم تأكيد طلبك بنجاح، جاري تحضيره الآن"), "info");
    router.push(`/orders/${encodeURIComponent(order.id)}/tracking`);
  };

  const confirm = () => {
    if (submitting || submittedRef.current) return;
    if (lines.length === 0) {
      toast(t("سلتك فاضية"), "info");
      router.push("/cart");
      return;
    }
    void finalize();
  };

  const copyNumber = async () => {
    try {
      await navigator.clipboard.writeText(accountIdentifier);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      if (accountIdentifier === "01010010010") {
        setError("انسخ الرقم يدوياً: 01010010010");
      } else {
        setError(t("انسخ الحساب يدوياً: {account}", { account: accountIdentifier }));
      }
    }
  };

  return (
    <>
      <div aria-hidden={submitting} inert={submitting}>
        <CheckoutShell
        activeStep={2}
        title="اختار طريقة الدفع اللي تريحك"
        subtitle="كل طرق الدفع آمنة، اختار الأسهل ليك وأكد طلبك."
        backHref={fulfilment === "pickup" ? "/checkout/branch" : "/checkout/delivery"}
        backLabel={fulfilment === "pickup" ? "الرجوع للفرع" : "الرجوع للتوصيل"}
        breadcrumb={[
          { label: "الرئيسية", href: "/" },
          { label: "السلة", href: "/cart" },
          { label: "الدفع" },
        ]}
        mobileTitle="طريقة الدفع"
        main={
          <>
            <div className="card p-4 lg:p-6">
              <p className="text-[11px] font-semibold text-muted">{t("عنوان أو فرع")}</p>

              <div className="motion-stagger mt-4 space-y-2.5">
                {visibleMethods.map((item) => {
                  const active = activeMethod === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setMethod(item.id);
                        setError("");
                      }}
                      aria-pressed={active}
                      className={`flex w-full items-center gap-3 rounded-2xl border-2 bg-white p-3.5 text-start transition ${
                        active ? "border-brand bg-brand-soft/20" : "border-line hover:border-brand/30"
                      }`}
                    >
                      <span className={`grid size-11 shrink-0 place-items-center rounded-xl ${item.tile}`}>
                        {item.icon}
                      </span>
                      <span className="flex-1">
                        <span className="block text-sm font-extrabold">{t(item.title)}</span>
                        <span className="mt-0.5 block text-[11px] text-muted">{t(item.subtitle)}</span>
                      </span>
                      <span
                        className={`grid size-5 shrink-0 place-items-center rounded-full border-2 ${
                          active ? "border-brand" : "border-[#d8c9bc]"
                        }`}
                      >
                        {active ? <span className="size-2.5 rounded-full bg-brand" /> : null}
                      </span>
                    </button>
                  );
                })}
              </div>

            </div>
          </>
        }
        aside={
          <CartSummary
            showCoupon={false}
            showLoyalty={false}
            delivery={fulfilment === "delivery"}
            ctaLabel="تأكيد الطلب"
            ctaAmount={checkoutTotals.total}
            ctaDisabled={submitting}
            onCta={confirm}
            note="بالضغط على تأكيد الطلب، أنت موافق على الشروط والأحكام."
          />
        }
      />
      </div>

      {submitting ? (
        <div
          aria-busy="true"
          aria-live="polite"
          className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-4 bg-cream/85 p-6 text-center backdrop-blur-sm"
        >
          <LoadingIndicator
            className="size-16"
            label={t(
              requiresProof
                ? "جاري تأكيد طلبك ورفع إثبات الدفع..."
                : "جاري تأكيد طلبك...",
            )}
          />
          <p className="text-base font-extrabold text-ink">
            {t(
              requiresProof
                ? "جاري تأكيد طلبك ورفع إثبات الدفع..."
                : "جاري تأكيد طلبك...",
            )}
          </p>
          <p className="text-xs text-muted">
            {t("من فضلك انتظر لحظة، جاري تحويلك...")}
          </p>
        </div>
      ) : null}

    </>
  );
}
