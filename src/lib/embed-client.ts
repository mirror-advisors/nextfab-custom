// Browser side of the iframe embed. The parent page (NextFab's WordPress site) loads
// public/embed.js, which answers these messages:
//   nf:ready  → parent replies nf:hello (so we know someone is listening)
//   nf:height → parent sets the iframe height, so the form never scrolls inside a box
//   nf:scroll → parent scrolls its own page to a spot in the form (errors, top of form)
//   nf:navigate → parent leaves for Stripe Checkout (Stripe refuses to load in a frame)
// and sends, unasked:
//   nf:viewport → where the screen top is in the frame (top; negative while the frame starts
//                 lower down), screen height, and the page's sticky
//                 header height (offset), on every scroll and resize
//
// Messages go to targetOrigin "*": the /embed pages send `frame-ancestors`, so only an
// allowed NextFab site can be the parent, and nothing sent here is private (the Checkout
// URL is only usable by whoever is already filling in this form).

let parentListening = false;
const waiters = new Set<(type: string) => void>();

export type ParentViewport = { top: number; height: number; offset: number };
const viewportListeners = new Set<(v: ParentViewport) => void>();
let lastViewport: ParentViewport | null = null;

/** Calls `cb` whenever the parent page scrolls (embedded only). Returns an unsubscribe. */
export function onParentViewport(cb: (v: ParentViewport) => void): () => void {
  viewportListeners.add(cb);
  if (lastViewport) cb(lastViewport);
  return () => { viewportListeners.delete(cb); };
}

export function inFrame(): boolean {
  if (typeof window === "undefined") return false;
  try { return window.self !== window.top; } catch { return true; }
}

function post(msg: Record<string, unknown>) {
  window.parent.postMessage({ source: "nextfab-embed", ...msg }, "*");
}

/** Starts the bridge. Returns a cleanup function. Call once, from the embed layout. */
export function startEmbedBridge(root: HTMLElement): () => void {
  if (!inFrame()) return () => {};
  let last = 0;
  const report = () => {
    const h = Math.ceil(root.getBoundingClientRect().height);
    if (h > 0 && h !== last) { last = h; post({ type: "nf:height", height: h }); }
  };
  const onMessage = (e: MessageEvent) => {
    if (e.source !== window.parent || typeof e.data !== "object" || !e.data) return;
    const type = String((e.data as { type?: unknown }).type ?? "");
    if (type === "nf:hello" && !parentListening) {
      // The parent sizes the frame to fit from now on, so drop our own scrollbar. Until then
      // (or if embed.js never connects) the frame scrolls, so nothing below the fold is lost.
      parentListening = true;
      document.documentElement.style.overflow = "hidden";
      last = 0;
      report();
    }
    if (type === "nf:viewport") {
      const d = e.data as Record<string, unknown>;
      lastViewport = { top: Number(d.top) || 0, height: Number(d.height) || 0, offset: Number(d.offset) || 0 };
      for (const l of viewportListeners) l(lastViewport);
    }
    for (const w of waiters) w(type);
  };
  window.addEventListener("message", onMessage);

  const ro = new ResizeObserver(report);
  ro.observe(root);
  post({ type: "nf:ready" });
  report();
  return () => { ro.disconnect(); window.removeEventListener("message", onMessage); };
}

/** Scroll so `el` (or the top of the form) is in view, whether or not we're framed. */
export function scrollToElement(el: Element | null, block: ScrollLogicalPosition = "center") {
  if (inFrame() && parentListening) {
    const top = el ? el.getBoundingClientRect().top + window.scrollY : 0;
    post({ type: "nf:scroll", top: Math.max(0, top - (el && block === "center" ? 120 : 0)) });
    return;
  }
  if (el) el.scrollIntoView({ behavior: "smooth", block });
  else window.scrollTo({ top: 0, behavior: "smooth" });
}

export const scrollToTop = () => scrollToElement(null);

/**
 * Open `url` in the whole browser tab instead of inside the iframe. Asks the parent page
 * first (works even when the click was long ago, e.g. after a slow upload); if no parent
 * answers, tries to navigate the top window directly. Returns false when neither worked,
 * so the caller can show a link the member clicks themselves (target="_top").
 */
export async function openInTopWindow(url: string): Promise<boolean> {
  const abs = new URL(url, window.location.href).href;
  if (!inFrame()) { window.location.href = abs; return true; }
  if (parentListening) {
    const acked = await new Promise<boolean>((resolve) => {
      const done = (ok: boolean) => { waiters.delete(w); clearTimeout(timer); resolve(ok); };
      const w = (type: string) => { if (type === "nf:navigating") done(true); };
      const timer = setTimeout(() => done(false), 1500);
      waiters.add(w);
      post({ type: "nf:navigate", url: abs });
    });
    if (acked) return true;
  }
  try {
    window.top!.location.href = abs;
    return true;
  } catch {
    return false; // Browser blocked it (no recent click). The caller shows a link instead.
  }
}
