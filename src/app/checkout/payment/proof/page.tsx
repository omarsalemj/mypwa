import { Suspense } from "react";
import type { Metadata } from "next";
import { PaymentProofView } from "@/components/payment-proof-view";
import { LoadingIndicator } from "@/components/loading-indicator";
import { canonicalOrderRef } from "@/lib/order-ref";

export const metadata: Metadata = {
  title: "اثبات التحويل",
};

async function ProofContent({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const params = await searchParams;
  return <PaymentProofView orderId={canonicalOrderRef(params.order)} />;
}

export default function PaymentProofPage({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  return (
    <Suspense
      fallback={
        <div className="shell flex min-h-[60vh] items-center justify-center py-8">
          <LoadingIndicator className="size-16" />
        </div>
      }
    >
      <ProofContent searchParams={searchParams} />
    </Suspense>
  );
}
