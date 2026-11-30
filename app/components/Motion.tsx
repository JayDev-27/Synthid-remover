'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

/**
 * Inline, pre-paint script: opts the document into motion only when the
 * visitor has not asked for reduced motion. If the app bundle never boots,
 * the class is removed again so no content stays hidden.
 */
export const motionBootScript = `(function(){try{var d=document.documentElement;if(!window.matchMedia('(prefers-reduced-motion: reduce)').matches){d.classList.add('motion');setTimeout(function(){if(!window.__motionReady){d.classList.remove('motion')}},4000)}}catch(e){}})();`;

const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * One passive scroll loop for the whole page.
 *  - `.reveal` / `.reveal-scale` get `.is-in` once they enter the viewport.
 *  - `[data-progress="track"]` gets `--p` = progress through its own scrollable
 *    length (for sticky, pinned chapters).
 *  - `[data-progress="view"]` gets `--p` = progress from entering the bottom of
 *    the viewport to leaving the top.
 * Only transform/opacity are driven from --p in CSS, so nothing re-lays out.
 */
export function MotionProvider() {
  const pathname = usePathname();

  useEffect(() => {
    (window as any).__motionReady = true;
    const root = document.documentElement;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => root.classList.toggle('motion', !mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    const revealEls = Array.from(document.querySelectorAll<HTMLElement>('.reveal, .reveal-scale'));
    let io: IntersectionObserver | null = null;
    if ('IntersectionObserver' in window) {
      io = new IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            if (e.isIntersecting) {
              e.target.classList.add('is-in');
              io?.unobserve(e.target);
            }
          }
        },
        { rootMargin: '0px 0px -8% 0px', threshold: 0.12 }
      );
      revealEls.forEach((el) => io!.observe(el));
    } else {
      revealEls.forEach((el) => el.classList.add('is-in'));
    }

    const tracked = Array.from(document.querySelectorAll<HTMLElement>('[data-progress]'));
    let frame = 0;
    const last = new WeakMap<HTMLElement, number>();

    const update = () => {
      frame = 0;
      const vh = window.innerHeight;
      for (const el of tracked) {
        const r = el.getBoundingClientRect();
        if (r.bottom < -vh || r.top > vh * 2) continue;
        const mode = el.dataset.progress;
        const p =
          mode === 'track'
            ? clamp(-r.top / Math.max(1, r.height - vh))
            : clamp((vh - r.top) / (vh + r.height));
        const rounded = Math.round(p * 1000) / 1000;
        if (last.get(el) !== rounded) {
          last.set(el, rounded);
          el.style.setProperty('--p', String(rounded));
        }
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };

    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      io?.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [pathname]);

  return null;
}
