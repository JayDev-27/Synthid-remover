import React from 'react';
import { ArrowRight, ChevronRight, Lock, Layers, Film, ScanSearch, Paintbrush, Gauge, BadgeCheck } from 'lucide-react';

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';
const media = (f: string) => `${basePath}/media/${f}`;
type CSSVars = React.CSSProperties & Record<`--${string}`, string | number>;

/* ───────────────────────────── Hero
   Pinned for ~2 screens on wide viewports. --p scrubs the copy away, pushes
   into the glass plate, then brings in the second line. Static on phones and
   with reduced motion. */
export function Hero() {
  return (
    <section id="overview" aria-labelledby="hero-title" className="stage hero-track" data-progress="track">
      <div className="hero-sticky flex flex-col">
        <div className="hero-copy relative z-10 shell pt-[calc(52px+7vh)] text-center md:pt-[calc(52px+7vh)]">
          <p className="intro t-eyebrow">
            <span className="text-gradient">SynthID Remover</span>
          </p>
          <h1 id="hero-title" className="intro t-hero mt-3" style={{ '--d': '120ms' } as CSSVars}>
            Clean media.
            <br />
            <span className="text-ink/90">Kept private.</span>
          </h1>
          <p className="intro t-lead mx-auto mt-6 max-w-[34rem]" style={{ '--d': '260ms' } as CSSVars}>
            Lift Gemini sparkle badges and video watermarks, purge Content Credentials and neutralize SynthID signals.{' '}
            <strong>All in your browser.</strong>
          </p>
          <div className="intro mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-3" style={{ '--d': '400ms' } as CSSVars}>
            <a href="#workspace" className="btn btn-primary">
              Open the workspace
            </a>
            <a href="#layers" className="btn btn-ghost px-0">
              See how it works <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </a>
          </div>
        </div>

        <div className="relative -mt-[14%] md:absolute md:inset-0 md:mt-0" aria-hidden="true">
          <div className="hero-art h-full w-full origin-[50%_76%] md:will-change-transform">
            <img
              src={media('hero.webp')}
              srcSet={`${media('hero-960.webp')} 960w, ${media('hero.webp')} 1672w`}
              sizes="100vw"
              width={1672}
              height={941}
              alt=""
              fetchPriority="high"
              decoding="async"
              className="intro-art block h-auto w-[150%] max-w-none ml-[-17.5%] md:ml-0 md:h-full md:w-full md:object-cover md:object-[50%_80%]"
            />
          </div>
        </div>

        <div className="hero-after pointer-events-none absolute inset-x-0 top-[15vh] z-10 text-center">
          <p className="t-headline">
            Images. GIFs. <span className="text-gradient">Video.</span>
          </p>
          <p className="t-lead mx-auto mt-4 max-w-[30rem]">Every frame cleaned on your device. Nothing is uploaded.</p>
        </div>

      </div>
    </section>
  );
}

/* ───────────────────────────── Statement — words light up with scroll */
const STATEMENT =
  'It lifts the sparkle badge off Gemini images and the watermark off Veo video. It strips C2PA Content Credentials, EXIF and XMP. It neutralizes the SynthID signal woven into the pixels. And it does every bit of it on your device.';

export function Statement() {
  const words = STATEMENT.split(' ');
  return (
    <section aria-label="What it does" className="section pb-0" data-progress="view">
      <p
        className="words shell-narrow font-display text-[clamp(1.75rem,4.4vw,3.5rem)] font-semibold leading-[1.12] tracking-[-0.032em]"
        style={{ '--n': words.length } as CSSVars}
      >
        {words.map((w, i) => (
          <React.Fragment key={i}>
            <span className={`w ${i >= words.length - 2 ? 'text-gradient' : ''}`} style={{ '--i': i } as CSSVars}>
              {w}
            </span>{' '}
          </React.Fragment>
        ))}
      </p>
    </section>
  );
}

/* ───────────────────────────── Specs bento */
const formats = ['JPG', 'PNG', 'WebP', 'AVIF', 'HEIC', 'GIF', 'MP4', 'WebM', 'MOV'];

export function Specs() {
  const tile = 'card reveal relative overflow-hidden p-7 sm:p-9';
  return (
    <section id="specs" aria-labelledby="specs-title" className="section">
      <div className="shell">
        <div className="reveal max-w-3xl">
          <p className="t-eyebrow text-muted">Specs</p>
          <h2 id="specs-title" className="t-headline mt-2">
            Everything it does.
            <br />
            <span className="text-muted">Nothing it doesn&apos;t.</span>
          </h2>
        </div>

        <div className="mt-14 grid grid-cols-1 gap-4 sm:gap-5 md:grid-cols-6">
          <div className={`${tile} md:col-span-4 md:row-span-2 flex min-h-[340px] flex-col justify-between`}>
            <Lock className="h-7 w-7 text-accent" aria-hidden="true" />
            <div>
              <p className="font-display text-[clamp(5rem,13vw,10rem)] font-bold leading-[0.9] tracking-[-0.06em]">
                <span className="text-gradient">100%</span>
              </p>
              <p className="t-title mt-3 max-w-md">local processing.</p>
              <p className="mt-3 max-w-md text-muted">
                Decoding, cleaning and encoding run in this browser tab with standard Web APIs. There&apos;s no upload step,
                no account, and no server that ever sees your file.
              </p>
            </div>
          </div>

          <div className={`${tile} md:col-span-2`} style={{ '--d': '80ms' } as CSSVars}>
            <p className="text-[13px] font-semibold uppercase tracking-[0.08em] text-muted">Price</p>
            <p className="mt-3 font-display text-6xl font-bold tracking-[-0.05em]">$0</p>
            <p className="mt-3 text-muted">Free and open source. No credits, no paywall, no sign-in.</p>
          </div>

          <div className={`${tile} md:col-span-2`} style={{ '--d': '160ms' } as CSSVars}>
            <p className="text-[13px] font-semibold uppercase tracking-[0.08em] text-muted">File limits</p>
            <dl className="mt-4 space-y-2">
              {[
                ['Images', '20 MB'],
                ['Animated GIFs', '50 MB'],
                ['Video', '150 MB'],
              ].map(([k, v]) => (
                <div key={k} className="flex items-baseline justify-between gap-4 border-b border-hairline pb-2 last:border-0">
                  <dt className="text-muted">{k}</dt>
                  <dd className="font-display text-2xl font-semibold tracking-[-0.03em]">{v}</dd>
                </div>
              ))}
            </dl>
          </div>

          <div className={`${tile} md:col-span-3`}>
            <Gauge className="h-6 w-6 text-accent" aria-hidden="true" />
            <h3 className="t-title mt-5">Three modes.</h3>
            <ul className="mt-4 space-y-3 text-muted">
              <li><strong className="text-ink">Balanced.</strong> Visually lossless (PSNR above 38 dB). The everyday choice.</li>
              <li><strong className="text-ink">Deep Evasion.</strong> Maximum signal disruption for strict detectors.</li>
              <li><strong className="text-ink">Metadata Only.</strong> Bit-for-bit pixels, every provenance tag removed.</li>
            </ul>
          </div>

          <div className={`${tile} md:col-span-3`} style={{ '--d': '80ms' } as CSSVars}>
            <Film className="h-6 w-6 text-accent" aria-hidden="true" />
            <h3 className="t-title mt-5">Every frame.</h3>
            <p className="mt-4 text-muted">
              Animated GIFs keep their timing and disposal. Video is re-encoded through WebCodecs to clean MP4 or WebM, with the
              audio track preserved if you want it.
            </p>
          </div>

          <div className={`${tile} md:col-span-2`}>
            <Paintbrush className="h-6 w-6 text-accent" aria-hidden="true" />
            <h3 className="t-title mt-5">Brush it away.</h3>
            <p className="mt-4 text-muted">Paint over anything else once. The mask is applied to every frame.</p>
          </div>

          <div className={`${tile} md:col-span-2`} style={{ '--d': '80ms' } as CSSVars}>
            <ScanSearch className="h-6 w-6 text-accent" aria-hidden="true" />
            <h3 className="t-title mt-5">Proof, not promises.</h3>
            <p className="mt-4 text-muted">A byte-level audit checks the output for C2PA, EXIF, XMP, ICC and IPTC data.</p>
          </div>

          <div className={`${tile} md:col-span-2`} style={{ '--d': '160ms' } as CSSVars}>
            <Layers className="h-6 w-6 text-accent" aria-hidden="true" />
            <h3 className="t-title mt-5">Any format.</h3>
            <ul className="mt-4 flex flex-wrap gap-2" aria-label="Supported formats">
              {formats.map((f) => (
                <li key={f} className="chip">{f}</li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ───────────────────────────── Privacy — full-bleed stage with parallax art */
export function Privacy() {
  return (
    <section aria-labelledby="privacy-title" className="stage relative overflow-hidden" data-progress="view">
      <div className="absolute inset-0" aria-hidden="true">
        <img
          src={media('local.webp')}
          srcSet={`${media('local-960.webp')} 960w, ${media('local.webp')} 1672w`}
          sizes="100vw"
          width={1672}
          height={941}
          alt=""
          loading="lazy"
          decoding="async"
          className="parallax h-full w-full object-cover object-[78%_50%] opacity-60 md:opacity-100"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-black via-black/70 to-transparent md:via-black/40" />
        <div className="absolute inset-0 bg-[linear-gradient(to_bottom,#000_0%,transparent_18%,transparent_80%,#000_100%)]" />
      </div>
      <div className="shell relative flex min-h-[88vh] items-center py-28">
        <div className="max-w-xl">
          <p className="reveal t-eyebrow text-gradient">Privacy, by design</p>
          <h2 id="privacy-title" className="reveal t-headline mt-3" style={{ '--d': '80ms' } as CSSVars}>
            Your files never leave your device.
          </h2>
          <p className="reveal t-lead mt-6" style={{ '--d': '160ms' } as CSSVars}>
            There&apos;s no server to upload to. Everything happens in your browser&apos;s memory, and your job history lives in
            local storage, <strong>where you can clear it any time.</strong>
          </p>
          <ul className="reveal mt-8 flex flex-wrap gap-2" style={{ '--d': '240ms' } as CSSVars}>
            {['No uploads', 'No account', 'Open source'].map((t) => (
              <li key={t} className="chip bg-white/10">
                <BadgeCheck className="h-4 w-4 text-accent" aria-hidden="true" />
                {t}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

/* ───────────────────────────── Final call to action */
export function FinalCta() {
  return (
    <section aria-labelledby="cta-title" className="section text-center">
      <div className="shell-narrow">
        <h2 id="cta-title" className="reveal t-hero">
          <span className="text-gradient">Clean.</span> Private.
          <br />
          Free.
        </h2>
        <p className="reveal t-lead mx-auto mt-6 max-w-xl" style={{ '--d': '100ms' } as CSSVars}>
          Open the workspace, drop in a file, and download the clean copy. That&apos;s the whole thing.
        </p>
        <div className="reveal mt-9 flex flex-wrap items-center justify-center gap-x-6 gap-y-3" style={{ '--d': '200ms' } as CSSVars}>
          <a href="#workspace" className="btn btn-primary">
            Open the workspace
          </a>
          <a href="https://github.com/JayDev-27/Synthid-remover" target="_blank" rel="noopener noreferrer" className="btn btn-ghost px-0">
            View the source <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </a>
        </div>
      </div>
    </section>
  );
}
