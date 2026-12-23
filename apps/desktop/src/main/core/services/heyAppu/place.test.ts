import { describe, expect, it } from 'vitest';
import type { HeyAppuElement } from '@appubot/protocol';
import { placeDrawing } from './place';

const meta = { origin: { x: 100, y: 50 }, scale: 0.5 };
const row = (n: number): HeyAppuElement | undefined => (n === 3 ? { n: 3, role: 'button', title: 'Send', enabled: true, layer: 'window', x: 200, y: 100, w: 80, h: 40 } : undefined);

describe('placing a drawing on the screen', () => {
  it('turns frame pixels into screen points', () => {
    expect(placeDrawing({ shape: 'box', at: { x: 10, y: 20, w: 100, h: 60 }, label: 'here' }, meta, row)).toEqual({ shape: 'box', at: { x: 105, y: 60, w: 50, h: 30 }, label: 'here' });
    expect(placeDrawing({ shape: 'circle', at: { x: 200, y: 100, r: 20 } }, meta, row)).toEqual({ shape: 'circle', at: { x: 200, y: 100, r: 10 } });
    expect(placeDrawing({ shape: 'pen', from: { x: 0, y: 0 }, moves: [{ x: 10, y: -10 }] }, meta, row)).toEqual({ shape: 'pen', from: { x: 100, y: 50 }, moves: [{ x: 5, y: -5 }] });
    expect(placeDrawing({ shape: 'clear' }, meta, row)).toEqual({ shape: 'clear' });
  });

  it('puts a drawing on an element where the element is, and refuses one on an element that is not there', () => {
    expect(placeDrawing({ shape: 'box', at: { el: 3 } }, meta, row)).toEqual({ shape: 'box', at: { x: 200, y: 100, w: 40, h: 20 } });
    expect(placeDrawing({ shape: 'step', n: 1, at: { el: 3 }, label: 'Send' }, meta, row)).toEqual({ shape: 'step', n: 1, at: { x: 220, y: 110 }, label: 'Send' });
    expect(placeDrawing({ shape: 'arrow', at: { el: 3 } }, meta, row)).toEqual({ shape: 'arrow', at: { from: { x: 120, y: 50 }, to: { x: 200, y: 110 } } });
    expect(placeDrawing({ shape: 'label', at: { el: 9 }, text: 'x' }, meta, row)).toBeUndefined();
    expect(placeDrawing({ shape: 'answer', text: 'hi' }, meta, row)).toEqual({ shape: 'answer', text: 'hi' });
  });
});
