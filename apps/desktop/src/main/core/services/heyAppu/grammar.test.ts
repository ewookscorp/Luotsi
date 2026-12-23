import { describe, expect, it } from 'vitest';
import { HeyAppuLineSchema, type HeyAppuElementTable, type HeyAppuLine } from '@appubot/protocol';
import type { LineParserOptions, ParsedLine } from './contracts';
import { createLineParser, formatLine, parseAll, parseLine } from './grammar';

const FRAME: LineParserOptions = { width: 1280, height: 800, space: 'pixels', platform: 'mac' };
const TABLE: HeyAppuElementTable = {
  id: 't1',
  app: { pid: 42, name: 'Mail' },
  rows: [
    { n: 1, role: 'button', title: 'Send', enabled: true, layer: 'window', x: 10, y: 10, w: 60, h: 20 },
    { n: 2, role: 'textfield', label: 'To', enabled: true, layer: 'window', x: 10, y: 40, w: 200, h: 20 },
    { n: 3, role: 'button', title: 'Archive', enabled: false, layer: 'window', x: 80, y: 10, w: 60, h: 20 },
  ],
};
const WITH_TABLE: LineParserOptions = { ...FRAME, table: TABLE };

function line(text: string, options: LineParserOptions = FRAME): HeyAppuLine {
  const p = parseLine(text, options);
  if (!p?.ok) throw new Error(`${text}: ${p ? p.rejected.reason : 'prose'}`);
  expect(HeyAppuLineSchema.parse(p.line)).toEqual(p.line);
  return p.line;
}
function rejected(text: string, options: LineParserOptions = FRAME): string {
  const p = parseLine(text, options);
  if (!p || p.ok) throw new Error(`${text}: expected a refusal, got ${p ? p.raw : 'prose'}`);
  return p.rejected.reason;
}
const prose = (text: string, options: LineParserOptions = FRAME) => expect(parseLine(text, options), text).toBeNull();

describe('every verb', () => {
  it.each<[string, HeyAppuLine]>([
    ['move 10 20', { verb: 'move', x: 10, y: 20 }],
    ['click 5 6', { verb: 'click', x: 5, y: 6, button: 'left', count: 1 }],
    ['click 5 6 right x2', { verb: 'click', x: 5, y: 6, button: 'right', count: 2 }],
    ['click 5 6 middle', { verb: 'click', x: 5, y: 6, button: 'middle', count: 1 }],
    ['rightclick 5 6', { verb: 'click', x: 5, y: 6, button: 'right', count: 1 }],
    ['tripleclick 5 6', { verb: 'click', x: 5, y: 6, button: 'left', count: 3 }],
    ['double 1 2', { verb: 'double', x: 1, y: 2 }],
    ['doubleclick 3 4', { verb: 'double', x: 3, y: 4 }],
    ['drag 1 2 3 4', { verb: 'drag', from: { x: 1, y: 2 }, to: { x: 3, y: 4 } }],
    ['drag 1 2 to 3 4', { verb: 'drag', from: { x: 1, y: 2 }, to: { x: 3, y: 4 } }],
    ['scroll 100 200 0 3', { verb: 'scroll', x: 100, y: 200, dx: 0, dy: 3 }],
    ['scroll 100 200 down 5', { verb: 'scroll', x: 100, y: 200, dx: 0, dy: 5 }],
    ['scroll 100 200 up', { verb: 'scroll', x: 100, y: 200, dx: 0, dy: -45 }],
    ['type "hello world"', { verb: 'type', text: 'hello world' }],
    ['press cmd+shift+t', { verb: 'press', keys: ['cmd', 'shift', 't'] }],
    ['press Enter', { verb: 'press', keys: ['return'] }],
    ['hold shift', { verb: 'hold', key: 'shift' }],
    ['hold mouse', { verb: 'hold', key: 'mouse' }],
    ['hold mouse right', { verb: 'hold', key: 'mouse', button: 'right' }],
    ['release shift', { verb: 'release', key: 'shift' }],
    ['release mouse', { verb: 'release', key: 'mouse' }],
    ['release all', { verb: 'release', key: 'all' }],
    ['wait 250', { verb: 'wait', ms: 250 }],
    ['inspect 1 2 30 40', { verb: 'inspect', rect: { x: 1, y: 2, w: 30, h: 40 } }],
    ['copy 1 2 30 40', { verb: 'copy', rect: { x: 1, y: 2, w: 30, h: 40 } }],
    ['say "on it"', { verb: 'say', text: 'on it' }],
    ["say don't stop", { verb: 'say', text: "don't stop" }],
    ['done "searched"', { verb: 'done', text: 'searched' }],
    ['done', { verb: 'done', text: '' }],
    ['note "the list is sorted by date"', { verb: 'note', text: 'the list is sorted by date' }],
    ['task add "buy milk"', { verb: 'task', op: 'add', text: 'buy milk' }],
    ['task activate 3', { verb: 'task', op: 'activate', id: 3 }],
    ['task done 3', { verb: 'task', op: 'done', id: 3 }],
    ['open "Safari"', { verb: 'open', target: 'Safari' }],
    ['open Downloads', { verb: 'open', target: 'Downloads' }],
    ['open "https://example.org/a?b=c"', { verb: 'open', target: 'https://example.org/a?b=c' }],
    ['point 10 20', { verb: 'point', x: 10, y: 20 }],
    ['point 10 20 "Search here"', { verb: 'point', x: 10, y: 20, label: 'Search here' }],
    ['handoff "find flights to Goa"', { verb: 'handoff', text: 'find flights to Goa' }],
    ['handoff "Claude" "fix the failing test"', { verb: 'handoff', to: 'Claude', text: 'fix the failing test' }],
    ['handoff to "Codex" "write the script"', { verb: 'handoff', to: 'Codex', text: 'write the script' }],
  ])('%s', (text, expected) => expect(line(text)).toEqual(expected));

  it('element lines act on a row of the turn\'s table', () => {
    expect(line('press #1', WITH_TABLE)).toEqual({ verb: 'elPress', el: 1 });
    expect(line('click #1', WITH_TABLE)).toEqual({ verb: 'elPress', el: 1 });
    expect(line('type #2 "anna@example.org"', WITH_TABLE)).toEqual({ verb: 'elType', el: 2, text: 'anna@example.org' });
    expect(line('focus #2', WITH_TABLE)).toEqual({ verb: 'elFocus', el: 2 });
    expect(line('point #3 "Archive is greyed out"', WITH_TABLE)).toEqual({ verb: 'elPoint', el: 3, label: 'Archive is greyed out' });
    expect(line('focus #3', WITH_TABLE)).toEqual({ verb: 'elFocus', el: 3 });
  });

  it('refuses element lines it cannot place', () => {
    expect(rejected('press #1')).toMatch(/no element table/);
    expect(rejected('press #9', WITH_TABLE)).toMatch(/no element #9/);
    expect(rejected('press #0', WITH_TABLE)).toMatch(/no element #0/);
    expect(rejected('press #3', WITH_TABLE)).toMatch(/disabled/);
    expect(rejected('type #3 "x"', WITH_TABLE)).toMatch(/disabled/);
    expect(rejected('type #2 hello', WITH_TABLE)).toMatch(/quoted/);
    expect(rejected('type #2 "unfinished', WITH_TABLE)).toMatch(/unterminated/);
    expect(rejected('rightclick #1', WITH_TABLE)).toMatch(/no options/);
    expect(rejected('press #1 twice', WITH_TABLE)).toMatch(/no options/);
    expect(rejected('focus #2 now', WITH_TABLE)).toMatch(/no options/);
    expect(rejected('focus here', WITH_TABLE)).toMatch(/#N/);
  });
});

describe('drawings', () => {
  const draw = (text: string, options: LineParserOptions = FRAME) => {
    const l = line(text, options);
    if (l.verb !== 'draw') throw new Error('not a drawing');
    return l.drawing;
  };

  it.each([
    ['box 10 20 100 50 "Search"', { shape: 'box', at: { x: 10, y: 20, w: 100, h: 50 }, label: 'Search' }],
    ['highlight 10 20 100 50', { shape: 'box', at: { x: 10, y: 20, w: 100, h: 50 } }],
    ['rect 10 20 100 50 red keep @a', { shape: 'box', at: { x: 10, y: 20, w: 100, h: 50 }, options: { color: 'red', keep: true, id: 'a' } }],
    ['ellipse 10 20 100 50', { shape: 'ellipse', at: { x: 10, y: 20, w: 100, h: 50 } }],
    ['circle 100 100 30 color=#ff000080', { shape: 'circle', at: { x: 100, y: 100, r: 30 }, options: { color: '#ff000080' } }],
    ['line 1 1 50 50 width=4', { shape: 'line', from: { x: 1, y: 1 }, to: { x: 50, y: 50 }, options: { width: 4 } }],
    ['arrow 1 1 50 50 "here" straight', { shape: 'arrow', at: { from: { x: 1, y: 1 }, to: { x: 50, y: 50 } }, label: 'here', options: { straight: true } }],
    ['stroke 1 1 5 5 9 9 speed=fast', { shape: 'stroke', points: [{ x: 1, y: 1 }, { x: 5, y: 5 }, { x: 9, y: 9 }], options: { speed: 1600 } }],
    ['step 2 40 40 "Then Send"', { shape: 'step', n: 2, at: { x: 40, y: 40 }, label: 'Then Send' }],
    ['label 40 40 "Inbox"', { shape: 'label', at: { x: 40, y: 40 }, text: 'Inbox' }],
    ['card 40 40 "Two lines\\nhere" icon=star.fill', { shape: 'card', at: { x: 40, y: 40 }, text: 'Two lines\nhere', options: { icon: 'star.fill' } }],
    ['text 40 40 "hi"', { shape: 'text', at: { x: 40, y: 40 }, text: 'hi' }],
    ['pen 10 10 5 0 0 5', { shape: 'pen', from: { x: 10, y: 10 }, moves: [{ x: 5, y: 0 }, { x: 0, y: 5 }] }],
    ['marker 10 10 50 0', { shape: 'marker', from: { x: 10, y: 10 }, moves: [{ x: 50, y: 0 }] }],
    ['erase @a', { shape: 'erase', id: 'a' }],
    ['erase 0 0 100 100', { shape: 'erase', rect: { x: 0, y: 0, w: 100, h: 100 } }],
    ['answer "It is **3 pm** in Goa"', { shape: 'answer', text: 'It is **3 pm** in Goa' }],
    ['answer It is in the top menu', { shape: 'answer', text: 'It is in the top menu' }],
    ['answer 40 40 "near here"', { shape: 'answer', text: 'near here', at: { x: 40, y: 40 } }],
    ['answer "see [the docs](https://example.org)"', { shape: 'answer', text: 'see the docs' }],
    ['ink circle 100 100 30', { shape: 'circle', at: { x: 100, y: 100, r: 30 } }],
    ['clear', { shape: 'clear' }],
  ])('%s', (text, expected) => expect(draw(text)).toEqual(expected));

  it('draws on elements of the table', () => {
    expect(draw('box #1 "Send"', WITH_TABLE)).toEqual({ shape: 'box', at: { el: 1 }, label: 'Send' });
    expect(draw('step 1 #2', WITH_TABLE)).toEqual({ shape: 'step', n: 1, at: { el: 2 } });
    expect(draw('answer #1 "This sends it"', WITH_TABLE)).toEqual({ shape: 'answer', at: { el: 1 }, text: 'This sends it' });
  });

  it.each([
    ['box 1250 10 100 50', /runs outside/],
    ['box 10 10 0 50', /positive/],
    ['circle 10 10 5000', /larger/],
    ['line 5 5 5 5', /two different points/],
    ['stroke 1 1', /stroke needs/],
    ['pen 10 10 5000 0', /outside/],
    ['step 0 10 10', /1-99/],
    ['box 10 10 50 50 color=#ff000010', /nearly invisible/],
    ['box 10 10 50 50 color=chartreuse', /unknown color/],
    ['label 10 10 "x" icon=apple.logo', /not allowed/],
    ['label 10 10 "Please enter your password here"', /password/],
    ['card 10 10 "What is the verification code?"', /password or code/],
    ['line 1 1 9 9 "label"', /takes no text/],
    ['circle #1', /no element table/],
    ['line #1', /coordinates, not #N/],
    ['erase', /erase needs/],
    ['box 10 10 50 50 sparkly', /unknown box option/],
    ['ink sparkle 1 2', /ink needs a shape/],
  ])('refuses %s', (text, reason) => expect(rejected(text)).toMatch(reason));

  it('reads capitalised drawing words with no geometry as prose', () => {
    prose('Box the region where the results are');
    prose('Clear the search field first');
    prose('Label: this is the inbox');
    prose('Answer: the menu is at the top');
  });
});

describe('lenient forms', () => {
  it.each<[string, HeyAppuLine]>([
    ['- click 10, 20', { verb: 'click', x: 10, y: 20, button: 'left', count: 1 }],
    ['* click 10 20', { verb: 'click', x: 10, y: 20, button: 'left', count: 1 }],
    ['• move 1 2', { verb: 'move', x: 1, y: 2 }],
    ['1. click(10, 20)', { verb: 'click', x: 10, y: 20, button: 'left', count: 1 }],
    ['2) press return', { verb: 'press', keys: ['return'] }],
    ['`press cmd+l`', { verb: 'press', keys: ['cmd', 'l'] }],
    ['press cmd + l', { verb: 'press', keys: ['cmd', 'l'] }],
    ['press(cmd+l);', { verb: 'press', keys: ['cmd', 'l'] }],
    ['click 10.6 20.2', { verb: 'click', x: 11, y: 20, button: 'left', count: 1 }],
    ['type “smart quotes”', { verb: 'type', text: 'smart quotes' }],
    ['type ‘single’', { verb: 'type', text: 'single' }],
    ['type "line\\nbreak \\"q\\""', { verb: 'type', text: 'line\nbreak "q"' }],
    ['type: "colon"', { verb: 'type', text: 'colon' }],
    ['hotkey cmd+t', { verb: 'press', keys: ['cmd', 't'] }],
    ['key escape', { verb: 'press', keys: ['escape'] }],
    ['hover 5 5', { verb: 'move', x: 5, y: 5 }],
    ['sleep 100', { verb: 'wait', ms: 100 }],
    ['finish "ok"', { verb: 'done', text: 'ok' }],
    ['write "x"', { verb: 'type', text: 'x' }],
    ['CLICK 1 2', { verb: 'click', x: 1, y: 2, button: 'left', count: 1 }],
    ['click 10 20 2x', { verb: 'click', x: 10, y: 20, button: 'left', count: 2 }],
  ])('%s', (text, expected) => expect(line(text)).toEqual(expected));

  it('keeps the model\'s own words when it rewrote a line', () => {
    const p = parseLine('- click 10, 20', FRAME);
    expect(p).toMatchObject({ ok: true, raw: 'click 10 20', written: 'click 10, 20' });
    const plain = parseLine('click 10 20', FRAME);
    expect(plain).toMatchObject({ ok: true, raw: 'click 10 20' });
    expect(plain && plain.ok && plain.written).toBeFalsy();
  });
});

describe('prose and refusals', () => {
  it('ignores prose', () => {
    for (const text of ['I will open the browser now.', 'Move the mouse to the search box', 'Type the query into the box', 'Click the blue button', 'Press the Send button',
      'Scroll down to see more', 'Wait for the page to load', 'Open the settings menu', '', '   ', '# comment', '// comment', 'Let me think.', 'Task: find the file',
      'click the Send button', 'double check the address', 'Point at the top bar', 'Done.']) prose(text);
  });

  it.each([
    ['click 10', /click needs X Y/],
    ['click 2000 10', /outside/],
    ['click -1 10', /outside/],
    ['click 1 2 sideways', /unknown click option/],
    ['move 1 2 3', /only X Y/],
    ['drag 1 2 3', /drag needs/],
    ['drag 1 2 3 9000', /outside/],
    ['scroll 1 2', /scroll needs/],
    ['scroll 1 2 0 0', /DX or DY/],
    ['scroll 1 2 0 3000', /notches/],
    ['scroll 5000 2 0 3', /outside/],
    ['press cmd+notakey', /unknown key/],
    ['press', /needs KEY/],
    ['press a+b', /unknown key/],
    ['hold notakey', /unknown key/],
    ['hold mouse sideways', /mouse button/],
    ['wait 999999', /wait must be/],
    ['wait -5', /wait must be/],
    ['wait', /wait needs/],
    ['inspect 1 2 0 4', /positive/],
    ['copy 1 2 3 4', /at least 8/],
    ['copy 5000 2 30 40', /outside/],
    ['task activate abc', /numeric ID/],
    ['task add ""', /needs text/],
    ['task rename 3', /add, activate or done/],
    ['type ""', /needs text/],
    ['type "x\u0007y"', /control characters/],
    [`type "${'a'.repeat(2001)}"`, /longer than 2000/],
    ['say ""', /needs text/],
    ['open ""', /open needs/],
    ['open "javascript:alert(1)"', /Only web links/],
    ['open "file:///etc/passwd"', /Only web links/],
    ['open "https://user:pw@example.org"', /malformed/],
    ['point 5000 1', /outside/],
    ['point 1 2 label', /optional quoted label/],
    ['handoff', /handoff needs/],
    ['handoff "a" "b" "c"', /handoff needs/],
    ['ink', /ink needs a shape/],
  ])('%s', (text, reason) => expect(rejected(text)).toMatch(reason));

  it('refuses a cut-off quote rather than running half of it', () => {
    for (const text of ['type "rm -rf ~/Doc', 'say "half', "type 'x", 'type "', 'done "all good', 'task add "x', 'open "Saf']) expect(rejected(text)).toMatch(/unterminated/);
  });

  it('refuses numbers past 32 bits and absurd lengths without trouble', () => {
    for (const prefix of ['wait ', 'click 0 0 x', 'task activate ', 'scroll 0 0 0 ', 'move 1 ']) expect(parseLine(prefix + '9'.repeat(5000), FRAME)?.ok).toBe(false);
    expect(rejected(`type "${'a'.repeat(20_000)}"`)).toMatch(/longer than/);
  });
});

describe('the 0–1000 grid', () => {
  const GRID: LineParserOptions = { ...FRAME, space: 'grid1000' };

  it('checks on the grid, then converts to frame pixels and keeps the model\'s words', () => {
    const p = parseLine('click 500 500', GRID)!;
    expect(p).toMatchObject({ ok: true, line: { verb: 'click', x: 640, y: 400 }, raw: 'click 640 400', written: 'click 500 500' });
    expect(line('click 1000 1000', GRID)).toMatchObject({ x: 1279, y: 799 });
    expect(line('scroll 500 500 0 3', GRID)).toEqual({ verb: 'scroll', x: 640, y: 400, dx: 0, dy: 3 });
    expect(line('drag 0 0 1000 500', GRID)).toEqual({ verb: 'drag', from: { x: 0, y: 0 }, to: { x: 1279, y: 400 } });
    expect(line('inspect 500 500 100 100', GRID)).toEqual({ verb: 'inspect', rect: { x: 640, y: 400, w: 128, h: 80 } });
    expect(line('circle 500 500 100', GRID)).toEqual({ verb: 'draw', drawing: { shape: 'circle', at: { x: 640, y: 400, r: 104 } } });
    expect(line('box 900 900 100 100', GRID)).toEqual({ verb: 'draw', drawing: { shape: 'box', at: { x: 1152, y: 720, w: 128, h: 80 } } });
    expect(rejected('box 900 900 500 500', GRID)).toMatch(/runs outside/);
    expect(line('pen 500 500 1 0 1 0', GRID)).toEqual({ verb: 'draw', drawing: { shape: 'pen', from: { x: 640, y: 400 }, moves: [{ x: 1, y: 0 }, { x: 1, y: 0 }] } });
  });

  it('refuses what is off the grid, or collapses to one pixel', () => {
    expect(rejected('click 1001 5', GRID)).toMatch(/outside/);
    expect(rejected('line 500 500 500 500', GRID)).toMatch(/two different points/);
    const tiny: LineParserOptions = { width: 4, height: 4, space: 'grid1000', platform: 'mac' };
    expect(rejected('line 100 100 110 110', tiny)).toMatch(/in pixels/);
    expect(rejected('pen 100 100 1 1', tiny)).toMatch(/longer than one pixel/);
  });
});

describe('the stream', () => {
  it('gives each line the moment its newline arrives', () => {
    const p = createLineParser(FRAME);
    expect(p.feed('click 1')).toEqual([]);
    const first = p.feed('0 20\npre');
    expect(first.map((l) => l.ok && l.raw)).toEqual(['click 10 20']);
    const second = p.feed('ss return\ntype "a');
    expect(second.map((l) => l.ok && l.line.verb)).toEqual(['press']);
    expect(p.feed('b"\n').map((l) => l.ok && l.line)).toEqual([{ verb: 'type', text: 'ab' }]);
    expect(p.flush()).toEqual([]);
  });

  it('reads the last line on flush, with no newline', () => {
    const p = createLineParser(FRAME);
    expect(p.feed('done "ok"')).toEqual([]);
    expect(p.flush().map((l) => l.ok && l.line)).toEqual([{ verb: 'done', text: 'ok' }]);
  });

  it('reads code fences, counts lines in order and keeps prose for feedback', () => {
    const out = parseAll('Sure, here is the plan:\n```text\nclick 1 2\npress return\nclick 1\n```\ndone "ok"', FRAME);
    expect(out.map((l: ParsedLine) => (l.ok ? l.line.verb : 'rejected'))).toEqual(['click', 'press', 'rejected', 'done']);
    expect(out.map((l) => (l.ok ? l.index : l.rejected.index))).toEqual([0, 1, 2, 3]);
    const p = createLineParser(FRAME);
    p.feed('I will search now.\nclick 1 2\n');
    expect(p.prose).toEqual(['I will search now.']);
    expect(parseAll('```click 5 6```', FRAME).map((l) => l.ok && l.raw)).toEqual(['click 5 6']);
  });

  it('copes with CRLF, chunks of one character and very long runs without a newline', () => {
    const p = createLineParser(FRAME);
    const text = 'move 1 2\r\npress cmd+l\r\ntype "x"\r\n';
    const got: ParsedLine[] = [];
    for (const ch of text) got.push(...p.feed(ch));
    expect(got.map((l) => l.ok && l.raw)).toEqual(['move 1 2', 'press cmd+l', 'type "x"']);
    const big = createLineParser(FRAME);
    expect(big.feed('x'.repeat(20_000))).toEqual([]);
    expect(big.feed('\nclick 1 2\n').map((l) => l.ok && l.raw)).toEqual(['click 1 2']);
  });

  it('needs the frame size', () => {
    expect(() => createLineParser({ ...FRAME, width: 0 })).toThrow(/frame size/);
  });
});

describe('canonical lines parse back to themselves', () => {
  it.each([
    'move 1 2', 'click 1 2', 'click 1 2 right x2', 'double 3 4', 'drag 1 2 3 4', 'scroll 1 2 0 -3', 'type "a \\"b\\"\\nc"', 'press cmd+shift+t', 'hold shift', 'hold mouse right',
    'release all', 'wait 10', 'inspect 1 2 3 4', 'copy 1 2 30 40', 'say "hi"', 'done "ok"', 'note "n"', 'task add "t"', 'task done 4', 'open "Safari"', 'point 1 2 "x"',
    'handoff "Bot" "do it"', 'box 1 2 30 40 "x" @a color=red keep', 'circle 50 50 10', 'arrow 1 1 9 9 straight', 'stroke 1 1 2 2', 'step 3 5 5 "s"', 'card 5 5 "c"', 'text 5 5 "t"',
    'pen 5 5 1 1', 'marker 5 5 2 2 width=8 speed=300', 'erase @a', 'erase 1 1 10 10', 'answer 5 5 "a"', 'answer "a"', 'clear',
  ])('%s', (text) => {
    const p = parseLine(text, FRAME);
    expect(p && p.ok && p.raw).toBe(text);
    expect(p && p.ok && formatLine(p.line)).toBe(text);
  });
});
