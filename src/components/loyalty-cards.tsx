"use client";

import { Flame, Medal, ShieldCheck } from "lucide-react";
import { useApp } from "@/components/providers";
import { localized, type LoyaltyDashboard } from "@/lib/loyalty";
import { windowRemainingText } from "@/lib/loyalty-copy";

type Tier = NonNullable<LoyaltyDashboard["tier"]>;

function ProgressBar({ percent, label }: { percent: number; label: string }) {
  const value = Math.min(100, Math.max(0, Number(percent) || 0));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value)}
      className="h-2 w-full overflow-hidden rounded-full bg-line"
    >
      <div className="h-full rounded-full bg-brand" style={{ width: `${value}%` }} />
    </div>
  );
}

/** The tier the customer is in, its multiplier, and how far the next one is. */
export function TierCard({ tier, lifetimePoints }: { tier: Tier; lifetimePoints: number }) {
  const { lang, t } = useApp();
  const current = tier.currentTier;
  if (!current) return null;
  return (
    <section className="card p-4 text-start" data-testid="tier-card">
      <p className="flex items-center gap-2 text-xs font-extrabold">
        <Medal className="size-4 text-gold" />
        {localized(lang, current.nameAr, current.nameEn)}
      </p>
      <p className="mt-1 text-[11px] font-semibold text-muted">
        {t("مضاعف النقاط الحالي: {value}x", { value: current.multiplier })}
      </p>
      {tier.nextTier ? (
        <p className="mt-0.5 text-[11px] text-muted">
          {t("التالي: {tier} ({value}x)", {
            tier: localized(lang, tier.nextTier.nameAr, tier.nextTier.nameEn),
            value: tier.nextTier.multiplier,
          })}
        </p>
      ) : null}
      {tier.nextTier ? (
        <>
          <div className="mt-2">
            <ProgressBar percent={tier.progressPercentage} label={t("التقدم نحو المستوى الجاي")} />
          </div>
          <p className="mt-1.5 text-[10px] font-semibold text-muted">
            <bdi dir="ltr">
              {lifetimePoints} / {tier.nextTier.minLifetimePoints}
            </bdi>{" "}
            {t("نقطة إجمالية")} · {t("باقي {points} نقطة للترقية", { points: tier.pointsNeededForNextTier })}
          </p>
        </>
      ) : null}
    </section>
  );
}

/** The running order streak: its badge, multiplier, shields and what comes next. */
export function StreakCard({ streak }: { streak: NonNullable<LoyaltyDashboard["streak"]> }) {
  const { lang, t } = useApp();
  const deadline = windowRemainingText(streak.currentWindowDeadlineUtc, t);
  return (
    <section className="card p-4 text-start" data-testid="streak-card">
      <p className="flex items-center gap-2 text-xs font-extrabold">
        <Flame className="size-4 text-brand" />
        {t("{count} طلبات متتالية", { count: streak.currentStreakCount })}
        {streak.currentBadgeNameAr || streak.currentBadgeNameEn ? (
          <span className="truncate font-semibold text-muted">
            · {localized(lang, streak.currentBadgeNameAr, streak.currentBadgeNameEn)}
          </span>
        ) : null}
      </p>
      {streak.currentMultiplier != null || deadline ? (
        <p className="mt-1 text-[11px] font-semibold text-muted">
          {streak.currentMultiplier != null ? t("مضاعف {value}x", { value: streak.currentMultiplier }) : null}
          {streak.currentMultiplier != null && deadline ? " · " : null}
          {deadline}
        </p>
      ) : null}
      {streak.freezeShieldsCount != null ? (
        <p className="mt-1 flex items-center gap-1.5 text-[11px] font-semibold text-muted">
          <ShieldCheck className="size-3.5 text-success" />
          {t("{count} درع حماية", { count: streak.freezeShieldsCount })}
        </p>
      ) : null}
      {streak.nextMilestone ? (
        <p className="mt-1 text-[11px] text-muted">
          {t("باقي {count} طلب للمحطة الجاية (+{bonus} نقطة)", {
            count: streak.nextMilestone.ordersRemaining,
            bonus: streak.nextMilestone.bonusPoints,
          })}
          {streak.nextMilestone.grantFreezeShield ? ` · ${t("+ درع حماية")}` : null}
        </p>
      ) : null}
    </section>
  );
}
