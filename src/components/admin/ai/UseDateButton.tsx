"use client";
import { useState } from "react";

// Copies a date the AI read from a document into a form field. Staff still press Save.
export default function UseDateButton({ field, value, label }: { field: string; value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="rounded border border-violet-300 bg-violet-50 px-2.5 py-1 text-xs text-violet-800" onClick={() => {
      const input = document.querySelector<HTMLInputElement>(`input[name="${field}"]`);
      if (!input || input.disabled) return;
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.focus();
      setDone(true);
    }}>{done ? "Filled in. Press Save to keep it." : label}</button>
  );
}
