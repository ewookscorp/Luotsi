/**
 * A bot's memory: `MEMORY.md` in its folder, what it keeps across its threads (each thread is its own agent session
 * and starts without the others' conversation). The bot adds to it with `remember` (one dated line each), changes or
 * drops entries with `update_memory` / `forget`, finds entries with `recall`, and the user edits it in the bot editor.
 * A new session's first prompt carries it (`memoryPreface`): whole while it fits `MEMORY_LOAD_MAX` characters, else its
 * top, the entries under a "## Pinned" heading, the ones a search found closest to the thread's first message
 * (`pickMemory`) and the newest, so it works the same for every agent (Claude Code, Codex, …) and editing it never
 * restarts a running session. The file is the only truth: the search index beside it (desktop `memoryIndex.ts`) is
 * rebuilt from it.
 *
 * Pure text in, text out: the Mac does the file I/O (BotsService), the apps show the numbers.
 */
import { MEMORY_LOAD_MAX } from '@appubot/protocol';
import { bytes } from './format';
import { t, tn } from './i18n';

/** How much of the memory a new thread's first prompt carries (characters): the head and the newest lines (the protocol's). */
export { MEMORY_LOAD_MAX };
export const MEMORY_FILE = 'MEMORY.md';
/** The longest single entry `remember` / `update_memory` takes (characters): memories are short facts. */
export const MEMORY_ENTRY_MAX = 500;
/** Of `MEMORY_LOAD_MAX`, at most this much goes to the lines at the top (the title, notes the user pinned there). */
const HEAD_MAX = 2_000;
/** The heading whose entries every new thread gets, however long the memory is (`## Pinned`). */
export const PINNED_HEADING = 'Pinned';
/** When the memory is cut by relevance, this many of its newest entries still come along (what's going on now). */
const NEWEST_KEPT = 8;

const INTRO = 'Durable facts and preferences learned while working with the user.';

/** A fresh memory file (a new bot's, or one cleared in the bot editor). */
export function memoryTemplate(botName: string): string {
  return `# Memory - ${botName}\n\n${INTRO}\n\n`;
}

/** Nothing in it but headings, blank lines and the template's intro line. */
export function memoryIsEmpty(memory: string): boolean {
  return memory.split('\n').every((l) => {
    const t = l.trim();
    return !t || t.startsWith('#') || t === INTRO;
  });
}

/** Lines that hold a fact (`- …`, `* …`, `1. …`), not headings or blank lines. */
const isEntry = (line: string): boolean => /^\s*(?:[-*+]|\d+[.)])\s+\S/.test(line);
const isHeading = (line: string): boolean => /^\s*#/.test(line);
const headingText = (line: string): string => line.replace(/^\s*#+\s*/, '').trim();

/** One fact of the memory: its line number in the file, the line, its words (no bullet, no date) and whether it's pinned. */
export interface MemoryFact { index: number; line: string; text: string; day: string | null; pinned: boolean }

/** The memory's facts in file order; `pinned` for those under a "Pinned" heading (any level, up to the next heading). */
export function memoryFacts(memory: string): MemoryFact[] {
  let pinned = false;
  const out: MemoryFact[] = [];
  memory.split('\n').forEach((line, index) => {
    if (isHeading(line)) { pinned = headingText(line).toLowerCase() === PINNED_HEADING.toLowerCase(); return; }
    if (!isEntry(line)) return;
    const clean = cleanEntry(line);
    const day = /^\[(\d{4}-\d{2}-\d{2})\]/.exec(clean)?.[1] ?? null;
    out.push({ index, line, text: clean.replace(/^\[\d{4}-\d{2}-\d{2}\]\s*/, ''), day, pinned });
  });
  return out;
}

const STOP_WORDS = new Set('a an and are as at be but by can do does for from had has have how i in into is it its me my no not of on or our so than that the their them then there they this to too was we were what when where which who why will with you your'.split(' '));
/** The words a keyword search compares: lower case, letters and digits, no short or common words. */
export function searchWords(s: string): Set<string> {
  return new Set((s.toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}][\p{L}\p{N}@#'.-]*/gu) ?? []).map((w) => w.replace(/[.'-]+$/, '')).filter((w) => w.length > 1 && !STOP_WORDS.has(w)));
}

/**
 * The facts sharing the most words with `query`, best first (newer first on a tie): `recall` while the search model
 * isn't there yet. Facts sharing no word are left out.
 */
export function keywordRecall(memory: string, query: string, limit = 8): MemoryFact[] {
  const q = searchWords(query);
  if (!q.size) return [];
  return memoryFacts(memory)
    .map((f) => { const w = searchWords(f.text); let n = 0; for (const x of q) if (w.has(x)) n++; return { f, n }; })
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || b.f.index - a.f.index)
    .slice(0, limit)
    .map((x) => x.f);
}

/** One line, collapsed whitespace, no leading bullet. */
export function cleanEntry(text: string): string {
  return text.replace(/\s+/g, ' ').trim().replace(/^(?:[-*+]|\d+[.)])\s+/, '').trim();
}

/** What a line says, for spotting repeats: no bullet, no `[date]`, case and punctuation at the ends ignored. */
export function entryKey(line: string): string {
  return cleanEntry(line).replace(/^\[\d{4}-\d{2}-\d{2}\]\s*/, '').toLowerCase().replace(/[\s.!;,]+$/, '').trim();
}

/** A memory entry as `remember` writes it: `- [YYYY-MM-DD] text`. */
export function memoryEntry(text: string, day: string): string {
  return `- [${day}] ${cleanEntry(text)}`;
}

const withNewline = (s: string): string => (s && !s.endsWith('\n') ? `${s}\n` : s);

/** Adds an entry at the end (newest last), unless the memory already says the same thing. */
export function appendMemory(memory: string, text: string, day: string): { memory: string; added: boolean; entry: string } {
  const entry = memoryEntry(text, day);
  const key = entryKey(entry);
  if (memory.split('\n').some((l) => l.trim() && !isHeading(l) && entryKey(l) === key)) return { memory, added: false, entry };
  return { memory: `${withNewline(memory)}${entry}\n`, added: true, entry };
}

const norm = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** The lines (not headings) that contain `find`, ignoring case and runs of spaces. */
export function findInMemory(memory: string, find: string): { index: number; line: string }[] {
  const needle = norm(find);
  if (!needle) return [];
  return memory.split('\n').flatMap((line, index) => (line.trim() && !isHeading(line) && norm(line).includes(needle) ? [{ index, line }] : []));
}

export type MemoryEdit =
  | { ok: true; memory: string; removed: string[]; added?: string }
  | { ok: false; reason: 'none' | 'many'; matches: string[] };

/**
 * Replaces the one line that contains `find` with a new dated entry (`text`), or removes it when `text` is empty.
 * Fails when no line or more than one line matches (the caller says which, so the bot can be more precise).
 */
export function replaceInMemory(memory: string, find: string, text: string, day: string): MemoryEdit {
  const hits = findInMemory(memory, find);
  if (hits.length !== 1) return { ok: false, reason: hits.length ? 'many' : 'none', matches: hits.map((h) => h.line.trim()) };
  const lines = memory.split('\n');
  const hit = hits[0]!;
  const next = cleanEntry(text);
  if (!next) {
    lines.splice(hit.index, 1);
    return { ok: true, memory: lines.join('\n'), removed: [hit.line.trim()] };
  }
  // keep the line's own indent, so an entry nested under another stays there
  const indent = /^\s*/.exec(hit.line)?.[0] ?? '';
  const added = memoryEntry(next, day);
  lines[hit.index] = `${indent}${added}`;
  return { ok: true, memory: lines.join('\n'), removed: [hit.line.trim()], added };
}

/** Removes every line (not headings) that contains `text`. */
export function forgetInMemory(memory: string, text: string): { memory: string; removed: string[] } {
  const hits = findInMemory(memory, text);
  if (!hits.length) return { memory, removed: [] };
  const drop = new Set(hits.map((h) => h.index));
  return { memory: memory.split('\n').filter((_, i) => !drop.has(i)).join('\n'), removed: hits.map((h) => h.line.trim()) };
}

/**
 * The memory cut to `max` characters for a new session: the lines at the top until the first entry (its title and
 * anything the user pinned there, up to a sixth of it) and then as many of the last lines as fit, the newest
 * entries being at the end. `omitted` counts the lines left out in between.
 */
export function capMemory(memory: string, max = MEMORY_LOAD_MAX): { text: string; omitted: number } {
  const text = memory.trim();
  if (text.length <= max) return { text, omitted: 0 };
  const lines = text.split('\n');
  const headMax = Math.min(HEAD_MAX, Math.floor(max / 6));
  const head: string[] = [];
  let used = 0;
  let i = 0;
  for (; i < lines.length && !isEntry(lines[i]!); i++) {
    const cost = lines[i]!.length + 1;
    if (used + cost > headMax) break;
    head.push(lines[i]!);
    used += cost;
  }
  const marker = (n: number) => `[… ${n} older line${n === 1 ? '' : 's'} left out: read_memory shows all of it …]`;
  const room = max - used - marker(lines.length).length - 2;
  const tail: string[] = [];
  let tailUsed = 0;
  for (let j = lines.length - 1; j >= i; j--) {
    const line = lines[j]!.length > room ? `${lines[j]!.slice(0, Math.max(0, room - 2))}…` : lines[j]!;
    const cost = line.length + 1;
    if (tailUsed + cost > room) break;
    tail.unshift(line);
    tailUsed += cost;
  }
  const omitted = lines.length - head.length - tail.length;
  return { text: [...head, marker(omitted), ...tail].join('\n'), omitted };
}

/**
 * The memory cut to `max` characters by relevance: its top (as `capMemory` keeps it), then the entries under the Pinned
 * heading, the ones `relevant` names (line numbers, best first), the newest `NEWEST_KEPT`, and more of `relevant` while
 * there's room, each kept only if it fits. They stay in the file's order, under their headings, with one marker for
 * what was left out. A memory that fits comes back whole, as `capMemory` gives it. `omitted` counts entries left out.
 */
export function pickMemory(memory: string, relevant: number[], max = MEMORY_LOAD_MAX): { text: string; omitted: number } {
  if (memory.trim().length <= max) return capMemory(memory, max);
  const lines = memory.split('\n');
  const facts = memoryFacts(memory);
  const headMax = Math.min(HEAD_MAX, Math.floor(max / 6));
  const head: number[] = [];
  let used = 0;
  // the title and what's under it, up to the first entry or the first heading after the title
  for (let i = 0; i < lines.length && !isEntry(lines[i]!) && !(i > 0 && isHeading(lines[i]!)); i++) {
    const cost = lines[i]!.length + 1;
    if (used + cost > headMax) break;
    head.push(i);
    used += cost;
  }
  const headSet = new Set(head);
  const byIndex = new Map(facts.map((f) => [f.index, f]));
  const marker = (n: number) => `[… ${n} other entr${n === 1 ? 'y' : 'ies'} left out here: recall finds them, read_memory shows all of it …]`;
  let room = max - used - marker(facts.length).length - 2;
  const chosen = new Set<number>();
  const take = (i: number): void => {
    if (chosen.has(i) || headSet.has(i) || !byIndex.has(i)) return;
    const cost = lines[i]!.length + 1;
    if (cost > room) return;
    chosen.add(i);
    room -= cost;
  };
  for (const f of facts) if (f.pinned && room > max / 2) take(f.index);
  const firstRelevant = relevant.slice(0, 12);
  for (const i of firstRelevant) take(i);
  for (const f of facts.slice(-NEWEST_KEPT).reverse()) take(f.index);
  for (const i of relevant.slice(firstRelevant.length)) take(i);
  // the headings the chosen entries sit under (a heading's own cost is small; it comes out of what's left)
  const out: string[] = head.map((i) => lines[i]!);
  const omitted = facts.length - [...chosen].length - facts.filter((f) => headSet.has(f.index)).length;
  if (omitted > 0) out.push(marker(omitted));
  let heading: number | null = null;
  for (let i = 0; i < lines.length; i++) {
    if (headSet.has(i)) continue;
    if (isHeading(lines[i]!)) { heading = i; continue; }
    if (!chosen.has(i)) continue;
    if (heading !== null) { out.push('', lines[heading]!); heading = null; }
    out.push(lines[i]!);
  }
  return { text: out.join('\n').replace(/\n{3,}/g, '\n\n').trim(), omitted: Math.max(0, omitted) };
}

/**
 * What a fresh agent session's first prompt opens with: the bot's memory, so a new thread knows what earlier ones
 * learned. Whole while it fits; longer, cut by relevance to the thread's first message when a search gave `relevant`
 * (`pickMemory`), else to its top and newest lines (`capMemory`). Null when the memory holds nothing yet.
 */
export function memoryPreface(memory: string, o: { botName: string; max?: number; relevant?: number[] }): string | null {
  if (memoryIsEmpty(memory)) return null;
  const { text, omitted } = o.relevant ? pickMemory(memory, o.relevant, o.max) : capMemory(memory, o.max);
  const cut = !omitted ? ''
    : o.relevant ? ` It is long, so only its pinned entries, the ones closest to this thread's first message and the newest are here: ${omitted} other entr${omitted === 1 ? 'y is' : 'ies are'} left out (recall searches them, read_memory shows all of it).`
    : ` It is long, so ${omitted} older line${omitted === 1 ? ' is' : 's are'} left out here (recall searches them, read_memory shows all of it).`;
  return [
    '<memory>',
    `This is ${o.botName}'s memory (MEMORY.md in your folder): what you learned about the user and their work in earlier threads. This thread starts fresh, without those conversations, so rely on it, and look things up with recall when the user mentions something it doesn't show. Keep it current with remember, update_memory and forget.${cut}`,
    '',
    text,
    '</memory>',
  ].join('\n');
}

/**
 * One change a capture turn asks for (the desktop's `renderMemorySavePrompt`): a new fact (`pin`: one every thread
 * must see, under the Pinned heading; `about`: one about the user themselves, for About you), or the related fact
 * numbered `n` in the prompt replaced or dropped.
 */
export type MemoryChange = { kind: 'add'; text: string } | { kind: 'pin'; text: string } | { kind: 'about'; text: string } | { kind: 'replace'; n: number; text: string } | { kind: 'drop'; n: number };

/**
 * The changes in a reply to AppuBot's capture turn: `ADD …`, `PIN …`, `ABOUT …`, `REPLACE n …`, `DROP n` lines (a bullet in
 * front is fine; a plain bulleted line counts as ADD, as replies once were), cleaned, at most `max`, one per
 * numbered fact. None when it said NONE or asked for nothing.
 */
export function parseMemoryChanges(reply: string, max = 8): MemoryChange[] {
  const out: MemoryChange[] = [];
  const numbered = new Set<number>();
  const fits = (t: string) => !!t && t.length <= MEMORY_ENTRY_MAX && !/^none\.?$/i.test(t);
  for (const raw of reply.split('\n')) {
    const line = raw.trim().replace(/^(?:[-*+]|\d+[.)])\s+/, '').replace(/\*\*/g, '').trim();
    let m: RegExpExecArray | null;
    let change: MemoryChange | null = null;
    if ((m = /^(ADD|PIN|ABOUT)\b\s*[:\-–—]?\s*(.+)$/i.exec(line))) change = { kind: m[1]!.toLowerCase() as 'add' | 'pin' | 'about', text: cleanEntry(m[2]!) };
    else if ((m = /^REPLACE\s*#?(\d+)\b\s*[:\-–—]?\s*(.+)$/i.exec(line))) change = { kind: 'replace', n: Number(m[1]), text: cleanEntry(m[2]!) };
    else if ((m = /^DROP\s*#?(\d+)\b/i.exec(line))) change = { kind: 'drop', n: Number(m[1]) };
    else if (isEntry(raw)) change = { kind: 'add', text: cleanEntry(raw) };
    if (!change || ('text' in change && !fits(change.text))) continue;
    if ('n' in change) { if (numbered.has(change.n)) continue; numbered.add(change.n); }
    out.push(change);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * The facts a capture turn is shown, in file order: all of them while there are at most `max`, else the ones
 * `relevant` names (line numbers, best first) and the newest to make up `max`.
 */
export function relatedFacts(memory: string, relevant: readonly number[], max = 12): MemoryFact[] {
  const facts = memoryFacts(memory);
  if (facts.length <= max) return facts;
  const byIndex = new Map(facts.map((f) => [f.index, f]));
  const chosen = new Set<number>();
  for (const i of relevant) { if (chosen.size >= max - 3) break; if (byIndex.has(i)) chosen.add(i); }
  for (let j = facts.length - 1; j >= 0 && chosen.size < max; j--) chosen.add(facts[j]!.index);
  for (const i of relevant) { if (chosen.size >= max) break; if (byIndex.has(i)) chosen.add(i); }
  return facts.filter((f) => chosen.has(f.index));
}

/** What a capture changed, line by line (kept in the bot's memory history): a line added, a line replaced, a line dropped. */
export type MemoryOp = { kind: 'add'; line: string } | { kind: 'replace'; old: string; line: string } | { kind: 'drop'; old: string };

/** Adds an entry under the Pinned heading, making that section above the other entries if there is none yet. */
function pinEntry(lines: string[], entry: string): void {
  const h = lines.findIndex((l) => isHeading(l) && headingText(l).toLowerCase() === PINNED_HEADING.toLowerCase());
  if (h >= 0) {
    let at = h + 1;
    for (let i = h + 1; i < lines.length && !isHeading(lines[i]!); i++) if (isEntry(lines[i]!)) at = i + 1;
    if (at === h + 1 && lines[at]?.trim() === '') at++;
    lines.splice(at, 0, entry);
    return;
  }
  let at = 1;
  while (at < lines.length && !isEntry(lines[at]!) && !isHeading(lines[at]!)) at++;
  // entries straight under the title would land in the new section: they get a heading of their own
  const block = ['## Pinned', '', entry, '', ...(isEntry(lines[at] ?? '') ? ['## Facts', ''] : [])];
  if (at > 0 && lines[at - 1]!.trim() !== '') block.unshift('');
  lines.splice(at, 0, ...block);
}

/**
 * Makes a capture turn's changes to the memory: new facts at the end (pinned ones under the Pinned heading), and the
 * `related` facts it numbered replaced or dropped where they still stand (a line changed since is left alone).
 * Repeats of what the memory says already are skipped, and so are `about` changes (About you is its own file:
 * `appendMemory` adds them there). `ops` lists what changed.
 */
export function applyMemoryChanges(memory: string, changes: readonly MemoryChange[], related: readonly MemoryFact[], day: string): { memory: string; ops: MemoryOp[] } {
  const lines = memory.split('\n');
  const ops: MemoryOp[] = [];
  const has = (text: string) => { const k = entryKey(text); return lines.some((l) => isEntry(l) && entryKey(l) === k); };
  for (const c of changes) {
    if (c.kind === 'about') continue;
    if (c.kind === 'add' || c.kind === 'pin') {
      if (has(c.text)) continue;
      const entry = memoryEntry(c.text, day);
      if (c.kind === 'pin') pinEntry(lines, entry);
      else {
        if (lines.length && lines[lines.length - 1] === '') lines.splice(lines.length - 1, 0, entry);
        else lines.push(entry, '');
      }
      ops.push({ kind: 'add', line: entry });
      continue;
    }
    const fact = related[c.n - 1];
    const i = fact ? lines.indexOf(fact.line) : -1;
    if (i < 0) continue;
    if (c.kind === 'drop') { lines.splice(i, 1); ops.push({ kind: 'drop', old: fact!.line }); continue; }
    if (entryKey(c.text) === entryKey(fact!.line)) continue;
    const line = `${/^\s*/.exec(fact!.line)![0]}${memoryEntry(c.text, day)}`;
    lines[i] = line;
    ops.push({ kind: 'replace', old: fact!.line, line });
  }
  return { memory: lines.join('\n'), ops };
}

/** What the bot editors and memory panels say about a bot's memory: its facts, its size, whether it all loads. */
export interface MemoryStats {
  empty: boolean;
  /** bullet lines (`- …`, `* …`, `1. …`): one fact each */
  entries: number;
  size: string;
  /** longer than a new thread's first prompt carries: only the part closest to the thread's first message loads */
  overCap: boolean;
}

export function memoryStats(memory: string): MemoryStats {
  return {
    empty: memoryIsEmpty(memory),
    entries: memory.split('\n').filter((l) => /^\s*(?:[-*+]|\d+[.)])\s+\S/.test(l)).length,
    size: bytes(new TextEncoder().encode(memory).length),
    overCap: memory.trim().length > MEMORY_LOAD_MAX,
  };
}

/** "12 KB", for the cap note */
export const MEMORY_CAP_LABEL = `${Math.round(MEMORY_LOAD_MAX / 1000)} KB`;

/** "3 entries · 1.2 KB", with the cap note once the memory is longer than a new chat loads */
export function memoryStatsLine(st: MemoryStats): string {
  if (st.empty) return '';
  const line = `${tn('shared.memory.entries', st.entries)} · ${st.size}`;
  return st.overCap ? `${line} · ${t('shared.memory.overCap', { size: MEMORY_CAP_LABEL })}` : line;
}

/** About you: one file for every bot (beside their folders), what they know about the user themselves. */
export const ABOUT_FILE = 'ABOUT-YOU.md';
/** How much of it a new thread's first prompt carries (characters); it is meant to stay short. */
export const ABOUT_MAX = 3_000;
const ABOUT_INTRO = 'What every bot knows about you. Bots add what they learn; edit it any time.';

/** A fresh About you file. */
export function aboutTemplate(): string {
  return `# About you\n\n${ABOUT_INTRO}\n\n`;
}

/** Nothing in it but headings, blank lines and the template's intro line. */
export function aboutIsEmpty(about: string): boolean {
  return about.split('\n').every((l) => { const t = l.trim(); return !t || t.startsWith('#') || t === ABOUT_INTRO; });
}

/** What a fresh agent session's first prompt opens with, before the bot's memory: About you, cut to `ABOUT_MAX`. */
export function aboutPreface(about: string): string | null {
  if (aboutIsEmpty(about)) return null;
  return ['<about-you>', 'About the user, for every one of their bots (ABOUT-YOU.md, which they edit in Settings).', '', capMemory(about, ABOUT_MAX).text, '</about-you>'].join('\n');
}

/** A change a clean-up turn made to the memory on its own: several lines that say the same thing (or an older and a newer version of it) become one, or a line a newer one replaced goes. */
export interface MemoryTidy { kind: 'merge' | 'drop'; lines: string[]; text?: string }

/** The label of the `i`th group in a clean-up prompt: A, B, … Z, then AA, AB, … */
export function groupLabel(i: number): string {
  return i < 26 ? String.fromCharCode(65 + i) : groupLabel(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26));
}

/**
 * What a reply to AppuBot's clean-up turn proposes for the `groups` it was shown (A1, A2, … B1, …): `MERGE A: <fact>`
 * (all of group A becomes that one line), `DROP A2` (that line goes), `KEEP A` (nothing). One proposal per group at
 * most for MERGE, which wins over DROPs in the same group. A DROP stands only while a fact that stays in its group is at
 * least as new (a newer fact replaced it), and never takes the whole group. A pinned fact is never merged or dropped.
 */
export function parseCleanup(reply: string, groups: readonly (readonly MemoryFact[])[]): MemoryTidy[] {
  const labels = new Map(groups.map((g, i) => [groupLabel(i), g]));
  const merged = new Map<string, MemoryTidy>();
  const dropped = new Map<string, MemoryTidy[]>();
  for (const raw of reply.split('\n')) {
    const line = raw.trim().replace(/^(?:[-*+]|\d+[.)])\s+/, '').replace(/\*\*/g, '').trim();
    let m: RegExpExecArray | null;
    if ((m = /^MERGE\s+([A-Z]+)\b\s*[:\-–—]?\s*(.+)$/i.exec(line))) {
      const label = m[1]!.toUpperCase();
      const g = labels.get(label);
      const text = cleanEntry(m[2]!);
      if (g && text && text.length <= MEMORY_ENTRY_MAX && !merged.has(label) && !g.some((f) => f.pinned)) merged.set(label, { kind: 'merge', lines: g.map((f) => f.line), text });
    } else if ((m = /^DROP\s+([A-Z]+)(\d+)\b/i.exec(line))) {
      const label = m[1]!.toUpperCase();
      const g = labels.get(label);
      const f = g?.[Number(m[2]) - 1];
      if (!g || !f || f.pinned) continue;
      const list = dropped.get(label) ?? [];
      const gone = new Set([...list.map((d) => d.lines[0]), f.line]);
      const newer = g.some((o) => !gone.has(o.line) && (o.day ?? '') >= (f.day ?? ''));
      // never a whole group (that's a merge, or nothing), and only when a newer fact stays
      if (!list.some((d) => d.lines[0] === f.line) && newer) dropped.set(label, [...list, { kind: 'drop', lines: [f.line] }]);
    }
  }
  return [...labels.keys()].flatMap((label) => (merged.has(label) ? [merged.get(label)!] : dropped.get(label) ?? []));
}

/** The memory with a clean-up change made, or null when its lines aren't all there any more (edited since) or one is pinned now. */
export function applyTidy(memory: string, s: MemoryTidy, day: string): string | null {
  const lines = memory.split('\n');
  const at = s.lines.map((l) => lines.indexOf(l));
  if (!s.lines.length || at.some((i) => i < 0)) return null;
  const pinned = new Set(memoryFacts(memory).filter((f) => f.pinned).map((f) => f.index));
  if (at.some((i) => pinned.has(i))) return null;
  const gone = new Set(at);
  if (s.kind === 'merge') {
    if (!s.text) return null;
    gone.delete(at[0]!);
    lines[at[0]!] = `${/^\s*/.exec(s.lines[0]!)![0]}${memoryEntry(s.text, day)}`;
  }
  return lines.filter((_, i) => !gone.has(i)).join('\n');
}

/**
 * The chat line older versions added after a clean-up ("Appu has 1 suggestion to tidy its memory: …"), in every
 * language it was written in. Memory works quietly now: these lines, and the ones that said what a capture saved
 * (a system part with `memory`), are taken out of the chats they were left in.
 */
const OLD_TIDY_LINES = [
  '{name} has {count} suggestion to tidy its memory: they\'re in its Memory tab',
  '{name} has {count} suggestions to tidy its memory: they\'re in its Memory tab',
  'لدى {name} {count} اقتراح لترتيب ذاكرته: في تبويب الذاكرة',
  'لدى {name} اقتراح واحد لترتيب ذاكرته: في تبويب الذاكرة',
  'لدى {name} اقتراحان لترتيب ذاكرته: في تبويب الذاكرة',
  'لدى {name} {count} اقتراحات لترتيب ذاكرته: في تبويب الذاكرة',
  'لدى {name} {count} اقتراحًا لترتيب ذاكرته: في تبويب الذاكرة',
  '{name}-এর মেমরি গুছিয়ে রাখার {count}টি পরামর্শ আছে: মেমরি ট্যাবে',
  '{name} hat {count} Vorschlag, sein Gedächtnis aufzuräumen: Er steht im Gedächtnis-Tab',
  '{name} hat {count} Vorschläge, sein Gedächtnis aufzuräumen: Sie stehen im Gedächtnis-Tab',
  '{name} tiene {count} sugerencia para ordenar su memoria: está en su pestaña Memoria',
  '{name} tiene {count} sugerencias para ordenar su memoria: están en su pestaña Memoria',
  '{name} a {count} suggestion pour ranger sa mémoire : elle est dans son onglet Mémoire',
  '{name} a {count} suggestions pour ranger sa mémoire : elles sont dans son onglet Mémoire',
  '{name} के पास अपनी मेमोरी व्यवस्थित करने का {count} सुझाव है: यह मेमोरी टैब में है',
  '{name} के पास अपनी मेमोरी व्यवस्थित करने के {count} सुझाव हैं: ये मेमोरी टैब में हैं',
  '{name} punya {count} saran untuk merapikan memorinya: ada di tab Memori',
  '{name} ha {count} suggerimento per riordinare la memoria: è nella scheda Memoria',
  '{name} ha {count} suggerimenti per riordinare la memoria: sono nella scheda Memoria',
  '{name} にはメモリ整理の提案が {count} 件あります: メモリタブにあります',
  '{name}에게 메모리 정리 제안이 {count}개 있습니다: 메모리 탭에 있습니다',
  '{name} heeft {count} suggestie om zijn geheugen op te ruimen: die staat op het tabblad Geheugen',
  '{name} heeft {count} suggesties om zijn geheugen op te ruimen: die staan op het tabblad Geheugen',
  '{name} ma {count} sugestię uporządkowania pamięci: jest w karcie Pamięć',
  '{name} ma {count} sugestie uporządkowania pamięci: są w karcie Pamięć',
  '{name} ma {count} sugestii uporządkowania pamięci: są w karcie Pamięć',
  '{name} tem {count} sugestão para organizar a memória: está na aba Memória dele',
  '{name} tem {count} sugestões para organizar a memória: estão na aba Memória dele',
  'У {name} есть {count} предложение по наведению порядка в памяти: оно на вкладке «Память»',
  'У {name} есть {count} предложения по наведению порядка в памяти: они на вкладке «Память»',
  'У {name} есть {count} предложений по наведению порядка в памяти: они на вкладке «Память»',
  '{name} มีคำแนะนำ {count} รายการเพื่อจัดระเบียบความจำ: อยู่ในแท็บความจำ',
  '{name} hafızasını düzenlemek için {count} öneriye sahip: Hafıza sekmesinde',
  'У {name} є {count} пропозиція щодо впорядкування пам’яті: вона на вкладці «Пам’ять»',
  'У {name} є {count} пропозиції щодо впорядкування пам’яті: вони на вкладці «Пам’ять»',
  'У {name} є {count} пропозицій щодо впорядкування пам’яті: вони на вкладці «Пам’ять»',
  '{name} có {count} gợi ý để sắp xếp bộ nhớ: ở thẻ Bộ nhớ',
  '{name} 有 {count} 条整理记忆的建议：在“记忆”标签页中',
];
const OLD_TIDY = OLD_TIDY_LINES.map((l) => new RegExp(`^${l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\{(name|count)\\\}/g, '.+')}$`, 'u'));

/** A line about the memory that older versions put in a chat (what a capture saved, a clean-up's suggestions). */
export function isMemoryNoticePart(part: { type: string; text?: string; memory?: unknown }): boolean {
  if (part.type !== 'system') return false;
  if (part.memory) return true;
  const text = part.text?.trim() ?? '';
  return OLD_TIDY.some((re) => re.test(text));
}

/** A message that holds nothing but such lines: the chats leave it out. */
export function isMemoryNotice(msg: { parts: readonly { type: string; text?: string; memory?: unknown }[] }): boolean {
  return msg.parts.length > 0 && msg.parts.every(isMemoryNoticePart);
}
