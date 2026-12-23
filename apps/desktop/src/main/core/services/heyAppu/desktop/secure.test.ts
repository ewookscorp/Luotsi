import { describe, expect, it } from 'vitest';
import { HoldState, SecureFieldGuard, type FieldScan, type FocusedField } from './secure';

const field = { x: 10, y: 20, width: 100, height: 24 };

function guard(focus: () => Promise<FocusedField>, scan: (pid: number) => Promise<FieldScan>) {
  let t = 0;
  const g = new SecureFieldGuard({ focused: focus, scan }, () => t, { ttlMs: 500, focusLimitMs: 30, scanLimitMs: 100 });
  return { g, at: (ms: number) => { t = ms; } };
}

describe('password fields in frames', () => {
  it('holds until the front app\'s first scan is in, then blacks out its fields and the focused one', async () => {
    const { g } = guard(async () => ({ kind: 'secure', rect: field }), async () => ({ rects: [{ x: 0, y: 0, width: 5, height: 5 }] }));
    expect(await g.verdict({ kind: 'screen', front: 7 })).toEqual({ hold: 'scan-failed' });
    await g.scanned;
    expect(await g.verdict({ kind: 'screen', front: 7 })).toEqual({ mask: [field, { x: 0, y: 0, width: 5, height: 5 }] });
  });

  it('fails closed on every focus answer it can\'t trust', async () => {
    const scan = async () => ({ rects: [] });
    for (const [kind, hold] of [['unknown', 'focus-unknown'], ['no-bounds', 'focus-unknown'], ['hung', 'app-hung'], ['no-access', 'no-accessibility']] as const) {
      const { g } = guard(async () => ({ kind }) as FocusedField, scan);
      expect(await g.verdict({ kind: 'screen' })).toEqual({ hold });
    }
    const { g } = guard(() => Promise.reject(new Error('boom')), scan);
    expect(await g.verdict({ kind: 'screen' })).toEqual({ hold: 'focus-unknown' });
  });

  it('holds a frame whose focus read doesn\'t answer in time, and the next while it still runs', async () => {
    const { g } = guard(() => new Promise(() => undefined), async () => ({ rects: [] }));
    expect(await g.verdict({ kind: 'screen' })).toEqual({ hold: 'app-hung' });
    expect(await g.verdict({ kind: 'screen' })).toEqual({ hold: 'app-hung' });
  });

  it('holds when a scan failed, and when the app stops answering scans', async () => {
    const failing = guard(async () => ({ kind: 'none' }), async () => { throw new Error('no'); });
    await failing.g.verdict({ kind: 'app', pid: 3 });
    await failing.g.scanned;
    expect(await failing.g.verdict({ kind: 'app', pid: 3 })).toEqual({ hold: 'scan-failed' });

    let first = true;
    const hung = guard(async () => ({ kind: 'none' }), () => (first ? (first = false, Promise.resolve({ rects: [] })) : new Promise(() => undefined)));
    await hung.g.verdict({ kind: 'screen', front: 9 });
    await hung.g.scanned;
    hung.at(600);
    expect(await hung.g.verdict({ kind: 'screen', front: 9 })).toEqual({ mask: [] });
    hung.at(2_000);
    expect(await hung.g.verdict({ kind: 'screen', front: 9 })).toEqual({ hold: 'app-hung' });
  });

  it('says a hold once per reason and its end once', () => {
    const h = new HoldState();
    expect(h.hold('focus-unknown', 10)).toEqual({ reason: 'focus-unknown', since: 10 });
    expect(h.hold('focus-unknown', 20)).toBeUndefined();
    expect(h.hold('app-hung', 30)).toEqual({ reason: 'app-hung', since: 10 });
    expect(h.sent()).toBe(true);
    expect(h.sent()).toBe(false);
  });
});
