/**
 * What a line lands on, and the floors: reasons a line asks whatever its risk score, because a fast check's score for
 * the same press varies from call to call. A target whose own name is a risk word (button "Delete selected", an icon
 * button whose id is `send-button`); a button in a dialog whose text is risky, unless the button backs out (Cancel);
 * typing into a password field; Space, Return or a typed space when the focused element is unknown; and Tab, then a
 * press, which lands on whatever took focus.
 */
import { isPurchaseLabel, type HeyAppuCommand, type HeyAppuElement, type HeyAppuElementTable, type HeyAppuLine } from '@appubot/protocol';
import type { FocusReport } from '../contracts';
import { hasLineBreak } from './chords';
import { LINE_BREAKS } from './deny';
import { trusted } from './focus';
import { backsOut, risky } from './words';

/** What a line acts on, as the app names it (untrusted app text). */
export interface Target {
  role: string;
  names: string[];
  dialog?: string;
  secure?: boolean;
  from: 'element' | 'pointer' | 'focus';
}

export type FloorReason = 'risky-name' | 'risky-dialog' | 'unknown-focus' | 'tab-then-press';

/** AXButton → button. */
export const roleName = (role: string): string => (role.startsWith('AX') ? role.slice(2) : role).toLowerCase() || 'element';

const NAME_KEYS = ['title', 'label', 'placeholder', 'help', 'ident'] as const;

/** Every name an element goes by, or its nearest named ancestor's when it has none of its own. */
export function elementNames(el: HeyAppuElement): string[] {
  const own = NAME_KEYS.map((k) => el[k]?.trim()).filter((v): v is string => !!v);
  return own.length ? own : el.ancestor?.trim() ? [el.ancestor.trim()] : [];
}

export function elementTarget(el: HeyAppuElement, from: Target['from'] = 'element'): Target {
  return { role: roleName(el.role), names: elementNames(el), ...(el.dialog?.trim() ? { dialog: el.dialog.trim() } : {}), secure: /secure/i.test(el.role), from };
}

export function focusTarget(f: FocusReport): Target {
  return { role: roleName(f.role), names: f.name.trim() ? [f.name.trim()] : [], ...(f.dialog?.trim() ? { dialog: f.dialog.trim() } : {}), secure: f.secure, from: 'focus' };
}

const q = (s: string, n: number) => JSON.stringify(s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** `button "Send" in dialog "Delete Report 12?"`: for the risk question and the confirm pill. */
export function describeTarget(t: Target): string {
  const name = t.names[0];
  return `${t.role}${name ? ` ${q(name, 80)}` : ''}${t.dialog ? ` in dialog ${q(t.dialog, 200)}` : ''}${t.secure ? ' (password field)' : ''}`;
}

/** The smallest row of the table that contains a point of the frame. */
export function hitTest(table: HeyAppuElementTable | undefined, x: number, y: number): HeyAppuElement | undefined {
  let best: HeyAppuElement | undefined;
  for (const r of table?.rows ?? []) {
    if (r.w <= 0 || r.h <= 0 || x < r.x || y < r.y || x >= r.x + r.w || y >= r.y + r.h) continue;
    if (!best || r.w * r.h < best.w * best.h) best = r;
  }
  return best;
}

const FOCUS_KEYS = new Set(['return', 'space']);

/** Space or Return reaching whatever has focus: pressed, held, or typed (a space or a line break in pixel typing). */
export function pressesFocus(line: HeyAppuLine): boolean {
  if (line.verb === 'press') return line.keys.some((k) => FOCUS_KEYS.has(k));
  if (line.verb === 'hold') return FOCUS_KEYS.has(line.key);
  if (line.verb === 'type') return line.text.includes(' ') || hasLineBreak(line.text);
  return false;
}

/** Tab (or another control character) moves focus mid-text, and a space or line break after it presses what took focus. */
function tabInText(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (!LINE_BREAKS.includes(c) && /\p{Cc}/u.test(c)) {
      const rest = text.slice(i + 1);
      return rest.includes(' ') || hasLineBreak(rest);
    }
  }
  return false;
}

const isTab = (line: HeyAppuLine | undefined) => line?.verb === 'press' && line.keys.includes('tab');

/** What the line lands on: its element, the row under a pixel point, or the focused element for keys and typing. */
export function targetsOf(cmd: HeyAppuCommand, table: HeyAppuElementTable | undefined, focus: FocusReport | undefined): Target[] {
  const line = cmd.line;
  const usable = table && (table.frameSeq === undefined || cmd.frameSeq === undefined || table.frameSeq === cmd.frameSeq) ? table : undefined;
  const row = (n: number) => cmd.element ?? usable?.rows.find((r) => r.n === n);
  const under = (x: number, y: number) => {
    const el = hitTest(usable, x, y);
    return el ? [elementTarget(el, 'pointer')] : [];
  };
  switch (line.verb) {
    case 'elPress': case 'elType': case 'elFocus': {
      const el = row(line.el);
      return el ? [elementTarget(el)] : [];
    }
    case 'click': case 'double': return under(line.x, line.y);
    case 'drag': return [...under(line.to.x, line.to.y), ...under(line.from.x, line.from.y)];
    case 'press': case 'hold': case 'type':
      return trusted(focus) && (line.verb === 'type' || pressesFocus(line) || line.verb === 'press') ? [focusTarget(focus)] : [];
    default: return [];
  }
}

/** Why the line asks whatever its score, or undefined. */
export function floorOf(line: HeyAppuLine, targets: readonly Target[], previous: HeyAppuLine | undefined): FloorReason | undefined {
  for (const t of targets) {
    if (t.names.some((n) => risky(n))) return 'risky-name';
    if (t.secure && (line.verb === 'type' || line.verb === 'elType' || pressesFocus(line))) return 'risky-name';
    if (t.dialog && risky(t.dialog) && !backsOut(t.names[0])) return 'risky-dialog';
  }
  if (pressesFocus(line) && !targets.some((t) => t.from === 'focus' || t.from === 'element')) return 'unknown-focus';
  if ((line.verb === 'type' || line.verb === 'elType') && tabInText(line.text)) return 'tab-then-press';
  if (isTab(previous) && pressesFocus(line)) return 'tab-then-press';
  return undefined;
}

/** A press that spends money: the person confirms it at every level, with confirmations off too. */
export const buys = (line: HeyAppuLine, targets: readonly Target[]): boolean =>
  (line.verb === 'click' || line.verb === 'double' || line.verb === 'elPress' || pressesFocus(line)) && targets.some((t) => t.names.some((n) => isPurchaseLabel(n)));
