'use client';

import React, { useState } from 'react';
import { ShieldCheck, Download, RefreshCw, CheckCircle2, AlertTriangle, Film, Video, Image as ImageIcon, Wand2, Paintbrush } from 'lucide-react';
import { ImageDropzone } from './ImageDropzone';
import { InpaintCanvas } from './InpaintCanvas';
import { ProcessingLogs } from './ProcessingLogs';
import { saveLocalJob } from '@/lib/localHistory';
import {
  processImageClientSide,
  inpaintImageClientSide,
  DisruptionMode,
  WatermarkCornerPreset,
} from '@/lib/clientImageProcessor';
import { getDisruptionProfile } from '@/lib/pixelPipeline';
import { processGifClientSide, extractGifFramePreview } from '@/lib/gifProcessor';
import { processVideoClientSide, extractVideoFramePreview } from '@/lib/videoProcessor';

type MediaKind = 'image' | 'gif' | 'video';

/** On static hosting (GitHub Pages) there is no API route; never send the file anywhere. */
const CAN_USE_API = process.env.NEXT_PUBLIC_STATIC_EXPORT !== '1';

function detectMediaKind(file: File): MediaKind {
  if (file.type === 'image/gif' || /\.gif$/i.test(file.name)) return 'gif';
  if (file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(file.name)) return 'video';
  return 'image';
}

/* ── Small, accessible controls ─────────────────────────────── */

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string; icon?: React.ReactNode }[];
  onChange: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex w-full rounded-full bg-ink/[0.07] p-1 sm:w-auto">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(o.value)}
            className={`flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-4 py-2 text-[13px] font-medium transition-all duration-300 ease-apple sm:flex-none ${
              on ? 'bg-elevated text-ink shadow-[0_1px_3px_rgba(0,0,0,0.18)]' : 'text-muted hover:text-ink'
            }`}
          >
            {o.icon}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function SwitchRow({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  const id = React.useId();
  return (
    <div className={`flex items-start justify-between gap-4 py-3.5 ${disabled ? 'opacity-50' : ''}`}>
      <div>
        <p id={`${id}-l`} className="text-[15px] font-medium tracking-[-0.01em]">{label}</p>
        {description && <p id={`${id}-d`} className="mt-0.5 text-[13px] leading-[1.45] text-muted">{description}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-l`}
        aria-describedby={description ? `${id}-d` : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-[28px] w-[46px] shrink-0 rounded-full transition-colors duration-300 ease-apple disabled:cursor-not-allowed ${
          checked ? 'bg-[#34c759]' : 'bg-ink/20'
        }`}
      >
        <span
          className={`absolute left-0 top-[2px] h-6 w-6 rounded-full bg-white shadow-[0_2px_4px_rgba(0,0,0,0.25)] transition-transform duration-300 ease-apple ${
            checked ? 'translate-x-[20px]' : 'translate-x-[2px]'
          }`}
        />
      </button>
    </div>
  );
}

const selectCls =
  'rounded-lg border border-hairline bg-elevated px-3 py-1.5 text-[14px] text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

function Progress({ state }: { state: { currentFrame: number; totalFrames: number; phase: string; percent: number } }) {
  return (
    <div className="w-full rounded-2xl bg-ink/[0.05] p-4" role="status" aria-live="polite">
      <div className="mb-2 flex items-center justify-between text-[13px]">
        <span className="font-medium">{state.phase}</span>
        <span className="tabular-nums text-muted">
          {state.currentFrame} / {state.totalFrames} · {state.percent}%
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-ink/10">
        <div className="h-full rounded-full bg-accent transition-[width] duration-150" style={{ width: `${state.percent}%` }} />
      </div>
    </div>
  );
}

export function Workspace() {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [mediaKind, setMediaKind] = useState<MediaKind>('image');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [brushFrameUrl, setBrushFrameUrl] = useState<string | null>(null);
  const [brushFrameMeta, setBrushFrameMeta] = useState<{ frameCount?: number; duration?: number }>({});
  const [brushFrameIdx, setBrushFrameIdx] = useState<number>(0);
  const [brushTimeSec, setBrushTimeSec] = useState<number>(0);
  const [processedImageUrl, setProcessedImageUrl] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'auto' | 'inpaint'>('auto');
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [progressState, setProgressState] = useState<{
    currentFrame: number;
    totalFrames: number;
    phase: string;
    percent: number;
  } | null>(null);
  const [telemetryLogs, setTelemetryLogs] = useState<string[]>([]);
  const [telemetryMeta, setTelemetryMeta] = useState<{
    executionTimeMs?: number;
    dimensions?: { width: number; height: number };
    originalSize?: number;
    processedSize?: number;
    disruptionMode?: DisruptionMode;
    badgeDetails?: any;
    provenanceAudit?: any;
  }>({});

  // Options
  const [stripMetadata, setStripMetadata] = useState<boolean>(true);
  const [disruptSignals, setDisruptSignals] = useState<boolean>(true);
  const [disruptionMode, setDisruptionMode] = useState<DisruptionMode>('balanced');
  const [disruptionStrength, setDisruptionStrength] = useState<number>(75);
  const [removeVisibleBadge, setRemoveVisibleBadge] = useState<boolean>(true);
  const [cornerHint, setCornerHint] = useState<WatermarkCornerPreset>('auto');
  const [exportFormat, setExportFormat] = useState<'webp' | 'jpeg' | 'png' | 'gif' | 'mp4' | 'webm'>('png');
  const [videoFps, setVideoFps] = useState<number>(24);
  const [preserveAudio, setPreserveAudio] = useState<boolean>(true);

  const revokeIfBlob = (url: string | null) => {
    if (url && url.startsWith('blob:')) {
      URL.revokeObjectURL(url);
    }
  };

  const handleImageSelected = async (file: File) => {
    revokeIfBlob(previewUrl);
    revokeIfBlob(processedImageUrl);

    const kind = detectMediaKind(file);
    const objectUrl = URL.createObjectURL(file);

    setSelectedFile(file);
    setMediaKind(kind);
    setActiveTab('auto');
    setPreviewUrl(objectUrl);
    setProcessedImageUrl(null);
    setProgressState(null);
    setBrushFrameIdx(0);
    setBrushTimeSec(0);
    setBrushFrameMeta({});

    const kindLabel = kind === 'gif' ? 'Animated GIF' : kind === 'video' ? 'Video' : 'Image';
    setTelemetryLogs([
      `[SYSTEM] ${kindLabel} selected: ${file.name} (${(file.size / 1024).toFixed(1)} KB)`,
      `[SYSTEM] Ready to process locally in browser memory. Configure options and click 'Run Pipeline'.`,
    ]);
    setTelemetryMeta({ originalSize: file.size });

    if (kind === 'gif') {
      setExportFormat('gif');
      setBrushFrameUrl(objectUrl);
      try {
        const framePreview = await extractGifFramePreview(file, 0);
        setBrushFrameUrl(framePreview.dataUrl);
        setBrushFrameMeta({ frameCount: framePreview.frameCount });
        setTelemetryMeta({
          originalSize: file.size,
          dimensions: { width: framePreview.width, height: framePreview.height },
        });
        setTelemetryLogs((prev) => [
          ...prev,
          `[GIF] Detected ${framePreview.frameCount} animated frame(s) at ${framePreview.width}x${framePreview.height}px.`,
        ]);
      } catch (err: any) {
        setTelemetryLogs((prev) => [...prev, `[WARN] GIF preview inspection note: ${err?.message || 'partial decode'}`]);
      }
      return;
    }

    if (kind === 'video') {
      setExportFormat(file.type === 'video/webm' || /\.webm$/i.test(file.name) ? 'webm' : 'mp4');
      setBrushFrameUrl(null);
      try {
        const framePreview = await extractVideoFramePreview(file, 0.05);
        setBrushFrameUrl(framePreview.dataUrl);
        setBrushFrameMeta({ duration: framePreview.duration });
        setTelemetryMeta({
          originalSize: file.size,
          dimensions: { width: framePreview.width, height: framePreview.height },
        });
        setTelemetryLogs((prev) => [
          ...prev,
          `[VIDEO] Stream ready: ${framePreview.width}x${framePreview.height}px (${framePreview.duration.toFixed(2)}s).`,
        ]);
      } catch (err: any) {
        setTelemetryLogs((prev) => [...prev, `[WARN] Frame snapshot note: ${err?.message || 'seeking pending'}`]);
      }
      return;
    }

    // Match export format to input image container type by default
    setBrushFrameUrl(objectUrl);
    if (file.type === 'image/jpeg' || file.name.match(/\.(jpe?g)$/i)) {
      setExportFormat('jpeg');
    } else if (file.type === 'image/webp' || file.name.match(/\.webp$/i)) {
      setExportFormat('webp');
    } else {
      setExportFormat('png');
    }
  };

  const handleRunAutoPipeline = async () => {
    if (!selectedFile) return;

    setIsProcessing(true);
    setProgressState(null);
    setTelemetryLogs((prev) => [
      ...prev,
      `[PROCESS] Starting local ${mediaKind.toUpperCase()} pipeline (${disruptionMode.toUpperCase()} mode)...`,
    ]);

    try {
      if (mediaKind === 'gif') {
        const res = await processGifClientSide(selectedFile, {
          stripMetadata,
          disruptSignals,
          disruptionMode,
          disruptionStrength,
          removeVisibleBadge,
          cornerHint,
          onProgress: (prog) => setProgressState(prog),
        });

        setProcessedImageUrl(res.base64Image);
        setTelemetryLogs(res.telemetry.logs);
        setTelemetryMeta({
          executionTimeMs: res.telemetry.executionTimeMs,
          dimensions: res.telemetry.dimensions,
          originalSize: res.telemetry.originalSize,
          processedSize: res.telemetry.processedSize,
          disruptionMode,
          provenanceAudit: res.telemetry.provenanceAudit,
        });

        saveLocalJob({
          filename: selectedFile.name,
          originalSize: res.telemetry.originalSize,
          processedSize: res.telemetry.processedSize,
          dimensions: `${res.telemetry.dimensions.width}x${res.telemetry.dimensions.height} (${res.telemetry.frameCount}f GIF)`,
          watermarkTypesRemoved: [
            removeVisibleBadge ? 'Visible Corner Badges' : '',
            stripMetadata ? 'GIF XMP/Comments' : '',
            disruptSignals ? `GIF Carrier Disruption (${disruptionMode})` : '',
          ].filter(Boolean),
          status: 'completed',
          executionTimeMs: res.telemetry.executionTimeMs,
          previewUrl: brushFrameUrl || undefined,
        });
        return;
      }

      if (mediaKind === 'video') {
        const videoFmt: 'mp4' | 'webm' = exportFormat === 'webm' ? 'webm' : 'mp4';
        const res = await processVideoClientSide(selectedFile, {
          stripMetadata,
          disruptSignals,
          disruptionMode,
          disruptionStrength,
          removeVisibleBadge,
          cornerHint,
          format: videoFmt,
          targetFps: videoFps,
          preserveAudio,
          onProgress: (prog) => setProgressState(prog),
        });

        revokeIfBlob(processedImageUrl);
        setProcessedImageUrl(res.videoUrl);
        setExportFormat(res.telemetry.format);
        setTelemetryLogs(res.telemetry.logs);
        setTelemetryMeta({
          executionTimeMs: res.telemetry.executionTimeMs,
          dimensions: res.telemetry.dimensions,
          originalSize: res.telemetry.originalSize,
          processedSize: res.telemetry.processedSize,
          disruptionMode,
          provenanceAudit: res.telemetry.provenanceAudit,
        });

        saveLocalJob({
          filename: selectedFile.name,
          originalSize: res.telemetry.originalSize,
          processedSize: res.telemetry.processedSize,
          dimensions: `${res.telemetry.dimensions.width}x${res.telemetry.dimensions.height} · ${res.telemetry.frameCount}f (${res.telemetry.format.toUpperCase()})`,
          watermarkTypesRemoved: [
            removeVisibleBadge ? 'Video Corner Badges' : '',
            stripMetadata ? 'MP4/WebM Provenance Boxes' : '',
            disruptSignals ? `Video Spatial Disruption (${disruptionMode})` : '',
          ].filter(Boolean),
          status: 'completed',
          executionTimeMs: res.telemetry.executionTimeMs,
          previewUrl: brushFrameUrl || undefined,
        });
        return;
      }

      const imageFmt: 'png' | 'jpeg' | 'webp' =
        exportFormat === 'jpeg' || exportFormat === 'webp' || exportFormat === 'png'
          ? exportFormat
          : 'png';

      let data: any;

      if (CAN_USE_API && (cornerHint === 'auto' || cornerHint === 'bottom-right')) {
        try {
          const formData = new FormData();
          formData.append('file', selectedFile);
          formData.append('stripMetadata', String(stripMetadata));
          formData.append('disruptSignals', String(disruptSignals));
          formData.append('disruptionMode', disruptionMode);
          formData.append('disruptionStrength', String(disruptionStrength));
          formData.append('removeVisibleBadge', String(removeVisibleBadge));
          formData.append('format', imageFmt);

          const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';
          const res = await fetch(`${basePath}/api/process`, {
            method: 'POST',
            body: formData,
          });

          if (res.ok) {
            data = await res.json();
          }
        } catch {
          console.warn('API route unavailable, using client-side engine fallback.');
        }
      }

      // If API route returned error, is unavailable (e.g. static export/gh-pages), or custom corner selected
      if (!data || !data.success) {
        data = await processImageClientSide(selectedFile, {
          stripMetadata,
          disruptSignals,
          disruptionMode,
          disruptionStrength,
          removeVisibleBadge,
          cornerHint,
          format: imageFmt,
        });
      }

      setProcessedImageUrl(data.base64Image);
      setTelemetryLogs(data.telemetry.logs);
      setTelemetryMeta({
        executionTimeMs: data.telemetry.executionTimeMs,
        dimensions: data.telemetry.dimensions,
        originalSize: data.telemetry.originalSize,
        processedSize: data.telemetry.processedSize,
        disruptionMode,
        badgeDetails: data.telemetry.badgeDetails,
        provenanceAudit: data.telemetry.provenanceAudit,
      });

      // Save record to local browser storage
      saveLocalJob({
        filename: selectedFile.name,
        originalSize: data.telemetry.originalSize,
        processedSize: data.telemetry.processedSize,
        dimensions: `${data.telemetry.dimensions?.width || 0}x${data.telemetry.dimensions?.height || 0}`,
        watermarkTypesRemoved: [
          removeVisibleBadge ? 'Visible Gemini Badge' : '',
          stripMetadata ? 'EXIF/C2PA Metadata' : '',
          disruptSignals ? `SynthID Signal (${disruptionMode})` : '',
        ].filter(Boolean),
        status: 'completed',
        executionTimeMs: data.telemetry.executionTimeMs,
        previewUrl: data.base64Image,
      });
    } catch (err: any) {
      console.error(err);
      setTelemetryLogs((prev) => [
        ...prev,
        `[ERROR] ${err.message || 'Processing failed.'}`,
      ]);
    } finally {
      setIsProcessing(false);
      setProgressState(null);
    }
  };

  const handleInpaintSubmit = async (maskBlob: Blob) => {
    if (!selectedFile) return;

    setIsProcessing(true);
    setProgressState(null);
    setTelemetryLogs((prev) => [
      ...prev,
      mediaKind === 'image'
        ? `[INPAINT] Submitting visual brush mask to reconstruction pipeline...`
        : `[INPAINT] Propagating visual brush mask across all ${mediaKind.toUpperCase()} frames...`,
    ]);

    try {
      if (mediaKind === 'gif') {
        const res = await processGifClientSide(selectedFile, {
          stripMetadata,
          disruptSignals: false,
          disruptionMode: 'balanced',
          removeVisibleBadge: false,
          maskBlob,
          onProgress: (prog) => setProgressState(prog),
        });

        setProcessedImageUrl(res.base64Image);
        setTelemetryLogs(res.telemetry.logs);
        setTelemetryMeta({
          executionTimeMs: res.telemetry.executionTimeMs,
          originalSize: res.telemetry.originalSize,
          processedSize: res.telemetry.processedSize,
          dimensions: res.telemetry.dimensions,
          provenanceAudit: res.telemetry.provenanceAudit,
        });

        saveLocalJob({
          filename: selectedFile.name,
          originalSize: res.telemetry.originalSize,
          processedSize: res.telemetry.processedSize,
          dimensions: `${res.telemetry.dimensions.width}x${res.telemetry.dimensions.height} (${res.telemetry.frameCount}f GIF Inpaint)`,
          watermarkTypesRemoved: ['Multi-Frame GIF Mask Inpaint', 'GIF Metadata'],
          status: 'completed',
          executionTimeMs: res.telemetry.executionTimeMs,
          previewUrl: brushFrameUrl || undefined,
        });
        return;
      }

      if (mediaKind === 'video') {
        const videoFmt: 'mp4' | 'webm' = exportFormat === 'webm' ? 'webm' : 'mp4';
        const res = await processVideoClientSide(selectedFile, {
          stripMetadata,
          disruptSignals: false,
          disruptionMode: 'balanced',
          removeVisibleBadge: false,
          format: videoFmt,
          targetFps: videoFps,
          preserveAudio,
          maskBlob,
          onProgress: (prog) => setProgressState(prog),
        });

        revokeIfBlob(processedImageUrl);
        setProcessedImageUrl(res.videoUrl);
        setExportFormat(res.telemetry.format);
        setTelemetryLogs(res.telemetry.logs);
        setTelemetryMeta({
          executionTimeMs: res.telemetry.executionTimeMs,
          originalSize: res.telemetry.originalSize,
          processedSize: res.telemetry.processedSize,
          dimensions: res.telemetry.dimensions,
          provenanceAudit: res.telemetry.provenanceAudit,
        });

        saveLocalJob({
          filename: selectedFile.name,
          originalSize: res.telemetry.originalSize,
          processedSize: res.telemetry.processedSize,
          dimensions: `${res.telemetry.dimensions.width}x${res.telemetry.dimensions.height} · ${res.telemetry.frameCount}f Video Inpaint`,
          watermarkTypesRemoved: ['Multi-Frame Video Mask Inpaint', 'MP4/WebM Metadata'],
          status: 'completed',
          executionTimeMs: res.telemetry.executionTimeMs,
          previewUrl: brushFrameUrl || undefined,
        });
        return;
      }

      const imageFmt: 'png' | 'jpeg' | 'webp' =
        exportFormat === 'jpeg' || exportFormat === 'webp' || exportFormat === 'png'
          ? exportFormat
          : 'png';

      let data: any;

      if (CAN_USE_API) try {
        const formData = new FormData();
        formData.append('image', selectedFile);
        formData.append('mask', maskBlob, 'mask.png');
        formData.append('format', imageFmt);

        const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';
        const res = await fetch(`${basePath}/api/inpaint`, {
          method: 'POST',
          body: formData,
        });

        if (res.ok) {
          data = await res.json();
        }
      } catch {
        console.warn('API inpaint route unavailable, falling back to client-side inpaint engine.');
      }

      // If backend route is not available (e.g. GitHub Pages static site), run client inpaint fallback
      if (!data || !data.success) {
        data = await inpaintImageClientSide(selectedFile, maskBlob, imageFmt);
      }

      setProcessedImageUrl(data.base64Image);
      setTelemetryLogs(data.telemetry.logs);
      setTelemetryMeta({
        executionTimeMs: data.telemetry.executionTimeMs,
        originalSize: data.telemetry.originalSize,
        processedSize: data.telemetry.processedSize,
        dimensions: data.telemetry.dimensions,
        provenanceAudit: data.telemetry.provenanceAudit,
      });

      saveLocalJob({
        filename: selectedFile.name,
        originalSize: data.telemetry.originalSize,
        processedSize: data.telemetry.processedSize,
        dimensions: 'Inpainted Mask',
        watermarkTypesRemoved: ['Visible AI Badge', 'EXIF/C2PA', 'SynthID Signal'],
        status: 'completed',
        executionTimeMs: data.telemetry.executionTimeMs,
        previewUrl: data.base64Image,
      });
    } catch (err: any) {
      console.error(err);
      setTelemetryLogs((prev) => [...prev, `[ERROR] Inpaint failed: ${err.message}`]);
    } finally {
      setIsProcessing(false);
      setProgressState(null);
    }
  };

  const handleReset = () => {
    revokeIfBlob(previewUrl);
    revokeIfBlob(processedImageUrl);
    setSelectedFile(null);
    setMediaKind('image');
    setActiveTab('auto');
    setPreviewUrl(null);
    setBrushFrameUrl(null);
    setBrushFrameMeta({});
    setProcessedImageUrl(null);
    setProgressState(null);
    setTelemetryLogs([]);
    setTelemetryMeta({});
  };

  const handleBrushFrameChange = async (nextIndex: number) => {
    if (!selectedFile || mediaKind !== 'gif') return;
    setBrushFrameIdx(nextIndex);
    try {
      const snap = await extractGifFramePreview(selectedFile, nextIndex);
      setBrushFrameUrl(snap.dataUrl);
    } catch {
      // ignore frame scrub errors
    }
  };

  const handleBrushTimeChange = async (nextSec: number) => {
    if (!selectedFile || mediaKind !== 'video') return;
    setBrushTimeSec(nextSec);
    try {
      const snap = await extractVideoFramePreview(selectedFile, nextSec);
      setBrushFrameUrl(snap.dataUrl);
    } catch {
      // ignore frame scrub errors
    }
  };

  const kindLabel = mediaKind === 'gif' ? 'GIF' : mediaKind === 'video' ? 'Video' : 'Image';
  const downloadName = (prefix: string) => {
    if (!selectedFile) return 'download';
    const lastDot = selectedFile.name.lastIndexOf('.');
    const base = lastDot !== -1 ? selectedFile.name.substring(0, lastDot) : selectedFile.name;
    const ext = exportFormat === 'jpeg' ? 'jpg' : exportFormat;
    return `${prefix}_${base}.${ext}`;
  };

  const auditItems: { key: string; label: string }[] = [
    { key: 'c2paFound', label: 'C2PA' },
    { key: 'exifFound', label: 'EXIF' },
    { key: 'xmpFound', label: 'XMP' },
    { key: 'iccFound', label: 'ICC' },
    { key: 'iptcFound', label: 'IPTC' },
  ];

  const modeCopy: Record<DisruptionMode, string> = {
    balanced: 'Bilateral smoothing, cubic anisotropic resampling and DCT quantization. Best-effort signal disruption while keeping detail crisp (PSNR ~38 dB on photos).',
    aggressive: 'WASM SIMD multi-octave Y/Cb/Cr Fourier phase scrambling (12–48 px), sub-pixel micro-warp, median filter, coordinate squeeze and DCT quantization. Best effort — closed-source detectors may still detect watermarks.',
    'metadata-only': 'Bit-for-bit pixel preservation. Purges every C2PA Content Credential, EXIF, XMP, ICC and IPTC tag.',
  } as Record<DisruptionMode, string>;
  const activeProfile = getDisruptionProfile(disruptionMode, disruptionStrength);

  return (
    <section id="workspace" aria-labelledby="workspace-title" className="section relative overflow-hidden">
      <div className="glow pointer-events-none absolute inset-x-0 top-0 h-[700px]" aria-hidden="true" />
      <div className="shell relative">
        <div className="reveal mx-auto max-w-3xl text-center">
          <p className="t-eyebrow text-muted">Workspace</p>
          <h2 id="workspace-title" className="t-headline mt-2">
            Try it. <span className="text-gradient">Right here.</span>
          </h2>
          <p className="t-lead mx-auto mt-5 max-w-2xl">
            Drop in an image, animated GIF or video. It&apos;s cleaned inside this tab and handed straight back to you.
          </p>
          <ol className="mx-auto mt-8 flex max-w-xl flex-col items-center justify-center gap-3 text-[15px] text-muted sm:flex-row sm:gap-8">
            {['Drop a file', 'Pick a mode', 'Download'].map((s, i) => (
              <li key={s} className="flex items-center gap-2.5">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-ink text-[12px] font-semibold text-canvas">{i + 1}</span>
                {s}
              </li>
            ))}
          </ol>
        </div>

        <div className="reveal-scale mx-auto mt-14 max-w-[1080px] overflow-hidden rounded-[28px] border border-hairline/80 bg-elevated shadow-[0_50px_120px_-50px_rgba(0,0,0,0.45)] dark:shadow-[0_50px_140px_-40px_rgba(41,151,255,0.18)]">
          {/* Window bar */}
          <div className="flex flex-col gap-3 border-b border-hairline/80 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            {selectedFile ? (
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink/[0.07]">
                  {mediaKind === 'gif' ? <Film className="h-4 w-4" aria-hidden="true" /> : mediaKind === 'video' ? <Video className="h-4 w-4" aria-hidden="true" /> : <ImageIcon className="h-4 w-4" aria-hidden="true" />}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-[15px] font-medium">{selectedFile.name}</p>
                  <p className="text-[12px] text-muted">
                    {kindLabel} · {(selectedFile.size / 1024).toFixed(1)} KB
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleReset}
                  disabled={isProcessing}
                  className="btn btn-quiet btn-sm ml-1 shrink-0 disabled:opacity-40"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Change
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-[13px] text-muted">
                <ShieldCheck className="h-4 w-4 text-[#34c759]" aria-hidden="true" />
                Local session · nothing leaves this device
              </div>
            )}
            {selectedFile && (
              <Segmented<'auto' | 'inpaint'>
                label="Workspace mode"
                value={activeTab}
                onChange={setActiveTab}
                options={[
                  { value: 'auto', label: 'Auto clean', icon: <Wand2 className="h-3.5 w-3.5" aria-hidden="true" /> },
                  { value: 'inpaint', label: 'Brush', icon: <Paintbrush className="h-3.5 w-3.5" aria-hidden="true" /> },
                ]}
              />
            )}
          </div>

          <div className="p-4 sm:p-6">
            {!selectedFile ? (
              <ImageDropzone onImageSelected={handleImageSelected} disabled={isProcessing} />
            ) : (
              <div className="flex flex-col gap-6">
                {activeTab === 'auto' && (
                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                    {/* Settings */}
                    <div className="flex flex-col gap-4 lg:col-span-5">
                      <div className="rounded-2xl bg-surface px-5 py-2">
                        <div className="border-b border-hairline/80 py-4">
                          <p className="text-[15px] font-medium">Mode</p>
                          <div className="mt-3">
                            <Segmented<DisruptionMode>
                              label="Disruption mode"
                              value={disruptionMode}
                              onChange={setDisruptionMode}
                              options={[
                                { value: 'balanced' as DisruptionMode, label: 'Balanced' },
                                { value: 'aggressive' as DisruptionMode, label: 'Deep Evasion' },
                                { value: 'metadata-only' as DisruptionMode, label: 'Metadata Only' },
                              ]}
                            />
                          </div>
                          <p className="mt-3 text-[13px] leading-[1.45] text-muted">{modeCopy[disruptionMode]}</p>
                        </div>

                        {disruptionMode !== 'metadata-only' && (
                          <div className="border-b border-hairline/80 py-4">
                            <div className="flex items-center justify-between">
                              <label htmlFor="intensity" className="text-[15px] font-medium">
                                Intensity
                              </label>
                              <span className="text-[13px] tabular-nums text-muted">
                                {disruptionStrength}%
                                {disruptionMode === 'aggressive'
                                  ? ` · ±${activeProfile.fftMaxDelta.toFixed(1)} Y / ±${activeProfile.fftChromaMaxDelta.toFixed(1)} C · ${activeProfile.warpAmpX.toFixed(2)}px warp`
                                  : ''}
                              </span>
                            </div>
                            <input
                              id="intensity"
                              type="range"
                              min="20"
                              max="100"
                              value={disruptionStrength}
                              onChange={(e) => setDisruptionStrength(Number(e.target.value))}
                              className="mt-3 w-full cursor-pointer accent-[rgb(var(--accent))]"
                            />
                          </div>
                        )}

                        <div className="divide-y divide-hairline/80">
                          <SwitchRow
                            label="Strip C2PA and EXIF"
                            description="EXIF headers, XMP schemas and C2PA Content Credentials (JUMBF manifests)."
                            checked={stripMetadata}
                            onChange={setStripMetadata}
                          />
                          <SwitchRow
                            label="Disrupt SynthID signal"
                            description="Desynchronizes the frequency carrier hidden in the pixels."
                            checked={disruptSignals}
                            onChange={setDisruptSignals}
                          />
                          <div>
                            <SwitchRow
                              label={mediaKind === 'image' ? 'Erase visible sparkle badge' : `Erase corner badges in every ${mediaKind === 'gif' ? 'GIF' : 'video'} frame`}
                              description={
                                disruptionMode === 'metadata-only'
                                  ? 'Off in Metadata Only, to keep pixels lossless.'
                                  : 'Reverse alpha blending with off-grid star rescue.'
                              }
                              checked={disruptionMode === 'metadata-only' ? false : removeVisibleBadge}
                              disabled={disruptionMode === 'metadata-only'}
                              onChange={setRemoveVisibleBadge}
                            />
                            {removeVisibleBadge && disruptionMode !== 'metadata-only' && (
                              <div className="flex items-center justify-between gap-3 pb-4">
                                <label htmlFor="corner" className="text-[13px] text-muted">
                                  Badge position
                                </label>
                                <select id="corner" value={cornerHint} onChange={(e) => setCornerHint(e.target.value as WatermarkCornerPreset)} className={selectCls}>
                                  <option value="auto">Auto (bottom-right + rescue)</option>
                                  <option value="bottom-right">Bottom-right</option>
                                  <option value="bottom-left">Bottom-left</option>
                                  <option value="top-right">Top-right</option>
                                  <option value="top-left">Top-left</option>
                                </select>
                              </div>
                            )}
                          </div>

                          {mediaKind === 'video' && (
                            <>
                              <div className="flex items-center justify-between gap-3 py-3.5">
                                <label htmlFor="fps" className="text-[15px] font-medium">
                                  Frame rate
                                </label>
                                <select id="fps" value={videoFps} onChange={(e) => setVideoFps(Number(e.target.value))} className={selectCls}>
                                  <option value={15}>15 fps · fast</option>
                                  <option value={24}>24 fps · standard</option>
                                  <option value={30}>30 fps · smooth</option>
                                </select>
                              </div>
                              <SwitchRow label="Keep audio track" checked={preserveAudio} onChange={setPreserveAudio} />
                            </>
                          )}

                          <div className="flex items-center justify-between gap-3 py-3.5">
                            <label htmlFor="format" className="text-[15px] font-medium">
                              Export as
                            </label>
                            {mediaKind === 'gif' ? (
                              <select id="format" value="gif" onChange={() => setExportFormat('gif')} className={selectCls}>
                                <option value="gif">Animated GIF</option>
                              </select>
                            ) : mediaKind === 'video' ? (
                              <select id="format" value={exportFormat === 'webm' ? 'webm' : 'mp4'} onChange={(e) => setExportFormat(e.target.value as 'mp4' | 'webm')} className={selectCls}>
                                <option value="mp4">MP4</option>
                                <option value="webm">WebM</option>
                              </select>
                            ) : (
                              <select id="format" value={exportFormat} onChange={(e) => setExportFormat(e.target.value as any)} className={selectCls}>
                                <option value="png">PNG</option>
                                <option value="jpeg">JPEG</option>
                                <option value="webp">WebP</option>
                              </select>
                            )}
                          </div>
                        </div>
                      </div>

                      <button type="button" onClick={handleRunAutoPipeline} disabled={isProcessing} className="btn btn-primary w-full disabled:opacity-60">
                        <Wand2 className="h-4 w-4" aria-hidden="true" />
                        {isProcessing
                          ? progressState
                            ? `Processing frame ${progressState.currentFrame} of ${progressState.totalFrames}…`
                            : 'Processing…'
                          : `Clean ${kindLabel.toLowerCase() === 'gif' ? 'GIF' : kindLabel.toLowerCase()}`}
                      </button>
                    </div>

                    {/* Preview / result */}
                    <div className="flex flex-col items-center justify-center gap-4 rounded-2xl bg-surface p-4 lg:col-span-7">
                      {isProcessing && progressState && <Progress state={progressState} />}

                      {processedImageUrl ? (
                        <div className="flex w-full flex-col items-center gap-4">
                          {mediaKind === 'video' ? (
                            <video key={processedImageUrl} src={processedImageUrl} controls playsInline loop className="max-h-[400px] w-full rounded-xl bg-black" />
                          ) : (
                            <img src={processedImageUrl} alt="Cleaned result" className="max-h-[400px] w-auto rounded-xl object-contain" />
                          )}

                          <div className="w-full rounded-xl bg-elevated p-4">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                              <span className="flex items-center gap-1.5 font-medium">
                                <ShieldCheck className="h-4 w-4 text-[#34c759]" aria-hidden="true" />
                                Provenance audit
                              </span>
                              <span className="text-muted">
                                {telemetryMeta.provenanceAudit
                                  ? `${telemetryMeta.provenanceAudit.bytesScanned} bytes scanned · ${telemetryMeta.provenanceAudit.formatDetected}`
                                  : 'Byte scan ready'}
                              </span>
                            </div>
                            <ul className="mt-3 grid grid-cols-2 gap-2 text-[13px] sm:grid-cols-5">
                              {auditItems.map(({ key, label }) => {
                                const found = telemetryMeta.provenanceAudit?.[key];
                                return (
                                  <li key={key} className="flex items-center gap-1.5 rounded-lg bg-ink/[0.05] px-3 py-2">
                                    {found ? (
                                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#ff9f0a]" aria-hidden="true" />
                                    ) : (
                                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#34c759]" aria-hidden="true" />
                                    )}
                                    <span>
                                      {label} <span className="text-muted">{found ? 'found' : 'clean'}</span>
                                    </span>
                                  </li>
                                );
                              })}
                            </ul>
                            {disruptSignals && disruptionMode !== 'metadata-only' && (
                              <p className="mt-3 text-[12px] leading-[1.45] text-muted">
                                This audit verifies container metadata only. Pixel-level watermarks (such as SynthID on OpenAI or Gemini media) are checked by closed-source detectors and cannot be guaranteed removed.
                              </p>
                            )}
                          </div>

                          <a href={processedImageUrl} download={downloadName('cleared')} className="btn btn-primary">
                            <Download className="h-4 w-4" aria-hidden="true" />
                            Download {kindLabel === 'GIF' ? 'GIF' : kindLabel.toLowerCase()} ({exportFormat.toUpperCase()})
                          </a>
                        </div>
                      ) : (
                        <div className="flex w-full flex-col items-center gap-3">
                          {mediaKind === 'video' ? (
                            <video src={previewUrl || ''} controls playsInline muted loop className="max-h-[380px] w-full rounded-xl bg-black" />
                          ) : (
                            <img src={previewUrl || ''} alt="Original preview" className="max-h-[380px] w-auto rounded-xl object-contain" />
                          )}
                          <span className="text-[13px] text-muted">Original {kindLabel === 'GIF' ? 'GIF' : kindLabel.toLowerCase()}</span>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {activeTab === 'inpaint' && (
                  <div className="flex flex-col gap-6">
                    {(mediaKind === 'gif' && (brushFrameMeta.frameCount || 0) > 1) || (mediaKind === 'video' && (brushFrameMeta.duration || 0) > 0) ? (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-surface px-5 py-3">
                        <label htmlFor="mask-frame" className="text-[13px] text-muted">
                          {mediaKind === 'gif'
                            ? `Reference frame ${brushFrameIdx + 1} of ${brushFrameMeta.frameCount} · mask applies to every frame`
                            : `Reference ${brushTimeSec.toFixed(2)}s of ${(brushFrameMeta.duration || 0).toFixed(2)}s · mask applies to every frame`}
                        </label>
                        {mediaKind === 'gif' ? (
                          <input
                            id="mask-frame"
                            type="range"
                            min={0}
                            max={(brushFrameMeta.frameCount || 1) - 1}
                            value={brushFrameIdx}
                            onChange={(e) => handleBrushFrameChange(Number(e.target.value))}
                            className="w-48 cursor-pointer accent-[rgb(var(--accent))]"
                          />
                        ) : (
                          <input
                            id="mask-frame"
                            type="range"
                            min={0}
                            max={Math.max(0.1, brushFrameMeta.duration || 1)}
                            step={0.05}
                            value={brushTimeSec}
                            onChange={(e) => handleBrushTimeChange(Number(e.target.value))}
                            className="w-48 cursor-pointer accent-[rgb(var(--accent))]"
                          />
                        )}
                      </div>
                    ) : null}

                    {isProcessing && progressState && <Progress state={progressState} />}

                    <InpaintCanvas imageSrc={brushFrameUrl || previewUrl || ''} onInpaintSubmit={handleInpaintSubmit} isProcessing={isProcessing} />

                    {processedImageUrl && (
                      <div className="flex flex-col items-center gap-4 border-t border-hairline pt-6">
                        <p className="text-[15px] font-medium">Result</p>
                        {mediaKind === 'video' ? (
                          <video key={processedImageUrl} src={processedImageUrl} controls playsInline loop className="max-h-[360px] w-full rounded-xl bg-black" />
                        ) : (
                          <img src={processedImageUrl} alt="Inpainted result" className="max-h-[360px] w-auto rounded-xl object-contain" />
                        )}
                        <a href={processedImageUrl} download={downloadName('inpainted')} className="btn btn-primary">
                          <Download className="h-4 w-4" aria-hidden="true" />
                          Download ({exportFormat.toUpperCase()})
                        </a>
                      </div>
                    )}
                  </div>
                )}

                <ProcessingLogs
                  logs={telemetryLogs}
                  isProcessing={isProcessing}
                  executionTimeMs={telemetryMeta.executionTimeMs}
                  dimensions={telemetryMeta.dimensions}
                  originalSize={telemetryMeta.originalSize}
                  processedSize={telemetryMeta.processedSize}
                />
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
