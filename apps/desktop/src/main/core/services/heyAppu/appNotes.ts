/**
 * Notes per app (`settings.heyAppu.appNotes`): a few short lines the person wants followed in one app only ("in Mail,
 * sign off with Best, Sam"). They reach the planner only on a turn whose app is that one, fenced as untrusted like
 * everything else, and they never change what the gate allows: the gate doesn't read them.
 */
import { HEY_APPU_LIMITS, type HeyAppuAppNotes } from '@appubot/protocol';
import { memoryLine } from './memory';
import type { ContextBlock } from './prompt';

/** How app names compare: case, spacing and a trailing .app or .exe don't matter, so "mail.app" is Mail (and Mailspring isn't). */
export function appKey(name: string): string {
  return name.trim().replace(/\.(app|exe)$/i, '').replace(/\s+/g, ' ').toLowerCase();
}

/** The app's name as the person knows it: its saved name, else its path's last part, else its bundle id's last part. */
export function notesAppName(entry: Pick<HeyAppuAppNotes, 'app' | 'name'>): string {
  if (entry.name?.trim()) return entry.name.trim();
  const app = entry.app.trim();
  if (app.includes('/')) return (app.replace(/\/+$/, '').split('/').pop() ?? app).replace(/\.app$/i, '');
  return app.split('.').pop() || app;
}

/** The notes for the app that gets the input (by bundle id when known, else by name), or none. */
export function notesFor(list: readonly HeyAppuAppNotes[], app: { name: string; bundleId?: string } | undefined): string[] {
  if (!app?.name.trim()) return [];
  const bundle = app.bundleId?.toLowerCase();
  const key = appKey(app.name);
  const entry = list.find((e) => (bundle && e.app.toLowerCase() === bundle) || appKey(notesAppName(e)) === key);
  return entry ? cleanNotes(entry.notes) : [];
}

/** Notes as Settings saves them: one line each, nothing secret-shaped, at most `notesPerApp` of `noteChars`. */
export function cleanNotes(notes: readonly string[]): string[] {
  return notes.map((n) => memoryLine(n, HEY_APPU_LIMITS.noteChars)).filter((n): n is string => !!n).slice(0, HEY_APPU_LIMITS.notesPerApp);
}

/** The planner's context block for the app in front, if it has notes. */
export function notesContext(list: readonly HeyAppuAppNotes[], app: { name: string; bundleId?: string } | undefined): ContextBlock[] {
  const notes = notesFor(list, app);
  return notes.length ? [{ label: "The person's notes for the app in front", text: notes.join(' | ') }] : [];
}
