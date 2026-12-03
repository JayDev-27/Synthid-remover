'use client';

import { useEffect, useRef } from 'react';

/**
 * Full-page water surface.
 * A low-resolution 2D wave simulation (height field, two buffers) runs under
 * the cursor and is drawn as soft light and shade on a fixed, click-through
 * canvas over the page, so the whole site feels like it sits beneath a thin
 * film of water. Text stays sharp because the page itself is never warped.
 * The loop sleeps once the surface is still. Desktop pointers only; off with
 * reduced motion.
 */
const CELL = 6; // css px per simulation cell
const DAMPING = 0.9; // high damping keeps ripples close to the cursor

export function WaterSurface() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const fine = window.matchMedia('(hover: hover) and (pointer: fine)');
    const ctx = canvas.getContext('2d');
    const buf = document.createElement('canvas');
    const bctx = buf.getContext('2d');
    if (!ctx || !bctx) return;

    let w = 0;
    let h = 0;
    let cur = new Float32Array(0);
    let prev = new Float32Array(0);
    let img: ImageData | null = null;
    let raf = 0;
    let lastX = -1;
    let lastY = -1;
    let lastT = 0;

    const resize = () => {
      w = Math.ceil(window.innerWidth / CELL) + 2;
      h = Math.ceil(window.innerHeight / CELL) + 2;
      cur = new Float32Array(w * h);
      prev = new Float32Array(w * h);
      buf.width = w;
      buf.height = h;
      img = bctx.createImageData(w, h);
      canvas.width = Math.round(window.innerWidth / 2);
      canvas.height = Math.round(window.innerHeight / 2);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };

    const drop = (cx: number, cy: number, r: number, strength: number) => {
      const x0 = Math.max(1, Math.floor(cx - r));
      const x1 = Math.min(w - 2, Math.ceil(cx + r));
      const y0 = Math.max(1, Math.floor(cy - r));
      const y1 = Math.min(h - 2, Math.ceil(cy + r));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const d = Math.hypot(x - cx, y - cy);
          if (d < r) cur[y * w + x] += strength * (0.5 + 0.5 * Math.cos((d / r) * Math.PI));
        }
      }
    };

    const step = () => {
      raf = 0;
      if (!img) return;
      // propagate: next = avg-of-neighbours*2 - previous, then damp
      let energy = 0;
      for (let y = 1; y < h - 1; y++) {
        const row = y * w;
        for (let x = 1; x < w - 1; x++) {
          const i = row + x;
          const v = ((cur[i - 1] + cur[i + 1] + cur[i - w] + cur[i + w]) * 0.5 - prev[i]) * DAMPING;
          prev[i] = v;
          const a = v < 0 ? -v : v;
          if (a > energy) energy = a;
        }
      }
      const t = cur;
      cur = prev;
      prev = t;

      // shade by surface slope: one side catches light, the other falls in shadow
      const dark = document.documentElement.classList.contains('dark');
      const hr = dark ? 185 : 255, hg = dark ? 228 : 255, hb = 255, hk = dark ? 2.2 : 3;
      const sr = dark ? 0 : 24, sg = dark ? 6 : 44, sb = dark ? 18 : 78, sk = dark ? 1.8 : 1.1;
      const d = img.data;
      for (let y = 1; y < h - 1; y++) {
        const row = y * w;
        for (let x = 1; x < w - 1; x++) {
          const i = row + x;
          const s = cur[i - 1] - cur[i + 1] + (cur[i - w] - cur[i + w]);
          const p = i * 4;
          if (s >= 0) {
            d[p] = hr; d[p + 1] = hg; d[p + 2] = hb;
            d[p + 3] = s * hk > 170 ? 170 : s * hk;
          } else {
            d[p] = sr; d[p + 1] = sg; d[p + 2] = sb;
            d[p + 3] = -s * sk > 120 ? 120 : -s * sk;
          }
        }
      }
      bctx.putImageData(img, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(buf, 1, 1, w - 2, h - 2, 0, 0, canvas.width, canvas.height);

      if (energy > 0.4) {
        raf = requestAnimationFrame(step);
      } else {
        cur.fill(0);
        prev.fill(0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    };
    const run = () => {
      if (!raf) raf = requestAnimationFrame(step);
    };

    const onMove = (e: PointerEvent) => {
      if (reduce.matches || !fine.matches || e.pointerType !== 'mouse') return;
      const cx = e.clientX / CELL + 1;
      const cy = e.clientY / CELL + 1;
      const now = performance.now();
      if (lastX < 0 || now - lastT > 120) {
        lastX = cx;
        lastY = cy;
      }
      const dist = Math.hypot(cx - lastX, cy - lastY);
      const strength = Math.min(90, 18 + dist * 6);
      const steps = Math.max(1, Math.ceil(dist));
      for (let k = 1; k <= steps; k++) {
        drop(lastX + ((cx - lastX) * k) / steps, lastY + ((cy - lastY) * k) / steps, 2, strength / steps + 6);
      }
      lastX = cx;
      lastY = cy;
      lastT = now;
      run();
    };

    const onDown = (e: PointerEvent) => {
      if (reduce.matches || !fine.matches) return;
      drop(e.clientX / CELL + 1, e.clientY / CELL + 1, 3, 160);
      run();
    };

    let resizeTimer = 0;
    const onResize = () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(resize, 150);
    };

    resize();
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerdown', onDown, { passive: true });
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('resize', onResize);
      window.clearTimeout(resizeTimer);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className="water-surface pointer-events-none fixed inset-0 z-[60] h-full w-full"
    />
  );
}
