import { Suspense } from "react";
import type { Metadata } from "next";
import { OrderDetailView } from "@/components/order-detail-view";
import { LoadingIndicator } from "@/components/loading-indicator";
import { canonicalOrderRef } from "@/lib/order-ref";

export const metadata: Metadata = {
  title: "تفاصيل الطلب",
};

// Order ids are created on the client (localStorage)
export const instant = false;

function TrackingFallback() {
  return (
    <div className="shell flex min-h-[60vh] items-center justify-center py-8">
      <LoadingIndicator className="size-16" />
    </div>
  );
}

export default async function OrderTrackingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense fallback={<TrackingFallback />}>
      <OrderDetailView orderId={canonicalOrderRef(id)} />
    </Suspense>
  );
}
