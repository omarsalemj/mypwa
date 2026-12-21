import type { Metadata } from "next";
import { PaymentReviewView } from "@/components/payment-review-view";
import { canonicalOrderRef } from "@/lib/order-ref";

export const metadata: Metadata = {
  title: "مراجعة الدفع",
};

// The order is looked up on the client, like its sibling order routes
export const instant = false;

export default async function OrderPaymentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PaymentReviewView orderId={canonicalOrderRef(id)} />;
}
