/**
 * Picks the best of several takes of one line: clear single-voice harmonics without creaky fry, quiet pauses without
 * murmur under them, a timbre close to the voice's, a length that agrees with the other takes, and a clean stop.
 * A port of caramel.py's `_score_candidates` (Caramel-2 by Cloudy, Apache-2.0). Pure, node only.
 */
import { median, pairwiseSum32, percentile, type Section, sosfilt } from './dsp';

/** One take: its latent patches (rows of `featDim` floats), its audio, and whether the model stopped on its own. */
export interface Take { patches: Float32Array; audio: Float32Array; stopped: boolean }

const RATE = 48_000;
/** scipy.signal.butter(3, [80, 3400], 'bandpass', fs=48000, output='sos') */
const SOS_VOICE: Section[] = [
  [0.006943801821902066, 0.013887603643804132, 0.006943801821902066, 1, -1.5005972555873819, 0.6588804861803759],
  [1, 0, -1, 1, -1.634420290156887, 0.6382977865575415],
  [1, -2, 1, 1, -1.9897271723243035, 0.9898386792150385],
];
/** scipy.signal.butter(3, [150, 3400], 'bandpass', fs=48000, output='sos') */
const SOS_MID: Section[] = [
  [0.006561986773132765, 0.01312397354626553, 0.006561986773132765, 1, -1.5134523924469516, 0.6702929876557594],
  [1, 0, -1, 1, -1.6374732201197375, 0.6447648420403876],
  [1, -2, 1, 1, -1.9810974239501877, 0.9814944027499259],
];
const WIN = 1440;
const HOP = 480;
const NFFT = 4096;
const LAG_LO = 120;
const LAG_HI = 738;
const FRY_LAG = 607;

const f32 = Math.fround;

/** The autocorrelation runs on complex FFTs of `M = NFFT / 2` points, the real frame packed two samples a point. */
const M = NFFT / 2;
const BITS = Math.log2(M);
const REV = Uint16Array.from({ length: M }, (_, i) => {
  let r = 0;
  for (let b = 0; b < BITS; b++) r |= ((i >> b) & 1) << (BITS - 1 - b);
  return r;
});
const COS = Float64Array.from({ length: M }, (_, k) => Math.cos((2 * Math.PI * k) / M));
const SIN = Float64Array.from({ length: M }, (_, k) => -Math.sin((2 * Math.PI * k) / M));
const WCOS = Float64Array.from({ length: M + 1 }, (_, k) => Math.cos((2 * Math.PI * k) / NFFT));
const WSIN = Float64Array.from({ length: M + 1 }, (_, k) => -Math.sin((2 * Math.PI * k) / NFFT));

/**
 * Forward FFT of bit-reversed `re`/`im` in place, radix 4 (two radix-2 stages per pass), the last stage radix 2.
 * Only the first `keep` outputs are guaranteed.
 */
function fft(re: Float64Array, im: Float64Array, keep = M): void {
  for (let s = 0; s < M; s += 4) {
    const r0 = re[s]!, i0 = im[s]!, r1 = re[s + 1]!, i1 = im[s + 1]!;
    const r2 = re[s + 2]!, i2 = im[s + 2]!, r3 = re[s + 3]!, i3 = im[s + 3]!;
    const ar = r0 + r1, ai = i0 + i1, br = r0 - r1, bi = i0 - i1;
    const cr = r2 + r3, ci = i2 + i3, dr = r2 - r3, di = i2 - i3;
    re[s] = ar + cr; im[s] = ai + ci;
    re[s + 2] = ar - cr; im[s + 2] = ai - ci;
    re[s + 1] = br + di; im[s + 1] = bi - dr;
    re[s + 3] = br - di; im[s + 3] = bi + dr;
  }
  let h = 4;
  for (; 4 * h <= M; h *= 4) {
    const block = 4 * h, step = M / block;
    for (let j = 0; j < h; j++) {
      const w1r = COS[2 * j * step]!, w1i = SIN[2 * j * step]!;
      const w2r = COS[j * step]!, w2i = SIN[j * step]!;
      const w3r = COS[3 * j * step]!, w3i = SIN[3 * j * step]!;
      for (let p0 = j; p0 < M; p0 += block) {
        const p1 = p0 + h, p2 = p1 + h, p3 = p2 + h;
        const x1r = re[p1]!, x1i = im[p1]!, x2r = re[p2]!, x2i = im[p2]!, x3r = re[p3]!, x3i = im[p3]!;
        const t1r = x1r * w1r - x1i * w1i, t1i = x1r * w1i + x1i * w1r;
        const t2r = x2r * w2r - x2i * w2i, t2i = x2r * w2i + x2i * w2r;
        const t3r = x3r * w3r - x3i * w3i, t3i = x3r * w3i + x3i * w3r;
        const x0r = re[p0]!, x0i = im[p0]!;
        const a0r = x0r + t1r, a0i = x0i + t1i, a1r = x0r - t1r, a1i = x0i - t1i;
        const sr = t2r + t3r, si = t2i + t3i, dr = t2r - t3r, di = t2i - t3i;
        re[p0] = a0r + sr; im[p0] = a0i + si;
        re[p2] = a0r - sr; im[p2] = a0i - si;
        re[p1] = a1r + di; im[p1] = a1i - dr;
        re[p3] = a1r - di; im[p3] = a1i + dr;
      }
    }
  }
  if (h < M) {
    const both = keep > h;
    for (let a = 0, end = both ? h : keep; a < end; a++) {
      const b = a + h;
      const wr = COS[a]!, wi = SIN[a]!;
      const br = re[b]!, bi = im[b]!;
      const xr = br * wr - bi * wi, xi = br * wi + bi * wr;
      const ar = re[a]!, ai = im[a]!;
      re[a] = ar + xr; im[a] = ai + xi;
      if (both) { re[b] = ar - xr; im[b] = ai - xi; }
    }
  }
}

/** Scratch for `autocorrelate`. */
const zr = new Float64Array(M), zi = new Float64Array(M), power = new Float64Array(M + 1);

/**
 * The autocorrelation of a real frame up to lag `out.length`, as numpy's irfft(|rfft(x, NFFT)|²): the frame packed
 * as complex pairs, one half-size FFT, unpacked to the power spectrum, and the same done backwards.
 */
function autocorrelate(x: Float64Array, out: Float64Array): void {
  zr.fill(0); zi.fill(0);
  for (let n = 0; 2 * n < x.length; n++) {
    const r = REV[n]!;
    zr[r] = x[2 * n]!;
    zi[r] = 2 * n + 1 < x.length ? x[2 * n + 1]! : 0;
  }
  fft(zr, zi);
  for (let k = 0; k <= M; k++) {
    const a = k % M, b = (M - k) % M;
    const er = (zr[a]! + zr[b]!) / 2, ei = (zi[a]! - zi[b]!) / 2;
    const or = (zi[a]! + zi[b]!) / 2, oi = -(zr[a]! - zr[b]!) / 2;
    const wr = WCOS[k]!, wi = WSIN[k]!;
    const xr = er + or * wr - oi * wi, xi = ei + or * wi + oi * wr;
    power[k] = xr * xr + xi * xi;
  }
  for (let k = 0; k < M; k++) {
    const p = power[k]!, q = power[M - k]!;
    const e = (p + q) / 2, o = (p - q) / 2;
    const r = REV[k]!;
    zr[r] = e + o * WSIN[k]!;
    zi[r] = -(o * WCOS[k]!);
  }
  fft(zr, zi, (out.length + 1) >> 1);
  for (let n = 0; 2 * n < out.length; n++) {
    out[2 * n] = zr[n]! / M;
    if (2 * n + 1 < out.length) out[2 * n + 1] = -zi[n]! / M;
  }
}

/** RMS of every frame of a float32 signal, in float32 as numpy computes it. */
function frameRms(s: Float32Array, frames: number): Float32Array {
  const sq = new Float32Array(s.length);
  for (let i = 0; i < s.length; i++) sq[i] = s[i]! * s[i]!;
  const out = new Float32Array(frames);
  for (let f = 0; f < frames; f++) out[f] = Math.sqrt(f32(pairwiseSum32(sq, f * HOP, WIN) / WIN));
  return out;
}

/** Harmonic clarity (median autocorrelation peak of voiced frames) and the share of frames that read as fry. */
function clarity(band: Float32Array, frames: number): { hnr: number; fry: number } {
  const rms = frameRms(band, frames);
  const cut = Math.max(0.012, 0.25 * (percentile(rms, 90, true) + 1e-8));
  const voiced: number[] = [];
  for (let f = 0; f < frames; f++) if (rms[f]! > cut) voiced.push(f);
  if (voiced.length < 4) return { hnr: 0, fry: 1 };
  const v = new Float64Array(WIN), ac = new Float64Array(LAG_HI);
  const peaks = new Float32Array(voiced.length);
  let fry = 0;
  voiced.forEach((f, i) => {
    const at = f * HOP;
    const mean = f32(pairwiseSum32(band, at, WIN) / WIN);
    for (let j = 0; j < WIN; j++) v[j] = f32(band[at + j]! - mean);
    autocorrelate(v, ac);
    const e0 = ac[0]! + 1e-8;
    let best = -Infinity, lag = 0;
    for (let k = LAG_LO; k < LAG_HI; k++) {
      const r = ac[k]! / e0;
      if (r > best) { best = r; lag = k; }
    }
    peaks[i] = best;
    if (lag > FRY_LAG) fry++;
  });
  return { hnr: median(peaks, true), fry: fry / voiced.length };
}

/** How loud the quietest stretches of the 150–3400 Hz band are next to its loud ones. */
function bleed(mid: Float32Array, frames: number): number {
  const rms = frameRms(mid, frames);
  const inner = rms.length > 40 ? rms.subarray(15, rms.length - 15) : rms;
  const p90 = percentile(inner, 90, true) + 1e-8;
  const p35 = percentile(inner, 35, true);
  const quiet = inner.filter((r) => r <= p35);
  return quiet.length ? percentile(quiet, 75, true) / p90 : 0;
}

/** The take's average loud patch, compared with the voice's reference vector (already unit length). */
function similarity(patches: Float32Array, ref: Float32Array, featDim: number): number {
  const rows = Math.floor(patches.length / featDim);
  const sq = new Float32Array(featDim);
  const norms = new Float32Array(rows);
  for (let r = 0; r < rows; r++) {
    for (let j = 0; j < featDim; j++) { const p = patches[r * featDim + j]!; sq[j] = p * p; }
    norms[r] = Math.sqrt(pairwiseSum32(sq, 0, featDim));
  }
  const p25 = rows > 4 ? percentile(norms, 25, true) : -Infinity;
  const sum = new Float32Array(featDim);
  let count = 0;
  for (let r = 0; r < rows; r++) {
    if (norms[r]! < p25) continue;
    for (let j = 0; j < featDim; j++) sum[j] = sum[j]! + patches[r * featDim + j]!;
    count++;
  }
  let dot = 0, nn = 0;
  for (let j = 0; j < featDim; j++) {
    const c = f32(sum[j]! / count);
    dot += c * ref[j]!;
    nn += c * c;
  }
  return f32(f32(dot) / f32(f32(Math.sqrt(nn)) + 1e-8));
}

/** The voice's reference vector at unit length, as float32. */
function unit(refVec: Float32Array): Float32Array {
  let nn = 0;
  for (const v of refVec) nn += v * v;
  const d = f32(f32(Math.sqrt(nn)) + 1e-8);
  return refVec.map((v) => v / d);
}

/**
 * Every take's score (higher is better), or null for a take too short to judge (under 120 ms). The scores weigh
 * harmonic clarity, fry, pause bleed, timbre, length against the other takes, and whether the take stopped.
 */
export function scoreTakes(takes: Take[], refVec: Float32Array, featDim = 64, rate = RATE): (number | null)[] {
  if (rate !== RATE) throw new Error(`Take scoring runs at ${RATE} Hz, not ${rate}`);
  const ref = unit(refVec);
  const clean = takes.filter((t) => t.stopped).map((t) => t.audio.length / rate);
  const medDur = median(clean.length ? clean : takes.map((t) => t.audio.length / rate));
  return takes.map(({ patches, audio, stopped }) => {
    if (audio.length < WIN * 4) return null;
    const frames = Math.floor((audio.length - WIN) / HOP) + 1;
    const { hnr, fry } = clarity(new Float32Array(sosfilt(SOS_VOICE, audio)), frames);
    const bleedPen = Math.max(0, bleed(new Float32Array(sosfilt(SOS_MID, audio)), frames) - 0.03);
    const sim = similarity(patches, ref, featDim);
    const durDev = Math.abs(audio.length / rate - medDur) / Math.max(medDur, 1);
    return 2.6 * hnr - 2.2 * fry - 3.5 * bleedPen + 1.6 * sim - 2.2 * durDev - (stopped ? 0 : 3.5);
  });
}

/** The index of the best take (0 for a single take, or when none is long enough to judge). */
export function bestTake(takes: Take[], refVec: Float32Array, featDim = 64, rate = RATE): number {
  if (takes.length === 1) return 0;
  let best = 0, bestScore = -1e9;
  scoreTakes(takes, refVec, featDim, rate).forEach((s, i) => {
    if (s !== null && s > bestScore) { best = i; bestScore = s; }
  });
  return best;
}
