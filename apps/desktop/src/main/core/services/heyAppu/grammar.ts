/**
 * The line grammar: a plan is one action per line, and each line is parsed the moment its newline arrives, so it can
 * be checked and sent while the model is still writing.
 *
 *     move X Y                 click X Y [left|right|middle] [x2|x3]     double X Y
 *     drag X1 Y1 X2 Y2         scroll X Y DX DY   (notches; DY > 0 is down)
 *     type "text"              press KEY[+KEY]    hold KEY | hold mouse [button]    release KEY | mouse | all
 *     wait MS                  inspect X Y W H    copy X Y W H
 *     say "reply"              done "summary"     note "text"
 *     task add "text" | task activate ID | task done ID
 *     open "Safari" | open "Downloads" | open "https://…" | open "mailto:…"
 *     press #N | click #N      type #N "text"     focus #N
 *     point X Y ["label"] | point #N ["label"]
 *     handoff "request" | handoff "Bot name" "request"
 *     box, ellipse, circle, line, arrow, stroke, step, label, card, text, pen, marker, erase, answer, clear
 *
 * It is lenient with what models write: bullets, numbering, backticks and code fences, commas between numbers,
 * `click(10, 20)`, smart quotes and `cmd + l`. A line that doesn't start with a verb is prose: kept for feedback, never
 * an error. Coordinates are frame pixels, or the 0–1000 grid (checked on the grid, then converted). Element lines need
 * the turn's element table; without it they are refused so the model uses coordinates.
 */
import { HEY_APPU_LIMITS as L, type HeyAppuDrawOptions, type HeyAppuDrawing, type HeyAppuElementTable, type HeyAppuLine, type HeyAppuMouseButton, type HeyAppuPlatform, type HeyAppuPoint } from '@appubot/protocol';
import type { CreateLineParser, LineParser, LineParserOptions, ParsedLine } from './contracts';
import { chordText, normalizeKey, parseChord } from './keys';
import { linkError } from './links';
import { DEFAULT_STEPS, stepsToNotches } from './notches';

/* ---------- words ---------- */

const DRAW_SHAPES = ['box', 'highlight', 'circle', 'ellipse', 'line', 'arrow', 'stroke', 'step', 'label', 'card', 'text', 'pen', 'marker', 'erase', 'answer'] as const;
type DrawVerb = (typeof DRAW_SHAPES)[number] | 'clear';
const DRAW_VERBS: ReadonlySet<string> = new Set<string>([...DRAW_SHAPES, 'clear']);
const DRAW_ALIASES: Readonly<Record<string, string>> = {
  rect: 'box', rectangle: 'box', square: 'box', oval: 'ellipse', polyline: 'stroke', path: 'stroke', highlighter: 'marker', badge: 'step', eraser: 'erase', callout: 'card',
};
const VERBS: ReadonlySet<string> = new Set<string>([
  'move', 'click', 'double', 'drag', 'scroll', 'type', 'press', 'hold', 'release', 'wait', 'inspect', 'copy', 'say', 'done', 'note', 'task', 'open', 'focus', 'point', 'handoff', 'ink', ...DRAW_VERBS,
]);
const VERB_ALIASES: Readonly<Record<string, string>> = {
  doubleclick: 'double', double_click: 'double', dblclick: 'double', rightclick: 'click', right_click: 'click', middleclick: 'click', middle_click: 'click',
  tripleclick: 'click', triple_click: 'click', leftclick: 'click', left_click: 'click', tap: 'click',
  mouse_move: 'move', mousemove: 'move', hover: 'move', moveto: 'move', move_to: 'move',
  key: 'press', keys: 'press', hotkey: 'press', keypress: 'press', key_press: 'press', shortcut: 'press',
  sleep: 'wait', finish: 'done', write: 'type', type_text: 'type', speak: 'say', hand_off: 'handoff', delegate: 'handoff',
  launch: 'open', ...DRAW_ALIASES,
};
const PLAIN_CLICKS: ReadonlySet<string> = new Set(['click', 'press', 'leftclick', 'left_click', 'tap']);
const STRING_VERBS: ReadonlySet<string> = new Set(['type', 'say', 'done', 'note', 'open']);
const BUTTONS: ReadonlySet<string> = new Set(['left', 'right', 'middle']);
const COLORS: ReadonlySet<string> = new Set(['red', 'orange', 'yellow', 'green', 'mint', 'teal', 'cyan', 'blue', 'indigo', 'purple', 'pink', 'brown', 'gray', 'grey', 'white', 'black']);
/** Icons a drawing may not wear: they would pass a mark off as the system's own. */
const REFUSED_ICONS: ReadonlySet<string> = new Set(['apple.logo', 'applelogo', 'lock.shield', 'lock.shield.fill', 'checkmark.shield', 'checkmark.shield.fill']);
/** A colour's alpha (#RRGGBBAA) is at least this: nothing nearly invisible. */
const MIN_ALPHA = 0x40;
const SPEEDS: Readonly<Record<string, number>> = { slow: 300, normal: 700, fast: 1_600 };
/** `copy` regions smaller than this are a slip, not a picture. */
export const MIN_COPY_PX = 8;
/** scroll amounts, in notches either way */
export const MAX_SCROLL_NOTCHES = 1000;
/** a line longer than this is refused unread */
const MAX_LINE_CHARS = 10_000;
/** text without a newline past this length is read as a line anyway */
const MAX_BUFFER_CHARS = 16_000;
const GRID = 1000;

/* ---------- text ---------- */

/** Double-quoted, with the escapes the grammar reads back. */
export function quote(text: string): string {
  return '"' + text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\t/g, '\\t').replace(/\r/g, '\\r') + '"';
}

const ESCAPES: Readonly<Record<string, string>> = { n: '\n', t: '\t', r: '\r', '"': '"', "'": "'", '\\': '\\' };

function isQuoted(t: string): boolean {
  if (t.length < 2 || (t[0] !== '"' && t[0] !== "'") || t[t.length - 1] !== t[0]) return false;
  // the closing quote must not be escaped
  let slashes = 0;
  for (let i = t.length - 2; i > 0 && t[i] === '\\'; i--) slashes++;
  return slashes % 2 === 0;
}

/** The text of a quoted string, escapes read; anything else as is (trimmed). */
export function unquote(text: string): string {
  const s = text.trim();
  if (!isQuoted(s)) return s;
  const body = s.slice(1, -1);
  let out = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (c === '\\' && i + 1 < body.length) {
      const next = body[++i]!;
      out += ESCAPES[next] ?? '\\' + next;
    } else out += c;
  }
  return out;
}

/** True when `text` opens a quote that never closes: a cut-off line. */
function unterminated(text: string): boolean {
  const s = text.trim();
  if (!s || (s[0] !== '"' && s[0] !== "'")) return false;
  for (let i = 1; i < s.length; i++) {
    if (s[i] === '\\') { i++; continue; }
    if (s[i] === s[0]) return false;
  }
  return true;
}

const SPACE = /\s/;
/** Split on spaces and commas outside quotes. A quote that never closes is an error. */
function tokens(rest: string): string[] | undefined {
  const out: string[] = [];
  const n = rest.length;
  let i = 0;
  while (i < n) {
    while (i < n && (rest[i] === ',' || SPACE.test(rest[i]!))) i++;
    if (i >= n) break;
    const q = rest[i]!;
    let j = i + 1;
    if (q === '"' || q === "'") {
      while (j < n && rest[j] !== q) j += rest[j] === '\\' ? 2 : 1;
      if (j >= n) return undefined;
      out.push(rest.slice(i, j + 1));
      i = j + 1;
    } else {
      while (j < n && rest[j] !== ',' && rest[j] !== '"' && rest[j] !== "'" && !SPACE.test(rest[j]!)) j++;
      out.push(rest.slice(i, j));
      i = j;
    }
  }
  return out;
}

const NUM = /^-?\d{1,12}(?:\.\d{1,12})?$/;
function num(t: string | undefined): number | undefined {
  if (t === undefined || !NUM.test(t)) return undefined;
  const v = Math.round(Number(t));
  return v >= -(2 ** 31) && v <= 2 ** 31 - 1 ? v : undefined;
}
function nums(ts: readonly string[], n: number): number[] | undefined {
  if (ts.length < n) return undefined;
  const out: number[] = [];
  for (const t of ts.slice(0, n)) {
    const v = num(t);
    if (v === undefined) return undefined;
    out.push(v);
  }
  return out;
}
const looksNumeric = (t: string | undefined) => t !== undefined && /^-?\d/.test(t);

/** Control characters other than a line break or tab. */
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;
/** Printable on one line: no control, format or separator characters. */
const ONE_LINE = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*$/u;

/** Text that asks the person for a credential: nothing Hey Appu draws on screen ever does. */
const ASKS_SECRET = /\b(?:enter|type|give|send|share|tell|provide|paste|input|write|re-?enter|confirm|submit|say|read out|what(?:'s| is))\b[^.\n]{0,30}?\b(?:password|passcode|passphrase|pin|(?:verification|security|one[- ]time|2fa|login|sms|authentication) code)s?\b/i;
export const asksForSecret = (text: string): boolean => ASKS_SECRET.test(text);
/** Markdown links in cards and answers become their text: nothing drawn opens a page. */
export const stripLinks = (text: string): string => text.replace(/\[([^\]\n]*)\]\(([^)\n]*)\)/g, '$1').replace(/<([a-zA-Z][a-zA-Z0-9+.-]*:[^>\s]*)>/g, '$1');

/* ---------- cleaning ---------- */

const SMART: Readonly<Record<string, string>> = { '“': '"', '”': '"', '„': '"', '‟': '"', '″': '"', '‘': "'", '’': "'", '‚': "'", '‛': "'" };

/** One line as a command reads: smart quotes straightened, bullets, numbers, backticks and call syntax taken off. */
export function cleanLine(line: string): string {
  let s = line.replace(/[“”„‟″‘’‚‛]/g, (c) => SMART[c] ?? c).trim();
  s = s.replace(/^(?:[-*•>]+\s*|\d{1,3}[.)]\s+|`+)/, '');
  s = s.replace(/`+$/, '').trim();
  const call = /^([A-Za-z_]+)\((.*)\)\s*;?$/s.exec(s);
  if (call) s = `${call[1]} ${call[2]}`;
  return s;
}

/* ---------- canonical lines ---------- */

function drawOptionsText(o: HeyAppuDrawOptions | undefined): string[] {
  if (!o) return [];
  const out: string[] = [];
  if (o.id) out.push('@' + o.id);
  if (o.color) out.push(`color=${o.color}`);
  if (o.icon) out.push(`icon=${o.icon}`);
  if (o.width !== undefined) out.push(`width=${o.width}`);
  if (o.speed !== undefined) out.push(`speed=${o.speed}`);
  if (o.straight) out.push('straight');
  if (o.keep) out.push('keep');
  return out;
}

const place = (a: { el: number } | HeyAppuPoint): string[] => ('el' in a ? [`#${a.el}`] : [String(a.x), String(a.y)]);

/** A drawing as its line. */
export function formatDrawing(d: HeyAppuDrawing): string {
  const p: string[] = [d.shape];
  const opts = 'options' in d ? d.options : undefined;
  switch (d.shape) {
    case 'box': case 'ellipse':
      p.push(...('el' in d.at ? [`#${d.at.el}`] : [d.at.x, d.at.y, d.at.w, d.at.h].map(String)));
      if (d.label) p.push(quote(d.label));
      break;
    case 'circle':
      p.push(...('el' in d.at ? [`#${d.at.el}`] : [d.at.x, d.at.y, d.at.r].map(String)));
      if (d.label) p.push(quote(d.label));
      break;
    case 'line':
      p.push(...[d.from.x, d.from.y, d.to.x, d.to.y].map(String));
      break;
    case 'arrow':
      p.push(...('el' in d.at ? [`#${d.at.el}`] : [d.at.from.x, d.at.from.y, d.at.to.x, d.at.to.y].map(String)));
      if (d.label) p.push(quote(d.label));
      break;
    case 'stroke':
      p.push(...d.points.flatMap((q) => [String(q.x), String(q.y)]));
      break;
    case 'step':
      p.push(String(d.n), ...place(d.at));
      if (d.label) p.push(quote(d.label));
      break;
    case 'label': case 'card':
      p.push(...place(d.at), quote(d.text));
      break;
    case 'text':
      p.push(String(d.at.x), String(d.at.y), quote(d.text));
      break;
    case 'pen': case 'marker':
      p.push(String(d.from.x), String(d.from.y), ...d.moves.flatMap((m) => [String(m.x), String(m.y)]));
      break;
    case 'erase':
      if (d.id) p.push('@' + d.id);
      else if (d.rect) p.push(...[d.rect.x, d.rect.y, d.rect.w, d.rect.h].map(String));
      break;
    case 'answer':
      if (d.at) p.push(...place(d.at));
      p.push(quote(d.text));
      break;
    case 'clear':
      break;
  }
  return [...p, ...drawOptionsText(opts)].join(' ');
}

/** A line in its canonical form: what logs, the history and feedback show, and what parses back to the same line. */
export function formatLine(line: HeyAppuLine): string {
  switch (line.verb) {
    case 'move': case 'double': return `${line.verb} ${line.x} ${line.y}`;
    case 'click': return `click ${line.x} ${line.y}` + (line.button !== 'left' ? ` ${line.button}` : '') + (line.count > 1 ? ` x${line.count}` : '');
    case 'drag': return `drag ${line.from.x} ${line.from.y} ${line.to.x} ${line.to.y}`;
    case 'scroll': return `scroll ${line.x} ${line.y} ${line.dx} ${line.dy}`;
    case 'open': return `open ${quote(line.target)}`;
    case 'type': case 'say': case 'done': case 'note': return `${line.verb} ${quote(line.text)}`;
    case 'press': return `press ${chordText(line.keys)}`;
    case 'hold': case 'release': return `${line.verb} ${line.key}` + (line.key === 'mouse' && line.button && line.button !== 'left' ? ` ${line.button}` : '');
    case 'wait': return `wait ${line.ms}`;
    case 'inspect': case 'copy': return `${line.verb} ${line.rect.x} ${line.rect.y} ${line.rect.w} ${line.rect.h}`;
    case 'task': return line.op === 'add' ? `task add ${quote(line.text ?? '')}` : `task ${line.op} ${line.id}`;
    case 'elPress': return `press #${line.el}`;
    case 'elType': return `type #${line.el} ${quote(line.text)}`;
    case 'elFocus': return `focus #${line.el}`;
    case 'point': return `point ${line.x} ${line.y}` + (line.label ? ` ${quote(line.label)}` : '');
    case 'elPoint': return `point #${line.el}` + (line.label ? ` ${quote(line.label)}` : '');
    case 'draw': return formatDrawing(line.drawing);
    case 'handoff': return 'handoff ' + (line.to ? `${quote(line.to)} ` : '') + quote(line.text);
  }
}

/* ---------- one line ---------- */

type One = { line: HeyAppuLine } | { reason: string } | null;

interface Ctx {
  /** the bounds coordinates are checked against (1001 × 1001 on the grid) */
  width: number;
  height: number;
  rows?: ReadonlyMap<number, { enabled: boolean }>;
  platform: HeyAppuPlatform;
}

const inBounds = (c: Ctx, x: number, y: number) => x >= 0 && y >= 0 && x < c.width && y < c.height;

/** An optional quoted label: undefined when absent, null when the tail is not one short quoted string. */
function label(tail: string): string | undefined | null {
  let t = tail.trim();
  if (t.startsWith(':')) t = t.slice(1).trim();
  if (!t) return undefined;
  if (!isQuoted(t)) return null;
  const text = unquote(t).split(/\s+/).filter(Boolean).join(' ');
  if (!text || text.length > L.labelChars || !ONE_LINE.test(text)) return null;
  return text;
}

function elementRow(c: Ctx, n: number): { enabled: boolean } | string {
  if (!c.rows) return 'no element table this turn; use coordinates';
  return c.rows.get(n) ?? `no element #${n} in the table`;
}

const ELEMENT = /^#(\d{1,6})(?![\d])(.*)$/s;

function elementLine(c: Ctx, verb: string, verbRaw: string, capital: boolean, rest: string): One {
  const m = ELEMENT.exec(rest);
  if (!m) return capital ? null : { reason: `${verb} needs #N (an element id from the table)` };
  const n = Number(m[1]);
  const tail = m[2]!.trim();
  if (n < 1 || n > L.elementId) return { reason: `no element #${n} in the table` };
  let line: HeyAppuLine;
  if (verb === 'point') {
    const l = label(tail);
    if (l === null) return { reason: 'point #N takes an optional quoted label: point #N "label"' };
    line = { verb: 'elPoint', el: n, ...(l ? { label: l } : {}) };
  } else if (verb === 'press' || verb === 'click') {
    if (!PLAIN_CLICKS.has(verbRaw) || tail) return { reason: 'press #N takes no options; use coordinates for right or repeated clicks' };
    line = { verb: 'elPress', el: n };
  } else if (verb === 'focus') {
    if (tail) return { reason: 'focus #N takes no options' };
    line = { verb: 'elFocus', el: n };
  } else {
    const t = tail.startsWith(':') ? tail.slice(1).trim() : tail;
    if (unterminated(t)) return { reason: 'unterminated quoted string' };
    if (!isQuoted(t)) return { reason: 'type #N needs quoted text: type #N "text"' };
    const text = unquote(t);
    if (!text) return { reason: 'type needs text' };
    if (text.length > L.typeChars) return { reason: `type text longer than ${L.typeChars} characters` };
    if (CONTROL.test(text)) return { reason: 'type text has control characters' };
    line = { verb: 'elType', el: n, text };
  }
  const row = elementRow(c, n);
  if (typeof row === 'string') return { reason: row };
  if ((line.verb === 'elPress' || line.verb === 'elType') && row.enabled === false) return { reason: `element #${n} is disabled` };
  return { line };
}

function stringLine(verb: string, capital: boolean, rest: string): One {
  let r = rest;
  if (!isQuoted(r) && capital) return null;
  if (r.startsWith(':')) r = r.slice(1).trim();
  if (unterminated(r)) return { reason: 'unterminated quoted string' };
  const text = unquote(r);
  switch (verb) {
    case 'type':
      if (!text) return { reason: 'type needs text' };
      if (text.length > L.typeChars) return { reason: `type text longer than ${L.typeChars} characters` };
      if (CONTROL.test(text)) return { reason: 'type text has control characters' };
      return { line: { verb: 'type', text } };
    case 'open': {
      const target = text.trim();
      if (!target || target.length > L.openChars || !ONE_LINE.test(target)) return { reason: `open needs an app, folder or link (1-${L.openChars} printable characters)` };
      const error = linkError(target);
      if (error) return { reason: error };
      return { line: { verb: 'open', target } };
    }
    case 'say':
      if (!text.trim()) return { reason: 'say needs text' };
      if (text.length > L.answerChars) return { reason: `say text longer than ${L.answerChars} characters` };
      return { line: { verb: 'say', text } };
    case 'done':
      if (text.length > L.answerChars) return { reason: `done text longer than ${L.answerChars} characters` };
      return { line: { verb: 'done', text } };
    default:
      if (!text.trim()) return { reason: 'note needs text' };
      if (text.length > L.noteChars) return { reason: `note longer than ${L.noteChars} characters` };
      return { line: { verb: 'note', text } };
  }
}

function handoffLine(capital: boolean, rest: string): One {
  const ts = tokens(rest);
  if (!ts) return { reason: 'unterminated quoted string' };
  const parts = ts.filter((t) => t.toLowerCase() !== 'to');
  if (parts.length < 1 || parts.length > 2 || !parts.every(isQuoted)) return capital ? null : { reason: 'handoff needs the request in quotes: handoff "request" or handoff "Bot" "request"' };
  const text = unquote(parts[parts.length - 1]!);
  if (!text.trim() || text.length > L.typeChars) return { reason: `handoff needs a request of 1-${L.typeChars} characters` };
  if (parts.length === 1) return { line: { verb: 'handoff', text } };
  const to = unquote(parts[0]!).trim();
  if (!to || to.length > L.labelChars || !ONE_LINE.test(to)) return { reason: `handoff names a bot in 1-${L.labelChars} characters` };
  return { line: { verb: 'handoff', to, text } };
}

function drawOptions(verb: string, opts: readonly string[]): HeyAppuDrawOptions | string {
  const out: HeyAppuDrawOptions = {};
  for (const o of opts) {
    const eq = o.indexOf('=');
    const key = (eq < 0 ? o : o.slice(0, eq)).toLowerCase();
    const value = eq < 0 ? '' : o.slice(eq + 1);
    if (o.startsWith('@') || (key === 'id' && eq >= 0)) {
      const name = o.startsWith('@') ? o.slice(1) : value;
      if (!/^[A-Za-z0-9_-]{1,24}$/.test(name)) return `bad id ${JSON.stringify(o.slice(0, 40))}: 1-24 letters, digits, - or _`;
      out.id = name;
    } else if (key === 'keep' && eq < 0) out.keep = true;
    else if (key === 'straight' && eq < 0 && verb === 'arrow') out.straight = true;
    else if (((key === 'color' || key === 'colour') && eq >= 0) || (eq < 0 && COLORS.has(key))) {
      const c = (eq >= 0 ? value : key).toLowerCase();
      if (COLORS.has(c)) out.color = c === 'grey' ? 'gray' : c;
      else if (/^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/.test(c)) {
        if (c.length === 9 && parseInt(c.slice(7), 16) < MIN_ALPHA) return `color ${c} is nearly invisible`;
        out.color = c;
      } else return `unknown color ${JSON.stringify(c.slice(0, 20))}: use a name (red, orange, yellow, green, blue, purple…) or #RRGGBB`;
    } else if (key === 'icon' && eq >= 0 && ['label', 'card', 'step', 'answer'].includes(verb)) {
      if (!/^[a-z0-9.]{1,48}$/.test(value)) return `bad icon ${JSON.stringify(value.slice(0, 50))}`;
      if (REFUSED_ICONS.has(value)) return `icon ${value} is not allowed`;
      out.icon = value;
    } else if (key === 'width' && eq >= 0 && ['line', 'arrow', 'stroke', 'pen', 'marker', 'box', 'highlight', 'circle', 'ellipse'].includes(verb)) {
      const w = num(value);
      if (w === undefined || w < 1 || w > 24) return 'width must be 1-24';
      out.width = w;
    } else if (key === 'speed' && eq >= 0 && ['stroke', 'pen', 'marker'].includes(verb)) {
      const s = SPEEDS[value.toLowerCase()] ?? num(value);
      if (s === undefined || s < 50 || s > 5_000) return 'speed must be slow, normal, fast or 50-5000';
      out.speed = s;
    } else return `unknown ${verb} option ${JSON.stringify(o.slice(0, 40))}`;
  }
  return out;
}

const DRAW_NEEDS: Readonly<Record<string, string>> = {
  box: 'box needs X Y W H or #N', highlight: 'highlight needs X Y W H or #N', ellipse: 'ellipse needs X Y W H or #N', circle: 'circle needs X Y R or #N',
  line: 'line needs X1 Y1 X2 Y2', arrow: 'arrow needs X1 Y1 X2 Y2 or #N', label: 'label needs X Y "text" or #N "text"', card: 'card needs X Y "text" or #N "text"',
  text: 'text needs X Y "text"', stroke: `stroke needs 2-${L.strokePoints} points: X1 Y1 X2 Y2 …`, step: 'step needs K X Y or K #N', erase: 'erase needs @id or X Y W H',
  answer: 'answer needs "text" (answer "…", answer #N "…", answer X Y "…")',
};
const NUM_COUNT: Readonly<Record<string, number>> = { box: 4, highlight: 4, ellipse: 4, circle: 3, line: 4, arrow: 4, label: 2, card: 2, text: 2 };
const ELEMENT_SHAPES: ReadonlySet<string> = new Set(['box', 'highlight', 'circle', 'ellipse', 'arrow', 'step', 'label', 'card', 'answer']);
const LABELED: ReadonlySet<string> = new Set(['box', 'highlight', 'circle', 'ellipse', 'arrow', 'step']);
const NEEDS_TEXT: ReadonlySet<string> = new Set(['label', 'card', 'text', 'answer']);

function drawText(raw: string, verb: string): string | { bad: string } {
  let text = unquote(raw);
  if (verb === 'card' || verb === 'answer') {
    const limit = verb === 'card' ? L.cardChars : L.answerChars;
    text = text.trim();
    if (!text) return { bad: `${verb} needs text` };
    if (text.length > limit) return { bad: `${verb} text longer than ${limit} characters` };
    if (CONTROL.test(text)) return { bad: `${verb} text has control characters` };
    text = stripLinks(text);
  } else {
    text = text.split(/\s+/).filter(Boolean).join(' ');
    if (NEEDS_TEXT.has(verb) && !text) return { bad: `${verb} needs text` };
    if (text.length > L.labelChars || !ONE_LINE.test(text)) return { bad: `${verb} text must be 1-${L.labelChars} printable characters on one line` };
  }
  if (asksForSecret(text)) return { bad: `${verb} text asks for a password or code; nothing on screen ever asks for one` };
  return text;
}

function drawLine(c: Ctx, verb: DrawVerb, capital: boolean, rest: string): One {
  const bad = (reason: string): One => (capital ? null : { reason });
  if (verb === 'clear') return rest ? null : { line: { verb: 'draw', drawing: { shape: 'clear' } } };
  let ts = tokens(rest);
  if (!ts) return bad('unterminated quoted string');
  if (verb === 'answer' && ts[0]?.startsWith(':')) {
    ts[0] = ts[0].slice(1);
    if (!ts[0]) ts.shift();
  }
  const first = ts[0] ?? '';
  let starts = !!first && (looksNumeric(first) || /^#\d{1,6}$/.test(first) || isQuoted(first) || (verb === 'erase' && first.startsWith('@')));
  if (verb === 'answer' && ts.length && !starts && !capital) {
    // `answer The menu is at the top`: the rest is the text
    ts = [quote(rest.replace(/^:/, '').trim())];
    starts = true;
  }
  if (!starts) return !capital && !rest ? { reason: DRAW_NEEDS[verb] ?? `${verb} needs a place` } : null;
  let i = 0;
  let stepN: number | undefined;
  if (verb === 'step') {
    stepN = num(first);
    if (stepN === undefined) return bad(DRAW_NEEDS.step!);
    if (stepN < 1 || stepN > 99) return bad('step number must be 1-99');
    i = 1;
  }
  let el: number | undefined;
  const ns: number[] = [];
  const em = ts[i] !== undefined ? /^#(\d{1,6})$/.exec(ts[i]!) : null;
  if (em) {
    if (!ELEMENT_SHAPES.has(verb)) return bad(`${verb} takes coordinates, not #N`);
    el = Number(em[1]);
    i++;
  } else {
    while (i < ts.length && looksNumeric(ts[i])) {
      const v = num(ts[i++]);
      if (v === undefined) return bad(DRAW_NEEDS[verb] ?? `${verb} needs numbers`);
      ns.push(v);
    }
  }
  let text: string | undefined;
  if (i < ts.length && isQuoted(ts[i]!)) {
    if (!LABELED.has(verb) && !NEEDS_TEXT.has(verb)) return bad(`${verb} takes no text`);
    const t = drawText(ts[i]!, verb);
    if (typeof t !== 'string') return bad(t.bad);
    text = t;
    i++;
  }
  const opts = drawOptions(verb, ts.slice(i));
  if (typeof opts === 'string') return bad(opts);
  if (NEEDS_TEXT.has(verb) && text === undefined) return bad(DRAW_NEEDS[verb]!);
  const options = Object.keys(opts).length ? { options: opts } : {};
  const lbl = text && LABELED.has(verb) ? { label: text } : {};
  const shape = verb === 'highlight' ? 'box' : verb;
  const inside = (x: number, y: number) => inBounds(c, x, y);

  if (el !== undefined) {
    const row = elementRow(c, el);
    if (typeof row === 'string') return bad(row);
    const onEl = { el };
    let drawing: HeyAppuDrawing;
    switch (shape) {
      case 'box': case 'ellipse': case 'circle': case 'arrow': drawing = { shape, at: onEl, ...lbl, ...options }; break;
      case 'step': drawing = { shape, n: stepN!, at: onEl, ...lbl, ...options }; break;
      case 'label': case 'card': drawing = { shape, at: onEl, text: text!, ...options }; break;
      default: drawing = { shape: 'answer', at: onEl, text: text!, ...options }; break;
    }
    return { line: { verb: 'draw', drawing } };
  }

  const n = ns.length;
  const optionCount = Object.keys(opts).length;
  if (NUM_COUNT[verb] !== undefined && n !== NUM_COUNT[verb]) return bad(DRAW_NEEDS[verb]!);
  if (verb === 'step' && n !== 2) return bad(DRAW_NEEDS.step!);
  if (verb === 'stroke' && (n % 2 || n < 4 || n > 2 * L.strokePoints)) return bad(DRAW_NEEDS.stroke!);
  if ((verb === 'pen' || verb === 'marker') && (n % 2 || n < 4 || n > 2 + 2 * L.inkMoves)) return bad(`${verb} needs X Y then 1-${L.inkMoves} moves DX DY`);
  if (verb === 'answer' && n !== 0 && n !== 2) return bad(DRAW_NEEDS.answer!);
  if (verb === 'erase' && !(n === 0 && opts.id && optionCount === 1) && !(n === 4 && optionCount === 0)) return bad(DRAW_NEEDS.erase!);

  let drawing: HeyAppuDrawing;
  switch (shape) {
    case 'box': case 'ellipse': case 'erase': {
      if (shape === 'erase' && n === 0) { drawing = { shape: 'erase', id: opts.id! }; break; }
      const [x, y, w, h] = ns as [number, number, number, number];
      if (!inside(x, y)) return bad(`${verb} corner ${x},${y} outside the screenshot`);
      if (w <= 0 || h <= 0) return bad(`${verb} needs positive W H`);
      if (x + w > c.width || y + h > c.height) return bad(`${verb} ${x},${y} ${w}x${h} runs outside the screenshot`);
      drawing = shape === 'erase' ? { shape, rect: { x, y, w, h } } : { shape, at: { x, y, w, h }, ...lbl, ...options };
      break;
    }
    case 'circle': {
      const [x, y, r] = ns as [number, number, number];
      if (!inside(x, y)) return bad(`circle centre ${x},${y} outside the screenshot`);
      if (r <= 0) return bad('circle needs a positive R');
      if (r > Math.max(c.width, c.height)) return bad('circle R larger than the screenshot');
      drawing = { shape, at: { x, y, r }, ...lbl, ...options };
      break;
    }
    case 'line': case 'arrow': {
      const [x1, y1, x2, y2] = ns as [number, number, number, number];
      if (!inside(x1, y1) || !inside(x2, y2)) return bad(`${verb} point outside the screenshot`);
      if (x1 === x2 && y1 === y2) return bad(`${verb} needs two different points`);
      const from = { x: x1, y: y1 };
      const to = { x: x2, y: y2 };
      drawing = shape === 'line' ? { shape, from, to, ...options } : { shape, at: { from, to }, ...lbl, ...options };
      break;
    }
    case 'stroke': {
      const points: HeyAppuPoint[] = [];
      for (let j = 0; j < n; j += 2) points.push({ x: ns[j]!, y: ns[j + 1]! });
      if (!points.every((q) => inside(q.x, q.y))) return bad('stroke point outside the screenshot');
      drawing = { shape, points, ...options };
      break;
    }
    case 'pen': case 'marker': {
      const from = { x: ns[0]!, y: ns[1]! };
      if (!inside(from.x, from.y)) return bad(`${verb} start ${from.x},${from.y} outside the screenshot`);
      const moves: HeyAppuPoint[] = [];
      let cx = from.x;
      let cy = from.y;
      for (let j = 2; j < n; j += 2) {
        moves.push({ x: ns[j]!, y: ns[j + 1]! });
        cx += ns[j]!;
        cy += ns[j + 1]!;
        if (!inside(cx, cy)) return bad(`${verb} runs outside the screenshot at ${cx},${cy}`);
      }
      drawing = { shape, from, moves, ...options };
      break;
    }
    default: {
      // step, label, card, text and answer at a place (an answer may have none)
      let at: HeyAppuPoint | undefined;
      if (n === 2) {
        at = { x: ns[0]!, y: ns[1]! };
        if (!inside(at.x, at.y)) return bad(`${verb} ${at.x},${at.y} outside the screenshot`);
      }
      if (shape === 'step') drawing = { shape, n: stepN!, at: at!, ...lbl, ...options };
      else if (shape === 'label' || shape === 'card') drawing = { shape, at: at!, text: text!, ...options };
      else if (shape === 'text') drawing = { shape, at: at!, text: text!, ...options };
      else drawing = { shape: 'answer', text: text!, ...(at ? { at } : {}), ...options };
    }
  }
  return { line: { verb: 'draw', drawing } };
}

/** One cleaned line: a line, a refusal with its reason, or null for prose. */
function parseOne(s: string, c: Ctx): One {
  if (!s || s.startsWith('#') || s.startsWith('//')) return null;
  const m = /^([A-Za-z_]{1,24})(?![A-Za-z_])(.*)$/s.exec(s);
  if (!m) return null;
  const word = m[1]!;
  const capital = word[0] !== word[0]!.toLowerCase();
  const verbRaw = word.toLowerCase();
  let verb = VERB_ALIASES[verbRaw] ?? verbRaw;
  if (!VERBS.has(verb)) return null;
  if (s.length > MAX_LINE_CHARS) return { reason: `line longer than ${MAX_LINE_CHARS} characters` };
  let rest = m[2]!.trim();
  const bad = (reason: string): One => ({ reason });

  if (verb === 'ink') {
    const sub = /^([A-Za-z_]+)(?![A-Za-z_])(.*)$/s.exec(rest);
    const subVerb = sub ? (DRAW_ALIASES[sub[1]!.toLowerCase()] ?? sub[1]!.toLowerCase()) : '';
    if (!sub || !DRAW_VERBS.has(subVerb)) return capital ? null : bad('ink needs a shape: box, circle, arrow, line, pen, clear…');
    verb = subVerb;
    rest = sub[2]!.trim();
  }

  if (verb === 'focus' || (['press', 'click', 'type', 'point'].includes(verb) && rest.startsWith('#'))) return elementLine(c, verb, verbRaw, capital, rest);

  if (verb === 'point') {
    const pm = /^(-?[\d.]+)[\s,]+(-?[\d.]+)(.*)$/s.exec(rest);
    if (!pm) return capital || !looksNumeric(rest) ? (capital ? null : bad('point needs X Y or #N: point X Y "label"')) : bad('point needs X Y');
    const x = num(pm[1]);
    const y = num(pm[2]);
    if (x === undefined || y === undefined) return bad('point needs X Y');
    if (!inBounds(c, x, y)) return bad(`point ${x},${y} outside the screenshot`);
    const l = label(pm[3]!);
    if (l === null) return bad('point X Y takes an optional quoted label: point X Y "label"');
    return { line: { verb: 'point', x, y, ...(l ? { label: l } : {}) } };
  }

  if (DRAW_VERBS.has(verb)) return drawLine(c, verb as DrawVerb, capital, rest);
  if (STRING_VERBS.has(verb)) return stringLine(verb, capital, rest);
  if (verb === 'handoff') return handoffLine(capital, rest);

  const ts = rest.split(/[\s,]+/).filter(Boolean);
  const startsNum = looksNumeric(ts[0]);
  const prose = capital && !startsNum;

  switch (verb) {
    case 'move': case 'double': {
      if (!startsNum) return null;
      const v = nums(ts, 2);
      if (!v) return bad(`${verb} needs X Y`);
      if (ts.length > 2) return bad(`${verb} takes only X Y`);
      if (!inBounds(c, v[0]!, v[1]!)) return bad(`point ${v[0]},${v[1]} outside the screenshot`);
      return { line: verb === 'move' ? { verb: 'move', x: v[0]!, y: v[1]! } : { verb: 'double', x: v[0]!, y: v[1]! } };
    }
    case 'click': {
      if (!startsNum) return null;
      const v = nums(ts, 2);
      if (!v) return bad('click needs X Y');
      if (!inBounds(c, v[0]!, v[1]!)) return bad(`point ${v[0]},${v[1]} outside the screenshot`);
      let button: HeyAppuMouseButton = verbRaw.startsWith('right') ? 'right' : verbRaw.startsWith('middle') ? 'middle' : 'left';
      let count = verbRaw.startsWith('triple') ? 3 : 1;
      for (const t of ts.slice(2)) {
        const tl = t.toLowerCase();
        if (BUTTONS.has(tl)) button = tl as HeyAppuMouseButton;
        else if (/^x[1-3]$/.test(tl) || /^[1-3]x$/.test(tl)) count = Number(tl.replace('x', ''));
        else return bad(`unknown click option ${JSON.stringify(t.slice(0, 40))}`);
      }
      return { line: { verb: 'click', x: v[0]!, y: v[1]!, button, count } };
    }
    case 'drag': {
      const v = nums(ts.filter((t) => !['to', '->', '→'].includes(t.toLowerCase())), 4);
      if (!v) return prose ? null : bad('drag needs X1 Y1 X2 Y2');
      if (!inBounds(c, v[0]!, v[1]!) || !inBounds(c, v[2]!, v[3]!)) return bad('drag point outside the screenshot');
      return { line: { verb: 'drag', from: { x: v[0]!, y: v[1]! }, to: { x: v[2]!, y: v[3]! } } };
    }
    case 'scroll': {
      let v = nums(ts, 4);
      const dir = ts[2]?.toLowerCase();
      const xy = nums(ts, 2);
      if (!v && xy && dir && ['up', 'down', 'left', 'right'].includes(dir)) {
        const amount = ts[3] === undefined ? Math.abs(stepsToNotches(DEFAULT_STEPS, c.platform)) : num(ts[3]);
        if (amount === undefined || amount <= 0 || ts.length > 4) return bad('scroll needs X Y DX DY');
        v = [xy[0]!, xy[1]!, dir === 'left' ? -amount : dir === 'right' ? amount : 0, dir === 'up' ? -amount : dir === 'down' ? amount : 0];
      }
      if (!v) return prose ? null : bad('scroll needs X Y DX DY');
      if (!inBounds(c, v[0]!, v[1]!)) return bad('scroll point outside the screenshot');
      if (Math.abs(v[2]!) > MAX_SCROLL_NOTCHES || Math.abs(v[3]!) > MAX_SCROLL_NOTCHES) return bad(`scroll DX DY are notches, at most ${MAX_SCROLL_NOTCHES} either way`);
      if (v[2] === 0 && v[3] === 0) return bad('scroll needs DX or DY');
      return { line: { verb: 'scroll', x: v[0]!, y: v[1]!, dx: v[2]!, dy: v[3]! } };
    }
    case 'inspect': case 'copy': {
      const v = nums(ts, 4);
      if (!v) return prose ? null : bad(`${verb} needs X Y W H`);
      const [x, y, w, h] = v as [number, number, number, number];
      if (verb === 'inspect' && (w <= 0 || h <= 0)) return bad('inspect needs positive W H');
      if (verb === 'copy') {
        if (w < MIN_COPY_PX || h < MIN_COPY_PX) return bad(`copy needs W and H of at least ${MIN_COPY_PX}`);
        if (!inBounds(c, x, y)) return bad('copy region starts outside the screenshot');
      }
      return { line: { verb, rect: { x, y, w, h } } };
    }
    case 'press': {
      if (!rest) return bad('press needs KEY[+KEY]');
      const chord = rest.includes('+') ? parseChord(rest, c.platform) : ts.length === 1 ? parseChord(ts[0]!, c.platform) : undefined;
      if (!chord) return capital ? null : bad(`unknown key in ${JSON.stringify(rest.slice(0, 40))}`);
      return { line: { verb: 'press', keys: chord } };
    }
    case 'hold': case 'release': {
      if (!ts.length) return bad(`${verb} needs KEY`);
      const first = ts[0]!.toLowerCase();
      if (first === 'mouse') {
        const b = (ts[1] ?? 'left').toLowerCase();
        if (!BUTTONS.has(b) || ts.length > 2) return bad(`unknown mouse button ${JSON.stringify((ts[1] ?? '').slice(0, 24))}`);
        return { line: { verb, key: 'mouse', ...(b !== 'left' ? { button: b as HeyAppuMouseButton } : {}) } };
      }
      if (verb === 'release' && first === 'all' && ts.length === 1) return { line: { verb: 'release', key: 'all' } };
      const key = ts.length === 1 ? normalizeKey(ts[0]!, c.platform) : undefined;
      if (!key) return capital ? null : bad(`unknown key ${JSON.stringify(ts[0]!.slice(0, 24))}`);
      return { line: { verb, key } };
    }
    case 'wait': {
      const v = nums(ts, 1);
      if (!v) return prose ? null : bad('wait needs MS');
      if (v[0]! < 0 || v[0]! > L.waitMaxMs) return bad(`wait must be 0-${L.waitMaxMs} ms`);
      return { line: { verb: 'wait', ms: v[0]! } };
    }
    case 'task': {
      const sp = /^(\S+)\s*(.*)$/s.exec(rest);
      const sub = sp?.[1]?.toLowerCase() ?? '';
      const tail = sp?.[2] ?? '';
      if (sub === 'add') {
        if (unterminated(tail)) return bad('unterminated quoted string');
        const text = unquote(tail);
        if (!text) return bad('task add needs text');
        if (text.length > L.noteChars) return bad(`task text longer than ${L.noteChars} characters`);
        return { line: { verb: 'task', op: 'add', text } };
      }
      if (sub === 'activate' || sub === 'done') {
        const id = tail.trim().replace(/^"(.*)"$/, '$1');
        if (!/^\d{1,15}$/.test(id)) return bad(`task ${sub} needs a numeric ID`);
        return { line: { verb: 'task', op: sub, id: Number(id) } };
      }
      return capital ? null : bad('task needs add, activate or done');
    }
  }
  return null;
}

/* ---------- the 0–1000 grid ---------- */

/** A grid value (0–1000) as a frame pixel, 0..size-1. */
export const gridToPx = (v: number, size: number): number => Math.max(0, Math.min(size - 1, Math.floor((Math.max(0, Math.min(GRID, v)) / GRID) * size)));
/** A width, height or radius on the grid as pixels, at least 1. */
export const gridLenToPx = (v: number, size: number): number => Math.max(1, Math.round((Math.max(0, Math.min(GRID, v)) / GRID) * size));

/** A line written on the grid, in frame pixels; a refusal when it collapses to one pixel. Scroll amounts stay notches. */
function toFrame(line: HeyAppuLine, width: number, height: number): HeyAppuLine | string {
  const pt = (p: HeyAppuPoint): HeyAppuPoint => ({ x: gridToPx(p.x, width), y: gridToPx(p.y, height) });
  const rect = (r: { x: number; y: number; w: number; h: number }) => {
    const p = pt(r);
    return { ...p, w: Math.max(1, Math.min(gridLenToPx(r.w, width), width - p.x)), h: Math.max(1, Math.min(gridLenToPx(r.h, height), height - p.y)) };
  };
  switch (line.verb) {
    case 'move': case 'double': case 'point': case 'click': case 'scroll': return { ...line, ...pt(line) };
    case 'drag': return { ...line, from: pt(line.from), to: pt(line.to) };
    case 'inspect': case 'copy': return { ...line, rect: rect(line.rect) };
    case 'draw': {
      const d = line.drawing;
      switch (d.shape) {
        case 'box': case 'ellipse': return 'el' in d.at ? line : { ...line, drawing: { ...d, at: rect(d.at) } };
        case 'circle': return 'el' in d.at ? line : { ...line, drawing: { ...d, at: { ...pt(d.at), r: gridLenToPx(d.at.r, Math.round((width + height) / 2)) } } };
        case 'line': {
          const from = pt(d.from);
          const to = pt(d.to);
          if (from.x === to.x && from.y === to.y) return 'line needs two different points in pixels';
          return { ...line, drawing: { ...d, from, to } };
        }
        case 'arrow': {
          if ('el' in d.at) return line;
          const from = pt(d.at.from);
          const to = pt(d.at.to);
          if (from.x === to.x && from.y === to.y) return 'arrow needs two different points in pixels';
          return { ...line, drawing: { ...d, at: { from, to } } };
        }
        case 'stroke': return { ...line, drawing: { ...d, points: d.points.map(pt) } };
        case 'step': case 'label': case 'card': return 'el' in d.at ? line : { ...line, drawing: { ...d, at: pt(d.at) } };
        case 'text': return { ...line, drawing: { ...d, at: pt(d.at) } };
        case 'answer': return d.at && !('el' in d.at) ? { ...line, drawing: { ...d, at: pt(d.at) } } : line;
        case 'erase': return d.rect ? { ...line, drawing: { ...d, rect: rect(d.rect) } } : line;
        case 'pen': case 'marker': {
          // scale each end point, then take differences, so rounding never drifts the path
          let gx = d.from.x;
          let gy = d.from.y;
          const from = pt(d.from);
          let prev = from;
          const moves = d.moves.map((m) => {
            gx += m.x;
            gy += m.y;
            const next = pt({ x: gx, y: gy });
            const move = { x: next.x - prev.x, y: next.y - prev.y };
            prev = next;
            return move;
          });
          if (!moves.some((m) => m.x || m.y)) return `${d.shape} needs a path longer than one pixel`;
          return { ...line, drawing: { ...d, from, moves } };
        }
        default: return line;
      }
    }
    default: return line;
  }
}

/* ---------- the streaming parser ---------- */

const rowsOf = (table: HeyAppuElementTable | undefined): ReadonlyMap<number, { enabled: boolean }> | undefined => (table ? new Map(table.rows.map((r) => [r.n, r])) : undefined);
const clip = (s: string) => s.slice(0, L.answerChars + 64);

function parseWith(text: string, options: LineParserOptions, ctx: Ctx, index: number): ParsedLine | null {
  const s = cleanLine(text);
  const one = parseOne(s, ctx);
  if (!one) return null;
  if ('reason' in one) return { ok: false, rejected: { raw: clip(s), reason: one.reason.slice(0, 300), index } };
  let line = one.line;
  if (options.space === 'grid1000') {
    const converted = toFrame(line, options.width, options.height);
    if (typeof converted === 'string') return { ok: false, rejected: { raw: clip(s), reason: converted, index } };
    line = converted;
  }
  const raw = formatLine(line);
  return { ok: true, line, raw, ...(raw !== s ? { written: clip(s) } : {}), index };
}

function contextOf(options: LineParserOptions): Ctx {
  const grid = options.space === 'grid1000';
  return { width: grid ? GRID + 1 : options.width, height: grid ? GRID + 1 : options.height, rows: rowsOf(options.table), platform: options.platform };
}

/** One line on its own: a line, a refusal, or null for prose. `index` is the line's place in the turn. */
export function parseLine(text: string, options: LineParserOptions, index = 0): ParsedLine | null {
  return parseWith(text, options, contextOf(options), index);
}

class StreamParser implements LineParser {
  private buffer = '';
  private count = 0;
  private readonly lines: string[] = [];
  private readonly ctx: Ctx;

  constructor(private readonly options: LineParserOptions) {
    if (!(options.width > 0 && options.height > 0)) throw new Error(`the frame size is needed, got ${options.width}x${options.height}`);
    this.ctx = contextOf(options);
  }

  get prose(): readonly string[] { return this.lines; }

  feed(chunk: string): ParsedLine[] {
    this.buffer += chunk;
    const out: ParsedLine[] = [];
    let nl = this.buffer.indexOf('\n');
    while (nl >= 0) {
      const line = this.buffer.slice(0, nl);
      this.buffer = this.buffer.slice(nl + 1);
      out.push(...this.line(line));
      nl = this.buffer.indexOf('\n');
    }
    if (this.buffer.length > MAX_BUFFER_CHARS) {
      const line = this.buffer;
      this.buffer = '';
      out.push(...this.line(line));
    }
    return out;
  }

  flush(): ParsedLine[] {
    const line = this.buffer;
    this.buffer = '';
    return line.trim() ? this.line(line) : [];
  }

  private line(text: string): ParsedLine[] {
    let line = text.replace(/\r$/, '');
    const stripped = line.trim();
    if (stripped.startsWith('```')) {
      const rest = stripped.replace(/^`+/, '').replace(/`+$/, '').trim();
      const closed = /^`{3,}[^`]+`{3,}$/.test(stripped);
      // a fence's language tag is no line; a whole line between one pair of fences on one line is
      if (!rest || (!closed && /^[A-Za-z0-9_-]+$/.test(rest))) return [];
      line = rest;
    }
    const p = parseWith(line, this.options, this.ctx, this.count);
    if (!p) {
      if (stripped && this.lines.length < 64) this.lines.push(stripped.slice(0, 300));
      return [];
    }
    this.count++;
    return [p];
  }
}

export const createLineParser: CreateLineParser = (options) => new StreamParser(options);

/** Everything in `text` at once (a whole reply, a test). */
export function parseAll(text: string, options: LineParserOptions): ParsedLine[] {
  const p = createLineParser(options);
  return [...p.feed(text), ...p.flush()];
}
