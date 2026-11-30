"use client";
// Fades [data-reveal] elements up as they scroll into view. Content is only hidden once
// the html element has the "nf-js" class (set by a tiny inline script in the root layout),
// so without JavaScript everything is simply visible. A CSS fallback also reveals anything
// still hidden after a few seconds.
import { usePathname } from "next/navigation";
import { useEffect } from "react";

export default function ScrollReveal() {
  const path = usePathname();
  useEffect(() => {
    const els = Array.from(document.querySelectorAll<HTMLElement>("[data-reveal]:not(.is-in)"));
    if (!els.length) return;
    if (!("IntersectionObserver" in window) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      els.forEach((el) => el.classList.add("is-in"));
      return;
    }
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.add("is-in");
        io.unobserve(e.target);
      }
    }, { rootMargin: "0px 0px -8% 0px", threshold: 0.12 });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [path]);
  return null;
}
