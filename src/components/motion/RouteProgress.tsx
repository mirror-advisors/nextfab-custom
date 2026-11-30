"use client";
// Thin progress bar at the top of the window while a page is loading. Starts when someone
// clicks an internal link or submits a form, finishes when the URL changes. A safety timer
// clears it if a form answers without navigating.
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

type State = "idle" | "loading" | "done";

export default function RouteProgress() {
  const path = usePathname();
  const search = useSearchParams()?.toString();
  const [state, setState] = useState<State>("idle");
  const loading = useRef(false);
  const timers = useRef<number[]>([]);

  const clear = () => { timers.current.forEach((t) => window.clearTimeout(t)); timers.current = []; };
  const finish = () => {
    if (!loading.current) return;
    loading.current = false;
    clear();
    setState("done");
    timers.current.push(window.setTimeout(() => setState("idle"), 450));
  };
  const start = () => {
    clear();
    loading.current = true;
    setState("loading");
    timers.current.push(window.setTimeout(finish, 12_000));
  };

  // The URL changed: the new page is on screen.
  useEffect(() => { finish(); }, [path, search]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a || !a.href || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return; // same page or #hash
      start();
    };
    const onSubmit = (e: SubmitEvent) => { if (!e.defaultPrevented) start(); };
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit);
    return () => { document.removeEventListener("click", onClick, true); document.removeEventListener("submit", onSubmit); clear(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return <div aria-hidden className={`nf-progress ${state === "idle" ? "" : state}`} />;
}
