/**
 * The draw layer's rules, apart from React (DrawApp.tsx draws what this keeps). A drawing from the session
 * (protocol `HeyAppuDrawEvent`) is checked before it shows: drawn text never asks for a password, PIN or code, links in
 * it become plain text, nearly invisible colours and system logos are refused, nothing goes over a password field, and
 * the budgets hold (`HEY_APPU_LIMITS`: drawings a turn and every 10 s, drawings kept, answer cards a turn). A turn is the
 * planner turn the event names (`turn`), or its whole run when it names none. The geometry the page draws with (arrows, smoothed strokes, ink,
 * where a label sits) lives here too, so the hit test reads the same shapes: an outline takes clicks only on its line
 * (with a little slack), words take them on their whole body.
 */
import { HEY_APPU_LIMITS, type HeyAppuDrawEvent, type HeyAppuDrawing } from '@appubot/protocol';

export interface Point { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }

/** what stays on screen: every drawing but the two that remove */
export type Drawable = Exclude<HeyAppuDrawing, { shape: 'erase' } | { shape: 'clear' }>;

export type DrawRefusal =
  /** placed on an element the session didn't turn into a place */
  | 'unplaced'
  /** a system's logo in its text */
  | 'logo'
  /** its text asks for a password, PIN or code */
  | 'secret'
  /** a colour too faint to see */
  | 'invisible'
  /** it would cover a password field */
  | 'secure'
  /** the turn's drawings, the last 10 s's, or the turn's answer cards are used up */
  | 'turn'
  | 'rate'
  | 'answers';

export interface DrawItem {
  /** the event's id (a later drawing with the same id, or the same `options.id`, replaces it) */
  id: string;
  runId: string;
  drawing: Drawable;
  keep: boolean;
  /** when it came (ms), and its order */
  at: number;
  seq: number;
}

export interface DrawState {
  items: DrawItem[];
  /** the run, and the planner turn in it, the counts below are for (`turnNo` null: the event named no turn) */
  runId: string | null;
  turnNo: number | null;
  /** drawings this turn */
  turn: number;
  answers: number;
  /** when the drawings of the last 10 s came */
  recent: number[];
  seq: number;
}

export interface DrawResult {
  state: DrawState;
  refused?: DrawRefusal;
  /** ids that left the screen: erased, cleared, replaced by the cap or by a new run */
  removed: string[];
}

export const DRAW_RATE_MS = 10_000;
/** extra points around a line that still take its click */
export const HIT_SLACK = 6;
export const STEP_RADIUS = 14;

export const initialDraw = (): DrawState => ({ items: [], runId: null, turnNo: null, turn: 0, answers: 0, recent: [], seq: 0 });

/* ---------- text ---------- */

const ZERO_WIDTH = /[\u00AD\u200B-\u200F\u2060-\u2064\uFEFF]/g;

/**
 * Links become plain text: a Markdown link or picture keeps only its words, an autolink loses its brackets, and every
 * address loses its scheme and `www.`, so nothing is clickable or reads as a link.
 */
export function plainLinks(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<((?:[a-z][a-z0-9+.-]*:|www\.)[^>\s]*)>/gi, '$1')
    .replace(/\b[a-z][a-z0-9+.-]{1,15}:\/\/+/gi, '')
    .replace(/\b(?:mailto|tel|sms|javascript|data|file|blob|callto|facetime|skype|intent):/gi, '')
    .replace(/\bwww\./gi, '');
}

/** words that name a secret (accents dropped, lower case); a spaced phrase allows any run of spaces or a hyphen */
const SECRET_NOUNS = [
  // English
  'password', 'passwords', 'passwd', 'passcode', 'passphrase', 'pin', 'pin code', 'pin number', 'one time code', 'one time password',
  'otp', 'verification code', 'security code', 'authentication code', 'auth code', 'login code', 'sign in code', '2fa code', '2fa',
  'sms code', 'cvv', 'cvc', 'card number', 'seed phrase', 'recovery phrase', 'recovery code', 'secret key', 'private key', 'api key',
  'security answer', 'tan code',
  // Hindi (and as typed in Latin letters, the English words above)
  'पासवर्ड', 'पिन', 'ओटीपी', 'सत्यापन कोड', 'गुप्त कोड', 'वेरिफिकेशन कोड', 'पासकोड',
  // Spanish
  'contrasena', 'clave de acceso', 'clave secreta', 'codigo de verificacion', 'codigo de seguridad', 'codigo de un solo uso', 'codigo pin', 'numero pin',
  // French
  'mot de passe', 'code de verification', 'code de securite', 'code a usage unique', 'code secret', 'code pin',
  // German
  'passwort', 'kennwort', 'einmalcode', 'einmalpasswort', 'bestatigungscode', 'verifizierungscode', 'sicherheitscode', 'geheimzahl', 'pin nummer',
  // Portuguese
  'senha', 'codigo de verificacao', 'codigo de seguranca', 'codigo de acesso', 'codigo unico',
];

/** words that ask for something */
const ASK_WORDS = [
  // English
  'enter', 're enter', 'type', 'input', 'key in', 'provide', 'share', 'send', 'give', 'tell', 'confirm', 'submit', 'paste', 'write',
  'say', 'read out', 'fill in', 'what is', 'whats', 'what s', 'verify',
  // Hindi, and Hindi in Latin letters
  'डालें', 'डालो', 'डालिए', 'दर्ज', 'बताएं', 'बताएँ', 'बताइए', 'बताओ', 'लिखें', 'लिखो', 'टाइप', 'भेजें', 'भेजो', 'दें', 'दीजिए', 'शेयर',
  'daalo', 'daalein', 'daliye', 'dalo', 'batao', 'bataiye', 'bataye', 'likho', 'bhejo', 'bhejiye',
  // Spanish
  'introduce', 'introduzca', 'ingresa', 'ingrese', 'escribe', 'escriba', 'envia', 'envie', 'dime', 'digame', 'comparte', 'comparta',
  'proporciona', 'proporcione', 'teclea', 'teclee', 'confirma', 'cual es',
  // French
  'entrez', 'entrer', 'saisissez', 'saisir', 'saisis', 'tapez', 'envoyez', 'envoie', 'donnez', 'donne', 'indiquez', 'communiquez',
  'confirmez', 'quel est',
  // German
  'eingeben', 'gib', 'geben sie', 'tippen', 'tippe', 'senden', 'sende', 'schicken', 'schick', 'nennen', 'nenne', 'bestatigen', 'teilen',
  'teile', 'wie lautet',
  // Portuguese
  'digite', 'insira', 'informe', 'envie', 'diga', 'compartilhe', 'escreva', 'forneca', 'qual e',
];

/** "your …" */
const POSSESSIVES = [
  'your', 'apna', 'apni', 'apne', 'अपना', 'अपनी', 'अपने', 'आपका', 'आपकी', 'आपके', 'tu', 'su', 'tus', 'sus', 'votre', 'vos', 'ton', 'ta',
  'dein', 'deine', 'deinen', 'ihr', 'ihre', 'ihren', 'seu', 'sua', 'teu', 'tua',
];

/** a key's name, which asks for nothing ("press Enter") */
const KEY_NAMES = /\b(?:press|hit|tap|the|drucke|druck|appuyez sur|appuie sur|pulsa|presiona|pressione|aperte)\s+enter\b|\benter\s+(?:key|taste|touche)\b/g;

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const alt = (words: string[]) => words.map((w) => esc(w).replace(/ /g, '[\\s-]+')).sort((a, b) => b.length - a.length).join('|');
const B = '(?<![\\p{L}\\p{M}\\p{N}])';
const E = '(?![\\p{L}\\p{M}\\p{N}])';
const NOUN = `(?:${alt(SECRET_NOUNS)}|\\d\\s*-?\\s*digit\\s+code|code\\s+(?:we|i|they)\\s+(?:just\\s+)?sent)`;
const ASK = `(?:${alt(ASK_WORDS)})`;
const ASK_THEN_NOUN = new RegExp(`${B}${ASK}${E}.{0,40}?${B}${NOUN}${E}`, 'u');
const NOUN_THEN_ASK = new RegExp(`${B}${NOUN}${E}.{0,40}?${B}${ASK}${E}`, 'u');
const YOUR_NOUN = new RegExp(`${B}(?:${alt(POSSESSIVES)})\\s+(?:[\\p{L}\\p{M}\\p{N}]+\\s+)?${NOUN}${E}`, 'u');
const NOUN_FIELD = new RegExp(`${B}${NOUN}\\s*[:：=]`, 'u');

/** the text as the checks read it: no hidden characters, one case, no accents on Latin letters, spelt-out letters joined */
function normalise(text: string): string {
  return text
    .replace(/\bPIN\b/g, ' pin code ')
    .replace(/\bTAN\b/g, ' tan code ')
    .normalize('NFKC')
    .replace(ZERO_WIDTH, '')
    // p a s s w o r d, p.a.s.s.w.o.r.d
    .replace(/(?<!\p{L})(?:\p{L}[\s.\-_*·]){4,}\p{L}(?!\p{L})/gu, (m) => m.replace(/[\s.\-_*·]/g, ''))
    .toLowerCase()
    .normalize('NFD')
    .replace(/(?<=[a-z])[\u0300-\u036f]+/g, '')
    .normalize('NFC')
    .replace(/ß/g, 'ss')
    .replace(/[’'´]/g, ' ')
    .replace(KEY_NAMES, ' ')
    .replace(/\s+/g, ' ');
}

/** digits and symbols standing in for letters (p4ssw0rd) */
const unleet = (s: string) => s.replace(/(?<=\p{L})[0@4$513]|[0@4$513](?=\p{L})/gu, (c) => ({ '0': 'o', '@': 'a', '4': 'a', $: 's', '5': 's', '1': 'i', '3': 'e' })[c] ?? c);

/** Does this text ask for a password, a PIN, a one-time code or a secret like them (in any of the languages above)? */
export function asksForSecret(text: string): boolean {
  const base = normalise(text);
  return [base, unleet(base)].some((s) => ASK_THEN_NOUN.test(s) || NOUN_THEN_ASK.test(s) || YOUR_NOUN.test(s) || NOUN_FIELD.test(s));
}

/** a system's logo: the Apple logo (U+F8FF) and the rest of the private use areas, where systems keep theirs, and ⊞ */
const LOGO = /[\uE000-\uF8FF\u229E]|[\u{F0000}-\u{FFFFD}\u{100000}-\u{10FFFD}]/u;
export const hasSystemLogo = (text: string): boolean => LOGO.test(text);

/* ---------- colour ---------- */

export interface Rgba { r: number; g: number; b: number; a: number }

const NAMED: Record<string, string> = {
  black: '000000', white: 'ffffff', red: 'ff0000', green: '008000', lime: '00ff00', blue: '0000ff', yellow: 'ffff00', orange: 'ffa500',
  purple: '800080', violet: 'ee82ee', pink: 'ffc0cb', magenta: 'ff00ff', fuchsia: 'ff00ff', cyan: '00ffff', aqua: '00ffff', teal: '008080',
  navy: '000080', maroon: '800000', olive: '808000', brown: 'a52a2a', gray: '808080', grey: '808080', silver: 'c0c0c0', gold: 'ffd700',
  indigo: '4b0082', coral: 'ff7f50', salmon: 'fa8072', crimson: 'dc143c', tomato: 'ff6347', turquoise: '40e0d0', skyblue: '87ceeb',
  royalblue: '4169e1', dodgerblue: '1e90ff', deepskyblue: '00bfff', hotpink: 'ff69b4', orchid: 'da70d6', plum: 'dda0dd', lavender: 'e6e6fa',
  mint: '98ff98', khaki: 'f0e68c', beige: 'f5f5dc', ivory: 'fffff0', chocolate: 'd2691e', tan: 'd2b48c', darkgreen: '006400',
  darkblue: '00008b', darkred: '8b0000', darkorange: 'ff8c00', darkgray: 'a9a9a9', darkgrey: 'a9a9a9', lightgray: 'd3d3d3',
  lightgrey: 'd3d3d3', lightblue: 'add8e6', lightgreen: '90ee90', limegreen: '32cd32', seagreen: '2e8b57', slategray: '708090',
  steelblue: '4682b4', firebrick: 'b22222', goldenrod: 'daa520', amber: 'ffbf00',
};

/** A colour name, #RGB[A], #RRGGBB[AA] or rgb()/rgba(); `transparent` has no alpha; anything else: null. */
export function parseColor(input: string): Rgba | null {
  const c = input.trim().toLowerCase();
  if (c === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  const hex = NAMED[c] ?? (c.startsWith('#') ? c.slice(1) : null);
  if (hex !== null && /^(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(hex)) {
    const full = hex.length <= 4 ? [...hex].map((h) => h + h).join('') : hex;
    const n = (i: number) => parseInt(full.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: full.length === 8 ? n(6) / 255 : 1 };
  }
  const fn = /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*(?:[,/]\s*([\d.]+%?))?\s*\)$/.exec(c);
  if (fn) {
    const alpha = fn[4] === undefined ? 1 : fn[4].endsWith('%') ? Number(fn[4].slice(0, -1)) / 100 : Number(fn[4]);
    const ch = (s: string) => Math.min(255, Number(s));
    return { r: ch(fn[1]!), g: ch(fn[2]!), b: ch(fn[3]!), a: Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 1)) };
  }
  return null;
}

const channel = (v: number) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const luminance = (c: Omit<Rgba, 'a'>) => 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
const contrast = (a: Omit<Rgba, 'a'>, b: Omit<Rgba, 'a'>) => { const x = luminance(a); const y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const over = (c: Rgba, bg: Omit<Rgba, 'a'>) => ({ r: c.r * c.a + bg.r * (1 - c.a), g: c.g * c.a + bg.g * (1 - c.a), b: c.b * c.a + bg.b * (1 - c.a) });
/** the app's light and dark pages, which a colour must stand out from (one of them at least) */
const LIGHT = { r: 245, g: 245, b: 245 };
const DARK = { r: 28, g: 28, b: 28 };
export const MIN_ALPHA = 0.25;
export const MIN_CONTRAST = 1.6;

/** Too faint to see: nearly see-through, or close to both a light and a dark page. An unknown name isn't (it draws in the accent). */
export function tooFaint(color: string): boolean {
  const c = parseColor(color);
  if (!c) return false;
  if (c.a < MIN_ALPHA) return true;
  return Math.max(contrast(over(c, LIGHT), LIGHT), contrast(over(c, DARK), DARK)) < MIN_CONTRAST;
}

/** Ink that reads on a fill of this colour (a step badge's number). */
export function inkOn(color: string): string {
  const c = parseColor(color);
  return c && luminance(c) > 0.45 ? '#1c1c1c' : '#ffffff';
}

/* ---------- geometry ---------- */

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function toSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
  return dist(p, { x: a.x + t * dx, y: a.y + t * dy });
}

function toPolyline(p: Point, pts: readonly Point[]): number {
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) best = Math.min(best, toSegment(p, pts[i - 1]!, pts[i]!));
  return pts.length === 1 ? dist(p, pts[0]!) : best;
}

export const inside = (p: Point, r: Rect): boolean => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
export const intersects = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const grow = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by });
const around = (pts: readonly Point[]): Rect => {
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};

export interface ArrowGeometry {
  /** the shaft's SVG path, its control point and points along it */
  path: string;
  control: Point;
  samples: Point[];
  /** the head: its two barbs' ends either side of the tip */
  head: [Point, Point];
}

/** An arrow from `from` to `to`: a gentle curve bowing to its left (unless `straight`), with an open head. */
export function arrowGeometry(from: Point, to: Point, straight = false, width = 3): ArrowGeometry {
  const len = dist(from, to) || 1;
  const nx = -(to.y - from.y) / len;
  const ny = (to.x - from.x) / len;
  const bend = straight ? 0 : Math.min(120, len * 0.18);
  const control = { x: (from.x + to.x) / 2 + nx * bend, y: (from.y + to.y) / 2 + ny * bend };
  const at = (t: number) => ({
    x: (1 - t) ** 2 * from.x + 2 * (1 - t) * t * control.x + t * t * to.x,
    y: (1 - t) ** 2 * from.y + 2 * (1 - t) * t * control.y + t * t * to.y,
  });
  const samples = Array.from({ length: 25 }, (_, i) => at(i / 24));
  const tail = straight ? from : control;
  const angle = Math.atan2(to.y - tail.y, to.x - tail.x);
  const size = Math.min(len * 0.45, 10 + width * 2);
  const barb = (turn: number) => ({ x: to.x - size * Math.cos(angle + turn), y: to.y - size * Math.sin(angle + turn) });
  const path = straight ? `M${from.x} ${from.y} L${to.x} ${to.y}` : `M${from.x} ${from.y} Q${control.x} ${control.y} ${to.x} ${to.y}`;
  return { path, control, samples, head: [barb(0.5), barb(-0.5)] };
}

/** A smooth SVG path through every point (Catmull-Rom as cubic Béziers). */
export function smoothPath(pts: readonly Point[]): string {
  if (!pts.length) return '';
  const f = (n: number) => Math.round(n * 10) / 10;
  let d = `M${f(pts[0]!.x)} ${f(pts[0]!.y)}`;
  if (pts.length === 2) return `${d} L${f(pts[1]!.x)} ${f(pts[1]!.y)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[i + 2] ?? p2;
    const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
    const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
    d += ` C${f(c1.x)} ${f(c1.y)} ${f(c2.x)} ${f(c2.y)} ${f(p2.x)} ${f(p2.y)}`;
  }
  return d;
}

/** Ink's points: its start, then each move added to the last point. */
export function inkPoints(from: Point, moves: readonly Point[]): Point[] {
  const out = [from];
  for (const m of moves) { const last = out[out.length - 1]!; out.push({ x: last.x + m.x, y: last.y + m.y }); }
  return out;
}

export const pathLength = (pts: readonly Point[]): number => pts.slice(1).reduce((n, p, i) => n + dist(pts[i]!, p), 0);

/** ink's pace when none is given (points a second): a pen writes, a marker sweeps a little slower */
export const INK_SPEED = { pen: 700, marker: 500 } as const;
/** How long ink takes to draw (ms), at its `speed`; at most 6 s. */
export function inkDuration(d: Extract<Drawable, { shape: 'pen' | 'marker' }>): number {
  const speed = d.options?.speed ?? INK_SPEED[d.shape];
  return Math.min(6_000, Math.round((pathLength(inkPoints(d.from, d.moves)) / speed) * 1000));
}

/** a line's width when none is given */
export function lineWidth(d: Drawable): number {
  return d.options?.width ?? (d.shape === 'marker' ? 14 : 3);
}

/** Where a drawing sits when it isn't on an element (`el`), else null. */
const placeOf = (d: Drawable): Point | Rect | null => {
  if (!('at' in d) || d.at === undefined) return null;
  return 'el' in d.at ? null : (d.at as Point | Rect);
};

/** Is this drawing on an element the session hasn't placed? The layer draws only places. */
export const unplaced = (d: Drawable): boolean => 'at' in d && d.at !== undefined && 'el' in d.at;

/** A text's likely size before it is measured (the page measures it once drawn). */
const TEXT_SIZE = {
  label: (s: string) => ({ w: Math.min(360, 44 + s.length * 7), h: 28 }),
  card: (s: string) => { const w = Math.min(320, 52 + s.length * 7); return { w, h: 28 + Math.ceil((s.length * 7) / (w - 52)) * 20 }; },
  text: (s: string) => ({ w: 28 + s.length * 7.5, h: 22 }),
  answer: (s: string) => ({ w: 380, h: Math.min(480, 48 + Math.ceil(s.length / 48) * 22) }),
};

/** which side of its point a label sits: under it, above it, to its left or right, centred on it, or from its corner */
export type LabelSide = 'below' | 'above' | 'left' | 'right' | 'center' | 'corner';

/** Where a shape's label goes: under a box, an ellipse or a circle, behind an arrow's tail, to a step's right. */
export function labelPlace(d: Drawable): { x: number; y: number; side: LabelSide } | null {
  if (d.shape === 'box' || d.shape === 'ellipse') {
    const r = placeOf(d) as Rect | null;
    return r ? { x: r.x + r.w / 2, y: r.y + r.h + 10, side: 'below' } : null;
  }
  if (d.shape === 'circle') {
    const c = placeOf(d) as (Point & { r: number }) | null;
    return c ? { x: c.x, y: c.y + c.r + 10, side: 'below' } : null;
  }
  if (d.shape === 'step') {
    const p = placeOf(d) as Point | null;
    return p ? { x: p.x + STEP_RADIUS + 8, y: p.y, side: 'right' } : null;
  }
  if (d.shape === 'arrow') {
    if (unplaced(d)) return null;
    const { from, to } = d.at as { from: Point; to: Point };
    const g = arrowGeometry(from, to, d.options?.straight);
    const away = { x: from.x - (d.options?.straight ? to.x : g.control.x), y: from.y - (d.options?.straight ? to.y : g.control.y) };
    const gap = 8;
    if (Math.abs(away.x) > Math.abs(away.y)) return away.x < 0 ? { x: from.x - gap, y: from.y, side: 'left' } : { x: from.x + gap, y: from.y, side: 'right' };
    return away.y < 0 ? { x: from.x, y: from.y - gap, side: 'above' } : { x: from.x, y: from.y + gap, side: 'below' };
  }
  if (d.shape === 'label') {
    const p = placeOf(d) as Point | null;
    return p ? { x: p.x, y: p.y, side: 'center' } : null;
  }
  if (d.shape === 'card' || d.shape === 'text' || d.shape === 'answer') {
    const p = placeOf(d) as Point | null;
    return p ? { x: p.x, y: p.y, side: 'corner' } : null;
  }
  return null;
}

/** A body of size w × h put on its side of a point. */
export function sideRect(p: { x: number; y: number; side: LabelSide }, w: number, h: number): Rect {
  switch (p.side) {
    case 'below': return { x: p.x - w / 2, y: p.y, w, h };
    case 'above': return { x: p.x - w / 2, y: p.y - h, w, h };
    case 'left': return { x: p.x - w, y: p.y - h / 2, w, h };
    case 'right': return { x: p.x, y: p.y - h / 2, w, h };
    case 'center': return { x: p.x - w / 2, y: p.y - h / 2, w, h };
    case 'corner': return { x: p.x, y: p.y, w, h };
  }
}

/** The words a drawing shows (its label or its text). */
export function wordsOf(d: Drawable): string | undefined {
  return 'text' in d ? d.text : 'label' in d ? d.label : undefined;
}

/** A body's likely rect: a label's pill, a card, an answer (null: it has none, or no place). */
export function bodyEstimate(d: Drawable): Rect | null {
  const place = labelPlace(d);
  const words = wordsOf(d);
  if (!place || !words) return null;
  const kind = d.shape === 'card' || d.shape === 'text' || d.shape === 'answer' ? d.shape : 'label';
  const { w, h } = TEXT_SIZE[kind](words);
  return sideRect(place, w, h);
}

/** The box a drawing covers on the screen (its line and its words), or null for an answer with no place. */
export function boundsOf(d: Drawable): Rect | null {
  const pad = lineWidth(d) / 2;
  let shape: Rect | null = null;
  switch (d.shape) {
    case 'box':
    case 'ellipse': { const r = placeOf(d) as Rect | null; shape = r && grow(r, pad); break; }
    case 'circle': { const c = placeOf(d) as (Point & { r: number }) | null; shape = c && grow({ x: c.x - c.r, y: c.y - c.r, w: 2 * c.r, h: 2 * c.r }, pad); break; }
    case 'line': shape = grow(around([d.from, d.to]), pad); break;
    case 'arrow': if (!unplaced(d)) { const a = d.at as { from: Point; to: Point }; const g = arrowGeometry(a.from, a.to, d.options?.straight, lineWidth(d)); shape = grow(around([...g.samples, ...g.head]), pad); } break;
    case 'stroke': shape = grow(around(d.points), pad); break;
    case 'pen':
    case 'marker': shape = grow(around(inkPoints(d.from, d.moves)), pad); break;
    case 'step': { const p = placeOf(d) as Point | null; shape = p && { x: p.x - STEP_RADIUS, y: p.y - STEP_RADIUS, w: 2 * STEP_RADIUS, h: 2 * STEP_RADIUS }; break; }
    default: break;
  }
  const body = bodyEstimate(d);
  if (!shape) return body;
  if (!body) return shape;
  const x = Math.min(shape.x, body.x);
  const y = Math.min(shape.y, body.y);
  return { x, y, w: Math.max(shape.x + shape.w, body.x + body.w) - x, h: Math.max(shape.y + shape.h, body.y + body.h) - y };
}

/** Would this drawing cover any of these password fields? */
export function refusedOver(d: HeyAppuDrawing, secureRects: readonly Rect[]): boolean {
  if (d.shape === 'erase' || d.shape === 'clear' || !secureRects.length) return false;
  const b = boundsOf(d);
  return !!b && secureRects.some((r) => intersects(grow(b, 2), r));
}

/** A drawing moved by (dx, dy): main's screen points to the page's (ink moves are relative and stay). */
export function shiftDrawing<D extends HeyAppuDrawing>(d: D, dx: number, dy: number): D {
  if (!dx && !dy) return d;
  const p = <T extends Point>(q: T): T => ({ ...q, x: q.x + dx, y: q.y + dy });
  const at = (a: unknown): unknown => {
    if (!a || typeof a !== 'object' || 'el' in a) return a;
    if ('from' in a && 'to' in a) return { from: p((a as { from: Point }).from), to: p((a as { to: Point }).to) };
    return p(a as Point);
  };
  switch (d.shape) {
    case 'line': return { ...d, from: p(d.from), to: p(d.to) };
    case 'stroke': return { ...d, points: d.points.map(p) };
    case 'pen':
    case 'marker': return { ...d, from: p(d.from) };
    case 'text': return { ...d, at: p(d.at) };
    case 'erase': return d.rect ? { ...d, rect: p(d.rect) } : d;
    case 'clear': return d;
    default: return { ...d, at: at((d as { at?: unknown }).at) } as D;
  }
}

/* ---------- checks ---------- */

/** A drawing's words with their links made plain. */
export function plainDrawing(d: Drawable): Drawable {
  if ('text' in d) return { ...d, text: plainLinks(d.text) };
  if ('label' in d && d.label !== undefined) return { ...d, label: plainLinks(d.label) };
  return d;
}

/** The checks every drawing passes before it shows, whatever the budgets: its words, its colour, its place. */
export function checkDrawing(d: Drawable, secureRects: readonly Rect[] = []): { ok: true; drawing: Drawable } | { ok: false; reason: DrawRefusal } {
  if (unplaced(d)) return { ok: false, reason: 'unplaced' };
  const words = wordsOf(d) ?? '';
  if (hasSystemLogo(words)) return { ok: false, reason: 'logo' };
  if (asksForSecret(words)) return { ok: false, reason: 'secret' };
  if (d.options?.color && tooFaint(d.options.color)) return { ok: false, reason: 'invisible' };
  if (refusedOver(d, secureRects)) return { ok: false, reason: 'secure' };
  return { ok: true, drawing: plainDrawing(d) };
}

/* ---------- the drawings on screen ---------- */

const sameName = (item: DrawItem, id: string) => item.id === id || item.drawing.options?.id === id;

function without(state: DrawState, gone: (item: DrawItem) => boolean): DrawResult {
  const removed = state.items.filter(gone).map((i) => i.id);
  return { state: removed.length ? { ...state, items: state.items.filter((i) => !gone(i)) } : state, removed };
}

/**
 * One event from the session: `add` checks and draws (or erases, or clears), `remove` takes ids away, `clear` takes
 * all. `secure`: the password fields on this display, which nothing may cover (with the event's own, in the same points).
 */
export function drawEvent(state: DrawState, ev: HeyAppuDrawEvent, ctx: { now: number; secure?: readonly Rect[] }): DrawResult {
  if (ev.op === 'clear') return without(state, () => true);
  if (ev.op === 'remove') { const ids = new Set(ev.ids); return without(state, (i) => ids.has(i.id)); }
  const d = ev.drawing;
  if (d.shape === 'clear') return without(state, () => true);
  if (d.shape === 'erase') {
    if (d.id) return without(state, (i) => sameName(i, d.id!));
    if (d.rect) { const r = d.rect; return without(state, (i) => { const b = boundsOf(i.drawing); return !!b && inside({ x: b.x + b.w / 2, y: b.y + b.h / 2 }, r); }); }
    return { state, removed: [] };
  }
  const secure = [...(ctx.secure ?? []), ...(ev.secure ?? [])];
  const checked = checkDrawing(d, secure);
  if (!checked.ok) return { state, refused: checked.reason, removed: [] };

  // a new run: its own counts, and what the last one left goes unless it was kept
  let s = state;
  const removed: string[] = [];
  if (s.runId !== ev.runId) {
    const old = without(s, (i) => !i.keep && i.runId !== ev.runId);
    removed.push(...old.removed);
    s = { ...old.state, runId: ev.runId, turnNo: ev.turn ?? null, turn: 0, answers: 0 };
  } else if (ev.turn !== undefined && ev.turn !== s.turnNo) {
    s = { ...s, turnNo: ev.turn, turn: 0, answers: 0 };
  }
  const recent = s.recent.filter((t) => ctx.now - t < DRAW_RATE_MS);
  const L = HEY_APPU_LIMITS;
  const refuse = (reason: DrawRefusal): DrawResult => ({ state: { ...s, recent }, refused: reason, removed });
  if (s.turn >= L.drawPerTurn) return refuse('turn');
  if (recent.length >= L.drawPer10s) return refuse('rate');
  if (d.shape === 'answer' && s.answers >= L.answersPerTurn) return refuse('answers');

  const name = d.options?.id;
  const replaced = s.items.filter((i) => i.id === ev.id || (!!name && sameName(i, name)));
  const item: DrawItem = { id: ev.id, runId: ev.runId, drawing: checked.drawing, keep: !!d.options?.keep, at: ctx.now, seq: s.seq + 1 };
  let items = [...s.items.filter((i) => !replaced.includes(i)), item];
  removed.push(...replaced.map((i) => i.id).filter((id) => id !== ev.id));
  // at most `drawKept`: the oldest that wasn't kept goes first, then the oldest
  while (items.length > L.drawKept) {
    const drop = items.find((i) => !i.keep && i !== item) ?? items.find((i) => i !== item)!;
    items = items.filter((i) => i !== drop);
    removed.push(drop.id);
  }
  return {
    state: { items, runId: s.runId, turnNo: s.turnNo, turn: s.turn + 1, answers: s.answers + (d.shape === 'answer' ? 1 : 0), recent: [...recent, ctx.now], seq: s.seq + 1 },
    removed,
  };
}

/** The person took drawings away (a click, Erase, Erase all). */
export function dismiss(state: DrawState, ids: readonly string[]): DrawResult {
  const gone = new Set(ids);
  return without(state, (i) => gone.has(i.id));
}

/* ---------- hit test ---------- */

/** The points a drawing's line runs through (null: a closed shape, measured otherwise). */
function linePoints(d: Drawable): Point[] | null {
  switch (d.shape) {
    case 'line': return [d.from, d.to];
    case 'arrow': { if (unplaced(d)) return null; const a = d.at as { from: Point; to: Point }; const g = arrowGeometry(a.from, a.to, d.options?.straight, lineWidth(d)); return g.samples; }
    case 'stroke': return d.points;
    case 'pen':
    case 'marker': return inkPoints(d.from, d.moves);
    default: return null;
  }
}

/** How far a point is from a drawing's line (Infinity: it has none). */
function lineDistance(d: Drawable, p: Point): number {
  if (d.shape === 'box') {
    const r = placeOf(d) as Rect | null;
    if (!r) return Infinity;
    const c = [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }];
    return toPolyline(p, [...c, c[0]!]);
  }
  if (d.shape === 'ellipse') {
    const r = placeOf(d) as Rect | null;
    if (!r || !r.w || !r.h) return Infinity;
    const a = r.w / 2;
    const b = r.h / 2;
    const k = Math.hypot((p.x - r.x - a) / a, (p.y - r.y - b) / b);
    return Math.abs(k - 1) * Math.min(a, b);
  }
  if (d.shape === 'circle') {
    const c = placeOf(d) as (Point & { r: number }) | null;
    return c ? Math.abs(dist(p, c) - c.r) : Infinity;
  }
  if (d.shape === 'arrow' && !unplaced(d)) {
    const a = d.at as { from: Point; to: Point };
    const g = arrowGeometry(a.from, a.to, d.options?.straight, lineWidth(d));
    return Math.min(toPolyline(p, g.samples), toSegment(p, a.to, g.head[0]), toSegment(p, a.to, g.head[1]));
  }
  const pts = linePoints(d);
  return pts ? toPolyline(p, pts) : Infinity;
}

/** Does a drawing's whole body take clicks (a step badge, a label, a card, words, an answer)? */
const solid = (d: Drawable) => d.shape === 'step' || d.shape === 'label' || d.shape === 'card' || d.shape === 'text' || d.shape === 'answer';

/**
 * The drawing under a point, the newest first: on a line (within half its width and `slack`), on a step badge, or on
 * a body (a label's pill, a card, an answer: `bodies` as the page measured them, else as estimated). Inside an
 * outline nothing is hit, so clicks go through to what it shows.
 */
export function hitAt(items: readonly DrawItem[], p: Point, bodies: ReadonlyMap<string, readonly Rect[]> = new Map(), slack = HIT_SLACK): string | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const { id, drawing: d } = items[i]!;
    const measured = bodies.get(id);
    const estimate = bodyEstimate(d);
    if ((measured ?? (estimate ? [estimate] : [])).some((r) => inside(p, grow(r, 2)))) return id;
    if (d.shape === 'step') { const c = placeOf(d) as Point | null; if (c && dist(p, c) <= STEP_RADIUS + 2) return id; continue; }
    if (solid(d)) continue;
    if (lineDistance(d, p) <= lineWidth(d) / 2 + slack) return id;
  }
  return undefined;
}
