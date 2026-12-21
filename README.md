<a id="top"></a>

<div align="center">

<img src="assets/logo.svg" width="84" height="84" alt="SynthID Remover logo">

# SynthID Remover

### Clean media. Kept private.

Lift Gemini sparkle badges and video watermarks, purge C2PA Content Credentials and neutralize SynthID signals,<br>
for images, animated GIFs and video. **All in your browser.** Nothing is uploaded.

<p>
  <a href="https://jaydev-27.github.io/Synthid-remover/"><img src="https://img.shields.io/badge/Open_the_app-2997ff?style=for-the-badge&logo=githubpages&logoColor=white" alt="Open the live app"></a>
  <a href="https://github.com/JayDev-27/Synthid-remover/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/JayDev-27/Synthid-remover/ci.yml?branch=main&style=for-the-badge&logo=githubactions&logoColor=white&label=CI" alt="CI status"></a>
  <a href="https://github.com/JayDev-27/Synthid-remover/actions/workflows/deploy.yml"><img src="https://img.shields.io/github/actions/workflow/status/JayDev-27/Synthid-remover/deploy.yml?branch=main&style=for-the-badge&logo=githubpages&logoColor=white&label=Deploy" alt="Deploy status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-1d1d1f?style=for-the-badge" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/Uploads-None-1d1d1f?style=for-the-badge" alt="No uploads">
</p>

<p>
  <a href="https://jaydev-27.github.io/Synthid-remover/"><b>Live app</b></a> ·
  <a href="#-highlights">Highlights</a> ·
  <a href="#-see-it-work">Demo</a> ·
  <a href="#-gallery">Gallery</a> ·
  <a href="#-quick-start">Quick start</a> ·
  <a href="#-modes--benchmarks">Benchmarks</a> ·
  <a href="#-how-it-works">How it works</a> ·
  <a href="#-faq">FAQ</a>
</p>

<img src="assets/tour.gif" width="100%" alt="Scrolling through the SynthID Remover website: the hero glass plate scales up, then the statement, the before-and-after comparison, the three layers and the specs">

<sub>The live site: scroll-driven chapters, light and dark themes, and a water ripple that follows your cursor.</sub>

</div>

---

## ✨ Highlights

- 🔒 **Nothing leaves your device.** Decoding, cleaning and encoding run in the browser tab with standard Web APIs. No server, no account, no telemetry, no paywall.
- ✨ **Visible marks, gone.** Exact reverse alpha blending lifts the Gemini sparkle badge (48 px, 96 px and outline variants), with an off-grid rescue that finds badges in cropped or 16:9 frames.
- 🧾 **Content Credentials, purged.** Output files are rebuilt from raw pixels, so C2PA (`JUMBF`, `caBX`, `APP11`, `uuid`), EXIF, XMP, ICC and IPTC data never make it into the new container. A byte-level audit confirms it.
- 📡 **SynthID, disrupted.** A WebAssembly SIMD (`f32x4`) 2D FFT scrambles phase across 12–48 px luminance and chrominance bands, paired with a smooth sub-pixel micro-warp, anisotropic resampling and DCT quantization (best effort).
- 🗂️ **Batch CLI included.** Clean entire folders of images and animated GIFs from your terminal with `synthid-clean`.
- 🎞️ **Images, GIFs and video.** `JPG`, `PNG`, `WEBP`, `AVIF` and `HEIC` images; animated `GIF`s with their timing and disposal intact; `MP4`, `WEBM` and `MOV` video re-encoded with WebCodecs, audio kept.
- 🖌️ **A brush for everything else.** Paint over any other watermark once and the mask is reconstructed across every GIF frame or video frame.

---

## 🎬 See it work

<div align="center">
<img src="assets/demo.gif" width="100%" alt="Dropping a watermarked photo into the workspace, running Auto clean, and getting the cleaned image with a provenance audit and download button">
<sub>Drop a file → pick a mode → download. The audit row shows what was found and what's now clean.</sub>
</div>

---

## 📸 Gallery

<table>
<tr>
<td width="50%">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="assets/hero-light.jpg">
    <img src="assets/hero-dark.jpg" width="100%" alt="The SynthID Remover hero: Clean media. Kept private.">
  </picture>
  <p align="center"><sub><b>Hero</b>: follows your GitHub theme, light or dark</sub></p>
</td>
<td width="50%">
  <img src="assets/workspace.png" width="100%" alt="Workspace after cleaning an image, with mode, intensity and layer switches on the left and the result with a provenance audit on the right">
  <p align="center"><sub><b>Workspace</b>: three modes, per-layer switches and a byte-level audit</sub></p>
</td>
</tr>
<tr>
<td width="50%">
  <img src="assets/brush.png" width="100%" alt="Brush tool painting a mask over a watermark before inpainting">
  <p align="center"><sub><b>Brush inpaint</b>: paint once, applied to every frame</sub></p>
</td>
<td width="50%">
  <img src="assets/dashboard.png" width="100%" alt="Local Job History dashboard listing a cleaned file, the layers removed and the execution time">
  <p align="center"><sub><b>Local history</b>: every job, stored only in your browser</sub></p>
</td>
</tr>
<tr>
<td width="50%">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="assets/layers-light.jpg">
    <img src="assets/layers.jpg" width="100%" alt="Layer one chapter: Visible marks, with a glass plate image">
  </picture>
  <p align="center"><sub><b>Three layers</b>: visible marks, credentials, signal</sub></p>
</td>
<td width="50%">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="assets/privacy-light.jpg">
    <img src="assets/privacy.jpg" width="100%" alt="Privacy section: Your files never leave your device, beside a glass cube">
  </picture>
  <p align="center"><sub><b>Privacy by design</b>: no uploads, no account, open source</sub></p>
</td>
</tr>
</table>

---

## 🎞️ Supported media

| | Input | Max size | What happens | Output |
| :-- | :-- | :-: | :-- | :-- |
| 🖼️ **Images** | `JPG` `PNG` `WEBP` `AVIF` `HEIC` | 20 MB | Badge removal, signal disruption, container rebuild | `PNG` `JPEG` `WEBP` |
| 🎞️ **Animated GIFs** | `GIF87a` `GIF89a` | 50 MB | Frame-by-frame cleaning, timing and disposal kept, 256-colour re-quantization, comment/XMP strip | `GIF` |
| 🎬 **Video** | `MP4` `WEBM` `MOV` `M4V` | 150 MB | Frame-accurate WebCodecs pipeline (MediaRecorder fallback), badge lock or brush mask on every frame, audio passthrough | `MP4` (H.264/AAC) · `WEBM` (VP9/Opus) |

---

## 🚀 Quick start

The fastest way is the hosted app: **[jaydev-27.github.io/Synthid-remover](https://jaydev-27.github.io/Synthid-remover/)**. It is a static site, so your files stay in the tab.

To run it yourself you need **Node.js 18+**:

```bash
git clone https://github.com/JayDev-27/Synthid-remover.git
cd Synthid-remover
npm install --legacy-peer-deps
npx next dev
```

Then open [http://localhost:3000](http://localhost:3000). On macOS, `npm run dev` does the same and opens the browser for you.

<details>
<summary><b>Tests and production build</b></summary>

```bash
# Pipeline benchmark + 72-assertion edge-case suite (incl. WASM SIMD FFT & CLI)
npm run test:all

# Rebuild the embedded WebAssembly SIMD FFT kernel (requires rustup wasm32-unknown-unknown)
npm run build:wasm

# Rebuild the standalone batch CLI bundle (bin/synthid-clean.mjs)
npm run build:cli

# Type check, lint, build and serve
npx tsc --noEmit && npm run lint && npm run build && npm start
```

</details>

<details>
<summary><b>Batch CLI</b> (clean folders of images &amp; animated GIFs)</summary>

```bash
# Dry-run preview with JSON output
npm run cli -- ./photos --out ./photos-clean --dry-run --json

# Clean a folder recursively in Deep Evasion mode and export PNGs
node bin/synthid-clean.mjs ./photos --out ./photos-clean --mode aggressive --strength 85 --format png

# Strip metadata losslessly in place (atomic temp-file swap)
node bin/synthid-clean.mjs ./photos --in-place --mode metadata-only

# All flags (concurrency, corner hints, granular toggles)
node bin/synthid-clean.mjs --help
```

Video files (`.mp4`, `.webm`, `.mov`) are skipped cleanly by the CLI — use the browser WebCodecs workspace for video.
</details>

<details>
<summary><b>HTTP API and TypeScript usage</b> (Node server only, not the static site)</summary>

**`POST /api/process`**

```bash
curl -X POST http://localhost:3000/api/process \
  -F "file=@sample.png" \
  -F "disruptionMode=balanced" \
  -F "disruptionStrength=75" \
  -F "stripMetadata=true" \
  -F "removeVisibleBadge=true" \
  -F "format=png" \
  -o response.json
```

**From TypeScript**

```typescript
import fs from 'fs';
import { processImagePipeline, scanBufferProvenance } from '@/lib/imageProcessor';
import { processGifBuffer } from '@/lib/gifProcessor';

const { buffer: cleanImage } = await processImagePipeline(fs.readFileSync('input.png'), {
  disruptionMode: 'balanced', // 'balanced' | 'aggressive' | 'metadata-only'
  disruptionStrength: 75,
  stripMetadata: true,
  removeVisibleBadge: true,
  targetFormat: 'png',
});

const { bytes: cleanGif, telemetry } = await processGifBuffer(fs.readFileSync('anim.gif'), {
  disruptionMode: 'balanced',
  removeVisibleBadge: true,
  stripMetadata: true,
});

console.log(scanBufferProvenance(cleanImage).clean, telemetry.provenanceAudit.clean);
```

</details>

---

## ⚡ Modes & benchmarks

| Mode | Best for | What it does | Real photo | Synthetic | Audit |
| :-- | :-- | :-- | :-: | :-: | :-: |
| ⚡ **Balanced** *(default)* | Everyday sharing | Bilateral carrier smoothing, cubic anisotropic resampling, light DCT pass | **38.05 dB** | **42.09 dB** | Clean |
| 🔥 **Deep Evasion** | Strongest best-effort disruption | WASM SIMD 12–48 px Y/Cb/Cr phase scramble, micro-warp, median filter, stronger DCT pass | **27.92 dB** | **36.85 dB** | Clean |
| 🛡️ **Metadata Only** | Archival, lossless pixels | Re-containerizes raw pixels with every provenance block removed | **∞** (bit-exact) | **∞** (bit-exact) | Clean |

<sub>PSNR from `npm test` on a 1200×655 photograph and a 400×400 gradient at default strength `75%`. Higher means closer to the original.</sub>

> [!NOTE]
> Removing container metadata (C2PA, EXIF, XMP, GIF extensions, MP4 `uuid`/`udta`/`meta`) is deterministic, and you can check it yourself with `exiftool`, `c2patool` or [contentauthenticity.org/inspect](https://contentauthenticity.org/inspect). Pixel watermarks such as SynthID (used by both Google Gemini and OpenAI) are read by closed-source neural detectors engineered to survive compression, resizing and filtering — so pixel-domain disruption is **best effort** and cannot guarantee non-detection, even in Deep Evasion mode. Check important files with the official tools, such as [synthid.com/image-detection](https://synthid.com/image-detection).

<details>
<summary><b>Research notes</b></summary>

1. **Why metadata survives naive tools.** Sharp's `.withMetadata(...)` keeps embedded C2PA/JUMBF manifests. Decoding to raw pixels and writing a fresh container is what guarantees nothing survives.
2. **Where embedded carriers live.** Beyond 16–32 px luminance waves, learned watermarks span chrominance and adjacent spatial scales. Deep Evasion uses a zero-dependency 12 KB Rust `#![no_std]` WebAssembly SIMD (`f32x4`) rectangular 2D FFT to scramble phase across 12–48 px on `Y`, `Cb` and `Cr`, soft-clamps spatial deltas with `tanh` to avoid visible mottling, and pairs it with a smooth sub-pixel micro-warp.
3. **4K throughput.** Rectangular power-of-two sizing maps `3840×2160` UHD onto `4096×2048` instead of square `4096×4096`, running the SIMD phase scramble in under half a second in Node 24 (~10–13× faster than the pure-JS fallback at 1024–2048 px).
4. **Badges that move.** Crops, GIF frames and 16:9 video shift the sparkle off its usual 32 px/96 px margins. A radial-peak plus template-correlation detector finds it and removes it with inverse alpha blending.

</details>

---

## 🧠 How it works

```mermaid
flowchart LR
    A["Your file<br/>image · GIF · video"] --> B["Visible marks<br/>reverse alpha blending<br/>+ off-grid rescue / brush"]
    B --> C["SynthID signal<br/>resampling, chroma shift,<br/>16–32 px phase scramble"]
    C --> D["Fresh container<br/>PNG · JPEG · WebP · GIF<br/>MP4 · WebM"]
    D --> E["Byte audit<br/>C2PA · EXIF · XMP<br/>ICC · IPTC"]

    classDef accent fill:#2997ff,stroke:#2997ff,color:#ffffff;
    classDef stage fill:#1d1d1f,stroke:#3a3a3c,color:#f5f5f7;
    class A,E accent;
    class B,C,D stage;
```

Everything above runs in the browser: `Canvas 2D` and typed arrays for pixels, `omggif` for GIFs, and `WebCodecs` with `mp4-muxer`/`webm-muxer` for video.

---

## ❓ FAQ

<details>
<summary><b>Is my file uploaded anywhere?</b></summary>

No. The hosted app is a static GitHub Pages site with no backend, so every step runs in your browser's memory. The optional HTTP API exists only when you run the Node server yourself.
</details>

<details>
<summary><b>How does GIF and video cleaning work without a server?</b></summary>

GIFs are decoded frame by frame with `omggif` (timing and disposal respected), cleaned, and re-quantized into a fresh 256-colour palette. Videos are decoded frame by frame, cleaned with the badge lock or your brush mask, and re-encoded with `WebCodecs` (or `MediaRecorder` as a fallback), with the audio track carried over.
</details>

<details>
<summary><b>Can it remove other watermarks, like Sora, Runway or a text logo?</b></summary>

Yes, with the **Brush** tab. Pick a clear frame, paint over the mark and run **Inpaint Mask**. The mask is applied to every frame.
</details>

<details>
<summary><b>Why might SynthID or OpenAI&apos;s verifier still detect an image after Deep Evasion?</b></summary>

Container metadata removal (`C2PA`, `EXIF`, `XMP`, `ICC`, `IPTC`) is deterministic and confirmed by the byte audit. Invisible pixel watermarks like SynthID (used by both Google Gemini and OpenAI) are checked by closed-source neural detectors built to resist compression, resizing, and filtering. Pixel-domain disruption is therefore best effort and cannot guarantee non-detection. Increasing the **Intensity** slider toward `100%` applies stronger phase, micro-warp, and DCT quantization steps at the cost of slight softness.
</details>

<details>
<summary><b>Is transparency kept?</b></summary>

Yes. Alpha is detected automatically and preserved in PNG/WebP output and in GIF palettes.
</details>

---

## 🗺️ Roadmap

- [x] In-browser image pipeline with container rebuild and byte audit
- [x] Gemini badge removal with off-grid 16:9 rescue
- [x] Bounded 16–32 px Fourier phase scrambler
- [x] Animated GIF cleaning and multi-frame brush inpaint
- [x] MP4 / WebM / MOV cleaning with WebCodecs
- [x] Pipeline benchmark and 72-assertion edge-case suite
- [x] WebAssembly SIMD FFT for instant 4K processing
- [x] CLI for batch-cleaning folders

---

## 🛠️ Built with & contributing

<p>
  <a href="https://skillicons.dev"><img src="https://skillicons.dev/icons?i=ts,nextjs,react,tailwind,nodejs" alt="TypeScript, Next.js, React, Tailwind CSS, Node.js"></a>
</p>

Contributions, bug reports and research findings are welcome:

1. Fork the repo and create a branch: `git checkout -b feature/your-idea`
2. Check your change: `npm run test:all && npm run lint && npm run build`
3. Open a pull request against `main`

Use it responsibly, on media you own or have permission to modify.

---

## 📄 License

[MIT](LICENSE).

---

<div align="center">
  <sub>If SynthID Remover is useful to you, a ⭐ helps others find it · <a href="#top">Back to top ↑</a></sub>
</div>
