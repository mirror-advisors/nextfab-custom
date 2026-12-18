"use client";
// Post or edit a nextfab.com announcement (stored in WordPress), with a preview of the top bar
// as visitors see it.
import { useState } from "react";
import { useFormStatus } from "react-dom";

export type AnnouncementInit = {
  id?: number;
  title: string;
  linkUrl: string;
  linkLabel: string;
  newTab: boolean;
  main: boolean;
  portal: boolean;
  /** "now", or a scheduled start in Philadelphia time. */
  start: "now" | "later";
  day: string;
  time: string;
  until: string;
};

function Submit({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return <button disabled={pending} className="nf-btn py-2 text-sm">{pending ? "Saving…" : label}</button>;
}

export default function AnnouncementForm({ action, init, max, today, submitLabel }: {
  action: (fd: FormData) => void | Promise<void>; init: AnnouncementInit; max: number; today: string; submitLabel: string;
}) {
  const [title, setTitle] = useState(init.title);
  const [link, setLink] = useState(init.linkUrl);
  const [label, setLabel] = useState(init.linkLabel);
  const [start, setStart] = useState(init.start);
  const left = max - title.length;

  return (
    <form action={action} className="space-y-4 text-sm">
      {init.id != null && <input type="hidden" name="id" value={init.id} />}
      <div>
        <p className="nf-label mb-1.5">Preview</p>
        <div className="flex h-9 items-center overflow-hidden rounded border border-gray-200 bg-[#45c0ea] text-[15px] text-white">
          <p className="flex-1 truncate px-3 text-center [text-shadow:0_1px_3px_rgba(0,117,162,0.66)]">
            {title.trim() ? <>{title} {link && <span className="text-[#002436] [text-shadow:none]">{label || "Learn More."}</span>}</> : <span className="italic opacity-80">Your announcement</span>}
          </p>
          <span className="flex h-full items-center bg-[#0396cc] px-4 text-sm">Member Login</span>
        </div>
        <p className="mt-1 text-xs text-gray-500">nextfab.com shows this bar on computer-sized screens; phones and most tablets hide it.</p>
      </div>

      <label className="block">
        <span className="nf-label">Announcement</span>
        <input name="title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={max} required placeholder="NextFab will be closed Thursday, December 24th, for Christmas." className="nf-input" />
        <span className={`mt-1 block text-xs ${left < 15 ? "text-amber-700" : "text-gray-500"}`}>{left} characters left. It has to fit on one line.</span>
      </label>

      <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
        <label className="block">
          <span className="nf-label">Link (optional)</span>
          <input name="link_url" value={link} onChange={(e) => setLink(e.target.value)} placeholder="/take-a-tour/ or https://…" className="nf-input" />
        </label>
        <label className="block">
          <span className="nf-label">Link text</span>
          <input name="link_label" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={40} placeholder="Learn More." disabled={!link} className="nf-input disabled:opacity-50" />
        </label>
      </div>
      {link && (
        <label className="flex items-center gap-2"><input type="checkbox" name="new_tab" defaultChecked={init.newTab} /> Open the link in a new tab (for other websites, like Eventbrite)</label>
      )}

      <fieldset>
        <legend className="nf-label mb-1">Shows on</legend>
        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2"><input type="checkbox" name="main" defaultChecked={init.main} /> nextfab.com</label>
          <label className="flex items-center gap-2"><input type="checkbox" name="portal" defaultChecked={init.portal} /> Member portal</label>
        </div>
      </fieldset>

      <fieldset className="space-y-1">
        <legend className="nf-label mb-1">Starts</legend>
        <label className="flex items-center gap-2"><input type="radio" name="start" value="now" checked={start === "now"} onChange={() => setStart("now")} /> Now</label>
        <label className="flex flex-wrap items-center gap-2"><input type="radio" name="start" value="later" checked={start === "later"} onChange={() => setStart("later")} /> On
          <input type="date" name="day" min={today} defaultValue={init.day} disabled={start !== "later"} required={start === "later"} className="nf-input w-40 disabled:opacity-50" />
          at <input type="time" name="time" defaultValue={init.time || "08:00"} disabled={start !== "later"} className="nf-input w-28 disabled:opacity-50" />
        </label>
      </fieldset>

      <label className="block">
        <span className="nf-label">Show until (optional)</span>
        <input type="date" name="until" min={today} defaultValue={init.until} className="nf-input w-44" />
        <span className="mt-1 block text-xs text-gray-500">It comes down at the end of that day (within 15 minutes) and stays in WordPress as a draft to reuse.</span>
      </label>

      <Submit label={submitLabel} />
    </form>
  );
}
