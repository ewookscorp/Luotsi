/**
 * Key names for Hey Appu's lines: the names a line may use, their aliases, chords (modifiers first, then one key), and
 * the shortcuts that differ per system. Pure data and string work, so the grammar, the instant commands and the gate
 * read keys the same way.
 */
import { HEY_APPU_MODIFIERS, type HeyAppuPlatform } from '@appubot/protocol';

export type Modifier = (typeof HEY_APPU_MODIFIERS)[number];

const NAMED = [
  'return', 'escape', 'tab', 'space', 'delete', 'forwarddelete', 'up', 'down', 'left', 'right', 'home', 'end', 'pageup', 'pagedown',
  'capslock', 'help', 'insert', 'volumeup', 'volumedown', 'mute',
  ...Array.from({ length: 20 }, (_, i) => `f${i + 1}`),
] as const;
const PUNCTUATION = ['=', '+', '-', ']', '[', '\\', "'", ';', ',', '.', '/', '`'];

/** Every key a line may name, in its normalised form. */
export const KEY_NAMES: ReadonlySet<string> = new Set<string>([
  ...'abcdefghijklmnopqrstuvwxyz0123456789',
  ...PUNCTUATION,
  ...NAMED,
  ...HEY_APPU_MODIFIERS,
]);

export const MODIFIERS: ReadonlySet<string> = new Set<string>(HEY_APPU_MODIFIERS);
export const isModifier = (key: string): key is Modifier => MODIFIERS.has(key);

/** Other names for a key, as models and people write them. Right-hand modifiers fold to the left. */
const ALIASES: Readonly<Record<string, string>> = {
  command: 'cmd', meta: 'cmd', super: 'cmd', win: 'cmd', windows: 'cmd', '⌘': 'cmd', mod: 'cmd',
  rightcmd: 'cmd', rcmd: 'cmd', rightcommand: 'cmd', rightwin: 'cmd', rightmeta: 'cmd', rightsuper: 'cmd',
  option: 'alt', opt: 'alt', '⌥': 'alt', altgr: 'alt', rightalt: 'alt', ralt: 'alt', rightoption: 'alt', ropt: 'alt',
  control: 'ctrl', ctl: 'ctrl', '⌃': 'ctrl', '^': 'ctrl', rightctrl: 'ctrl', rctrl: 'ctrl', rightcontrol: 'ctrl',
  '⇧': 'shift', rightshift: 'shift', rshift: 'shift', function: 'fn',
  enter: 'return', ret: 'return', '↩': 'return', '⏎': 'return', '↵': 'return', newline: 'return',
  esc: 'escape', '⎋': 'escape',
  backspace: 'delete', bksp: 'delete', bs: 'delete', '⌫': 'delete',
  del: 'forwarddelete', '⌦': 'forwarddelete', fwddelete: 'forwarddelete', forwarddel: 'forwarddelete',
  spacebar: 'space', '␣': 'space',
  pgup: 'pageup', pgdn: 'pagedown', pgdown: 'pagedown',
  arrowup: 'up', arrowdown: 'down', arrowleft: 'left', arrowright: 'right',
  uparrow: 'up', downarrow: 'down', leftarrow: 'left', rightarrow: 'right',
  '↑': 'up', '↓': 'down', '←': 'left', '→': 'right',
  ins: 'insert', caps: 'capslock', '⇪': 'capslock',
  minus: '-', dash: '-', hyphen: '-', equal: '=', equals: '=', plus: '+', comma: ',', period: '.', dot: '.', fullstop: '.',
  slash: '/', forwardslash: '/', backslash: '\\', semicolon: ';', quote: "'", apostrophe: "'", backtick: '`', backquote: '`', grave: '`',
  leftbracket: '[', bracketleft: '[', openbracket: '[', rightbracket: ']', bracketright: ']', closebracket: ']',
  // Hindi, as people say them
  'एंटर': 'return', 'इंटर': 'return', 'एस्केप': 'escape', 'टैब': 'tab', 'स्पेस': 'space', 'बैकस्पेस': 'delete', 'डिलीट': 'delete',
  'कमांड': 'cmd', 'कंट्रोल': 'ctrl', 'शिफ्ट': 'shift', 'ऑप्शन': 'alt', 'ऑल्ट': 'alt',
};

/**
 * The normalised name of `name`, or undefined for a key we don't know. Off the Mac, "delete" is the Delete key
 * (forward delete) and Backspace is `delete`, as the keyboards there are labelled.
 */
export function normalizeKey(name: string, platform: HeyAppuPlatform = 'mac'): string | undefined {
  const raw = name.trim();
  if (!raw) return undefined;
  const k = raw.toLowerCase().replace(/[\s_]+/g, '');
  if (!k) return undefined;
  if ([...k].length === 1 && KEY_NAMES.has(k)) return k;
  if (platform !== 'mac' && k === 'delete') return 'forwarddelete';
  const key = ALIASES[k] ?? ALIASES[raw] ?? k;
  return KEY_NAMES.has(key) ? key : undefined;
}

const ORDER: readonly string[] = HEY_APPU_MODIFIERS;

/**
 * "cmd+shift+t", "Ctrl + L", "cmd++" (cmd and "+"): modifiers first in a fixed order, then at most one other key. Undefined
 * when a key is unknown, a part is empty, or it names two ordinary keys.
 */
export function parseChord(text: string, platform: HeyAppuPlatform = 'mac'): string[] | undefined {
  let s = text.trim().replace(/\s*\+\s*/g, '+');
  if (!s || s === '+' || s.length > 80) return s === '+' ? ['+'] : undefined;
  let tail: string | undefined;
  if (s.endsWith('++')) { tail = '+'; s = s.slice(0, -2); }
  const parts = s ? s.split('+') : [];
  if (tail) parts.push(tail);
  if (parts.length === 0 || parts.length > 6 || parts.some((p) => !p)) return undefined;
  const mods = new Set<string>();
  let key: string | undefined;
  for (const p of parts) {
    const k = p === '+' ? '+' : normalizeKey(p, platform);
    if (!k) return undefined;
    if (isModifier(k)) mods.add(k);
    else if (key !== undefined) return undefined;
    else key = k;
  }
  const out = ORDER.filter((m) => mods.has(m));
  if (key !== undefined) out.push(key);
  return out;
}

/** A chord as a line writes it: `cmd+shift+t`. */
export const chordText = (keys: readonly string[]): string => keys.join('+');

const MAC_SYMBOL: Readonly<Record<string, string>> = { cmd: '⌘', ctrl: '⌃', alt: '⌥', shift: '⇧', fn: 'fn' };
const NAME_LABEL: Readonly<Record<string, string>> = {
  return: 'Return', escape: 'Esc', tab: 'Tab', space: 'Space', delete: 'Delete', forwarddelete: 'Forward Delete', up: '↑', down: '↓', left: '←', right: '→',
  home: 'Home', end: 'End', pageup: 'Page Up', pagedown: 'Page Down', capslock: 'Caps Lock', help: 'Help', insert: 'Insert',
  volumeup: 'Volume Up', volumedown: 'Volume Down', mute: 'Mute',
};
const OTHER_MOD: Readonly<Record<string, string>> = { cmd: 'Win', ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', fn: 'Fn' };

/** A chord as a person reads it: ⌘⇧T on a Mac, Ctrl+Shift+T elsewhere (Backspace off the Mac). */
export function chordLabel(keys: readonly string[], platform: HeyAppuPlatform): string {
  const label = (k: string) => {
    if (platform !== 'mac' && k === 'delete') return 'Backspace';
    if (platform !== 'mac' && k === 'forwarddelete') return 'Delete';
    return NAME_LABEL[k] ?? k.toUpperCase();
  };
  if (platform === 'mac') return keys.map((k) => MAC_SYMBOL[k] ?? label(k)).join('');
  return keys.map((k) => OTHER_MOD[k] ?? label(k)).join('+');
}

/** The modifier app shortcuts use: Command on a Mac, Control elsewhere. */
export const primaryModifier = (platform: HeyAppuPlatform): Modifier => (platform === 'mac' ? 'cmd' : 'ctrl');

/** Shortcuts the instant commands press, per system. */
export type Shortcut = 'find' | 'back' | 'forward' | 'reload' | 'newTab' | 'undo' | 'zoomIn' | 'zoomOut' | 'nextTab' | 'previousTab';

export function shortcutKeys(name: Shortcut, platform: HeyAppuPlatform): string[] {
  const mod = primaryModifier(platform);
  switch (name) {
    case 'back': return platform === 'mac' ? ['cmd', '['] : ['alt', 'left'];
    case 'forward': return platform === 'mac' ? ['cmd', ']'] : ['alt', 'right'];
    case 'find': return [mod, 'f'];
    case 'reload': return [mod, 'r'];
    case 'newTab': return [mod, 't'];
    case 'undo': return [mod, 'z'];
    case 'zoomIn': return [mod, '='];
    case 'zoomOut': return [mod, '-'];
    case 'nextTab': return ['ctrl', 'tab'];
    case 'previousTab': return ['ctrl', 'shift', 'tab'];
  }
}

/**
 * Whether `pressed` (with `held` keys still down) includes every key of `chord`: the gate matches a chord as a superset
 * of what is held and pressed, so `hold shift` then `press cmd+q` is still cmd+q.
 */
export function chordIncludes(chord: readonly string[], pressed: readonly string[], held: readonly string[] = []): boolean {
  const down = new Set([...pressed, ...held]);
  return chord.every((k) => down.has(k));
}
