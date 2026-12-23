/**
 * A bot's chats in its lists: the desktop's sidebar and side panel, and the phone's threads sheet. Which of them are
 * going, how an open bot lists them, and the Threads box's groups.
 */
import { botThreads, type Thread } from '@appubot/protocol';

/** Going: a chat running or waiting on someone. */
export const isGoing = (t: Pick<Thread, 'status'>): boolean => t.status === 'running' || t.status === 'waiting';

/** One row of an open bot's list. */
export interface ListedThread<T> {
  thread: T;
  /** behind "Show N more" until the list is opened in full */
  hidden: boolean;
}

/**
 * An open bot's chats. With a main thread (`Bot.mainThreadId`), never the main thread itself: what is going on top,
 * waiting on someone first, then newest; behind "Show N more" everything else, latest first. Without one (an older
 * computer), its chats by latest activity, the first `shown` on top. `open`: the whole list in order.
 */
export function listedThreads<T extends Thread>(
  all: readonly T[],
  botId: string,
  o: { shown?: number; open?: boolean; main?: string } = {},
): ListedThread<T>[] {
  const mine = botThreads(all, botId);
  if (!o.main) {
    const shown = o.shown ?? 5;
    return mine.map((thread, i) => ({ thread, hidden: !o.open && i >= shown }));
  }
  const rows = mine.filter((t) => t.id !== o.main);
  const rank = (t: T): number => (t.status === 'waiting' ? 0 : 1);
  const when = (t: T): number => t.lastActiveAt || t.updatedAt || t.createdAt;
  const on = rows.filter(isGoing).sort((a, b) => rank(a) - rank(b) || b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1));
  const off = rows.filter((t) => !isGoing(t)).sort((a, b) => when(b) - when(a));
  return [...on.map((thread) => ({ thread, hidden: false })), ...off.map((thread) => ({ thread, hidden: true }))];
}

export type ThreadGroup = 'progress' | 'done' | 'archived';
/** The groups in their order, each with its name. */
export const THREAD_GROUPS: readonly (readonly [ThreadGroup, 'chat.threads.inProgress' | 'chat.threads.done' | 'chat.threads.archived'])[] = [
  ['progress', 'chat.threads.inProgress'], ['done', 'chat.threads.done'], ['archived', 'chat.threads.archived'],
];
/** How the groups show each time the list does (never kept): In progress open, the others closed. */
export const THREAD_GROUPS_OPEN: Readonly<Record<ThreadGroup, boolean>> = { progress: true, done: false, archived: false };

/**
 * The Threads box's groups (the phone's sheet the same), each in the list's order: In progress (`isGoing`), Done and
 * Archived (what the person archived once it was done).
 */
export function threadGroups<T extends Thread>(rows: readonly ListedThread<T>[]): Record<ThreadGroup, ListedThread<T>[]> {
  const out: Record<ThreadGroup, ListedThread<T>[]> = { progress: [], done: [], archived: [] };
  for (const r of rows) out[isGoing(r.thread) ? 'progress' : r.thread.archivedAt ? 'archived' : 'done'].push(r);
  return out;
}

/**
 * A side thread's line from before side threads were removed: its report, or the threads a turn started. A chat's
 * file may still hold one and an older computer may still send one; it is never shown.
 */
export function isOldThreadLine(m: { parts?: readonly unknown[] }): boolean {
  const parts = Array.isArray(m.parts) ? m.parts : [];
  return parts.length > 0 && parts.every((p) => {
    const x = p as { type?: unknown; task?: unknown; started?: unknown } | null;
    return !!x && x.type === 'system' && !!(x.task || x.started);
  });
}
