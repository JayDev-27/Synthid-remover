'use client';

import React, { useState, useRef } from 'react';
import { ArrowUp, FileWarning, Lock } from 'lucide-react';

interface ImageDropzoneProps {
  onImageSelected: (file: File) => void;
  disabled?: boolean;
}

const MAX_IMAGE_SIZE_MB = 20;
const MAX_GIF_SIZE_MB = 50;
const MAX_VIDEO_SIZE_MB = 150;

export const ImageDropzone: React.FC<ImageDropzoneProps> = ({ onImageSelected, disabled }) => {
  const [isDragging, setIsDragging] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const validateAndHandleFile = (file: File) => {
    setErrorMessage(null);

    const isGif = file.type === 'image/gif' || /\.gif$/i.test(file.name);
    const isVideo = file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(file.name);
    const isImage = !isGif && (file.type.startsWith('image/') || /\.(jpe?g|png|webp|avif|heic)$/i.test(file.name));

    if (!isImage && !isGif && !isVideo) {
      setErrorMessage('That format isn’t supported. Try JPG, PNG, WebP, AVIF, GIF, MP4, WebM or MOV.');
      return;
    }

    const limitMb = isVideo ? MAX_VIDEO_SIZE_MB : isGif ? MAX_GIF_SIZE_MB : MAX_IMAGE_SIZE_MB;
    if (file.size > limitMb * 1024 * 1024) {
      setErrorMessage(`That file is larger than the ${limitMb} MB limit.`);
      return;
    }

    onImageSelected(file);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!disabled) setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (disabled) return;
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      validateAndHandleFile(e.dataTransfer.files[0]);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      validateAndHandleFile(e.target.files[0]);
      e.target.value = '';
    }
  };

  const open = () => !disabled && fileInputRef.current?.click();

  return (
    <div className="w-full">
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-label="Choose an image, GIF or video to clean"
        aria-disabled={disabled}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={open}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            open();
          }
        }}
        className={`group relative flex min-h-[340px] cursor-pointer flex-col items-center justify-center rounded-[20px] border-2 border-dashed px-6 py-12 text-center transition-all duration-500 ease-apple ${
          isDragging ? 'scale-[1.01] border-accent bg-accent/[0.06]' : 'border-hairline bg-surface hover:border-ink/25'
        } ${disabled ? 'cursor-not-allowed opacity-50' : ''}`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif,image/heic,image/gif,video/mp4,video/webm,video/quicktime,.gif,.mp4,.webm,.mov,.m4v"
          onChange={handleFileChange}
          className="hidden"
          disabled={disabled}
          tabIndex={-1}
        />

        <span
          className={`mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-accent text-white shadow-[0_12px_30px_-8px_rgb(var(--accent)/0.6)] transition-transform duration-500 ease-apple ${
            isDragging ? '-translate-y-1 scale-110' : 'group-hover:-translate-y-1'
          }`}
          aria-hidden="true"
        >
          <ArrowUp className="h-7 w-7" />
        </span>

        <p className="font-display text-[clamp(1.375rem,2.4vw,1.75rem)] font-semibold tracking-[-0.025em]">
          {isDragging ? 'Drop to start' : 'Drop a file, or click to choose'}
        </p>
        <p className="mt-2 max-w-md text-[15px] text-muted">
          Images up to {MAX_IMAGE_SIZE_MB} MB, animated GIFs up to {MAX_GIF_SIZE_MB} MB, and MP4, WebM or MOV video up to {MAX_VIDEO_SIZE_MB} MB.
        </p>

        <p className="mt-6 inline-flex items-center gap-1.5 text-[13px] text-muted">
          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
          Processed in this tab. Never uploaded.
        </p>
      </div>

      {errorMessage && (
        <div role="alert" className="mt-3 flex items-center gap-2 rounded-xl bg-[#ff3b30]/10 px-4 py-3 text-[14px] text-[#d70015] dark:text-[#ff6961]">
          <FileWarning className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}
    </div>
  );
};
