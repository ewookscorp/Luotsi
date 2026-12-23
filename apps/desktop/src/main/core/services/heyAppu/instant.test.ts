import { describe, expect, it } from 'vitest';
import { HeyAppuLineSchema, type HeyAppuLine, type HeyAppuPlatform } from '@appubot/protocol';
import type { InstantContext, InstantMatch } from './contracts';
import { formatLine, parseLine } from './grammar';
import { isBrowser, matchInstant } from './instant';

const FRAME = { width: 1280, height: 800 };
const ctx = (over: Partial<InstantContext> = {}): InstantContext => ({ platform: 'mac', frame: FRAME, pointer: { x: 100, y: 200 }, now: 1_000_000, ...over });
const SAFARI = { pid: 7, name: 'Safari', browser: true };
const MAIL = { pid: 8, name: 'Mail', browser: false };

function lines(text: string, c: InstantContext = ctx()): HeyAppuLine[] {
  const m = matchInstant(text, c);
  if (m?.kind !== 'lines') throw new Error(`${text}: ${JSON.stringify(m)}`);
  for (const l of m.lines) {
    expect(HeyAppuLineSchema.parse(l)).toEqual(l);
    // every instant line is a line the grammar reads back the same
    const back = parseLine(formatLine(l), { ...FRAME, space: 'pixels', platform: c.platform });
    expect(back && back.ok && back.line).toEqual(l);
  }
  return m.lines;
}
const one = (text: string, c?: InstantContext) => lines(text, c)[0]!;
const chip = (text: string, c: InstantContext = ctx()) => (matchInstant(text, c) as Extract<InstantMatch, { kind: 'lines' }>).chip;
const scroll = (dy: number, x = 100, y = 200, dx = 0): HeyAppuLine => ({ verb: 'scroll', x, y, dx, dy });
const press = (...keys: string[]): HeyAppuLine => ({ verb: 'press', keys });

describe('scrolling', () => {
  it.each<[string, HeyAppuLine]>([
    ['scroll down', scroll(45)],
    ['Scroll up 5', scroll(-75)],
    ['scroll down by 2 notches', scroll(30)],
    ['scroll down a bit', scroll(15)],
    ['scroll up a lot', scroll(-120)],
    ['please scroll down.', scroll(45)],
    ['Hey Appu, scroll down please!', scroll(45)],
    ['scroll right', scroll(0, 100, 200, 45)],
    ['Scroll down a full page', scroll(85)],
    ['scroll up one whole screen', scroll(-85)],
    ['scroll down 2 pages', scroll(170)],
    ['scroll down three pages', scroll(255)],
    ['scroll up half a page', scroll(-43)],
    ['page down', scroll(85)],
    ['Page up.', scroll(-85)],
    ['one more page', scroll(85)],
    // Hindi, in Roman letters and Devanagari
    ['neeche scroll karo', scroll(45)],
    ['upar scroll karo', scroll(-45)],
    ['thoda neeche karo', scroll(15)],
    ['bahut upar scroll karo', scroll(-120)],
    ['5 baar neeche scroll karo', scroll(75)],
    ['scroll neeche', scroll(45)],
    ['neeche jao', scroll(45)],
    ['नीचे स्क्रॉल करो', scroll(45)],
    ['ऊपर स्क्रॉल कीजिए', scroll(-45)],
    ['थोड़ा नीचे करो', scroll(15)],
    ['थोडा नीचे करो', scroll(15)],
    ['ek page neeche', scroll(85)],
    ['do page upar karo', scroll(-170)],
    ['आधा पेज नीचे', scroll(43)],
    ['एक पेज ऊपर', scroll(-85)],
    ['agla page', scroll(85)],
  ])('%s', (text, expected) => expect(one(text)).toEqual(expected));

  it('scrolls at the frame\'s centre when the pointer is off it or unknown', () => {
    expect(one('scroll down', ctx({ pointer: undefined }))).toEqual(scroll(45, 640, 400));
    expect(one('scroll down', ctx({ pointer: { x: 5000, y: 5 } }))).toEqual(scroll(45, 640, 400));
  });

  it('turns steps into wheel clicks per system: about 10 points a click on a Mac, three lines elsewhere', () => {
    const win = ctx({ platform: 'windows' });
    expect(one('scroll down', win)).toEqual(scroll(3));
    expect(one('scroll up a lot', win)).toEqual(scroll(-8));
    expect(one('page down', win)).toEqual(scroll(6));
    expect(one('scroll up half a page', ctx({ platform: 'linux' }))).toEqual(scroll(-3));
    expect(one('scroll down a bit')).toEqual(scroll(15));
    expect(one('page down')).toEqual(scroll(85));
    expect(one('scroll down 10 pages')).toEqual(scroll(850));
  });

  it('refuses while there is no screen', () => {
    expect(matchInstant('scroll down', ctx({ frame: undefined, pointer: undefined }))).toEqual({ kind: 'refused', reason: expect.stringMatching(/screen/) });
    expect(matchInstant('page down', ctx({ frame: undefined }))).toMatchObject({ kind: 'refused' });
  });

  it('repeats the last scroll only within 15 s', () => {
    const last = { line: scroll(4), at: 1_000_000 };
    expect(one('again', ctx({ lastScroll: last, now: 1_014_900 }))).toEqual(scroll(4));
    expect(one('a little more', ctx({ lastScroll: last, now: 1_001_000 }))).toEqual(scroll(2));
    expect(one('keep going', ctx({ lastScroll: { line: scroll(-1), at: 0 }, now: 3 }))).toEqual(scroll(-1));
    expect(one('a bit more', ctx({ lastScroll: { line: scroll(-1), at: 0 }, now: 3 }))).toEqual(scroll(-1));
    expect(one('phir se', ctx({ lastScroll: last, now: 1_000_100 }))).toEqual(scroll(4));
    expect(one('थोड़ा और', ctx({ lastScroll: last, now: 1_000_100 }))).toEqual(scroll(2));
    expect(one('Another page, please', ctx({ lastScroll: { line: scroll(-6), at: 0 }, now: 5_000 }))).toEqual(scroll(-6));
    expect(chip('again', ctx({ lastScroll: last, now: 1_000_100 }))).toBe('Scroll down again');
    expect(matchInstant('again', ctx({ lastScroll: last, now: 1_015_100 }))).toBeNull();
    expect(matchInstant('again', ctx())).toBeNull();
    expect(matchInstant('a little more', ctx())).toBeNull();
    expect(matchInstant('another', ctx())).toBeNull();
    expect(matchInstant('another one', ctx())).toBeNull();
    expect(one('another page', ctx({ lastScroll: last, now: 1_030_000 }))).toEqual(scroll(85));
  });

  it('shows a chip in words', () => {
    expect(chip('scroll down')).toBe('Scroll down');
    expect(chip('scroll up 5')).toBe('Scroll up 5');
    expect(chip('scroll down 2 pages')).toBe('Scroll down 2 pages');
    expect(chip('नीचे स्क्रॉल करो')).toBe('Scroll down');
  });
});

describe('keys and shortcuts', () => {
  it.each<[string, HeyAppuPlatform, HeyAppuLine]>([
    ['next tab', 'mac', press('ctrl', 'tab')],
    ['go to the previous tab', 'windows', press('ctrl', 'shift', 'tab')],
    ['agla tab', 'mac', press('ctrl', 'tab')],
    ['पिछला टैब', 'mac', press('ctrl', 'shift', 'tab')],
    ['zoom in', 'mac', press('cmd', '=')],
    ['zoom out', 'linux', press('ctrl', '-')],
    ['zoom in karo', 'windows', press('ctrl', '=')],
    ['undo', 'mac', press('cmd', 'z')],
    ['Undo that, please', 'windows', press('ctrl', 'z')],
    ['undo karo', 'mac', press('cmd', 'z')],
    ['press cmd+t', 'mac', press('cmd', 't')],
    ['press\tcmd+t', 'mac', press('cmd', 't')],
    ['press command shift t', 'mac', press('cmd', 'shift', 't')],
    ['press return', 'mac', press('return')],
    ['press the ctrl+t keys please', 'windows', press('ctrl', 't')],
    ['enter dabao', 'mac', press('return')],
    ['एंटर दबाओ', 'mac', press('return')],
    ['cmd shift t dabao', 'mac', press('cmd', 'shift', 't')],
    ['escape press karo', 'linux', press('escape')],
  ])('%s on %s', (text, platform, expected) => expect(one(text, ctx({ platform }))).toEqual(expected));

  it.each<[string, string[], string[]]>([
    ['find', ['cmd', 'f'], ['ctrl', 'f']],
    ['Open the find bar.', ['cmd', 'f'], ['ctrl', 'f']],
    ['Find on this page', ['cmd', 'f'], ['ctrl', 'f']],
    ['search this page', ['cmd', 'f'], ['ctrl', 'f']],
    ['इस पेज पर ढूंढो', ['cmd', 'f'], ['ctrl', 'f']],
    ['Go back', ['cmd', '['], ['alt', 'left']],
    ['back', ['cmd', '['], ['alt', 'left']],
    ['peeche jao', ['cmd', '['], ['alt', 'left']],
    ['वापस जाओ', ['cmd', '['], ['alt', 'left']],
    ['go forward', ['cmd', ']'], ['alt', 'right']],
    ['आगे जाओ', ['cmd', ']'], ['alt', 'right']],
    ['Reload the page', ['cmd', 'r'], ['ctrl', 'r']],
    ['refresh', ['cmd', 'r'], ['ctrl', 'r']],
    ['page refresh karo', ['cmd', 'r'], ['ctrl', 'r']],
    ['रीलोड करो', ['cmd', 'r'], ['ctrl', 'r']],
    ['New tab', ['cmd', 't'], ['ctrl', 't']],
    ['open a new tab', ['cmd', 't'], ['ctrl', 't']],
    ['naya tab kholo', ['cmd', 't'], ['ctrl', 't']],
    ['नया टैब खोलो', ['cmd', 't'], ['ctrl', 't']],
  ])('%s in a browser', (text, mac, other) => {
    expect(one(text, ctx({ app: SAFARI }))).toEqual(press(...mac));
    expect(one(text, ctx({ platform: 'windows', app: { ...SAFARI, name: 'chrome.exe' } }))).toEqual(press(...other));
    expect(one(text, ctx({ platform: 'linux', app: { ...SAFARI, name: 'Firefox' } }))).toEqual(press(...other));
  });

  it('leaves browser keys to the planner outside a browser, and when the app is unknown', () => {
    for (const text of ['find', 'go back', 'go forward', 'reload', 'new tab', 'peeche jao', 'naya tab kholo', 'open the find bar']) {
      expect(matchInstant(text, ctx({ app: MAIL })), text).toBeNull();
      expect(matchInstant(text, ctx()), text).toBeNull();
    }
    expect(one('undo', ctx({ app: MAIL }))).toEqual(press('cmd', 'z'));
  });

  it('labels key chips per system', () => {
    expect(chip('press cmd+shift+t')).toBe('Press ⌘⇧T');
    expect(chip('press ctrl+l', ctx({ platform: 'windows' }))).toBe('Press Ctrl+L');
    expect(chip('go back', ctx({ app: SAFARI }))).toBe('Back');
  });

  it('knows browsers by name and bundle id', () => {
    for (const name of ['Safari', 'Google Chrome', 'Google Chrome Canary', 'Firefox Developer Edition', 'Arc', 'msedge.exe', 'Brave Browser', 'Microsoft Edge Beta']) expect(isBrowser(name), name).toBe(true);
    for (const name of ['Mail', 'Xcode', 'Visual Studio Code', 'Notes', 'Safari Notes Helper2', undefined]) expect(isBrowser(name as string | undefined), String(name)).toBe(name === 'Safari Notes Helper2');
    expect(isBrowser('Chromium Helper', 'com.google.Chrome')).toBe(true);
  });
});

describe('clicks at the pointer', () => {
  it.each<[string, HeyAppuLine]>([
    ['click', { verb: 'click', x: 100, y: 200, button: 'left', count: 1 }],
    ['click here', { verb: 'click', x: 100, y: 200, button: 'left', count: 1 }],
    ['double click', { verb: 'double', x: 100, y: 200 }],
    ['right-click here', { verb: 'click', x: 100, y: 200, button: 'right', count: 1 }],
    ['right\u00a0click', { verb: 'click', x: 100, y: 200, button: 'right', count: 1 }],
    ['double  click', { verb: 'double', x: 100, y: 200 }],
    ['yahan click karo', { verb: 'click', x: 100, y: 200, button: 'left', count: 1 }],
    ['क्लिक करो', { verb: 'click', x: 100, y: 200, button: 'left', count: 1 }],
    ['डबल क्लिक करो', { verb: 'double', x: 100, y: 200 }],
    ['right click karo', { verb: 'click', x: 100, y: 200, button: 'right', count: 1 }],
  ])('%s', (text, expected) => expect(one(text)).toEqual(expected));

  it('needs the pointer on the screen', () => {
    expect(matchInstant('click', ctx({ pointer: undefined }))).toMatchObject({ kind: 'refused', reason: expect.stringMatching(/Point at/) });
    expect(matchInstant('click', ctx({ pointer: { x: 2000, y: 10 } }))).toMatchObject({ kind: 'refused' });
  });
});

describe('typing', () => {
  it.each<[string, string]>([
    ['type hello world', 'hello world'],
    ['type "hello  there" please', 'hello  there'],
    ['type\thello', 'hello'],
    ["type 'it works'", 'it works'],
    ['type "thanks, see you then"', 'thanks, see you then'],
    ['"namaste" likho', 'namaste'],
    ['hello likho', 'hello'],
    ['लिखो "नमस्ते"', 'नमस्ते'],
    ['"good morning" टाइप करो', 'good morning'],
  ])('%s', (text, typed) => expect(one(text)).toEqual({ verb: 'type', text: typed }));

  it('leaves text that reads like a task to the planner', () => {
    for (const text of ['type a reply to Anna', 'type thanks, see you then', 'type the date into the field', 'Anna ko reply likho', 'type', 'type ""']) expect(matchInstant(text, ctx()), text).toBeNull();
  });
});

describe('opening', () => {
  it.each<[string, string]>([
    ['open Safari', 'Safari'],
    ['open\u00a0Safari', 'Safari'],
    ['open the Downloads folder', 'Downloads'],
    ['open System Settings', 'System Settings'],
    ['open ~/Projects', '~/Projects'],
    ['open my Notes app please', 'Notes'],
    ['Chrome kholo', 'Chrome'],
    ['Chrome ko kholo', 'Chrome'],
    ['WhatsApp खोलो', 'WhatsApp'],
    ['Downloads folder kholo', 'Downloads'],
    ['open example.com', 'https://example.com'],
    ['Open github.com/trending', 'https://github.com/trending'],
    ['please open "example.com/path?q=one&sort=two#top"', 'https://example.com/path?q=one&sort=two#top'],
    ['open http://example.org:8080/a', 'http://example.org:8080/a'],
    ['open https://example.org/a!', 'https://example.org/a!'],
    ['open mailto:me@example.org?subject=Hi%20there&body=Hello', 'mailto:me@example.org?subject=Hi%20there&body=Hello'],
    ['youtube.com kholo', 'https://youtube.com'],
    ['open Safari.app', 'Safari.app'],
    ['open com.apple.Safari', 'com.apple.Safari'],
  ])('%s', (text, target) => expect(one(text)).toEqual({ verb: 'open', target }));

  it('refuses a risky or malformed link at once, with no planner to try again', () => {
    for (const text of ['open file:///etc/passwd', 'open "javascript:alert(1)"', 'open ftp://example.org', 'open custom:abc', 'open data:text/plain,hello', 'open x-apple.systempreferences:com.apple.preference.security', 'file:///tmp kholo']) {
      expect(matchInstant(text, ctx()), text).toEqual({ kind: 'refused', reason: expect.stringMatching(/Only web links/) });
    }
    for (const text of ['open https://user@example.org', 'open https:///missing', 'open mailto:a@example.org?attach=x']) {
      expect(matchInstant(text, ctx()), text).toEqual({ kind: 'refused', reason: expect.stringMatching(/malformed/) });
    }
  });

  it('leaves longer requests to the planner', () => {
    for (const text of ['open settings and turn on dark mode', 'open the file in Preview', 'open example.com and find the docs', 'open a new window', 'open it', 'open Notes and type hello', 'Chrome kholo aur Gmail pe jao', 'open one two three four five']) {
      expect(matchInstant(text, ctx()), text).toBeNull();
    }
  });
});

describe('stop words', () => {
  it.each(['stop', 'Stop!', 'stop it', 'cancel', 'never mind', 'Appu, stop', 'stop please', 'ruko', 'ruk jao', 'bas', 'bas karo', 'band karo', 'रुको', 'बस', 'बस करो', 'रुक जाओ', 'छोड़ो', 'छोडो'])('%s stops', (text) => {
    expect(matchInstant(text, ctx())).toEqual({ kind: 'stop' });
  });

  it('only as a whole request', () => {
    for (const text of ['stop the timer', 'bus stop', 'cancel my subscription', 'band baaja baraat', 'stop recording and save it', 'बस स्टॉप']) expect(matchInstant(text, ctx()), text).toBeNull();
  });
});

describe('everything else goes to the planner', () => {
  it.each([
    'find the cheapest flight to Lisbon', 'scroll down and click buy', 'scroll down 500', 'scroll down 40 pages', 'scroll down a page and click the link', 'go to the next page of results',
    'another tab', 'click the Send button', 'press the blue button', 'find Jev on this page', 'go back to the inbox', 'forward', 'forward this to Anna', 'reload the app', 'new tab with gmail',
    '"undo"', "search 'this page'", '“go back”', 'type thanks', 'what is on my screen?', '', '   ', 'open', 'neeche scroll karo aur buy pe click karo', 'Gmail kholo aur Anna ko mail likho',
    'scroll down\nand click',
  ])('%s', (text) => expect(matchInstant(text, ctx({ app: SAFARI }))).toBeNull());

  it('a request longer than any command', () => expect(matchInstant('x'.repeat(5000), ctx())).toBeNull());

  it('matches or falls through quickly on padded and pasted text', () => {
    const start = performance.now();
    for (const gap of [' '.repeat(2000), '\t'.repeat(2000), '\u00a0'.repeat(2000), ', '.repeat(900)]) {
      matchInstant(`type "A${gap}B"`, ctx());
      matchInstant(`press ctrl${gap}t`, ctx());
      matchInstant(`open Downloads${gap}folder`, ctx());
      matchInstant(`scroll down,${gap}please continue`, ctx());
      matchInstant(`please${gap}`.repeat(10), ctx());
      matchInstant(`${'neeche '.repeat(250)}scroll karo`, ctx());
    }
    expect(performance.now() - start).toBeLessThan(500);
  });
});
