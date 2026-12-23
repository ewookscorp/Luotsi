/**
 * Masters a finished line: a 72 Hz high-pass, a +1 dB presence lift at 2.7 kHz, an optional conditioning pass, then
 * one gain to -16 LUFS with a smooth limiter under a -1.35 dBFS ceiling. A port of caramel.py's `_master_audio`
 * (Caramel-2 by Cloudy, Apache-2.0), in float64, with pyloudnorm's BS.1770-4 meter. Pure, node only.
 */
import { lfilter, pairwiseSum, roundHalfEven, sosfilt } from './dsp';

const TARGET_LUFS = -16;
const CEILING = 10 ** (-1.35 / 20);
const MAX_GAIN = 24;

/** pyloudnorm's RBJ biquad, normalized by a0. */
function biquad(type: 'high_shelf' | 'high_pass', gainDb: number, q: number, fc: number, rate: number): [[number, number, number], [number, number, number]] {
  const A = 10 ** (gainDb / 40);
  const w0 = 2 * Math.PI * (fc / rate);
  const alpha = Math.sin(w0) / (2 * q);
  const c = Math.cos(w0);
  let b: [number, number, number], a: [number, number, number];
  if (type === 'high_shelf') {
    b = [A * ((A + 1) + (A - 1) * c + 2 * Math.sqrt(A) * alpha), -2 * A * ((A - 1) + (A + 1) * c), A * ((A + 1) + (A - 1) * c - 2 * Math.sqrt(A) * alpha)];
    a = [(A + 1) - (A - 1) * c + 2 * Math.sqrt(A) * alpha, 2 * ((A - 1) - (A + 1) * c), (A + 1) - (A - 1) * c - 2 * Math.sqrt(A) * alpha];
  } else {
    b = [(1 + c) / 2, -(1 + c), (1 + c) / 2];
    a = [1 + alpha, -2 * c, 1 - alpha];
  }
  const a0 = a[0];
  return [[b[0] / a0, b[1] / a0, b[2] / a0], [a[0] / a0, a[1] / a0, a[2] / a0]];
}

/**
 * Integrated loudness in LUFS as pyloudnorm 0.2.0 measures mono audio: K-weighting, 400 ms blocks with 75% overlap,
 * gated at -70 LUFS and then 10 LU under the gated mean. -Infinity when nothing passes the gates.
 */
export function integratedLoudness(x: Float64Array, rate: number): number {
  if (x.length < 0.4 * rate) throw new Error('Audio must have length greater than the block size.');
  const [sb, sa] = biquad('high_shelf', 4, 1 / Math.sqrt(2), 1500, rate);
  const [hb, ha] = biquad('high_pass', 0, 0.5, 38, rate);
  const k = lfilter(hb, ha, lfilter(sb, sa, x));
  const sq = k.map((v) => v * v);
  const tg = 0.4, step = 1 - 0.75;
  const blocks = Math.trunc(roundHalfEven((x.length / rate - tg) / (tg * step))) + 1;
  const z = new Float64Array(blocks);
  const l = new Float64Array(blocks);
  for (let j = 0; j < blocks; j++) {
    const lo = Math.min(Math.trunc(tg * (j * step) * rate), sq.length);
    const hi = Math.min(Math.trunc(tg * (j * step + 1) * rate), sq.length);
    z[j] = (1 / (tg * rate)) * pairwiseSum(sq, lo, Math.max(0, hi - lo));
    l[j] = -0.691 + 10 * Math.log10(z[j]!);
  }
  const gatedMean = (keep: (lj: number) => boolean): number => {
    const kept = z.filter((_, j) => keep(l[j]!));
    return kept.length ? pairwiseSum(kept, 0, kept.length) / kept.length : NaN;
  };
  const gammaR = -0.691 + 10 * Math.log10(gatedMean((lj) => lj >= -70)) - 10;
  const mean = gatedMean((lj) => lj > gammaR && lj > -70);
  return -0.691 + 10 * Math.log10(Number.isNaN(mean) ? 0 : mean);
}

/** Loudness of `y` padded with silence to at least 400 ms, as the mastering measures it. */
function loudness(y: Float64Array, rate: number): number {
  const min = roundHalfEven(rate * 0.4);
  if (y.length >= min) return integratedLoudness(y, rate);
  const padded = new Float64Array(min);
  padded.set(y);
  return integratedLoudness(padded, rate);
}

/** scipy.ndimage.minimum_filter1d(x, 45, origin=10, mode='nearest'): the minimum of x[i - 32 .. i + 12]. */
function holdMinimum(x: Float64Array): Float64Array {
  const n = x.length;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let m = Infinity;
    for (let j = i - 32; j <= i + 12; j++) {
      const v = x[j < 0 ? 0 : j >= n ? n - 1 : j]!;
      if (v < m) m = v;
    }
    out[i] = m;
  }
  return out;
}

/** scipy.ndimage.gaussian_filter1d(x, 4, truncate=2.5, mode='nearest') */
const GAUSS = (() => {
  const w = Float64Array.from({ length: 21 }, (_, i) => Math.exp((-0.5 / 16) * (i - 10) ** 2));
  const s = pairwiseSum(w, 0, w.length);
  return w.map((v) => v / s);
})();
function smoothGaussian(x: Float64Array): Float64Array {
  const n = x.length;
  const at = (j: number): number => x[j < 0 ? 0 : j >= n ? n - 1 : j]!;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let acc = at(i) * GAUSS[10]!;
    for (let j = -10; j < 0; j++) acc += (at(i + j) + at(i - j)) * GAUSS[10 + j]!;
    out[i] = acc;
  }
  return out;
}

/** numpy.interp of `fp` (at 0, 1, 2, …) at `i / size` for every sample index. */
function envelope(fp: Float64Array, length: number, size: number): Float64Array {
  const out = new Float64Array(length);
  const last = fp.length - 1;
  for (let i = 0; i < length; i++) {
    const x = i / size;
    if (x >= last) { out[i] = fp[last]!; continue; }
    const j = Math.floor(x);
    const slope = fp[j + 1]! - fp[j]!;
    out[i] = slope * (x - j) + fp[j]!;
  }
  return out;
}

/**
 * The mastered line. `condition` stands in for the reference's lossy voice round trip (`opusCondition`): it gets the
 * filtered line scaled to peak at most 0.8 and returns it processed at the same rate.
 */
export function masterAudio(audio: Float32Array, rate = 48_000, o: { condition?: (x: Float64Array, rate: number) => Float64Array } = {}): Float32Array {
  const x = new Float64Array(audio);
  let maxAbs = 0;
  for (const v of x) maxAbs = Math.max(maxAbs, Math.abs(v));
  if (maxAbs < 0.001) return new Float32Array(x);

  const k = Math.tan((Math.PI * 72) / rate);
  const norm = 1 / (1 + Math.SQRT2 * k + k * k);
  let y = sosfilt([[norm, -2 * norm, norm, 1, 2 * (k * k - 1) * norm, (1 - Math.SQRT2 * k + k * k) * norm]], x);
  const w = (2 * Math.PI * 2700) / rate;
  const a = 10 ** (1 / 40);
  const alpha = Math.sin(w) / 1.6;
  const mid = -2 * Math.cos(w);
  y = lfilter([1 + alpha * a, mid, 1 - alpha * a], [1 + alpha / a, mid, 1 - alpha / a], y);

  if (o.condition) {
    let peak = 0;
    for (const v of y) peak = Math.max(peak, Math.abs(v));
    const scale = Math.min(1, 0.8 / Math.max(peak, 1e-9));
    const done = o.condition(y.map((v) => v * scale), rate);
    const back = new Float64Array(y.length);
    for (let i = 0; i < back.length && i < done.length; i++) back[i] = done[i]! / scale;
    y = back;
  }

  const before = loudness(y, rate);
  let gain = Number.isFinite(before) && before > -55 ? Math.min(MAX_GAIN, TARGET_LUFS - before) : 0;
  const size = Math.floor(rate / 1000);
  const peaks = new Float64Array(Math.ceil(y.length / size));
  for (let i = 0; i < y.length; i++) {
    const b = Math.floor(i / size);
    peaks[b] = Math.max(peaks[b]!, Math.abs(y[i]!));
  }
  let out = y;
  for (let iter = 0; iter < 3; iter++) {
    const factor = 10 ** (gain / 20);
    const trim = peaks.map((p) => Math.min(0, 20 * Math.log10(CEILING / Math.max(p * factor, 1e-9))));
    if (trim.some((t) => t < 0)) {
      const env = envelope(smoothGaussian(holdMinimum(trim)), y.length, size);
      out = y.map((v, i) => v * 10 ** ((gain + env[i]!) / 20));
    } else {
      out = y.map((v) => v * factor);
    }
    const after = loudness(out, rate);
    if (!Number.isFinite(after) || !Number.isFinite(before) || before <= -55 || gain >= MAX_GAIN || TARGET_LUFS - after < 0.06) break;
    gain = Math.min(MAX_GAIN, gain + TARGET_LUFS - after);
  }
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  return new Float32Array(peak > CEILING ? out.map((v) => v * (CEILING / peak)) : out);
}
