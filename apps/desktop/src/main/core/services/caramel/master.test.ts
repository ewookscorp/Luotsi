import { describe, expect, it } from 'vitest';
import { integratedLoudness, masterAudio } from './master';
import { voice } from './signals.fixture';

type Args = [seconds: number, f0a: number, f0b: number, level: number, noise: number, seed: number];

/**
 * Lines and what caramel.py's `_master_audio` makes of them with the conditioning pass off (numpy 2.2.6,
 * scipy 1.15.3, pyloudnorm 0.2.0): length, loudness in and out, peak, and samples at fixed indices.
 */
const CASES: { name: string; args: Args; gaps?: [number, number][]; clip?: number; inLufs: number; length: number; lufs: number; peak: number; at: number[]; values: number[] }[] = [
  {
    name: 'a quiet three seconds with a pause', args: [3, 140, 220, 0.3, 0.003, 11], gaps: [[1, 1.4]], inLufs: -23.26133235798916,
    length: 144000, lufs: -16, peak: 0.663729966, at: [0, 1, 100, 1000, 4800, 9999, 12000, 19199, 24000, 33333, 47999, 60000, 72000, 95999, 110000, 143999],
    values: [-0.00114601722, 0.00185858528, -0.015109675, -0.0266964938, 0.380226374, -0.192551956, -0.0916697234, 0.381496131, -0.108506657, -0.0843195543, -0.0782808363, 0.00425292645, 0.0377282798, -0.0671750009, -0.329236567, 0.0479540415],
  },
  {
    name: 'a line shorter than a loudness block', args: [0.25, 200, 180, 0.2, 0.002, 12], inLufs: -27.464708051407452,
    length: 12000, lufs: -16, peak: 0.69201833, at: [0, 1, 100, 1000, 4800, 9999],
    values: [-6.5299464e-05, 0.00572731625, -0.00315486384, 0.0765255541, -0.145011798, -0.164297059],
  },
  {
    name: 'a clipped, loud line', args: [2, 120, 160, 0.9, 0.01, 13], clip: 2.5, inLufs: -6.677912683707519,
    length: 96000, lufs: -16, peak: 0.606752276, at: [0, 1, 100, 1000, 4800, 9999, 12000, 19199, 24000, 33333, 47999, 60000, 72000, 95999],
    values: [-0.00214839051, 0.00409409311, -0.0105487006, -0.0308764875, 0.428589225, -0.0736912563, -0.0628078356, -0.166354477, -0.190124616, 0.303747177, 0.262824714, -0.0374851339, -0.0245609693, 0.266319841],
  },
  {
    name: 'a line too quiet to normalize', args: [1.5, 220, 260, 0.004, 0.0005, 14], inLufs: -59.34525738908064,
    length: 72000, lufs: -59.30914343, peak: 0.00404293463, at: [0, 1, 100, 1000, 4800, 9999, 12000, 19199, 24000, 33333, 47999, 60000],
    values: [-0.000239355402, 9.0054069e-05, 0.000213529551, -9.56434233e-05, 0.00211794535, 0.000214569009, -0.00102057867, 0.00221818453, -0.000229371988, 0.00160945137, -0.000597767183, -0.000713897462],
  },
  {
    name: 'near silence, returned as it is', args: [1, 200, 200, 0.0005, 0.0001, 16], inLufs: -Infinity,
    length: 48000, lufs: -Infinity, peak: 0.000455532718, at: [0, 1, 100, 1000, 4800, 9999, 12000, 19199, 24000, 33333, 47999],
    values: [-4.89962258e-05, 5.10502941e-05, 7.36610309e-06, -1.39269423e-06, 8.69421128e-05, -7.80984483e-05, 1.77574827e-06, 6.3211337e-05, 7.13899353e-05, -0.000157033821, -1.50627902e-05],
  },
  {
    name: 'a noisy line with long gaps and a pitch sweep', args: [2.5, 100, 300, 0.5, 0.05, 15], gaps: [[0.2, 0.9], [1.5, 2.2]], inLufs: -20.982797087956058,
    length: 120000, lufs: -16.04413778, peak: 0.856051683, at: [0, 1, 100, 1000, 4800, 9999, 12000, 19199, 24000, 33333, 47999, 60000, 72000, 95999, 110000],
    values: [-0.0447301045, 0.0291948449, -0.0713925213, 0.088629894, -0.12151093, -0.0719535723, -0.0278498903, 0.016935166, 0.0235191751, -0.0150870644, 0.291482955, -0.147692665, 0.106363758, -0.0877373368, 0.317128986],
  },
];

const padded = (x: ArrayLike<number>): Float64Array => {
  const out = new Float64Array(Math.max(19_200, x.length));
  out.set(x);
  return out;
};
const peakOf = (x: ArrayLike<number>): number => { let p = 0; for (let i = 0; i < x.length; i++) p = Math.max(p, Math.abs(x[i]!)); return p; };
const close = (got: number, want: number, tol: number) => (Number.isFinite(want) ? expect(Math.abs(got - want)).toBeLessThan(tol) : expect(got).toBe(want));

describe('masterAudio', () => {
  it.each(CASES)('$name', ({ args, gaps, clip, inLufs, length, lufs, peak, at, values }) => {
    const x = voice(...args, gaps, clip);
    close(integratedLoudness(padded(x), 48_000), inLufs, 1e-3);
    const y = masterAudio(x);
    expect(y.length).toBe(length);
    close(integratedLoudness(padded(y), 48_000), lufs, 1e-3);
    expect(Math.abs(peakOf(y) - peak)).toBeLessThan(1e-5);
    at.forEach((i, k) => expect(Math.abs(y[i]! - values[k]!)).toBeLessThan(1e-5));
  });

  it('hands the conditioning pass the filtered line under 0.8 peak and undoes the scaling', () => {
    const x = voice(1.5, 150, 200, 0.9, 0.01, 21, [], 2);
    let seen = 0;
    const same = masterAudio(x, 48_000, { condition: (y) => { seen = peakOf(y); return y; } });
    expect(seen).toBeCloseTo(0.8, 12);
    const plain = masterAudio(x);
    expect(same.length).toBe(plain.length);
    expect(peakOf(same.map((v, i) => v - plain[i]!))).toBeLessThan(1e-6);
  });

  it('pads a short conditioning result and cuts a long one', () => {
    const x = voice(1, 150, 200, 0.3, 0.003, 22);
    expect(masterAudio(x, 48_000, { condition: (y) => y.subarray(0, y.length - 100) }).length).toBe(x.length);
    expect(masterAudio(x, 48_000, { condition: (y) => { const z = new Float64Array(y.length + 500); z.set(y); return z; } }).length).toBe(x.length);
  });
});
