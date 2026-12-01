"use client";
// Demo only: shows `children` for a moment, then moves to `to`. Used to act out the
// "Confirming your payment…" → welcome hand-off without a real Stripe payment.
import { useRouter } from "next/navigation";
import { useEffect } from "react";

export default function DemoFlip({ to, afterMs = 3000, children }: { to: string; afterMs?: number; children: React.ReactNode }) {
  const router = useRouter();
  useEffect(() => {
    const t = window.setTimeout(() => router.replace(to, { scroll: false }), afterMs);
    return () => window.clearTimeout(t);
  }, [to, afterMs, router]);
  return <>{children}</>;
}
