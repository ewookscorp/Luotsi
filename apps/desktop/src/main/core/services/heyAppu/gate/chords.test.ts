import { describe, expect, it } from 'vitest';
import type { HeyAppuLine, HeyAppuPlatform } from '@appubot/protocol';
import { entersLine, hasLineBreak, lineChord, quits } from './chords';
import { COMBO_COUNTS, globalShortcut, privateShortcut } from './globalCombos';
import { LINE_BREAKS } from './deny';

const press = (...keys: string[]): HeyAppuLine => ({ verb: 'press', keys });
const type = (text: string): HeyAppuLine => ({ verb: 'type', text });

describe('the chord matrix', () => {
  const rows: [HeyAppuPlatform, string[], string | undefined][] = [
    ['mac', ['cmd', 'delete'], 'chord-delete'],
    ['mac', ['cmd', 'alt', 'delete'], 'chord-delete'],
    ['mac', ['cmd', 'q'], 'chord-quit'],
    ['mac', ['cmd', 'w'], 'chord-quit'],
    ['mac', ['cmd', 'shift', 'w'], 'chord-quit'],
    ['mac', ['cmd', 'return'], 'chord-send'],
    ['mac', ['cmd', 'shift', 'd'], 'chord-send'],
    ['mac', ['cmd', 'c'], undefined],
    ['mac', ['ctrl', 'w'], undefined],
    ['mac', ['delete'], undefined],
    ['windows', ['shift', 'forwarddelete'], 'chord-delete'],
    ['windows', ['alt', 'f4'], 'chord-quit'],
    ['windows', ['ctrl', 'w'], 'chord-quit'],
    ['windows', ['ctrl', 'f4'], 'chord-quit'],
    ['windows', ['ctrl', 'return'], 'chord-send'],
    ['windows', ['alt', 's'], 'chord-send'],
    ['windows', ['cmd', 'r'], 'chord-run'],
    ['windows', ['cmd', 'l'], 'chord-run'],
    ['windows', ['cmd', 'q'], undefined],
    ['linux', ['alt', 'f4'], 'chord-quit'],
    ['linux', ['ctrl', 'q'], 'chord-quit'],
    ['linux', ['shift', 'forwarddelete'], 'chord-delete'],
    ['linux', ['cmd', 'r'], undefined],
  ];
  it.each(rows)('%s %j → %s', (platform, keys, reason) => expect(lineChord(press(...keys), [], platform)).toBe(reason));

  it('matches inside what is held: a held modifier and a later key are one chord', () => {
    expect(lineChord(press('q'), ['cmd'], 'mac')).toBe('chord-quit');
    expect(lineChord(press('delete'), ['cmd', 'shift'], 'mac')).toBe('chord-delete');
    expect(lineChord({ verb: 'hold', key: 'delete' }, ['cmd'], 'mac')).toBe('chord-delete');
    expect(lineChord({ verb: 'hold', key: 'cmd' }, ['delete'], 'mac')).toBe('chord-delete');
    expect(lineChord({ verb: 'hold', key: 'cmd' }, [], 'mac')).toBeUndefined();
    expect(lineChord(press('q'), ['cmd', 'mouse'], 'mac')).toBe('chord-quit');
  });

  it('reads text typed under a held Command, Control or Option as chords', () => {
    expect(lineChord(type('hello q'), ['cmd'], 'mac')).toBe('chord-quit');
    expect(lineChord(type('w'), ['ctrl'], 'windows')).toBe('chord-quit');
    expect(lineChord(type('W'), ['shift'], 'windows')).toBeUndefined();
    expect(lineChord(type('\n'), ['cmd'], 'mac')).toBe('chord-send');
  });

  it('finds quitting under another chord', () => {
    expect(quits(press('cmd', 'delete', 'q'), [], 'mac')).toBe(true);
    expect(quits(press('cmd', 'c'), [], 'mac')).toBe(false);
  });
});

describe('line breaks and Return', () => {
  it('knows 11 characters that type as Return', () => {
    expect(LINE_BREAKS).toHaveLength(11);
    for (const c of LINE_BREAKS) expect(hasLineBreak(`a${c}b`)).toBe(true);
    expect(hasLineBreak('a\tb')).toBe(false);
  });

  it('knows when a line runs what was typed', () => {
    expect(entersLine(press('return'), [])).toBe(true);
    expect(entersLine(press('shift', 'return'), [])).toBe(true);
    expect(entersLine(press('m'), ['ctrl'])).toBe(true);
    expect(entersLine(press('ctrl', 'j'), [])).toBe(true);
    expect(entersLine(type('ls\n'), [])).toBe(true);
    expect(entersLine(type('m'), ['ctrl'])).toBe(true);
    expect(entersLine(type('ls'), [])).toBe(false);
    expect(entersLine(press('tab'), [])).toBe(false);
  });
});

describe('system shortcuts', () => {
  it('has 4 on a Mac, 7 on Windows and 6 on Linux, and 11 for Private Drive on a Mac', () => {
    expect(COMBO_COUNTS.global).toEqual({ mac: 4, windows: 7, linux: 6 });
    expect(COMBO_COUNTS.private.mac).toBe(11);
  });

  it('matches exactly, with what is held', () => {
    expect(globalShortcut(press('cmd', 'space'), [], 'mac')).toBe(true);
    expect(globalShortcut(press('space'), ['cmd'], 'mac')).toBe(true);
    expect(globalShortcut(press('cmd', 'shift', 'space'), [], 'mac')).toBe(false);
    expect(globalShortcut(press('cmd'), [], 'windows')).toBe(true);
    expect(globalShortcut(press('alt', 'tab'), [], 'linux')).toBe(true);
    expect(globalShortcut(press('alt', 'tab'), [], 'mac')).toBe(false);
    expect(privateShortcut(press('cmd', 'shift', '4'), [], 'mac')).toBe(true);
    expect(privateShortcut(press('cmd', 'shift', 's'), [], 'windows')).toBe(true);
    expect(privateShortcut(press('cmd', 'c'), [], 'mac')).toBe(false);
  });
});
