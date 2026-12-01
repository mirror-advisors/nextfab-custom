"use client";
// The welcome page's badge in the laser bed (see ThankYouScreen).
//  - Engraving: CSS runs the gantry, carriage and the engraving reveal; a canvas on top adds
//    the physics (sparks thrown off the hot spot, wood smoke rising and drifting), and the bed
//    dims while the laser runs so the glow reads.
//  - Done: glint, lift, confetti burst (CSS).
//  - Then it's a thing you can play with: it tilts toward the pointer with a light glare,
//    and you can drag it (or tap it, or use the button) to flip it over and see the back.
// Reduced motion: the finished badge, no laser, no particles, flipping without the spin.
import { useCallback, useEffect, useRef, useState } from "react";

const ENGRAVE_START = 700, ENGRAVE_END = 3720, DONE_AT = 4600; // ms, matching globals.css

// Fixed positions (not random) so the server and browser render the same thing.
const BURST = Array.from({ length: 44 }, (_, i) => {
  const ang = ((i * 360) / 44 + ((i * 29) % 13)) * (Math.PI / 180);
  const dist = 150 + ((i * 53) % 130);
  return {
    x: Math.round(Math.cos(ang) * dist * 1.35),
    y: Math.round(Math.sin(ang) * dist * 0.85 - 40),
    r: (i * 67) % 360,
    c: ["#30b7ed", "#097ab3", "#96e4ff", "#e4c899", "#c99a5b", "#091e28"][i % 6],
    w: i % 3 === 0 ? 7 : 6,
    h: i % 3 === 0 ? 7 : 11,
    round: i % 3 === 0,
    d: ((i * 11) % 7) / 60,
  };
});

const initials = (full: string) => full.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

type Spark = { x: number; y: number; px: number; py: number; vx: number; vy: number; life: number; max: number; hue: number };
type Puff = { x: number; y: number; vx: number; vy: number; r: number; grow: number; life: number; max: number; seed: number };

/** Sparks and smoke drawn at the laser spot's live position. */
function useLaserFx(canvas: React.RefObject<HTMLCanvasElement | null>, stage: React.RefObject<HTMLDivElement | null>, on: boolean) {
  useEffect(() => {
    const cv = canvas.current, st = stage.current;
    if (!on || !cv || !st) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = () => { const r = cv.getBoundingClientRect(); cv.width = r.width * dpr; cv.height = r.height * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(cv);

    const sparks: Spark[] = [], puffs: Puff[] = [];
    const t0 = performance.now();
    let last = t0, raf = 0, puffDebt = 0;
    const rand = (a: number, b: number) => a + Math.random() * (b - a);

    const frame = (now: number) => {
      const dt = Math.min(0.033, (now - last) / 1000);
      last = now;
      const t = now - t0;
      const box = cv.getBoundingClientRect();
      const spot = st.querySelector<HTMLElement>(".wl-spot")?.getBoundingClientRect();

      // Emit while the laser is burning.
      if (spot && t > ENGRAVE_START && t < ENGRAVE_END) {
        const x = spot.left + spot.width / 2 - box.left, y = spot.top + spot.height / 2 - box.top;
        for (let i = 0; i < 4; i++) {
          const a = rand(-Math.PI * 0.95, -Math.PI * 0.05), sp = rand(90, 320);
          sparks.push({ x, y, px: x, py: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0, max: rand(0.25, 0.6), hue: rand(28, 48) });
        }
        puffDebt += dt * 42; // puffs per second
        while (puffDebt >= 1) {
          puffDebt -= 1;
          puffs.push({ x: x + rand(-3, 3), y: y - 2, vx: rand(-10, 10), vy: rand(-55, -30), r: rand(6, 10), grow: rand(26, 42), life: 0, max: rand(1.3, 2.2), seed: Math.random() * 6.28 });
        }
      }

      ctx.clearRect(0, 0, box.width, box.height);

      // Smoke under the sparks: soft brown-grey puffs that rise, swell, drift and fade.
      for (let i = puffs.length - 1; i >= 0; i--) {
        const p = puffs[i]!;
        p.life += dt;
        if (p.life >= p.max) { puffs.splice(i, 1); continue; }
        const k = p.life / p.max;
        p.x += (p.vx + Math.sin(p.seed + p.life * 3) * 14) * dt;
        p.y += p.vy * dt;
        p.vy *= 0.985;
        const r = p.r + p.grow * k;
        const a = 0.15 * (1 - k) * (1 - k) * Math.min(1, p.life * 6);
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
        g.addColorStop(0, `rgba(112,98,86,${a})`);
        g.addColorStop(1, "rgba(112,98,86,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Sparks: bright streaks thrown up and out, pulled down by gravity, cooling as they fall.
      ctx.lineCap = "round";
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i]!;
        s.life += dt;
        if (s.life >= s.max) { sparks.splice(i, 1); continue; }
        s.px = s.x; s.py = s.y;
        s.vy += 1100 * dt;
        s.vx *= 0.99;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        const k = s.life / s.max;
        ctx.strokeStyle = `hsla(${s.hue - k * 18},100%,${78 - k * 30}%,${1 - k})`;
        ctx.lineWidth = 2.4 - k * 1.2;
        ctx.beginPath();
        ctx.moveTo(s.px - s.vx * dt * 1.5, s.py - s.vy * dt * 1.5);
        ctx.lineTo(s.x, s.y);
        ctx.stroke();
      }

      if (t < ENGRAVE_END + 2400 || sparks.length || puffs.length) raf = requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, box.width, box.height);
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [canvas, stage, on]);
}

export default function BadgeStage({ state, fullName, planLabel, role, since }: {
  state: "engrave" | "idle" | "blank";
  fullName: string;
  planLabel: string;
  role: string;
  /** "Member since December 2026" (computed on the server so both renders match). */
  since: string;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const [reduced, setReduced] = useState(false);
  const [ready, setReady] = useState(state !== "engrave"); // can be handled once engraving is done
  const [face, setFace] = useState(0); // 0 front, 180 back (can wind past 360 when dragged)
  const drag = useRef<{ id: number; x: number; start: number; moved: boolean } | null>(null);
  const rot = useRef({ x: 0, y: 0 }); // live tilt, on top of `face`

  useEffect(() => {
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(m.matches);
    if (state !== "engrave" || m.matches) { setReady(true); return; }
    const t = window.setTimeout(() => setReady(true), DONE_AT);
    return () => window.clearTimeout(t);
  }, [state]);

  useLaserFx(canvas, stage, state === "engrave" && !reduced);

  const paint = useCallback((ry: number, rx: number, snap: boolean) => {
    const el = card.current;
    if (!el) return;
    el.style.transition = snap ? (reduced ? "none" : "transform .7s cubic-bezier(.2,1.5,.35,1)") : "transform .08s linear";
    el.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`;
  }, [reduced]);

  useEffect(() => { paint(face, 0, true); }, [face, paint]);

  const flip = () => {
    setFace((f) => (Math.round(f / 180) % 2 === 0 ? f + 180 : f - 180));
    if ("vibrate" in navigator) navigator.vibrate?.(8);
  };

  const onMove = (e: React.PointerEvent) => {
    if (!ready) return;
    const el = card.current!;
    const r = el.parentElement!.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
    el.style.setProperty("--gx", `${(px * 100).toFixed(1)}%`);
    el.style.setProperty("--gy", `${(py * 100).toFixed(1)}%`);
    const d = drag.current;
    if (d && d.id === e.pointerId) {
      const dx = e.clientX - d.x;
      if (Math.abs(dx) > 4) d.moved = true;
      rot.current = { x: 0, y: d.start + dx * 0.55 };
      paint(rot.current.y, 0, false);
      return;
    }
    if (e.pointerType !== "mouse") return;
    // Tilt toward the pointer (a few degrees), like holding the badge up to the light.
    const back = Math.round(face / 180) % 2 !== 0;
    rot.current = { x: (0.5 - py) * 12, y: face + (px - 0.5) * (back ? -16 : 16) };
    paint(rot.current.y, rot.current.x, false);
  };

  const onDown = (e: React.PointerEvent) => {
    if (!ready || e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, x: e.clientX, start: face, moved: false };
    card.current?.classList.add("is-held");
  };

  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    card.current?.classList.remove("is-held");
    if (!d.moved) return flip(); // a tap or click flips it
    const snapped = Math.round(rot.current.y / 180) * 180; // settle on the nearest side
    if (snapped !== face) { setFace(snapped); if ("vibrate" in navigator) navigator.vibrate?.(8); }
    else paint(face, 0, true);
  };

  // The browser took the gesture (e.g. the page scrolled): put the badge back, no flip.
  const onCancel = () => {
    drag.current = null;
    card.current?.classList.remove("is-held");
    paint(face, 0, true);
  };

  const onLeave = () => { if (!drag.current) paint(face, 0, true); };

  const showingBack = Math.round(face / 180) % 2 !== 0;

  return (
    <div ref={stage} className="wl-bed relative grid place-items-center rounded-[28px] px-4 pb-6 pt-3 sm:px-6 sm:pb-12 sm:pt-12">
      {state === "engrave" && !reduced && <div aria-hidden className="wl-dim pointer-events-none absolute inset-0 rounded-[28px]" />}

      <div className={`wl-lift relative w-[min(250px,100%)] [container-type:inline-size] [perspective:1100px] sm:w-[min(400px,100%)] ${state === "engrave" ? "is-engraving" : ""}`}>
        <div
          ref={card}
          aria-hidden
          className={`wl-3d relative aspect-[1.586] touch-pan-y select-none ${ready ? "cursor-grab active:cursor-grabbing" : ""}`}
          onPointerMove={onMove}
          onPointerDown={onDown}
          onPointerUp={onUp}
          onPointerCancel={onCancel}
          onPointerLeave={onLeave}
        >
          {/* Front */}
          <div className="wl-face wl-card">
            {state === "engrave" && (
              <>
                <div className="wl-engrave absolute inset-0 flex flex-col justify-between p-[7%] pt-[9%]">
                  <div className="flex items-baseline justify-between">
                    <span className="font-display text-[4.2cqw] font-semibold tracking-[.22em]">NEXTFAB</span>
                    <span className="text-[clamp(8px,3cqw,12px)] font-medium">{role}</span>
                  </div>
                  <div className="flex items-center gap-[5%]">
                    <span className="wl-ring grid aspect-square w-[18%] shrink-0 place-items-center rounded-full font-display text-[5.5cqw] font-semibold">{initials(fullName) || "NF"}</span>
                    <div className="min-w-0">
                      <p className="truncate font-display text-[8cqw] font-semibold leading-none">{fullName}</p>
                      <p className="mt-1.5 truncate text-[clamp(9px,3.5cqw,14px)] font-medium">{planLabel}</p>
                    </div>
                  </div>
                  <div className="text-[clamp(8px,2.75cqw,11px)] font-medium">{since}</div>
                </div>
                <span className="wl-sheen-wrap absolute inset-0 overflow-hidden rounded-[16px]"><span className="wl-sheen absolute inset-y-0 -left-1/2 w-1/3" /></span>
                {/* The laser: a gantry bar that moves down, a carriage that zips across, a white-hot spot. */}
                <div className="wl-rail absolute -inset-x-[9%] top-0">
                  <span className="wl-burnline absolute inset-x-[9%] top-1/2 h-3 -translate-y-1/2" />
                  <span className="wl-head absolute top-1/2 -translate-y-1/2">
                    <span className="wl-beam absolute left-1/2 top-full block w-[3px] -translate-x-1/2" />
                    <span className="wl-spot absolute left-1/2 top-1/2 block h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full" />
                  </span>
                </div>
              </>
            )}
            {state === "idle" && <span className="wl-idle absolute left-[7%] top-[9%] block h-2.5 w-2.5 rounded-full" />}
            <span className="wl-glare pointer-events-none absolute inset-0 rounded-[16px]" />
          </div>

          {/* Back: what's on the other side of a NextFab door badge. */}
          <div className="wl-face wl-card wl-back">
            <div className="wl-engrave-static absolute inset-0 flex flex-col items-center justify-center gap-[5%] p-[8%] pt-[12%] text-center">
              <svg viewBox="0 0 48 48" className="w-[13%]" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden>
                <path d="M16 30a10 10 0 0 1 0-12M10 35a18 18 0 0 1 0-22M22 26a4 4 0 0 1 0-4" />
                <rect x="28" y="12" width="14" height="24" rx="3" />
              </svg>
              <p className="font-display text-[6.4cqw] font-semibold leading-none">Tap at the door reader</p>
              <p className="max-w-[80%] text-[clamp(8px,3cqw,12px)] font-medium leading-snug">If found, please return to the NextFab front desk.</p>
              <span className="mt-[2%] font-display text-[3.6cqw] font-semibold tracking-[.3em]">NEXTFAB</span>
            </div>
            <span className="wl-glare pointer-events-none absolute inset-0 rounded-[16px]" />
          </div>
        </div>
      </div>

      {state === "engrave" && !reduced && <canvas ref={canvas} aria-hidden className="pointer-events-none absolute inset-0 z-[4] h-full w-full" />}

      {/* When the badge is done: a burst of confetti from the badge, in brand blues and wood tones. */}
      {state === "engrave" && (
        <div aria-hidden className="wl-burst pointer-events-none absolute left-1/2 top-1/2">
          {BURST.map((b, i) => (
            <i key={i} style={{ "--dx": `${b.x}px`, "--dy": `${b.y}px`, "--r": `${b.r}deg`, background: b.c, width: b.w, height: b.h, borderRadius: b.round ? 99 : 2, "--d": `${b.d}s` } as React.CSSProperties} />
          ))}
        </div>
      )}

      {state === "engrave" && (
        <button type="button" onClick={flip} disabled={!ready} className={`wl-hint absolute bottom-0.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full px-3 py-0.5 text-[11px] sm:bottom-4 sm:py-1 sm:text-[12px] font-medium text-[#4a5f6b] transition-colors hover:text-nf-blue focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-nf-blue ${ready ? "is-ready" : ""}`}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-1.5 inline-block align-[-2px]" aria-hidden><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.5 6.2L3 16M3 21v-5h5" /></svg>
          {showingBack ? "Show the front" : "Drag or tap to flip your badge"}
        </button>
      )}
    </div>
  );
}
