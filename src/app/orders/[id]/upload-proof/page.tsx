import { Suspense } from "react";
import type { Metadata } from "next";
import { OrderProofUploadView } from "@/components/order-proof-upload-view";
import { LoadingIndicator } from "@/components/loading-indicator";
import { canonicalOrderRef } from "@/lib/order-ref";

export const metadata: Metadata = {
  title: "رفع إثبات الدفع",
};

export const instant = false;

function UploadFallback() {
  return (
    <div className="shell flex min-h-[60vh] items-center justify-center py-8">
      <LoadingIndicator className="size-16" />
    </div>
  );
}

export default async function OrderProofUploadPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <Suspense fallback={<UploadFallback />}>
      <OrderProofUploadView orderRef={canonicalOrderRef(id)} />
    </Suspense>
  );
}
