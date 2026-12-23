import { describe, expect, it } from 'vitest';
import { parseAll } from '../grammar';
import { DEMO_SCRIPT, DemoPlanner } from './demo';

describe('the Demo model', () => {
  it('writes lines the grammar reads, on the grid, ending in done', async () => {
    const demo = new DemoPlanner();
    let text = '';
    for await (const piece of demo.plan({ system: '', text: '', images: [], maxTokens: 100 }, new AbortController().signal)) text += piece;
    expect(text).toBe(DEMO_SCRIPT);
    expect([demo.company, demo.space, demo.demo]).toEqual(['This computer', 'grid1000', true]);
    const lines = parseAll(text, { width: 1280, height: 800, space: demo.space, platform: 'mac' });
    expect(lines.map((l) => (l.ok ? l.line.verb : 'rejected'))).toEqual(['say', 'move', 'click', 'done']);
    expect(lines[2]).toMatchObject({ ok: true, line: { x: 640, y: 400 } });
  });
});
