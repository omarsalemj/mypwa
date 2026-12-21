import { Suspense } from "react";
import type { Metadata } from "next";
import { LoginView } from "@/components/login-view";
import { LoadingIndicator } from "@/components/loading-indicator";
import { sanitizeNextPath } from "@/lib/routes";

export const metadata: Metadata = {
  title: "تسجيل الدخول",
};

// The whole of the query string's influence on the screen, in one pure call
// Sign-in only: a new number finishes registration on /register, chosen by the
// tenant's own nextStep, so the login page carries a destination and nothing else.
export function loginViewParams(params: { next?: string }): { next: string } {
  return { next: sanitizeNextPath(params.next) };
}

async function LoginContent({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const params = await searchParams;
  return <LoginView {...loginViewParams(params)} />;
}

export default function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="shell flex min-h-[60vh] items-center justify-center py-8">
          <LoadingIndicator className="size-16" />
        </div>
      }
    >
      <LoginContent searchParams={searchParams} />
    </Suspense>
  );
}
