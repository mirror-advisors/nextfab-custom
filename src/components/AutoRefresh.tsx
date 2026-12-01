"use client";
// While Stripe finishes a payment, re-check the page every few seconds. If it still isn't
// confirmed after `max` tries, show the fallback (what to do next) instead of spinning forever.
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

export default function AutoRefresh({ everyMs = 2000, max = 12, waiting, fallback }: { everyMs?: number; max?: number; waiting: React.ReactNode; fallback: React.ReactNode }) {
  const router = useRouter();
  const [tries, setTries] = useState(0);
  const done = tries >= max;
  useEffect(() => {
    if (done) return;
    const t = window.setTimeout(() => { setTries((n) => n + 1); router.refresh(); }, everyMs);
    return () => window.clearTimeout(t);
  }, [tries, done, everyMs, router]);
  return <>{done ? fallback : waiting}</>;
}
