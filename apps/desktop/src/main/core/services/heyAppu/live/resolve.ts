/**
 * Live mode's targets: the realtime voice names what it means ("the search field", "the second result", a ref like
 * `t2` from an earlier `find`) and this finds it on the screen, cheapest first:
 *
 * 1. the element table of the newest frame, matched on words, role words and ordinals (no model, a few ms);
 * 2. a fast check that picks one of the table's rows (at most 40 options, "none of these" among them, and a pick
 *    below 0.4 counts as none);
 * 3. a grounding model that points at it on the newest frame.
 *
 * A target found in the table stays a row: the session acts on it as `#N`, re-checked by the helper before it acts. A
 * ref found earlier is read again on the newest table (the same role and name), so a ref never outlives its element.
 */
import type { HeyAppuAppRef, HeyAppuElement, HeyAppuElementTable, HeyAppuPlatform, HeyAppuPoint } from '@appubot/protocol';
import type { CreateLineParser, Decider, ElementStore, Frame, FrameStore, PlannerModel } from '../contracts';
import { readAnswers } from '../decider';
import { centreOf, cleanAppText, elementName, roleWords } from '../elements';

/** A target on the screen: where it is in the frame's pixels, and its row when the table had it. */
export interface Found {
  x: number;
  y: number;
  frameSeq: number;
  /** the frame it was found on */
  frame: Frame;
  /** what it is, in our words (`button "Search"`), for the realtime voice */
  label: string;
  via: 'table' | 'chooser' | 'grounder';
  row?: { tableId: string; app: HeyAppuAppRef; element: HeyAppuElement };
}

/** A model that points at a described target on a frame, in that frame's pixels. */
export interface Grounder {
  readonly name: string;
  locate(target: string, frame: Frame, signal: AbortSignal): Promise<HeyAppuPoint | undefined>;
}

/* ---------- tier 1: the element table ---------- */

const TEXT_ROLES = ['textfield', 'textarea', 'searchfield', 'combobox', 'textbox', 'searchbox', 'entry', 'editabletext'];
const PRESS_ROLES = ['button', 'menubutton', 'popupbutton', 'link', 'checkbox', 'radiobutton', 'tab', 'menuitem', 'switch', 'togglebutton'];
/** words in a description that name a kind of element, and the roles they mean */
const ROLE_WORDS: Readonly<Record<string, readonly string[]>> = {
  field: TEXT_ROLES, box: TEXT_ROLES, input: TEXT_ROLES, textbox: TEXT_ROLES, searchbox: TEXT_ROLES, bar: TEXT_ROLES,
  button: PRESS_ROLES, link: ['link'], checkbox: ['checkbox'], tab: ['tab', 'radiobutton'],
  menu: ['menuitem', 'menubutton', 'popupbutton', 'menubaritem'], toggle: ['switch', 'checkbox', 'togglebutton'],
};
const ORDINALS: Readonly<Record<string, number>> = {
  first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4, fifth: 5, '5th': 5,
  sixth: 6, '6th': 6, seventh: 7, '7th': 7, eighth: 8, '8th': 8, ninth: 9, '9th': 9, tenth: 10, '10th': 10, last: -1,
};
/** words that say nothing about which element */
const FILLER = new Set(['the', 'a', 'an', 'on', 'in', 'of', 'to', 'at', 'for', 'please', 'that', 'this', 'it', 'one', 'item', 'element', 'named', 'called', 'labeled', 'labelled', 'with', 'list', 'page', 'screen', 'window', 'click', 'open', 'press', 'tap', 'icon']);
/** roles that are something to press, type into or read */
const USEFUL = new Set([...TEXT_ROLES, ...PRESS_ROLES, 'cell', 'row', 'menubaritem', 'disclosuretriangle', 'image', 'statictext', 'text']);

/** `AXTextField`, `textField`, `text field` → `textfield` */
export const roleKey = (role: string): string => roleWords(role).replace(/\s+/g, '');

/** lower-case words, a plain plural folded to its singular */
export function words(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
}

const rowText = (e: HeyAppuElement): string => [e.title, e.label, e.placeholder, e.ident, e.value].map((t) => cleanAppText(t)).join(' ');

/** what a row is, in our words: `button "Search"` */
export function describeRow(e: HeyAppuElement): string {
  const name = elementName(e);
  return name ? `${roleWords(e.role)} "${name}"` : roleWords(e.role);
}

function score(content: readonly string[], roles: ReadonlySet<string> | undefined, e: HeyAppuElement): number {
  if (e.w <= 0 || e.h <= 0) return 0;
  const have = new Set(words(rowText(e)));
  let s: number;
  if (!content.length) s = roles ? 0.6 : 0;
  else {
    const hits = content.filter((w) => have.has(w) || [...have].some((x) => x.length > 2 && (x.startsWith(w) || w.startsWith(x)))).length;
    s = hits / content.length;
  }
  const role = roleKey(e.role);
  if (roles) s = roles.has(role) ? s + 0.3 : s * 0.5;
  if (role === 'statictext' || role === 'text') s *= 0.8;
  else if (!USEFUL.has(role)) s *= 0.6;
  if (!e.enabled) s *= 0.7;
  return Math.min(s, 1);
}

const readingOrder = (a: HeyAppuElement, b: HeyAppuElement): number => Math.round(a.y / 8) - Math.round(b.y / 8) || a.x - b.x;
const onTop = (e: HeyAppuElement): number => (e.layer === 'window' ? 0 : 1);

/**
 * The row a description means, with how well it matched (0..1), or undefined below `threshold`. Equal matches go to
 * the row in an open menu, popover, sheet or dialog (it sits on top), then the higher one. With an ordinal ("the
 * second result") the good matches of the commonest role are counted in reading order.
 */
export function matchRow(target: string, rows: readonly HeyAppuElement[], threshold = 0.5): { row: HeyAppuElement; score: number } | undefined {
  const ws = words(target);
  const ordinal = ws.map((w) => ORDINALS[w]).find((n) => n !== undefined);
  let roles: Set<string> | undefined;
  for (const w of ws) if (ROLE_WORDS[w]) roles = new Set([...(roles ?? []), ...ROLE_WORDS[w]!]);
  const content = ws.filter((w) => !FILLER.has(w) && ORDINALS[w] === undefined && !ROLE_WORDS[w]);
  const scored = rows.map((row) => ({ row, score: score(content, roles, row) })).filter((s) => s.score > 0);
  if (!scored.length) return undefined;
  const best = Math.max(...scored.map((s) => s.score));
  if (best < threshold) return undefined;
  if (ordinal === undefined) {
    return scored.reduce((a, b) => (b.score > a.score || (b.score === a.score && (onTop(b.row) > onTop(a.row) || (onTop(b.row) === onTop(a.row) && b.row.y < a.row.y))) ? b : a));
  }
  const good = scored.filter((s) => s.score >= best - 0.15);
  const counts = new Map<string, number>();
  for (const s of good) counts.set(roleKey(s.row.role), (counts.get(roleKey(s.row.role)) ?? 0) + 1);
  const useful = (r: string): number => (USEFUL.has(r) && r !== 'statictext' && r !== 'text' ? 1 : 0);
  const role = [...counts.keys()].reduce((a, b) => (counts.get(b)! > counts.get(a)! || (counts.get(b) === counts.get(a) && useful(b) > useful(a)) ? b : a));
  const group = good.filter((s) => roleKey(s.row.role) === role).sort((a, b) => readingOrder(a.row, b.row));
  const pick = ordinal === -1 ? group.at(-1) : group[ordinal - 1];
  return pick ? { row: pick.row, score: best } : undefined;
}

/* ---------- tier 2: a fast check picks a row ---------- */

/** options the chooser is shown: candidates, and "none of these" */
export const CHOOSER_OPTIONS = 40;
export const NONE_OF_THESE = 'none of these';
/** a pick below this counts as none */
export const CHOOSER_MIN = 0.4;
const CHOOSER_MS = 6_000;

/** The rows worth showing the chooser, best word matches first, in reading order, each as `N. button "Search"`. */
export function chooserOptions(target: string, rows: readonly HeyAppuElement[]): { options: string[]; rows: HeyAppuElement[] } {
  const ws = words(target).filter((w) => !FILLER.has(w));
  const usable = rows.filter((e) => e.w > 0 && e.h > 0);
  const ranked = usable.map((row, i) => ({ row, i, s: score(ws, undefined, row) })).sort((a, b) => b.s - a.s || a.i - b.i);
  const picked = ranked.slice(0, CHOOSER_OPTIONS - 1).map((r) => r.row).sort(readingOrder);
  const options = picked.map((e, i) => {
    const value = cleanAppText(e.value, 40);
    return `${i + 1}. ${describeRow(e)}${value && value !== elementName(e) ? ` = "${value}"` : ''}`.slice(0, 200);
  });
  return { options: [...options, NONE_OF_THESE], rows: picked };
}

/* ---------- tier 3: a grounding model ---------- */

const GROUND_SYSTEM = 'You point at things on a screenshot. Reply with exactly one line and nothing else.';

/**
 * A grounder over a planner model: one short turn with the frame, read with the line grammar, so the model's own
 * coordinate space (pixels or the 0–1000 grid) is converted the same way a plan's is.
 */
export function plannerGrounder(model: PlannerModel, createParser: CreateLineParser, platform: HeyAppuPlatform): Grounder {
  return {
    name: model.label,
    async locate(target, frame, signal) {
      const { width, height } = frame.meta;
      const units = model.space === 'grid1000' ? 'on a 0-1000 grid over the screenshot (0 0 top-left, 1000 1000 bottom-right)' : `in pixels of the ${width}x${height} screenshot`;
      const text = `Point at the centre of: ${target.replace(/\s+/g, ' ').slice(0, 200)}\nReply with one line \`point X Y\` ${units}, or \`say "not found"\` if it is not on the screen.`;
      const parser = createParser({ width, height, space: model.space, platform });
      let reply = '';
      for await (const piece of model.plan({ system: GROUND_SYSTEM, text, images: [{ mime: 'image/jpeg', data: Buffer.from(frame.jpeg).toString('base64') }], maxTokens: 60 }, signal)) {
        reply += typeof piece === 'string' ? piece : piece.text;
        if (reply.length > 2_000) break;
      }
      for (const p of [...parser.feed(reply), ...parser.flush()]) {
        if (!p.ok) continue;
        const l = p.line;
        if (l.verb === 'point' || l.verb === 'click' || l.verb === 'move' || l.verb === 'double') return { x: l.x, y: l.y };
      }
      return undefined;
    },
  };
}

/* ---------- the resolver ---------- */

export interface ResolverDeps {
  frames: FrameStore;
  elements: ElementStore;
  /** the fast check for tier 2 (absent: no chooser) */
  decider?(): Decider | undefined;
  /** the grounding model for tier 3, one the person agreed may see the screen (absent: none) */
  grounder?(): Grounder | undefined;
}

export interface FindOptions {
  /** how long the table may be read again while the target isn't in it yet (it may be about to appear) */
  waitMs?: number;
}

/** how long a find waits for the frame's table to be read */
const TABLE_WAIT_MS = 600;
/** a fresh table is read this often while waiting for a target to appear */
const RETRY_MS = 250;
const GROUND_MS = 15_000;

export class LiveResolver {
  readonly stats = { table: 0, chooser: 0, grounder: 0, miss: 0 };

  constructor(private readonly deps: ResolverDeps) {}

  private async table(frame: Frame, signal: AbortSignal): Promise<HeyAppuElementTable | undefined> {
    return this.deps.elements.forFrame(frame.meta.seq, TABLE_WAIT_MS, signal).catch(() => undefined);
  }

  private found(frame: Frame, table: HeyAppuElementTable, row: HeyAppuElement, via: Found['via']): Found {
    return { ...centreOf(row), frameSeq: frame.meta.seq, frame, label: describeRow(row), via, row: { tableId: table.id, app: table.app, element: row } };
  }

  /** The target on the newest frame, or undefined when no tier finds it. */
  async find(target: string, signal: AbortSignal, opts: FindOptions = {}): Promise<Found | undefined> {
    const { frames } = this.deps;
    let frame = frames.latest();
    let table = frame ? await this.table(frame, signal) : undefined;
    for (let tries = Math.ceil((opts.waitMs ?? 0) / RETRY_MS); ; tries--) {
      if (signal.aborted) return undefined;
      const hit = frame && table ? matchRow(target, table.rows) : undefined;
      if (hit) { this.stats.table++; return this.found(frame!, table!, hit.row, 'table'); }
      if (tries <= 0 || !frame) break;
      const next = await frames.after(frame.meta.capturedAt, RETRY_MS, signal).catch(() => undefined);
      if (!next) continue;
      frame = next;
      table = await this.table(frame, signal);
    }
    if (frame && table?.rows.length) {
      const row = await this.choose(target, table, signal);
      if (row) { this.stats.chooser++; return this.found(frame, table, row, 'chooser'); }
    }
    const latest = frames.latest() ?? frame;
    const grounder = this.deps.grounder?.();
    if (latest && grounder && !signal.aborted) {
      const at = await within(GROUND_MS, signal, (s) => grounder.locate(target, latest, s)).catch(() => undefined);
      if (at && at.x >= 0 && at.y >= 0 && at.x < latest.meta.width && at.y < latest.meta.height) {
        this.stats.grounder++;
        return { x: Math.round(at.x), y: Math.round(at.y), frameSeq: latest.meta.seq, frame: latest, label: target.slice(0, 120), via: 'grounder' };
      }
    }
    this.stats.miss++;
    return undefined;
  }

  private async choose(target: string, table: HeyAppuElementTable, signal: AbortSignal): Promise<HeyAppuElement | undefined> {
    const decider = this.deps.decider?.();
    if (!decider) return undefined;
    const { options, rows } = chooserOptions(target, table.rows);
    if (!rows.length) return undefined;
    const text = `Elements of the app on screen, in reading order (top to bottom). The person means: "${target.replace(/\s+/g, ' ').slice(0, 200)}". Pick "${NONE_OF_THESE}" if none of them fits.`;
    const answers = await within(CHOOSER_MS, signal, (s) => decider.decide([{ name: 'target', options }], { text }, s)).catch(() => []);
    const choice = readAnswers(answers).choice('target');
    const p = answers.find((a) => a.name === 'target')?.probability;
    if (!choice || choice === NONE_OF_THESE || (p !== undefined && p < CHOOSER_MIN)) return undefined;
    const i = options.indexOf(choice);
    return i >= 0 && i < rows.length ? rows[i] : undefined;
  }

  /**
   * A target found earlier, read again on the newest frame: a row is looked for in the newest table by its role and
   * name (the nearest such row, when there are several); gone from it, the ref is gone. A point from the grounder stays
   * on the frame it was found on, so the session's stale-target check decides whether it still holds.
   */
  async again(found: Found, signal: AbortSignal): Promise<Found | undefined> {
    if (!found.row) return found;
    const frame = this.deps.frames.latest();
    if (!frame) return undefined;
    if (frame.meta.seq === found.frameSeq) return found;
    const table = await this.table(frame, signal);
    if (!table) return undefined;
    const was = found.row.element;
    const key = roleKey(was.role);
    const name = elementName(was);
    const same = table.rows.filter((r) => roleKey(r.role) === key && elementName(r) === name && r.w > 0 && r.h > 0);
    if (!same.length) return undefined;
    const c = centreOf(was);
    const d = (r: HeyAppuElement): number => { const p = centreOf(r); return Math.hypot(p.x - c.x, p.y - c.y); };
    const row = same.reduce((a, b) => (d(b) < d(a) ? b : a));
    return this.found(frame, table, row, found.via);
  }
}

/** `run` with its own deadline on top of `signal` */
async function within<T>(ms: number, signal: AbortSignal, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(new Error('timed out')), ms);
  const both = AbortSignal.any([signal, ctl.signal]);
  try {
    return await Promise.race([
      run(both),
      new Promise<never>((_, reject) => {
        if (both.aborted) reject(both.reason);
        both.addEventListener('abort', () => reject(both.reason), { once: true });
      }),
    ]);
  } finally { clearTimeout(timer); }
}
