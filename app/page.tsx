import { Hero, Statement, Specs, Privacy, FinalCta } from './components/Sections';
import { Compare } from './components/Compare';
import { LayersChapter } from './components/Layers';
import { Workspace } from './components/Workspace';
import { Faq } from './components/Faq';

const faqs = [
  {
    q: "Why might SynthID or OpenAI's verifier still detect an image after processing?",
    a: "AI provenance has two separate layers: container metadata (C2PA JUMBF, EXIF, XMP, ICC, IPTC) and invisible pixel-level watermarks such as SynthID (used by both Google Gemini and OpenAI). Container stripping is deterministic and confirmed by the byte-level audit. Pixel-level watermarks are read by closed-source neural detectors engineered to survive compression, cropping, and resizing, so local signal disruption is strictly best effort and cannot guarantee non-detection — even in Deep Evasion mode.",
  },
  {
    q: 'What does Deep Evasion actually do to improve best-effort signal disruption?',
    a: 'Deep Evasion uses our WebAssembly SIMD 2D FFT kernel to scramble phase across a broader 12–48 px band on both luminance (Y) and chrominance (Cb/Cr) channels, applies a smooth sub-pixel sinusoidal micro-warp, bilateral smoothing, 3×3 median filtering, anisotropic cubic resampling, and lossy DCT quantization. Raising Intensity from 75% to 100% increases phase, warp, and quantization strength at the trade-off of slightly softer detail.',
  },
  {
    q: 'What is the difference between Balanced, Deep Evasion, and Metadata Only modes?',
    a: "• Balanced (Recommended): Everyday sharing. High PSNR (~38 dB on photos), purges C2PA/EXIF/XMP metadata, and applies bilateral smoothing, anisotropic resampling, and DCT quantization.\n• Deep Evasion: Strongest best-effort signal disruption. Adds WASM SIMD multi-octave Y/Cb/Cr Fourier phase scrambling, sub-pixel micro-warp, 3×3 median filtering, and stronger DCT quantization. Closed-source detectors may still detect watermarks.\n• Metadata Only: Completely lossless bit-for-bit pixel output with deterministic C2PA, EXIF, XMP, ICC, and IPTC removal.",
  },
  {
    q: 'Can I batch-clean entire folders from the terminal?',
    a: 'Yes. Run `npm run build:cli` once, then use `node bin/synthid-clean.mjs <folder> --out <dest>` (or `npm run cli -- <folder>`). It supports recursive folders, images and animated GIFs, bounded concurrency, `--mode`, `--strength`, `--format`, `--dry-run`, `--json`, and byte-level audits per file. Video cleaning stays in the browser WebCodecs workspace.',
  },
  {
    q: 'What is Google SynthID?',
    a: "SynthID is Google DeepMind's system for embedding imperceptible digital watermarks directly into the pixel and frequency domain of AI-generated media. Unlike container metadata or visible logos, SynthID is designed to remain detectable after common edits and compression.",
  },
  {
    q: 'How does the 100% local processing engine work?',
    a: 'All image, GIF, and video processing runs directly on your device via browser Web APIs, our embedded WebAssembly SIMD FFT module, and (when running the Node server or CLI) Sharp pipelines. On the hosted static site, your files are never uploaded to any server.',
  },
  {
    q: 'Is there any subscription or credit limit?',
    a: 'No! This tool is 100% free with unlimited local processing. There are no payment gateways, no sign-in paywalls, and no credit meters.',
  },
  {
    q: 'Which image, GIF, and video formats are supported?',
    a: 'Static images (JPG, JPEG, PNG, WEBP, AVIF, HEIC up to 20MB), animated GIFs (up to 50MB, processed frame-by-frame with disposal & timing preservation), and videos (MP4, WebM, MOV up to 150MB via browser-native WebCodecs & clean MP4/WebM container muxing).',
  },
];

export default function LandingPage() {
  return (
    <>
      <Hero />
      <Statement />

      <section aria-labelledby="compare-title" className="section">
        <div className="shell">
          <div className="reveal mx-auto mb-12 max-w-3xl text-center sm:mb-16">
            <p className="t-eyebrow text-muted">Before and after</p>
            <h2 id="compare-title" className="t-headline mt-2">
              Gone, <span className="text-gradient">without a trace.</span>
            </h2>
            <p className="t-lead mx-auto mt-5 max-w-2xl">
              The sparkle badge in the corner is reconstructed from the pixels around and beneath it. No blur, no smudge, no crop.
            </p>
          </div>
          <div className="mx-auto max-w-[1080px]">
            <Compare />
          </div>
        </div>
      </section>

      <LayersChapter />
      <Privacy />
      <Specs />
      <Workspace />
      <Faq items={faqs} />
      <FinalCta />
    </>
  );
}
