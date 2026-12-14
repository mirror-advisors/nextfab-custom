"use client";
import { useEffect, useRef } from "react";

// Draw-to-sign pad. The canvas is only re-sized when its real width changes, and the
// drawing is copied across: phones fire "resize" when the browser toolbar collapses on
// scroll, and that used to wipe the signature right before the member pressed Continue.
export default function SignaturePad({ onChange, invalid }: { onChange: (dataUrl: string) => void; invalid?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const dirty = useRef(false);
  const lastWidth = useRef(0);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const c = ref.current!;
    const setup = () => {
      const r = c.getBoundingClientRect();
      if (!r.width || Math.round(r.width) === lastWidth.current) return;
      const dpr = window.devicePixelRatio || 1;
      const keep = dirty.current ? c.toDataURL("image/png") : null;
      const oldW = lastWidth.current;
      lastWidth.current = Math.round(r.width);
      c.width = r.width * dpr;
      c.height = r.height * dpr;
      const ctx = c.getContext("2d")!;
      ctx.scale(dpr, dpr);
      ctx.lineWidth = 2.2;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#0b1d27";
      if (keep) {
        const img = new Image();
        img.onload = () => {
          const scale = oldW ? r.width / oldW : 1;
          ctx.drawImage(img, 0, 0, (img.width / dpr) * scale, (img.height / dpr) * scale);
          onChangeRef.current(c.toDataURL("image/png"));
        };
        img.src = keep;
      }
    };
    // Watch the pad itself, not the window: it may start out on a hidden step with no width.
    const ro = new ResizeObserver(setup);
    ro.observe(c);
    return () => ro.disconnect();
  }, []);

  const pos = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  const down = (e: React.PointerEvent) => {
    ref.current!.setPointerCapture(e.pointerId);
    drawing.current = true;
    const ctx = ref.current!.getContext("2d")!;
    ctx.beginPath();
    ctx.moveTo(...pos(e));
  };
  const move = (e: React.PointerEvent) => {
    if (!drawing.current) return;
    const ctx = ref.current!.getContext("2d")!;
    ctx.lineTo(...pos(e));
    ctx.stroke();
    dirty.current = true;
  };
  const up = () => {
    if (!drawing.current) return;
    drawing.current = false;
    if (dirty.current) onChange(ref.current!.toDataURL("image/png"));
  };
  const clear = () => {
    const c = ref.current!;
    c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
    dirty.current = false;
    onChange("");
  };

  return (
    <div>
      <div className={`relative h-40 border-2 border-dashed bg-white ${invalid ? "border-red-400" : "border-[#c9d3d9]"}`}>
        <canvas
          ref={ref}
          className="h-full w-full touch-none cursor-crosshair"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onPointerLeave={up}
          role="img"
          aria-label="Signature pad: draw your signature with a finger, stylus or mouse"
        />
        <span className="pointer-events-none absolute bottom-3 left-4 right-4 border-t border-gray-300 pt-1 text-xs text-gray-400">Sign above</span>
      </div>
      <button type="button" onClick={clear} className="mt-2 py-1 text-sm text-nf-blue underline">Clear signature</button>
    </div>
  );
}
