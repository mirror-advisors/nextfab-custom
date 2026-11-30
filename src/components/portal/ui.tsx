import Link from "next/link";

// Small building blocks for the member portal prototype.

export function Panel({ title, action, children, className = "" }: { title?: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-[#dbe5ea] bg-white p-5 shadow-[0_1px_2px_rgba(9,30,40,.04)] ${className}`}>
      {(title || action) && (
        <div className="mb-4 flex items-center justify-between gap-3">
          {title && <h2 className="text-[13px] font-semibold uppercase tracking-[.08em] text-[#5b6b73]">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

const TONES = {
  green: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
  red: "bg-red-50 text-red-700 ring-red-600/20",
  amber: "bg-amber-50 text-amber-800 ring-amber-600/25",
  blue: "bg-sky-50 text-sky-700 ring-sky-600/20",
  gray: "bg-gray-100 text-gray-600 ring-gray-500/20",
} as const;

export function Pill({ children, tone = "gray" }: { children: React.ReactNode; tone?: keyof typeof TONES }) {
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${TONES[tone]}`}>{children}</span>;
}

export function toneFor(status: string): keyof typeof TONES {
  const s = status.toLowerCase();
  if (["active", "paid", "approved", "closed", "eligible"].includes(s)) return "green";
  if (["failed", "cancelled"].includes(s)) return "red";
  if (["pending payment", "open", "on hold", "applied"].includes(s)) return "amber";
  return "gray";
}

export function Alert({ tone, title, children, action }: { tone: "red" | "amber" | "blue"; title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  const c = {
    red: "border-red-200 bg-red-50 text-red-900",
    amber: "border-amber-200 bg-amber-50 text-amber-900",
    blue: "border-sky-200 bg-sky-50 text-sky-900",
  }[tone];
  return (
    <div className={`flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center ${c}`}>
      <div className="flex-1">
        <p className="font-semibold">{title}</p>
        {children && <div className="mt-0.5 text-sm opacity-90">{children}</div>}
      </div>
      {action}
    </div>
  );
}

export function GhostLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="inline-flex items-center justify-center rounded-md border border-[#c9d3d9] bg-white px-4 py-2 text-sm font-medium text-nf-navy hover:border-nf-sky">
      {children}
    </Link>
  );
}

export function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-[#eef2f4] py-2.5 text-sm last:border-0">
      <span className="text-[#5b6b73]">{label}</span>
      <span className="text-right font-medium text-nf-navy">{children}</span>
    </div>
  );
}

export function ProtoNote({ children }: { children: React.ReactNode }) {
  return <p className="rounded-md border border-dashed border-[#b9cbd4] bg-[#f6fafc] px-3 py-2 text-xs text-[#4a5a62]">Prototype: {children}</p>;
}
