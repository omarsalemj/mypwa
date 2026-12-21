"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, UserRound } from "lucide-react";
import { useApp } from "@/components/providers";
import { BackLink, Breadcrumbs } from "@/components/ui";
import { LogoMark } from "@/components/logo";
import { LoadingIndicator } from "@/components/loading-indicator";
import { pendingReferralCode, clearPendingReferral } from "@/lib/referral";
import { postRegistrationDestination } from "@/lib/routes";

/** What GET /api/v1/account/me answers, only the parts this screen reads. */
type MePayload = {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  profileCompleted?: boolean;
};

/**
 * The registration step the OTP login hands over to: the tenant names a new
 * customer through POST /account/profile, and the address is a separate call,
 * so this screen collects the name and then sends him to the address step.
 */
export function RegisterView({ next = "/profile" }: { next?: string }) {
  const router = useRouter();
  const { t, lang, authFetch, sessionStatus, ready, toast } = useApp();
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [referral, setReferral] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // One read of what the tenant already holds; the guard must not gate loading
  const resumedRef = useRef(false);

  useEffect(() => {
    if (!ready) return;
    // No session means the OTP step never happened: sign-in is the way in
    if (sessionStatus === "signed-out") {
      setLoading(false);
      router.replace(`/login?next=${encodeURIComponent("/register")}`);
      return;
    }
    // A resumed registration keeps what the tenant already holds. The second run
    // (StrictMode remounts the effect) must still clear loading, or the screen
    // stays on its spinner forever in development.
    if (resumedRef.current) {
      setLoading(false);
      return;
    }
    resumedRef.current = true;
    let cancelled = false;
    (async () => {
      try {
        const response = await authFetch("/api/v1/account/me");
        const body = (await response.json().catch(() => null)) as
          | { isSuccess?: boolean; data?: MePayload }
          | null;
        const me = body?.isSuccess ? body.data : null;
        if (cancelled) return;
        // Finished already: this screen has nothing to collect
        if (me?.profileCompleted) {
          router.replace(next);
          return;
        }
        setFirstName(me?.firstName ?? "");
        setLastName(me?.lastName ?? "");
        setEmail(me?.email ?? "");
      } catch {
        // A failed read still leaves a usable form; the submit reports the truth
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authFetch, next, ready, router, sessionStatus]);

  const submit = async () => {
    if (saving) return;
    const first = firstName.trim();
    const last = lastName.trim();
    if (!first || !last) {
      setError(t("اكتب اسمك الأول واسم العائلة"));
      return;
    }
    setError("");
    setSaving(true);
    try {
      const referralCode = pendingReferralCode() ?? (referral.trim() || null);
      const response = await authFetch("/api/v1/account/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName: first,
          lastName: last,
          ...(email.trim() ? { email: email.trim() } : {}),
          ...(referralCode ? { referralCode } : {}),
        }),
      });
      const body = (await response.json().catch(() => null)) as
        | { isSuccess?: boolean; errors?: string[] | null }
        | null;
      if (!response.ok || !body?.isSuccess) {
        setError(t("مقدرناش نحفظ بياناتك، جرّب تاني"));
        return;
      }
      clearPendingReferral();
      // The address is the second half of registration, and it needs a map pin.
      // A registration that did not come from a cart must not end on a checkout.
      router.push(`/addresses/new?next=${encodeURIComponent(postRegistrationDestination(next))}`);
    } catch {
      setError(t("مقدرناش نحفظ بياناتك، جرّب تاني"));
      toast(t("مقدرناش نحفظ بياناتك، جرّب تاني"), "info");
    } finally {
      setSaving(false);
    }
  };

  const card = loading ? (
    <div className="flex min-h-[40vh] items-center justify-center">
      <LoadingIndicator className="size-14" />
    </div>
  ) : (
    <form
      className="card space-y-4 p-5 lg:p-6"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      noValidate
    >
      <div className="flex items-center gap-3">
        <span className="flex size-11 items-center justify-center rounded-2xl bg-brand-soft text-brand">
          <UserRound className="size-5" aria-hidden />
        </span>
        <div>
          <h2 className="text-base font-extrabold">{t("بياناتك الأساسية")}</h2>
          <p className="text-[11px] font-semibold text-muted">{t("الاسم ده هو اللي هيظهر في طلباتك")}</p>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="text-xs font-extrabold">{t("الاسم الأول")}</span>
          <input
            value={firstName}
            onChange={(event) => setFirstName(event.target.value)}
            autoComplete="given-name"
            className="mt-2 h-12 w-full rounded-xl border border-line bg-white px-3 text-sm font-bold outline-none transition focus:border-brand/45"
          />
        </label>
        <label className="block">
          <span className="text-xs font-extrabold">{t("اسم العائلة")}</span>
          <input
            value={lastName}
            onChange={(event) => setLastName(event.target.value)}
            autoComplete="family-name"
            className="mt-2 h-12 w-full rounded-xl border border-line bg-white px-3 text-sm font-bold outline-none transition focus:border-brand/45"
          />
        </label>
      </div>

      <label className="block">
        <span className="text-xs font-extrabold">{t("البريد الإلكتروني")}</span>
        <span className="ms-1 text-[10px] font-semibold text-muted">{t("اختياري")}</span>
        <input
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          type="email"
          inputMode="email"
          dir="ltr"
          autoComplete="email"
          className="mt-2 h-12 w-full rounded-xl border border-line bg-white px-3 text-sm font-bold outline-none transition focus:border-brand/45"
        />
      </label>

      <label className="block">
        <span className="text-xs font-extrabold">{t("كود الإحالة")}</span>
        <span className="ms-1 text-[10px] font-semibold text-muted">{t("اختياري")}</span>
        <input
          value={referral}
          onChange={(event) => setReferral(event.target.value)}
          dir="ltr"
          className="mt-2 h-12 w-full rounded-xl border border-line bg-white px-3 text-sm font-bold uppercase outline-none transition focus:border-brand/45"
        />
      </label>

      {error ? (
        <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-[11px] font-bold text-danger">
          {error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={saving}
        className="h-14 w-full rounded-2xl bg-brand text-sm font-extrabold text-brand-contrast transition hover:bg-brand-dark disabled:opacity-60"
      >
        {saving ? t("بنجهز حسابك…") : t("كمّل بياناتك واختار عنوانك")}
      </button>
    </form>
  );

  return (
    <div className="pb-10">
      <div className="relative mx-auto mt-6 flex h-14 max-w-[343px] items-center justify-center lg:hidden">
        <BackLink href="/login" className="absolute start-0 top-0" />
        <LogoMark className="motion-pop size-14" />
      </div>

      <div className="hidden lg:block lg:pt-8">
        <div className="shell">
          <div className="flex items-center justify-between">
            <Breadcrumbs items={[{ label: "الرئيسية", href: "/" }, { label: "حساب جديد" }]} />
            <Link
              href="/"
              className="flex items-center gap-1.5 text-sm font-bold text-brand transition hover:text-brand-dark"
            >
              {t("الرجوع للرئيسية")}
              <ChevronLeft className="size-4 rtl:rotate-180" />
            </Link>
          </div>
          <div className="mt-4 max-w-xl text-start">
            <h1 className="text-[34px] font-extrabold leading-[1.3]">{t("خطوة واحدة وتفعيل حسابك")}</h1>
            <p className="mt-2 text-sm leading-7 text-muted">
              {t("كمّل اسمك وبعدها اختار عنوانك على الخريطة، ونبدأ نجهز طلبك.")}
            </p>
          </div>
        </div>
      </div>

      <div className="shell mt-1 lg:mt-7">
        <div className="mx-auto grid w-full max-w-[480px] gap-5 lg:max-w-[720px]">
          <div className="lg:hidden">
            <h1 className="text-xl font-extrabold">{t("خطوة واحدة وتفعيل حسابك")}</h1>
            <p className="mt-1 text-xs font-semibold leading-6 text-muted">
              {t("كمّل اسمك وبعدها اختار عنوانك على الخريطة، ونبدأ نجهز طلبك.")}
            </p>
          </div>
          {card}
          <p className="text-center text-[10px] font-semibold text-muted" dir={lang === "ar" ? "rtl" : "ltr"}>
            {t("بنستخدم رقمك في تأكيد الطلبات والتواصل معاك بس.")}
          </p>
        </div>
      </div>
    </div>
  );
}
