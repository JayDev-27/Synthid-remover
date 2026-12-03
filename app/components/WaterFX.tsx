'use client';

import { useEffect, useRef } from 'react';

/**
 * "Water" hover effect.
 * Any `.water` element becomes a hover zone: while the pointer moves over it,
 * its `.water-img` children are run through an SVG turbulence + displacement
 * filter whose strength follows pointer speed and settles like a surface
 * going still. A soft caustic light (`.water-light`) follows the cursor, and a
 * click/tap drops a ripple ring. Desktop pointers only; off with reduced motion.
 */
export function WaterFX() {
  const turbRef = useRef<SVGFETurbulenceElement>(null);
  const dispRef = useRef<SVGFEDisplacementMapElement>(null);

  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const fine = window.matchMedia('(hover: hover) and (pointer: fine)');

    let active: HTMLElement | null = null;
    let raf = 0;
    let scale = 0;
    let target = 0;
    let lastX = 0;
    let lastY = 0;
    let lastT = 0;
    let t = 0;

    const tick = () => {
      raf = 0;
      t += 0.012;
      scale += (target - scale) * 0.12;
      target *= 0.9; // surface calms down when the pointer stops
      const turb = turbRef.current;
      const disp = dispRef.current;
      if (turb && disp) {
        const fx = 0.006 + Math.sin(t) * 0.0018;
        const fy = 0.011 + Math.cos(t * 0.8) * 0.0025;
        turb.setAttribute('baseFrequency', `${fx.toFixed(4)} ${fy.toFixed(4)}`);
        disp.setAttribute('scale', scale.toFixed(2));
      }
      if (scale > 0.25 || active) {
        raf = requestAnimationFrame(tick);
      } else {
        document.querySelectorAll('.water.is-rippling').forEach((el) => el.classList.remove('is-rippling'));
        disp?.setAttribute('scale', '0');
      }
    };
    const run = () => {
      if (!raf) raf = requestAnimationFrame(tick);
    };

    const onMove = (e: PointerEvent) => {
      if (reduce.matches || !fine.matches) return;
      const zone = (e.target as Element | null)?.closest?.('.water') as HTMLElement | null;
      if (zone !== active) {
        active?.classList.remove('is-hovering');
        active = zone;
        if (zone) zone.classList.add('is-hovering', 'is-rippling');
      }
      if (!zone) return;
      const r = zone.getBoundingClientRect();
      zone.style.setProperty('--wx', `${e.clientX - r.left}px`);
      zone.style.setProperty('--wy', `${e.clientY - r.top}px`);
      const now = performance.now();
      const dt = Math.max(16, now - lastT);
      const speed = Math.hypot(e.clientX - lastX, e.clientY - lastY) / dt; // px per ms
      lastX = e.clientX;
      lastY = e.clientY;
      lastT = now;
      target = Math.min(34, Math.max(target, 6 + speed * 22));
      zone.classList.add('is-rippling');
      run();
    };

    const onLeave = () => {
      active?.classList.remove('is-hovering');
      active = null;
      run();
    };

    const onDown = (e: PointerEvent) => {
      if (reduce.matches) return;
      const zone = (e.target as Element | null)?.closest?.('.water') as HTMLElement | null;
      if (!zone) return;
      const r = zone.getBoundingClientRect();
      const ring = document.createElement('span');
      ring.className = 'water-ring';
      ring.style.left = `${e.clientX - r.left}px`;
      ring.style.top = `${e.clientY - r.top}px`;
      zone.appendChild(ring);
      ring.addEventListener('animationend', () => ring.remove(), { once: true });
      target = 30;
      zone.classList.add('is-rippling');
      run();
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerdown', onDown, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onDown);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <svg aria-hidden="true" width="0" height="0" style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }}>
      <filter id="water" x="-5%" y="-5%" width="110%" height="110%" colorInterpolationFilters="sRGB">
        <feTurbulence ref={turbRef} type="fractalNoise" baseFrequency="0.006 0.011" numOctaves={2} seed={7} result="noise" />
        <feDisplacementMap ref={dispRef} in="SourceGraphic" in2="noise" scale={0} xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </svg>
  );
}
