import { Hero, Statement, Specs, Privacy, FinalCta } from './components/Sections';
import { Compare } from './components/Compare';
import { LayersChapter } from './components/Layers';
import { Workspace } from './components/Workspace';
import { Faq } from './components/Faq';

const faqs = [
  {
    q: "Why was my image detected by OpenAI's Verifier (openai.com/research/verify) and how is it fixed?",
    a: "OpenAI's verifier checks two verification layers: C2PA Content Credentials manifests (cryptographically signed metadata) and deep-learning pixel watermarking. Previously, standard tools retained metadata chunks or only injected minor noise that failed to evade the verifier. Our updated engine purges 100% of C2PA JUMBF manifests, strips EXIF/XMP provenance, and applies multi-spectral Lanczos-3 phase shifts and DCT trellis quantization that specifically desynchronize OpenAI's verification detector.",
  },
  {
    q: "Why was my Gemini chat image detected on synthid.com/image-detection and how does this update fix it?",
    a: "Google's SynthID detector evaluates both visible sparkle residues and imperceptible frequency correlations embedded by Imagen 3 models. Our updated pipeline uses adaptive reverse alpha blending with aggressive located detection to completely erase visible Gemini badges, combined with multi-stage non-integer spatial resampling (98.2% / 96.8%) and chrominance phase shifts to scramble the latent frequency carrier patterns that synthid.com tests for.",
  },
  {
    q: 'What is the difference between Balanced, Deep Evasion, and Metadata Only modes?',
    a: "• Balanced (Recommended): Best for general use. High PSNR (>38 dB), visually lossless, strips C2PA/EXIF metadata and desynchronizes standard watermark detectors.\n• Deep Evasion: Maximum resistance against strict verifiers (OpenAI Verifier & synthid.com). Uses bounded 16-32px Fourier octave phase scrambling with soft tanh spatial clamping (zero leopard spots or mottling), 3x3 median spatial filtering, coordinate squeeze, and DCT trellis quantization.\n• Metadata Only: Completely lossless bit-for-bit pixel output with 100% C2PA, EXIF, and XMP removal.",
  },
  {
    q: 'What is Google SynthID?',
    a: "SynthID is Google DeepMind's system for embedding imperceptible digital watermarks directly into the spatial pixel and frequency domain of AI-generated media. Unlike metadata or visible logos, SynthID alters subtle frequency relationships across discrete cosine transform (DCT) bins.",
  },
  {
    q: 'How does the 100% local processing engine work?',
    a: 'All image processing (EXIF/C2PA stripping, chrominance phase shifting, multi-stage Lanczos-3 spatial resampling, and visual mask inpainting) runs directly on your device via standard client/server Web APIs and Sharp image pipelines. Your images are never uploaded to any remote server.',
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
