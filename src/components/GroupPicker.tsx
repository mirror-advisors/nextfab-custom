"use client";
import { useId, useMemo, useRef, useState } from "react";

export type GroupOption = { code: string; name: string };

const UNASSIGNED = "0000";
const label = (g: GroupOption) => `${g.name} (${g.code})`;

/** Searchable list of every group: type part of the name or the Group ID, then pick one.
 * Posts the chosen Group ID as `name`. "0000" also finds the Unassigned group wherever Zoho
 * gave it another number (a sandbox). */
export default function GroupPicker({ id, name, groups, value, onChange, invalid, describedBy }: {
  id: string; name: string; groups: GroupOption[]; value: string; onChange: (code: string) => void; invalid?: boolean; describedBy?: string;
}) {
  const listId = useId();
  const selected = groups.find((g) => g.code === value) ?? null;
  const [query, setQuery] = useState(selected ? label(selected) : value);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || (selected && query === label(selected))) return groups;
    return groups.filter((g) =>
      g.name.toLowerCase().includes(q) || g.code.toLowerCase().includes(q)
      || (q === UNASSIGNED && g.name.trim().toLowerCase() === "unassigned"));
  }, [groups, query, selected]);

  function choose(g: GroupOption) {
    setQuery(label(g));
    setOpen(false);
    onChange(g.code);
  }

  function type(text: string) {
    setQuery(text);
    setOpen(true);
    setActive(0);
    // A typed Group ID counts as a choice; anything else waits for a pick from the list.
    const t = text.trim();
    const exact = groups.find((g) => g.code === t) ?? (t === UNASSIGNED ? groups.find((g) => g.name.trim().toLowerCase() === "unassigned") : undefined);
    onChange(exact ? exact.code : t && /^\d{1,4}$/.test(t) ? t : "");
  }

  function key(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) { setOpen(true); return; }
      const next = Math.max(0, Math.min(matches.length - 1, active + (e.key === "ArrowDown" ? 1 : -1)));
      setActive(next);
      listRef.current?.children[next]?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && open && matches[active]) {
      e.preventDefault();
      choose(matches[active]);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <div className="relative">
      <input
        id={id} type="text" role="combobox" autoComplete="off" className="nf-input" placeholder="Search by group name or Group ID"
        value={query} aria-expanded={open} aria-controls={listId} aria-autocomplete="list" aria-invalid={invalid} aria-describedby={describedBy}
        aria-activedescendant={open && matches[active] ? `${listId}-${active}` : undefined}
        onChange={(e) => type(e.target.value)} onFocus={() => setOpen(true)} onKeyDown={key}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
      />
      <input type="hidden" name={name} value={value} />
      {open && (
        <ul ref={listRef} id={listId} role="listbox" className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto border border-gray-200 bg-white text-sm shadow-lg">
          {matches.length === 0 && <li className="px-3 py-2 text-gray-500">No group matches. Enter 0000 if you don&apos;t know your Group ID number.</li>}
          {matches.map((g, i) => (
            <li key={g.code} id={`${listId}-${i}`} role="option" aria-selected={g.code === value}
              className={`cursor-pointer px-3 py-2 ${i === active ? "bg-nf-mist" : ""} ${g.code === value ? "font-medium" : ""}`}
              onMouseDown={(e) => { e.preventDefault(); choose(g); }} onMouseEnter={() => setActive(i)}>
              {g.name} <span className="text-gray-500">({g.code})</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
