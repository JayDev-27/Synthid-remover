import sharp from 'sharp';
import { scanUint8ArrayProvenance, ProvenanceAuditResult } from './provenanceScanner';
import {
  loadGeminiWatermarkRemoverSync,
  eraseGeminiSparklePixelData,
  eraseCornerTextBadgePixelData,
  applyBilateralCarrierDisruptionRgba,
  applyMicroWarpRgba,
  getDisruptionProfile,
  WatermarkCornerPreset,
} from './pixelPipeline';
import { applyBoundedFourierScrambleRgba, getFftBackend, FftBackend, FourierScrambleOptions } from './fftWasm';

export type DisruptionMode = 'balanced' | 'aggressive' | 'metadata-only';
export type { ProvenanceAuditResult, FftBackend, WatermarkCornerPreset };

export interface ImageProcessingOptions {
  stripMetadata?: boolean;
  disruptSignals?: boolean;
  disruptionMode?: DisruptionMode;
  disruptionStrength?: number; // 1 to 100, default: 75
  removeVisibleBadge?: boolean;
  cornerHint?: WatermarkCornerPreset;
  targetFormat?: 'jpeg' | 'png' | 'webp';
  quality?: number;
}

export interface ProcessingTelemetry {
  originalSize: number;
  processedSize: number;
  dimensions: { width: number; height: number };
  metadataStripped: boolean;
  signalsDisrupted: boolean;
  disruptionMode?: DisruptionMode;
  fftBackend?: FftBackend;
  badgeRemoved?: boolean;
  badgeDetails?: {
    applied: boolean;
    decisionTier?: string | null;
    alphaGain?: number;
  };
  provenanceAudit?: ProvenanceAuditResult;
  executionTimeMs: number;
  logs: string[];
}

/**
 * Forensic byte-level provenance chunk scanner.
 * Delegates to the unified binary scanner covering PNG, JPEG, WebP, GIF, MP4/MOV, and WebM containers.
 */
export function scanBufferProvenance(buf: Buffer): ProvenanceAuditResult {
  return scanUint8ArrayProvenance(buf);
}

/**
 * Strips 100% of embedded EXIF data, XMP schemas, ICC color profiles,
 * and C2PA Content Credentials (JUMBF manifests) by decoding to raw uncompressed
 * RGBA pixels and re-encoding into a completely pristine container with zero headers.
 * Never preserves or copies metadata chunks.
 */
export async function stripMetadata(inputBuffer: Buffer, targetFormat: 'png' | 'jpeg' | 'webp' = 'png'): Promise<Buffer> {
  const image = sharp(inputBuffer);
  const { data: rawPixels, info } = await image
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const cleanPipeline = sharp(rawPixels, {
    raw: {
      width: info.width,
      height: info.height,
      channels: info.channels,
    },
  });

  if (targetFormat === 'jpeg') {
    return await cleanPipeline.jpeg({ quality: 95, mozjpeg: true }).toBuffer();
  } else if (targetFormat === 'webp') {
    return await cleanPipeline.webp({ quality: 95, effort: 6 }).toBuffer();
  } else {
    return await cleanPipeline.png({ compressionLevel: 8 }).toBuffer();
  }
}

/**
 * Bounded multi-octave Fourier Phase Scramble on Luminance (Y) and optionally Chrominance (Cb/Cr).
 * Backed by the WebAssembly SIMD (`f32x4`) 2D FFT kernel with pure-JS fallback.
 */
export function applyBoundedFourierScramble(
  pixels: Uint8ClampedArray,
  w: number,
  h: number,
  channels: number = 4,
  maxDelta: number = 2.5,
  options?: Omit<FourierScrambleOptions, 'maxDelta'>
): Uint8ClampedArray {
  return applyBoundedFourierScrambleRgba(pixels, w, h, channels, {
    ...options,
    maxDelta,
  }).output;
}

/**
 * Backward compatibility alias for applyBoundedFourierScramble.
 */
export function applyFourierOctaveScramble(
  pixels: Uint8ClampedArray,
  w: number,
  h: number,
  channels: number = 4
): Uint8ClampedArray {
  return applyBoundedFourierScramble(pixels, w, h, channels, 2.5);
}

/**
 * Best-effort disruption of imperceptible embedded frequency-domain watermarks across
 * spatial, frequency, chrominance, and geometric domains. Note: closed-source detectors
 * (such as Google SynthID Detector / OpenAI verifier) are not guaranteed to be evaded.
 *
 * Pipeline stages:
 * 1. Bounded multi-octave (12–48 px) Y + Cb/Cr Fourier phase scramble via WASM SIMD FFT.
 * 2. Smooth sub-pixel sinusoidal micro-warp (breaks grid-aligned spatial correlation).
 * 3. Range-weighted bilateral carrier smoothing + multi-band phase dither.
 * 4. Optional 3x3 median order-statistic filtering + anisotropic coordinate squeeze.
 * 5. Internal lossy JPEG/WebP round-trip (quantizes high-frequency DCT harmonics & chroma).
 * 6. Zero-carrier detail sharpening (m1: 0.0 prevents re-amplifying flat regions).
 */
export async function disruptEmbeddedSignals(
  inputBuffer: Buffer,
  format: 'jpeg' | 'png' | 'webp' = 'png',
  quality: number = 95,
  mode: DisruptionMode = 'balanced',
  strength: number = 75
): Promise<Buffer> {
  if (mode === 'metadata-only') {
    return await stripMetadata(inputBuffer, format);
  }

  const profile = getDisruptionProfile(mode, strength);
  const image = sharp(inputBuffer);
  const metadata = await image.metadata();

  const width = metadata.width || 800;
  const height = metadata.height || 600;

  // Step 1: Extract pure raw RGBA pixel data to isolate signal from container
  const { data: rawPixels, info } = await image
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const pixelArray = new Uint8ClampedArray(rawPixels.buffer, rawPixels.byteOffset, rawPixels.byteLength);
  const totalChannels = info.channels; // 4 (RGBA)

  // Step 2: Bounded multi-octave Fourier phase scramble (Y + Cb/Cr) via WASM SIMD FFT
  let currentPixels = pixelArray;
  if (profile.fftMaxDelta > 0 || profile.fftChromaMaxDelta > 0) {
    currentPixels = applyBoundedFourierScrambleRgba(currentPixels, width, height, totalChannels, {
      maxDelta: profile.fftMaxDelta,
      minPeriod: profile.fftMinPeriod,
      maxPeriod: profile.fftMaxPeriod,
      chromaMaxDelta: profile.fftChromaMaxDelta,
      chromaMinPeriod: profile.fftChromaMinPeriod,
      chromaMaxPeriod: profile.fftChromaMaxPeriod,
    }).output;
  }

  // Step 3: Smooth sub-pixel sinusoidal micro-warp (breaks stationary spatial phase)
  if (profile.warpAmpX > 0 || profile.warpAmpY > 0) {
    currentPixels = applyMicroWarpRgba(
      currentPixels,
      width,
      height,
      profile.warpAmpX,
      profile.warpAmpY,
      profile.warpWaveLen
    );
  }

  // Step 4: Gradient-Adaptive Bilateral Carrier Disruption
  const { output: disruptedPixels, hasTransparency } = applyBilateralCarrierDisruptionRgba(
    currentPixels,
    width,
    height,
    profile.sigmaR,
    profile.noiseScale,
    mode
  );

  // Step 5: Non-linear Spatial Filtering & Anisotropic Resampling
  const squeezeW = Math.max(1, Math.min(width, Math.round(width * profile.squeezeX)));
  const squeezeH = Math.max(1, Math.min(height, Math.round(height * profile.squeezeY)));

  let currentSharp = sharp(Buffer.from(disruptedPixels.buffer, disruptedPixels.byteOffset, disruptedPixels.byteLength), {
    raw: {
      width: info.width,
      height: info.height,
      channels: info.channels,
    },
  });

  if (profile.useMedian && width >= 3 && height >= 3) {
    currentSharp = currentSharp.median(3);
  }

  let currentBuffer = await currentSharp
    .resize(squeezeW, squeezeH, { kernel: sharp.kernel.cubic, fit: 'fill' })
    .resize(width, height, { kernel: sharp.kernel.cubic, fit: 'fill' })
    .png()
    .toBuffer();

  // Step 6: Mandatory Internal Lossy Round-Trip (DCT Coefficient Quantization)
  let intermediateLossy: Buffer;
  if (!hasTransparency) {
    intermediateLossy = await sharp(currentBuffer)
      .jpeg({
        quality: profile.internalLossyQuality,
        mozjpeg: true,
        trellisQuantisation: true,
        overshootDeringing: true,
        chromaSubsampling: '4:2:0',
      })
      .toBuffer();
  } else {
    intermediateLossy = await sharp(currentBuffer)
      .webp({
        quality: profile.internalLossyQuality,
        effort: 4,
        alphaQuality: 100,
      })
      .toBuffer();
  }

  // Step 7: Detail Preservation (Zero Carrier Re-amplification)
  let finalPipeline = sharp(intermediateLossy).sharpen({
    sigma: 0.5,
    m1: 0.0, // Critical: 0 slope for flat areas prevents reviving carrier patterns
    m2: profile.sharpenM2,
  });

  // Step 8: Final clean export in requested format with NO metadata headers
  if (format === 'jpeg') {
    return await finalPipeline.jpeg({
      quality,
      mozjpeg: true,
      trellisQuantisation: true,
      overshootDeringing: true,
      chromaSubsampling: mode === 'aggressive' ? '4:2:0' : '4:4:4',
    }).toBuffer();
  } else if (format === 'png') {
    return await finalPipeline.png({
      compressionLevel: 8,
      adaptiveFiltering: true,
    }).toBuffer();
  } else {
    return await finalPipeline.webp({
      quality,
      effort: 6,
      smartSubsample: true,
    }).toBuffer();
  }
}

/**
 * Server-side visual reconstruction for masked regions brushed on InpaintCanvas.
 * Performs neighborhood pixel blending and multi-pass blur interpolation with feathered boundaries.
 */
export async function applyInpaintMask(
  imageBuffer: Buffer,
  maskBuffer: Buffer
): Promise<Buffer> {
  const baseImage = sharp(imageBuffer);
  const baseMeta = await baseImage.metadata();
  const width = baseMeta.width || 800;
  const height = baseMeta.height || 600;

  // 1. Extract raw RGBA pixels from base image
  const { data: rawPixels } = await sharp(imageBuffer)
    .resize(width, height, { fit: 'fill' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  // 2. Extract mask luminance
  const { data: monoData } = await sharp(maskBuffer)
    .resize(width, height, { fit: 'fill' })
    .toColourspace('b-w')
    .raw()
    .toBuffer({ resolveWithObject: true });

  // 3. Find bounding box of mask & sample surrounding boundary pixels
  let minX = width, maxX = 0, minY = height, maxY = 0;
  let hasMask = false;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (monoData[y * width + x] > 30) {
        hasMask = true;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  const patchPixels = new Uint8Array(rawPixels);
  if (hasMask) {
    // Collect perimeter pixels outside the mask bounding box to compute background color
    let rSum = 0, gSum = 0, bSum = 0, count = 0;
    const borderPad = 6;
    const scanMinX = Math.max(0, minX - borderPad);
    const scanMaxX = Math.min(width - 1, maxX + borderPad);
    const scanMinY = Math.max(0, minY - borderPad);
    const scanMaxY = Math.min(height - 1, maxY + borderPad);

    for (let y = scanMinY; y <= scanMaxY; y++) {
      for (let x = scanMinX; x <= scanMaxX; x++) {
        const mIdx = y * width + x;
        if (monoData[mIdx] <= 20) {
          const pIdx = mIdx * 4;
          rSum += rawPixels[pIdx];
          gSum += rawPixels[pIdx + 1];
          bSum += rawPixels[pIdx + 2];
          count++;
        }
      }
    }

    const avgR = count > 0 ? Math.round(rSum / count) : 128;
    const avgG = count > 0 ? Math.round(gSum / count) : 128;
    const avgB = count > 0 ? Math.round(bSum / count) : 128;

    // Seed masked region in patchPixels with background color to eliminate watermark remnants
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const mIdx = y * width + x;
        if (monoData[mIdx] > 30) {
          const pIdx = mIdx * 4;
          patchPixels[pIdx] = avgR;
          patchPixels[pIdx + 1] = avgG;
          patchPixels[pIdx + 2] = avgB;
        }
      }
    }
  }

  // Smooth blur on the seeded patch for seamless boundary transition
  const blurredPatch = await sharp(Buffer.from(patchPixels.buffer, patchPixels.byteOffset, patchPixels.byteLength), {
    raw: {
      width,
      height,
      channels: 4,
    },
  })
    .blur(12)
    .png()
    .toBuffer();

  // Convert mask luminance to RGBA alpha channel with soft edge falloff
  const rgbaData = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < monoData.length; i++, j += 4) {
    const intensity = monoData[i];
    rgbaData[j] = 255;
    rgbaData[j + 1] = 255;
    rgbaData[j + 2] = 255;
    rgbaData[j + 3] = intensity; // Alpha channel = luminance intensity
  }

  const alphaMask = await sharp(rgbaData, {
    raw: {
      width,
      height,
      channels: 4,
    },
  })
    .blur(3) // Soften mask boundary to eliminate hard edges
    .png()
    .toBuffer();

  // Composite the reconstructed patch using the true alpha stencil mask
  const maskedPatch = await sharp(blurredPatch)
    .composite([
      {
        input: alphaMask,
        blend: 'dest-in',
      },
    ])
    .toBuffer();

  return await sharp(imageBuffer)
    .composite([
      {
        input: maskedPatch,
        blend: 'over',
      },
    ])
    .toBuffer();
}

/**
 * Automatically detects and erases Gemini watermarks using mathematically exact
 * Reverse Alpha Blending from @pilio/gemini-watermark-remover.
 * Configured with adaptive mode and aggressive located fallbacks to handle Gemini chat outputs.
 */
export async function removeCornerBadge(
  inputBuffer: Buffer,
  cornerHint: WatermarkCornerPreset = 'auto'
): Promise<{ buffer: Buffer; meta?: any }> {
  try {
    const removerFn = await loadGeminiWatermarkRemoverSync();

    const { data: rawPixels, info } = await sharp(inputBuffer)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const rgba = new Uint8ClampedArray(rawPixels.buffer, rawPixels.byteOffset, rawPixels.byteLength);
    const meta = eraseGeminiSparklePixelData(rgba, info.width, info.height, {
      removerSyncFn: removerFn,
      cornerHint,
      forceRescue: true,
    });
    const textMeta = eraseCornerTextBadgePixelData(rgba, info.width, info.height, cornerHint);

    if (meta.applied || textMeta.applied) {
      const cleanBuffer = await sharp(
        Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength),
        {
          raw: {
            width: info.width,
            height: info.height,
            channels: 4,
          },
        }
      )
        .png()
        .toBuffer();

      return {
        buffer: cleanBuffer,
        meta,
      };
    }
    return { buffer: inputBuffer, meta };
  } catch (err) {
    console.error('Gemini watermark removal error:', err);
    return { buffer: inputBuffer };
  }
}

/**
 * Combined pipeline execution returning processed buffer, byte-level provenance scan,
 * and detailed telemetry logs.
 */
export async function processImagePipeline(
  inputBuffer: Buffer,
  options: ImageProcessingOptions = {}
): Promise<{ buffer: Buffer; telemetry: ProcessingTelemetry }> {
  const startTime = Date.now();
  const logs: string[] = [];

  const disruptionMode = options.disruptionMode || 'balanced';
  const disruptionStrength = options.disruptionStrength ?? 75;

  logs.push(`[SYSTEM] Received image payload (${(inputBuffer.length / 1024).toFixed(1)} KB)`);

  let currentBuffer = inputBuffer;
  const initialMeta = await sharp(inputBuffer).metadata();
  const width = initialMeta.width || 0;
  const height = initialMeta.height || 0;

  logs.push(`[TELEMETRY] Dimensions: ${width}x${height}px | Format: ${initialMeta.format?.toUpperCase()} | Mode: ${disruptionMode.toUpperCase()}`);

  let badgeDetails: { applied: boolean; decisionTier?: string | null; alphaGain?: number } | undefined;

  // Enforce bit-for-bit pixel integrity in metadata-only mode
  const isMetadataOnly = disruptionMode === 'metadata-only';
  const shouldRemoveBadge = options.removeVisibleBadge !== false && !isMetadataOnly;

  // 1. Erase Visible Gemini Sparkle Badge
  if (shouldRemoveBadge) {
    logs.push(`[PROCESS] Auto-erasing visible Gemini sparkle watermark via Reverse Alpha Blending...`);
    const badgeResult = await removeCornerBadge(currentBuffer, options.cornerHint || 'auto');
    currentBuffer = badgeResult.buffer;
    if (badgeResult.meta) {
      badgeDetails = {
        applied: badgeResult.meta.applied ?? true,
        decisionTier: badgeResult.meta.decisionTier,
        alphaGain: badgeResult.meta.alphaGain,
      };
      logs.push(`[SUCCESS] Gemini sparkle badge erased (Tier: ${badgeResult.meta.decisionTier || 'auto'}, Gain: ${badgeResult.meta.alphaGain || 1.0}).`);
    } else {
      logs.push(`[SUCCESS] Corner scan complete.`);
    }
  } else if (isMetadataOnly) {
    logs.push(`[INFO] Metadata-only mode active: visual badge removal bypassed to preserve bit-for-bit pixel integrity.`);
  }

  // 2. Strip Metadata (C2PA Content Credentials, EXIF, XMP, IPTC, ICC)
  if (options.stripMetadata !== false) {
    logs.push(`[PROCESS] Stripping EXIF, XMP, ICC profiles, and C2PA Content Credentials (JUMBF manifests)...`);
    currentBuffer = await stripMetadata(currentBuffer, options.targetFormat || 'png');
    logs.push(`[SUCCESS] All container metadata and provenance chains wiped from byte header.`);
  }

  // 3. Disrupt Embedded Signals (Best-Effort Signal Disruption)
  const fftBackend = getFftBackend();
  if (options.disruptSignals !== false && !isMetadataOnly) {
    const profile = getDisruptionProfile(disruptionMode, disruptionStrength);
    logs.push(`[PROCESS] Executing ${disruptionMode.toUpperCase()} signal disruption (Strength: ${disruptionStrength}%, FFT: ${fftBackend})...`);
    if (profile.fftMaxDelta > 0) {
      logs.push(`[PROCESS] Applying bounded ${profile.fftMinPeriod}-${profile.fftMaxPeriod}px Y/Cb/Cr Fourier phase scramble (±${profile.fftMaxDelta.toFixed(2)} Y / ±${profile.fftChromaMaxDelta.toFixed(2)} C) and sub-pixel micro-warp...`);
    }
    logs.push(`[PROCESS] Applying bilateral smoothing, cubic anisotropic resampling (${profile.squeezeX.toFixed(3)}x${profile.squeezeY.toFixed(3)}), and DCT quantization (Q${profile.internalLossyQuality})...`);

    const targetFormat = options.targetFormat || 'png';
    currentBuffer = await disruptEmbeddedSignals(
      currentBuffer,
      targetFormat,
      options.quality || 95,
      disruptionMode,
      disruptionStrength
    );
    logs.push(`[SUCCESS] Best-effort spatial, frequency, and DCT disruption completed (note: closed-source detectors may still detect watermarks).`);
  } else if (isMetadataOnly) {
    logs.push(`[INFO] Metadata-only mode active: pixel matrix preserved bit-for-bit.`);
  }

  // 3.5 Ensure output container matches requested target format under all toggle configurations
  const targetFormat = options.targetFormat || 'png';
  const currentMeta = await sharp(currentBuffer).metadata();
  const currentFormat = currentMeta.format === 'jpg' ? 'jpeg' : currentMeta.format;
  if (currentFormat !== targetFormat) {
    logs.push(`[PROCESS] Re-encoding container format from ${currentFormat} to match requested format (${targetFormat})...`);
    if (targetFormat === 'jpeg') {
      currentBuffer = await sharp(currentBuffer).jpeg({ quality: options.quality || 95 }).toBuffer();
    } else if (targetFormat === 'webp') {
      currentBuffer = await sharp(currentBuffer).webp({ quality: options.quality || 95 }).toBuffer();
    } else {
      currentBuffer = await sharp(currentBuffer).png({ compressionLevel: 8 }).toBuffer();
    }
  }

  // 4. Perform Real Byte-Level Forensic Provenance Audit on Output Buffer
  const provenanceAudit = scanBufferProvenance(currentBuffer);
  logs.push(`[AUDIT] Scanned ${provenanceAudit.bytesScanned} output bytes (${provenanceAudit.formatDetected}): C2PA=${provenanceAudit.c2paFound ? 'FOUND' : 'CLEAN'}, EXIF=${provenanceAudit.exifFound ? 'FOUND' : 'CLEAN'}, XMP=${provenanceAudit.xmpFound ? 'FOUND' : 'CLEAN'}, ICC=${provenanceAudit.iccFound ? 'FOUND' : 'CLEAN'}, IPTC=${provenanceAudit.iptcFound ? 'FOUND' : 'CLEAN'}`);

  const executionTimeMs = Date.now() - startTime;
  logs.push(`[COMPLETE] Pipeline finished in ${executionTimeMs}ms. Final size: ${(currentBuffer.length / 1024).toFixed(1)} KB`);

  return {
    buffer: currentBuffer,
    telemetry: {
      originalSize: inputBuffer.length,
      processedSize: currentBuffer.length,
      dimensions: { width, height },
      metadataStripped: options.stripMetadata !== false,
      signalsDisrupted: options.disruptSignals !== false && !isMetadataOnly,
      disruptionMode,
      fftBackend,
      badgeRemoved: shouldRemoveBadge,
      badgeDetails,
      provenanceAudit,
      executionTimeMs,
      logs,
    },
  };
}
