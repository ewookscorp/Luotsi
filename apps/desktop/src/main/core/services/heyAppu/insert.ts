/**
 * Insert: a run's written answer typed where the person is, as one `type` line (origin `insert`) through the session's
 * own path, so the gate checks it like any other line. Control and format characters are taken out (line breaks
 * become spaces) and it's capped at `insertChars`.
 */
import { HEY_APPU_LIMITS } from '@appubot/protocol';
import { leadEnd } from './routines';
import type { Lead } from './session';

/** The answer as Insert types it: one line, no control or format characters, at most `insertChars`. */
export function insertText(answer: string): string {
  const flat = answer.replace(/\p{Cf}/gu, '').replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').replace(/[ \t]{2,}/g, ' ').trim();
  return [...flat].slice(0, HEY_APPU_LIMITS.insertChars).join('');
}

export function insertLead(answer: string): Lead {
  return async (io) => {
    const text = insertText(answer);
    if (!text) return { status: 'failed', message: 'There is no answer to insert.' };
    const frame = io.frames.latest() ?? await io.frames.after(0, 1_000, io.signal);
    if (!frame) return { status: 'failed', message: 'No picture of the screen came.' };
    const out = await io.dispatch({ verb: 'type', text }, 'insert', frame);
    return leadEnd(out) ?? { status: 'done', message: 'Inserted.' };
  };
}
