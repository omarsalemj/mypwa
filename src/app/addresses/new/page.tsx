import { Suspense } from "react";
import type { Metadata } from "next";
import { AddressNewView } from "@/components/address-new-view";
import { LoadingIndicator } from "@/components/loading-indicator";
import { sanitizeNextPath } from "@/lib/routes";

export const metadata: Metadata = {
  title: "إضافة عنوان جديد",
};

/** The address step defaults to the checkout it was opened from, and follows the
 *  next the caller passed when there is one (a new registration lands on "/"). */
const DEFAULT_AFTER_ADDRESS = "/checkout/delivery";

async function AddressNewContent({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const params = await searchParams;
  const requested = Array.isArray(params.next) ? params.next[0] : params.next;
  return <AddressNewView next={sanitizeNextPath(requested, DEFAULT_AFTER_ADDRESS)} />;
}

export default function NewAddressPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  return (
    <Suspense
      fallback={
        <div className="shell flex min-h-[60vh] items-center justify-center py-8">
          <LoadingIndicator className="size-16" />
        </div>
      }
    >
      <AddressNewContent searchParams={searchParams} />
    </Suspense>
  );
}
