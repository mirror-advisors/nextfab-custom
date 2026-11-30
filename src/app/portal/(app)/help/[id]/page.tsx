import Link from "next/link";
import { notFound } from "next/navigation";
import { currentPersona } from "@/lib/portal-mock";
import { Panel, Pill, toneFor } from "@/components/portal/ui";

export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await currentPersona();
  const t = me.tickets.find((x) => x.id === id);
  if (!t) notFound();
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Link href="/portal/help" className="text-sm text-nf-blue">← Help desk</Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs text-[#5b6b73]">{t.id} · {t.category}</p>
          <h1 className="text-2xl font-semibold text-nf-navy">{t.subject}</h1>
        </div>
        <Pill tone={toneFor(t.status)}>{t.status}</Pill>
      </div>
      <div className="space-y-3">
        {t.thread.map((m, i) => (
          <div key={i} className={`max-w-[85%] rounded-xl px-4 py-3 text-sm ${m.from === "member" ? "ml-auto bg-nf-blue text-white" : "bg-white ring-1 ring-[#dbe5ea]"}`}>
            <p className={`mb-1 text-xs ${m.from === "member" ? "text-white/75" : "text-[#5b6b73]"}`}>{m.name} · {m.at}</p>
            {m.body}
          </div>
        ))}
      </div>
      {t.status !== "Closed" && (
        <Panel>
          <form className="space-y-3">
            <label className="nf-label" htmlFor="reply">Reply</label>
            <textarea id="reply" rows={3} className="nf-input" placeholder="Add a note or answer a question" />
            <button type="button" className="nf-btn text-sm">Send reply</button>
          </form>
        </Panel>
      )}
    </div>
  );
}
