import { FFT_SIMD_WASM_BASE64 } from './fftWasmBinary';

export type FftBackend = 'wasm-simd' | 'js-fallback';

export interface FourierScrambleOptions {
  /** Soft tanh clamp for luminance (Y) delta in [0..255] units. Default: 2.5 */
  maxDelta?: number;
  /** Minimum spatial wavelength in pixels (inclusive). Default: 16 */
  minPeriod?: number;
  /** Maximum spatial wavelength in pixels (inclusive). Default: 32 */
  maxPeriod?: number;
  /** Optional soft tanh clamp for chrominance (Cb/Cr) phase scramble. Default: 0 (disabled) */
  chromaMaxDelta?: number;
  /** Minimum wavelength in pixels for chrominance scrambling. Default: minPeriod */
  chromaMinPeriod?: number;
  /** Maximum wavelength in pixels for chrominance scrambling. Default: maxPeriod */
  chromaMaxPeriod?: number;
  /** Optional deterministic PRNG seed for reproducible tests. */
  seed?: number;
  /** Force pure-JS reference fallback (used for parity tests & benchmarks). */
  forceJsFallback?: boolean;
}

interface WasmFftExports {
  memory: WebAssembly.Memory;
  heap_base: () => number;
  fft2d_scratch_floats: (nx: number, ny: number) => number;
  fft2d_f32: (
    re: number,
    im: number,
    nx: number,
    ny: number,
    twXRe: number,
    twXIm: number,
    twYRe: number,
    twYIm: number,
    scratch: number,
    inv: number
  ) => number;
  scramble_spectrum_f32: (
    re: number,
    im: number,
    nx: number,
    ny: number,
    minPeriod: number,
    maxPeriod: number,
    seed: number
  ) => void;
  phase_scramble_plane_f32: (
    plane: number,
    w: number,
    h: number,
    re: number,
    im: number,
    nx: number,
    ny: number,
    twXRe: number,
    twXIm: number,
    twYRe: number,
    twYIm: number,
    scratch: number,
    minPeriod: number,
    maxPeriod: number,
    maxDelta: number,
    seed: number
  ) => number;
}

const WASM_PAGE_BYTES = 65536;

let cachedExports: WasmFftExports | null | undefined;
let cachedHeapBase = 0;
const twiddleCache = new Map<number, { re: Float32Array; im: Float32Array }>();

function decodeBase64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function getWasmExports(): WasmFftExports | null {
  if (cachedExports !== undefined) return cachedExports;
  try {
    if (typeof WebAssembly === 'undefined') {
      cachedExports = null;
      return null;
    }
    const bytes = decodeBase64ToBytes(FFT_SIMD_WASM_BASE64);
    if (!WebAssembly.validate(bytes as BufferSource)) {
      cachedExports = null;
      return null;
    }
    const mod = new WebAssembly.Module(bytes as BufferSource);
    const inst = new WebAssembly.Instance(mod, {});
    const exp = inst.exports as unknown as WasmFftExports;
    cachedHeapBase = exp.heap_base();
    cachedExports = exp;
    return exp;
  } catch {
    cachedExports = null;
    return null;
  }
}

export function getFftBackend(): FftBackend {
  return getWasmExports() ? 'wasm-simd' : 'js-fallback';
}

export function nextPow2Min2(n: number): number {
  let p = 2;
  while (p < n) p <<= 1;
  return p;
}

function getTwiddles(n: number): { re: Float32Array; im: Float32Array } {
  let entry = twiddleCache.get(n);
  if (!entry) {
    const half = n >> 1;
    const re = new Float32Array(half);
    const im = new Float32Array(half);
    const step = (-2 * Math.PI) / n;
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

function align16(offset: number): number {
  return (offset + 15) & ~15;
}

function tryEnsureWasmBytes(exp: WasmFftExports, requiredBytes: number): boolean {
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

function makeSeed(override?: number): number {
  if (override !== undefined) return (override >>> 0) || 0x9e3779b9;
  return ((Math.random() * 0xffffffff) >>> 0) || 0x9e3779b9;
}

function xorshift32(state: { s: number }): number {
  let x = state.s >>> 0;
  if (x === 0) x = 0x6d2b79f5;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  state.s = x >>> 0;
  return state.s;
}

// ---------------------------------------------------------------------------
// Pure-JS reference fallback (for non-SIMD runtimes & parity verification)
// ---------------------------------------------------------------------------

function fft1dJs(
  re: Float32Array,
  im: Float32Array,
  offset: number,
  stride: number,
  n: number,
  twRe: Float32Array,
  twIm: Float32Array,
  inv: boolean
): void {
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

function fft2dJs(re: Float32Array, im: Float32Array, nx: number, ny: number, inv: boolean): void {
  const twX = getTwiddles(nx);
  const twY = getTwiddles(ny);
  for (let y = 0; y < ny; y++) {
    fft1dJs(re, im, y * nx, 1, nx, twX.re, twX.im, inv);
  }
  for (let x = 0; x < nx; x++) {
    fft1dJs(re, im, x, nx, ny, twY.re, twY.im, inv);
  }
}

function scrambleSpectrumJs(
  re: Float32Array,
  im: Float32Array,
  nx: number,
  ny: number,
  minPeriod: number,
  maxPeriod: number,
  seed: number
): void {
  const minF = 1 / maxPeriod;
  const maxF = 1 / minPeriod;
  const minF2 = minF * minF;
  const maxF2 = maxF * maxF;
  const halfX = nx >> 1;
  const halfY = ny >> 1;
  const invNx = 1 / nx;
  const invNy = 1 / ny;
  const rng = { s: seed >>> 0 || 0x9e3779b9 };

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

function phaseScramblePlaneJs(
  plane: Float32Array,
  w: number,
  h: number,
  re: Float32Array,
  im: Float32Array,
  nx: number,
  ny: number,
  minPeriod: number,
  maxPeriod: number,
  maxDelta: number,
  seed: number
): void {
  for (let y = 0; y < ny; y++) {
    const srcY = y < h ? y : h - 1 - ((y - h) % h);
    const srcRow = srcY * w;
    const dstRow = y * nx;
    for (let x = 0; x < nx; x++) {
      const srcX = x < w ? x : w - 1 - ((x - w) % w);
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

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Computes an in-place rectangular power-of-two 2D complex FFT on `re`/`im` Float32Arrays,
 * using the WebAssembly SIMD (`f32x4`) kernel when supported and falling back to pure JS.
 */
export function fft2dComplex(
  re: Float32Array,
  im: Float32Array,
  nx: number,
  ny: number,
  inv: boolean = false,
  forceJsFallback: boolean = false
): FftBackend {
  const exp = forceJsFallback ? null : getWasmExports();
  if (!exp) {
    fft2dJs(re, im, nx, ny, inv);
    return 'js-fallback';
  }

  const len = nx * ny;
  const twX = getTwiddles(nx);
  const twY = getTwiddles(ny);
  const scratchFloats = exp.fft2d_scratch_floats(nx, ny);

  let cursor = align16(cachedHeapBase);
  const reOff = cursor;
  cursor = align16(cursor + len * 4);
  const imOff = cursor;
  cursor = align16(cursor + len * 4);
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

  if (!tryEnsureWasmBytes(exp, cursor)) {
    fft2dJs(re, im, nx, ny, inv);
    return 'js-fallback';
  }

  const mem = exp.memory.buffer;
  new Float32Array(mem, reOff, len).set(re);
  new Float32Array(mem, imOff, len).set(im);
  new Float32Array(mem, twXReOff, twX.re.length).set(twX.re);
  new Float32Array(mem, twXImOff, twX.im.length).set(twX.im);
  new Float32Array(mem, twYReOff, twY.re.length).set(twY.re);
  new Float32Array(mem, twYImOff, twY.im.length).set(twY.im);

  const rc = exp.fft2d_f32(
    reOff,
    imOff,
    nx,
    ny,
    twXReOff,
    twXImOff,
    twYReOff,
    twYImOff,
    scratchOff,
    inv ? 1 : 0
  );
  if (rc !== 0) {
    throw new Error(`WASM SIMD FFT failed with code ${rc} for ${nx}x${ny}`);
  }

  const outMem = exp.memory.buffer;
  re.set(new Float32Array(outMem, reOff, len));
  im.set(new Float32Array(outMem, imOff, len));
  return 'wasm-simd';
}

/**
 * Bounded multi-band Fourier phase scramble on Luminance (Y) and optionally Chrominance (Cb/Cr).
 * Uses rectangular power-of-two WebAssembly SIMD 2D FFT (`4096x2048` for 4K UHD instead of square
 * `4096x4096`), Hermitian-symmetric phase randomization with real-valued DC/Nyquist bins, and
 * soft `tanh` clamping to suppress visible mottling.
 */
export function applyBoundedFourierScrambleRgba(
  pixels: Uint8ClampedArray,
  w: number,
  h: number,
  channels: number = 4,
  options: FourierScrambleOptions = {}
): { output: Uint8ClampedArray; backend: FftBackend } {
  const maxDelta = options.maxDelta ?? 2.5;
  const minPeriod = options.minPeriod ?? 16;
  const maxPeriod = options.maxPeriod ?? 32;
  const chromaMaxDelta = options.chromaMaxDelta ?? 0;
  const chromaMinPeriod = options.chromaMinPeriod ?? minPeriod;
  const chromaMaxPeriod = options.chromaMaxPeriod ?? maxPeriod;
  const seed = makeSeed(options.seed);

  const output = new Uint8ClampedArray(pixels.length);
  output.set(pixels);

  if (w < 2 || h < 2 || (maxDelta <= 0 && chromaMaxDelta <= 0)) {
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

      const runPlane = (curMinP: number, curMaxP: number, curMaxDelta: number, curSeed: number) => {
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

      // 1. Luminance (Y) delta
      let dY: Float32Array | null = null;
      if (maxDelta > 0) {
        for (let i = 0; i < count; i++) {
          const p = i * channels;
          planeView[i] = 0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2];
        }
        runPlane(minPeriod, maxPeriod, maxDelta, seed);
        dY = new Float32Array(planeView);
      }

      // 2. Chrominance (Cb / Cr) deltas reusing the exact same WASM buffers
      let dCb: Float32Array | null = null;
      let dCr: Float32Array | null = null;
      if (hasChroma) {
        for (let i = 0; i < count; i++) {
          const p = i * channels;
          planeView[i] = -0.168736 * pixels[p] - 0.331264 * pixels[p + 1] + 0.5 * pixels[p + 2];
        }
        runPlane(chromaMinPeriod, chromaMaxPeriod, chromaMaxDelta, (seed ^ 0x517cc1b7) >>> 0);
        dCb = new Float32Array(planeView);

        for (let i = 0; i < count; i++) {
          const p = i * channels;
          planeView[i] = 0.5 * pixels[p] - 0.418688 * pixels[p + 1] - 0.081312 * pixels[p + 2];
        }
        runPlane(chromaMinPeriod, chromaMaxPeriod, chromaMaxDelta, (seed ^ 0x85ebca6b) >>> 0);
        dCr = new Float32Array(planeView);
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

      return { output, backend: 'wasm-simd' };
    }
  }

  // Pure-JS fallback path
  const plane = new Float32Array(count);
  const re = new Float32Array(fftLen);
  const im = new Float32Array(fftLen);

  let dY: Float32Array | null = null;
  if (maxDelta > 0) {
    for (let i = 0; i < count; i++) {
      const p = i * channels;
      plane[i] = 0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2];
    }
    phaseScramblePlaneJs(plane, w, h, re, im, nx, ny, minPeriod, maxPeriod, maxDelta, seed);
    dY = new Float32Array(plane);
  }

  let dCb: Float32Array | null = null;
  let dCr: Float32Array | null = null;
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
      (seed ^ 0x517cc1b7) >>> 0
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
      (seed ^ 0x85ebca6b) >>> 0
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

  return { output, backend: 'js-fallback' };
}
