"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Camera,
  ChevronLeft,
  CircleHelp,
  Coins,
  Crown,
  Heart,
  History,
  LogOut,
  MapPinned,
  Settings2,
  ShoppingBag,
  Star,
  type LucideProps,
} from "lucide-react";
import { brandingName } from "@/lib/branding";
import { useApp } from "@/components/providers";
import { CustomerAvatar } from "@/components/ui";
import { localized, loyaltyApi, safeImageUrl, type LoyaltyDashboard } from "@/lib/loyalty";

type ActionTile = { label: string; href: string; icon: React.ComponentType<LucideProps> };

type ListRow = ActionTile & { hint: string; tint: string };

// The account screen: the customer's own numbers at the top, then the doors out of it
export function ProfileView() {
  const {
    branding,
    favorites,
    lang,
    loyaltyEnabled,
    loyaltyDashboard,
    orders,
    profile,
    t,
    logout,
  } = useApp();
  const router = useRouter();
  const storeName = brandingName(branding, lang);
  const logo = safeImageUrl(branding?.logoUrl);

  // The points figure is the shared loyalty dashboard's own balance, never a
  // second copy fetched here and never a local counter
  const dashboard: LoyaltyDashboard | null = loyaltyEnabled ? loyaltyDashboard : null;
  const tier = dashboard?.tier?.currentTier ?? null;
  const tierName = tier ? localized(lang, tier.nameAr, tier.nameEn) : "";
  // A feature that is off shows a dash rather than a number it cannot stand behind
  const pointsValue = loyaltyEnabled && dashboard ? dashboard.currentPointsBalance : "—";

  const stats: { key: string; label: string; value: number | string; icon: React.ComponentType<LucideProps>; tile: string }[] = [
    { key: "favorites", label: "المفضلة", value: favorites.length, icon: Heart, tile: "bg-brand-soft text-brand" },
    { key: "orders", label: "الطلبات", value: orders.length, icon: History, tile: "bg-cream-100 text-ink" },
    { key: "points", label: "النقاط", value: pointsValue, icon: Star, tile: "bg-gold/15 text-gold" },
  ];

  const actions: ActionTile[] = [
    ...(loyaltyEnabled ? [{ label: "المكافآت والنقاط", href: "/loyalty", icon: Coins }] : []),
    { label: "المفضلة", href: "/favorites", icon: Heart },
    { label: "طلباتي", href: "/orders", icon: ShoppingBag },
    { label: "العناوين", href: "/addresses", icon: MapPinned },
  ];

  const rows: ListRow[] = [
    { label: "الدعم والمساعدة", hint: "تواصل معنا عند الحاجة", href: "/help", icon: CircleHelp, tint: "bg-cream-100 text-ink" },
    { label: "الاعدادات", hint: "اللغة، الإشعارات والمزيد", href: "/settings", icon: Settings2, tint: "bg-brand-soft text-brand" },
  ];

  return (
    <div className="pb-24 lg:pb-10">
      <div className="shell">
        <h1 className="mb-7 hidden text-[32px] font-extrabold lg:block">{t("الملف الشخصي")}</h1>

        <div className="mx-auto max-w-[640px] space-y-4">
          <section className="-mx-4 motion-rise relative overflow-hidden rounded-none bg-[linear-gradient(155deg,var(--color-brand)_0%,var(--color-brand-dark)_100%)] px-5 pb-7 pt-9 text-brand-contrast shadow-pop lg:mx-0 lg:rounded-[2rem] lg:px-10 lg:pb-9 lg:pt-10">
            <span className="pointer-events-none absolute -start-10 -top-16 size-44 rounded-full bg-white/10" />
            <span className="pointer-events-none absolute -end-8 bottom-2 size-32 rounded-full bg-white/10" />

            <div className="relative flex items-center gap-4">
              <div className="min-w-0 flex-1 text-start">
                <p className="flex items-center gap-1.5 text-xs font-bold text-brand-contrast/85">
                  <Crown className="size-3.5 text-gold" strokeWidth={2.2} />
                  {t("أهلاً،")}
                </p>
                <h2 className="mt-1 truncate text-2xl font-extrabold">{t(profile.name)}</h2>
                <p className="mt-1 text-sm font-semibold text-brand-contrast/85" dir="ltr">
                  {profile.phone}
                </p>
                {tierName ? (
                  <span className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-gold px-3 py-1 text-[11px] font-extrabold text-cocoa shadow-[0_10px_20px_-14px_rgba(0,0,0,0.7)]">
                    <Crown className="size-3.5" strokeWidth={2.4} />
                    {tierName}
                  </span>
                ) : null}
              </div>

              <Link
                href="/profile/edit"
                aria-label={t("تعديل الملف الشخصي")}
                className="relative shrink-0 transition hover:brightness-105"
              >
                <CustomerAvatar
                  name={t(profile.name)}
                  src={profile.avatar}
                  priority
                  className="size-[104px] rounded-full object-cover ring-4 ring-white/90 lg:size-[116px]"
                />
                <span className="absolute -bottom-1 -end-1 grid size-8 place-items-center rounded-full bg-white text-brand shadow-[0_8px_18px_-10px_rgba(0,0,0,0.8)]">
                  <Camera className="size-4" strokeWidth={2.2} />
                </span>
              </Link>
            </div>
          </section>

          <section className="motion-stagger grid grid-cols-3 gap-2.5">
            {stats.map((stat) => {
              const Icon = stat.icon;
              return (
                <div key={stat.key} className="card flex flex-col items-center gap-1.5 px-2 py-4">
                  <span className={`grid size-10 place-items-center rounded-full ${stat.tile}`}>
                    <Icon className="size-[18px]" strokeWidth={2} />
                  </span>
                  <span className="text-xl font-extrabold">{stat.value}</span>
                  <span className="text-[11px] font-semibold text-muted">{t(stat.label)}</span>
                </div>
              );
            })}
          </section>

          <div className={`motion-stagger grid gap-2.5 ${actions.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
            {actions.map((action) => {
              const Icon = action.icon;
              return (
                <Link
                  key={action.href}
                  href={action.href}
                  className="card relative flex flex-col items-center gap-2.5 px-3 py-4 transition hover:-translate-y-1 hover:shadow-pop"
                >
                  <span className="grid size-11 place-items-center rounded-full bg-brand-soft text-brand">
                    <Icon className="size-5" strokeWidth={1.8} />
                  </span>
                  <span className="text-[11px] font-extrabold">{t(action.label)}</span>
                  <ChevronLeft className="absolute bottom-2 start-2 size-3.5 text-ink/40 ltr:rotate-180" />
                </Link>
              );
            })}
          </div>

          <div className="motion-stagger space-y-2.5">
            {rows.map((row) => {
              const Icon = row.icon;
              return (
                <Link
                  key={row.href}
                  href={row.href}
                  className="card flex items-center gap-3 px-4 py-3.5 transition hover:bg-cream-50 lg:px-5"
                >
                  <span className={`grid size-11 shrink-0 place-items-center rounded-2xl ${row.tint}`}>
                    <Icon className="size-[19px]" strokeWidth={1.9} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-extrabold">{t(row.label)}</span>
                    <span className="mt-0.5 block truncate text-[11px] text-muted">{t(row.hint)}</span>
                  </span>
                  <ChevronLeft className="size-4 shrink-0 text-ink/60 ltr:rotate-180" />
                </Link>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => {
              logout();
              router.push("/");
            }}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-brand/25 bg-pink-soft/60 text-sm font-extrabold text-brand transition hover:bg-pink-soft"
          >
            <LogOut className="size-[18px]" strokeWidth={2} />
            {t("تسجيل الخروج")}
          </button>

          <div className="flex flex-col items-center gap-2 pt-2">
            {logo ? (
              <Image
                src={logo}
                alt={storeName ?? ""}
                width={96}
                height={96}
                unoptimized
                className="size-16 object-contain"
              />
            ) : null}
            <p className="text-center text-xs font-extrabold text-brand">{t("المذاق دايماً أقرب لك")}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
