#!/usr/bin/env node

// cli/index.ts
import fs from "fs";
import path from "path";
import os from "os";

// lib/imageProcessor.ts
import sharp from "sharp";

// lib/provenanceScanner.ts
function readUInt32BE(bytes, offset) {
  return (bytes[offset] << 24 >>> 0) + (bytes[offset + 1] << 16) + (bytes[offset + 2] << 8) + bytes[offset + 3] >>> 0;
}
function readUInt32LE(bytes, offset) {
  return (bytes[offset] | bytes[offset + 1] << 8 | bytes[offset + 2] << 16 | bytes[offset + 3] << 24 >>> 0) >>> 0;
}
function readUInt16BE(bytes, offset) {
  return bytes[offset] << 8 | bytes[offset + 1];
}
function readAsciiSlice(bytes, start, maxLen) {
  const end = Math.min(bytes.length, start + maxLen);
  let out = "";
  for (let i = start; i < end; i++) {
    const c = bytes[i];
    out += c >= 9 && c <= 126 ? String.fromCharCode(c) : " ";
  }
  return out;
}
function scanTextSignatures(text, flags) {
  if (/c2pa|contentcredentials|jumb/i.test(text)) flags.c2pa = true;
  if (/xmp|ns\.adobe/i.test(text)) flags.xmp = true;
  if (/exif/i.test(text)) flags.exif = true;
  if (/iptc/i.test(text)) flags.iptc = true;
}
function scanUint8ArrayProvenance(bytes) {
  const flags = {
    c2pa: false,
    exif: false,
    xmp: false,
    icc: false,
    iptc: false
  };
  let format = "unknown";
  if (bytes.length >= 8 && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) {
    format = "PNG";
    let offset = 8;
    while (offset + 8 <= bytes.length) {
      const length = readUInt32BE(bytes, offset);
      const type = String.fromCharCode(
        bytes[offset + 4],
        bytes[offset + 5],
        bytes[offset + 6],
        bytes[offset + 7]
      );
      if (type === "caBX") flags.c2pa = true;
      if (type === "eXIf") flags.exif = true;
      if (type === "iCCP") flags.icc = true;
      if (type === "iTXt" || type === "tEXt" || type === "zTXt") {
        const text = readAsciiSlice(bytes, offset + 8, Math.min(length, 160));
        scanTextSignatures(text, flags);
      }
      if (offset + 12 + length <= offset) break;
      offset += 12 + length;
    }
  } else if (bytes.length >= 2 && bytes[0] === 255 && bytes[1] === 216) {
    format = "JPEG";
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 255) break;
      const marker = bytes[offset + 1];
      if (marker === 218 || marker === 217) break;
      const len = readUInt16BE(bytes, offset + 2);
      if (len < 2) break;
      if (marker === 225) {
        const payload = readAsciiSlice(bytes, offset + 4, Math.min(len - 2, 48));
        if (payload.startsWith("Exif")) flags.exif = true;
        if (payload.includes("ns.adobe.com") || payload.includes("XMP")) flags.xmp = true;
      }
      if (marker === 226) flags.icc = true;
      if (marker === 237) flags.iptc = true;
      if (marker === 235) flags.c2pa = true;
      offset += 2 + len;
    }
  } else if (bytes.length >= 12 && readAsciiSlice(bytes, 0, 4) === "RIFF" && readAsciiSlice(bytes, 8, 4) === "WEBP") {
    format = "WEBP";
    let offset = 12;
    while (offset + 8 <= bytes.length) {
      const chunkId = String.fromCharCode(
        bytes[offset],
        bytes[offset + 1],
        bytes[offset + 2],
        bytes[offset + 3]
      );
      const chunkLen = readUInt32LE(bytes, offset + 4);
      if (chunkId === "EXIF") flags.exif = true;
      if (chunkId === "XMP ") flags.xmp = true;
      if (chunkId === "ICCP") flags.icc = true;
      offset += 8 + chunkLen + chunkLen % 2;
    }
  } else if (bytes.length >= 13 && bytes[0] === 71 && bytes[1] === 73 && bytes[2] === 70 && bytes[3] === 56) {
    format = "GIF";
    const packed = bytes[10];
    let offset = 13;
    if (packed & 128) {
      const gctSize = 3 * (1 << (packed & 7) + 1);
      offset += gctSize;
    }
    while (offset < bytes.length) {
      const blockId = bytes[offset++];
      if (blockId === 59) break;
      if (blockId === 44) {
        if (offset + 9 > bytes.length) break;
        const lctPacked = bytes[offset + 8];
        offset += 9;
        if (lctPacked & 128) {
          offset += 3 * (1 << (lctPacked & 7) + 1);
        }
        if (offset >= bytes.length) break;
        offset++;
        while (offset < bytes.length) {
          const subLen = bytes[offset++];
          if (subLen === 0) break;
          offset += subLen;
        }
      } else if (blockId === 33) {
        if (offset >= bytes.length) break;
        const extLabel = bytes[offset++];
        if (extLabel === 254) {
          let commentText = "";
          while (offset < bytes.length) {
            const subLen = bytes[offset++];
            if (subLen === 0) break;
            commentText += readAsciiSlice(bytes, offset, Math.min(subLen, 200));
            offset += subLen;
          }
          if (commentText.trim().length > 0) {
            flags.exif = true;
            scanTextSignatures(commentText, flags);
          }
        } else if (extLabel === 255) {
          if (offset >= bytes.length) break;
          const appBlockLen = bytes[offset++];
          const appId = readAsciiSlice(bytes, offset, appBlockLen);
          offset += appBlockLen;
          let appPayload = "";
          while (offset < bytes.length) {
            const subLen = bytes[offset++];
            if (subLen === 0) break;
            if (appPayload.length < 512) {
              appPayload += readAsciiSlice(bytes, offset, Math.min(subLen, 256));
            }
            offset += subLen;
          }
          const combined = `${appId} ${appPayload}`;
          if (!/^NETSCAPE2\.0|^ANIMEXTS1\.0/i.test(appId)) {
            if (/xmp dataxmp|ns\.adobe/i.test(combined)) flags.xmp = true;
            if (/c2pa|contentcredentials|jumb/i.test(combined)) flags.c2pa = true;
            if (/icc/i.test(combined)) flags.icc = true;
            if (/exif/i.test(combined)) flags.exif = true;
          }
        } else {
          while (offset < bytes.length) {
            const subLen = bytes[offset++];
            if (subLen === 0) break;
            offset += subLen;
          }
        }
      } else {
        break;
      }
    }
  } else if (bytes.length >= 12 && readAsciiSlice(bytes, 4, 4) === "ftyp") {
    const brand = readAsciiSlice(bytes, 8, 4).toLowerCase();
    format = brand.startsWith("qt") ? "MOV" : "MP4";
    const scanIsoBoxes = (start, end, depth) => {
      if (depth > 4) return;
      let offset = start;
      while (offset + 8 <= end) {
        let size = readUInt32BE(bytes, offset);
        const type = String.fromCharCode(
          bytes[offset + 4],
          bytes[offset + 5],
          bytes[offset + 6],
          bytes[offset + 7]
        );
        let headerSize = 8;
        if (size === 1) {
          if (offset + 16 > end) break;
          const hi = readUInt32BE(bytes, offset + 8);
          const lo = readUInt32BE(bytes, offset + 12);
          size = hi * 4294967296 + lo;
          headerSize = 16;
        } else if (size === 0) {
          size = end - offset;
        }
        if (size < headerSize || offset + size > end) break;
        if (type === "jumb" || type === "c2pa") {
          flags.c2pa = true;
        } else if (type === "uuid" && size >= 24) {
          const u0 = readUInt32BE(bytes, offset + 8);
          const u1 = readUInt32BE(bytes, offset + 12);
          if (u0 === 3640574934 && u1 === 453920828) {
            flags.c2pa = true;
          } else if (u0 === 3195719627 && u1 === 2544452328) {
            flags.xmp = true;
          } else {
            scanTextSignatures(readAsciiSlice(bytes, offset + 8, Math.min(size - 8, 512)), flags);
          }
        } else if (type === "XMP_" || type === "xmp ") {
          flags.xmp = true;
        } else if (type === "Exif" || type === "exif") {
          flags.exif = true;
        } else if (type === "udta" || type === "meta") {
          const innerStart = type === "meta" ? offset + 12 : offset + headerSize;
          const ascii = readAsciiSlice(bytes, offset + headerSize, Math.min(size - headerSize, 2048));
          scanTextSignatures(ascii, flags);
          if (/©swr|©too|©mak|©mod|com\.apple|google/i.test(ascii)) {
            flags.exif = true;
          }
          if (innerStart < offset + size) {
            scanIsoBoxes(innerStart, offset + size, depth + 1);
          }
        } else if (type === "moov") {
          scanIsoBoxes(offset + headerSize, offset + size, depth + 1);
        }
        offset += size;
      }
    };
    scanIsoBoxes(0, bytes.length, 0);
  } else if (bytes.length >= 16 && bytes[0] === 26 && bytes[1] === 69 && bytes[2] === 223 && bytes[3] === 163) {
    format = "WEBM";
    const headSlice = readAsciiSlice(bytes, 0, Math.min(bytes.length, 4096));
    const tailStart = Math.max(0, bytes.length - 8192);
    const tailSlice = bytes.length > 4096 ? readAsciiSlice(bytes, tailStart, bytes.length - tailStart) : "";
    const combined = `${headSlice} ${tailSlice}`;
    scanTextSignatures(combined, flags);
  }
  return {
    c2paFound: flags.c2pa,
    exifFound: flags.exif,
    xmpFound: flags.xmp,
    iccFound: flags.icc,
    iptcFound: flags.iptc,
    clean: !flags.c2pa && !flags.exif && !flags.xmp && !flags.icc && !flags.iptc,
    bytesScanned: bytes.length,
    formatDetected: format
  };
}

// lib/pixelPipeline.ts
var cachedRemoverSync = null;
var cachedAlphaMaps = {};
function resampleAlphaMap(src, srcSize, dstSize, shiftX = 0, shiftY = 0) {
  if (srcSize === dstSize && shiftX === 0 && shiftY === 0) return src;
  const out = new Float32Array(dstSize * dstSize);
  const denom = Math.max(1, dstSize - 1);
  for (let y = 0; y < dstSize; y++) {
    const sy = (y + shiftY) * (srcSize - 1) / denom;
    const y0 = Math.max(0, Math.min(srcSize - 1, Math.floor(sy)));
    const y1 = Math.min(srcSize - 1, y0 + 1);
    const wy = Math.max(0, Math.min(1, sy - y0));
    for (let x = 0; x < dstSize; x++) {
      const sx = (x + shiftX) * (srcSize - 1) / denom;
      const x0 = Math.max(0, Math.min(srcSize - 1, Math.floor(sx)));
      const x1 = Math.min(srcSize - 1, x0 + 1);
      const wx = Math.max(0, Math.min(1, sx - x0));
      out[y * dstSize + x] = src[y0 * srcSize + x0] * (1 - wx) * (1 - wy) + src[y0 * srcSize + x1] * wx * (1 - wy) + src[y1 * srcSize + x0] * (1 - wx) * wy + src[y1 * srcSize + x1] * wx * wy;
    }
  }
  return out;
}
async function loadGeminiWatermarkRemoverSync() {
  if (cachedRemoverSync && cachedAlphaMaps[24]) return cachedRemoverSync;
  try {
    const mod = await import("@pilio/gemini-watermark-remover/image-data");
    if (typeof mod.removeWatermarkFromImageDataSync === "function") {
      cachedRemoverSync = mod.removeWatermarkFromImageDataSync;
    }
    if (typeof mod.createWatermarkEngine === "function" && !cachedAlphaMaps[24]) {
      const engine = await mod.createWatermarkEngine();
      cachedAlphaMaps[24] = await engine.getAlphaMap(24);
      cachedAlphaMaps[48] = await engine.getAlphaMap(48);
    }
  } catch {
  }
  return cachedRemoverSync;
}
function buildSparkleTemplate(size) {
  const template = new Float32Array(size * size);
  const half = (size - 1) / 2;
  const radius = half * 0.92;
  for (let y = 0; y < size; y++) {
    const dy = (y - half) / radius;
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / radius;
      const norm = Math.pow(Math.abs(dx), 0.62) + Math.pow(Math.abs(dy), 0.62);
      if (norm <= 1) {
        const edgeFade = Math.min(1, Math.max(0, (1 - norm) * 4.5));
        const coreBoost = norm < 0.45 ? 1 : 0.78 + 0.22 * edgeFade;
        template[y * size + x] = Math.min(1, edgeFade * coreBoost);
      }
    }
  }
  return template;
}
var TEMPLATE_CACHE = /* @__PURE__ */ new Map();
function getSparkleTemplateEntry(size, sx = 0, sy = 0) {
  const key = `${size}:${sx.toFixed(1)}:${sy.toFixed(1)}`;
  let entry = TEMPLATE_CACHE.get(key);
  if (!entry) {
    let tpl;
    if (size === 24 && cachedAlphaMaps[24] && sx === 0 && sy === 0) {
      tpl = cachedAlphaMaps[24];
    } else if (size === 48 && cachedAlphaMaps[48] && sx === 0 && sy === 0) {
      tpl = cachedAlphaMaps[48];
    } else if (cachedAlphaMaps[48]) {
      tpl = resampleAlphaMap(cachedAlphaMaps[48], 48, size, sx, sy);
    } else {
      tpl = buildSparkleTemplate(size);
    }
    const gx = new Float32Array(size * size);
    const gy = new Float32Array(size * size);
    let norm = 0;
    for (let y = 1; y < size - 1; y++) {
      for (let x = 1; x < size - 1; x++) {
        const i = y * size + x;
        gx[i] = (tpl[i + 1] - tpl[i - 1]) * 0.5;
        gy[i] = (tpl[i + size] - tpl[(y - 1) * size + x]) * 0.5;
        norm += gx[i] * gx[i] + gy[i] * gy[i];
      }
    }
    entry = { tpl, gx, gy, norm: Math.sqrt(norm) };
    TEMPLATE_CACHE.set(key, entry);
  }
  return entry;
}
function getRoiLumaAt(roiLum, roiW, rx, ry) {
  return roiLum[ry * roiW + rx];
}
function hasRadialStarPeak(roiLum, roiW, rx0, ry0, size) {
  const half = size >> 1;
  const cx = rx0 + half;
  const cy = ry0 + half;
  const armR = Math.max(4, Math.round(size * 0.25));
  const diagR = Math.max(3, Math.round(size * 0.2));
  const c = getRoiLumaAt(roiLum, roiW, cx, cy);
  const armN = getRoiLumaAt(roiLum, roiW, cx, cy - armR);
  const armS = getRoiLumaAt(roiLum, roiW, cx, cy + armR);
  const armW = getRoiLumaAt(roiLum, roiW, cx - armR, cy);
  const armE = getRoiLumaAt(roiLum, roiW, cx + armR, cy);
  const dNW = getRoiLumaAt(roiLum, roiW, cx - diagR, cy - diagR);
  const dNE = getRoiLumaAt(roiLum, roiW, cx + diagR, cy - diagR);
  const dSW = getRoiLumaAt(roiLum, roiW, cx - diagR, cy + diagR);
  const dSE = getRoiLumaAt(roiLum, roiW, cx + diagR, cy + diagR);
  let ridges = 0;
  if (armN > dNW + 12 && armN > dNE + 12) ridges++;
  if (armS > dSW + 12 && armS > dSE + 12) ridges++;
  if (armW > dNW + 12 && armW > dSW + 12) ridges++;
  if (armE > dNE + 12 && armE > dSE + 12) ridges++;
  const centerPopCount = (c - dNW > 25 ? 1 : 0) + (c - dNE > 25 ? 1 : 0) + (c - dSW > 25 ? 1 : 0) + (c - dSE > 25 ? 1 : 0);
  return ridges >= 2 || ridges >= 1 && centerPopCount >= 3;
}
function evaluateSparkleCandidateSafety(rgba, width, x0, y0, size, tpl, gxT, gyT, normT, beforeScore) {
  const lum = new Float32Array(size * size);
  let outerSum = 0;
  let outerMin = 255;
  let outerCount = 0;
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      const p = ((y0 + dy) * width + (x0 + dx)) * 4;
      const l = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
      lum[dy * size + dx] = l;
      if (tpl[dy * size + dx] < 0.02) {
        outerSum += l;
        if (l < outerMin) outerMin = l;
        outerCount++;
      }
    }
  }
  const outerMean = outerSum / Math.max(1, outerCount);
  let tplMax = 0.25;
  for (let i = 0; i < tpl.length; i++) if (tpl[i] > tplMax) tplMax = tpl[i];
  const evalTrial = (gain) => {
    const u = new Float32Array(size * size);
    let coreSum = 0;
    let coreMin = 255;
    let coreCount = 0;
    for (let i = 0; i < size * size; i++) {
      const a = Math.min(0.86, tpl[i] * gain);
      const val = a >= 0.015 ? Math.min(255, Math.max(0, (lum[i] - a * 255) / (1 - a))) : lum[i];
      u[i] = val;
      if (tpl[i] >= 0.35) {
        coreSum += val;
        if (val < coreMin) coreMin = val;
        coreCount++;
      }
    }
    let dot = 0;
    let normU = 0;
    let dotMild = 0;
    let normMild = 0;
    for (let y = 1; y < size - 1; y++) {
      for (let x = 1; x < size - 1; x++) {
        const i = y * size + x;
        const gx = (u[i + 1] - u[i - 1]) * 0.5;
        const gy = (u[i + size] - u[i - size]) * 0.5;
        const magSq = gx * gx + gy * gy;
        const prod = gx * gxT[i] + gy * gyT[i];
        dot += prod;
        normU += magSq;
        if (magSq < 1225) {
          dotMild += prod;
          normMild += magSq;
        }
      }
    }
    const afterScore = dot / (Math.sqrt(normU) * normT + 1e-6);
    const mildScore = normMild > 150 ? dotMild / (Math.sqrt(normMild) * normT + 1e-6) : afterScore;
    const coreMean = coreSum / Math.max(1, coreCount);
    return { afterScore, mildScore, coreMean, coreMin };
  };
  let bestGain = Math.min(0.86, 0.34 / tplMax);
  let bestAbsAfter = Infinity;
  let bestTrial = evalTrial(bestGain);
  for (const g of [0.48, 0.56, 0.64, 0.72, 0.78, 0.84]) {
    const res = evalTrial(g);
    const absScore = Math.abs(res.mildScore);
    const createsDarkPit = outerMean >= 32 && res.coreMin < outerMin - 48 && res.coreMean < outerMean * 0.55;
    if (!createsDarkPit && absScore < bestAbsAfter) {
      bestAbsAfter = absScore;
      bestGain = g;
      bestTrial = res;
    }
  }
  const darkPitBlocked = outerMean >= 32 && bestTrial.coreMin < outerMin - 50 && bestTrial.coreMean < outerMean * 0.54;
  const gradientDropped = bestTrial.afterScore < beforeScore * 0.65 || beforeScore >= 0.5;
  return {
    valid: !darkPitBlocked && gradientDropped,
    gain: bestGain,
    afterScore: bestTrial.afterScore
  };
}
function unblendSparkleBox(rgba, width, x0, y0, size, gainOverride, sx = 0, sy = 0) {
  const { tpl } = getSparkleTemplateEntry(size, sx, sy);
  let tplMax = 0.25;
  for (let i = 0; i < tpl.length; i++) {
    if (tpl[i] > tplMax) tplMax = tpl[i];
  }
  const gain = gainOverride ?? Math.min(0.92, 0.42 / tplMax);
  for (let dy = 0; dy < size; dy++) {
    const rowOff = (y0 + dy) * width;
    for (let dx = 0; dx < size; dx++) {
      const a = Math.min(0.88, tpl[dy * size + dx] * gain);
      if (a < 0.03) continue;
      const p = (rowOff + x0 + dx) * 4;
      const invA = 1 / (1 - a);
      for (let c = 0; c < 3; c++) {
        rgba[p + c] = Math.min(255, Math.max(0, Math.round((rgba[p + c] - a * 255) * invA)));
      }
    }
  }
}
function healSparkleAnisotropicHarmonic(rgba, width, height, x0, y0, size, gain = 0.62, sx = 0, sy = 0) {
  const { tpl } = getSparkleTemplateEntry(size, sx, sy);
  const P = size + 4;
  const solveMask = new Uint8Array(P * P);
  for (let py = 2; py < P - 2; py++) {
    for (let px = 2; px < P - 2; px++) {
      const tv = tpl[(py - 2) * size + (px - 2)];
      if (tv >= 0.035) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (Math.abs(dx) + Math.abs(dy) <= 1 || tv >= 0.1) {
              solveMask[(py + dy) * P + (px + dx)] = 1;
            }
          }
        }
      }
    }
  }
  const act = [];
  for (let py = 1; py < P - 1; py++) {
    for (let px = 1; px < P - 1; px++) {
      if (solveMask[py * P + px]) act.push(py * P + px);
    }
  }
  if (act.length === 0) return;
  const dist = new Int16Array(P * P).fill(-1);
  const q = [];
  for (let py = 0; py < P; py++) {
    for (let px = 0; px < P; px++) {
      if (!solveMask[py * P + px]) {
        dist[py * P + px] = 0;
        q.push(py * P + px);
      }
    }
  }
  for (let head = 0; head < q.length; head++) {
    const idx = q[head];
    const d = dist[idx];
    const py = Math.floor(idx / P);
    const px = idx % P;
    const neighbors = [
      py > 0 ? (py - 1) * P + px : -1,
      py + 1 < P ? (py + 1) * P + px : -1,
      px > 0 ? py * P + (px - 1) : -1,
      px + 1 < P ? py * P + (px + 1) : -1
    ];
    for (const nIdx of neighbors) {
      if (nIdx >= 0 && dist[nIdx] === -1) {
        dist[nIdx] = d + 1;
        q.push(nIdx);
      }
    }
  }
  const harm = new Float32Array(P * P * 3);
  for (let py = 0; py < P; py++) {
    const gy = Math.max(0, Math.min(height - 1, y0 + py - 2));
    for (let px = 0; px < P; px++) {
      const gx = Math.max(0, Math.min(width - 1, x0 + px - 2));
      const p = (gy * width + gx) * 4;
      const gi = (py * P + px) * 3;
      harm[gi] = rgba[p];
      harm[gi + 1] = rgba[p + 1];
      harm[gi + 2] = rgba[p + 2];
    }
  }
  let sumGx2 = 0;
  let sumGy2 = 0;
  for (let py = 1; py < P - 1; py++) {
    for (let px = 1; px < P - 1; px++) {
      if (solveMask[py * P + px]) continue;
      const dx = harm[(py * P + px + 1) * 3] - harm[(py * P + px - 1) * 3];
      const dy = harm[((py + 1) * P + px) * 3] - harm[((py - 1) * P + px) * 3];
      sumGx2 += dx * dx;
      sumGy2 += dy * dy;
    }
  }
  const ratio = sumGy2 / Math.max(1, sumGx2 + sumGy2);
  const wH = 0.22 + ratio * 0.22;
  const wV = 0.5 - wH;
  for (const idx of act) {
    const py = Math.floor(idx / P);
    const px = idx % P;
    let lx = px;
    while (lx > 0 && solveMask[py * P + lx]) lx--;
    let rx = px;
    while (rx < P - 1 && solveMask[py * P + rx]) rx++;
    const t = (px - lx) / Math.max(1, rx - lx);
    const lgi = (py * P + lx) * 3;
    const rgi = (py * P + rx) * 3;
    const gi = idx * 3;
    for (let c = 0; c < 3; c++) harm[gi + c] = harm[lgi + c] * (1 - t) + harm[rgi + c] * t;
  }
  const omega = 1.55;
  for (let it = 0; it < 90; it++) {
    for (let k = 0; k < act.length; k++) {
      const idx = act[k];
      const gi = idx * 3;
      const uU = (idx - P) * 3;
      const uD = (idx + P) * 3;
      const uL = (idx - 1) * 3;
      const uR = (idx + 1) * 3;
      for (let c = 0; c < 3; c++) {
        const tgt = wV * (harm[uU + c] + harm[uD + c]) + wH * (harm[uL + c] + harm[uR + c]);
        harm[gi + c] += omega * (tgt - harm[gi + c]);
      }
    }
  }
  const unb = new Float32Array(P * P * 3);
  for (const idx of act) {
    if (dist[idx] < 3) continue;
    const py = Math.floor(idx / P);
    const px = idx % P;
    const tx = px - 2;
    const ty = py - 2;
    if (tx < 0 || tx >= size || ty < 0 || ty >= size) continue;
    const tv = tpl[ty * size + tx];
    const gx = Math.max(0, Math.min(width - 1, x0 + tx));
    const gy = Math.max(0, Math.min(height - 1, y0 + ty));
    const p = (gy * width + gx) * 4;
    const gi = idx * 3;
    const a = Math.min(0.84, tv * gain);
    const inv = 1 / Math.max(0.05, 1 - a);
    for (let c = 0; c < 3; c++) {
      unb[gi + c] = Math.min(255, Math.max(0, (rgba[p + c] - a * 255) * inv));
    }
  }
  const unbLP = new Float32Array(P * P * 3);
  for (const idx of act) {
    if (dist[idx] < 4) continue;
    const py = Math.floor(idx / P);
    const px = idx % P;
    let rs = 0;
    let gs = 0;
    let bs = 0;
    let ws = 0;
    for (let dy = -3; dy <= 3; dy++) {
      const ny = py + dy;
      if (ny < 0 || ny >= P) continue;
      for (let dx = -3; dx <= 3; dx++) {
        const nx = px + dx;
        if (nx < 0 || nx >= P || dist[ny * P + nx] < 3) continue;
        const wt = Math.exp(-(dx * dx + dy * dy) / 5);
        const ni = (ny * P + nx) * 3;
        rs += unb[ni] * wt;
        gs += unb[ni + 1] * wt;
        bs += unb[ni + 2] * wt;
        ws += wt;
      }
    }
    if (ws > 0) {
      const gi = idx * 3;
      unbLP[gi] = rs / ws;
      unbLP[gi + 1] = gs / ws;
      unbLP[gi + 2] = bs / ws;
    }
  }
  for (const idx of act) {
    const py = Math.floor(idx / P);
    const px = idx % P;
    const gx = x0 + px - 2;
    const gy = y0 + py - 2;
    if (gx < 0 || gx >= width || gy < 0 || gy >= height) continue;
    const d = dist[idx];
    const t = d < 4 ? 0 : Math.min(1, (d - 3) / 4);
    const taper = t * t * (3 - 2 * t);
    const p = (gy * width + gx) * 4;
    const gi = idx * 3;
    let hfLum = 0;
    if (taper > 0) {
      const hfR = unb[gi] - unbLP[gi];
      const hfG = unb[gi + 1] - unbLP[gi + 1];
      const hfB = unb[gi + 2] - unbLP[gi + 2];
      hfLum = (0.299 * hfR + 0.587 * hfG + 0.114 * hfB) * taper;
    }
    for (let c = 0; c < 3; c++) {
      rgba[p + c] = Math.min(255, Math.max(0, Math.round(harm[gi + c] + hfLum)));
    }
  }
}
function scoreSparkleAtBox(rgba, width, height, x0, y0, size, gxT, gyT, normT) {
  if (x0 < 1 || y0 < 1 || x0 + size + 1 >= width || y0 + size + 1 >= height) return -1;
  let dot = 0;
  let normI = 0;
  for (let dy = 1; dy < size - 1; dy++) {
    const rowY = y0 + dy;
    const tOff = dy * size;
    for (let dx = 1; dx < size - 1; dx++) {
      const colX = x0 + dx;
      const pL = (rowY * width + colX - 1) * 4;
      const pR = (rowY * width + colX + 1) * 4;
      const pU = ((rowY - 1) * width + colX) * 4;
      const pD = ((rowY + 1) * width + colX) * 4;
      const gx = (0.299 * (rgba[pR] - rgba[pL]) + 0.587 * (rgba[pR + 1] - rgba[pL + 1]) + 0.114 * (rgba[pR + 2] - rgba[pL + 2])) * 0.5;
      const gy = (0.299 * (rgba[pD] - rgba[pU]) + 0.587 * (rgba[pD + 1] - rgba[pU + 1]) + 0.114 * (rgba[pD + 2] - rgba[pU + 2])) * 0.5;
      dot += gx * gxT[tOff + dx] + gy * gyT[tOff + dx];
      normI += gx * gx + gy * gy;
    }
  }
  if (normI <= 800) return -1;
  return dot / (Math.sqrt(normI) * normT + 1e-6);
}
function rescueOffGridSparkle(rgba, width, height, options) {
  if (width < 40 || height < 40) return null;
  const roiW = Math.min(width, options?.roiWidth ?? Math.max(180, Math.round(width * 0.36)));
  const roiH = Math.min(height, options?.roiHeight ?? Math.max(160, Math.round(height * 0.32)));
  const roiX = Math.max(0, width - roiW);
  const roiY = Math.max(0, height - roiH);
  if (roiW < 28 || roiH < 28) return null;
  const roiLum = new Float32Array(roiW * roiH);
  for (let ry = 0; ry < roiH; ry++) {
    const rowP = (roiY + ry) * width * 4;
    const dstOff = ry * roiW;
    for (let rx = 0; rx < roiW; rx++) {
      const p = rowP + (roiX + rx) * 4;
      roiLum[dstOff + rx] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
    }
  }
  const roiGx = new Float32Array(roiW * roiH);
  const roiGy = new Float32Array(roiW * roiH);
  const roiMagSq = new Float32Array(roiW * roiH);
  for (let ry = 1; ry < roiH - 1; ry++) {
    const rOff = ry * roiW;
    for (let rx = 1; rx < roiW - 1; rx++) {
      const idx = rOff + rx;
      const gx = (roiLum[idx + 1] - roiLum[idx - 1]) * 0.5;
      const gy = (roiLum[idx + roiW] - roiLum[idx - roiW]) * 0.5;
      roiGx[idx] = gx;
      roiGy[idx] = gy;
      roiMagSq[idx] = gx * gx + gy * gy;
    }
  }
  const sizes = [24, 32, 36, 40, 44, 48, 56];
  const minScore = options?.minScore ?? 0.32;
  let best = null;
  for (const size of sizes) {
    if (size + 6 > roiW || size + 6 > roiH) continue;
    const { gx: gxT, gy: gyT, norm: normT } = getSparkleTemplateEntry(size, 0, 0);
    if (normT <= 1e-6) continue;
    const maxRx = roiW - size - 2;
    const maxRy = roiH - size - 2;
    for (let ry0 = 1; ry0 <= maxRy; ry0++) {
      for (let rx0 = 1; rx0 <= maxRx; rx0++) {
        if (!hasRadialStarPeak(roiLum, roiW, rx0, ry0, size)) continue;
        let dot = 0;
        let normI = 0;
        for (let dy = 1; dy < size - 1; dy++) {
          const roiRow = (ry0 + dy) * roiW + rx0;
          const tplRow = dy * size;
          for (let dx = 1; dx < size - 1; dx++) {
            const rIdx = roiRow + dx;
            const tIdx = tplRow + dx;
            dot += roiGx[rIdx] * gxT[tIdx] + roiGy[rIdx] * gyT[tIdx];
            normI += roiMagSq[rIdx];
          }
        }
        if (normI <= 800) continue;
        const score = dot / (Math.sqrt(normI) * normT);
        if (score >= minScore && (!best || score > best.score)) {
          best = { score, x: roiX + rx0, y: roiY + ry0, size };
        }
      }
    }
  }
  if (!best) return null;
  let bestSx = 0;
  let bestSy = 0;
  let bestScore = best.score;
  for (const sx of [-0.4, 0, 0.4]) {
    for (const sy of [-0.4, 0, 0.4]) {
      if (sx === 0 && sy === 0) continue;
      const ent = getSparkleTemplateEntry(best.size, sx, sy);
      const sc = scoreSparkleAtBox(rgba, width, height, best.x, best.y, best.size, ent.gx, ent.gy, ent.norm);
      if (sc > bestScore + 0.01) {
        bestScore = sc;
        bestSx = sx;
        bestSy = sy;
      }
    }
  }
  const finalEntry = getSparkleTemplateEntry(best.size, bestSx, bestSy);
  const safety = evaluateSparkleCandidateSafety(
    rgba,
    width,
    best.x,
    best.y,
    best.size,
    finalEntry.tpl,
    finalEntry.gx,
    finalEntry.gy,
    finalEntry.norm,
    bestScore
  );
  if (!safety.valid) return null;
  const isOffGridScale = best.size !== 24 && best.size !== 48;
  const useHarmonicHeal = Boolean(options?.preferHarmonicHeal || isOffGridScale);
  if (useHarmonicHeal) {
    healSparkleAnisotropicHarmonic(
      rgba,
      width,
      height,
      best.x,
      best.y,
      best.size,
      Math.min(0.7, Math.max(0.56, safety.gain)),
      bestSx,
      bestSy
    );
  } else {
    unblendSparkleBox(rgba, width, best.x, best.y, best.size, safety.gain, bestSx, bestSy);
  }
  return {
    x: best.x,
    y: best.y,
    size: best.size,
    gain: Number(safety.gain.toFixed(2)),
    sx: bestSx,
    sy: bestSy,
    vx: 0,
    vy: 0,
    useHarmonicHeal
  };
}
function transformCornerToBottomRight(rgba, width, height, corner) {
  const out = new Uint8ClampedArray(rgba.length);
  const flipX = corner === "bottom-left" || corner === "top-left";
  const flipY = corner === "top-right" || corner === "top-left";
  for (let y = 0; y < height; y++) {
    const dstY = flipY ? height - 1 - y : y;
    for (let x = 0; x < width; x++) {
      const dstX = flipX ? width - 1 - x : x;
      const srcP = (y * width + x) * 4;
      const dstP = (dstY * width + dstX) * 4;
      out[dstP] = rgba[srcP];
      out[dstP + 1] = rgba[srcP + 1];
      out[dstP + 2] = rgba[srcP + 2];
      out[dstP + 3] = rgba[srcP + 3];
    }
  }
  return out;
}
function eraseGeminiSparklePixelData(rgba, width, height, options) {
  const cornerHint = options?.cornerHint || "auto";
  const needsOrient = cornerHint !== "auto" && cornerHint !== "bottom-right";
  const workRgba = needsOrient ? transformCornerToBottomRight(rgba, width, height, cornerHint) : rgba;
  const removeFn = options?.removerSyncFn ?? cachedRemoverSync;
  let applied = false;
  let decisionTier = null;
  let alphaGain;
  let rescueMatch = null;
  let lockBox = null;
  const snapshotCopy = new Uint8ClampedArray(workRgba);
  if (options?.preferHarmonicHeal) {
    rescueMatch = rescueOffGridSparkle(workRgba, width, height, {
      preferHarmonicHeal: true,
      minScore: 0.42,
      roiWidth: options.roiWidth,
      roiHeight: options.roiHeight
    });
    if (rescueMatch) {
      applied = true;
      decisionTier = "video-star-harmonic";
      alphaGain = rescueMatch.gain;
      lockBox = rescueMatch;
    }
  }
  if (!rescueMatch) {
    try {
      const result = removeFn ? removeFn(
        { width, height, data: workRgba },
        {
          adaptiveMode: "always",
          aggressiveLocatedFallback: true,
          locatedAggressiveRemoval: true
        }
      ) : null;
      if (result?.imageData?.data) {
        workRgba.set(result.imageData.data);
        applied = Boolean(result.meta?.applied ?? true);
        decisionTier = result.meta?.decisionTier ?? "auto";
        alphaGain = result.meta?.alphaGain;
        const pos = result.meta?.position;
        if (applied && pos && typeof pos.x === "number" && typeof pos.y === "number" && pos.width > 0) {
          const gainVal = typeof alphaGain === "number" ? alphaGain : 0.8;
          lockBox = { x: pos.x, y: pos.y, size: pos.width, gain: gainVal, vx: 0, vy: 0 };
        }
      }
      const selDebug = result?.meta?.selectionDebug;
      const origGradScore = result?.meta?.detection?.originalGradientScore ?? 1;
      const isConfirmed = Boolean(result?.meta?.presenceConfirmed);
      const pilioLowConfidence = !isConfirmed && origGradScore < 0.22;
      const pilioSuspectDark = Boolean(selDebug?.tooDark) && !isConfirmed && origGradScore < 0.28;
      const shouldCheckRescue = options?.forceRescue || !removeFn || !applied || pilioLowConfidence || pilioSuspectDark || result?.meta?.qualityStatus === "visible-residual" || selDebug?.tooDark;
      if (shouldCheckRescue) {
        if (pilioLowConfidence || pilioSuspectDark) {
          const fallbackCopy = new Uint8ClampedArray(workRgba);
          workRgba.set(snapshotCopy);
          rescueMatch = rescueOffGridSparkle(workRgba, width, height, {
            preferHarmonicHeal: options?.preferHarmonicHeal,
            roiWidth: options?.roiWidth,
            roiHeight: options?.roiHeight
          });
          if (rescueMatch) {
            applied = true;
            decisionTier = "star-rescue";
            lockBox = rescueMatch;
          } else {
            if (!pilioSuspectDark) {
              workRgba.set(fallbackCopy);
            } else {
              applied = false;
              lockBox = null;
            }
          }
        } else {
          rescueMatch = rescueOffGridSparkle(workRgba, width, height, {
            preferHarmonicHeal: options?.preferHarmonicHeal,
            roiWidth: options?.roiWidth,
            roiHeight: options?.roiHeight
          });
          if (rescueMatch) {
            applied = true;
            decisionTier = `${decisionTier || "auto"}+star-rescue`;
            lockBox = rescueMatch;
          }
        }
      }
    } catch {
      workRgba.set(snapshotCopy);
      rescueMatch = rescueOffGridSparkle(workRgba, width, height, {
        preferHarmonicHeal: options?.preferHarmonicHeal,
        roiWidth: options?.roiWidth,
        roiHeight: options?.roiHeight
      });
      if (rescueMatch) {
        applied = true;
        decisionTier = "star-rescue";
        lockBox = rescueMatch;
      }
    }
  }
  if (needsOrient) {
    const restored = transformCornerToBottomRight(workRgba, width, height, cornerHint);
    rgba.set(restored);
  } else if (workRgba !== rgba) {
    rgba.set(workRgba);
  }
  return {
    applied,
    decisionTier,
    alphaGain,
    rescueApplied: Boolean(rescueMatch),
    rescuePosition: rescueMatch ? { x: rescueMatch.x, y: rescueMatch.y, size: rescueMatch.size } : null,
    lockBox
  };
}
function applyLockedCornerUnblend(rgba, width, height, lockBox, cornerHint = "auto") {
  const needsOrient = cornerHint !== "auto" && cornerHint !== "bottom-right";
  const workRgba = needsOrient ? transformCornerToBottomRight(rgba, width, height, cornerHint) : rgba;
  const size = lockBox.size;
  const sx = lockBox.sx ?? 0;
  const sy = lockBox.sy ?? 0;
  const ent = getSparkleTemplateEntry(size, sx, sy);
  const predX = Math.round(lockBox.x + (lockBox.vx ?? 0));
  const predY = Math.round(lockBox.y + (lockBox.vy ?? 0));
  let bestScore = -1;
  let bestX = predX;
  let bestY = predY;
  const searchRx = 20;
  const searchRy = 10;
  for (let dy = -searchRy; dy <= searchRy; dy += 2) {
    for (let dx = -searchRx; dx <= searchRx; dx += 2) {
      const sc = scoreSparkleAtBox(workRgba, width, height, predX + dx, predY + dy, size, ent.gx, ent.gy, ent.norm);
      if (sc > bestScore) {
        bestScore = sc;
        bestX = predX + dx;
        bestY = predY + dy;
      }
    }
  }
  const cX = bestX;
  const cY = bestY;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const sc = scoreSparkleAtBox(workRgba, width, height, cX + dx, cY + dy, size, ent.gx, ent.gy, ent.norm);
      if (sc > bestScore) {
        bestScore = sc;
        bestX = cX + dx;
        bestY = cY + dy;
      }
    }
  }
  let erased = false;
  if (bestScore >= 0.34) {
    const instVx = bestX - lockBox.x;
    const instVy = bestY - lockBox.y;
    lockBox.vx = (lockBox.vx ?? 0) * 0.4 + instVx * 0.6;
    lockBox.vy = (lockBox.vy ?? 0) * 0.4 + instVy * 0.6;
    lockBox.x = bestX;
    lockBox.y = bestY;
    if (lockBox.useHarmonicHeal) {
      healSparkleAnisotropicHarmonic(
        workRgba,
        width,
        height,
        bestX,
        bestY,
        size,
        Math.min(0.7, Math.max(0.56, lockBox.gain ?? 0.62)),
        sx,
        sy
      );
    } else {
      unblendSparkleBox(workRgba, width, bestX, bestY, size, lockBox.gain, sx, sy);
    }
    erased = true;
  } else {
    lockBox.x = Math.max(1, Math.min(width - size - 2, predX));
    lockBox.y = Math.max(1, Math.min(height - size - 2, predY));
  }
  if (needsOrient && erased) {
    rgba.set(transformCornerToBottomRight(workRgba, width, height, cornerHint));
  } else if (workRgba !== rgba && erased) {
    rgba.set(workRgba);
  }
  return erased;
}
function eraseCornerTextBadgePixelData(rgba, width, height, cornerHint = "auto", refHeight) {
  const effectiveHeight = refHeight ?? height;
  if (width < 220 || effectiveHeight < 200 || height < 40) return { applied: false };
  const effectiveCorner = cornerHint === "auto" ? "bottom-right" : cornerHint;
  const needsOrient = effectiveCorner !== "bottom-right";
  const workRgba = needsOrient ? transformCornerToBottomRight(rgba, width, height, effectiveCorner) : rgba;
  const scale = Math.max(0.65, Math.min(2.2, effectiveHeight / 720));
  const rx0 = Math.max(0, width - Math.round(48 * scale));
  const rx1 = Math.max(rx0 + 16, width - Math.round(5 * scale));
  const ry0 = Math.max(0, height - Math.round(32 * scale));
  const ry1 = Math.max(ry0 + 10, height - Math.round(10 * scale));
  const rw = rx1 - rx0 + 1;
  const rh = ry1 - ry0 + 1;
  const mask = new Uint8Array(rw * rh);
  let cnt = 0;
  let minX = rw;
  let maxX = 0;
  let minY = rh;
  let maxY = 0;
  const fOffY = Math.max(3, Math.round(4 * scale));
  const fOffX = Math.max(3, Math.round(4 * scale));
  for (let y = 2; y < rh - 2; y++) {
    for (let x = 2; x < rw - 2; x++) {
      const p = ((ry0 + y) * width + (rx0 + x)) * 4;
      const r = workRgba[p];
      const g = workRgba[p + 1];
      const b = workRgba[p + 2];
      if (Math.max(r, g, b) - Math.min(r, g, b) > 32) continue;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const pT = (Math.max(0, ry0 + y - fOffY) * width + (rx0 + x)) * 4;
      const pB = (Math.min(height - 1, ry0 + y + fOffY) * width + (rx0 + x)) * 4;
      const lT = 0.299 * workRgba[pT] + 0.587 * workRgba[pT + 1] + 0.114 * workRgba[pT + 2];
      const lB = 0.299 * workRgba[pB] + 0.587 * workRgba[pB + 1] + 0.114 * workRgba[pB + 2];
      const pL = ((ry0 + y) * width + Math.max(0, rx0 + x - fOffX)) * 4;
      const pR = ((ry0 + y) * width + Math.min(width - 1, rx0 + x + fOffX)) * 4;
      const lL = 0.299 * workRgba[pL] + 0.587 * workRgba[pL + 1] + 0.114 * workRgba[pL + 2];
      const lR = 0.299 * workRgba[pR] + 0.587 * workRgba[pR + 1] + 0.114 * workRgba[pR + 2];
      if (lum - (lT + lB) * 0.5 > 16 && lum - Math.min(lT, lB) > 12 && lum - Math.min(lL, lR) > 10) {
        mask[y * rw + x] = 1;
        cnt++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  if (cnt < Math.round(25 * scale * scale) || bw < Math.round(14 * scale) || bw > Math.round(38 * scale) || bh < Math.round(5 * scale) || bh > Math.round(16 * scale)) {
    return { applied: false };
  }
  const dil = new Uint8Array(rw * rh);
  for (let y = Math.max(1, minY); y <= Math.min(rh - 2, maxY); y++) {
    for (let x = Math.max(1, minX); x <= Math.min(rw - 2, maxX); x++) {
      if (mask[y * rw + x]) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) dil[(y + dy) * rw + (x + dx)] = 1;
        }
      }
    }
  }
  const state = new Uint8Array(dil);
  for (let pass = 0; pass < 10; pass++) {
    const resolved = [];
    for (let y = Math.max(0, minY - 1); y <= Math.min(rh - 1, maxY + 1); y++) {
      for (let x = Math.max(0, minX - 1); x <= Math.min(rw - 1, maxX + 1); x++) {
        const idx = y * rw + x;
        if (!state[idx]) continue;
        let rs = 0;
        let gs = 0;
        let bs = 0;
        let ws = 0;
        for (let dy = -2; dy <= 2; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= rh) continue;
          for (let dx = -2; dx <= 2; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= rw || state[ny * rw + nx]) continue;
            const wt = 1 / (1 + Math.hypot(dx, dy));
            const p = ((ry0 + ny) * width + (rx0 + nx)) * 4;
            rs += workRgba[p] * wt;
            gs += workRgba[p + 1] * wt;
            bs += workRgba[p + 2] * wt;
            ws += wt;
          }
        }
        if (ws > 0) {
          const p = ((ry0 + y) * width + (rx0 + x)) * 4;
          workRgba[p] = Math.round(rs / ws);
          workRgba[p + 1] = Math.round(gs / ws);
          workRgba[p + 2] = Math.round(bs / ws);
          resolved.push(idx);
        }
      }
    }
    for (const r of resolved) state[r] = 0;
    if (resolved.length === 0) break;
  }
  if (needsOrient) {
    rgba.set(transformCornerToBottomRight(workRgba, width, height, effectiveCorner));
  } else if (workRgba !== rgba) {
    rgba.set(workRgba);
  }
  return {
    applied: true,
    box: { x: rx0 + minX, y: ry0 + minY, width: bw, height: bh },
    pixelCount: cnt
  };
}
function applyBilateralCarrierDisruptionRgba(src, w, h, sigmaR, noiseScale, mode) {
  const output = new Uint8ClampedArray(src.length);
  output.set(src);
  const lut = new Float32Array(768);
  const denom = 2 * sigmaR * sigmaR;
  for (let d = 0; d < 768; d++) {
    lut[d] = Math.exp(-(d * d) / denom);
  }
  const ditherProb = mode === "aggressive" ? 0.7 : 0.5;
  const lumaScale = noiseScale * (mode === "aggressive" ? 0.55 : 0.35);
  const stride = w * 4;
  let hasTransparency = false;
  let rngState = w * 73856093 ^ h * 19349663 ^ 2654435769;
  const nextRand = () => {
    rngState ^= rngState << 13;
    rngState ^= rngState >>> 17;
    rngState ^= rngState << 5;
    return (rngState >>> 0) / 4294967296;
  };
  for (let y = 1; y < h - 1; y++) {
    const rowOffset = y * stride;
    const prevRow = rowOffset - stride;
    const nextRow = rowOffset + stride;
    for (let x = 1; x < w - 1; x++) {
      const idx = rowOffset + x * 4;
      const r = src[idx];
      const g = src[idx + 1];
      const b = src[idx + 2];
      let sumR = r;
      let sumG = g;
      let sumB = b;
      let totalW = 1;
      const offsets = [
        prevRow + (x - 1) * 4,
        prevRow + x * 4,
        prevRow + (x + 1) * 4,
        idx - 4,
        idx + 4,
        nextRow + (x - 1) * 4,
        nextRow + x * 4,
        nextRow + (x + 1) * 4
      ];
      for (let t = 0; t < 8; t++) {
        const nIdx = offsets[t];
        const nr = src[nIdx];
        const ng = src[nIdx + 1];
        const nb = src[nIdx + 2];
        const diff = Math.abs(r - nr) + Math.abs(g - ng) + Math.abs(b - nb);
        const weight = lut[diff];
        sumR += nr * weight;
        sumG += ng * weight;
        sumB += nb * weight;
        totalW += weight;
      }
      const invW = 1 / totalW;
      let outR = sumR * invW;
      let outG = sumG * invW;
      let outB = sumB * invW;
      if (nextRand() < ditherProb) {
        const jChroma = (nextRand() - 0.5) * noiseScale;
        const jLuma = (nextRand() - 0.5) * lumaScale;
        outR += jChroma + jLuma;
        outG += jLuma;
        outB += -jChroma + jLuma;
      }
      output[idx] = outR < 0 ? 0 : outR > 255 ? 255 : outR + 0.5 | 0;
      output[idx + 1] = outG < 0 ? 0 : outG > 255 ? 255 : outG + 0.5 | 0;
      output[idx + 2] = outB < 0 ? 0 : outB > 255 ? 255 : outB + 0.5 | 0;
    }
  }
  for (let i = 3; i < src.length; i += 64) {
    if (src[i] < 255) {
      hasTransparency = true;
      break;
    }
  }
  return { output, hasTransparency };
}
function applyMedianFilter3x3Rgba(src, w, h) {
  const output = new Uint8ClampedArray(src.length);
  output.set(src);
  const winR = new Uint8Array(9);
  const winG = new Uint8Array(9);
  const winB = new Uint8Array(9);
  for (let y = 1; y < h - 1; y++) {
    const rowOffset = y * w * 4;
    for (let x = 1; x < w - 1; x++) {
      let k = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const srcOffset = (y + dy) * w * 4 + (x - 1) * 4;
        for (let dx = 0; dx < 3; dx++) {
          const idx = srcOffset + dx * 4;
          winR[k] = src[idx];
          winG[k] = src[idx + 1];
          winB[k] = src[idx + 2];
          k++;
        }
      }
      const dstIdx = rowOffset + x * 4;
      winR.sort();
      winG.sort();
      winB.sort();
      output[dstIdx] = winR[4];
      output[dstIdx + 1] = winG[4];
      output[dstIdx + 2] = winB[4];
    }
  }
  return output;
}
function applyAnisotropicCoordinateShiftRgba(src, w, h, scaleX, scaleY) {
  if (w < 8 || h < 8) return new Uint8ClampedArray(src);
  const sw = Math.max(4, Math.round(w * scaleX));
  const sh = Math.max(4, Math.round(h * scaleY));
  const small = new Uint8ClampedArray(sw * sh * 4);
  const bilinearSample = (buf, bw, bh, fx, fy, outBuf, dstIdx) => {
    const x0 = Math.max(0, Math.min(bw - 1, Math.floor(fx)));
    const y0 = Math.max(0, Math.min(bh - 1, Math.floor(fy)));
    const x1 = Math.min(bw - 1, x0 + 1);
    const y1 = Math.min(bh - 1, y0 + 1);
    const wx = fx - x0;
    const wy = fy - y0;
    const w00 = (1 - wx) * (1 - wy);
    const w10 = wx * (1 - wy);
    const w01 = (1 - wx) * wy;
    const w11 = wx * wy;
    const p00 = (y0 * bw + x0) * 4;
    const p10 = (y0 * bw + x1) * 4;
    const p01 = (y1 * bw + x0) * 4;
    const p11 = (y1 * bw + x1) * 4;
    for (let c = 0; c < 4; c++) {
      outBuf[dstIdx + c] = Math.round(
        buf[p00 + c] * w00 + buf[p10 + c] * w10 + buf[p01 + c] * w01 + buf[p11 + c] * w11
      );
    }
  };
  for (let y = 0; y < sh; y++) {
    const srcY = y / Math.max(1, sh - 1) * (h - 1);
    for (let x = 0; x < sw; x++) {
      const srcX = x / Math.max(1, sw - 1) * (w - 1);
      bilinearSample(src, w, h, srcX, srcY, small, (y * sw + x) * 4);
    }
  }
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const srcY = y / Math.max(1, h - 1) * (sh - 1);
    for (let x = 0; x < w; x++) {
      const srcX = x / Math.max(1, w - 1) * (sw - 1);
      bilinearSample(small, sw, sh, srcX, srcY, out, (y * w + x) * 4);
    }
  }
  return out;
}
function inpaintMaskOnRgba(rgba, width, height, maskRgba) {
  let minX = width;
  let maxX = 0;
  let minY = height;
  let maxY = 0;
  let hasMask = false;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      if (maskRgba[idx + 3] > 20 && maskRgba[idx] > 20) {
        hasMask = true;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (!hasMask) return 0;
  const pad = 12;
  minX = Math.max(0, minX - pad);
  minY = Math.max(0, minY - pad);
  maxX = Math.min(width - 1, maxX + pad);
  maxY = Math.min(height - 1, maxY + pad);
  const roiW = maxX - minX + 1;
  const roiH = maxY - minY + 1;
  const resolved = new Uint8Array(roiW * roiH);
  let totalMasked = 0;
  for (let ry = 0; ry < roiH; ry++) {
    const y = minY + ry;
    for (let rx = 0; rx < roiW; rx++) {
      const x = minX + rx;
      const idx = (y * width + x) * 4;
      if (maskRgba[idx + 3] > 30 && maskRgba[idx] > 30) {
        resolved[ry * roiW + rx] = 1;
        totalMasked++;
      }
    }
  }
  const initialMasked = totalMasked;
  const maskRadius = Math.max(roiW, roiH) / 2;
  const passes = Math.max(6, Math.min(36, Math.ceil(maskRadius / 2)));
  const radius = 3;
  for (let pass = 0; pass < passes && totalMasked > 0; pass++) {
    const newlyResolved = [];
    for (let ry = 0; ry < roiH; ry++) {
      const y = minY + ry;
      for (let rx = 0; rx < roiW; rx++) {
        const roiCoord = ry * roiW + rx;
        if (resolved[roiCoord] !== 1) continue;
        const x = minX + rx;
        let rSum = 0, gSum = 0, bSum = 0, count = 0;
        for (let dy = -radius; dy <= radius; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          const nry = ny - minY;
          for (let dx = -radius; dx <= radius; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            const nrx = nx - minX;
            const insideRoi = nrx >= 0 && nrx < roiW && nry >= 0 && nry < roiH;
            if (!insideRoi || resolved[nry * roiW + nrx] === 0) {
              const weight = 1 / (1 + Math.hypot(dx, dy));
              const nIdx = (ny * width + nx) * 4;
              rSum += rgba[nIdx] * weight;
              gSum += rgba[nIdx + 1] * weight;
              bSum += rgba[nIdx + 2] * weight;
              count += weight;
            }
          }
        }
        if (count > 0) {
          const idx = (y * width + x) * 4;
          rgba[idx] = Math.round(rSum / count);
          rgba[idx + 1] = Math.round(gSum / count);
          rgba[idx + 2] = Math.round(bSum / count);
          newlyResolved.push(roiCoord);
        }
      }
    }
    for (const c of newlyResolved) {
      resolved[c] = 0;
    }
    totalMasked -= newlyResolved.length;
    if (newlyResolved.length === 0) break;
  }
  return initialMasked;
}
function getDisruptionProfile(mode, strength = 75) {
  const s = Math.max(0.01, Math.min(1, strength / 100));
  if (mode === "aggressive") {
    const extra = s > 0.75 ? (s - 0.75) * 4 : 0;
    return {
      fftMaxDelta: s * 3,
      fftMinPeriod: 12,
      fftMaxPeriod: 48,
      fftChromaMaxDelta: s * 1.5,
      fftChromaMinPeriod: 12,
      fftChromaMaxPeriod: 48,
      warpAmpX: s * 0.55 + extra * 0.45,
      warpAmpY: s * 0.45 + extra * 0.4,
      warpWaveLen: 140,
      sigmaR: 16,
      noiseScale: s * 1.6 + extra * 0.5,
      useMedian: true,
      squeezeX: 0.97 - extra * 0.016,
      squeezeY: 0.96 - extra * 0.016,
      internalLossyQuality: Math.round(76 - extra * 10),
      sharpenM2: 1.1
    };
  }
  return {
    fftMaxDelta: 0,
    fftMinPeriod: 16,
    fftMaxPeriod: 32,
    fftChromaMaxDelta: 0,
    fftChromaMinPeriod: 16,
    fftChromaMaxPeriod: 32,
    warpAmpX: 0,
    warpAmpY: 0,
    warpWaveLen: 160,
    sigmaR: 14,
    noiseScale: s * 1.2,
    useMedian: false,
    squeezeX: 0.984,
    squeezeY: 0.976,
    internalLossyQuality: 84,
    sharpenM2: 1
  };
}
function applyMicroWarpRgba(src, w, h, ampX, ampY, waveLen = 140, phaseOffset = 0) {
  const output = new Uint8ClampedArray(src.length);
  if (w < 4 || h < 4 || ampX === 0 && ampY === 0) {
    output.set(src);
    return output;
  }
  const k = 2 * Math.PI / Math.max(8, waveLen);
  const wMax = w - 1;
  const hMax = h - 1;
  const dxByY = new Float32Array(h);
  for (let y = 0; y < h; y++) {
    dxByY[y] = ampX * Math.sin(y * k + phaseOffset);
  }
  const dyByX = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    dyByX[x] = ampY * Math.cos(x * k + phaseOffset * 0.7);
  }
  for (let y = 0; y < h; y++) {
    const dx = dxByY[y];
    const dstRow = y * w * 4;
    for (let x = 0; x < w; x++) {
      const sx = x + dx;
      const sy = y + dyByX[x];
      const clampedX = sx < 0 ? 0 : sx > wMax ? wMax : sx;
      const clampedY = sy < 0 ? 0 : sy > hMax ? hMax : sy;
      const x0 = clampedX | 0;
      const y0 = clampedY | 0;
      const x1 = x0 < wMax ? x0 + 1 : wMax;
      const y1 = y0 < hMax ? y0 + 1 : hMax;
      const wx = clampedX - x0;
      const wy = clampedY - y0;
      const w00 = (1 - wx) * (1 - wy);
      const w10 = wx * (1 - wy);
      const w01 = (1 - wx) * wy;
      const w11 = wx * wy;
      const p00 = (y0 * w + x0) * 4;
      const p10 = (y0 * w + x1) * 4;
      const p01 = (y1 * w + x0) * 4;
      const p11 = (y1 * w + x1) * 4;
      const dst = dstRow + x * 4;
      output[dst] = Math.round(src[p00] * w00 + src[p10] * w10 + src[p01] * w01 + src[p11] * w11);
      output[dst + 1] = Math.round(src[p00 + 1] * w00 + src[p10 + 1] * w10 + src[p01 + 1] * w01 + src[p11 + 1] * w11);
      output[dst + 2] = Math.round(src[p00 + 2] * w00 + src[p10 + 2] * w10 + src[p01 + 2] * w01 + src[p11 + 2] * w11);
      output[dst + 3] = Math.round(src[p00 + 3] * w00 + src[p10 + 3] * w10 + src[p01 + 3] * w01 + src[p11 + 3] * w11);
    }
  }
  return output;
}

// lib/fftWasmBinary.ts
var FFT_SIMD_WASM_BASE64 = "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";

// lib/fftWasm.ts
var WASM_PAGE_BYTES = 65536;
var cachedExports;
var cachedHeapBase = 0;
var twiddleCache = /* @__PURE__ */ new Map();
function decodeBase64ToBytes(b64) {
  if (typeof Buffer !== "undefined") {
    const buf = Buffer.from(b64, "base64");
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}
function getWasmExports() {
  if (cachedExports !== void 0) return cachedExports;
  try {
    if (typeof WebAssembly === "undefined") {
      cachedExports = null;
      return null;
    }
    const bytes = decodeBase64ToBytes(FFT_SIMD_WASM_BASE64);
    if (!WebAssembly.validate(bytes)) {
      cachedExports = null;
      return null;
    }
    const mod = new WebAssembly.Module(bytes);
    const inst = new WebAssembly.Instance(mod, {});
    const exp = inst.exports;
    cachedHeapBase = exp.heap_base();
    cachedExports = exp;
    return exp;
  } catch {
    cachedExports = null;
    return null;
  }
}
function getFftBackend() {
  return getWasmExports() ? "wasm-simd" : "js-fallback";
}
function nextPow2Min2(n) {
  let p = 2;
  while (p < n) p <<= 1;
  return p;
}
function getTwiddles(n) {
  let entry = twiddleCache.get(n);
  if (!entry) {
    const half = n >> 1;
    const re = new Float32Array(half);
    const im = new Float32Array(half);
    const step = -2 * Math.PI / n;
    for (let k = 0; k < half; k++) {
      const ang = step * k;
      re[k] = Math.cos(ang);
      im[k] = Math.sin(ang);
    }
    entry = { re, im };
    twiddleCache.set(n, entry);
  }
  return entry;
}
function align16(offset) {
  return offset + 15 & ~15;
}
function tryEnsureWasmBytes(exp, requiredBytes) {
  const current = exp.memory.buffer.byteLength;
  if (requiredBytes <= current) return true;
  const deficit = requiredBytes - current;
  const pages = Math.ceil(deficit / WASM_PAGE_BYTES);
  try {
    exp.memory.grow(pages);
    return true;
  } catch {
    return false;
  }
}
function makeSeed(override) {
  if (override !== void 0) return override >>> 0 || 2654435769;
  return Math.random() * 4294967295 >>> 0 || 2654435769;
}
function xorshift32(state) {
  let x = state.s >>> 0;
  if (x === 0) x = 1831565813;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  state.s = x >>> 0;
  return state.s;
}
function fft1dJs(re, im, offset, stride, n, twRe, twIm, inv) {
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const pi = offset + i * stride;
      const pj = offset + j * stride;
      const tr = re[pi];
      re[pi] = re[pj];
      re[pj] = tr;
      const ti = im[pi];
      im[pi] = im[pj];
      im[pj] = ti;
    }
  }
  const sign = inv ? -1 : 1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let j = 0, twIdx = 0; j < half; j++, twIdx += step) {
        const wr = twRe[twIdx];
        const wi = twIm[twIdx] * sign;
        const uIdx = offset + (i + j) * stride;
        const vIdx = offset + (i + j + half) * stride;
        const ur = re[uIdx];
        const ui = im[uIdx];
        const vr = re[vIdx];
        const vi = im[vIdx];
        const tr = vr * wr - vi * wi;
        const ti = vr * wi + vi * wr;
        re[uIdx] = ur + tr;
        im[uIdx] = ui + ti;
        re[vIdx] = ur - tr;
        im[vIdx] = ui - ti;
      }
    }
  }
  if (inv) {
    const invN = 1 / n;
    for (let i = 0; i < n; i++) {
      const idx = offset + i * stride;
      re[idx] *= invN;
      im[idx] *= invN;
    }
  }
}
function fft2dJs(re, im, nx, ny, inv) {
  const twX = getTwiddles(nx);
  const twY = getTwiddles(ny);
  for (let y = 0; y < ny; y++) {
    fft1dJs(re, im, y * nx, 1, nx, twX.re, twX.im, inv);
  }
  for (let x = 0; x < nx; x++) {
    fft1dJs(re, im, x, nx, ny, twY.re, twY.im, inv);
  }
}
function scrambleSpectrumJs(re, im, nx, ny, minPeriod, maxPeriod, seed) {
  const minF = 1 / maxPeriod;
  const maxF = 1 / minPeriod;
  const minF2 = minF * minF;
  const maxF2 = maxF * maxF;
  const halfX = nx >> 1;
  const halfY = ny >> 1;
  const invNx = 1 / nx;
  const invNy = 1 / ny;
  const rng = { s: seed >>> 0 || 2654435769 };
  for (let ky = 0; ky <= halfY; ky++) {
    const fy = ky * invNy;
    const fy2 = fy * fy;
    const isRealRow = ky === 0 || ky === halfY;
    const kxLimit = isRealRow ? halfX + 1 : nx;
    for (let kx = 0; kx < kxLimit; kx++) {
      const ku = kx <= halfX ? kx : kx - nx;
      const fx = ku * invNx;
      const f2 = fx * fx + fy2;
      if (f2 < minF2 || f2 > maxF2) continue;
      const idx = ky * nx + kx;
      const mag = Math.hypot(re[idx], im[idx]);
      const isSelfConj = isRealRow && (kx === 0 || kx === halfX);
      if (isSelfConj) {
        const sgn = (xorshift32(rng) & 1) === 0 ? 1 : -1;
        re[idx] = mag * sgn;
        im[idx] = 0;
      } else {
        const u = xorshift32(rng) / 4294967296;
        const phi = (u * 2 - 1) * Math.PI;
        const newRe = mag * Math.cos(phi);
        const newIm = mag * Math.sin(phi);
        re[idx] = newRe;
        im[idx] = newIm;
        const conjX = (nx - kx) % nx;
        const conjY = (ny - ky) % ny;
        const conjIdx = conjY * nx + conjX;
        re[conjIdx] = newRe;
        im[conjIdx] = -newIm;
      }
    }
  }
}
function phaseScramblePlaneJs(plane, w, h, re, im, nx, ny, minPeriod, maxPeriod, maxDelta, seed) {
  for (let y = 0; y < ny; y++) {
    const srcY = y < h ? y : h - 1 - (y - h) % h;
    const srcRow = srcY * w;
    const dstRow = y * nx;
    for (let x = 0; x < nx; x++) {
      const srcX = x < w ? x : w - 1 - (x - w) % w;
      re[dstRow + x] = plane[srcRow + srcX];
      im[dstRow + x] = 0;
    }
  }
  fft2dJs(re, im, nx, ny, false);
  scrambleSpectrumJs(re, im, nx, ny, minPeriod, maxPeriod, seed);
  fft2dJs(re, im, nx, ny, true);
  const invMax = 1 / maxDelta;
  for (let y = 0; y < h; y++) {
    const dstRow = y * w;
    const srcRow = y * nx;
    for (let x = 0; x < w; x++) {
      const rawDelta = re[srcRow + x] - plane[dstRow + x];
      plane[dstRow + x] = maxDelta * Math.tanh(rawDelta * invMax);
    }
  }
}
function applyBoundedFourierScrambleRgba(pixels, w, h, channels = 4, options = {}) {
  const maxDelta = options.maxDelta ?? 2.5;
  const minPeriod = options.minPeriod ?? 16;
  const maxPeriod = options.maxPeriod ?? 32;
  const chromaMaxDelta = options.chromaMaxDelta ?? 0;
  const chromaMinPeriod = options.chromaMinPeriod ?? minPeriod;
  const chromaMaxPeriod = options.chromaMaxPeriod ?? maxPeriod;
  const seed = makeSeed(options.seed);
  const output = new Uint8ClampedArray(pixels.length);
  output.set(pixels);
  if (w < 2 || h < 2 || maxDelta <= 0 && chromaMaxDelta <= 0) {
    return { output, backend: getFftBackend() };
  }
  const count = w * h;
  const nx = nextPow2Min2(w);
  const ny = nextPow2Min2(h);
  const fftLen = nx * ny;
  const hasChroma = chromaMaxDelta > 0;
  const exp = options.forceJsFallback ? null : getWasmExports();
  if (exp) {
    const twX = getTwiddles(nx);
    const twY = getTwiddles(ny);
    const scratchFloats = exp.fft2d_scratch_floats(nx, ny);
    let cursor = align16(cachedHeapBase);
    const planeOff = cursor;
    cursor = align16(cursor + count * 4);
    const reOff = cursor;
    cursor = align16(cursor + fftLen * 4);
    const imOff = cursor;
    cursor = align16(cursor + fftLen * 4);
    const twXReOff = cursor;
    cursor = align16(cursor + twX.re.length * 4);
    const twXImOff = cursor;
    cursor = align16(cursor + twX.im.length * 4);
    const twYReOff = cursor;
    cursor = align16(cursor + twY.re.length * 4);
    const twYImOff = cursor;
    cursor = align16(cursor + twY.im.length * 4);
    const scratchOff = cursor;
    cursor = align16(cursor + scratchFloats * 4);
    if (tryEnsureWasmBytes(exp, cursor)) {
      const mem = exp.memory.buffer;
      const planeView = new Float32Array(mem, planeOff, count);
      new Float32Array(mem, twXReOff, twX.re.length).set(twX.re);
      new Float32Array(mem, twXImOff, twX.im.length).set(twX.im);
      new Float32Array(mem, twYReOff, twY.re.length).set(twY.re);
      new Float32Array(mem, twYImOff, twY.im.length).set(twY.im);
      const runPlane = (curMinP, curMaxP, curMaxDelta, curSeed) => {
        const rc = exp.phase_scramble_plane_f32(
          planeOff,
          w,
          h,
          reOff,
          imOff,
          nx,
          ny,
          twXReOff,
          twXImOff,
          twYReOff,
          twYImOff,
          scratchOff,
          curMinP,
          curMaxP,
          curMaxDelta,
          curSeed >>> 0
        );
        if (rc !== 0) {
          throw new Error(`WASM SIMD phase scramble failed with code ${rc} for ${w}x${h}`);
        }
      };
      let dY2 = null;
      if (maxDelta > 0) {
        for (let i = 0; i < count; i++) {
          const p = i * channels;
          planeView[i] = 0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2];
        }
        runPlane(minPeriod, maxPeriod, maxDelta, seed);
        dY2 = new Float32Array(planeView);
      }
      let dCb2 = null;
      let dCr2 = null;
      if (hasChroma) {
        for (let i = 0; i < count; i++) {
          const p = i * channels;
          planeView[i] = -0.168736 * pixels[p] - 0.331264 * pixels[p + 1] + 0.5 * pixels[p + 2];
        }
        runPlane(chromaMinPeriod, chromaMaxPeriod, chromaMaxDelta, (seed ^ 1367130551) >>> 0);
        dCb2 = new Float32Array(planeView);
        for (let i = 0; i < count; i++) {
          const p = i * channels;
          planeView[i] = 0.5 * pixels[p] - 0.418688 * pixels[p + 1] - 0.081312 * pixels[p + 2];
        }
        runPlane(chromaMinPeriod, chromaMaxPeriod, chromaMaxDelta, (seed ^ 2246822507) >>> 0);
        dCr2 = new Float32Array(planeView);
      }
      for (let i = 0; i < count; i++) {
        const p = i * channels;
        const dy = dY2 ? dY2[i] : 0;
        const cb = dCb2 ? dCb2[i] : 0;
        const cr = dCr2 ? dCr2[i] : 0;
        const r = pixels[p] + dy + 1.402 * cr;
        const g = pixels[p + 1] + dy - 0.344136 * cb - 0.714136 * cr;
        const b = pixels[p + 2] + dy + 1.772 * cb;
        output[p] = r < 0 ? 0 : r > 255 ? 255 : Math.round(r);
        output[p + 1] = g < 0 ? 0 : g > 255 ? 255 : Math.round(g);
        output[p + 2] = b < 0 ? 0 : b > 255 ? 255 : Math.round(b);
      }
      return { output, backend: "wasm-simd" };
    }
  }
  const plane = new Float32Array(count);
  const re = new Float32Array(fftLen);
  const im = new Float32Array(fftLen);
  let dY = null;
  if (maxDelta > 0) {
    for (let i = 0; i < count; i++) {
      const p = i * channels;
      plane[i] = 0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2];
    }
    phaseScramblePlaneJs(plane, w, h, re, im, nx, ny, minPeriod, maxPeriod, maxDelta, seed);
    dY = new Float32Array(plane);
  }
  let dCb = null;
  let dCr = null;
  if (hasChroma) {
    for (let i = 0; i < count; i++) {
      const p = i * channels;
      plane[i] = -0.168736 * pixels[p] - 0.331264 * pixels[p + 1] + 0.5 * pixels[p + 2];
    }
    phaseScramblePlaneJs(
      plane,
      w,
      h,
      re,
      im,
      nx,
      ny,
      chromaMinPeriod,
      chromaMaxPeriod,
      chromaMaxDelta,
      (seed ^ 1367130551) >>> 0
    );
    dCb = new Float32Array(plane);
    for (let i = 0; i < count; i++) {
      const p = i * channels;
      plane[i] = 0.5 * pixels[p] - 0.418688 * pixels[p + 1] - 0.081312 * pixels[p + 2];
    }
    phaseScramblePlaneJs(
      plane,
      w,
      h,
      re,
      im,
      nx,
      ny,
      chromaMinPeriod,
      chromaMaxPeriod,
      chromaMaxDelta,
      (seed ^ 2246822507) >>> 0
    );
    dCr = new Float32Array(plane);
  }
  for (let i = 0; i < count; i++) {
    const p = i * channels;
    const dy = dY ? dY[i] : 0;
    const cb = dCb ? dCb[i] : 0;
    const cr = dCr ? dCr[i] : 0;
    const r = pixels[p] + dy + 1.402 * cr;
    const g = pixels[p + 1] + dy - 0.344136 * cb - 0.714136 * cr;
    const b = pixels[p + 2] + dy + 1.772 * cb;
    output[p] = r < 0 ? 0 : r > 255 ? 255 : Math.round(r);
    output[p + 1] = g < 0 ? 0 : g > 255 ? 255 : Math.round(g);
    output[p + 2] = b < 0 ? 0 : b > 255 ? 255 : Math.round(b);
  }
  return { output, backend: "js-fallback" };
}

// lib/imageProcessor.ts
function scanBufferProvenance(buf) {
  return scanUint8ArrayProvenance(buf);
}
async function stripMetadata(inputBuffer, targetFormat = "png") {
  const image = sharp(inputBuffer);
  const { data: rawPixels, info } = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const cleanPipeline = sharp(rawPixels, {
    raw: {
      width: info.width,
      height: info.height,
      channels: info.channels
    }
  });
  if (targetFormat === "jpeg") {
    return await cleanPipeline.jpeg({ quality: 95, mozjpeg: true }).toBuffer();
  } else if (targetFormat === "webp") {
    return await cleanPipeline.webp({ quality: 95, effort: 6 }).toBuffer();
  } else {
    return await cleanPipeline.png({ compressionLevel: 8 }).toBuffer();
  }
}
async function disruptEmbeddedSignals(inputBuffer, format = "png", quality = 95, mode = "balanced", strength = 75) {
  if (mode === "metadata-only") {
    return await stripMetadata(inputBuffer, format);
  }
  const profile = getDisruptionProfile(mode, strength);
  const image = sharp(inputBuffer);
  const metadata = await image.metadata();
  const width = metadata.width || 800;
  const height = metadata.height || 600;
  const { data: rawPixels, info } = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const pixelArray = new Uint8ClampedArray(rawPixels.buffer, rawPixels.byteOffset, rawPixels.byteLength);
  const totalChannels = info.channels;
  let currentPixels = pixelArray;
  if (profile.fftMaxDelta > 0 || profile.fftChromaMaxDelta > 0) {
    currentPixels = applyBoundedFourierScrambleRgba(currentPixels, width, height, totalChannels, {
      maxDelta: profile.fftMaxDelta,
      minPeriod: profile.fftMinPeriod,
      maxPeriod: profile.fftMaxPeriod,
      chromaMaxDelta: profile.fftChromaMaxDelta,
      chromaMinPeriod: profile.fftChromaMinPeriod,
      chromaMaxPeriod: profile.fftChromaMaxPeriod
    }).output;
  }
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
  const { output: disruptedPixels, hasTransparency } = applyBilateralCarrierDisruptionRgba(
    currentPixels,
    width,
    height,
    profile.sigmaR,
    profile.noiseScale,
    mode
  );
  const squeezeW = Math.max(1, Math.min(width, Math.round(width * profile.squeezeX)));
  const squeezeH = Math.max(1, Math.min(height, Math.round(height * profile.squeezeY)));
  let currentSharp = sharp(Buffer.from(disruptedPixels.buffer, disruptedPixels.byteOffset, disruptedPixels.byteLength), {
    raw: {
      width: info.width,
      height: info.height,
      channels: info.channels
    }
  });
  if (profile.useMedian && width >= 3 && height >= 3) {
    currentSharp = currentSharp.median(3);
  }
  let currentBuffer = await currentSharp.resize(squeezeW, squeezeH, { kernel: sharp.kernel.cubic, fit: "fill" }).resize(width, height, { kernel: sharp.kernel.cubic, fit: "fill" }).png().toBuffer();
  let intermediateLossy;
  if (!hasTransparency) {
    intermediateLossy = await sharp(currentBuffer).jpeg({
      quality: profile.internalLossyQuality,
      mozjpeg: true,
      trellisQuantisation: true,
      overshootDeringing: true,
      chromaSubsampling: "4:2:0"
    }).toBuffer();
  } else {
    intermediateLossy = await sharp(currentBuffer).webp({
      quality: profile.internalLossyQuality,
      effort: 4,
      alphaQuality: 100
    }).toBuffer();
  }
  let finalPipeline = sharp(intermediateLossy).sharpen({
    sigma: 0.5,
    m1: 0,
    // Critical: 0 slope for flat areas prevents reviving carrier patterns
    m2: profile.sharpenM2
  });
  if (format === "jpeg") {
    return await finalPipeline.jpeg({
      quality,
      mozjpeg: true,
      trellisQuantisation: true,
      overshootDeringing: true,
      chromaSubsampling: mode === "aggressive" ? "4:2:0" : "4:4:4"
    }).toBuffer();
  } else if (format === "png") {
    return await finalPipeline.png({
      compressionLevel: 8,
      adaptiveFiltering: true
    }).toBuffer();
  } else {
    return await finalPipeline.webp({
      quality,
      effort: 6,
      smartSubsample: true
    }).toBuffer();
  }
}
async function removeCornerBadge(inputBuffer, cornerHint = "auto") {
  try {
    const removerFn = await loadGeminiWatermarkRemoverSync();
    const { data: rawPixels, info } = await sharp(inputBuffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const rgba = new Uint8ClampedArray(rawPixels.buffer, rawPixels.byteOffset, rawPixels.byteLength);
    const meta = eraseGeminiSparklePixelData(rgba, info.width, info.height, {
      removerSyncFn: removerFn,
      cornerHint,
      forceRescue: true
    });
    const textMeta = eraseCornerTextBadgePixelData(rgba, info.width, info.height, cornerHint);
    if (meta.applied || textMeta.applied) {
      const cleanBuffer = await sharp(
        Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength),
        {
          raw: {
            width: info.width,
            height: info.height,
            channels: 4
          }
        }
      ).png().toBuffer();
      return {
        buffer: cleanBuffer,
        meta
      };
    }
    return { buffer: inputBuffer, meta };
  } catch (err) {
    console.error("Gemini watermark removal error:", err);
    return { buffer: inputBuffer };
  }
}
async function processImagePipeline(inputBuffer, options = {}) {
  const startTime = Date.now();
  const logs = [];
  const disruptionMode = options.disruptionMode || "balanced";
  const disruptionStrength = options.disruptionStrength ?? 75;
  logs.push(`[SYSTEM] Received image payload (${(inputBuffer.length / 1024).toFixed(1)} KB)`);
  let currentBuffer = inputBuffer;
  const initialMeta = await sharp(inputBuffer).metadata();
  const width = initialMeta.width || 0;
  const height = initialMeta.height || 0;
  logs.push(`[TELEMETRY] Dimensions: ${width}x${height}px | Format: ${initialMeta.format?.toUpperCase()} | Mode: ${disruptionMode.toUpperCase()}`);
  let badgeDetails;
  const isMetadataOnly = disruptionMode === "metadata-only";
  const shouldRemoveBadge = options.removeVisibleBadge !== false && !isMetadataOnly;
  if (shouldRemoveBadge) {
    logs.push(`[PROCESS] Auto-erasing visible Gemini sparkle watermark via Reverse Alpha Blending...`);
    const badgeResult = await removeCornerBadge(currentBuffer, options.cornerHint || "auto");
    currentBuffer = badgeResult.buffer;
    if (badgeResult.meta) {
      badgeDetails = {
        applied: badgeResult.meta.applied ?? true,
        decisionTier: badgeResult.meta.decisionTier,
        alphaGain: badgeResult.meta.alphaGain
      };
      logs.push(`[SUCCESS] Gemini sparkle badge erased (Tier: ${badgeResult.meta.decisionTier || "auto"}, Gain: ${badgeResult.meta.alphaGain || 1}).`);
    } else {
      logs.push(`[SUCCESS] Corner scan complete.`);
    }
  } else if (isMetadataOnly) {
    logs.push(`[INFO] Metadata-only mode active: visual badge removal bypassed to preserve bit-for-bit pixel integrity.`);
  }
  if (options.stripMetadata !== false) {
    logs.push(`[PROCESS] Stripping EXIF, XMP, ICC profiles, and C2PA Content Credentials (JUMBF manifests)...`);
    currentBuffer = await stripMetadata(currentBuffer, options.targetFormat || "png");
    logs.push(`[SUCCESS] All container metadata and provenance chains wiped from byte header.`);
  }
  const fftBackend = getFftBackend();
  if (options.disruptSignals !== false && !isMetadataOnly) {
    const profile = getDisruptionProfile(disruptionMode, disruptionStrength);
    logs.push(`[PROCESS] Executing ${disruptionMode.toUpperCase()} signal disruption (Strength: ${disruptionStrength}%, FFT: ${fftBackend})...`);
    if (profile.fftMaxDelta > 0) {
      logs.push(`[PROCESS] Applying bounded ${profile.fftMinPeriod}-${profile.fftMaxPeriod}px Y/Cb/Cr Fourier phase scramble (\xB1${profile.fftMaxDelta.toFixed(2)} Y / \xB1${profile.fftChromaMaxDelta.toFixed(2)} C) and sub-pixel micro-warp...`);
    }
    logs.push(`[PROCESS] Applying bilateral smoothing, cubic anisotropic resampling (${profile.squeezeX.toFixed(3)}x${profile.squeezeY.toFixed(3)}), and DCT quantization (Q${profile.internalLossyQuality})...`);
    const targetFormat2 = options.targetFormat || "png";
    currentBuffer = await disruptEmbeddedSignals(
      currentBuffer,
      targetFormat2,
      options.quality || 95,
      disruptionMode,
      disruptionStrength
    );
    logs.push(`[SUCCESS] Best-effort spatial, frequency, and DCT disruption completed (note: closed-source detectors may still detect watermarks).`);
  } else if (isMetadataOnly) {
    logs.push(`[INFO] Metadata-only mode active: pixel matrix preserved bit-for-bit.`);
  }
  const targetFormat = options.targetFormat || "png";
  const currentMeta = await sharp(currentBuffer).metadata();
  const currentFormat = currentMeta.format === "jpg" ? "jpeg" : currentMeta.format;
  if (currentFormat !== targetFormat) {
    logs.push(`[PROCESS] Re-encoding container format from ${currentFormat} to match requested format (${targetFormat})...`);
    if (targetFormat === "jpeg") {
      currentBuffer = await sharp(currentBuffer).jpeg({ quality: options.quality || 95 }).toBuffer();
    } else if (targetFormat === "webp") {
      currentBuffer = await sharp(currentBuffer).webp({ quality: options.quality || 95 }).toBuffer();
    } else {
      currentBuffer = await sharp(currentBuffer).png({ compressionLevel: 8 }).toBuffer();
    }
  }
  const provenanceAudit = scanBufferProvenance(currentBuffer);
  logs.push(`[AUDIT] Scanned ${provenanceAudit.bytesScanned} output bytes (${provenanceAudit.formatDetected}): C2PA=${provenanceAudit.c2paFound ? "FOUND" : "CLEAN"}, EXIF=${provenanceAudit.exifFound ? "FOUND" : "CLEAN"}, XMP=${provenanceAudit.xmpFound ? "FOUND" : "CLEAN"}, ICC=${provenanceAudit.iccFound ? "FOUND" : "CLEAN"}, IPTC=${provenanceAudit.iptcFound ? "FOUND" : "CLEAN"}`);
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
      logs
    }
  };
}

// lib/gifProcessor.ts
import { GifReader, GifWriter } from "omggif";
function uint8ArrayToBase64(bytes) {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
  }
  const chunkSize = 32768;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...Array.from(bytes.subarray(i, i + chunkSize)));
  }
  return btoa(binary);
}
function decodeGifToFrames(bytes) {
  const reader = new GifReader(bytes);
  const frameCount = reader.numFrames();
  if (frameCount <= 0) {
    throw new Error("GIF container does not contain any visual frames.");
  }
  const width = reader.width;
  const height = reader.height;
  const loopCount = reader.loopCount();
  const composited = new Uint8ClampedArray(width * height * 4);
  const previousSnapshot = new Uint8ClampedArray(width * height * 4);
  const frames = [];
  for (let i = 0; i < frameCount; i++) {
    const info = reader.frameInfo(i);
    if (i > 0) {
      const prevInfo = reader.frameInfo(i - 1);
      if (prevInfo.disposal === 2) {
        for (let y = prevInfo.y; y < prevInfo.y + prevInfo.height; y++) {
          for (let x = prevInfo.x; x < prevInfo.x + prevInfo.width; x++) {
            if (x < 0 || x >= width || y < 0 || y >= height) continue;
            const p = (y * width + x) * 4;
            composited[p] = 0;
            composited[p + 1] = 0;
            composited[p + 2] = 0;
            composited[p + 3] = 0;
          }
        }
      } else if (prevInfo.disposal === 3) {
        composited.set(previousSnapshot);
      }
    }
    if (info.disposal === 3) {
      previousSnapshot.set(composited);
    }
    reader.decodeAndBlitFrameRGBA(i, composited);
    frames.push({
      rgba: new Uint8ClampedArray(composited),
      delay: info.delay > 0 ? info.delay : 8
    });
  }
  return { width, height, loopCount, frames };
}
function quantizeRgbaToGifPalette(rgba, width, height) {
  const pixelCount = width * height;
  const indexed = new Uint8Array(pixelCount);
  let hasTransparency = false;
  const samples = [];
  const stride = Math.max(1, Math.floor(pixelCount / 12e3));
  for (let i = 0; i < pixelCount; i++) {
    const p = i * 4;
    if (rgba[p + 3] < 128) {
      hasTransparency = true;
    } else if (i % stride === 0) {
      samples.push({ r: rgba[p], g: rgba[p + 1], b: rgba[p + 2] });
    }
  }
  if (!hasTransparency && samples.length === 0) {
    samples.push({ r: 0, g: 0, b: 0 });
  }
  const maxColors = hasTransparency ? 255 : 256;
  const boxes = samples.length > 0 ? [samples] : [];
  while (boxes.length > 0 && boxes.length < maxColors) {
    let splitIdx = -1;
    let bestSpan = -1;
    let bestChannel = "r";
    for (let b = 0; b < boxes.length; b++) {
      const box = boxes[b];
      if (box.length < 2) continue;
      let rMin = 255, rMax = 0, gMin = 255, gMax = 0, bMin = 255, bMax = 0;
      for (let j = 0; j < box.length; j++) {
        const c = box[j];
        if (c.r < rMin) rMin = c.r;
        if (c.r > rMax) rMax = c.r;
        if (c.g < gMin) gMin = c.g;
        if (c.g > gMax) gMax = c.g;
        if (c.b < bMin) bMin = c.b;
        if (c.b > bMax) bMax = c.b;
      }
      const rSpan = rMax - rMin;
      const gSpan = gMax - gMin;
      const bSpan = bMax - bMin;
      const maxSpan = Math.max(rSpan, gSpan, bSpan);
      if (maxSpan > bestSpan && maxSpan > 0) {
        bestSpan = maxSpan;
        splitIdx = b;
        bestChannel = rSpan === maxSpan ? "r" : gSpan === maxSpan ? "g" : "b";
      }
    }
    if (splitIdx === -1) break;
    const target = boxes.splice(splitIdx, 1)[0];
    target.sort((a, b) => a[bestChannel] - b[bestChannel]);
    const mid = Math.floor(target.length / 2);
    boxes.push(target.slice(0, mid), target.slice(mid));
  }
  const paletteColors = [];
  const rawPalette = [];
  if (hasTransparency) {
    paletteColors.push({ r: 0, g: 0, b: 0 });
    rawPalette.push(0);
  }
  for (const box of boxes) {
    let rs = 0, gs = 0, bs = 0;
    for (let j = 0; j < box.length; j++) {
      rs += box[j].r;
      gs += box[j].g;
      bs += box[j].b;
    }
    const r = Math.round(rs / box.length);
    const g = Math.round(gs / box.length);
    const b = Math.round(bs / box.length);
    paletteColors.push({ r, g, b });
    rawPalette.push(r << 16 | g << 8 | b);
  }
  let targetPow2 = 2;
  while (targetPow2 < rawPalette.length && targetPow2 < 256) {
    targetPow2 <<= 1;
  }
  while (rawPalette.length < targetPow2) {
    rawPalette.push(0);
  }
  const lut = new Int16Array(32768).fill(-1);
  const startPaletteIdx = hasTransparency ? 1 : 0;
  for (let i = 0; i < pixelCount; i++) {
    const p = i * 4;
    if (hasTransparency && rgba[p + 3] < 128) {
      indexed[i] = 0;
      continue;
    }
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    const key = r >> 3 << 10 | g >> 3 << 5 | b >> 3;
    let idx = lut[key];
    if (idx === -1) {
      let bestDist = Infinity;
      idx = startPaletteIdx;
      for (let c = startPaletteIdx; c < paletteColors.length; c++) {
        const pc = paletteColors[c];
        const dr = r - pc.r;
        const dg = g - pc.g;
        const db = b - pc.b;
        const dist = dr * dr + dg * dg + db * db;
        if (dist < bestDist) {
          bestDist = dist;
          idx = c;
          if (dist === 0) break;
        }
      }
      lut[key] = idx;
    }
    indexed[i] = idx;
  }
  return {
    palette: rawPalette,
    indexed,
    transparentIndex: hasTransparency ? 0 : null
  };
}
function resizeMaskNearest(mask, targetW, targetH) {
  if (mask.width === targetW && mask.height === targetH) return mask.data;
  const out = new Uint8ClampedArray(targetW * targetH * 4);
  for (let y = 0; y < targetH; y++) {
    const sy = Math.min(mask.height - 1, Math.floor(y * mask.height / targetH));
    for (let x = 0; x < targetW; x++) {
      const sx = Math.min(mask.width - 1, Math.floor(x * mask.width / targetW));
      const sp = (sy * mask.width + sx) * 4;
      const dp = (y * targetW + x) * 4;
      out[dp] = mask.data[sp];
      out[dp + 1] = mask.data[sp + 1];
      out[dp + 2] = mask.data[sp + 2];
      out[dp + 3] = mask.data[sp + 3];
    }
  }
  return out;
}
async function processGifBuffer(inputBytes, options = {}) {
  const startTime = Date.now();
  const logs = [];
  const disruptionMode = options.disruptionMode || "balanced";
  const disruptionStrength = options.disruptionStrength ?? 75;
  const isMetadataOnly = disruptionMode === "metadata-only";
  const shouldRemoveBadge = options.removeVisibleBadge !== false && !isMetadataOnly;
  const shouldDisrupt = options.disruptSignals !== false && !isMetadataOnly;
  const initialAudit = scanUint8ArrayProvenance(inputBytes);
  logs.push(`[GIF] Received animated payload (${(inputBytes.length / 1024).toFixed(1)} KB) | Initial clean: ${initialAudit.clean}`);
  const decoded = decodeGifToFrames(inputBytes);
  const { width, height, loopCount, frames } = decoded;
  logs.push(`[GIF] Decoded ${frames.length} frame(s) at ${width}x${height}px | Mode: ${disruptionMode.toUpperCase()}`);
  const removerFn = shouldRemoveBadge ? await loadGeminiWatermarkRemoverSync() : null;
  const scaledMask = options.maskRgba ? resizeMaskNearest(options.maskRgba, width, height) : null;
  let outBuf = new Uint8Array(Math.max(512 * 1024, width * height * frames.length * 2 + 131072));
  const writer = new GifWriter(outBuf, width, height, { loop: loopCount ?? 0 });
  let badgeAppliedCount = 0;
  let maskAppliedPixels = 0;
  let lockedSparkleBox = null;
  let keyframeProbed = false;
  for (let i = 0; i < frames.length; i++) {
    let workRgba = new Uint8ClampedArray(frames[i].rgba);
    if (scaledMask) {
      const patched = inpaintMaskOnRgba(workRgba, width, height, scaledMask);
      if (patched > 0) maskAppliedPixels = Math.max(maskAppliedPixels, patched);
    }
    if (shouldRemoveBadge) {
      if (!keyframeProbed || !lockedSparkleBox && (i % 12 === 0 || i === Math.floor(frames.length / 2))) {
        const badgeMeta = eraseGeminiSparklePixelData(workRgba, width, height, {
          removerSyncFn: removerFn,
          cornerHint: options.cornerHint || "auto",
          forceRescue: true,
          preferHarmonicHeal: frames.length > 1
        });
        keyframeProbed = true;
        if (badgeMeta.applied) {
          badgeAppliedCount++;
          lockedSparkleBox = badgeMeta.lockBox || null;
        }
      } else if (lockedSparkleBox) {
        if (applyLockedCornerUnblend(workRgba, width, height, lockedSparkleBox, options.cornerHint || "auto")) {
          badgeAppliedCount++;
        }
      }
      if (eraseCornerTextBadgePixelData(workRgba, width, height, options.cornerHint || "auto").applied) {
        badgeAppliedCount = Math.max(badgeAppliedCount, 1);
      }
    }
    if (shouldDisrupt) {
      const sigmaR = disruptionMode === "aggressive" ? 16 : 12;
      const noiseScale = disruptionMode === "aggressive" ? disruptionStrength / 100 * 1.8 : disruptionStrength / 100 * 1.2;
      const { output: bilateral } = applyBilateralCarrierDisruptionRgba(
        workRgba,
        width,
        height,
        sigmaR,
        noiseScale,
        disruptionMode
      );
      workRgba = bilateral;
      if (disruptionMode === "aggressive" && width >= 3 && height >= 3) {
        workRgba = applyMedianFilter3x3Rgba(workRgba, width, height);
      }
      const scaleX = disruptionMode === "aggressive" ? 0.968 : 0.985;
      const scaleY = disruptionMode === "aggressive" ? 0.962 : 0.98;
      workRgba = applyAnisotropicCoordinateShiftRgba(workRgba, width, height, scaleX, scaleY);
    }
    const { palette, indexed, transparentIndex } = quantizeRgbaToGifPalette(workRgba, width, height);
    const curPos = writer.getOutputBufferPosition?.() ?? 0;
    const neededFloor = curPos + width * height * 2 + 16384;
    if (neededFloor > outBuf.length) {
      const grown = new Uint8Array(Math.max(outBuf.length * 2, neededFloor));
      grown.set(outBuf.subarray(0, curPos));
      outBuf = grown;
      writer.setOutputBuffer?.(outBuf);
    }
    writer.addFrame(0, 0, width, height, indexed, {
      palette,
      delay: frames[i].delay,
      disposal: transparentIndex !== null ? 2 : 1,
      ...transparentIndex !== null ? { transparent: transparentIndex } : {}
    });
    if (options.onProgress) {
      options.onProgress({
        currentFrame: i + 1,
        totalFrames: frames.length,
        phase: scaledMask ? "Inpainting & scrubbing GIF frames" : "Scrubbing GIF frames",
        percent: Math.round((i + 1) / frames.length * 100)
      });
    }
    if (typeof window !== "undefined" && i < frames.length - 1) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  const totalLen = writer.end();
  const outputBytes = outBuf.slice(0, totalLen);
  if (maskAppliedPixels > 0) {
    logs.push(`[SUCCESS] Visual brush mask reconstructed across all ${frames.length} GIF frames (${maskAppliedPixels} masked px/frame).`);
  }
  if (badgeAppliedCount > 0) {
    logs.push(`[SUCCESS] Corner badge erasure applied across ${badgeAppliedCount}/${frames.length} GIF frames.`);
  }
  if (shouldDisrupt) {
    logs.push(`[SUCCESS] Per-frame spatial carrier disruption & anisotropic desynchronization completed.`);
  }
  if (options.stripMetadata !== false) {
    logs.push(`[SUCCESS] Re-encoded pristine GIF89a container without Comment/XMP/C2PA extension blocks.`);
  }
  const provenanceAudit = scanUint8ArrayProvenance(outputBytes);
  logs.push(`[AUDIT] Scanned ${provenanceAudit.bytesScanned} bytes (GIF): C2PA=${provenanceAudit.c2paFound ? "FOUND" : "CLEAN"}, EXIF=${provenanceAudit.exifFound ? "FOUND" : "CLEAN"}, XMP=${provenanceAudit.xmpFound ? "FOUND" : "CLEAN"}`);
  const executionTimeMs = Date.now() - startTime;
  logs.push(`[COMPLETE] Animated GIF pipeline finished in ${executionTimeMs}ms.`);
  const base64Gif = `data:image/gif;base64,${uint8ArrayToBase64(outputBytes)}`;
  return {
    bytes: outputBytes,
    base64Gif,
    telemetry: {
      originalSize: inputBytes.length,
      processedSize: outputBytes.length,
      dimensions: { width, height },
      frameCount: frames.length,
      metadataStripped: options.stripMetadata !== false,
      signalsDisrupted: shouldDisrupt,
      disruptionMode,
      badgeRemoved: badgeAppliedCount > 0 || maskAppliedPixels > 0,
      maskApplied: maskAppliedPixels > 0,
      provenanceAudit,
      executionTimeMs,
      logs
    }
  };
}

// cli/index.ts
var VERSION = "1.0.0";
var IMAGE_EXTS = /* @__PURE__ */ new Set([".jpg", ".jpeg", ".png", ".webp", ".avif", ".heic", ".heif", ".tif", ".tiff"]);
var GIF_EXTS = /* @__PURE__ */ new Set([".gif"]);
var VIDEO_EXTS = /* @__PURE__ */ new Set([".mp4", ".webm", ".mov", ".m4v"]);
var VALID_MODES = /* @__PURE__ */ new Set(["balanced", "aggressive", "metadata-only"]);
var VALID_FORMATS = /* @__PURE__ */ new Set(["keep", "png", "jpeg", "webp"]);
var VALID_CORNERS = /* @__PURE__ */ new Set([
  "auto",
  "bottom-right",
  "bottom-left",
  "top-right",
  "top-left"
]);
function printHelp() {
  const text = `synthid-clean v${VERSION} \u2014 Batch-clean images & animated GIFs locally

Usage:
  synthid-clean [options] <file-or-folder> [more paths...]

Options:
  -o, --out <dir>          Output directory (mirrors folder structure)
      --in-place           Overwrite source files in place (mutually exclusive with --out)
  -r, --recursive          Recurse into subdirectories (default: true)
      --no-recursive       Only scan the top level of each input directory
  -m, --mode <mode>        balanced | aggressive | metadata-only (default: balanced)
  -s, --strength <1-100>   Signal disruption intensity (default: 75)
  -f, --format <fmt>       keep | png | jpeg | webp (default: keep)
  -q, --quality <1-100>    Export quality for JPEG/WebP (default: 95)
      --corner <pos>       auto | bottom-right | bottom-left | top-right | top-left
      --no-strip-metadata  Skip stripping container metadata (EXIF/XMP/C2PA/ICC/IPTC)
      --no-disrupt         Skip pixel-domain signal disruption
      --no-badge           Skip automatic corner sparkle / wordmark removal
  -c, --concurrency <n>    Parallel files to process, 1-16 (default: CPU count, max 4)
      --dry-run            Show planned inputs and outputs without writing files
      --json               Emit a machine-readable JSON report to stdout
      --quiet              Suppress per-file progress output
  -v, --version            Show version
  -h, --help               Show this help

Notes:
  \u2022 Container metadata removal (C2PA, EXIF, XMP, ICC, IPTC) is deterministic and byte-audited.
  \u2022 Pixel-watermark disruption (e.g. SynthID) is best effort; closed-source detectors are not guaranteed.
  \u2022 Video files (.mp4/.webm/.mov) are skipped here; use the browser WebCodecs workspace for video.
  \u2022 Active FFT backend: ${getFftBackend()}
`;
  process.stdout.write(text);
}
function parseIntArg(flag, value, min, max) {
  if (value === void 0) throw new Error(`Missing value for ${flag}`);
  if (!/^\d+$/.test(value)) throw new Error(`Invalid integer for ${flag}: "${value}"`);
  const parsed = Number.parseInt(value, 10);
  if (parsed < min || parsed > max) {
    throw new Error(`Value for ${flag} must be between ${min} and ${max} (got ${parsed})`);
  }
  return parsed;
}
function parseArgs(argv) {
  const opts = {
    inputs: [],
    inPlace: false,
    recursive: true,
    mode: "balanced",
    strength: 75,
    format: "keep",
    quality: 95,
    stripMetadata: true,
    disruptSignals: true,
    removeVisibleBadge: true,
    cornerHint: "auto",
    concurrency: Math.max(1, Math.min(4, os.cpus().length || 2)),
    dryRun: false,
    json: false,
    quiet: false,
    help: false,
    version: false
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      opts.inputs.push(...argv.slice(i + 1));
      break;
    }
    const next = () => {
      const v = argv[++i];
      if (v === void 0) throw new Error(`Missing value for ${arg}`);
      return v;
    };
    switch (arg) {
      case "-h":
      case "--help":
        opts.help = true;
        break;
      case "-v":
      case "--version":
        opts.version = true;
        break;
      case "-o":
      case "--out":
        opts.outDir = path.resolve(next());
        break;
      case "--in-place":
        opts.inPlace = true;
        break;
      case "-r":
      case "--recursive":
        opts.recursive = true;
        break;
      case "--no-recursive":
        opts.recursive = false;
        break;
      case "-m":
      case "--mode": {
        const val = next().toLowerCase();
        if (!VALID_MODES.has(val)) {
          throw new Error(`Invalid mode "${val}". Expected balanced, aggressive, or metadata-only.`);
        }
        opts.mode = val;
        break;
      }
      case "-s":
      case "--strength":
        opts.strength = parseIntArg(arg, next(), 1, 100);
        break;
      case "-f":
      case "--format": {
        const raw = next().toLowerCase();
        const normalized = raw === "jpg" ? "jpeg" : raw;
        if (!VALID_FORMATS.has(normalized)) {
          throw new Error(`Invalid format "${raw}". Expected keep, png, jpeg, or webp.`);
        }
        opts.format = normalized;
        break;
      }
      case "-q":
      case "--quality":
        opts.quality = parseIntArg(arg, next(), 1, 100);
        break;
      case "--corner": {
        const val = next().toLowerCase();
        if (!VALID_CORNERS.has(val)) {
          throw new Error(`Invalid corner "${val}". Expected auto, bottom-right, bottom-left, top-right, or top-left.`);
        }
        opts.cornerHint = val;
        break;
      }
      case "--no-strip-metadata":
        opts.stripMetadata = false;
        break;
      case "--no-disrupt":
        opts.disruptSignals = false;
        break;
      case "--no-badge":
        opts.removeVisibleBadge = false;
        break;
      case "-c":
      case "--concurrency":
        opts.concurrency = parseIntArg(arg, next(), 1, 16);
        break;
      case "--dry-run":
        opts.dryRun = true;
        break;
      case "--json":
        opts.json = true;
        break;
      case "--quiet":
        opts.quiet = true;
        break;
      default:
        if (arg.startsWith("-")) {
          throw new Error(`Unknown option: ${arg}`);
        }
        opts.inputs.push(arg);
    }
  }
  if (opts.inPlace && opts.outDir) {
    throw new Error("Cannot combine --in-place with --out.");
  }
  return opts;
}
function isInsideDir(candidate, parentDir) {
  const rel = path.relative(path.resolve(parentDir), path.resolve(candidate));
  return rel === "" || !rel.startsWith("..") && !path.isAbsolute(rel);
}
function resolveImageTargetFormat(ext, choice) {
  if (choice !== "keep") return choice;
  if (ext === ".jpg" || ext === ".jpeg") return "jpeg";
  if (ext === ".webp") return "webp";
  return "png";
}
function extForFormat(format, originalExt) {
  if (format === "jpeg") return originalExt.toLowerCase() === ".jpeg" ? ".jpeg" : ".jpg";
  if (format === "webp") return ".webp";
  return ".png";
}
function defaultSingleFileOutput(inputPath, targetExt) {
  const dir = path.dirname(inputPath);
  const base = path.basename(inputPath, path.extname(inputPath));
  return path.join(dir, `${base}.clean${targetExt}`);
}
function collectFilesInDir(dir, recursive, excludeDir) {
  const results = [];
  const entries = fs.readdirSync(dir);
  entries.sort();
  for (const name of entries) {
    const full = path.join(dir, name);
    if (excludeDir && path.resolve(full) === path.resolve(excludeDir)) {
      continue;
    }
    let stat;
    try {
      stat = fs.lstatSync(full);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) {
      if (recursive) {
        results.push(...collectFilesInDir(full, true, excludeDir));
      }
    } else if (stat.isFile()) {
      results.push(full);
    }
  }
  return results;
}
function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}
function buildPlans(opts) {
  const plans = [];
  const skipped = [];
  const seenOutputs = /* @__PURE__ */ new Set();
  const registerPlan = (plan) => {
    const resolvedOut = path.resolve(plan.outputPath);
    if (seenOutputs.has(resolvedOut)) {
      skipped.push({
        input: plan.inputPath,
        output: plan.outputPath,
        kind: plan.kind,
        status: "skipped",
        reason: `Output path collision with an earlier file (${plan.outputPath})`
      });
      return;
    }
    seenOutputs.add(resolvedOut);
    plans.push(plan);
  };
  for (const rawInput of opts.inputs) {
    const inputPath = path.resolve(rawInput);
    if (!fs.existsSync(inputPath)) {
      skipped.push({
        input: inputPath,
        kind: "image",
        status: "failed",
        reason: "Path does not exist"
      });
      continue;
    }
    const stat = fs.lstatSync(inputPath);
    if (stat.isDirectory()) {
      const outBase = opts.inPlace ? inputPath : opts.outDir ?? path.join(path.dirname(inputPath), `${path.basename(inputPath)}-clean`);
      if (!opts.inPlace && path.resolve(outBase) === path.resolve(inputPath)) {
        throw new Error(`Refusing to write output into the same directory as input (${inputPath}) without --in-place.`);
      }
      const excludeDir = !opts.inPlace && isInsideDir(outBase, inputPath) ? outBase : void 0;
      const files = collectFilesInDir(inputPath, opts.recursive, excludeDir);
      for (const file of files) {
        const ext = path.extname(file).toLowerCase();
        const rel = path.relative(inputPath, file);
        const relDir = path.dirname(rel);
        const stem = path.basename(file, path.extname(file));
        if (VIDEO_EXTS.has(ext)) {
          skipped.push({
            input: file,
            kind: "video",
            status: "skipped",
            reason: "Video cleaning requires browser WebCodecs; open the web workspace for video files."
          });
          continue;
        }
        if (GIF_EXTS.has(ext)) {
          const outPath = opts.inPlace ? file : path.join(outBase, relDir, `${stem}.gif`);
          registerPlan({ inputPath: file, outputPath: outPath, kind: "gif" });
          continue;
        }
        if (IMAGE_EXTS.has(ext)) {
          const targetFormat = resolveImageTargetFormat(ext, opts.format);
          const outExt = opts.inPlace ? ext : extForFormat(targetFormat, ext);
          const outPath = opts.inPlace ? file : path.join(outBase, relDir, `${stem}${outExt}`);
          registerPlan({ inputPath: file, outputPath: outPath, kind: "image", targetFormat });
        }
      }
    } else if (stat.isFile()) {
      const ext = path.extname(inputPath).toLowerCase();
      const stem = path.basename(inputPath, path.extname(inputPath));
      if (VIDEO_EXTS.has(ext)) {
        skipped.push({
          input: inputPath,
          kind: "video",
          status: "skipped",
          reason: "Video cleaning requires browser WebCodecs; open the web workspace for video files."
        });
        continue;
      }
      if (GIF_EXTS.has(ext)) {
        const outPath = opts.inPlace ? inputPath : opts.outDir ? path.join(opts.outDir, `${stem}.gif`) : defaultSingleFileOutput(inputPath, ".gif");
        registerPlan({ inputPath, outputPath: outPath, kind: "gif" });
        continue;
      }
      if (IMAGE_EXTS.has(ext)) {
        const targetFormat = resolveImageTargetFormat(ext, opts.format);
        const outExt = opts.inPlace ? ext : extForFormat(targetFormat, ext);
        const outPath = opts.inPlace ? inputPath : opts.outDir ? path.join(opts.outDir, `${stem}${outExt}`) : defaultSingleFileOutput(inputPath, outExt);
        registerPlan({ inputPath, outputPath: outPath, kind: "image", targetFormat });
      } else {
        skipped.push({
          input: inputPath,
          kind: "image",
          status: "skipped",
          reason: `Unsupported file extension "${ext || "(none)"}"`
        });
      }
    }
  }
  return { plans, skipped };
}
async function runSingleJob(plan, opts) {
  if (opts.dryRun) {
    return {
      input: plan.inputPath,
      output: plan.outputPath,
      kind: plan.kind,
      status: "dry-run"
    };
  }
  try {
    const rawBuf = fs.readFileSync(plan.inputPath);
    const auditBefore = plan.kind === "gif" ? scanUint8ArrayProvenance(rawBuf) : scanBufferProvenance(rawBuf);
    let outBytes;
    let auditAfter;
    let executionTimeMs = 0;
    if (plan.kind === "gif") {
      const res = await processGifBuffer(rawBuf, {
        stripMetadata: opts.stripMetadata,
        disruptSignals: opts.disruptSignals,
        disruptionMode: opts.mode,
        disruptionStrength: opts.strength,
        removeVisibleBadge: opts.removeVisibleBadge,
        cornerHint: opts.cornerHint
      });
      outBytes = res.bytes;
      auditAfter = res.telemetry.provenanceAudit;
      executionTimeMs = res.telemetry.executionTimeMs;
    } else {
      const fmt = plan.targetFormat || "png";
      const res = await processImagePipeline(rawBuf, {
        stripMetadata: opts.stripMetadata,
        disruptSignals: opts.disruptSignals,
        disruptionMode: opts.mode,
        disruptionStrength: opts.strength,
        removeVisibleBadge: opts.removeVisibleBadge,
        cornerHint: opts.cornerHint,
        targetFormat: fmt,
        quality: opts.quality
      });
      outBytes = res.buffer;
      auditAfter = res.telemetry.provenanceAudit || scanBufferProvenance(res.buffer);
      executionTimeMs = res.telemetry.executionTimeMs;
    }
    fs.mkdirSync(path.dirname(plan.outputPath), { recursive: true });
    if (path.resolve(plan.outputPath) === path.resolve(plan.inputPath)) {
      const tmpPath = `${plan.outputPath}.tmp-${process.pid}-${Date.now()}`;
      try {
        fs.writeFileSync(tmpPath, outBytes);
        fs.renameSync(tmpPath, plan.outputPath);
      } catch (err) {
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch {
        }
        throw err;
      }
    } else {
      fs.writeFileSync(plan.outputPath, outBytes);
    }
    return {
      input: plan.inputPath,
      output: plan.outputPath,
      kind: plan.kind,
      status: "cleaned",
      originalBytes: rawBuf.length,
      processedBytes: outBytes.byteLength,
      executionTimeMs,
      auditBefore,
      auditAfter
    };
  } catch (err) {
    return {
      input: plan.inputPath,
      output: plan.outputPath,
      kind: plan.kind,
      status: "failed",
      reason: err?.message || String(err)
    };
  }
}
async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  const runner = async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  };
  const count = Math.max(1, Math.min(limit, items.length));
  await Promise.all(Array.from({ length: count }, () => runner()));
  return results;
}
async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`Error: ${err.message}
Run with --help for usage.
`);
    process.exit(2);
  }
  if (opts.help) {
    printHelp();
    process.exit(0);
  }
  if (opts.version) {
    process.stdout.write(`${VERSION}
`);
    process.exit(0);
  }
  if (opts.inputs.length === 0) {
    process.stderr.write("Error: provide at least one file or folder path.\nRun with --help for usage.\n");
    process.exit(2);
  }
  const startedAt = Date.now();
  let plans;
  let initialSkipped;
  try {
    const built = buildPlans(opts);
    plans = built.plans;
    initialSkipped = built.skipped;
  } catch (err) {
    process.stderr.write(`Error: ${err.message}
`);
    process.exit(2);
  }
  const results = [...initialSkipped];
  if (!opts.json && !opts.quiet) {
    process.stdout.write(
      `synthid-clean v${VERSION} | mode=${opts.mode} strength=${opts.strength}% fft=${getFftBackend()} | ${plans.length} file(s) queued
`
    );
  }
  const jobResults = await runWithConcurrency(plans, opts.concurrency, async (plan) => {
    const res = await runSingleJob(plan, opts);
    if (!opts.json && !opts.quiet) {
      if (res.status === "cleaned") {
        const auditLabel = res.auditAfter?.clean ? "clean" : "metadata-found";
        process.stdout.write(
          `  [OK] ${path.basename(res.input)} -> ${res.output} (${formatBytes(res.originalBytes || 0)} -> ${formatBytes(res.processedBytes || 0)}, audit=${auditLabel}, ${res.executionTimeMs}ms)
`
        );
      } else if (res.status === "dry-run") {
        process.stdout.write(`  [DRY] ${res.input} -> ${res.output}
`);
      } else if (res.status === "failed") {
        process.stderr.write(`  [FAIL] ${res.input}: ${res.reason}
`);
      }
    }
    return res;
  });
  results.push(...jobResults);
  const elapsedMs = Date.now() - startedAt;
  const cleaned = results.filter((r) => r.status === "cleaned").length;
  const dryRunCount = results.filter((r) => r.status === "dry-run").length;
  const skippedCount = results.filter((r) => r.status === "skipped").length;
  const failedCount = results.filter((r) => r.status === "failed").length;
  const auditDirty = results.filter((r) => r.status === "cleaned" && r.auditAfter && !r.auditAfter.clean).length;
  const summary = {
    version: VERSION,
    mode: opts.mode,
    strength: opts.strength,
    fftBackend: getFftBackend(),
    dryRun: opts.dryRun,
    elapsedMs,
    counts: {
      total: results.length,
      cleaned,
      dryRun: dryRunCount,
      skipped: skippedCount,
      failed: failedCount,
      auditDirty
    },
    files: results
  };
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}
`);
  } else if (!opts.quiet) {
    process.stdout.write(
      `Done in ${elapsedMs}ms: ${cleaned} cleaned, ${dryRunCount} dry-run, ${skippedCount} skipped, ${failedCount} failed` + (auditDirty > 0 ? `, ${auditDirty} still flagged by byte audit` : "") + "\n"
    );
    if (skippedCount > 0) {
      for (const s of results.filter((r) => r.status === "skipped")) {
        process.stdout.write(`  [SKIP] ${s.input}: ${s.reason}
`);
      }
    }
  }
  if (failedCount > 0) {
    process.exit(1);
  }
}
main().catch((err) => {
  process.stderr.write(`Fatal error: ${err?.message || err}
`);
  process.exit(1);
});
