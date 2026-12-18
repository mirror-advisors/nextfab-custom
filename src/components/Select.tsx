"use client";
import { useEffect, useId, useMemo, useRef, useState } from "react";

export type SelectOption = { value: string; label: string; disabled?: boolean; hint?: string };

/** Our own dropdown (no native <select>): a button that opens a list. Long lists get a search box;
 * short ones jump to an option as you type. Posts `value` under `name` like a native select,
 * including `required` (the browser's "please fill in" check still works). */
export default function Select({
  id, name, options, value, defaultValue = "", onChange, placeholder = "Select…", required, invalid,
  className = "", size = "md", ariaLabel, searchable, disabled, describedBy, form,
}: {
  id?: string; name?: string; options: (SelectOption | string)[]; value?: string; defaultValue?: string;
  onChange?: (value: string) => void; placeholder?: string; required?: boolean; invalid?: boolean;
  className?: string; size?: "sm" | "md"; ariaLabel?: string; searchable?: boolean; disabled?: boolean; describedBy?: string;
  /** id of a <form> elsewhere on the page that this value belongs to (like the native `form` attribute). */
  form?: string;
}) {
  const opts = useMemo(() => options.map((o) => (typeof o === "string" ? { value: o, label: o } : o)), [options]);
  const [own, setOwn] = useState(defaultValue);
  const current = value ?? own;
  const selected = opts.find((o) => o.value === current);
  const canSearch = searchable ?? opts.length > 8;

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [up, setUp] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const listId = useId();

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return opts;
    const starts = opts.filter((o) => o.label.toLowerCase().startsWith(q) || o.value.toLowerCase().startsWith(q));
    const rest = opts.filter((o) => !starts.includes(o) && (o.label.toLowerCase().includes(q) || (o.hint ?? "").toLowerCase().includes(q)));
    return [...starts, ...rest];
  }, [opts, query]);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!rootRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (canSearch) searchRef.current?.focus();
    listRef.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, canSearch]);

  function show() {
    if (disabled) return;
    // Open upwards when there isn't room below (matters inside the embedded iframe).
    const r = buttonRef.current?.getBoundingClientRect();
    setUp(Boolean(r && window.innerHeight - r.bottom < 280 && r.top > window.innerHeight - r.bottom));
    setQuery("");
    setActive(Math.max(0, opts.findIndex((o) => o.value === current)));
    setOpen(true);
  }
  function hide(refocus = true) {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  }
  function pick(o: SelectOption) {
    if (o.disabled) return;
    setOwn(o.value);
    onChange?.(o.value);
    hide();
  }
  function move(step: number) {
    if (!shown.length) return;
    let i = active;
    for (let n = 0; n < shown.length; n++) {
      i = (i + step + shown.length) % shown.length;
      if (!shown[i].disabled) break;
    }
    setActive(i);
  }
  // Short lists: typing jumps to the first option starting with what was typed.
  function typeAhead(ch: string) {
    const now = Date.now();
    typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : "") + ch.toLowerCase(), at: now };
    const i = shown.findIndex((o) => !o.disabled && o.label.toLowerCase().startsWith(typed.current.text));
    if (i >= 0) { setActive(i); if (!open) pick(shown[i]); }
  }
  function onKey(e: React.KeyboardEvent) {
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); show(); }
      else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !canSearch) typeAhead(e.key);
      else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && canSearch) { e.preventDefault(); show(); setQuery(e.key); }
      return;
    }
    if (e.key === "ArrowDown") { e.preventDefault(); move(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); move(-1); }
    else if (e.key === "Home") { e.preventDefault(); setActive(0); }
    else if (e.key === "End") { e.preventDefault(); setActive(shown.length - 1); }
    else if (e.key === "Enter") { e.preventDefault(); if (shown[active]) pick(shown[active]); }
    else if (e.key === "Escape") { e.preventDefault(); hide(); }
    else if (e.key === "Tab") hide(false);
    else if (!canSearch && e.key.length === 1 && !e.metaKey && !e.ctrlKey) typeAhead(e.key);
  }

  const pad = size === "sm" ? "!py-1.5 text-sm" : "";
  return (
    <div ref={rootRef} className={`relative ${className}`} onKeyDown={onKey}>
      <button
        ref={buttonRef} id={id} type="button" disabled={disabled}
        className={`nf-input flex items-center justify-between gap-2 text-left ${pad} ${invalid ? "!border-[#d64545]" : ""} ${disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}
        aria-haspopup="listbox" aria-expanded={open} aria-controls={listId} aria-label={ariaLabel} aria-describedby={describedBy}
        onClick={() => (open ? hide() : show())}
      >
        <span className={`truncate ${selected ? "" : "text-gray-400"}`}>{selected ? selected.label : placeholder}</span>
        <svg aria-hidden viewBox="0 0 20 20" className={`h-4 w-4 shrink-0 text-gray-500 transition-transform ${open ? "rotate-180" : ""}`}><path fill="currentColor" d="M5.5 7.5 10 12l4.5-4.5z" /></svg>
      </button>
      {/* Carries the value in the form, and lets the browser enforce `required`. */}
      <input
        tabIndex={-1} aria-hidden name={name} form={form} value={current} required={required} onChange={() => {}}
        onFocus={() => buttonRef.current?.focus()}
        className="pointer-events-none absolute bottom-0 left-1/2 h-px w-px opacity-0"
      />
      {open && (
        <div className={`absolute left-0 z-40 w-full min-w-[12rem] border border-gray-200 bg-white shadow-lg ${up ? "bottom-full mb-1" : "top-full mt-1"}`}>
          {canSearch && (
            <div className="border-b border-gray-100 p-2">
              <input
                ref={searchRef} type="text" value={query} placeholder="Type to search" autoComplete="off"
                role="combobox" aria-controls={listId} aria-expanded aria-autocomplete="list"
                aria-activedescendant={shown[active] ? `${listId}-${active}` : undefined}
                className="w-full rounded-sm border border-gray-200 px-2 py-1.5 text-sm outline-none focus:border-nf-sky"
                onChange={(e) => { setQuery(e.target.value); setActive(0); }}
              />
            </div>
          )}
          <ul ref={listRef} id={listId} role="listbox" aria-label={ariaLabel} className="max-h-64 overflow-y-auto py-1 text-sm">
            {shown.length === 0 && <li className="px-3 py-2 text-gray-500">No matches</li>}
            {shown.map((o, i) => (
              <li
                key={o.value || `empty-${i}`} id={`${listId}-${i}`} data-i={i} role="option" aria-selected={o.value === current} aria-disabled={o.disabled}
                className={`flex items-center justify-between gap-3 px-3 py-2 ${o.disabled ? "cursor-default text-gray-400" : "cursor-pointer"} ${i === active && !o.disabled ? "bg-nf-mist" : ""} ${o.value === current ? "font-medium text-nf-navy" : ""}`}
                onPointerDown={(e) => e.preventDefault()} onClick={() => pick(o)} onPointerEnter={() => !o.disabled && setActive(i)}
              >
                <span>{o.label}</span>
                {o.value === current && <svg aria-hidden viewBox="0 0 20 20" className="h-4 w-4 text-nf-blue"><path fill="currentColor" d="M8 13.2 4.8 10l-1.1 1.1L8 15.4l8.3-8.3-1.1-1.1z" /></svg>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
