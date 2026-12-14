import "server-only";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { Row } from "./store";
import { money, totalText } from "./pricing";
import { SIGN_STATEMENT, TERMS, TERMS_VERSION } from "./terms";

// The signed agreement as a PDF, for the member's Attachments in Zoho. Same content as the
// agreement page (components/AgreementDocument.tsx), which stays the Agreement Link.

const TZ = "America/New_York";
const PAGE = { w: 612, h: 792, margin: 54 }; // US Letter, 0.75in margins
const INK = rgb(0.04, 0.11, 0.15), GREY = rgb(0.42, 0.45, 0.48);

const dateET = (v: unknown, withTime = false) => {
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-US", { timeZone: TZ, month: "long", day: "numeric", year: "numeric", ...(withTime ? { hour: "numeric", minute: "2-digit", timeZoneName: "short" } : {}) });
};
// DOB is a plain date: don't shift it through a time zone.
const plainDate = (v: unknown) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? ""));
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" }) : "";
};
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());

/** "Jane Doe_Membership Agreement_2026-12-15.pdf": the member's name and the day they signed (ET). */
export function agreementFileName(s: Row): string {
  const name = [str(s.first_name), str(s.last_name)].filter(Boolean).join(" ").replace(/[\\/:*?"<>|]+/g, "").replace(/\s+/g, " ") || "Member";
  const d = new Date(String(s.signed_at ?? s.created_at ?? ""));
  const day = Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-CA", { timeZone: TZ }); // YYYY-MM-DD
  return `${name}_Membership Agreement${day ? `_${day}` : ""}.pdf`;
}

export async function agreementPdf(s: Row, signature: { bytes: Buffer; type: string } | null): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle("NextFab Membership Agreement");
  doc.setAuthor("NextFab");
  doc.setSubject(`${str(s.first_name)} ${str(s.last_name)}`.trim());
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  // The standard fonts only cover Windows-1252; anything else (emoji, other scripts in a name)
  // becomes "?" rather than failing the whole PDF.
  const safe = (font: PDFFont, text: string) =>
    [...text.replace(/\t/g, " ")].map((c) => { try { font.encodeText(c); return c; } catch { return "?"; } }).join("");

  let page: PDFPage = doc.addPage([PAGE.w, PAGE.h]);
  let y = PAGE.h - PAGE.margin;
  const width = PAGE.w - PAGE.margin * 2;
  const newPage = () => { page = doc.addPage([PAGE.w, PAGE.h]); y = PAGE.h - PAGE.margin; };
  const room = (h: number) => { if (y - h < PAGE.margin) newPage(); };

  function wrap(text: string, font: PDFFont, size: number, max: number): string[] {
    const out: string[] = [];
    for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
      const para = safe(font, raw);
      if (!para.trim()) { out.push(""); continue; }
      let line = "";
      for (const word of para.split(/ +/)) {
        const next = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(next, size) <= max) { line = next; continue; }
        if (line) out.push(line);
        // A single word longer than the line (a long email): break it by characters.
        let w = word;
        while (font.widthOfTextAtSize(w, size) > max) {
          let i = w.length - 1;
          while (i > 1 && font.widthOfTextAtSize(w.slice(0, i), size) > max) i--;
          out.push(w.slice(0, i)); w = w.slice(i);
        }
        line = w;
      }
      out.push(line);
    }
    return out;
  }

  function text(t: string, { size = 10, font = regular, color = INK, gap = 1.45, after = 0 }: { size?: number; font?: PDFFont; color?: typeof INK; gap?: number; after?: number } = {}) {
    for (const line of wrap(t, font, size, width)) {
      room(size * gap);
      y -= size * gap;
      if (line) page.drawText(line, { x: PAGE.margin, y, size, font, color });
    }
    y -= after;
  }
  const heading = (t: string) => { room(34); y -= 12; text(t.toUpperCase(), { size: 9, font: bold, color: GREY, after: 2 }); };

  // Title
  text("NextFab Membership Agreement", { size: 18, font: bold, gap: 1.2 });
  text(`Terms version ${str(s.terms_version)}  ·  Ref ${str(s.id).slice(0, 8)}`, { size: 9, color: GREY, after: 6 });

  heading("Member");
  const name = `${str(s.first_name)} ${str(s.last_name)}`.trim() + (str(s.preferred_name) ? ` ("${str(s.preferred_name)}")` : "");
  text(name, { font: bold });
  text([str(s.email), str(s.phone), s.dob ? `Date of birth ${plainDate(s.dob)}` : ""].filter(Boolean).join("  ·  "));
  text([s.address_line1, s.address_line2, s.city, s.state, s.postal_code, s.country].map(str).filter(Boolean).join(", "));
  text(`Emergency contact: ${[`${str(s.ec_first_name)} ${str(s.ec_last_name)}`.trim(), str(s.ec_phone)].filter(Boolean).join(", ")}`);

  heading("Selection");
  const lines = (s.quote_lines as { label: string; amount: number; monthly?: boolean }[] | undefined) ?? [];
  for (const l of lines) text(`${l.label}: ${money(l.amount)}${l.monthly ? " / month" : ""}`);
  if (str(s.group_name)) text(`Group: ${str(s.group_name)}`);
  if (str(s.course_name)) text(`Course: ${str(s.course_name)}`);
  text(`Sub Total ${money(Number(s.subtotal ?? 0))}  ·  Coupon ${money(Number(s.coupon_discount ?? 0))}${str(s.coupon_code) ? ` (${str(s.coupon_code)})` : ""}  ·  Total ${totalText(s)}`, { font: bold });

  heading("Terms & Conditions");
  if (str(s.terms_version) === TERMS_VERSION) text(TERMS, { size: 8.5, gap: 1.4 });
  else text(`Signed under an earlier version (${str(s.terms_version)}) of the agreement; the current text isn't shown for it.`, { color: GREY });
  y -= 6;
  text(SIGN_STATEMENT, { size: 9.5 });

  heading("Signature");
  if (signature) {
    try {
      const img = /png/i.test(signature.type) ? await doc.embedPng(signature.bytes) : await doc.embedJpg(signature.bytes);
      const h = 70, w = Math.min(width, (img.width / img.height) * h);
      room(h + 8);
      y -= h;
      page.drawImage(img, { x: PAGE.margin, y, width: w, height: h });
      page.drawLine({ start: { x: PAGE.margin, y: y - 2 }, end: { x: PAGE.margin + Math.max(w, 220), y: y - 2 }, thickness: 0.6, color: GREY });
      y -= 6;
    } catch { text("(signature image could not be embedded)", { color: GREY }); }
  }
  text(`Signed electronically ${dateET(s.signed_at, true)} from IP ${str(s.signer_ip) || "unknown"}`, { size: 9, color: GREY });

  // Page numbers
  const pages = doc.getPages();
  pages.forEach((p, i) => p.drawText(`Page ${i + 1} of ${pages.length}`, { x: PAGE.w - PAGE.margin - 60, y: PAGE.margin / 2, size: 8, font: regular, color: GREY }));

  return Buffer.from(await doc.save());
}
