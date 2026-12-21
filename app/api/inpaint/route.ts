import { NextRequest, NextResponse } from 'next/server';
import sharp from 'sharp';
import { applyInpaintMask, stripMetadata, disruptEmbeddedSignals, scanBufferProvenance } from '@/lib/imageProcessor';

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const imageFile = formData.get('image') as File | null;
    const maskFile = formData.get('mask') as File | null;
    const format = (formData.get('format') as 'jpeg' | 'png' | 'webp') || 'png';

    if (!imageFile || !maskFile) {
      return NextResponse.json(
        { error: 'Both original image and binary brush mask are required.' },
        { status: 400 }
      );
    }

    const imageBuffer = Buffer.from(await imageFile.arrayBuffer());
    const maskBuffer = Buffer.from(await maskFile.arrayBuffer());

    const startTime = Date.now();
    const logs: string[] = [];

    logs.push(`[INPAINT] Received image (${(imageBuffer.length / 1024).toFixed(1)} KB) & brush mask`);
    logs.push(`[INPAINT] Analyzing painted region stencil...`);

    // Apply canvas visual inpainting patch
    let inpaintedBuffer = await applyInpaintMask(imageBuffer, maskBuffer);
    logs.push(`[INPAINT] Reconstructed underlying visual details via spatial neighborhood blending.`);

    // Wipe metadata as standard baseline
    inpaintedBuffer = await stripMetadata(inpaintedBuffer, format);
    logs.push(`[SUCCESS] Wiped C2PA Content Credentials & EXIF headers.`);

    // Optional SynthID signal disruption post-inpaint
    inpaintedBuffer = await disruptEmbeddedSignals(inpaintedBuffer, format, 95);
    logs.push(`[SUCCESS] Best-effort frequency disruption completed on final composite.`);

    const outMeta = await sharp(inpaintedBuffer).metadata();
    const provenanceAudit = scanBufferProvenance(inpaintedBuffer);
    logs.push(`[AUDIT] Scanned ${provenanceAudit.bytesScanned} output bytes (${provenanceAudit.formatDetected}): C2PA=${provenanceAudit.c2paFound ? 'FOUND' : 'CLEAN'}, EXIF=${provenanceAudit.exifFound ? 'FOUND' : 'CLEAN'}, XMP=${provenanceAudit.xmpFound ? 'FOUND' : 'CLEAN'}, ICC=${provenanceAudit.iccFound ? 'FOUND' : 'CLEAN'}, IPTC=${provenanceAudit.iptcFound ? 'FOUND' : 'CLEAN'}`);

    const executionTimeMs = Date.now() - startTime;
    const mimeType = format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
    const base64Image = `data:${mimeType};base64,${inpaintedBuffer.toString('base64')}`;

    return NextResponse.json({
      success: true,
      filename: imageFile.name,
      format,
      base64Image,
      telemetry: {
        originalSize: imageBuffer.length,
        processedSize: inpaintedBuffer.length,
        dimensions: { width: outMeta.width || 0, height: outMeta.height || 0 },
        provenanceAudit,
        executionTimeMs,
        logs,
      },
    });
  } catch (error: any) {
    console.error('Inpaint Error:', error);
    return NextResponse.json(
      { error: error?.message || 'Failed to execute visual inpainting.' },
      { status: 500 }
    );
  }
}
