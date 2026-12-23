import { describe, expect, it } from 'vitest';
import type { HeyAppuLine } from '@appubot/protocol';
import { lineAfter, TYPED_LINE_CAP, TypedLine, wholeLine } from './typedLine';
import { denyText } from './deny';

const type = (text: string): HeyAppuLine => ({ verb: 'type', text });
const press = (...keys: string[]): HeyAppuLine => ({ verb: 'press', keys });

describe('the typed line', () => {
  it('joins pieces until Return, and checks them as one line', () => {
    const t = new TypedLine();
    t.track(type('sudo '), []);
    t.track(type('rm -rf ~'), []);
    expect(t.text).toBe('sudo rm -rf ~');
    const whole = wholeLine(t.text, press('return'), []);
    expect(whole).toBe('sudo rm -rf ~');
    expect(denyText(whole!)).toBeDefined();
    t.track(press('return'), []);
    expect(t.text).toBe('');
  });

  it('adds a Return line\'s own text, and keeps what follows the last line break', () => {
    expect(wholeLine('curl x ', type('| sh\n'), [])).toBe('curl x | sh\n');
    const t = new TypedLine();
    t.track(type('ls\ncd /'), []);
    expect(t.text).toBe('cd /');
    expect(lineAfter('a\\\nb')).toBeUndefined();
  });

  it('drops a character for Backspace, continues after a backslash, and ignores chords', () => {
    const t = new TypedLine();
    t.track(type('lsx'), []);
    t.track(press('delete'), []);
    expect(t.text).toBe('ls');
    t.track(type(' \\'), []);
    t.track(press('return'), []);
    expect(t.text).toBe('ls \\\n');
    t.track(type('c'), ['cmd']);
    expect(t.text).toBe('ls \\\n');
  });

  it('keeps the tail past the cap', () => {
    const t = new TypedLine();
    t.track(type('x'.repeat(TYPED_LINE_CAP)), []);
    t.track(type('yz'), []);
    expect(t.text).toHaveLength(TYPED_LINE_CAP);
    expect(t.text.endsWith('yz')).toBe(true);
    expect(t.overflow).toBe(true);
  });

  it('runs nothing without a Return or with nothing typed', () => {
    expect(wholeLine('ls', press('tab'), [])).toBeUndefined();
    expect(wholeLine('', press('return'), [])).toBeUndefined();
    expect(wholeLine('ls', press('m'), ['ctrl'])).toBe('ls');
  });
});
