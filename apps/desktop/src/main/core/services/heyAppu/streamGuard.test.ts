import { describe, expect, it } from 'vitest';
import { HEY_APPU_LIMITS } from '@appubot/protocol';
import { StreamGuard } from './streamGuard';

const d = (text: string, offset: number, attempt = 0) => ({ text, offset, attempt });

describe('the stream guard', () => {
  it('passes plain text straight through, repeats and all', () => {
    const g = new StreamGuard();
    expect(g.feed('scroll 1 1 0 3\n')).toBe('scroll 1 1 0 3\n');
    expect(g.feed('scroll 1 1 0 3\n')).toBe('scroll 1 1 0 3\n');
    expect(g.text).toBe('scroll 1 1 0 3\nscroll 1 1 0 3\n');
  });

  it('runs a piece delivered twice once', () => {
    const g = new StreamGuard();
    expect(g.feed(d('click 10 20\n', 0))).toBe('click 10 20\n');
    expect(g.feed(d('click 10 20\n', 0))).toBe('');
    expect(g.feed(d('20\n', 9))).toBe('');
    expect(g.repeats).toBe(2);
    expect(g.text).toBe('click 10 20\n');
  });

  it('holds a piece that came early until the gap fills, then passes both in order', () => {
    const g = new StreamGuard();
    expect(g.feed(d('press return\n', 12))).toBe('');
    expect(g.missing).toBe(1);
    expect(g.feed(d('click 10 20\n', 0))).toBe('click 10 20\npress return\n');
    expect(g.missing).toBe(0);
    expect(g.reordered).toBe(1);
  });

  it('passes only the new part of a piece that overlaps what came', () => {
    const g = new StreamGuard();
    g.feed(d('click 10', 0));
    expect(g.feed(d('10 20\npress', 6))).toBe(' 20\npress');
  });

  it('lets a retried reply that agrees go on past what already ran', () => {
    const g = new StreamGuard();
    g.feed(d('click 10 20\n', 0));
    expect(g.feed(d('click 10 20\n', 0, 1))).toBe('');
    expect(g.feed(d('type "goa"\n', 12, 1))).toBe('type "goa"\n');
    expect(g.restarts).toBe(1);
    expect(g.diverged).toBeNull();
  });

  it('stops a retried reply that starts over with other lines', () => {
    const g = new StreamGuard();
    g.feed(d('click 10 20\n', 0));
    expect(g.feed(d('press cmd+w\n', 0, 1))).toBe('');
    expect(g.diverged).toMatch(/started its reply over/);
    expect(g.feed(d('anything\n', 12, 1))).toBe('');
  });

  it('drops a late piece of a replaced attempt', () => {
    const g = new StreamGuard();
    g.feed(d('click 1 1\n', 0, 1));
    expect(g.feed(d('click 9 9\n', 0, 0))).toBe('');
    expect(g.diverged).toBeNull();
  });

  it('stops on the same place with other text, or too many pieces out of order', () => {
    const a = new StreamGuard();
    a.feed(d('click 10 20\n', 0));
    a.feed(d('click 99 20\n', 0));
    expect(a.diverged).toMatch(/different text/);
    const b = new StreamGuard();
    for (let i = 1; i <= HEY_APPU_LIMITS.pendingChunks; i++) b.feed(d('x', i * 2));
    expect(b.diverged).toBeNull();
    b.feed(d('x', 10_000));
    expect(b.diverged).toMatch(/out of order/);
  });
});
