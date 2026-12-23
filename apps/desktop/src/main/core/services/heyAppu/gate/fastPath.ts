/**
 * The fast path: a line that cannot send, delete, pay or sign in skips the risk check (0 ms). Only `press #N` on, and
 * `type #N "…"` of one plain line into, an ordinary named text or search field of the element table, outside any
 * dialog, with no key or mouse button held. Never for text areas (documents, terminals, editors), combo boxes, password
 * fields, unnamed fields, or a name the word lists don't clear: a risk word, a credential, payment, identity or recovery
 * stem in any language they cover, digits, or a script they don't. The helper then acts by accessibility only and
 * never falls back to a click (`SendRequest.axOnly`).
 */
import type { HeyAppuCommand, HeyAppuElement } from '@appubot/protocol';
import { hasLineBreak, heldKeys, mouseHeld } from './chords';
import { elementNames } from './floors';
import { fastNameOk } from './words';

const FIELD_ROLES = /^(?:ax)?(?:text ?field|search ?field)$/i;

/** One line of plain text: no line break, control or format character. */
export const plainLine = (text: string): boolean => !hasLineBreak(text) && !/[\p{Cc}\p{Cf}]/u.test(text);

/** An ordinary named text field the fast path may act on. */
export function fastField(el: HeyAppuElement | undefined): boolean {
  if (!el || !el.enabled) return false;
  if (!FIELD_ROLES.test(el.role) || /secure|password/i.test(el.role)) return false;
  if (el.dialog?.trim() || el.layer !== 'window') return false;
  const own = [el.title, el.label, el.placeholder, el.help].some((v) => v?.trim());
  const names = elementNames(el);
  return own && names.length > 0 && names.every(fastNameOk);
}

/** Whether `cmd` takes the fast path (the floors and the rules are checked before this). */
export function fastPath(cmd: HeyAppuCommand, held: readonly string[]): boolean {
  const line = cmd.line;
  if (line.verb !== 'elPress' && line.verb !== 'elType') return false;
  if (heldKeys(held).size || mouseHeld(held)) return false;
  if (line.verb === 'elType' && !plainLine(line.text)) return false;
  return fastField(cmd.element);
}
