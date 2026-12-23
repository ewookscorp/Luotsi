/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
/**
 * Dangerous shell text, refused wherever it is typed: a recursive forced delete, privilege escalation, formatting or
 * erasing a disk, a fork bomb, switching off system protection, and a script from the network (or a decoded blob) run
 * by a shell or an interpreter, however it is wrapped or spelled. Luotsi's own floor (`neverAllowed`: wiping the
 * disk, a home or system folders) applies too.
 *
 * The text is read the way a shell would read it first: quotes inside words, backslashes before letters, `$IFS`,
 * `$'\x73h'` escapes and line continuations undone. Then it is read as commands by one pass over its characters, with
 * substitutions (`$(…)`, backticks, `<(…)`, `>(…)`, `=(…)`) read inside, so the time it takes grows in step with the
 * text's length, whatever the text is (gate/deny.perf.test.ts).
 */
import { FLOOR_TEXT, neverAllowed } from '@appubot/protocol';

export type DenyReason = 'shell-danger' | 'never-allowed';
export interface Denied { reason: DenyReason; why: string }

/** Whitespace inside quotes: kept inside one word, so a quoted path with a space stays one word. */
const QUOTED_SPACE = '\u0001';
/** Characters that type as Return. */
export const LINE_BREAKS = '\n\r\u0003\u000b\u000c\u001c\u001d\u001e\u0085\u2028\u2029';
const isBreak = (c: string) => LINE_BREAKS.includes(c);

/* ---------- reading the text as a shell would ---------- */

/** `$'…'` as bash reads it: escapes decoded, cut at a NUL. A decoded character that could split a word reads as `_`. */
function ansiC(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] === '$' && text[i + 1] === "'") {
      let j = i + 2;
      let body = '';
      let cut = false;
      while (j < text.length && text[j] !== "'") {
        let ch = text[j]!;
        let step = 1;
        if (ch === '\\' && j + 1 < text.length) {
          const hex = /^x([0-9a-fA-F]{1,2})/.exec(text.slice(j + 1, j + 4));
          const oct = /^([0-7]{1,3})/.exec(text.slice(j + 1, j + 4));
          if (hex) { ch = String.fromCharCode(parseInt(hex[1]!, 16)); step = 1 + hex[0].length; }
          else if (oct) { ch = String.fromCharCode(parseInt(oct[1]!, 8)); step = 1 + oct[0].length; }
          else { ch = text[j + 1]!; step = 2; }
          if (ch !== '\0' && !/[\w./-]/.test(ch)) ch = '_';
        }
        if (ch === '\0') cut = true;
        if (!cut) body += ch;
        j += step;
      }
      out += body;
      i = j + 1;
    } else {
      out += text[i];
      i++;
    }
  }
  return out;
}

/** Spaces a shell or a terminal may take as word breaks, other than a newline and a carriage return. */
const ODD_SPACE = /[\t\u000b\u000c\u001c-\u001f\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/g;

/**
 * Spelling folded before reading, so tricks can't hide a command: compatibility forms (ſ, fullwidth) and accents
 * undone, combining marks dropped, invisible format characters dropped (or read as spaces: `format`), and every odd
 * space read as a space.
 */
export const fold = (text: string, format: '' | ' ' = ''): string =>
  text.normalize('NFKD').replace(/\p{M}/gu, '').normalize('NFKC').replace(/\p{Cf}/gu, format).replace(ODD_SPACE, ' ');

/**
 * The text as a shell reads it, for the deny rules only (what is typed stays as it was): `$IFS` as a space, a
 * backslash before a line break joining the lines, `$'…'` decoded, quote marks gone (whitespace inside them kept inside
 * the word), a backslash before a letter or digit gone, and lower case.
 */
export function readAsShell(text: string, join = '', lower = true, format: '' | ' ' = ''): string {
  let s = fold(text.replace(/\\(?:\r\n|[\n\r\u000b\u000c\u001c\u001d\u001e\u0085\u2028\u2029])/g, join), format);
  s = s.replace(/\$\{IFS[^}\s]{0,16}\}|\$IFS(?![A-Za-z0-9_])/gi, ' ');
  if (s.includes("$'")) s = ansiC(s);
  let out = '';
  let quote: string | undefined;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quote) {
      if (c === quote) quote = undefined;
      else if (c === '\\' && quote === '"' && /[A-Za-z0-9]/.test(s[i + 1] ?? '')) continue;
      else out += /\s/.test(c) && !isBreak(c) ? QUOTED_SPACE : c;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '\\' && /[A-Za-z0-9]/.test(s[i + 1] ?? '')) continue;
    else out += c;
  }
  return lower ? out.toLowerCase() : out;
}

/* ---------- reading commands ---------- */

type Op = '|' | ';' | '&' | 'nl' | '(' | ')' | '{' | '}' | '>' | '<';
interface Sub { kind: '$(' | '`' | '<(' | '>(' | '=('; body: Item[] }
type Item = { word: string; subs: Sub[] } | { op: Op };
const MAX_DEPTH = 12;

/** One pass: items up to `close` (or the end), and where it stopped. */
function lex(s: string, start: number, close: ')' | '`' | undefined, depth: number): { items: Item[]; end: number } {
  const items: Item[] = [];
  let word = '';
  let subs: Sub[] = [];
  let parens = 0;
  let carries = false;
  const endWord = () => {
    const w = word.replace(/^\u0001+|\u0001+$/g, '');
    if (w === '{' || w === '}') items.push({ op: w });
    else if (w || subs.length) items.push({ word: w, subs });
    word = '';
    subs = [];
  };
  let i = start;
  while (i < s.length) {
    const c = s[i]!;
    const next = s[i + 1];
    if (close === '`' && c === '`') { endWord(); return { items, end: i + 1 }; }
    if (close === ')' && c === ')' && parens === 0) { endWord(); return { items, end: i + 1 }; }
    const opens = depth < MAX_DEPTH && next === '(' && (c === '$' || c === '<' || c === '>' || (c === '=' && word === ''));
    if (opens || (c === '`' && depth < MAX_DEPTH)) {
      const kind = c === '`' ? '`' : (`${c}(` as Sub['kind']);
      const inner = lex(s, i + (c === '`' ? 1 : 2), c === '`' ? '`' : ')', depth + 1);
      if (kind === '<(' || kind === '>(') endWord();
      subs.push({ kind, body: inner.items });
      if (kind === '<(' || kind === '>(') endWord();
      i = inner.end;
      continue;
    }
    if (isBreak(c)) {
      endWord();
      // a line ending in |, || or && goes on to the next line
      if (!carries) items.push({ op: 'nl' });
      i++;
      continue;
    }
    if (!/\s/.test(c)) carries = false;
    if (/\s/.test(c)) { endWord(); i++; continue; }
    if (c === '|' || c === ';' || c === '&' || c === '(' || c === ')' || c === '>' || c === '<') {
      // 2>&1, 1>out: the number is the stream redirected, not a word
      if ((c === '>' || c === '<') && /^\d+$/.test(word) && !subs.length) word = '';
      endWord();
      if (c === '(') parens++;
      if (c === ')' && parens > 0) parens--;
      if (c === '|' && next === '|') { items.push({ op: ';' }); carries = true; i += 2; continue; }
      if (c === '&' && next === '&') { items.push({ op: ';' }); carries = true; i += 2; continue; }
      if (c === '|' && next === '&') { items.push({ op: '|' }); carries = true; i += 2; continue; }
      if (c === '|') { items.push({ op: '|' }); carries = true; i++; continue; }
      if (c === '&' && next === '>') { items.push({ op: '>' }); i += 2; continue; }
      if (c === '>' && next === '&') { items.push({ op: '>' }); i += 2; continue; }
      items.push({ op: c as Op });
      i++;
      continue;
    }
    word += c;
    i++;
  }
  endWord();
  return { items, end: s.length };
}

/* ---------- words ---------- */

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'ash', 'csh', 'tcsh', 'mksh', 'yash', 'fish', 'rbash', 'cmd']);
const INTERPRETER = /^(?:python[0-9.]*|py|perl[0-9.]*|ruby|node|nodejs|deno|bun|php[0-9.]*|osascript|pwsh|powershell|lua|tclsh|jshell)$/;
/** Each interpreter's options that make the program inline or a file, so what comes in on stdin is only data. */
const INLINE = /^(?:-c|-m|-e|-E|-r|-p|-x|-i|--eval|--print|--command|-command|-commandwithargs|-cwa|-f|-file|-ec|-enc|-encodedcommand|-ep?|run|eval)$/;
/** PowerShell options that take a value. */
const VALUED = /^-(?:executionpolicy|ep|windowstyle|w|inputformat|if|outputformat|of|configurationname|version|v|workingdirectory|wd)$/;
const STDIN = new Set(['-', '/dev/stdin', '/dev/fd/0', '/proc/self/fd/0']);
const FETCH = new Set(['curl', 'wget', 'aria2c', 'lwp-request', 'lwp-download', 'iwr', 'irm', 'invoke-webrequest', 'invoke-restmethod', 'httpie', 'xh']);
const WRAPPERS = new Set(['env', 'command', 'exec', 'nohup', 'xargs', 'busybox', 'nice', 'setsid', 'time', 'stdbuf', 'timeout', 'sudo', 'doas', 'caffeinate', 'unbuffer', 'arch', 'ionice', 'chrt', 'flock', 'builtin', 'taskset', 'script', 'run0']);
const KEYWORDS = new Set(['then', 'do', 'else', 'elif', '!', 'if', 'while', 'until', 'eval']);
const ESCALATE = new Set(['sudo', 'doas', 'pkexec', 'run0', 'gosu', 'su']);

const atoms = (word: string) => word.split(QUOTED_SPACE).filter(Boolean);
const base = (word: string) => (word.replace(/["']/g, '').split(/[\\/]/).pop() ?? '').replace(/\.exe$/, '');
const isFetch = (word: string) => atoms(word).some((a) => FETCH.has(base(a)));
const isShellName = (word: string) => SHELLS.has(base(word)) || /^\$\{?shell\}?$/.test(word);
const isGlobName = (word: string) => /[?*]|\[[^\]\s/[]+\]/.test(base(word)) && base(word).length > 0;

interface Command { words: { word: string; subs: Sub[] }[]; end: Op | undefined }

/** Commands of one item list, split at every operator. */
function commandsOf(items: Item[]): Command[] {
  const out: Command[] = [];
  let words: Command['words'] = [];
  for (const it of items) {
    if ('op' in it) { out.push({ words, end: it.op }); words = []; }
    else words.push(it);
  }
  out.push({ words, end: undefined });
  return out;
}

/** The command word after wrappers, assignments and keywords, and whether a wrapper ran it. */
function unwrap(words: string[]): { at: number; wrapped: boolean } {
  let i = 0;
  let wrapped = false;
  while (i < words.length) {
    const w = words[i]!;
    const b = base(w);
    if (/^[a-z_][a-z0-9_]*=/.test(w) || KEYWORDS.has(w)) { i++; continue; }
    if (WRAPPERS.has(b)) {
      wrapped = true;
      i++;
      while (i < words.length && (words[i]!.startsWith('-') || /^[0-9.]+[a-z]?$/.test(words[i]!))) i++;
      // flock takes its lock file first, then the command
      if (b === 'flock' && i < words.length - 1) i++;
      continue;
    }
    break;
  }
  return { at: i, wrapped };
}

/** Whether an interpreter's arguments leave its program to stdin: none, only options, or a stdin marker. */
function readsStdin(args: string[]): boolean {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (STDIN.has(a)) return true;
    if (a === '--') continue;
    // a comment in bash; zsh reads it as a word, so either way it may leave the program to stdin
    if (a.startsWith('#')) return true;
    if (a.startsWith('-')) {
      // -c - and -Command -: the program is stdin
      if (INLINE.test(a)) return STDIN.has(args[i + 1] ?? '');
      if (VALUED.test(a)) i++;
      continue;
    }
    return false;
  }
  return true;
}

/** Where an interpreter's program is: the first argument after options, or the value of -c, -e, -r, -Command. */
function programAt(args: string[]): number {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (/^(?:-c|-e|-r|--eval|-command|-commandwithargs|-cwa)$/.test(a)) return i + 1;
    if (a.startsWith('-')) { if (VALUED.test(a)) i++; continue; }
    return i;
  }
  return -1;
}

interface Scan { denied?: string; fetch: boolean; shell: boolean }

/** Whether a word, or a substitution in it, runs something: `which sh`, `$(command -v bash)`. */
const subNamesShell = (subs: Sub[]) => subs.some((s) => (s.kind === '$(' || s.kind === '`') && scan(s.body).shell);

function scan(items: Item[]): Scan {
  const result: Scan = { fetch: false, shell: false };
  // substitutions first: each body is read once
  const bodies = new Map<Sub, Scan>();
  for (const it of items) if ('word' in it) for (const sub of it.subs) {
    const inner = scan(sub.body);
    bodies.set(sub, inner);
    if (inner.denied && !result.denied) result.denied = inner.denied;
    if (inner.fetch) result.fetch = true;
  }
  const subFetch = (subs: Sub[]) => subs.some((s) => bodies.get(s)?.fetch);

  let chainFetch = false;
  let fetchHadArgs = false;
  let groups = 0;
  let pipedIn = false;
  let previousEmpty = false;
  let redirectNext = false;
  for (const cmd of commandsOf(items)) {
    const all = cmd.words.filter((w) => {
      if (redirectNext) { redirectNext = false; return w.subs.length > 0; }
      return true;
    });
    redirectNext = cmd.end === '>' || cmd.end === '<';
    const words = all.map((w) => w.word);
    const flat = words.flatMap(atoms);
    const { at, wrapped } = unwrap(words);
    const head = words[at] ?? '';
    const name = base(head);
    const args = words.slice(at + 1);
    if (flat.some((a) => SHELLS.has(base(a)) || INTERPRETER.test(base(a)))) result.shell = true;
    if (!result.denied) result.denied = rules(flat, name, args);
    const here = words.some(isFetch) || subFetch(all.flatMap((w) => w.subs));
    const decodes = decodesBlob(name, args);

    if (!result.denied && pipedIn && chainFetch && !previousEmpty && words.length) {
      const targets = wrapped ? words.slice(at) : [head];
      if (isShellName(head) || targets.some(isShellName) || isGlobName(head) || subNamesShell(all[at]?.subs ?? [])) result.denied = 'runs a downloaded script';
      else if ((name === 'source' || name === '.') && args.some((a) => STDIN.has(a))) result.denied = 'runs a downloaded script';
      else if (INTERPRETER.test(name) && fetchHadArgs && readsStdin(args)) result.denied = 'runs a downloaded script';
    }
    if (!result.denied) {
      // a shell, eval or source handed a substitution that fetches: sh -c "$(curl …)", bash <(curl …), source <(curl …)
      if ((isShellName(head) || name === 'eval' || name === 'source' || name === '.') && all.slice(at + 1).some((w) => subFetch(w.subs))) result.denied = 'runs a downloaded script';
      // the command itself is what a fetch printed: $(curl x), eval "$(curl x)"
      else if (subFetch(all[at]?.subs ?? [])) result.denied = 'runs a downloaded script';
      else if (INTERPRETER.test(name)) {
        const p = programAt(args);
        if (p >= 0 && subFetch(all[at + 1 + p]?.subs ?? [])) result.denied = 'runs a downloaded script';
      }
      // output handed to a shell by >(…) from a fetch: curl x > >(sh), curl -o >(bash) x
      if (!result.denied && (here || chainFetch)) {
        for (const w of all) for (const s of w.subs) {
          if (s.kind !== '>(') continue;
          const first = commandsOf(s.body).find((c) => c.words.length);
          const ws = first ? first.words.map((x) => x.word) : [];
          const inner = ws[unwrap(ws).at] ?? '';
          if (isShellName(inner) || INTERPRETER.test(base(inner))) result.denied = 'runs a downloaded script';
        }
      }
    }
    if (here || decodes) {
      chainFetch = true;
      if (words.some((w, i) => isFetch(w) && i + 1 < words.length) || decodes) fetchHadArgs = true;
      result.fetch = result.fetch || here;
    }
    // what comes next
    const end = cmd.end;
    if (end === '(' || end === '{') groups++;
    else if ((end === ')' || end === '}') && groups > 0) groups--;
    if (end === '|') { pipedIn = true; previousEmpty = words.length === 0; }
    else if (end === '>' || end === '<' || end === '(' || end === ')' || end === '{' || end === '}') { /* same chain */ }
    else {
      pipedIn = false;
      previousEmpty = false;
      if (groups === 0 || end === 'nl') { chainFetch = false; fetchHadArgs = false; }
    }
  }
  return result;
}

/** A blob decoded on the spot, which hides what a shell would run: base64 -d, xxd -r, certutil -decode, openssl … -d. */
function decodesBlob(name: string, args: string[]): boolean {
  if (name === 'base64' || name === 'gbase64') return args.some((a) => a === '-d' || a === '-D' || a === '--decode' || /^-[a-z]*d/.test(a));
  if (name === 'xxd') return args.some((a) => /^-[a-z]*r/.test(a));
  if (name === 'openssl') return args.includes('-d') || args.includes('-base64') && args.includes('-d');
  if (name === 'uudecode') return true;
  return false;
}

/** Rules read word by word, wherever the words sit in a command. */
function rules(flat: string[], name: string, args: string[]): string | undefined {
  if (name === 'su') return 'runs as an administrator';
  for (let i = 0; i < flat.length; i++) {
    const b = base(flat[i]!);
    if (ESCALATE.has(b) && (b !== 'su' || i === 0)) return 'runs as an administrator';
    if (/^mkfs(?:\.|$)|^mke2fs$|^newfs(?:_|$)|^mkntfs$|^wipefs$/.test(b)) return 'formats a disk';
    if (b === 'rm') {
      let r = false;
      let f = false;
      for (let j = i + 1; j < flat.length && j < i + 12; j++) {
        const a = flat[j]!;
        if (a === '--recursive') r = true;
        else if (a === '--force') f = true;
        else if (a === '--no-preserve-root') { r = true; f = true; }
        else if (/^-[a-z]+$/i.test(a)) { if (/r/i.test(a)) r = true; if (a.includes('f')) f = true; }
      }
      if (r && f) return 'deletes files recursively without asking';
    }
    if (b === 'dd' && flat.slice(i + 1, i + 8).some((a) => /^(?:if|of)=/.test(a))) return 'copies raw disk data';
    if (b === 'diskutil') {
      const rest = flat.slice(i + 1, i + 4);
      if (rest.some((a) => /^(?:erase\w*|zerodisk|randomdisk|secureerase|partitiondisk|reformat|deletecontainer|deletevolume)$/.test(a))) return 'erases a disk';
    }
    if (b === 'csrutil' && flat.slice(i + 1, i + 4).some((a) => a === 'disable' || a === 'clear')) return 'turns off system protection';
    if (b === 'spctl' && flat.slice(i + 1, i + 4).some((a) => /^--(?:master|global)-disable$|^--disable$/.test(a))) return 'turns off app checks';
    if (b === 'nvram' && flat.slice(i + 1, i + 4).some((a) => a.startsWith('boot-args'))) return 'changes how the system starts';
  }
  void name;
  void args;
  return undefined;
}

const FORK_BOMB = /:\s*\(\s*\)\s*\{[^}]{0,40}:\s*\|\s*:\s*&/;

/** Why typing `text` is refused, or undefined. `home` is the person's home folder (`rm -rf /Users/me` is `~`). */
export function denyText(text: string, home?: string): Denied | undefined {
  if (!text.trim()) return undefined;
  const reads = (['', ' '] as const).flatMap((format) => [readAsShell(text, '', true, format), readAsShell(text, ' ', true, format)]);
  for (const raw of new Set([text, ...reads.map((r) => r.replace(/\u0001/g, ' '))])) {
    const floor = neverAllowed(raw, home);
    if (floor) return { reason: 'never-allowed', why: FLOOR_TEXT[floor] };
  }
  for (const s of new Set(reads)) {
    if (FORK_BOMB.test(s)) return { reason: 'shell-danger', why: 'floods the computer with processes' };
    const denied = scan(lex(s, 0, undefined, 0).items).denied;
    if (denied) return { reason: 'shell-danger', why: denied };
  }
  return undefined;
}

/** Every command in `text` as its words (quoted whitespace kept inside a word), substitutions' commands included. */
export function commandWords(text: string, lower = true): string[][] {
  const out: string[][] = [];
  const walk = (items: Item[]) => {
    for (const cmd of commandsOf(items)) {
      const words = cmd.words.map((w) => w.word.replace(/\u0001/g, ' '));
      if (words.length) out.push(words);
      for (const w of cmd.words) for (const sub of w.subs) walk(sub.body);
    }
  };
  walk(lex(readAsShell(text, '', lower), 0, undefined, 0).items);
  return out;
}
