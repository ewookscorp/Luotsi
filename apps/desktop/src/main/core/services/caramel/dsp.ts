/**
 * The numpy and scipy pieces Caramel-2's take scoring and mastering lean on, computed the way those libraries compute
 * them (order of operations, single-precision steps where the reference runs in float32) so results line up. Pure.
 */

const f32 = Math.fround;

/** A second-order section: b0, b1, b2, a0 (1), a1, a2, as scipy's `sos` rows. */
export type Section = readonly [number, number, number, number, number, number];

/** scipy.signal.sosfilt from rest, in float64 (sections run sample by sample, in pairs, so their recursions overlap). */
export function sosfilt(sos: readonly Section[], x: ArrayLike<number>): Float64Array {
  const y = new Float64Array(x);
  for (let s = 0; s < sos.length; s += 2) {
    const [b0, b1, b2, , a1, a2] = sos[s]!;
    const next = sos[s + 1];
    if (!next) {
      let z0 = 0, z1 = 0;
      for (let n = 0; n < y.length; n++) {
        const xn = y[n]!;
        const yn = b0 * xn + z0;
        z0 = b1 * xn - a1 * yn + z1;
        z1 = b2 * xn - a2 * yn;
        y[n] = yn;
      }
      continue;
    }
    const [c0, c1, c2, , d1, d2] = next;
    let z0 = 0, z1 = 0, w0 = 0, w1 = 0;
    for (let n = 0; n < y.length; n++) {
      const xn = y[n]!;
      const v = b0 * xn + z0;
      z0 = b1 * xn - a1 * v + z1;
      z1 = b2 * xn - a2 * v;
      const yn = c0 * v + w0;
      w0 = c1 * v - d1 * yn + w1;
      w1 = c2 * v - d2 * yn;
      y[n] = yn;
    }
  }
  return y;
}

/** scipy.signal.lfilter for a biquad (direct form II transposed, from rest), normalized by `a[0]`. */
export function lfilter(b: readonly [number, number, number], a: readonly [number, number, number], x: ArrayLike<number>): Float64Array {
  const a0 = a[0];
  const b0 = b[0] / a0, b1 = b[1] / a0, b2 = b[2] / a0, a1 = a[1] / a0, a2 = a[2] / a0;
  const y = new Float64Array(x.length);
  let z0 = 0, z1 = 0;
  for (let n = 0; n < x.length; n++) {
    const xn = x[n]!;
    const yn = z0 + b0 * xn;
    z0 = z1 + b1 * xn - a1 * yn;
    z1 = b2 * xn - a2 * yn;
    y[n] = yn;
  }
  return y;
}

/** numpy's pairwise sum of `x[from .. from + n)` in float64. */
export function pairwiseSum(x: ArrayLike<number>, from: number, n: number): number {
  if (n < 8) {
    let s = 0;
    for (let i = 0; i < n; i++) s += x[from + i]!;
    return s;
  }
  if (n <= 128) {
    let r0 = x[from]!, r1 = x[from + 1]!, r2 = x[from + 2]!, r3 = x[from + 3]!;
    let r4 = x[from + 4]!, r5 = x[from + 5]!, r6 = x[from + 6]!, r7 = x[from + 7]!;
    let i = 8;
    for (const end = n - (n % 8); i < end; i += 8) {
      const o = from + i;
      r0 += x[o]!; r1 += x[o + 1]!; r2 += x[o + 2]!; r3 += x[o + 3]!;
      r4 += x[o + 4]!; r5 += x[o + 5]!; r6 += x[o + 6]!; r7 += x[o + 7]!;
    }
    let s = ((r0 + r1) + (r2 + r3)) + ((r4 + r5) + (r6 + r7));
    for (; i < n; i++) s += x[from + i]!;
    return s;
  }
  let n2 = Math.floor(n / 2);
  n2 -= n2 % 8;
  return pairwiseSum(x, from, n2) + pairwiseSum(x, from + n2, n - n2);
}

/** numpy's pairwise sum of a float32 array, every step rounded to float32 as numpy adds them. */
export function pairwiseSum32(x: Float32Array, from: number, n: number): number {
  if (n < 8) {
    let s = 0;
    for (let i = 0; i < n; i++) s = f32(s + x[from + i]!);
    return s;
  }
  if (n <= 128) {
    let r0 = x[from]!, r1 = x[from + 1]!, r2 = x[from + 2]!, r3 = x[from + 3]!;
    let r4 = x[from + 4]!, r5 = x[from + 5]!, r6 = x[from + 6]!, r7 = x[from + 7]!;
    let i = 8;
    for (const end = n - (n % 8); i < end; i += 8) {
      const o = from + i;
      r0 = f32(r0 + x[o]!); r1 = f32(r1 + x[o + 1]!); r2 = f32(r2 + x[o + 2]!); r3 = f32(r3 + x[o + 3]!);
      r4 = f32(r4 + x[o + 4]!); r5 = f32(r5 + x[o + 5]!); r6 = f32(r6 + x[o + 6]!); r7 = f32(r7 + x[o + 7]!);
    }
    let s = f32(f32(f32(r0 + r1) + f32(r2 + r3)) + f32(f32(r4 + r5) + f32(r6 + r7)));
    for (; i < n; i++) s = f32(s + x[from + i]!);
    return s;
  }
  let n2 = Math.floor(n / 2);
  n2 -= n2 % 8;
  return f32(pairwiseSum32(x, from, n2) + pairwiseSum32(x, from + n2, n - n2));
}

/** numpy.percentile (linear), `single` for a float32 array (numpy then interpolates in float32). */
export function percentile(x: ArrayLike<number>, q: number, single = false): number {
  const n = x.length;
  if (!n) return NaN;
  const s = new Float64Array(x).sort();
  const r = single ? f32 : (v: number) => v;
  const qq = r(q / 100);
  const v = r((n - 1) * qq);
  if (v >= n - 1) return s[n - 1]!;
  if (v < 0) return s[0]!;
  const lo = Math.floor(v);
  const t = r(v - lo);
  const a = s[lo]!, b = s[lo + 1]!;
  const d = r(b - a);
  return t >= 0.5 ? r(b - r(d * r(1 - t))) : r(a + r(d * t));
}

/** numpy.median, `single` for a float32 array. */
export function median(x: ArrayLike<number>, single = false): number {
  const n = x.length;
  if (!n) return NaN;
  const s = new Float64Array(x).sort();
  const h = n >> 1;
  if (n % 2) return s[h]!;
  return single ? f32(f32(s[h - 1]! + s[h]!) / 2) : (s[h - 1]! + s[h]!) / 2;
}

/** Python's round(): halves go to the even neighbour. */
export function roundHalfEven(v: number): number {
  const r = Math.round(v);
  return Math.abs(v % 1) === 0.5 && r % 2 ? r - 1 : r;
}
