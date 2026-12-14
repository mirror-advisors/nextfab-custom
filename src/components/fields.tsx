"use client";
import { useState } from "react";
import Select from "./Select";

/** Calling codes, most common first. `hint` holds country names so the picker can search them. */
export const COUNTRY_CODES: { code: string; short: string; hint: string }[] = [
  { code: "+1", short: "US/CA", hint: "United States Canada USA America" },
  { code: "+44", short: "UK", hint: "United Kingdom Britain England Scotland Wales" },
  { code: "+52", short: "MX", hint: "Mexico" },
  { code: "+61", short: "AU", hint: "Australia" },
  { code: "+64", short: "NZ", hint: "New Zealand" },
  { code: "+353", short: "IE", hint: "Ireland" },
  { code: "+33", short: "FR", hint: "France" },
  { code: "+49", short: "DE", hint: "Germany" },
  { code: "+39", short: "IT", hint: "Italy" },
  { code: "+34", short: "ES", hint: "Spain" },
  { code: "+351", short: "PT", hint: "Portugal" },
  { code: "+31", short: "NL", hint: "Netherlands Holland" },
  { code: "+32", short: "BE", hint: "Belgium" },
  { code: "+41", short: "CH", hint: "Switzerland" },
  { code: "+43", short: "AT", hint: "Austria" },
  { code: "+46", short: "SE", hint: "Sweden" },
  { code: "+47", short: "NO", hint: "Norway" },
  { code: "+45", short: "DK", hint: "Denmark" },
  { code: "+358", short: "FI", hint: "Finland" },
  { code: "+48", short: "PL", hint: "Poland" },
  { code: "+380", short: "UA", hint: "Ukraine" },
  { code: "+7", short: "RU/KZ", hint: "Russia Kazakhstan" },
  { code: "+30", short: "GR", hint: "Greece" },
  { code: "+90", short: "TR", hint: "Turkey Türkiye" },
  { code: "+972", short: "IL", hint: "Israel" },
  { code: "+971", short: "AE", hint: "United Arab Emirates UAE Dubai" },
  { code: "+966", short: "SA", hint: "Saudi Arabia" },
  { code: "+20", short: "EG", hint: "Egypt" },
  { code: "+234", short: "NG", hint: "Nigeria" },
  { code: "+233", short: "GH", hint: "Ghana" },
  { code: "+254", short: "KE", hint: "Kenya" },
  { code: "+27", short: "ZA", hint: "South Africa" },
  { code: "+91", short: "IN", hint: "India" },
  { code: "+92", short: "PK", hint: "Pakistan" },
  { code: "+880", short: "BD", hint: "Bangladesh" },
  { code: "+86", short: "CN", hint: "China" },
  { code: "+852", short: "HK", hint: "Hong Kong" },
  { code: "+886", short: "TW", hint: "Taiwan" },
  { code: "+81", short: "JP", hint: "Japan" },
  { code: "+82", short: "KR", hint: "South Korea Korea" },
  { code: "+63", short: "PH", hint: "Philippines" },
  { code: "+84", short: "VN", hint: "Vietnam" },
  { code: "+66", short: "TH", hint: "Thailand" },
  { code: "+60", short: "MY", hint: "Malaysia" },
  { code: "+65", short: "SG", hint: "Singapore" },
  { code: "+62", short: "ID", hint: "Indonesia" },
  { code: "+55", short: "BR", hint: "Brazil" },
  { code: "+54", short: "AR", hint: "Argentina" },
  { code: "+57", short: "CO", hint: "Colombia" },
  { code: "+56", short: "CL", hint: "Chile" },
  { code: "+51", short: "PE", hint: "Peru" },
  { code: "+58", short: "VE", hint: "Venezuela" },
  { code: "+593", short: "EC", hint: "Ecuador" },
  { code: "+502", short: "GT", hint: "Guatemala" },
  { code: "+503", short: "SV", hint: "El Salvador" },
  { code: "+504", short: "HN", hint: "Honduras" },
  { code: "+506", short: "CR", hint: "Costa Rica" },
  { code: "+507", short: "PA", hint: "Panama" },
  { code: "+53", short: "CU", hint: "Cuba" },
];
const CODE_OPTIONS = COUNTRY_CODES.map((c) => ({ value: c.code, label: `${c.code} ${c.short}`, hint: c.hint }));
// Longest first, so "+353…" isn't read as "+35" or "+3".
const CODES_LONGEST_FIRST = [...COUNTRY_CODES.map((c) => c.code)].sort((a, b) => b.length - a.length);

/** (215) 555-0123 as the digits arrive; numbers that don't fit the US pattern are left as typed. */
export function formatNational(code: string, raw: string): string {
  if (code !== "+1") return raw;
  let d = raw.replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("1")) d = d.slice(1);
  if (d.length > 10) return raw;
  if (d.length < 4) return d;
  if (d.length < 7) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

/** "+44 20 7946 0958" → ["+44", "20 7946 0958"]; null when it doesn't start with a known code. */
export function splitInternational(raw: string): [string, string] | null {
  const t = raw.trim().replace(/^00/, "+");
  if (!t.startsWith("+")) return null;
  const digits = "+" + t.slice(1).replace(/\D/g, "");
  const code = CODES_LONGEST_FIRST.find((c) => digits.startsWith(c));
  if (!code) return null;
  return [code, digits.slice(code.length)];
}

export function Field({ label, name, error, required, children, hint, className = "" }: {
  label: string; name: string; error?: string; required?: boolean; children: React.ReactNode; hint?: string; className?: string;
}) {
  return (
    <div className={className}>
      <label htmlFor={name} className={`nf-label ${required ? "nf-req" : ""}`}>{label}</label>
      {children}
      {hint && !error && <p className="mt-1 text-xs text-gray-500" id={`${name}-hint`}>{hint}</p>}
      {error && <p className="nf-err" id={`${name}-err`}>{error}</p>}
    </div>
  );
}

/** Country-code picker + number; emits "+1 (215) 555-0123" to a hidden input named `name`.
 * Formats US numbers as you type, and reads a pasted or autofilled "+44 …" into the code picker. */
export function PhoneInput({ name, defaultValue = "", invalid, onBlur }: { name: string; defaultValue?: string; invalid?: boolean; onBlur?: () => void }) {
  const start = splitInternational(defaultValue);
  const [code, setCode] = useState(start?.[0] ?? "+1");
  const [num, setNum] = useState(start ? formatNational(start[0], start[1]) : defaultValue);
  function type(raw: string) {
    const intl = splitInternational(raw);
    if (intl) { setCode(intl[0]); setNum(formatNational(intl[0], intl[1])); return; }
    // Deleting a bracket or dash shouldn't put it straight back.
    const shrinking = raw.length < num.length && raw.replace(/\D/g, "") === num.replace(/\D/g, "");
    setNum(shrinking ? raw : formatNational(code, raw));
  }
  return (
    <div className="flex">
      <Select ariaLabel="Country code" options={CODE_OPTIONS} value={code} searchable className="w-32 shrink-0 [&>button]:border-r-0"
        onChange={(c) => { setCode(c); setNum((n) => formatNational(c, n)); }} />
      <input id={name} type="tel" className="nf-input" inputMode="tel" autoComplete="tel" aria-invalid={invalid} value={num}
        onChange={(e) => type(e.target.value)} onBlur={onBlur} placeholder={code === "+1" ? "(215) 555-0123" : "Phone number"} />
      <input type="hidden" name={name} value={num ? `${code} ${num}` : ""} />
    </div>
  );
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Month / Day / Year dropdowns (as on the current form) → hidden ISO date. */
export function DateSelect({ name, defaultValue = "", invalid, onChange, minAge = 0, maxAge = 100 }: {
  name: string; defaultValue?: string; invalid?: boolean; onChange?: (iso: string) => void; minAge?: number; maxAge?: number;
}) {
  const [y0, m0, d0] = defaultValue ? defaultValue.split("-") : ["", "", ""];
  const [y, setY] = useState(y0);
  const [m, setM] = useState(m0);
  const [d, setD] = useState(d0);
  const thisYear = new Date().getFullYear();
  const years = Array.from({ length: maxAge - minAge + 1 }, (_, i) => String(thisYear - minAge - i));
  const daysIn = y && m ? new Date(Number(y), Number(m), 0).getDate() : 31;
  const iso = y && m && d && Number(d) <= daysIn ? `${y}-${m}-${d}` : "";
  const set = (part: "y" | "m" | "d", fn: (v: string) => void) => (val: string) => {
    fn(val);
    const next = { y, m, d, [part]: val };
    const dim = next.y && next.m ? new Date(Number(next.y), Number(next.m), 0).getDate() : 31;
    onChange?.(next.y && next.m && next.d && Number(next.d) <= dim ? `${next.y}-${next.m}-${next.d}` : "");
  };
  return (
    <div className="grid grid-cols-[1.4fr_1fr_1.1fr] gap-2">
      <Select id={name} ariaLabel="Month" placeholder="Month" invalid={invalid} value={m} onChange={set("m", setM)}
        options={MONTHS.map((mn, i) => ({ value: String(i + 1).padStart(2, "0"), label: mn }))} searchable={false} />
      <Select ariaLabel="Day" placeholder="Day" invalid={invalid} value={d} onChange={set("d", setD)}
        options={Array.from({ length: daysIn }, (_, i) => ({ value: String(i + 1).padStart(2, "0"), label: String(i + 1) }))} />
      <Select ariaLabel="Year" placeholder="Year" invalid={invalid} value={y} onChange={set("y", setY)} options={years} />
      <input type="hidden" name={name} value={iso} />
    </div>
  );
}
