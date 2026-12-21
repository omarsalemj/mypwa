import type { Metadata } from "next";
import { PaymentReviewView } from "@/components/payment-review-view";

export const metadata: Metadata = {
  title: "مراجعة الدفع",
};

export default async function OrderPaymentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PaymentReviewView orderId={id} />;
}
