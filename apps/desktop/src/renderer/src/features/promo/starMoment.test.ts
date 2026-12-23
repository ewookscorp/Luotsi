import { describe, expect, it } from 'vitest';
import { starPromptOpensNow, type StarMoment } from './starMoment';

const free: StarMoment = { available: true, onboarded: true, loaded: true, inFront: true, settled: true, busy: false };

describe('starPromptOpensNow', () => {
  it('opens in a quiet moment', () => {
    expect(starPromptOpensNow(free)).toBe(true);
  });
  it('waits for anything else on screen, a bot at work or asking, and the first minute', () => {
    for (const k of ['onboarded', 'loaded', 'inFront', 'settled'] as const) expect(starPromptOpensNow({ ...free, [k]: false })).toBe(false);
    expect(starPromptOpensNow({ ...free, busy: true })).toBe(false);
  });
  it('never where this window can\u2019t star (the web, an older main)', () => {
    expect(starPromptOpensNow({ ...free, available: false })).toBe(false);
  });
});
