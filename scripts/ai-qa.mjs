// AI quality check: runs the staff-console AI on the real (demo) data and lists every
// answer with the problems the code checks still find after the AI's own retry.
//
//   node scripts/ai-qa.mjs                 # request drafts, member briefs, dashboard brief
//   node scripts/ai-qa.mjs requests        # only request drafts (also: members, daily)
//   GEMINI_MODEL=gemini-3.8-flash node scripts/ai-qa.mjs   # try another model
//
// Uses .env.local. Every answer is asked fresh (counts toward AI_DAILY_LIMIT) and saved in
// ai_notes like a "Rewrite" click, so the console shows the same answers afterwards.
// Nothing else is written: no request is approved and no member is changed.
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import path from "path";
import { createJiti } from "jiti";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const line of readFileSync(path.join(root, ".env.local"), "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^"|"$/g, "");
}
const jiti = createJiti(import.meta.url, { alias: { "@": path.join(root, "src") } });
const F = await jiti.import(path.join(root, "src/lib/ai-features.ts"));
const { db } = await jiti.import(path.join(root, "src/lib/store.ts"));
const { inboxItems, KIND_LABEL } = await jiti.import(path.join(root, "src/lib/inbox.ts"));
const { clip } = await jiti.import(path.join(root, "src/lib/ai.ts"));
const { money } = await jiti.import(path.join(root, "src/lib/pricing.ts"));

const only = process.argv[2];
const stats = { answers: 0, withProblems: 0, ms: [] };
const show = (title, value, problems, ms) => {
  stats.answers++; stats.ms.push(ms);
  if (problems.length) stats.withProblems++;
  console.log(`\n━━ ${title}  (${(ms / 1000).toFixed(1)}s, ${value.model ?? ""})`);
  console.log(JSON.stringify(value.value ?? value, null, 2));
  console.log(problems.length ? `✗ ${problems.join("\n✗ ")}` : "✓ no problems found");
};
const timed = async (fn) => { const t = Date.now(); const v = await fn(); return [v, Date.now() - t]; };

if (!only || only === "requests") {
  const reqs = (await db.list("member_requests", {})).filter((r) => ["open", "waiting_member"].includes(String(r.status)));
  for (const r of reqs) {
    const m = await db.get("members", String(r.member_id));
    if (!m) continue;
    try {
      const [out, ms] = await timed(() => F.draftRequestReply(r, m, true));
      const tags = Number(m.hold_tags_out ?? 0);
      const problems = F.draftProblems(out.value, {
        first: clip(m.first_name, 40), tags, isCancel: r.type === "cancel", offerable: [],
        staffQuestion: null, member: r.source !== "staff" ? clip(r.note, 600) : null,
      });
      show(`Request draft · ${r.type} · ${m.first_name} ${m.last_name ?? ""} (${m.membership_type}, tags ${tags}) · by ${r.source ?? "member"} · reason "${r.reason ?? ""}" · note "${r.note ?? ""}"`, out, problems, ms);
    } catch (e) { console.log(`\n━━ Request ${r.id}: ERROR ${e.message}`); }
  }
}

if (!only || only === "members") {
  const members = (await db.list("members", {})).slice(0, Number(process.env.QA_MEMBERS ?? 12));
  for (const m of members) {
    try {
      const facts = await F.loadMemberFacts(String(m.id));
      const [out, ms] = await timed(() => F.memberBrief(String(m.id), facts, true));
      show(`Member brief · ${m.first_name} ${m.last_name ?? ""}`, out, F.briefProblems(out.value, out.value, facts), ms);
    } catch (e) { console.log(`\n━━ Member ${m.id}: ERROR ${e.message}`); }
  }
}

if (!only || only === "daily") {
  // Same grouping as components/admin/ai/DailyBrief.tsx.
  const items = (await inboxItems()).filter((i) => i.status === "open").slice(0, 60);
  const days = (iso) => Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 86_400_000));
  const sources = items.map((i) => ({ key: i.key, label: clip(i.memberName, 40) ?? "Member", href: i.href, kind: i.kind, facts: { type: KIND_LABEL[i.kind], member: clip(i.memberName, 60), what: i.title, detail: clip(i.detail, 200), amount: i.amount != null ? money(i.amount) : null, amount_usd: i.amount, waiting_days: days(i.since), owner: i.owner } }));
  const groups = new Map();
  for (const s of sources) groups.set(s.kind, [...(groups.get(s.kind) ?? []), s]);
  const list = [...groups.values()].flatMap((g) => [...g].sort((a, b) => b.facts.waiting_days - a.facts.waiting_days).slice(0, 4).map((s, i) => ({ ...s, facts: { ...s.facts, group: { type: s.facts.type, exact_count: g.length, total_amount: null, position_in_group: i + 1 } } })));
  const [out, ms] = await timed(() => F.dailyBrief(list, true));
  console.log("\nGroups:", [...groups.entries()].map(([k, g]) => `${k}=${g.length}`).join(", "));
  show("Dashboard brief", out, F.dailyProblems(out.value, new Map(list.map((s) => [s.key, s.facts.group.exact_count])), groups.size), ms);
}

const sorted = [...stats.ms].sort((a, b) => a - b);
console.log(`\n${stats.answers} answers, ${stats.withProblems} still with problems. Time: median ${((sorted[Math.floor(sorted.length / 2)] ?? 0) / 1000).toFixed(1)}s, slowest ${((sorted.at(-1) ?? 0) / 1000).toFixed(1)}s.`);
