#![no_std]

#[cfg(target_arch = "wasm32")]
use core::arch::wasm32::{
    f32x4, f32x4_add, f32x4_mul, f32x4_splat, f32x4_sub, v128, v128_load, v128_store,
};
use core::panic::PanicInfo;

#[panic_handler]
fn panic(_info: &PanicInfo) -> ! {
    loop {}
}

const PI: f32 = core::f32::consts::PI;
const FRAC_PI_2: f32 = core::f32::consts::FRAC_PI_2;
const TWO_PI: f32 = core::f32::consts::TAU;

/// Returns a 16-byte-aligned linear-memory offset guaranteed to sit above
/// the WASM shadow stack and static data segments.
#[no_mangle]
pub extern "C" fn heap_base() -> usize {
    #[cfg(target_arch = "wasm32")]
    {
        extern "C" {
            static __heap_base: u8;
        }
        let raw = unsafe { &__heap_base as *const u8 as usize };
        (raw + 15) & !15
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        0
    }
}

/// Returns required scratch buffer length in `f32` elements for `fft2d_f32`.
/// Uses 4-row parallel SIMD buffer (`8 * nx`) and 16-column cache-line strip (`32 * ny`).
#[no_mangle]
pub extern "C" fn fft2d_scratch_floats(nx: usize, ny: usize) -> usize {
    let row_buf = nx.saturating_mul(8);
    let col_buf = ny.saturating_mul(32);
    if row_buf > col_buf {
        row_buf
    } else {
        col_buf
    }
}

/// Fast `sin`/`cos` for `x` in `[-PI, PI]` using symmetry reduction to `[-PI/2, PI/2]`
/// and degree-9 / degree-8 minimax-like Taylor polynomials (max error < 1e-6).
#[inline(always)]
fn sin_cos_f32(mut x: f32) -> (f32, f32) {
    // Wrap into [-PI, PI]
    if x > PI {
        x -= TWO_PI;
    } else if x < -PI {
        x += TWO_PI;
    }

    let mut sign_cos = 1.0f32;
    if x > FRAC_PI_2 {
        x = PI - x;
        sign_cos = -1.0;
    } else if x < -FRAC_PI_2 {
        x = -PI - x;
        sign_cos = -1.0;
    }

    let x2 = x * x;
    let s = x
        * (1.0
            + x2 * (-0.16666667
                + x2 * (0.008333331
                    + x2 * (-0.00019840874 + x2 * 2.7525562e-6))));
    let c = sign_cos
        * (1.0
            + x2 * (-0.5
                + x2 * (0.041666664
                    + x2 * (-0.0013888889
                        + x2 * (2.4801587e-5 - x2 * 2.7557319e-7)))));
    (s, c)
}

#[inline(always)]
fn xorshift32(state: &mut u32) -> u32 {
    let mut x = *state;
    if x == 0 {
        x = 0x6d2b79f5;
    }
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    *state = x;
    x
}

#[inline(always)]
fn next_phase(state: &mut u32) -> f32 {
    let u = (xorshift32(state) as f32) * (1.0 / 4294967296.0);
    (u * 2.0 - 1.0) * PI
}

/// Fast rational-exponential `tanh(x)` approximation clamped smoothly to `[-1, 1]`.
#[inline(always)]
fn fast_tanh(x: f32) -> f32 {
    if x >= 4.0 {
        return 1.0;
    }
    if x <= -4.0 {
        return -1.0;
    }
    let x2 = x * x;
    let num = x * (135135.0 + x2 * (17325.0 + x2 * (378.0 + x2)));
    let den = 135135.0 + x2 * (62370.0 + x2 * (3150.0 + x2 * 28.0));
    num / den
}

#[inline(always)]
fn bit_rev(i: usize, shift: u32) -> usize {
    i.reverse_bits() >> shift
}

/// Scalar 1D radix-2 Cooley-Tukey FFT on strided buffer (used for small dimensions < 4).
#[inline(never)]
unsafe fn fft1d_scalar(
    re: *mut f32,
    im: *mut f32,
    n: usize,
    stride: usize,
    tw_re: *const f32,
    tw_im: *const f32,
    inv: bool,
) {
    let shift = usize::BITS - n.trailing_zeros();
    for i in 0..n {
        let j = bit_rev(i, shift);
        if i < j {
            let pi = i * stride;
            let pj = j * stride;
            let tr = *re.add(pi);
            *re.add(pi) = *re.add(pj);
            *re.add(pj) = tr;
            let ti = *im.add(pi);
            *im.add(pi) = *im.add(pj);
            *im.add(pj) = ti;
        }
    }

    let sign = if inv { -1.0f32 } else { 1.0f32 };
    let mut len = 2;
    while len <= n {
        let half = len >> 1;
        let step = n / len;
        let mut i = 0;
        while i < n {
            let mut j = 0;
            let mut tw_idx = 0;
            while j < half {
                let wr = *tw_re.add(tw_idx);
                let wi = *tw_im.add(tw_idx) * sign;
                let u_idx = (i + j) * stride;
                let v_idx = (i + j + half) * stride;
                let ur = *re.add(u_idx);
                let ui = *im.add(u_idx);
                let vr = *re.add(v_idx);
                let vi = *im.add(v_idx);
                let tr = vr * wr - vi * wi;
                let ti = vr * wi + vi * wr;
                *re.add(u_idx) = ur + tr;
                *im.add(u_idx) = ui + ti;
                *re.add(v_idx) = ur - tr;
                *im.add(v_idx) = ui - ti;
                j += 1;
                tw_idx += step;
            }
            i += len;
        }
        len <<= 1;
    }

    if inv {
        let scale = 1.0 / (n as f32);
        for i in 0..n {
            let idx = i * stride;
            *re.add(idx) *= scale;
            *im.add(idx) *= scale;
        }
    }
}

/// Core 4-lane SIMD radix-2 Cooley-Tukey FFT on packed `[n][4]` AoSoA buffer.
/// Processes 4 independent length-`n` FFTs simultaneously with zero horizontal shuffles.
#[cfg(target_arch = "wasm32")]
#[inline(always)]
unsafe fn fft1d_x4_packed(
    buf_re: *mut v128,
    buf_im: *mut v128,
    n: usize,
    tw_re: *const f32,
    tw_im: *const f32,
    inv: bool,
) {
    let sign = if inv { -1.0f32 } else { 1.0f32 };

    // Stage len = 2 specialized (twiddle = 1 + 0i)
    let mut i = 0;
    while i < n {
        let ur = *buf_re.add(i);
        let ui = *buf_im.add(i);
        let vr = *buf_re.add(i + 1);
        let vi = *buf_im.add(i + 1);
        *buf_re.add(i) = f32x4_add(ur, vr);
        *buf_im.add(i) = f32x4_add(ui, vi);
        *buf_re.add(i + 1) = f32x4_sub(ur, vr);
        *buf_im.add(i + 1) = f32x4_sub(ui, vi);
        i += 2;
    }

    // Stage len = 4 specialized (twiddles = 1 and ±i)
    if n >= 4 {
        let mut i = 0;
        while i < n {
            // j = 0 (wr=1, wi=0)
            let ur0 = *buf_re.add(i);
            let ui0 = *buf_im.add(i);
            let vr0 = *buf_re.add(i + 2);
            let vi0 = *buf_im.add(i + 2);
            *buf_re.add(i) = f32x4_add(ur0, vr0);
            *buf_im.add(i) = f32x4_add(ui0, vi0);
            *buf_re.add(i + 2) = f32x4_sub(ur0, vr0);
            *buf_im.add(i + 2) = f32x4_sub(ui0, vi0);

            // j = 1 (wr=0, wi=-1 forward / +1 inverse)
            let ur1 = *buf_re.add(i + 1);
            let ui1 = *buf_im.add(i + 1);
            let vr1 = *buf_re.add(i + 3);
            let vi1 = *buf_im.add(i + 3);
            let tr1 = if inv {
                f32x4_sub(f32x4_splat(0.0), vi1)
            } else {
                vi1
            };
            let ti1 = if inv {
                vr1
            } else {
                f32x4_sub(f32x4_splat(0.0), vr1)
            };
            *buf_re.add(i + 1) = f32x4_add(ur1, tr1);
            *buf_im.add(i + 1) = f32x4_add(ui1, ti1);
            *buf_re.add(i + 3) = f32x4_sub(ur1, tr1);
            *buf_im.add(i + 3) = f32x4_sub(ui1, ti1);
            i += 4;
        }
    }

    let mut len = 8;
    while len <= n {
        let half = len >> 1;
        let step = n / len;
        let mut i = 0;
        while i < n {
            // j = 0 fast path (twiddle = 1 + 0i)
            {
                let ur = *buf_re.add(i);
                let ui = *buf_im.add(i);
                let vr = *buf_re.add(i + half);
                let vi = *buf_im.add(i + half);
                *buf_re.add(i) = f32x4_add(ur, vr);
                *buf_im.add(i) = f32x4_add(ui, vi);
                *buf_re.add(i + half) = f32x4_sub(ur, vr);
                *buf_im.add(i + half) = f32x4_sub(ui, vi);
            }

            let mut j = 1;
            let mut tw_idx = step;
            while j < half {
                let wr = f32x4_splat(*tw_re.add(tw_idx));
                let wi = f32x4_splat(*tw_im.add(tw_idx) * sign);
                let u_ptr_r = buf_re.add(i + j);
                let u_ptr_i = buf_im.add(i + j);
                let v_ptr_r = buf_re.add(i + j + half);
                let v_ptr_i = buf_im.add(i + j + half);
                let ur = *u_ptr_r;
                let ui = *u_ptr_i;
                let vr = *v_ptr_r;
                let vi = *v_ptr_i;
                let tr = f32x4_sub(f32x4_mul(vr, wr), f32x4_mul(vi, wi));
                let ti = f32x4_add(f32x4_mul(vr, wi), f32x4_mul(vi, wr));
                *u_ptr_r = f32x4_add(ur, tr);
                *u_ptr_i = f32x4_add(ui, ti);
                *v_ptr_r = f32x4_sub(ur, tr);
                *v_ptr_i = f32x4_sub(ui, ti);
                j += 1;
                tw_idx += step;
            }
            i += len;
        }
        len <<= 1;
    }
}

/// Rectangular in-place 2D complex FFT using WebAssembly SIMD (`v128` `f32x4`).
/// `tw_x_*` hold `nx / 2` forward twiddle entries (`cos(-2*pi*k/nx)`, `sin(-2*pi*k/nx)`).
/// `tw_y_*` hold `ny / 2` forward twiddle entries.
/// `scratch_ptr` must hold at least `fft2d_scratch_floats(nx, ny)` floats (16-byte aligned).
#[no_mangle]
pub unsafe extern "C" fn fft2d_f32(
    re: *mut f32,
    im: *mut f32,
    nx: usize,
    ny: usize,
    tw_x_re: *const f32,
    tw_x_im: *const f32,
    tw_y_re: *const f32,
    tw_y_im: *const f32,
    scratch_ptr: *mut f32,
    inv: u32,
) -> u32 {
    if nx < 2 || ny < 2 || !nx.is_power_of_two() || !ny.is_power_of_two() {
        return 1;
    }
    let is_inv = inv != 0;

    #[cfg(target_arch = "wasm32")]
    {
        // Pass 1: Row FFTs (4 rows at a time into L1-resident packed [nx][4] buffers)
        if ny >= 4 {
            let buf_re = scratch_ptr as *mut v128;
            let buf_im = (scratch_ptr as *mut v128).add(nx);
            let shift_x = usize::BITS - nx.trailing_zeros();
            let scale_x = f32x4_splat(1.0 / (nx as f32));

            let mut y = 0;
            while y < ny {
                let r0 = y * nx;
                let r1 = (y + 1) * nx;
                let r2 = (y + 2) * nx;
                let r3 = (y + 3) * nx;

                for x in 0..nx {
                    let bx = bit_rev(x, shift_x);
                    *buf_re.add(bx) = f32x4(
                        *re.add(r0 + x),
                        *re.add(r1 + x),
                        *re.add(r2 + x),
                        *re.add(r3 + x),
                    );
                    *buf_im.add(bx) = f32x4(
                        *im.add(r0 + x),
                        *im.add(r1 + x),
                        *im.add(r2 + x),
                        *im.add(r3 + x),
                    );
                }

                fft1d_x4_packed(buf_re, buf_im, nx, tw_x_re, tw_x_im, is_inv);

                let mut tmp_r = [0.0f32; 4];
                let mut tmp_i = [0.0f32; 4];
                for x in 0..nx {
                    let mut vr = *buf_re.add(x);
                    let mut vi = *buf_im.add(x);
                    if is_inv {
                        vr = f32x4_mul(vr, scale_x);
                        vi = f32x4_mul(vi, scale_x);
                    }
                    v128_store(tmp_r.as_mut_ptr() as *mut v128, vr);
                    v128_store(tmp_i.as_mut_ptr() as *mut v128, vi);
                    *re.add(r0 + x) = tmp_r[0];
                    *re.add(r1 + x) = tmp_r[1];
                    *re.add(r2 + x) = tmp_r[2];
                    *re.add(r3 + x) = tmp_r[3];
                    *im.add(r0 + x) = tmp_i[0];
                    *im.add(r1 + x) = tmp_i[1];
                    *im.add(r2 + x) = tmp_i[2];
                    *im.add(r3 + x) = tmp_i[3];
                }

                y += 4;
            }
        } else {
            for y in 0..ny {
                let off = y * nx;
                fft1d_scalar(re.add(off), im.add(off), nx, 1, tw_x_re, tw_x_im, is_inv);
            }
        }

        // Pass 2: Column FFTs using 16-column cache-line-aligned strips (4 x f32x4 = 64 bytes/row)
        let shift_y = usize::BITS - ny.trailing_zeros();
        let scale_y = f32x4_splat(1.0 / (ny as f32));
        let mut x = 0;

        if nx >= 16 {
            let re0 = scratch_ptr as *mut v128;
            let re1 = re0.add(ny);
            let re2 = re1.add(ny);
            let re3 = re2.add(ny);
            let im0 = re3.add(ny);
            let im1 = im0.add(ny);
            let im2 = im1.add(ny);
            let im3 = im2.add(ny);

            while x + 16 <= nx {
                for y in 0..ny {
                    let by = bit_rev(y, shift_y);
                    let row_off = y * nx + x;
                    *re0.add(by) = v128_load(re.add(row_off) as *const v128);
                    *re1.add(by) = v128_load(re.add(row_off + 4) as *const v128);
                    *re2.add(by) = v128_load(re.add(row_off + 8) as *const v128);
                    *re3.add(by) = v128_load(re.add(row_off + 12) as *const v128);

                    *im0.add(by) = v128_load(im.add(row_off) as *const v128);
                    *im1.add(by) = v128_load(im.add(row_off + 4) as *const v128);
                    *im2.add(by) = v128_load(im.add(row_off + 8) as *const v128);
                    *im3.add(by) = v128_load(im.add(row_off + 12) as *const v128);
                }

                fft1d_x4_packed(re0, im0, ny, tw_y_re, tw_y_im, is_inv);
                fft1d_x4_packed(re1, im1, ny, tw_y_re, tw_y_im, is_inv);
                fft1d_x4_packed(re2, im2, ny, tw_y_re, tw_y_im, is_inv);
                fft1d_x4_packed(re3, im3, ny, tw_y_re, tw_y_im, is_inv);

                if is_inv {
                    for y in 0..ny {
                        let row_off = y * nx + x;
                        v128_store(re.add(row_off) as *mut v128, f32x4_mul(*re0.add(y), scale_y));
                        v128_store(re.add(row_off + 4) as *mut v128, f32x4_mul(*re1.add(y), scale_y));
                        v128_store(re.add(row_off + 8) as *mut v128, f32x4_mul(*re2.add(y), scale_y));
                        v128_store(re.add(row_off + 12) as *mut v128, f32x4_mul(*re3.add(y), scale_y));

                        v128_store(im.add(row_off) as *mut v128, f32x4_mul(*im0.add(y), scale_y));
                        v128_store(im.add(row_off + 4) as *mut v128, f32x4_mul(*im1.add(y), scale_y));
                        v128_store(im.add(row_off + 8) as *mut v128, f32x4_mul(*im2.add(y), scale_y));
                        v128_store(im.add(row_off + 12) as *mut v128, f32x4_mul(*im3.add(y), scale_y));
                    }
                } else {
                    for y in 0..ny {
                        let row_off = y * nx + x;
                        v128_store(re.add(row_off) as *mut v128, *re0.add(y));
                        v128_store(re.add(row_off + 4) as *mut v128, *re1.add(y));
                        v128_store(re.add(row_off + 8) as *mut v128, *re2.add(y));
                        v128_store(re.add(row_off + 12) as *mut v128, *re3.add(y));

                        v128_store(im.add(row_off) as *mut v128, *im0.add(y));
                        v128_store(im.add(row_off + 4) as *mut v128, *im1.add(y));
                        v128_store(im.add(row_off + 8) as *mut v128, *im2.add(y));
                        v128_store(im.add(row_off + 12) as *mut v128, *im3.add(y));
                    }
                }
                x += 16;
            }
        }

        if nx >= 4 {
            let buf_re = scratch_ptr as *mut v128;
            let buf_im = buf_re.add(ny);
            while x + 4 <= nx {
                for y in 0..ny {
                    let by = bit_rev(y, shift_y);
                    let row_off = y * nx + x;
                    *buf_re.add(by) = v128_load(re.add(row_off) as *const v128);
                    *buf_im.add(by) = v128_load(im.add(row_off) as *const v128);
                }
                fft1d_x4_packed(buf_re, buf_im, ny, tw_y_re, tw_y_im, is_inv);
                for y in 0..ny {
                    let row_off = y * nx + x;
                    let mut vr = *buf_re.add(y);
                    let mut vi = *buf_im.add(y);
                    if is_inv {
                        vr = f32x4_mul(vr, scale_y);
                        vi = f32x4_mul(vi, scale_y);
                    }
                    v128_store(re.add(row_off) as *mut v128, vr);
                    v128_store(im.add(row_off) as *mut v128, vi);
                }
                x += 4;
            }
        } else {
            while x < nx {
                fft1d_scalar(re.add(x), im.add(x), ny, nx, tw_y_re, tw_y_im, is_inv);
                x += 1;
            }
        }

        0
    }

    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = scratch_ptr;
        for y in 0..ny {
            let off = y * nx;
            fft1d_scalar(re.add(off), im.add(off), nx, 1, tw_x_re, tw_x_im, is_inv);
        }
        for x in 0..nx {
            fft1d_scalar(re.add(x), im.add(x), ny, nx, tw_y_re, tw_y_im, is_inv);
        }
        0
    }
}

/// Applies Hermitian-symmetric Fourier phase scrambling inside the pixel-wavelength
/// band `[min_period, max_period]` on an `nx x ny` spectrum, keeping DC and Nyquist
/// self-conjugate bins strictly real-valued.
#[no_mangle]
pub unsafe extern "C" fn scramble_spectrum_f32(
    re: *mut f32,
    im: *mut f32,
    nx: usize,
    ny: usize,
    min_period: f32,
    max_period: f32,
    seed: u32,
) {
    if nx < 2 || ny < 2 || min_period <= 0.0 || max_period < min_period {
        return;
    }

    let min_f = 1.0 / max_period;
    let max_f = 1.0 / min_period;
    let min_f2 = min_f * min_f;
    let max_f2 = max_f * max_f;
    let inv_nx = 1.0 / (nx as f32);
    let inv_ny = 1.0 / (ny as f32);
    let half_x = nx >> 1;
    let half_y = ny >> 1;
    let mut rng = if seed == 0 { 0x9e3779b9 } else { seed };

    for ky in 0..=half_y {
        let kv = ky as f32;
        let fy = kv * inv_ny;
        let fy2 = fy * fy;
        let is_real_row = ky == 0 || ky == half_y;
        let kx_limit = if is_real_row { half_x + 1 } else { nx };

        for kx in 0..kx_limit {
            let ku = if kx <= half_x {
                kx as f32
            } else {
                (kx as isize - nx as isize) as f32
            };
            let fx = ku * inv_nx;
            let f2 = fx * fx + fy2;
            if f2 < min_f2 || f2 > max_f2 {
                continue;
            }

            let idx = ky * nx + kx;
            let rv = *re.add(idx);
            let iv = *im.add(idx);
            let mag = libm_sqrt_f32(rv * rv + iv * iv);
            let is_self_conj = is_real_row && (kx == 0 || kx == half_x);

            if is_self_conj {
                // Keep DC / Nyquist self-conjugate bins strictly real-valued.
                let sgn = if (xorshift32(&mut rng) & 1) == 0 {
                    1.0f32
                } else {
                    -1.0f32
                };
                *re.add(idx) = mag * sgn;
                *im.add(idx) = 0.0;
            } else {
                let phi = next_phase(&mut rng);
                let (s, c) = sin_cos_f32(phi);
                let new_re = mag * c;
                let new_im = mag * s;
                *re.add(idx) = new_re;
                *im.add(idx) = new_im;

                let conj_x = (nx - kx) % nx;
                let conj_y = (ny - ky) % ny;
                let conj_idx = conj_y * nx + conj_x;
                *re.add(conj_idx) = new_re;
                *im.add(conj_idx) = -new_im;
            }
        }
    }
}

#[inline(always)]
fn libm_sqrt_f32(x: f32) -> f32 {
    if x <= 0.0 {
        return 0.0;
    }
    #[cfg(target_arch = "wasm32")]
    {
        core::arch::wasm32::f32x4_extract_lane::<0>(core::arch::wasm32::f32x4_sqrt(f32x4_splat(x)))
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let mut g = x;
        for _ in 0..8 {
            g = 0.5 * (g + x / g);
        }
        g
    }
}

/// Fused mirror-padded plane extraction -> SIMD 2D FFT -> Hermitian multi-band scramble
/// -> inverse SIMD 2D FFT -> soft `tanh` bounded delta returned in-place in `plane`.
#[no_mangle]
pub unsafe extern "C" fn phase_scramble_plane_f32(
    plane: *mut f32,
    w: usize,
    h: usize,
    re: *mut f32,
    im: *mut f32,
    nx: usize,
    ny: usize,
    tw_x_re: *const f32,
    tw_x_im: *const f32,
    tw_y_re: *const f32,
    tw_y_im: *const f32,
    scratch_ptr: *mut f32,
    min_period: f32,
    max_period: f32,
    max_delta: f32,
    seed: u32,
) -> u32 {
    if w == 0 || h == 0 || max_delta <= 0.0 {
        return 0;
    }

    // Populate mirror-padded complex plane (im = 0)
    for y in 0..ny {
        let src_y = if y < h {
            y
        } else {
            let m = (y - h) % h;
            (h - 1) - m
        };
        let src_row = src_y * w;
        let dst_row = y * nx;
        for x in 0..nx {
            let src_x = if x < w {
                x
            } else {
                let m = (x - w) % w;
                (w - 1) - m
            };
            *re.add(dst_row + x) = *plane.add(src_row + src_x);
            *im.add(dst_row + x) = 0.0;
        }
    }

    let rc = fft2d_f32(
        re,
        im,
        nx,
        ny,
        tw_x_re,
        tw_x_im,
        tw_y_re,
        tw_y_im,
        scratch_ptr,
        0,
    );
    if rc != 0 {
        return rc;
    }

    scramble_spectrum_f32(re, im, nx, ny, min_period, max_period, seed);

    let rc2 = fft2d_f32(
        re,
        im,
        nx,
        ny,
        tw_x_re,
        tw_x_im,
        tw_y_re,
        tw_y_im,
        scratch_ptr,
        1,
    );
    if rc2 != 0 {
        return rc2;
    }

    let inv_max_delta = 1.0 / max_delta;
    for y in 0..h {
        let dst_row = y * w;
        let src_row = y * nx;
        for x in 0..w {
            let raw_delta = *re.add(src_row + x) - *plane.add(dst_row + x);
            *plane.add(dst_row + x) = max_delta * fast_tanh(raw_delta * inv_max_delta);
        }
    }

    0
}
