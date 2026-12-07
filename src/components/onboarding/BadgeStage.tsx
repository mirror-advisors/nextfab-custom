"use client";
// The welcome page's badge in the laser bed (see ThankYouScreen), drawn from NextFab's door-badge template.
//  - Engraving: CSS runs the gantry, carriage and the reveal of the printed badge; a canvas on top adds
//    the physics (sparks thrown off the hot spot, smoke rising and drifting), and the bed
//    dims while the laser runs so the glow reads.
//  - Done: a glint crosses the badge and it lifts off the bed (CSS).
//  - Then it's a thing you can play with: it tilts toward the pointer,
//    and you can drag it (or tap it, or use the button) to flip it over and see the back.
// Reduced motion: the finished badge, no laser, no particles, flipping without the spin.
import { useCallback, useEffect, useId, useRef, useState } from "react";

const ENGRAVE_START = 700, ENGRAVE_END = 3720, DONE_AT = 4600; // ms, matching globals.css

// NextFab's door-badge template (243 × 153, a CR80 card): name band on top, photo box,
// role and join date, NEXTFAB wordmark. Drawn as SVG in the template's own units so it scales,
// and laser-burned into wood: the template's blue areas are burnt, its white text is the bare
// wood left showing through the burnt band.
const BURN = "#58381f"; // multiplied over the wood (globals.css), so the grain shows through
const W = 243, H = 153;

/** Splits "Jo Ann Rivera" into ["Jo Ann", "Rivera"] for the two name lines. */
function nameLines(full: string): [string, string] {
  const w = full.trim().split(/\s+/).filter(Boolean);
  if (w.length < 2) return [w[0] ?? "", ""];
  return [w.slice(0, -1).join(" "), w.at(-1)!];
}

/** A line of text that shrinks to fit `max` units (Barlow Condensed bold is about 0.47em a character). */
function Fit({ text, x, y, size, max, anchor = "start", ...rest }: { text: string; x: number; y: number; size: number; max: number; anchor?: "start" | "end" } & React.SVGProps<SVGTextElement>) {
  const est = text.length * size * 0.47;
  const fs = est > max ? Math.max(size * 0.62, (max / est) * size) : size;
  const tooLong = text.length * fs * 0.47 > max;
  return (
    <text x={x} y={y} fontSize={fs} textAnchor={anchor} {...(tooLong ? { textLength: max, lengthAdjust: "spacingAndGlyphs" } : {})} {...rest}>
      {text}
    </text>
  );
}

function BadgeFace({ fullName, planLabel, role, joined }: { fullName: string; planLabel: string; role: string; joined: string }) {
  const [first, last] = nameLines(fullName);
  const mask = `wl-band-${useId().replace(/:/g, "")}`;
  const bold = { fontWeight: 700 } as const, semi = { fontWeight: 600 } as const;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 h-full w-full font-display" role="img" aria-label={`${fullName}, ${role}`}>
      {/* The band is burnt; the name and plan are cut out of it, so the wood shows through. */}
      <mask id={mask} maskUnits="userSpaceOnUse" x="0" y="0" width={W} height={H}>
        <rect x="9" y="9" width="225" height="50" fill="#fff" />
        <g fill="#000" style={bold}>
          <Fit text={first} x={15} y={last ? 31 : 43} size={19} max={last ? 140 : 210} />
          {last && <Fit text={last} x={15} y={53} size={19} max={140} />}
          <Fit text={planLabel} x={229} y={54} size={8.6} max={last ? 66 : 210} anchor="end" style={semi} />
        </g>
      </mask>
      <rect x="9" y="9" width="225" height="50" fill={BURN} mask={`url(#${mask})`} />
      {/* Photo box with the template's silhouette. */}
      <svg x="9" y="71" width="72" height="73" viewBox="0 0 72 73">
        <rect x="1.25" y="1.25" width="69.5" height="70.5" fill="none" stroke={BURN} strokeWidth="2.5" />
        <circle cx="36" cy="27" r="14.5" fill={BURN} />
        <path d="M8 72c0-16 12.5-27 28-27s28 11 28 27z" fill={BURN} />
      </svg>
      <g fill={BURN} style={bold}>
        <Fit text={role.toUpperCase()} x={91} y={85} size={19} max={142} />
        <Fit text={joined.toUpperCase()} x={91} y={106} size={16} max={142} style={semi} />
        <text x="89" y="143.5" fontSize="31" textLength="145" lengthAdjust="spacingAndGlyphs">NEXTFAB</text>
      </g>
    </svg>
  );
}

/** The back: a small mark and a return line (placeholder until NextFab decides what goes here). */
function BadgeBack() {
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 h-full w-full font-display" aria-hidden>
      <g fill={BURN} textAnchor="middle" style={{ fontWeight: 700 }}>
        <text x={W / 2} y="72" fontSize="22" textLength="104" lengthAdjust="spacingAndGlyphs">NEXTFAB</text>
        <rect x={W / 2 - 18} y="82" width="36" height="1.6" />
        <text x={W / 2} y="101" fontSize="9.5" style={{ fontWeight: 600 }}>If found, please return to NextFab</text>
        <text x={W / 2} y="114" fontSize="9.5" style={{ fontWeight: 600 }}>nextfab.com</text>
      </g>
    </svg>
  );
}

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

export default function BadgeStage({ state, fullName, planLabel, role, joined }: {
  state: "engrave" | "idle" | "blank";
  fullName: string;
  planLabel: string;
  role: string;
  /** Join date, e.g. "Dec 7, 2026" (computed on the server so both renders match). */
  joined: string;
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

  // snap: settle on a side (ease-in-out, like turning a card over by hand); hover: follow the
  // pointer smoothly; drag: follow the finger exactly.
  const paint = useCallback((ry: number, rx: number, mode: "snap" | "hover" | "drag") => {
    const el = card.current;
    if (!el) return;
    el.style.transition = reduced || mode === "drag" ? "none" : mode === "snap" ? "transform .8s var(--ease-in-out)" : "transform .45s var(--ease-out)";
    el.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`;
  }, [reduced]);

  useEffect(() => { paint(face, 0, "snap"); }, [face, paint]);

  const flip = () => {
    setFace((f) => (Math.round(f / 180) % 2 === 0 ? f + 180 : f - 180));
    if ("vibrate" in navigator) navigator.vibrate?.(8);
  };

  const onMove = (e: React.PointerEvent) => {
    if (!ready) return;
    const el = card.current!;
    const r = el.parentElement!.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
    const d = drag.current;
    if (d && d.id === e.pointerId) {
      const dx = e.clientX - d.x;
      if (Math.abs(dx) > 4) d.moved = true;
      rot.current = { x: 0, y: d.start + dx * 0.55 };
      paint(rot.current.y, 0, "drag");
      return;
    }
    if (e.pointerType !== "mouse") return;
    // Tilt toward the pointer (a few degrees), like holding the badge up to the light.
    const back = Math.round(face / 180) % 2 !== 0;
    rot.current = { x: (0.5 - py) * 12, y: face + (px - 0.5) * (back ? -16 : 16) };
    paint(rot.current.y, rot.current.x, "hover");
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
    else paint(face, 0, "snap");
  };

  // The browser took the gesture (e.g. the page scrolled): put the badge back, no flip.
  const onCancel = () => {
    drag.current = null;
    card.current?.classList.remove("is-held");
    paint(face, 0, "snap");
  };

  const onLeave = () => { if (!drag.current) paint(face, 0, "snap"); };

  const showingBack = Math.round(face / 180) % 2 !== 0;

  return (
    <div ref={stage} className="wl-bed relative grid place-items-center rounded-[28px] px-4 pb-5 pt-4 sm:px-6 sm:pb-12 sm:pt-12">
      {state === "engrave" && !reduced && <div aria-hidden className="wl-dim pointer-events-none absolute inset-0 rounded-[28px]" />}

      <div className={`wl-lift relative w-[min(224px,100%)] [container-type:inline-size] [perspective:1100px] sm:w-[min(400px,100%)] ${state === "engrave" ? "is-engraving" : ""}`}>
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
                <div className="wl-engrave absolute inset-0">
                  <BadgeFace fullName={fullName} planLabel={planLabel} role={role} joined={joined} />
                </div>
                <span className="wl-sheen-wrap absolute inset-0 overflow-hidden rounded-[3.6cqw]"><span className="wl-sheen absolute inset-y-0 -left-1/2 w-1/3" /></span>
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
          </div>

          {/* Back: a return line, so flipping it over shows something. */}
          <div className="wl-face wl-card wl-back"><div className="wl-burnt absolute inset-0"><BadgeBack /></div></div>
        </div>
      </div>

      {state === "engrave" && !reduced && <canvas ref={canvas} aria-hidden className="pointer-events-none absolute inset-0 z-[4] h-full w-full" />}

      {state === "engrave" && (
        <button type="button" onClick={flip} disabled={!ready} className={`wl-hint absolute bottom-0.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full px-3 py-1 text-[12px] font-medium hover:text-nf-blue focus-visible:text-nf-blue focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-nf-blue sm:bottom-4 sm:text-[13px] ${ready ? "is-ready" : ""}`}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-1.5 inline-block align-[-2px]" aria-hidden><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.5 6.2L3 16M3 21v-5h5" /></svg>
          {showingBack ? "Show the front" : "Drag or tap to flip your badge"}
        </button>
      )}
    </div>
  );
}
