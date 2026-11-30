"use client";
import { useState } from "react";
import { useFormStatus } from "react-dom";

// Two-step submit for anything that moves money or can't be undone:
// first click shows exactly what will happen, second click sends the form.
export default function ConfirmSubmit({ label, confirm, tone = "danger", className = "", name, value, formAction }: {
  label: string; confirm: string; tone?: "danger" | "primary"; className?: string; name?: string; value?: string;
  // Give each button its own server action instead of relying on name/value: the clicked
  // button's value isn't always in the form data, and a missing value must never mean "approve".
  formAction?: (fd: FormData) => void | Promise<void>;
}) {
  const [armed, setArmed] = useState(false);
  const { pending } = useFormStatus();
  const strong = tone === "danger" ? "bg-red-600 hover:bg-red-700" : "bg-nf-navy hover:bg-black";
  if (pending) return <button disabled className={`rounded px-3 py-1.5 text-sm text-white opacity-60 ${strong} ${className}`}>Working…</button>;
  if (!armed)
    return (
      <button type="button" onClick={() => setArmed(true)} className={`rounded border border-gray-300 bg-white px-3 py-1.5 text-sm hover:border-gray-400 ${className}`}>
        {label}
      </button>
    );
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="submit" name={name} value={value} formAction={formAction} className={`rounded px-3 py-1.5 text-sm font-medium text-white ${strong} ${className}`}>{confirm}</button>
      <button type="button" onClick={() => setArmed(false)} className="text-sm text-gray-500 underline">Cancel</button>
    </span>
  );
}
