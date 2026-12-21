"use client";

import Image from "next/image";
import Link from "next/link";
import { ChevronLeft, Coins, Copy, Crown, Flame, Gift, Loader2, Sparkles, Star, Ticket } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "@/components/providers";
import { BackButton, EmptyState } from "@/components/ui";
import { TransactionRow, formatStamp } from "@/components/loyalty-ledger-view";
import {
  loyaltyApi,
  loyaltyErrorMessage,
  localized,
  safeImageUrl,
  type LoyaltyDashboard,
  type Redemption,
  type RewardCard,
} from "@/lib/loyalty";
import { idempotencyKey } from "@/lib/tenant-orders";

// Days left before points expire, from the tenant's UTC stamp
function daysUntil(iso: string | null | undefined): number | null {
  const time = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(time)) return null;
  return Math.ceil((time - Date.now()) / 86_400_000);
}

function ProgressBar({ percent, label, tone = "brand" }: { percent: number; label: string; tone?: "brand" | "light" }) {
  const value = Math.min(100, Math.max(0, Number(percent) || 0));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value)}
      className={`h-2 w-full overflow-hidden rounded-full ${tone === "light" ? "bg-white/25" : "bg-line"}`}
    >
      <div className={`h-full rounded-full ${tone === "light" ? "bg-white" : "bg-brand"}`} style={{ width: `${value}%` }} />
    </div>
  );
}

function RewardTile({
  reward,
  balance,
  onRedeem,
  busy,
}: {
  reward: RewardCard;
  /** The balance the API just reported: a reward above it is never offered */
  balance: number | null;
  onRedeem: (reward: RewardCard) => void;
  busy: boolean;
}) {
  const { lang, t } = useApp();
  const image = safeImageUrl(reward.imageUrl);
  // An unknown balance is not a green light: the reward stays locked
  const shortfall = balance == null ? null : Math.max(0, reward.pointsCost - balance);
  const locked = shortfall == null || shortfall > 0 || (!reward.isUnlocked && !reward.isCustomerLimitReached);
  const capped = reward.isCustomerLimitReached;
  return (
    <li className="card flex h-full flex-col overflow-hidden">
      <div className="p-2 pb-0">
        <div className="relative aspect-[4/3] w-full overflow-hidden rounded-[1rem] bg-cream-100">
          {image ? (
            <Image src={image} alt="" fill sizes="(max-width: 1024px) 45vw, 220px" className="object-cover" unoptimized />
          ) : (
            <span className="grid h-full w-full place-items-center text-brand/45">
              <Gift className="size-8" strokeWidth={1.6} />
            </span>
          )}
          <span className="absolute start-2 top-2 inline-flex items-center gap-1 rounded-full bg-cocoa/80 px-2 py-1 text-[10px] font-extrabold text-white">
            <Star className="size-3 fill-gold text-gold" strokeWidth={0} />
            {t("{points} نقطة", { points: reward.pointsCost })}
          </span>
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-1 p-3 text-start">
        <h3 className="truncate text-[13px] font-extrabold">{localized(lang, reward.titleAr, reward.titleEn)}</h3>
        <p className="line-clamp-2 min-h-[2rem] text-[11px] leading-4 text-muted">
          {localized(lang, reward.descriptionAr, reward.descriptionEn) || t("مكافأة من برنامج النقاط")}
        </p>
        {/* The locked extras keep their slot when absent so every card in a row ends level */}
        <p className={`text-[10px] font-bold text-muted ${locked ? "" : "invisible"}`}>
          {t("ناقصك {points} نقطة", { points: (shortfall ?? 0) > 0 ? shortfall ?? 0 : reward.pointsNeeded })}
        </p>
        <div className={locked ? "" : "invisible"} aria-hidden={!locked}>
          <ProgressBar percent={locked ? reward.progressPercentage : 0} label={t("التقدم نحو المكافأة")} />
        </div>
        <button
          type="button"
          disabled={busy || locked || capped}
          onClick={() => onRedeem(reward)}
          className={`mt-auto h-9 w-full rounded-full text-[11px] font-extrabold transition ${
            locked || capped
              ? "bg-cream-100 text-muted"
              : "motion-press bg-brand text-white hover:bg-brand-dark disabled:opacity-60"
          }`}
        >
          {busy ? t("جارٍ الاستبدال") : capped ? t("وصلت للحد الأقصى") : locked ? t("غير متاح بعد") : t("استبدال الآن")}
        </button>
      </div>
    </li>
  );
}

function VoucherRow({ voucher }: { voucher: Redemption }) {
  const { lang, t } = useApp();
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-soft text-brand">
        <Ticket className="size-4" />
      </span>
      <span className="min-w-0 flex-1 text-start">
        <span className="block truncate text-sm font-extrabold">{localized(lang, voucher.titleAr, voucher.titleEn)}</span>
        <span className="mt-0.5 block text-[11px] text-muted">
          {voucher.expiresAtUtc
            ? t("ينتهي {date}", { date: formatStamp({ createdAtUtc: voucher.expiresAtUtc } as never, lang) })
            : t("بدون تاريخ انتهاء")}
        </span>
      </span>
    </li>
  );
}

export function LoyaltyView() {
  const { authFetch, loyaltyEnabled, ready, lang, t, toast } = useApp();
  const [dashboard, setDashboard] = useState<LoyaltyDashboard | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [rewards, setRewards] = useState<RewardCard[]>([]);
  const [rewardsCursor, setRewardsCursor] = useState<string | null>(null);
  const [rewardsMore, setRewardsMore] = useState(false);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [vouchers, setVouchers] = useState<Redemption[]>([]);
  const [busy, setBusy] = useState(false);
  const [redeemingId, setRedeemingId] = useState<string | null>(null);
  // One key per redeem intent: a retry of the same tap re-sends it
  const redeemKey = useRef<{ rewardId: string; key: string } | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const data = await loyaltyApi.dashboard(authFetch);
      setDashboard(data ?? null);
      setRewards(data?.rewards ?? []);
      // No body means the balance is unknown, not that the page failed to load
      setFailed(!data);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    if (ready && loyaltyEnabled) void loadDashboard();
  }, [ready, loyaltyEnabled, loadDashboard]);

  useEffect(() => {
    if (!ready || !loyaltyEnabled) return;
    let stale = false;
    loyaltyApi
      .redemptions(authFetch, "Available")
      .then((list) => {
        if (!stale) setVouchers(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        if (!stale) setVouchers([]);
      });
    return () => {
      stale = true;
    };
  }, [authFetch, loyaltyEnabled, ready]);

  const openCatalog = async () => {
    setCatalogOpen(true);
    if (rewardsCursor !== null || rewardsMore) return;
    setBusy(true);
    try {
      const page = await loyaltyApi.rewards(authFetch, null);
      if (page.items.length > 0) setRewards(page.items);
      setRewardsCursor(page.hasMore ? page.nextCursor : null);
      setRewardsMore(page.hasMore && Boolean(page.nextCursor));
    } catch {
      /* the dashboard's top rewards stay on screen */
    } finally {
      setBusy(false);
    }
  };

  const loadMoreRewards = async () => {
    if (busy || !rewardsCursor) return;
    setBusy(true);
    try {
      const page = await loyaltyApi.rewards(authFetch, rewardsCursor);
      setRewards((current) => [...current, ...page.items]);
      setRewardsCursor(page.hasMore ? page.nextCursor : null);
      setRewardsMore(page.hasMore && Boolean(page.nextCursor));
    } catch (error) {
      toast(t(loyaltyErrorMessage(error)), "error");
    } finally {
      setBusy(false);
    }
  };

  const redeem = async (reward: RewardCard) => {
    if (redeemingId) return;
    // The action itself respects the balance, not only the label
    if (!dashboard) {
      toast(t("مش قادرين نتأكد من رصيد نقاطك دلوقتي، جرّب تحدّث الصفحة"), "error");
      return;
    }
    if (reward.pointsCost > dashboard.currentPointsBalance) {
      toast(
        t("رصيدك مش كافي للمكافأة دي، ناقصك {points} نقطة", {
          points: reward.pointsCost - dashboard.currentPointsBalance,
        }),
        "error",
      );
      return;
    }
    if (!redeemKey.current || redeemKey.current.rewardId !== reward.id) {
      redeemKey.current = { rewardId: reward.id, key: idempotencyKey() };
    }
    setRedeemingId(reward.id);
    try {
      const result = await loyaltyApi.redeem(authFetch, reward.id, redeemKey.current.key);
      redeemKey.current = null;
      const minted = result.redemption;
      if (minted?.id) {
        setVouchers((current) => [minted, ...(Array.isArray(current) ? current : [])]);
      }
      toast(t("تم الاستبدال، القسيمة في قسائمي"), "info");
    } catch (error) {
      toast(t(loyaltyErrorMessage(error)), "error");
    } finally {
      setRedeemingId(null);
      // Balance and lock states may have changed on another device too.
      void loadDashboard();
    }
  };

  const copyReferral = async () => {
    if (!dashboard?.referralCode) return;
    try {
      await navigator.clipboard.writeText(dashboard.referralCode);
      toast(t("تم نسخ الكود"), "info");
    } catch {
      toast(t("تعذر النسخ"), "info");
    }
  };

  if (ready && !loyaltyEnabled) {
    return (
      <div className="pb-10">
          <div className="shell mt-5 px-4 lg:px-0">
          <EmptyState
            title="برنامج النقاط مش متاح دلوقتي"
            description="المطعم مفعّلش برنامج النقاط لسه."
            ctaLabel="الرئيسية"
            ctaHref="/"
          />
        </div>
      </div>
    );
  }

  const next = dashboard?.nextRewardProgress ?? null;
  const tier = dashboard?.tier?.currentTier ?? null;
  const nextTier = dashboard?.tier?.nextTier ?? null;
  const streak = dashboard?.streak ?? null;
  const expiryDays = daysUntil(dashboard?.pointsExpireAtUtc);
  const shownRewards = catalogOpen ? rewards : rewards.slice(0, 4);
  const recent = (dashboard?.recentTransactions ?? []).slice(0, 5);

  return (
    <div className="pb-10">

      <div className="shell px-4 lg:px-0">
        <div className="mx-auto max-w-[960px]">
          <h1 className="mt-6 hidden text-[30px] font-extrabold lg:block">{t("نقاطي والمكافآت")}</h1>

          {loading && !dashboard ? (
            <p role="status" className="mt-10 flex items-center justify-center gap-2 text-sm text-muted">
              <Loader2 className="size-4 animate-spin" />
              {t("جارٍ التحميل")}
            </p>
          ) : failed && !dashboard ? (
            <div role="alert" className="card mt-6 p-6 text-center">
              <p className="text-sm font-bold">{t("تعذر تحميل النقاط")}</p>
              <button
                type="button"
                onClick={() => void loadDashboard()}
                className="mt-3 h-10 rounded-full bg-brand px-5 text-xs font-bold text-white"
              >
                {t("إعادة المحاولة")}
              </button>
            </div>
          ) : dashboard && !dashboard.isLoyaltyEnabled ? (
            <div className="mt-5">
              <EmptyState
                title="برنامج النقاط مش متاح دلوقتي"
                description="المطعم وقف برنامج النقاط."
                ctaLabel="الرئيسية"
                ctaHref="/"
              />
            </div>
          ) : dashboard ? (
            <div className="mt-4 space-y-4">
              {/* Branded hero: the balance, where it sits in the program, and the two doors out */}
              <section className="-mx-4 motion-rise relative overflow-hidden rounded-none bg-[linear-gradient(155deg,var(--color-brand)_0%,var(--color-brand-dark)_100%)] px-5 pb-5 pt-4 text-brand-contrast shadow-pop lg:mx-0 lg:rounded-[2rem] lg:px-8 lg:pb-7 lg:pt-8">
                <div className="relative mb-3 flex items-start justify-between gap-2 lg:hidden">
                  <BackButton href="/profile" label="رجوع" className="size-11 rounded-full bg-white text-ink shadow-soft" />
                  <div className="min-w-0 flex-1 text-center">
                    <h1 className="text-lg font-extrabold">{t("نقاطي والمكافآت")}</h1>
                    <p className="mt-0.5 text-[11px] font-semibold text-brand-contrast/80">
                      {t("برنامج الولاء الخاص بك")}
                    </p>
                  </div>
                  <span aria-hidden className="size-11 shrink-0" />
                </div>

                <span className="pointer-events-none absolute -start-12 -top-20 size-48 rounded-full bg-white/10" />
                <span className="pointer-events-none absolute -end-10 bottom-10 size-36 rounded-full bg-white/10" />

                <div className="relative flex flex-col items-center text-center">
                  <p className="hidden text-[11px] font-bold text-brand-contrast/80 lg:block">
                    {localized(lang, dashboard.programNameAr, dashboard.programNameEn) || t("برنامج الولاء")}
                  </p>
                  {tier ? (
                    <span className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-gold px-3 py-1 text-[11px] font-extrabold text-cocoa">
                      <Crown className="size-3.5" strokeWidth={2.4} />
                      {localized(lang, tier.nameAr, tier.nameEn)}
                    </span>
                  ) : null}
                </div>

                <div className="relative mt-3 flex items-center justify-center gap-3">
                  <p className="text-[44px] font-extrabold leading-none" data-testid="points-balance">
                    {dashboard.currentPointsBalance}
                  </p>
                  <span className="grid size-12 shrink-0 place-items-center rounded-full bg-gold text-cocoa shadow-[0_12px_24px_-14px_rgba(0,0,0,0.8)]">
                    <Star className="size-6" fill="currentColor" strokeWidth={0} />
                  </span>
                  <p className="text-sm font-extrabold text-brand-contrast/90">{t("نقطة")}</p>
                </div>
                <p className="relative mt-1 text-center text-[11px] font-semibold text-brand-contrast/85">
                  {t("تعادل {amount} جنيه من خصم فوري", { amount: dashboard.currencyEquivalentAmount })}
                </p>

                {expiryDays !== null && expiryDays <= 14 ? (
                  <p className="relative mt-2 inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-1 text-[11px] font-extrabold">
                    <Flame className="size-3.5" />
                    {t("النقاط هتنتهي {date}", { date: formatStamp({ createdAtUtc: dashboard.pointsExpireAtUtc } as never, lang) })}
                  </p>
                ) : null}

                {next && !next.allRewardsUnlocked ? (
                  <div className="relative mt-4 rounded-2xl bg-black/15 p-3.5">
                    <div className="flex items-center justify-between gap-3 text-[11px] font-extrabold">
                      <span>{t("باقي {points} نقطة للمكافأة القادمة", { points: next.pointsRemaining })}</span>
                      <span dir="ltr" className="shrink-0 text-brand-contrast/85">
                        {next.currentPoints} / {next.targetPointsCost}
                      </span>
                    </div>
                    <div className="mt-2">
                      <ProgressBar percent={next.progressPercentage} label={t("التقدم نحو المكافأة")} tone="light" />
                    </div>
                    <p className="mt-2 line-clamp-2 text-[11px] font-semibold text-brand-contrast/85">
                      {localized(lang, next.targetTitleAr, next.targetTitleEn)}
                    </p>
                  </div>
                ) : next && next.allRewardsUnlocked && dashboard.rewards.length > 0 ? (
                  <p className="relative mt-4 flex items-center gap-2 rounded-2xl bg-white/15 px-3 py-2 text-[11px] font-extrabold">
                    <Sparkles className="size-4" />
                    {t("فتحت كل المكافآت المتاحة")}
                  </p>
                ) : null}

                <div className="relative mt-4 grid grid-cols-2 gap-2.5">
                  <Link
                    href="/loyalty/transactions"
                    className="flex h-11 items-center justify-center gap-2 rounded-full bg-white/20 text-[12px] font-extrabold text-brand-contrast transition hover:bg-white/30"
                  >
                    <Coins className="size-4" />
                    {t("سجل المعاملات")}
                  </Link>
                  <a
                    href="#rewards"
                    className="flex h-11 items-center justify-center gap-2 rounded-full bg-gold text-[12px] font-extrabold text-cocoa transition hover:brightness-105"
                  >
                    <Star className="size-4" fill="currentColor" strokeWidth={0} />
                    {t("استبدال النقاط")}
                  </a>
                </div>
              </section>

              {/* Tier and streak: only what the dashboard actually returns */}
              {nextTier || (streak && streak.isEnabled) ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  {nextTier ? (
                    <section className="card p-4 text-start">
                      <p className="text-xs font-extrabold">{t("المستوى الجاي: {tier}", { tier: localized(lang, nextTier.nameAr, nextTier.nameEn) })}</p>
                      <p className="mt-1 text-[11px] text-muted">
                        {t("فاضل {points} نقطة للمستوى الجاي", { points: dashboard.tier?.pointsNeededForNextTier ?? 0 })}
                      </p>
                      <div className="mt-2">
                        <ProgressBar percent={dashboard.tier?.progressPercentage ?? 0} label={t("التقدم نحو المستوى الجاي")} />
                      </div>
                    </section>
                  ) : null}
                  {streak && streak.isEnabled ? (
                    <section className="card p-4 text-start">
                      <p className="flex items-center gap-1.5 text-xs font-extrabold">
                        <Flame className="size-4 text-brand" />
                        {t("سلسلة {count} طلبات", { count: streak.currentStreakCount })}
                      </p>
                      <p className="mt-1 text-[11px] text-muted">
                        {streak.currentMultiplier ? t("مضاعف {value}x", { value: streak.currentMultiplier }) : null}
                        {streak.currentMultiplier && streak.freezeShieldsCount != null ? " · " : null}
                        {streak.freezeShieldsCount != null ? t("دروع التجميد: {count}", { count: streak.freezeShieldsCount }) : null}
                      </p>
                      {streak.nextMilestone ? (
                        <p className="mt-1 text-[11px] text-muted">
                          {t("باقي {count} طلب للمكافأة الجاية", { count: streak.nextMilestone.ordersRemaining })}
                        </p>
                      ) : null}
                    </section>
                  ) : null}
                </div>
              ) : null}

              {/* Rewards catalog */}
              <section id="rewards" className="scroll-mt-6">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-base font-extrabold">{t("المكافآت المتاحة لك")}</h2>
                  {rewards.length > 4 && !catalogOpen ? (
                    <button type="button" onClick={() => void openCatalog()} className="text-[11px] font-extrabold text-brand">
                      {t("عرض الكل ({count})", { count: rewards.length })}
                    </button>
                  ) : null}
                </div>

                {rewards.length === 0 ? (
                  <p className="card mt-2 p-6 text-center text-sm text-muted">{t("مفيش مكافآت متاحة دلوقتي")}</p>
                ) : (
                  <ul className="mt-2 grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-4">
                    {shownRewards.map((reward) => (
                      <RewardTile
                        key={reward.id}
                        reward={reward}
                        balance={dashboard?.currentPointsBalance ?? null}
                        onRedeem={(item) => void redeem(item)}
                        busy={redeemingId === reward.id}
                      />
                    ))}
                  </ul>
                )}

                {catalogOpen && rewardsMore ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void loadMoreRewards()}
                    className="mt-3 h-11 w-full rounded-full bg-brand-soft text-xs font-bold text-brand disabled:opacity-60"
                  >
                    {t("عرض المزيد")}
                  </button>
                ) : null}
              </section>

              {/* How to earn: the tenant's own rules, as returned */}
              {dashboard.howToEarnMethods?.length ? (
                <section className="card p-4">
                  <h2 className="flex items-center gap-2 text-base font-extrabold">
                    <Sparkles className="size-4 text-gold" />
                    {t("كيف تكسب المزيد من النقاط")}
                  </h2>
                  <ul className="mt-3 space-y-2.5">
                    {dashboard.howToEarnMethods.map((method) => (
                      <li key={method.code} className="flex items-center gap-3 rounded-2xl bg-cream-50 px-3 py-2.5">
                        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-soft text-brand">
                          <Star className="size-4" strokeWidth={2} />
                        </span>
                        <span className="min-w-0 flex-1 text-start">
                          <span className="block text-[12px] font-extrabold">{localized(lang, method.titleAr, method.titleEn)}</span>
                          <span className="mt-0.5 block text-[11px] leading-4 text-muted">
                            {localized(lang, method.descriptionAr, method.descriptionEn)}
                          </span>
                        </span>
                        {method.pointsHighlight != null ? (
                          <span className="shrink-0 rounded-full bg-gold/20 px-2.5 py-1 text-[10px] font-extrabold text-cocoa" dir="ltr">
                            +{method.pointsHighlight}
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              {/* Recent ledger, and the door to the full one */}
              <section>
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-base font-extrabold">{t("سجل العمليات الأخيرة")}</h2>
                  <Link href="/loyalty/transactions" className="flex items-center gap-1 text-[11px] font-extrabold text-brand">
                    {t("السجل كامل")}
                    <ChevronLeft className="size-3.5 ltr:rotate-180" />
                  </Link>
                </div>
                {recent.length === 0 ? (
                  <p className="card mt-2 p-6 text-center text-sm text-muted">{t("مفيش عمليات لسه")}</p>
                ) : (
                  <ul className="card mt-2 divide-y divide-line">
                    {recent.map((tx) => (
                      <TransactionRow key={tx.id} tx={tx} />
                    ))}
                  </ul>
                )}
              </section>

              {vouchers.length > 0 ? (
                <section>
                  <h2 className="text-base font-extrabold">{t("قسائمي")}</h2>
                  <ul className="card mt-2 divide-y divide-line">
                    {vouchers.map((voucher) => (
                      <VoucherRow key={voucher.id} voucher={voucher} />
                    ))}
                  </ul>
                </section>
              ) : null}

              {dashboard.referralCode ? (
                <section className="card flex items-center justify-between gap-3 p-4">
                  <div className="text-start">
                    <p className="text-xs text-muted">{t("كود الدعوة بتاعك")}</p>
                    <p className="mt-1 text-lg font-extrabold tracking-wider" dir="ltr">
                      {dashboard.referralCode}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyReferral()}
                    aria-label={t("نسخ الكود")}
                    className="grid size-10 place-items-center rounded-full bg-brand-soft text-brand"
                  >
                    <Copy className="size-4" />
                  </button>
                </section>
              ) : null}

              <p className="pt-1 text-center text-[11px] font-extrabold text-brand">{t("المذاق دايماً أقرب لك")}</p>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
