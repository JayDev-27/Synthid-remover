'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';

/**
 * Before/after wipe. Until the visitor touches it, the wipe is scrubbed by
 * scroll position (so the reveal "plays" as you read). Pointer drag works with
 * vertical page scrolling still free (touch-action: pan-y), and a real range
 * input gives keyboard + screen-reader control.
 */
export function Compare() {
  const frameRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(12);
  const [touched, setTouched] = useState(false);
  const dragging = useRef(false);

  useEffect(() => {
    if (touched) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      setPos(50);
      return;
    }
    let raf = 0;
    const update = () => {
      raf = 0;
      const el = frameRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight;
      // 0 when the frame's top hits 90% of the viewport, 1 when its centre reaches 40%.
      const start = vh * 0.9;
      const end = vh * 0.4 - r.height / 2;
      const t = Math.min(1, Math.max(0, (start - r.top) / (start - end)));
      const eased = 1 - Math.pow(1 - t, 3);
      setPos(12 + eased * 76);
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [touched]);

  const setFromClientX = useCallback((x: number) => {
    const el = frameRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos(Math.min(100, Math.max(0, ((x - r.left) / r.width) * 100)));
  }, []);

  return (
    <figure className="reveal-scale">
      <div
        ref={frameRef}
        className="group relative aspect-[1200/655] w-full cursor-ew-resize select-none overflow-hidden rounded-[22px] bg-black shadow-[0_40px_120px_-40px_rgba(0,0,0,0.6)] focus-within:ring-2 focus-within:ring-accent sm:rounded-[32px]"
        style={{ touchAction: 'pan-y' }}
        onPointerDown={(e) => {
          dragging.current = true;
          setTouched(true);
          e.currentTarget.setPointerCapture?.(e.pointerId);
          setFromClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (dragging.current) setFromClientX(e.clientX);
        }}
        onPointerUp={() => (dragging.current = false)}
        onPointerCancel={() => (dragging.current = false)}
      >
        <img
          src={`${basePath}/hero-watermarked.jpg`}
          alt="Original AI-generated photo with a visible sparkle badge in the bottom-right corner"
          width={1200}
          height={655}
          loading="lazy"
          decoding="async"
          className="absolute inset-0 h-full w-full object-cover"
          draggable={false}
        />
        <img
          src={`${basePath}/hero-cleaned.jpg`}
          alt="The same photo after cleaning, with the badge removed"
          width={1200}
          height={655}
          loading="lazy"
          decoding="async"
          className="absolute inset-0 h-full w-full object-cover"
          style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
          draggable={false}
        />

        <span className="pointer-events-none absolute left-3 top-3 rounded-full bg-black/55 px-3 py-1 text-[12px] font-medium text-white backdrop-blur-md sm:left-5 sm:top-5">
          Cleaned
        </span>
        <span className="pointer-events-none absolute right-3 top-3 rounded-full bg-black/55 px-3 py-1 text-[12px] font-medium text-white/85 backdrop-blur-md sm:right-5 sm:top-5">
          Original
        </span>

        <div className="pointer-events-none absolute inset-y-0 w-px bg-white/90" style={{ left: `${pos}%` }} aria-hidden="true">
          <div className="absolute left-1/2 top-1/2 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-black shadow-xl backdrop-blur transition-transform duration-500 ease-out group-hover:scale-110 group-active:scale-95">
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M9 6l-5 6 5 6M15 6l5 6-5 6" />
            </svg>
          </div>
        </div>

        <label className="sr-only" htmlFor="compare-range">
          Reveal the cleaned image
        </label>
        <input
          id="compare-range"
          type="range"
          min={0}
          max={100}
          step={1}
          value={Math.round(pos)}
          onChange={(e) => {
            setTouched(true);
            setPos(Number(e.target.value));
          }}
          aria-valuetext={`${Math.round(pos)}% cleaned`}
          className="absolute bottom-0 left-0 h-px w-px opacity-0"
        />
      </div>
      <figcaption className="mt-4 text-center text-[14px] text-muted">
        Drag, or focus and use the arrow keys, to compare.
      </figcaption>
    </figure>
  );
}
