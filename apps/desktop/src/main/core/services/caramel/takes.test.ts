import { describe, expect, it } from 'vitest';
import { patches, voice } from './signals.fixture';
import { bestTake, scoreTakes, type Take } from './takes';

interface Spec { sec: number; f0a: number; f0b: number; level: number; noise: number; seed: number; gaps?: [number, number][]; stopped: boolean; bias: number; rows: number }

const take = (s: Spec): Take => ({ audio: voice(s.sec, s.f0a, s.f0b, s.level, s.noise, s.seed, s.gaps), patches: patches(s.rows, s.seed + 100, s.bias), stopped: s.stopped });
const ref = patches(1, 999, 1);
const base = { f0a: 180, f0b: 200, level: 0.3, noise: 0.002, stopped: true, bias: 1 };

/** Take sets with the scores and pick caramel.py's `_score_candidates` gives for them (numpy 2.2.6, scipy 1.15.3). */
const SETS: { name: string; takes: Spec[]; best: number; scores: (number | null)[] }[] = [
  {
    name: 'a clean take beats a murmuring, a creaky and an unfinished one',
    takes: [
      { ...base, sec: 3, f0a: 170, f0b: 210, seed: 21, gaps: [[1, 1.3]], rows: 37 },
      { ...base, sec: 3, f0a: 170, f0b: 210, noise: 0.05, seed: 22, gaps: [[1, 1.3]], rows: 37 },
      { ...base, sec: 3, f0a: 70, f0b: 72, seed: 23, gaps: [[1, 1.3]], rows: 37 },
      { ...base, sec: 3, f0a: 170, f0b: 210, seed: 24, gaps: [[1, 1.3]], stopped: false, rows: 37 },
    ],
    best: 0,
    scores: [2.7642280274, 2.63165112899, -0.201630691834, -0.758522549261],
  },
  {
    name: 'noise loses to a clean take',
    takes: [
      { ...base, sec: 2, f0a: 150, f0b: 190, noise: 0.08, seed: 31, bias: 0.5, rows: 25 },
      { ...base, sec: 2.1, f0a: 150, f0b: 190, noise: 0.003, seed: 32, bias: 0.5, rows: 26 },
      { ...base, sec: 2, f0a: 150, f0b: 190, noise: 0.003, seed: 33, bias: 0, rows: 25 },
    ],
    best: 1,
    scores: [2.15829566325, 2.34226647962, 1.38905418257],
  },
  {
    name: 'the timbre closest to the voice wins',
    takes: [
      { ...base, sec: 1.5, f0a: 200, f0b: 230, level: 0.25, seed: 41, bias: 0, rows: 18 },
      { ...base, sec: 1.5, f0a: 200, f0b: 230, level: 0.25, seed: 41, bias: 2, rows: 18 },
      { ...base, sec: 1.5, f0a: 200, f0b: 230, level: 0.25, seed: 41, bias: -1, rows: 18 },
    ],
    best: 1,
    scores: [1.02368259485, 2.54863951262, 0.215879083235],
  },
  {
    name: 'a take far longer than the rest loses',
    takes: [
      { ...base, sec: 2, seed: 51, rows: 25 },
      { ...base, sec: 4, seed: 52, rows: 50 },
      { ...base, sec: 2.05, seed: 53, rows: 25 },
      { ...base, sec: 1.95, seed: 54, rows: 24 },
    ],
    best: 0,
    scores: [2.4841384466, 0.327721737649, 2.46427656494, 2.35782053809],
  },
  {
    name: 'a take too short to judge is skipped',
    takes: [
      { ...base, sec: 0.1, seed: 61, rows: 1 },
      { ...base, sec: 1, seed: 62, stopped: false, rows: 12 },
      { ...base, sec: 1.2, f0a: 90, f0b: 95, noise: 0.03, seed: 63, stopped: false, rows: 3 },
    ],
    best: 1,
    scores: [null, -3.21637914239, -4.21774668714],
  },
  {
    name: 'with nothing long enough, the first take',
    takes: [{ ...base, sec: 0.05, seed: 71, rows: 1 }, { ...base, sec: 0.1, seed: 72, rows: 1 }],
    best: 0,
    scores: [null, null],
  },
];

describe('takes', () => {
  it.each(SETS)('$name', ({ takes, best, scores }) => {
    const t = takes.map(take);
    const got = scoreTakes(t, ref);
    got.forEach((s, i) => {
      const want = scores[i];
      if (want === null || want === undefined) expect(s).toBeNull();
      else expect(Math.abs(s! - want)).toBeLessThan(2e-6 * Math.abs(want));
    });
    expect(bestTake(t, ref)).toBe(best);
  });

  it('takes the only take without scoring it', () => {
    expect(bestTake([take({ ...base, sec: 0.01, seed: 1, rows: 1 })], ref)).toBe(0);
  });

  it('runs at 48 kHz only', () => {
    expect(() => scoreTakes([take({ ...base, sec: 1, seed: 1, rows: 12 })], ref, 64, 24_000)).toThrow('48000');
  });
});
