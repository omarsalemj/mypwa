import { Suspense } from "react";
import type { Metadata } from "next";
import { OrderTrackingScreen } from "@/components/order-tracking-screen";
import { LoadingIndicator } from "@/components/loading-indicator";
import { canonicalOrderRef } from "@/lib/order-ref";

export const metadata: Metadata = {
  title: "تتبع الطلب",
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
      <OrderTrackingScreen orderId={canonicalOrderRef(id)} />
    </Suspense>
  );
}
