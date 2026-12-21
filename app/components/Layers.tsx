'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ThemedImg } from './ThemedImg';


const steps = [
  {
    kicker: 'Layer one',
    title: 'Visible marks.',
    body: 'The sparkle badge in the corner of a Gemini image. The watermark on a Veo clip. Reverse alpha blending restores the pixels underneath, frame by frame, with an off-grid rescue for badges that drift.',
    img: 'layer-visible',
    alt: '',
  },
  {
    kicker: 'Layer two',
    title: 'Content Credentials.',
    body: 'C2PA manifests ride inside the file as JUMBF boxes, next to EXIF, XMP, IPTC and ICC data. They are purged from PNG, JPEG, WebP, GIF, MP4 and WebM containers, then a byte-level audit confirms they are gone.',
    img: 'layer-credentials',
    alt: '',
  },
  {
    kicker: 'Layer three',
    title: 'SynthID signals.',
    body: 'SynthID hides in faint patterns spread across pixels and color channels. A WebAssembly SIMD multi-octave phase scramble, sub-pixel micro-warp, anisotropic resampling and DCT quantization disrupt those patterns on a best-effort basis.',
    img: 'layer-signal',
    alt: '',
  },
];

/**
 * Sticky chapter: on large screens the artwork pins on the left and cross-fades
 * as each step on the right reaches the middle of the viewport. On smaller
 * screens every step carries its own image and the page simply scrolls.
 */
export function LayersChapter() {
  const [active, setActive] = useState(0);
  const stepRefs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    if (!('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.index));
        }
      },
      { rootMargin: '-45% 0px -45% 0px' }
    );
    stepRefs.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, []);

  return (
    <section id="layers" aria-labelledby="layers-title" className="section">
      <div className="shell">
        <div className="reveal mx-auto max-w-3xl text-center">
          <p className="t-eyebrow text-muted">How it works</p>
          <h2 id="layers-title" className="t-headline mt-2">
            Three layers of marking.
            <br />
            <span className="text-gradient">One pass.</span>
          </h2>
          <p className="t-lead mx-auto mt-6 max-w-2xl">
            AI media is tagged three different ways. SynthID Remover handles each one, in a single run, without leaving the tab.
          </p>
        </div>

        <div className="mt-16 grid grid-cols-1 gap-10 lg:mt-24 lg:grid-cols-2 lg:gap-20">
          <div className="hidden lg:block">
            <div className="sticky top-0 flex h-screen items-center pt-[52px]">
            <div className="stage water float-idle relative aspect-square w-full max-w-[560px] overflow-hidden rounded-[36px]">
              {steps.map((s, i) => (
                <div key={s.img} className={`layer-img absolute inset-0 ${active === i ? 'is-active' : ''}`}>
                  <ThemedImg name={s.img} alt={s.alt} width={1000} height={1000} loading="lazy" decoding="async" className="water-img h-full w-full object-cover" />
                </div>
              ))}
              <span className="water-light" />
              <div className="absolute bottom-5 left-1/2 flex -translate-x-1/2 gap-2" aria-hidden="true">
                {steps.map((s, i) => (
                  <span key={s.img} className={`h-1.5 rounded-full bg-ink transition-all duration-500 ${active === i ? 'w-6 opacity-90' : 'w-1.5 opacity-40'}`} />
                ))}
              </div>
            </div>
            </div>
          </div>

          <div className="flex flex-col gap-16 lg:gap-0">
            {steps.map((s, i) => (
              <div
                key={s.title}
                ref={(el) => {
                  stepRefs.current[i] = el;
                }}
                data-index={i}
                className={`layer-step flex flex-col justify-center lg:min-h-[86vh] ${active === i ? 'is-active' : ''}`}
              >
                <div className="stage water reveal-scale relative mb-8 aspect-square w-full overflow-hidden rounded-[28px] lg:hidden">
                  <ThemedImg name={s.img} alt={s.alt} width={1000} height={1000} loading="lazy" decoding="async" className="water-img h-full w-full object-cover" />
                  <span className="water-light" />
                </div>
                <p className="reveal text-[15px] font-semibold uppercase tracking-[0.08em] text-muted">{s.kicker}</p>
                <h3 className="reveal t-headline mt-3" style={{ '--d': '60ms' } as React.CSSProperties}>
                  {s.title}
                </h3>
                <p className="reveal t-lead mt-5 max-w-xl" style={{ '--d': '120ms' } as React.CSSProperties}>
                  {s.body}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
