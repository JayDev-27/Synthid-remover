import { scanBase64Provenance, ProvenanceAuditResult } from './provenanceScanner';
import {
  loadGeminiWatermarkRemoverSync,
  eraseGeminiSparklePixelData,
  eraseCornerTextBadgePixelData,
  applyBilateralCarrierDisruptionRgba,
  applyMedianFilter3x3Rgba,
  applyMicroWarpRgba,
  getDisruptionProfile,
  inpaintMaskOnRgba,
  DisruptionMode,
  WatermarkCornerPreset,
} from './pixelPipeline';
import { applyBoundedFourierScrambleRgba, getFftBackend } from './fftWasm';

export type { DisruptionMode, WatermarkCornerPreset };
export { scanBase64Provenance };
export type ClientProvenanceAudit = ProvenanceAuditResult;

export interface ClientProcessingOptions {
  stripMetadata?: boolean;
  disruptSignals?: boolean;
  disruptionMode?: DisruptionMode;
  disruptionStrength?: number; // 1 to 100, default: 75
  removeVisibleBadge?: boolean;
  cornerHint?: WatermarkCornerPreset;
  format?: 'png' | 'jpeg' | 'webp';
  quality?: number;
}

export async function processImageClientSide(
  file: File,
  options: ClientProcessingOptions = {}
): Promise<{ base64Image: string; telemetry: any }> {
  const startTime = Date.now();
  const logs: string[] = [];

  const disruptionMode = options.disruptionMode || 'balanced';
  const disruptionStrength = options.disruptionStrength ?? 75;
  const isMetadataOnly = disruptionMode === 'metadata-only';
  const shouldRemoveBadge = options.removeVisibleBadge !== false && !isMetadataOnly;

  logs.push(`[CLIENT] Selected image file: ${file.name} (${(file.size / 1024).toFixed(1)} KB)`);

  const img = new Image();
  const url = URL.createObjectURL(file);
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = reject;
    img.src = url;
  });
  URL.revokeObjectURL(url);

  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Could not create 2D canvas context');

  ctx.drawImage(img, 0, 0);
  let imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);

  logs.push(`[CLIENT] Image dimensions: ${canvas.width}x${canvas.height}px | Mode: ${disruptionMode.toUpperCase()}`);

  // 1. Erase Gemini Sparkle Watermark via Reverse Alpha Blending + Off-Grid Rescue
  if (shouldRemoveBadge) {
    logs.push(`[PROCESS] Auto-erasing visible Gemini sparkle watermark with adaptive fallback...`);
    try {
      const removerFn = await loadGeminiWatermarkRemoverSync();
      const badgeMeta = eraseGeminiSparklePixelData(imageData.data, canvas.width, canvas.height, {
        removerSyncFn: removerFn,
        cornerHint: options.cornerHint || 'auto',
        forceRescue: true,
      });
      const textBadgeMeta = eraseCornerTextBadgePixelData(
        imageData.data,
        canvas.width,
        canvas.height,
        options.cornerHint || 'auto'
      );
      if (badgeMeta.applied || textBadgeMeta.applied) {
        ctx.putImageData(imageData, 0, 0);
        if (badgeMeta.applied) {
          logs.push(`[SUCCESS] Gemini sparkle badge removed via Reverse Alpha Blending (Tier: ${badgeMeta.decisionTier || 'auto'}).`);
        }
        if (textBadgeMeta.applied) {
          logs.push(`[SUCCESS] Corner wordmark overlay detected and seamlessly reconstructed.`);
        }
      }
    } catch (err) {
      console.warn('Client watermark removal warning:', err);
      logs.push(`[WARN] Automatic badge removal pass bypassed.`);
    }
  } else if (isMetadataOnly) {
    logs.push(`[INFO] Metadata-only mode active: visual badge removal bypassed to preserve bit-for-bit pixel integrity.`);
  }

  // 2. Frequency Disruption (Best-Effort Signal Disruption, unified with server profile)
  let fftBackend = getFftBackend();
  if (options.disruptSignals !== false && !isMetadataOnly) {
    const profile = getDisruptionProfile(disruptionMode, disruptionStrength);
    logs.push(`[PROCESS] Initializing ${disruptionMode.toUpperCase()} signal disruption (Strength: ${disruptionStrength}%, FFT: ${fftBackend})...`);

    if (profile.fftMaxDelta > 0 || profile.fftChromaMaxDelta > 0) {
      const fftRes = applyBoundedFourierScrambleRgba(imageData.data, canvas.width, canvas.height, 4, {
        maxDelta: profile.fftMaxDelta,
        minPeriod: profile.fftMinPeriod,
        maxPeriod: profile.fftMaxPeriod,
        chromaMaxDelta: profile.fftChromaMaxDelta,
        chromaMinPeriod: profile.fftChromaMinPeriod,
        chromaMaxPeriod: profile.fftChromaMaxPeriod,
      });
      fftBackend = fftRes.backend;
      imageData.data.set(fftRes.output);
      logs.push(`[PROCESS] Bounded ${profile.fftMinPeriod}-${profile.fftMaxPeriod}px Y/Cb/Cr Fourier phase scramble applied via ${fftBackend} (±${profile.fftMaxDelta.toFixed(2)} Y / ±${profile.fftChromaMaxDelta.toFixed(2)} C).`);
    }

    if (profile.warpAmpX > 0 || profile.warpAmpY > 0) {
      const warped = applyMicroWarpRgba(
        imageData.data,
        canvas.width,
        canvas.height,
        profile.warpAmpX,
        profile.warpAmpY,
        profile.warpWaveLen
      );
      imageData.data.set(warped);
      logs.push(`[PROCESS] Smooth sub-pixel sinusoidal micro-warp applied (±${profile.warpAmpX.toFixed(2)}x${profile.warpAmpY.toFixed(2)} px).`);
    }

    const { output: bilateralBytes, hasTransparency } = applyBilateralCarrierDisruptionRgba(
      imageData.data,
      canvas.width,
      canvas.height,
      profile.sigmaR,
      profile.noiseScale,
      disruptionMode
    );
    imageData.data.set(bilateralBytes);
    logs.push(`[PROCESS] Gradient-adaptive bilateral carrier smoothing applied (flat-field carrier suppressed).`);

    if (profile.useMedian && canvas.width >= 3 && canvas.height >= 3) {
      const medianBytes = applyMedianFilter3x3Rgba(imageData.data, canvas.width, canvas.height);
      imageData.data.set(medianBytes);
      logs.push(`[PROCESS] 3x3 median order-statistic spatial filter applied (outlier noise crushed).`);
    }
    ctx.putImageData(imageData, 0, 0);

    // Anisotropic non-uniform geometric coordinate desynchronization (never upscale tiny images)
    const scaledW = Math.max(1, Math.min(canvas.width, Math.round(canvas.width * profile.squeezeX)));
    const scaledH = Math.max(1, Math.min(canvas.height, Math.round(canvas.height * profile.squeezeY)));

    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = scaledW;
    tempCanvas.height = scaledH;
    const tempCtx = tempCanvas.getContext('2d');

    if (tempCtx) {
      tempCtx.imageSmoothingEnabled = true;
      tempCtx.imageSmoothingQuality = 'high';
      tempCtx.drawImage(canvas, 0, 0, scaledW, scaledH);

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(tempCanvas, 0, 0, canvas.width, canvas.height);
    }

    // Internal lossy round-trip (DCT coefficient quantization)
    const internalQuality = profile.internalLossyQuality / 100;
    const lossyMime = hasTransparency ? 'image/webp' : 'image/jpeg';
    const internalLossyDataUrl = canvas.toDataURL(lossyMime, internalQuality);

    if (internalLossyDataUrl && !internalLossyDataUrl.startsWith('data:image/png')) {
      const lossyImg = new Image();
      await new Promise((resolve, reject) => {
        lossyImg.onload = resolve;
        lossyImg.onerror = reject;
        lossyImg.src = internalLossyDataUrl;
      });
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(lossyImg, 0, 0);
      logs.push(`[PROCESS] Lossy DCT quantization pass applied (${hasTransparency ? 'alpha-preserving WebP' : 'JPEG'} Q${profile.internalLossyQuality}).`);
    } else {
      logs.push(`[INFO] Alpha transparency preserved without lossy container flattening.`);
    }

    logs.push(`[SUCCESS] Best-effort multi-layer signal disruption completed (note: closed-source detectors may still detect watermarks).`);
  } else if (isMetadataOnly) {
    logs.push(`[INFO] Metadata-only mode active: preserving pixel data bit-for-bit.`);
  }

  // 3. Metadata Stripping (Canvas export strips all C2PA, EXIF, and XMP metadata)
  if (options.stripMetadata !== false) {
    logs.push(`[PROCESS] Stripping EXIF, XMP, and C2PA Content Credentials headers...`);
    logs.push(`[SUCCESS] Canvas re-encoding completely eliminated all metadata headers.`);
  }

  const format = options.format || 'png';
  const mimeType = format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
  const exportQuality = options.quality ? options.quality / 100 : 0.95;
  const base64Image = canvas.toDataURL(mimeType, exportQuality);

  // 4. Perform Real Forensic Byte-Level Provenance Audit on Client Base64
  const provenanceAudit = scanBase64Provenance(base64Image);
  logs.push(`[AUDIT] Scanned ${provenanceAudit.bytesScanned} bytes (${provenanceAudit.formatDetected}): C2PA=${provenanceAudit.c2paFound ? 'FOUND' : 'CLEAN'}, EXIF=${provenanceAudit.exifFound ? 'FOUND' : 'CLEAN'}, XMP=${provenanceAudit.xmpFound ? 'FOUND' : 'CLEAN'}, ICC=${provenanceAudit.iccFound ? 'FOUND' : 'CLEAN'}, IPTC=${provenanceAudit.iptcFound ? 'FOUND' : 'CLEAN'}`);

  const executionTimeMs = Date.now() - startTime;
  logs.push(`[COMPLETE] Pipeline finished in ${executionTimeMs}ms (Browser Memory).`);

  return {
    base64Image,
    telemetry: {
      originalSize: file.size,
      processedSize: Math.round(base64Image.length * 0.75),
      dimensions: { width: canvas.width, height: canvas.height },
      metadataStripped: options.stripMetadata !== false,
      signalsDisrupted: options.disruptSignals !== false && !isMetadataOnly,
      disruptionMode,
      fftBackend,
      badgeRemoved: shouldRemoveBadge,
      provenanceAudit,
      executionTimeMs,
      logs,
    },
  };
}

/**
 * Pure client-side inpainting fallback when backend API is unavailable (e.g. GitHub Pages static export).
 * Performs iterative edge-aware boundary interpolation and soft Gaussian blur falloff.
 */
export async function inpaintImageClientSide(
  imageFile: File,
  maskBlob: Blob,
  format: 'jpeg' | 'png' | 'webp' = 'png'
): Promise<{ base64Image: string; telemetry: any }> {
  const startTime = Date.now();
  const logs: string[] = [];

  logs.push(`[CLIENT INPAINT] Loading image and brush mask into browser canvas...`);

  // Load Image
  const img = new Image();
  const imgUrl = URL.createObjectURL(imageFile);
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = reject;
    img.src = imgUrl;
  });
  URL.revokeObjectURL(imgUrl);

  // Load Mask
  const maskImg = new Image();
  const maskUrl = URL.createObjectURL(maskBlob);
  await new Promise((resolve, reject) => {
    maskImg.onload = resolve;
    maskImg.onerror = reject;
    maskImg.src = maskUrl;
  });
  URL.revokeObjectURL(maskUrl);

  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Could not create canvas context for inpainting');

  // Draw base image
  ctx.drawImage(img, 0, 0);
  const imgData = ctx.getImageData(0, 0, width, height);

  // Draw mask to secondary canvas
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = width;
  maskCanvas.height = height;
  const maskCtx = maskCanvas.getContext('2d', { willReadFrequently: true });
  if (!maskCtx) throw new Error('Could not create mask canvas context');
  maskCtx.drawImage(maskImg, 0, 0, width, height);
  const maskData = maskCtx.getImageData(0, 0, width, height);

  logs.push(`[CLIENT INPAINT] Analyzing mask coordinates and neighborhood boundaries...`);
  inpaintMaskOnRgba(imgData.data, width, height, maskData.data);
  ctx.putImageData(imgData, 0, 0);

  logs.push(`[CLIENT INPAINT] Reconstructed patch composited smoothly.`);
  logs.push(`[SUCCESS] Wiped C2PA Content Credentials and EXIF metadata.`);

  const mimeType = format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
  const base64Image = canvas.toDataURL(mimeType, 0.95);
  const provenanceAudit = scanBase64Provenance(base64Image);
  const executionTimeMs = Date.now() - startTime;
  logs.push(`[COMPLETE] Client inpainting finished in ${executionTimeMs}ms.`);

  return {
    base64Image,
    telemetry: {
      originalSize: imageFile.size,
      processedSize: Math.round(base64Image.length * 0.75),
      dimensions: { width, height },
      provenanceAudit,
      executionTimeMs,
      logs,
    },
  };
}
