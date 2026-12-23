/**
 * The line typed since the last Return. A command typed in pieces (`type "sudo "`, `type "rm -rf ~"`, `press return`)
 * passes each piece's own check, so the Return that runs it checks the whole line again. The session keeps one record
 * for the run and passes its text to the gate (`GateContext.typedLine`); any Return ends it, Backspace drops its last
 * character. A line longer than the cap keeps its tail, and its Return asks.
 */
import { HEY_APPU_LIMITS, type HeyAppuLine } from '@appubot/protocol';
import { CHORD_MODIFIERS, entersLine, heldKeys } from './chords';
import { LINE_BREAKS } from './deny';

export const TYPED_LINE_CAP = HEY_APPU_LIMITS.typedLineChars;

/** Typed text goes in as text (not chords) while no Command, Control or Option is held. */
export const typesText = (line: HeyAppuLine, held: readonly string[]): line is Extract<HeyAppuLine, { verb: 'type' | 'elType' }> =>
  (line.verb === 'type' || line.verb === 'elType') && ![...heldKeys(held)].some((k) => CHORD_MODIFIERS.has(k));

/** The text after the last line break that ends a line in `text`, or undefined when none does (a `\` before it continues). */
export function lineAfter(text: string): string | undefined {
  for (let i = text.length - 1; i >= 0; i--) if (LINE_BREAKS.includes(text[i]!) && text[i - 1] !== '\\') return text.slice(i + 1);
  return undefined;
}

/**
 * What the Return in `line` runs: the line typed before it, with this line's own text when it types the Return.
 * Undefined when the line runs nothing (no Return, or nothing typed).
 */
export function wholeLine(typed: string, line: HeyAppuLine, held: readonly string[]): string | undefined {
  if (!entersLine(line, held)) return undefined;
  const whole = typed + (typesText(line, held) ? line.text : '');
  return whole.trim() ? whole : undefined;
}

/** The session's record of the typed line, updated after each line that runs, in order. */
export class TypedLine {
  text = '';

  /** Whether the line is longer than can be checked. */
  get overflow(): boolean { return this.text.length >= TYPED_LINE_CAP; }

  track(line: HeyAppuLine, held: readonly string[]): void {
    let next: string;
    if (typesText(line, held)) {
      next = this.text + line.text;
      const rest = lineAfter(next);
      if (rest !== undefined) next = rest;
    } else if (entersLine(line, held)) {
      if (!this.text.endsWith('\\')) { this.text = ''; return; }
      next = `${this.text}\n`;
    } else if (line.verb === 'press' && line.keys.length === 1 && line.keys[0] === 'delete') {
      next = this.text.slice(0, -1);
    } else return;
    this.text = next.length > TYPED_LINE_CAP ? next.slice(-TYPED_LINE_CAP) : next;
  }

  clear(): void { this.text = ''; }
}
