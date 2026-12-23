/**
 * Deterministic test signals for the Caramel-2 parity tests: a harmonic voice-like tone with a slow pitch glide, a
 * syllable envelope, optional silent gaps, noise from a 32-bit LCG and optional clipping, and pseudo-random patches.
 * The reference numbers in the tests came from the same generators written in Python, sample for sample.
 */

const SR = 48_000;

/** A 32-bit linear congruential generator: uniform floats in [0, 1). */
export function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function voice(seconds: number, f0a: number, f0b: number, level: number, noise: number, seed: number, gaps: [number, number][] = [], clip = 0): Float32Array {
  const n = Math.round(seconds * SR);
  const r = lcg(seed);
  const out = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    ph += (2 * Math.PI * (f0a + (f0b - f0a) * i / n)) / SR;
    const s = 0.5 * Math.sin(ph) + 0.3 * Math.sin(2 * ph) + 0.15 * Math.sin(3 * ph) + 0.08 * Math.sin(5 * ph);
    let env = 0.55 - 0.45 * Math.cos(2 * Math.PI * 3.3 * t);
    for (const [a, b] of gaps) if (a <= t && t < b) env = 0;
    let v = level * s * env + noise * (2 * r() - 1);
    if (clip > 0) v = Math.max(-1, Math.min(1, v * clip));
    out[i] = v;
  }
  return out;
}

export function patches(rows: number, seed: number, bias: number, dim = 64): Float32Array {
  const r = lcg(seed);
  const out = new Float32Array(rows * dim);
  for (let i = 0; i < rows; i++) for (let j = 0; j < dim; j++) out[i * dim + j] = (2 * r() - 1) + bias * Math.sin(0.37 * j + 1);
  return out;
}
