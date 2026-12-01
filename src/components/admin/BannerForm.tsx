"use client";
// Website banner editor with a live preview of the bar exactly as visitors see it.
import { useState } from "react";
import { useFormStatus } from "react-dom";

type Init = { message: string; link_url: string; link_label: string; enabled: boolean; ends_on: string };

function Save() {
  const { pending } = useFormStatus();
  return <button disabled={pending} className="nf-btn py-2 text-sm">{pending ? "Saving…" : "Save banner"}</button>;
}

export default function BannerForm({ action, init, max, labelMax, today }: { action: (fd: FormData) => void; init: Init; max: number; labelMax: number; today: string }) {
  const [message, setMessage] = useState(init.message);
  const [link, setLink] = useState(init.link_url);
  const [label, setLabel] = useState(init.link_label);
  const [enabled, setEnabled] = useState(init.enabled);
  const [ends, setEnds] = useState(init.ends_on);
  const left = max - message.length;
  const ended = Boolean(ends) && ends < today;
  const shows = enabled && message.trim() !== "" && !ended;

  return (
    <form action={action} className="space-y-5 text-sm">
      <div>
        <p className="nf-label mb-1.5">Preview</p>
        <div className="overflow-hidden rounded-md border border-gray-200">
          <div className="flex h-7 items-center bg-gradient-to-r from-[#4fb9e8] to-[#2a8fc9] text-[13px] text-white">
            <p className={`flex-1 truncate px-3 text-center ${shows ? "" : "italic opacity-70"}`}>
              {shows ? <>{message}{link && <span className="ml-2 font-semibold underline underline-offset-2">{label || "Learn more"} →</span>}</> : "Nothing shows here: the bar keeps only the Member Login button."}
            </p>
            <span className="flex h-full items-center bg-[#2a8fc9] px-4 font-medium">Member Login</span>
          </div>
          <div className="h-6 bg-[rgba(0,22,33,0.95)]" />
        </div>
        <p className="mt-1.5 text-xs text-gray-500">Shown on laptops and tablets. Phones hide it to keep the header short.</p>
      </div>

      <label className="flex items-center gap-2.5">
        <input type="checkbox" name="enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="h-4 w-4 accent-[#097ab3]" />
        <span className="font-medium">Show the banner on the website</span>
      </label>

      <label className="block">
        <span className="nf-label">Message</span>
        <input name="message" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={max} placeholder="Join us at the Gift Market! Saturday, Dec. 12" className="nf-input" />
        <span className={`mt-1 block text-xs ${left < 15 ? "text-amber-700" : "text-gray-500"}`}>{left} characters left. Short works best: it has to fit on one line.</span>
      </label>

      <div className="grid gap-3 sm:grid-cols-[1fr_200px]">
        <label className="block">
          <span className="nf-label">Link (optional)</span>
          <input name="link_url" value={link} onChange={(e) => setLink(e.target.value)} placeholder="/tour or https://…" className="nf-input" />
        </label>
        <label className="block">
          <span className="nf-label">Link text</span>
          <input name="link_label" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={labelMax} placeholder="Learn more" disabled={!link} className="nf-input disabled:opacity-50" />
        </label>
      </div>

      <label className="block max-w-xs">
        <span className="nf-label">Show until (optional)</span>
        <input type="date" name="ends_on" value={ends} min={today} onChange={(e) => setEnds(e.target.value)} className="nf-input" />
        <span className="mt-1 block text-xs text-gray-500">Last day it shows. It hides by itself after that, so an old event never stays up. Leave empty to keep it until you turn it off.</span>
      </label>

      <div className="flex flex-wrap items-center gap-3 border-t border-gray-100 pt-4">
        <Save />
        {ends && <button type="button" onClick={() => setEnds("")} className="text-xs text-gray-500 underline">Clear date</button>}
      </div>
    </form>
  );
}
