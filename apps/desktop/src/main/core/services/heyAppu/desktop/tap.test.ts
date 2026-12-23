import { describe, expect, it } from 'vitest';
import { ECHO_MS, ESCAPE, TapArbiter } from './tap';

describe('the tap on Windows and Linux', () => {
  it('tells one Esc from two within a second', () => {
    const t = new TapArbiter();
    expect(t.observe({ kind: 'keydown', time: 0, keycode: ESCAPE }, false)).toEqual({ kind: 'escape', count: 1 });
    expect(t.observe({ kind: 'keydown', time: 600, keycode: ESCAPE }, false)).toEqual({ kind: 'escape', count: 2 });
    expect(t.observe({ kind: 'keydown', time: 3_000, keycode: ESCAPE }, false)).toEqual({ kind: 'escape', count: 1 });
    expect(t.observe({ kind: 'keydown', time: 4_100, keycode: ESCAPE }, false)).toEqual({ kind: 'escape', count: 1 });
  });

  it('counts a takeover only while a run sends', () => {
    const t = new TapArbiter();
    expect(t.observe({ kind: 'mousedown', time: 0, x: 5, y: 5 }, false)).toEqual({ kind: 'none' });
    expect(t.observe({ kind: 'mousedown', time: 0, x: 5, y: 5 }, true)).toEqual({ kind: 'takeover', input: 'mouse' });
    expect(t.observe({ kind: 'keydown', time: 0, keycode: 30 }, true)).toEqual({ kind: 'takeover', input: 'key' });
    expect(t.observe({ kind: 'wheel', time: 0, x: 5, y: 5 }, true)).toEqual({ kind: 'takeover', input: 'mouse' });
  });

  it('reads pointer moves by the tolerance', () => {
    const moves = (t: TapArbiter, points: [number, number, number][]) => points.map(([time, x, y]) => t.observe({ kind: 'mousemove', time, x, y }, true).kind);
    expect(moves(new TapArbiter('sensitive'), [[0, 0, 0], [100, 1, 0]])).toEqual(['none', 'takeover']);
    expect(moves(new TapArbiter('standard'), [[0, 0, 0], [100, 1, 0], [200, 2, 0]])).toEqual(['none', 'none', 'takeover']);
    expect(moves(new TapArbiter('standard'), [[0, 0, 0], [300, 1, 0], [600, 2, 0]])).toEqual(['none', 'none', 'none']);
    expect(moves(new TapArbiter('assistive'), [[0, 0, 0], [100, 5, 0], [200, 10, 0]])).toEqual(['none', 'none', 'none']);
    expect(moves(new TapArbiter('assistive'), [[0, 0, 0], [100, 30, 0], [200, 60, 0]])).toEqual(['none', 'none', 'takeover']);
  });

  it('never takes our own posted input for the person\'s, but an Esc we didn\'t send still stops', () => {
    const t = new TapArbiter();
    const e = t.expect({ keys: true, escape: false, points: [{ x: 100, y: 100 }], until: 10_000 });
    expect(t.observe({ kind: 'keydown', time: 10, keycode: 30 }, true)).toEqual({ kind: 'none' });
    expect(t.observe({ kind: 'mousedown', time: 10, x: 102, y: 99 }, true)).toEqual({ kind: 'none' });
    expect(t.observe({ kind: 'mousedown', time: 10, x: 400, y: 400 }, true)).toEqual({ kind: 'takeover', input: 'mouse' });
    expect(t.observe({ kind: 'keydown', time: 20, keycode: ESCAPE }, true)).toEqual({ kind: 'escape', count: 1 });
    t.settled(e, 50);
    expect(t.observe({ kind: 'keydown', time: 50 + ECHO_MS + 1, keycode: 30 }, true)).toEqual({ kind: 'takeover', input: 'key' });
  });

  it('takes an Esc the line itself presses as ours', () => {
    const t = new TapArbiter();
    t.expect({ keys: true, escape: true, points: [], until: 1_000 });
    expect(t.observe({ kind: 'keydown', time: 10, keycode: ESCAPE }, true)).toEqual({ kind: 'none' });
  });

  it('lets a drag\'s whole path pass and ignores repeated modifiers and typed text packets', () => {
    const t = new TapArbiter('sensitive');
    t.expect({ keys: false, escape: false, points: [], path: [{ x: 0, y: 0 }, { x: 200, y: 100 }], until: 1_000 });
    expect(t.observe({ kind: 'mousemove', time: 10, x: 100, y: 50 }, true)).toEqual({ kind: 'none' });
    expect(t.observe({ kind: 'mousemove', time: 20, x: 150, y: 70 }, true)).toEqual({ kind: 'none' });
    const u = new TapArbiter();
    expect(u.observe({ kind: 'keydown', time: 0, keycode: 0 }, true)).toEqual({ kind: 'none' });
    expect(u.observe({ kind: 'keydown', time: 0, keycode: 42 }, true)).toEqual({ kind: 'takeover', input: 'key' });
    expect(u.observe({ kind: 'keydown', time: 5, keycode: 42 }, true)).toEqual({ kind: 'none' });
  });
});
