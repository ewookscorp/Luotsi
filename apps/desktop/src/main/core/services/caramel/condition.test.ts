import { describe, expect, it } from 'vitest';
import { opusCondition } from './condition';
import { voice } from './signals.fixture';

const correlation = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) { ab += a[i]! * b[i]!; aa += a[i]! * a[i]!; bb += b[i]! * b[i]!; }
  return ab / Math.sqrt(aa * bb);
};

describe('opusCondition', () => {
  it("stays as close to the line as caramel.py's ffmpeg round trip does (0.85), in time and at the same length", () => {
    const x = Float64Array.from(voice(2, 140, 220, 0.5, 0.003, 31, [[0.8, 1.1]]));
    const y = opusCondition(x, 48_000);
    expect(y.length).toBe(x.length);
    expect(Math.abs(correlation(x, y) - 0.85)).toBeLessThan(0.02);
    const late = Float64Array.from(x.subarray(0, x.length - 48), (_, i) => y[i + 48]!);
    expect(correlation(x.subarray(0, x.length - 48), late)).toBeLessThan(correlation(x, y));
  });

  it('handles lines shorter than a frame', () => {
    const x = Float64Array.from(voice(0.005, 200, 200, 0.5, 0, 32));
    expect(opusCondition(x, 48_000).length).toBe(x.length);
  });

  it('runs at 48 kHz only', () => {
    expect(() => opusCondition(new Float64Array(10), 24_000)).toThrow('48000');
  });
});
