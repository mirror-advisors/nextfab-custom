"use client";
import { useSearchParams } from "next/navigation";

// Shows the result of the footer / newsletter form (/api/contact redirects back with ?contact=…).
export default function ContactNotice() {
  const v = useSearchParams().get("contact");
  if (!v) return null;
  const text = v === "thanks" ? "Thanks! We got your message and will be in touch."
    : v === "slow" ? "You've sent a few messages already. Please try again in a few minutes."
    : "Please enter a valid email address.";
  return <p role="status" className={`rounded-sm px-3 py-2 text-sm ${v === "thanks" ? "bg-emerald-500/20 text-emerald-100" : "bg-red-500/20 text-red-100"}`}>{text}</p>;
}
