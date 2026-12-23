/**
 * Memory (`settings.heyAppu.memory`): the person's recent tasks and the preferences they stated, kept on this computer
 * and sent to the planner while the switch is on; and the earlier tasks of the last half hour, so a follow-up ("that
 * one", "again", "under it") can be understood. Only what the person asked for themselves is kept (spoken or typed),
 * never a task a routine, an outside agent or the model started. Anything that reads like a password, a key or a code
 * is dropped, and every entry reaches the model fenced as untrusted (prompt.ts `turnText`).
 */
import { HEY_APPU_LIMITS, type HeyAppuMemory, type HeyAppuMemoryEntry, type HeyAppuMode, type HeyAppuRequestOrigin, type HeyAppuRunStatus } from '@appubot/protocol';
import { readings } from './gate/words';
import { redact } from './messages';
import type { ContextBlock } from './prompt';

/** Where Memory lives (a JSON file in the app's data folder, 0600). */
export interface MemoryFile { get(): HeyAppuMemory; set(value: HeyAppuMemory): void }

export const emptyMemory = (): HeyAppuMemory => ({ tasks: [], prefs: [] });

/** Requests Memory keeps: the person's own, spoken or typed. */
const OWN: ReadonlySet<HeyAppuRequestOrigin> = new Set(['voice', 'typed']);

const FORMAT = /[\p{Cc}\p{Cf}]/gu;

/* what a request about a secret names: passwords, codes, keys, cards and ids, in the languages the gate reads (casefolded, no accents) */
const SECRET = new RegExp([
  'password', 'passwort', 'passcode', 'passphrase', 'mot de passe', 'contrasena', 'senha', 'wachtwoord', 'parola', 'haslo', 'пароль', 'पासवर्ड', 'paasword',
  'one[- ]?time', 'otp', 'ओटीपी', 'verification code', 'security code', '2fa', 'two[- ]factor', 'mfa', 'pin', 'पिन', 'cvv', 'cvc', 'card number', 'iban',
  'api key', 'secret', 'token', 'private key', 'seed phrase', 'recovery phrase', 'recovery code', 'ssn', 'social security', 'aadhaa?r', 'आधार', 'pan card',
].map((w) => `(?<![\\p{L}\\p{N}])(?:${w})s?(?![\\p{L}\\p{N}])`).join('|'), 'u');

/** Whether the words are about a password, a code, a key, a card or an id number. */
export const secretTopic = (text: string): boolean => readings(text).some((r) => SECRET.test(r));
const REDACTED = '[redacted]';

/**
 * The words as one line Memory can keep: format and control characters out, secret-shaped words out, capped. Null when
 * nothing is left, or when it's about a password, a code, a key or a card.
 */
export function memoryLine(text: string, max: number = HEY_APPU_LIMITS.memoryChars): string | null {
  const flat = text.replace(FORMAT, ' ').replace(/\s+/g, ' ').trim();
  if (!flat || secretTopic(flat)) return null;
  const kept = redact(flat).split(' ').filter((w) => w && !w.includes(REDACTED)).join(' ').trim();
  return kept ? kept.slice(0, max) : null;
}

/* the ways people state a preference, in English and Hindi (Roman and Devanagari); each keeps the whole sentence */
const PREFERENCE = [
  /^(?:please\s+)?remember(?:\s+that)?[\s:,]+(.{3,})$/i,
  /^(?:i\s+(?:prefer|always|never|like|use|want)|call\s+me|my\s+name\s+is|always|never|from\s+now\s+on)\b.{2,}$/i,
  /^(?:yaad\s+(?:rakhna|rakho|rakhiye)|hamesha|kabhi\s+(?:mat|nahi?)|mera\s+naam|mujhe\b.*\bpasand\s+hai)\b.*$/i,
  /^(?:याद\s+रख(?:ना|ो|िए)|हमेशा|कभी\s+(?:मत|नहीं)|मेरा\s+नाम|मुझे.*पसंद\s+है)/u,
];

/** The preference a request states ("remember that I use Arc", "always reply in Hindi"), or null. */
export function statedPreference(request: string): string | null {
  const t = request.trim();
  for (const rx of PREFERENCE) {
    const m = t.match(rx);
    if (m) return memoryLine(m[1] && rx === PREFERENCE[0] ? m[1] : t);
  }
  return null;
}

const put = (list: HeyAppuMemoryEntry[], text: string, at: number, max: number): HeyAppuMemoryEntry[] =>
  [{ text, at }, ...list.filter((e) => e.text.toLowerCase() !== text.toLowerCase())].slice(0, max);

/** One run that ended, as the follow-ups keep it. */
interface Earlier { at: number; mode: HeyAppuMode; request: string; result: string; own: boolean }

export class HeyAppuMemoryStore {
  private earlier: Earlier[] = [];

  constructor(private readonly file: MemoryFile, private readonly on: () => boolean) {}

  get(): HeyAppuMemory { return this.file.get(); }

  /** Forget everything: the kept tasks and preferences, and the earlier tasks of this session. */
  clear(): void {
    this.file.set(emptyMemory());
    this.earlier = [];
  }

  /** A run ended: keep the person's own request (and a preference it states), and the run for follow-ups. */
  ended(run: { request: string; origin: HeyAppuRequestOrigin; mode: HeyAppuMode; status: HeyAppuRunStatus; summary?: string; at: number }): void {
    if (!this.on()) { this.earlier = []; return; }
    const own = OWN.has(run.origin);
    const request = memoryLine(run.request, 300);
    if (request && run.status !== 'busy') {
      const result = memoryLine(run.summary ?? '', 300);
      this.earlier = [...this.live(run.mode, run.at), { at: run.at, mode: run.mode, request, result: result ? `${run.status}: ${result}` : run.status, own }].slice(-HEY_APPU_LIMITS.followUps);
    }
    if (!own || run.mode === 'dry-run' || run.status === 'busy' || run.status === 'denied') return;
    const task = memoryLine(run.request);
    if (!task) return;
    const m = this.file.get();
    const pref = statedPreference(run.request);
    this.file.set({
      tasks: put(m.tasks, task, run.at, HEY_APPU_LIMITS.memoryTasks),
      prefs: pref ? put(m.prefs, pref, run.at, HEY_APPU_LIMITS.memoryPrefs) : m.prefs,
    });
  }

  /** Earlier runs that still count: this mode's, from the last `followUpMinutes`. Another mode's are dropped for good. */
  private live(mode: HeyAppuMode, now: number): Earlier[] {
    this.earlier = this.earlier.filter((e) => e.mode === mode && now - e.at <= HEY_APPU_LIMITS.followUpMinutes * 60_000);
    return this.earlier;
  }

  /** What the planner hears from Memory for a run in `mode`: nothing while Memory is off. */
  context(mode: HeyAppuMode, now: number): ContextBlock[] {
    if (!this.on()) { this.earlier = []; return []; }
    const m = this.file.get();
    const out: ContextBlock[] = [];
    if (m.prefs.length) out.push({ label: 'Preferences the person stated', text: m.prefs.map((e) => e.text).join(' | ') });
    if (m.tasks.length) out.push({ label: "The person's recent requests, newest first", text: m.tasks.map((e) => e.text).join(' | ') });
    const earlier = this.live(mode, now);
    if (earlier.length) {
      out.push({
        label: 'Earlier requests in the last half hour, oldest first, for words like "that" or "again"',
        text: earlier.map((e) => `${e.own ? 'Asked' : 'Started by another app'}: "${e.request}", ${e.result}`).join(' | '),
      });
    }
    return out;
  }
}

/** Memory as it was read from disk, with anything malformed dropped. */
export function readMemory(raw: unknown): HeyAppuMemory {
  const r = (raw ?? {}) as Partial<Record<'tasks' | 'prefs', unknown>>;
  const list = (v: unknown, max: number): HeyAppuMemoryEntry[] => (Array.isArray(v) ? v : [])
    .filter((e): e is HeyAppuMemoryEntry => !!e && typeof e.text === 'string' && typeof e.at === 'number' && Number.isFinite(e.at))
    .map((e) => ({ text: e.text.slice(0, HEY_APPU_LIMITS.memoryChars), at: e.at }))
    .slice(0, max);
  return { tasks: list(r.tasks, HEY_APPU_LIMITS.memoryTasks), prefs: list(r.prefs, HEY_APPU_LIMITS.memoryPrefs) };
}
