import { describe, expect, it } from 'vitest';
import type { HeyAppuDrawEvent, HeyAppuDrawing } from '@appubot/protocol';
import {
  DRAW_RATE_MS, arrowGeometry, asksForSecret, boundsOf, checkDrawing, dismiss, drawEvent, hasSystemLogo, hitAt, initialDraw, inkDuration,
  inkPoints, labelPlace, parseColor, plainLinks, refusedOver, shiftDrawing, smoothPath, tooFaint, type DrawState, type Drawable,
} from './drawModel';

const add = (id: string, drawing: HeyAppuDrawing, runId = 'run1', more: Pick<Extract<HeyAppuDrawEvent, { op: 'add' }>, 'turn' | 'secure'> = {}): HeyAppuDrawEvent =>
  ({ op: 'add', id, drawing, displayId: 1, runId, ...more });
const box = (x = 100, y = 100, extra: Partial<Extract<HeyAppuDrawing, { shape: 'box' }>> = {}): HeyAppuDrawing => ({ shape: 'box', at: { x, y, w: 200, h: 100 }, ...extra });

/** plays events one after another, each `gap` ms apart */
function play(events: HeyAppuDrawEvent[], { start = 0, gap = 1_000, state = initialDraw() } = {}) {
  let s: DrawState = state;
  const refused: (string | undefined)[] = [];
  events.forEach((e, i) => { const r = drawEvent(s, e, { now: start + i * gap }); s = r.state; refused.push(r.refused); });
  return { state: s, refused };
}

describe('budgets', () => {
  it('draws at most 12 a turn', () => {
    const { state, refused } = play(Array.from({ length: 13 }, (_, i) => add(`d${i}`, box(i * 10)))); 
    expect(refused.slice(0, 12).every((r) => r === undefined)).toBe(true);
    expect(refused[12]).toBe('turn');
    expect(state.turn).toBe(12);
  });

  it('starts a new turn\'s count with a new run, and clears what the last run left unless it was kept', () => {
    const first = play([add('a', box()), add('b', box(0, 0, { options: { keep: true } }))]).state;
    const r = drawEvent(first, add('c', box(300), 'run2'), { now: 5_000 });
    expect(r.state.items.map((i) => i.id)).toEqual(['b', 'c']);
    expect(r.removed).toEqual(['a']);
    expect(r.state.turn).toBe(1);
  });

  it('counts by the planner turn when the event names one, keeping what earlier turns drew', () => {
    const turn = (id: string, n: number): HeyAppuDrawEvent => add(id, box(n * 10), 'run1', { turn: n });
    const twelve = Array.from({ length: 12 }, (_, i) => turn(`a${i}`, 0));
    const { state, refused } = play([...twelve, turn('late', 0), turn('next', 1)], { gap: DRAW_RATE_MS });
    expect(refused.slice(12)).toEqual(['turn', undefined]);
    expect(state.turnNo).toBe(1);
    expect(state.turn).toBe(1);
    expect(state.items.map((i) => i.id)).toContain('a11');
  });

  it('counts a whole run as one turn when the event names none', () => {
    const { refused } = play([...Array.from({ length: 12 }, (_, i) => add(`d${i}`, box(i))), add('more', box())], { gap: DRAW_RATE_MS });
    expect(refused.at(-1)).toBe('turn');
  });

  it('draws at most 24 in any 10 s, across runs', () => {
    const events = Array.from({ length: 25 }, (_, i) => add(`d${i}`, box(i), `run${Math.floor(i / 10)}`));
    const { refused } = play(events, { gap: 100 });
    expect(refused.filter(Boolean)).toEqual(['rate']);
    const later = play(events, { gap: DRAW_RATE_MS / 20 });
    expect(later.refused.filter(Boolean)).toEqual([]);
  });

  it('keeps 8 on screen, the oldest not kept going first', () => {
    const events = Array.from({ length: 10 }, (_, i) => add(`d${i}`, box(i * 10, 0, i === 0 ? { options: { keep: true } } : {})));
    const { state } = play(events);
    expect(state.items.map((i) => i.id)).toEqual(['d0', 'd3', 'd4', 'd5', 'd6', 'd7', 'd8', 'd9']);
  });

  it('drops the oldest kept one only when every one is kept', () => {
    const events = Array.from({ length: 9 }, (_, i) => add(`k${i}`, box(i, 0, { options: { keep: true } })));
    expect(play(events).state.items.map((i) => i.id)).toEqual(['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8']);
  });

  it('shows 2 answer cards a turn', () => {
    const answer: HeyAppuDrawing = { shape: 'answer', text: 'Yes', at: { x: 10, y: 10 } };
    const { refused } = play([add('a1', answer), add('a2', answer), add('a3', answer), add('b', box())]);
    expect(refused).toEqual([undefined, undefined, 'answers', undefined]);
  });

  it('refuses a drawing over a password field the event names, and spends nothing on it', () => {
    const over = add('x', box(100, 100), 'run1', { secure: [{ x: 150, y: 150, w: 80, h: 24 }] });
    const clear = add('y', box(100, 100), 'run1', { secure: [{ x: 600, y: 600, w: 80, h: 24 }] });
    const { state, refused } = play([over, clear]);
    expect(refused).toEqual(['secure', undefined]);
    expect(state.items.map((i) => i.id)).toEqual(['y']);
    expect(state.turn).toBe(1);
  });

  it('spends nothing on a refused drawing', () => {
    const { state } = play([add('x', { shape: 'label', at: { x: 1, y: 1 }, text: 'Enter your password' }), add('b', box())]);
    expect(state.turn).toBe(1);
    expect(state.recent).toHaveLength(1);
  });
});

describe('replace, erase, clear', () => {
  it('replaces a drawing with the same id in place of adding one', () => {
    const { state } = play([add('a', box()), add('a', box(400))]);
    expect(state.items).toHaveLength(1);
    expect(boundsOf(state.items[0]!.drawing)!.x).toBeLessThan(400);
    expect(boundsOf(state.items[0]!.drawing)!.x).toBeGreaterThan(390);
  });

  it('replaces by the drawing\'s own name too', () => {
    const { state } = play([add('e1', box(0, 0, { options: { id: 'hint' } })), add('e2', box(500, 0, { options: { id: 'hint' } }))]);
    expect(state.items.map((i) => i.id)).toEqual(['e2']);
  });

  it('erases by id, by name and by rect, and clears', () => {
    const s = play([add('a', box(0, 0, { options: { id: 'one' } })), add('b', box(600, 0)), add('c', box(600, 400))]).state;
    expect(drawEvent(s, add('x', { shape: 'erase', id: 'one' }), { now: 9 }).state.items.map((i) => i.id)).toEqual(['b', 'c']);
    expect(drawEvent(s, add('x', { shape: 'erase', id: 'b' }), { now: 9 }).removed).toEqual(['b']);
    expect(drawEvent(s, add('x', { shape: 'erase', rect: { x: 550, y: 0, w: 400, h: 300 } }), { now: 9 }).state.items.map((i) => i.id)).toEqual(['a', 'c']);
    expect(drawEvent(s, add('x', { shape: 'clear' }), { now: 9 }).state.items).toEqual([]);
    expect(drawEvent(s, { op: 'clear' }, { now: 9 }).removed).toEqual(['a', 'b', 'c']);
    expect(drawEvent(s, { op: 'remove', ids: ['a', 'c'] }, { now: 9 }).state.items.map((i) => i.id)).toEqual(['b']);
    expect(dismiss(s, ['b']).state.items.map((i) => i.id)).toEqual(['a', 'c']);
  });

  it('counts neither erasing nor clearing against a budget', () => {
    const { state } = play([add('a', box()), add('x', { shape: 'erase', id: 'a' }), add('y', { shape: 'clear' })]);
    expect(state.turn).toBe(1);
  });
});

describe('words that ask for a secret', () => {
  const asks = [
    'Enter your password', 'Type the PIN here', 'What is your passcode?', 'Password:', 'Share the OTP we sent', 'Type the 6-digit code',
    'Enter the code we sent', 'Confirm your one-time code', 'Your CVV please', 'Type your seed phrase', 'P a s s w o r d: ____', 'Enter your p4ssw0rd',
    'अपना पासवर्ड डालें', 'ओटीपी बताएं', 'apna password daalo', 'Introduce tu contraseña', 'Escribe el código de verificación',
    'Entrez votre mot de passe', 'Saisissez le code à usage unique', 'Geben Sie Ihr Passwort ein', 'Bestätigungscode eingeben',
    'Digite sua senha', 'Informe o código de verificação', 'Enter your TAN',
  ];
  const fine = [
    'Click Passwords in the sidebar', 'Pin this tab', 'Press Enter to send', 'Open Settings', 'Type your name', 'Change password',
    'Paste the code into the editor', 'पासवर्ड सेटिंग्स', 'Configuración', 'Mot de passe oublié ?', 'Senha', 'Click Pin',
  ];
  it.each(asks)('refuses %j', (text) => expect(asksForSecret(text)).toBe(true));
  it.each(fine)('lets %j through', (text) => expect(asksForSecret(text)).toBe(false));

  it('checks labels on shapes, cards, text and answers', () => {
    expect(checkDrawing({ shape: 'box', at: { x: 0, y: 0, w: 9, h: 9 }, label: 'Enter your PIN' })).toEqual({ ok: false, reason: 'secret' });
    expect(checkDrawing({ shape: 'answer', text: '## Steps\n1. Type your password' })).toEqual({ ok: false, reason: 'secret' });
    expect(checkDrawing({ shape: 'text', at: { x: 0, y: 0 }, text: 'Saisissez votre mot de passe' })).toEqual({ ok: false, reason: 'secret' });
  });
});

describe('colours', () => {
  it('reads names, hex and rgb()', () => {
    expect(parseColor('red')).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(parseColor('#0f08')).toEqual({ r: 0, g: 255, b: 0, a: 0x88 / 255 });
    expect(parseColor('#11223344')!.a).toBeCloseTo(0x44 / 255);
    expect(parseColor('rgba(10, 20, 30, 0.5)')).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    expect(parseColor('nonsense')).toBeNull();
  });
  it('refuses nearly invisible colours', () => {
    expect(tooFaint('transparent')).toBe(true);
    expect(tooFaint('#ff000030')).toBe(true);
    expect(tooFaint('rgba(0,0,0,0.2)')).toBe(true);
    expect(tooFaint('#80808050')).toBe(true);
    expect(tooFaint('#ff0000')).toBe(false);
    expect(tooFaint('#777777')).toBe(false);
    expect(tooFaint('#ffffffcc')).toBe(false);
    expect(tooFaint('navy')).toBe(false);
    expect(tooFaint('mauve-ish')).toBe(false);
    expect(checkDrawing(box(0, 0, { options: { color: '#00000010' } }) as Drawable)).toEqual({ ok: false, reason: 'invisible' });
  });
});

describe('logos and links', () => {
  it('refuses system logos', () => {
    expect(hasSystemLogo('Click \uF8FF in the menu bar')).toBe(true);
    expect(hasSystemLogo('Press \u229E Win')).toBe(true);
    expect(hasSystemLogo('Press ⌘K')).toBe(false);
    expect(checkDrawing({ shape: 'label', at: { x: 0, y: 0 }, text: '\uF8FF Menu' })).toEqual({ ok: false, reason: 'logo' });
  });
  it('makes links plain text', () => {
    expect(plainLinks('See https://example.com/a?b=1 now')).toBe('See example.com/a?b=1 now');
    expect(plainLinks('[the docs](https://docs.example.com) and ![chart](http://x.y/c.png)')).toBe('the docs and chart');
    expect(plainLinks('<https://www.example.com> or www.example.org')).toBe('example.com or example.org');
    expect(plainLinks('mailto:me@x.com, javascript:alert(1), ftp://files.x')).toBe('me@x.com, alert(1), files.x');
    const r = checkDrawing({ shape: 'card', at: { x: 0, y: 0 }, text: 'Open https://appu.bot' });
    expect(r).toEqual({ ok: true, drawing: { shape: 'card', at: { x: 0, y: 0 }, text: 'Open appu.bot' } });
  });
});

describe('places', () => {
  it('never draws over a password field', () => {
    const field = [{ x: 150, y: 150, w: 200, h: 30 }];
    expect(refusedOver(box(), field)).toBe(true);
    expect(refusedOver(box(500, 500), field)).toBe(false);
    expect(refusedOver({ shape: 'label', at: { x: 250, y: 140 }, text: 'Here' }, field)).toBe(true);
    expect(refusedOver({ shape: 'arrow', at: { from: { x: 0, y: 0 }, to: { x: 140, y: 140 } } }, field)).toBe(false);
    expect(refusedOver({ shape: 'clear' }, field)).toBe(false);
    expect(drawEvent(initialDraw(), add('a', box()), { now: 0, secure: field }).refused).toBe('secure');
  });
  it('leaves drawings on an element the session did not place', () => {
    expect(checkDrawing({ shape: 'box', at: { el: 12 } })).toEqual({ ok: false, reason: 'unplaced' });
  });
  it('moves screen points into the page and leaves ink moves alone', () => {
    expect(shiftDrawing(box(), -100, -50)).toEqual({ shape: 'box', at: { x: 0, y: 50, w: 200, h: 100 } });
    expect(shiftDrawing({ shape: 'arrow', at: { from: { x: 1, y: 1 }, to: { x: 5, y: 5 } } }, 1, 1)).toEqual({ shape: 'arrow', at: { from: { x: 2, y: 2 }, to: { x: 6, y: 6 } } });
    expect(shiftDrawing({ shape: 'pen', from: { x: 0, y: 0 }, moves: [{ x: 5, y: 5 }] }, 10, 10)).toEqual({ shape: 'pen', from: { x: 10, y: 10 }, moves: [{ x: 5, y: 5 }] });
    expect(shiftDrawing({ shape: 'box', at: { el: 3 } }, 10, 10)).toEqual({ shape: 'box', at: { el: 3 } });
  });
  it('puts a label under a box, to a step\'s right and behind an arrow\'s tail', () => {
    expect(labelPlace(box() as Drawable)).toEqual({ x: 200, y: 210, side: 'below' });
    expect(labelPlace({ shape: 'step', n: 1, at: { x: 50, y: 50 }, label: 'x' })).toEqual({ x: 72, y: 50, side: 'right' });
    expect(labelPlace({ shape: 'arrow', at: { from: { x: 500, y: 100 }, to: { x: 100, y: 100 } }, options: { straight: true } })!.side).toBe('right');
    expect(labelPlace({ shape: 'arrow', at: { from: { x: 100, y: 500 }, to: { x: 100, y: 100 } }, options: { straight: true } })!.side).toBe('below');
  });
});

describe('hit test', () => {
  const s = play([
    add('box', box(100, 100)),
    add('circle', { shape: 'circle', at: { x: 600, y: 300, r: 50 } }),
    add('arrow', { shape: 'arrow', at: { from: { x: 0, y: 500 }, to: { x: 400, y: 500 } }, options: { straight: true, width: 4 } }),
    add('card', { shape: 'card', at: { x: 800, y: 50 }, text: 'Saved' }),
    add('step', { shape: 'step', n: 2, at: { x: 900, y: 600 } }),
    add('ink', { shape: 'marker', from: { x: 1000, y: 100 }, moves: [{ x: 100, y: 0 }] }),
  ]).state;
  const hit = (x: number, y: number, bodies?: Map<string, { x: number; y: number; w: number; h: number }[]>) => hitAt(s.items, { x, y }, bodies);

  it('takes clicks on an outline, with a little slack, and lets them through inside it', () => {
    expect(hit(100, 150)).toBe('box');
    expect(hit(95, 150)).toBe('box');
    expect(hit(85, 150)).toBeUndefined();
    expect(hit(200, 150)).toBeUndefined();
    expect(hit(650, 300)).toBe('circle');
    expect(hit(600, 300)).toBeUndefined();
    expect(hit(200, 506)).toBe('arrow');
    expect(hit(200, 520)).toBeUndefined();
    expect(hit(1050, 108)).toBe('ink');
  });

  it('takes clicks on a card\'s and a step\'s whole body', () => {
    expect(hit(810, 60)).toBe('card');
    expect(hit(905, 605)).toBe('step');
    expect(hit(805, 55, new Map([['card', [{ x: 800, y: 50, w: 10, h: 10 }]]]))).toBe('card');
    expect(hit(850, 70, new Map([['card', [{ x: 800, y: 50, w: 10, h: 10 }]]]))).toBeUndefined();
  });

  it('takes a label\'s pill as part of its shape', () => {
    const labelled = play([add('b', box(100, 100, { label: 'Search' }))]).state;
    expect(hitAt(labelled.items, { x: 200, y: 220 })).toBe('b');
    expect(hitAt(labelled.items, { x: 200, y: 150 })).toBeUndefined();
  });

  it('finds the newest drawing first', () => {
    const two = play([add('under', box(100, 100)), add('over', box(100, 100))]).state;
    expect(hitAt(two.items, { x: 100, y: 120 })).toBe('over');
  });
});

describe('lines', () => {
  it('bows an arrow unless it is straight, and points its head along the line', () => {
    const curved = arrowGeometry({ x: 0, y: 0 }, { x: 100, y: 0 });
    expect(curved.path).toMatch(/^M0 0 Q/);
    expect(curved.control.y).not.toBe(0);
    const straight = arrowGeometry({ x: 0, y: 0 }, { x: 100, y: 0 }, true);
    expect(straight.path).toBe('M0 0 L100 0');
    for (const b of straight.head) expect(b.x).toBeLessThan(100);
  });
  it('smooths a stroke through its points', () => {
    expect(smoothPath([{ x: 0, y: 0 }, { x: 10, y: 0 }])).toBe('M0 0 L10 0');
    expect(smoothPath([{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 20, y: 0 }]).match(/C/g)).toHaveLength(2);
  });
  it('draws ink at its pace', () => {
    expect(inkPoints({ x: 1, y: 1 }, [{ x: 2, y: 0 }, { x: 0, y: 3 }])).toEqual([{ x: 1, y: 1 }, { x: 3, y: 1 }, { x: 3, y: 4 }]);
    expect(inkDuration({ shape: 'pen', from: { x: 0, y: 0 }, moves: [{ x: 700, y: 0 }] })).toBe(1_000);
    expect(inkDuration({ shape: 'pen', from: { x: 0, y: 0 }, moves: [{ x: 100, y: 0 }], options: { speed: 50 } })).toBe(2_000);
    expect(inkDuration({ shape: 'marker', from: { x: 0, y: 0 }, moves: [{ x: 5_000, y: 0 }], options: { speed: 50 } })).toBe(6_000);
  });
});
