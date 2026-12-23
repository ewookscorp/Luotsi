import { describe, expect, it } from 'vitest';
import { chordIncludes, chordLabel, normalizeKey, parseChord, shortcutKeys } from './keys';

describe('key names', () => {
  it.each([
    ['Enter', 'return'], ['RETURN', 'return'], ['esc', 'escape'], ['Command', 'cmd'], ['⌘', 'cmd'], ['option', 'alt'], ['⌥', 'alt'], ['control', 'ctrl'],
    ['right_cmd', 'cmd'], ['RightShift', 'shift'], ['ralt', 'alt'], ['rightcontrol', 'ctrl'], ['win', 'cmd'], ['super', 'cmd'], ['page down', 'pagedown'],
    ['PgUp', 'pageup'], ['arrowleft', 'left'], ['↓', 'down'], ['backspace', 'delete'], ['del', 'forwarddelete'], ['F12', 'f12'], ['f20', 'f20'],
    ['comma', ','], ['plus', '+'], ['A', 'a'], ['7', '7'], ['\\', '\\'], ['एंटर', 'return'],
  ])('%s is %s', (name, key) => expect(normalizeKey(name)).toBe(key));

  it('refuses names it does not know', () => {
    for (const name of ['', ' ', 'notakey', 'f21', 'ctrlz', 'é', '😀']) expect(normalizeKey(name)).toBeUndefined();
  });

  it('reads "delete" as the Delete key off the Mac, and Backspace as delete everywhere', () => {
    expect(normalizeKey('delete', 'mac')).toBe('delete');
    expect(normalizeKey('delete', 'windows')).toBe('forwarddelete');
    expect(normalizeKey('delete', 'linux')).toBe('forwarddelete');
    expect(normalizeKey('backspace', 'windows')).toBe('delete');
  });
});

describe('chords', () => {
  it.each([
    ['cmd+shift+t', ['cmd', 'shift', 't']],
    ['shift+cmd+t', ['cmd', 'shift', 't']],
    ['Ctrl + L', ['ctrl', 'l']],
    ['cmd++', ['cmd', '+']],
    ['cmd+-', ['cmd', '-']],
    ['+', ['+']],
    ['rightcmd+q', ['cmd', 'q']],
    ['cmd+cmd+w', ['cmd', 'w']],
    ['shift', ['shift']],
    ['return', ['return']],
  ])('%s', (text, keys) => expect(parseChord(text)).toEqual(keys));

  it('refuses unknown keys, empty parts and two ordinary keys', () => {
    for (const text of ['cmd+notakey', 'cmd+', '+cmd', 'a+b', 'cmd+a+b', '', 'cmd++x', 'a+b+c+d+e+f+g']) expect(parseChord(text), text).toBeUndefined();
  });

  it('labels a chord the way each system writes it', () => {
    expect(chordLabel(['cmd', 'shift', 't'], 'mac')).toBe('⌘⇧T');
    expect(chordLabel(['ctrl', 'shift', 't'], 'windows')).toBe('Ctrl+Shift+T');
    expect(chordLabel(['return'], 'linux')).toBe('Return');
    expect(chordLabel(['delete'], 'windows')).toBe('Backspace');
  });

  it('uses each system\'s own shortcuts', () => {
    expect(shortcutKeys('back', 'mac')).toEqual(['cmd', '[']);
    expect(shortcutKeys('back', 'windows')).toEqual(['alt', 'left']);
    expect(shortcutKeys('reload', 'linux')).toEqual(['ctrl', 'r']);
    expect(shortcutKeys('zoomIn', 'mac')).toEqual(['cmd', '=']);
    expect(shortcutKeys('nextTab', 'mac')).toEqual(['ctrl', 'tab']);
  });

  it('matches a chord inside what is held and pressed', () => {
    expect(chordIncludes(['cmd', 'q'], ['q'], ['cmd'])).toBe(true);
    expect(chordIncludes(['cmd', 'q'], ['cmd', 'shift', 'q'])).toBe(true);
    expect(chordIncludes(['cmd', 'q'], ['q'])).toBe(false);
  });
});
