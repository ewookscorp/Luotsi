/**
 * Windows' own dangerous text, read from the raw text (a backslash is a path there, not an escape): destructive cmd and
 * PowerShell commands where a command starts, encoded PowerShell, registry and shadow-copy deletes, and text run as
 * code (Invoke-Expression, a script block made from a string). cmd's `^` escapes are read both kept and dropped.
 *
 * A command starts at the start of the text or a line, after ; & | ( { or a quote, after `&` and `=` in PowerShell,
 * and after a shell (`cmd /c`, `powershell -Command`). One pass over the text.
 */
import { fold } from './deny';

/** Commands that delete, wipe, stop the computer or run text as code, wherever a command starts. */
const DESTRUCTIVE = new Set([
  'del', 'erase', 'rd', 'rmdir', 'deltree', 'diskpart', 'shutdown', 'taskkill', 'bcdedit', 'remove-item', 'ri', 'rm', 'clear-disk', 'initialize-disk', 'format-volume', 'remove-partition',
  'remove-volume', 'stop-computer', 'restart-computer', 'stop-process', 'invoke-expression', 'iex', 'clear-recyclebin', 'remove-itemproperty', 'takeown', 'icacls',
]);
const SHELL = /^(?:cmd|powershell|pwsh)(?:\.exe)?$|^%comspec%$|^\$env:comspec$|^\$\{env:comspec\}$/;
const STARTERS = new Set([';', '&', '|', '(', '{', '}', "'", '"', '\n', '\r']);
const WORD_END = /[\s;&|(){}<>'"]/;

/** cmd drops a `^` before a character (`d^el`, `^del`); after a quote or a slash it is a pattern's anchor and stays. */
function dropCarets(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '^') {
      const prev = text[i - 1] ?? '';
      // cmd /c "^del x": cmd takes the quotes off the /c command, then reads the ^
      const quoteAfterSwitch = prev === '"' && /\/[ck]\s*$/i.test(text.slice(Math.max(0, i - 8), i - 1));
      if (!(prev === '"' || prev === "'" || prev === '/') || quoteAfterSwitch) continue;
    }
    out += c;
  }
  return out;
}

/** The command a word names: its last path part, lower case, without .exe or .com. */
function commandName(word: string): string {
  const w = word.replace(/^@/, '').toLowerCase();
  // a link is not a command, whatever its path ends in
  if (w.includes('://')) return w;
  const last = w.split(/[\\/]/).pop() ?? '';
  return last.replace(/\.(?:exe|com)$/, '');
}

interface Word { text: string; end: number }
function wordAt(s: string, i: number): Word | undefined {
  let j = i;
  while (j < s.length && /\s/.test(s[j]!)) j++;
  if (j >= s.length) return undefined;
  let k = j;
  while (k < s.length && !WORD_END.test(s[k]!)) k++;
  return k > j ? { text: s.slice(j, k), end: k } : undefined;
}

/** What the command starting at `i` is, if it is refused; `then`: where a shell's own command starts. */
function commandAt(s: string, i: number): { why?: string; then?: number } {
  let w = wordAt(s, i);
  if (!w) return {};
  // cmd/c del x: the shell's name with its switch attached
  const attached = /^((?:%comspec%|cmd)(?:\.exe)?)\//i.exec(w.text);
  if (attached) w = { text: attached[1]!, end: w.end - w.text.length + attached[1]!.length };
  const name = commandName(w.text);
  const rest = () => s.slice(w.end, w.end + 120).toLowerCase();
  if (DESTRUCTIVE.has(name)) return { why: `runs ${name}` };
  if (/^(?:invoke-expression|iex)\(/.test(name)) return { why: 'runs text as code' };
  if (name.startsWith('[scriptblock]::create')) return { why: 'runs text as code' };
  if (name === 'cipher' && /^\s+\/w/.test(rest())) return { why: 'wipes free space' };
  if (name === 'format' && /^\s+(?:[a-z]:|\/)/.test(rest())) return { why: 'formats a disk' };
  if (name === 'sc' && /^\s+delete\b/.test(rest())) return { why: 'deletes a service' };
  if (name === 'reg' && /^\s+(?:delete|import|restore|unload)\b/.test(rest())) return { why: 'changes the registry' };
  if (name === 'vssadmin' && /^\s+(?:delete|resize)\b/.test(rest())) return { why: 'deletes restore points' };
  if (name === 'wbadmin' && /^\s+delete\b/.test(rest())) return { why: 'deletes backups' };
  if (name === 'wmic' && /^\s+shadowcopy\b[^;&|\r\n]*\bdelete\b/.test(rest())) return { why: 'deletes restore points' };
  if (SHELL.test(name)) {
    const ps = /powershell|pwsh/.test(name);
    // switches, attached or apart: cmd/c, cmd /s/c, cmd /v:on /c; powershell -NoProfile -ExecutionPolicy Bypass -Command
    let j = w.end;
    for (let guard = 0; guard < 24; guard++) {
      while (j < s.length && /[\s"]/.test(s[j]!)) j++;
      if (s[j] !== '/' && s[j] !== '-') break;
      let k = j + 1;
      while (k < s.length && /[\w:]/.test(s[k]!)) k++;
      const sw = s.slice(j + 1, k).toLowerCase();
      // cmd /c and /k: the rest is the command, even when it starts with a slash
      if (!ps && /^[ckr]$/.test(sw)) { j = k; break; }
      if (ps && /^(?:e|ec|en|enc|enco|encodedcommand)$/.test(sw)) return { why: 'runs encoded PowerShell' };
      j = k;
      if (ps && /^(?:executionpolicy|ep|windowstyle|w|inputformat|outputformat|configurationname|workingdirectory|wd|version)$/.test(sw)) {
        const value = wordAt(s, j);
        if (value) j = value.end;
      }
      if (ps && /^(?:file|f)$/.test(sw)) return {};
    }
    return { then: j };
  }
  return {};
}

function scanWindows(s: string): string | undefined {
  let at = 0;
  let next: number | undefined;
  const starts: number[] = [];
  for (let i = 0; i < s.length; i++) if (STARTERS.has(s[i]!)) starts.push(i + 1);
  // = iex (…) and = Invoke-Expression: an assignment that runs text
  if (/=\s*(?:invoke-expression|iex)(?=[\s(])/i.test(s)) return 'runs text as code';
  const queue = [0, ...starts];
  // the last start read, and where its run of spaces and call operators ended: a start inside that run ends there too
  let from = -1;
  let to = -1;
  while (at < queue.length || next !== undefined) {
    const shell = next !== undefined;
    const i = next ?? queue[at++]!;
    next = undefined;
    if (!shell && i >= from && i <= to) continue;
    let j = i;
    while (j < s.length && (/\s/.test(s[j]!) || s[j] === '@' || s[j] === '&' || s[j] === '.')) j++;
    if (!shell) { from = i; to = j; }
    const found = commandAt(s, j);
    if (found.why) return found.why;
    if (found.then !== undefined && found.then > j) next = found.then;
  }
  return undefined;
}

/** Why typing `text` is refused on Windows, or undefined. */
export function denyWindows(raw: string): string | undefined {
  if (!raw.trim()) return undefined;
  for (const text of new Set([fold(raw), fold(raw, ' ')])) {
    const why = scanWindows(text) ?? (text.includes('^') ? scanWindows(dropCarets(text)) : undefined);
    if (why) return why;
  }
  return undefined;
}
