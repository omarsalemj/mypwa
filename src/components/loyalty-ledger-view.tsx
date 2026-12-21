"use client";

import Link from "next/link";
import { ChevronLeft, Loader2, Minus, Plus } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "@/components/providers";
import { EmptyState, MobilePageHeader } from "@/components/ui";
import { canonicalOrderRef } from "@/lib/order-ref";
import {
  loyaltyApi,
  loyaltyErrorMessage,
  localized,
  TRANSACTION_DIRECTIONS,
  type LoyaltyTransaction,
  type TransactionDirection,
} from "@/lib/loyalty";

const AR_MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// The ledger prints the tenant's own wall-clock stamp; parsing it would shift it
export function formatStamp(tx: LoyaltyTransaction, lang: "ar" | "en"): string {
  const raw = (tx.createdAtLocal ?? "").slice(0, 16);
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(raw);
  if (match) {
    const [, , month, day, hours, minutes] = match;
    const name = (lang === "ar" ? AR_MONTHS : EN_MONTHS)[Number(month) - 1] ?? "";
    return `${Number(day)} ${name} · ${hours}:${minutes}`;
  }
  const utc = (tx.createdAtUtc ?? "").slice(0, 10);
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(utc);
  if (!parts) return "";
  const [, , month, day] = parts;
  const name = (lang === "ar" ? AR_MONTHS : EN_MONTHS)[Number(month) - 1] ?? "";
  return `${Number(day)} ${name}`;
}

const DIRECTION_LABEL: Record<"ALL" | TransactionDirection, string> = {
  ALL: "الكل",
  Credit: "مكتسبة",
  Debit: "مستخدمة",
};

/** One ledger line: signed chip on the start side, what happened, and the balance after. */
export function TransactionRow({ tx }: { tx: LoyaltyTransaction }) {
  const { lang, t } = useApp();
  const credit = tx.pointsDelta > 0;
  const orderRef = tx.referenceType === "Order" && tx.referenceId ? tx.referenceId : null;
  const body = (
    <>
      <span
        className={`shrink-0 rounded-full px-3 py-1.5 text-[11px] font-extrabold ${
          credit ? "bg-success-soft text-success" : "bg-pink-soft text-brand"
        }`}
      >
        <span dir="ltr">
          {credit ? "+" : ""}
          {tx.pointsDelta}
        </span>{" "}
        {t("نقطة")}
      </span>
      <span className="min-w-0 flex-1 text-start">
        <span className="block truncate text-sm font-extrabold">{localized(lang, tx.titleAr, tx.titleEn)}</span>
        <span className="mt-0.5 block text-[11px] text-muted">
          {formatStamp(tx, lang)}
          {tx.orderNumber ? <> · <bdi dir="ltr">#{tx.orderNumber}</bdi></> : ""}
          {" · "}
          {t("الرصيد {points}", { points: tx.balanceAfter })}
        </span>
      </span>
      <span
        className={`grid size-9 shrink-0 place-items-center rounded-full ${
          credit ? "bg-success-soft text-success" : "bg-pink-soft text-brand"
        }`}
      >
        {credit ? <Plus className="size-4" strokeWidth={2.4} /> : <Minus className="size-4" strokeWidth={2.4} />}
      </span>
    </>
  );

  return (
    <li className="flex items-center gap-3 px-4 py-3.5">
      {orderRef ? (
        <Link href={`/orders/${encodeURIComponent(canonicalOrderRef(orderRef))}?from=loyalty`} className="flex w-full items-center gap-3">
          {body}
        </Link>
      ) : (
        <div className="flex w-full items-center gap-3">{body}</div>
      )}
    </li>
  );
}

export function LoyaltyLedgerView() {
  const { authFetch, loyaltyEnabled, ready, t, toast } = useApp();
  const [direction, setDirection] = useState<"ALL" | TransactionDirection>("ALL");
  const [items, setItems] = useState<LoyaltyTransaction[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // A page that arrives after the filter changed must not land in the new list
  const run = useRef(0);

  const load = useCallback(
    async (nextCursor: string | null, filter: "ALL" | TransactionDirection) => {
      const current = ++run.current;
      if (!nextCursor) setLoading(true);
      try {
        const page = await loyaltyApi.transactions(authFetch, { cursor: nextCursor, direction: filter });
        if (current !== run.current) return;
        setItems((previous) => (nextCursor ? [...previous, ...page.items] : page.items));
        setCursor(page.hasMore ? page.nextCursor : null);
        setMore(page.hasMore && Boolean(page.nextCursor));
        setFailed(false);
      } catch (error) {
        if (current !== run.current) return;
        setFailed(true);
        if (nextCursor) toast(t(loyaltyErrorMessage(error)), "error");
      } finally {
        if (current === run.current) setLoading(false);
      }
    },
    [authFetch, t, toast],
  );

  useEffect(() => {
    if (!ready || !loyaltyEnabled) {
      setLoading(false);
      return;
    }
    void load(null, direction);
  }, [direction, load, loyaltyEnabled, ready]);

  return (
    <div className="pb-10">
      <MobilePageHeader title="سجل العمليات الأخيرة" backHref="/loyalty" />
      <div className="shell px-4 lg:px-0">
        <div className="mx-auto max-w-[720px]">
          <h1 className="mt-6 hidden text-[28px] font-extrabold lg:block">{t("سجل العمليات الأخيرة")}</h1>
          <p className="mt-1 hidden text-xs text-muted lg:block">{t("برنامج الولاء")}</p>

          {ready && !loyaltyEnabled ? (
            <div className="mt-6">
              <EmptyState
                title="برنامج النقاط مش متاح دلوقتي"
                description="المطعم مفعّلش برنامج النقاط لسه."
                ctaLabel="الرئيسية"
                ctaHref="/"
              />
            </div>
          ) : (
            <>
              <div role="group" aria-label={t("فلتر العمليات")} className="mt-5 flex gap-2 overflow-x-auto">
                {TRANSACTION_DIRECTIONS.map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={direction === value}
                    onClick={() => {
                      setDirection(value);
                      setItems([]);
                      setCursor(null);
                      setMore(false);
                    }}
                    className={`h-9 shrink-0 rounded-full px-4 text-xs font-bold transition ${
                      direction === value ? "bg-brand text-white" : "bg-brand-soft text-brand"
                    }`}
                  >
                    {t(DIRECTION_LABEL[value])}
                  </button>
                ))}
              </div>

              {loading ? (
                <p role="status" className="mt-10 flex items-center justify-center gap-2 text-sm text-muted">
                  <Loader2 className="size-4 animate-spin" />
                  {t("جارٍ التحميل")}
                </p>
              ) : failed && items.length === 0 ? (
                <div role="alert" className="card mt-4 p-6 text-center">
                  <p className="text-sm font-bold">{t("تعذر تحميل العمليات")}</p>
                  <button
                    type="button"
                    onClick={() => void load(null, direction)}
                    className="mt-3 h-10 rounded-full bg-brand px-5 text-xs font-bold text-white"
                  >
                    {t("إعادة المحاولة")}
                  </button>
                </div>
              ) : items.length === 0 ? (
                <p className="card mt-4 p-8 text-center text-sm text-muted">{t("مفيش عمليات لسه")}</p>
              ) : (
                <ul className="card mt-4 divide-y divide-line">
                  {items.map((tx) => (
                    <TransactionRow key={tx.id} tx={tx} />
                  ))}
                </ul>
              )}

              {more ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    await load(cursor, direction);
                    setBusy(false);
                  }}
                  className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-full bg-brand-soft text-xs font-bold text-brand disabled:opacity-60"
                >
                  {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                  {t("عرض المزيد")}
                </button>
              ) : null}

              <Link href="/loyalty" className="mt-4 flex items-center justify-center gap-1 text-[11px] font-bold text-muted">
                <ChevronLeft className="size-3.5 ltr:rotate-180" />
                {t("نقاطي والمكافآت")}
              </Link>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
