import type { HeyAppuElement, HeyAppuLine, HeyAppuRunStatus } from '@appubot/protocol';

/* ---------- secrets out of every message ---------- */

const MARK = '[redacted]';
/** a value shorter than this isn't a key, and replacing it would scrub ordinary words */
const MIN_SECRET = 8;
/** only this much of a text is read: callers cut to a few hundred characters, and a long error body mustn't cost time */
const MAX_SCAN = 64 * 1024;
const SECRET_ENV = /(?:_API_KEY|_KEY|_TOKEN|_SECRET|_PASSWORD)$/i;
const SCHEMES = String.raw`(?:Token|ApiKey|API-Key|OAuth|Digest|Negotiate|Hawk|Mutual|HOBA|MAC|HMAC|AWS4-HMAC-SHA256|SCRAM-SHA-[0-9]+)`;

const PATTERNS: Array<[RegExp, string]> = [
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, `$1 ${MARK}`],
  [new RegExp(String.raw`(authorization"?\s*[:=]\s*"?${SCHEMES}\s+)[^\s"',;&}]{6,}`, 'gi'), `$1${MARK}`],
  [new RegExp(String.raw`(authorization"?\s*[:=]\s*"?)(?!\s*(?:Bearer|Basic|${SCHEMES})\b)[^\r\n"']+`, 'gi'), `$1${MARK}`],
  [/([?&;](?:key|api[_-]?key|apikey|access[_-]?token|token|secret|sig|signature|x-amz-signature|x-amz-security-token|x-amz-credential|x-goog-signature|x-goog-credential)=)[^&\s"'<>]+/gi, `$1${MARK}`],
  [new RegExp(String.raw`((?:x-goog-api-key|x-api-key|api[_-]?key|access[_-]?token|authorization)"?\s*[:=]\s*"?)(?!Bearer\b|Basic\b|${SCHEMES}\b)[^\s"',;&}]{6,}`, 'gi'), `$1${MARK}`],
  [/(\b(?:signature|accountkey|sharedaccesskey|sharedaccesssignature|password|passwd)"?\s*[:=]\s*"?)[^\s"',;&}]{4,}/gi, `$1${MARK}`],
  [/\bsk-[A-Za-z0-9_-]{8,}/g, MARK],
  [/\bxox[abposr]-[A-Za-z0-9-]{8,}/g, MARK],
  [/\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{16,}/g, MARK],
  [/\bvck_[A-Za-z0-9_-]{16,}/g, MARK],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, MARK],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}/g, MARK],
];

/** user:password@ in a URL; the password may hold "/" or "@", so up to the token's last "@" */
function scrubUrlCredentials(token: string): string {
  const start = token.indexOf('://');
  const at = token.lastIndexOf('@');
  return start >= 0 && at >= start + 3 ? `${token.slice(0, start)}://${MARK}${token.slice(at)}` : token;
}

/** Values of the environment's key variables, longest first. */
function configuredSecrets(env: NodeJS.ProcessEnv): string[] {
  const values = new Set<string>();
  for (const [name, value] of Object.entries(env)) if (value && value.length >= MIN_SECRET && SECRET_ENV.test(name)) values.add(value);
  return [...values];
}

/** `text` with key values (the environment's, and `extra`), URL credentials and token shapes replaced by [redacted]. */
export function redact(text: string, extra: readonly string[] = [], env: NodeJS.ProcessEnv = process.env): string {
  if (!text) return text;
  let out = text.slice(0, MAX_SCAN);
  const values = [...new Set([...configuredSecrets(env), ...extra.filter((v) => v && v.length >= MIN_SECRET)])].sort((a, b) => b.length - a.length);
  for (const value of values) if (out.includes(value)) out = out.split(value).join(MARK);
  if (out.includes('://')) out = out.replace(/\S+/g, scrubUrlCredentials);
  for (const [pattern, to] of PATTERNS) out = out.replace(pattern, to);
  return scrubKeyish(out);
}

/* a run of key characters (or one masked with ****) holding a long random-looking piece: a key of no known shape */
const KEYISH = /(?<![A-Za-z0-9_\-*+/=])[A-Za-z0-9_\-*+/=]{12,}(?![A-Za-z0-9_\-*+/=])/g;
const SUPPORT_ID = /^(?:req_|gen-)[A-Za-z0-9]/i;
const ID_LABEL = /\b(?:request[\s_-]?id|cf[\s_-]?ray|trace[\s_-]?id|trace|correlation[\s_-]?id)["']?\s*(?:[:=]|is)?\s*["'`(]?\s*$/i;

function looksRandom(piece: string): boolean {
  if (piece.length < 16) return false;
  let digits = 0;
  let letters = 0;
  for (const c of piece) { if (c >= '0' && c <= '9') digits++; else if (/[A-Za-z]/.test(c)) letters++; }
  return digits >= 2 && letters >= 2 && new Set(piece).size >= 10;
}

function looksBase64(run: string): boolean {
  const compact = run.replace(/[^A-Za-z0-9]/g, '');
  if (compact.length < 20 || !looksRandom(compact)) return false;
  const kind = (c: string): string => (c >= '0' && c <= '9' ? 'd' : c === c.toUpperCase() ? 'u' : 'l');
  let switches = 0;
  for (let i = 1; i < compact.length; i++) if (kind(compact[i]!) !== kind(compact[i - 1]!)) switches++;
  return switches >= 0.3 * compact.length;
}

function scrubKeyish(text: string): string {
  return text.replace(KEYISH, (run: string, offset: number) => {
    if (SUPPORT_ID.test(run) || ID_LABEL.test(text.slice(Math.max(0, offset - 40), offset))) return run;
    if (run.includes('****') && /[A-Za-z0-9]/.test(run)) return MARK;
    if (run.split(/[-_*+/=]/).some(looksRandom)) return MARK;
    if (/[+/=]/.test(run) && looksBase64(run)) return MARK;
    return run;
  });
}

/** Every URL cut to its scheme and host: a path or query can carry a key. */
function urlOrigins(text: string): string {
  return text.replace(/\b[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s'"<>()]+/g, (whole) => {
    let url = whole;
    let tail = '';
    while (/[.,;:!?]$/.test(url)) { tail = url.slice(-1) + tail; url = url.slice(0, -1); }
    try {
      const u = new URL(url);
      if (!u.host) return `[url]${tail}`;
      const rest = u.pathname.replace(/\//g, '') || u.search || u.hash ? '/…' : '';
      return `${u.protocol}//${u.host}${rest}${tail}`;
    } catch {
      return `[url]${tail}`;
    }
  });
}

/** One line naming what went wrong, safe to show and log: secrets scrubbed before it is cut, URLs cut to their host. */
export function errorText(error: unknown, limit = 300): string {
  const raw = error instanceof Error ? (error.message || error.name) : typeof error === 'string' ? error : 'Something went wrong';
  return urlOrigins(redact(raw)).replace(/\s+/g, ' ').trim().slice(0, limit);
}

/* ---------- how a run ended, in one line ---------- */

/** The line the island shows under a run that didn't finish (≤300 characters); none for one that did. */
export function runMessage(status: HeyAppuRunStatus, detail?: string): string | undefined {
  const d = detail ? errorText(detail, 200) : undefined;
  const msg = ((): string | undefined => {
    switch (status) {
      case 'done': case 'answered': case 'asked': case 'handed-off': return undefined;
      case 'stopped': return d;
      case 'denied': return d ? `Not allowed: ${d}` : 'Not allowed.';
      case 'stuck': return 'Stopped: the same steps changed nothing.';
      case 'turn-limit': return 'Stopped at the step limit before it was done.';
      case 'time-limit': return 'Stopped at the time limit before it was done.';
      case 'unverified': return "Couldn't confirm it worked. Check the screen.";
      case 'failed': return d ? `Couldn't finish: ${d}` : "Couldn't finish.";
      case 'model-failed': return d ? `The model didn't answer: ${d}` : "The model didn't answer.";
      case 'unreadable': return "The model's reply couldn't be read. Try another model.";
      case 'held': return "Stopped: the screen couldn't be checked for password fields.";
      case 'busy': return d ? `${d} is using the computer.` : 'Another bot is using the computer.';
    }
  })();
  return msg?.slice(0, 300);
}

/* ---------- a step chip's label ---------- */

const short = (text: string, max = 40): string => {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};
const keyName = (k: string): string => (k.length === 1 ? k.toUpperCase() : k.charAt(0).toUpperCase() + k.slice(1));

/** The element a line names, by its name as the app shows it (untrusted, shortened). */
const named = (el: HeyAppuElement | undefined): string => {
  const name = el && (el.title || el.label || el.placeholder || el.ident || el.ancestor);
  return name ? ` "${short(name, 32)}"` : '';
};

/** A line in our words for the step timeline: `Click "Search"`, `Press Cmd+L`, `Type "Goa"`. */
export function stepLabel(line: HeyAppuLine, element?: HeyAppuElement): string {
  switch (line.verb) {
    case 'move': return 'Move';
    case 'click': return `${line.button === 'right' ? 'Right-click' : line.count === 2 ? 'Double-click' : 'Click'}${named(element)}`;
    case 'double': return `Double-click${named(element)}`;
    case 'drag': return 'Drag';
    case 'scroll': return line.dy > 0 ? 'Scroll down' : line.dy < 0 ? 'Scroll up' : line.dx > 0 ? 'Scroll right' : 'Scroll left';
    case 'type': return `Type "${short(line.text, 32)}"`;
    case 'press': return `Press ${line.keys.map(keyName).join('+')}`;
    case 'hold': return `Hold ${line.key === 'mouse' ? 'the mouse' : keyName(line.key)}`;
    case 'release': return 'Let go';
    case 'wait': return `Wait ${Math.max(1, Math.round(line.ms / 1000))} s`;
    case 'inspect': return 'Look closer';
    case 'copy': return 'Copy a picture';
    case 'say': return 'Say';
    case 'done': return 'Done';
    case 'note': return 'Note';
    case 'task': return line.op === 'add' ? 'Add a task' : line.op === 'done' ? 'Finish a task' : 'Switch task';
    case 'open': return `Open "${short(line.target, 48)}"`;
    case 'elPress': return `Press${named(element)}`;
    case 'elType': return `Type "${short(line.text, 32)}"${element ? ` in${named(element)}` : ''}`;
    case 'elFocus': return `Go to${named(element)}`;
    case 'point': case 'elPoint': return line.label ? `Point at "${short(line.label, 40)}"` : `Point${named(element)}`;
    case 'draw': return 'Draw';
    case 'handoff': return line.to ? `Hand to ${short(line.to, 32)}` : 'Hand to a bot';
  }
}
