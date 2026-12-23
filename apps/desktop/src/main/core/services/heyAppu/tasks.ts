import { HEY_APPU_LIMITS, type HeyAppuLine, type HeyAppuTask } from '@appubot/protocol';

/** Task ids count up for the app's lifetime, across runs and sessions, so an old id never names a newer task. */
let lastTaskId = 0;
export const nextTaskId = (): number => ++lastTaskId;

const KEPT = 50;
const NOTES = 20;
const plain = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, HEY_APPU_LIMITS.noteChars);

/**
 * A session's task list: the person's requests and the steps the model adds (`task add|activate|done`), with notes.
 * One task is active at a time; the newest 50 are kept for the island.
 */
export class TaskList {
  private tasks: HeyAppuTask[] = [];
  private loose: string[] = [];

  constructor(private readonly nextId: () => number = nextTaskId) {}

  add(title: string, origin: HeyAppuTask['origin'], activate = false): HeyAppuTask {
    const active = this.active();
    if (activate && active) active.state = 'queued';
    const task: HeyAppuTask = { id: this.nextId(), title: plain(title), state: activate || !active ? 'active' : 'queued', origin };
    this.tasks.push(task);
    if (this.tasks.length > KEPT) this.tasks.splice(0, this.tasks.findIndex((t) => t.state === 'done' || t.state === 'stopped') + 1 || 1);
    return task;
  }

  get(id: number): HeyAppuTask | undefined { return this.tasks.find((t) => t.id === id); }
  active(): HeyAppuTask | undefined { return this.tasks.find((t) => t.state === 'active'); }

  activate(id: number): HeyAppuTask | undefined {
    const task = this.get(id);
    if (!task || task.state === 'done' || task.state === 'stopped') return undefined;
    const active = this.active();
    if (active && active !== task) active.state = 'queued';
    task.state = 'active';
    return task;
  }

  done(id: number): HeyAppuTask | undefined {
    const task = this.get(id);
    if (!task || task.state === 'stopped') return undefined;
    task.state = 'done';
    return task;
  }

  /** A stop: the active and queued tasks of `ids` (all when absent) end as stopped. */
  stop(ids?: readonly number[]): void {
    for (const t of this.tasks) if ((t.state === 'active' || t.state === 'queued') && (!ids || ids.includes(t.id))) t.state = 'stopped';
  }

  /** A note for the active task, or kept apart when none is. */
  note(text: string, id = this.active()?.id): void {
    const line = plain(text);
    if (!line) return;
    const task = id === undefined ? undefined : this.get(id);
    const into = task ? (task.notes ??= []) : this.loose;
    into.push(line);
    if (into.length > NOTES) into.shift();
  }

  /** The notes the next turn hears: the active task's, then the loose ones, newest last. */
  notes(limit = 5): string[] {
    return [...(this.active()?.notes ?? []), ...this.loose].slice(-limit);
  }

  /** A `task` or `note` line from the model; returns feedback when it names no task. */
  apply(line: Extract<HeyAppuLine, { verb: 'task' | 'note' }>): string | undefined {
    if (line.verb === 'note') { this.note(line.text); return undefined; }
    if (line.op === 'add') {
      if (!line.text?.trim()) return 'task add needs its text';
      this.add(line.text, 'model');
      return undefined;
    }
    if (line.id === undefined) return `task ${line.op} needs a task id`;
    const ok = line.op === 'activate' ? this.activate(line.id) : this.done(line.id);
    return ok ? undefined : `there is no open task ${line.id}`;
  }

  /** Open tasks as the planner reads them: `#3 [active] Book the flight`. */
  summary(): string {
    return this.tasks.filter((t) => t.state === 'active' || t.state === 'queued').map((t) => `#${t.id} [${t.state}] ${t.title}`).join('\n');
  }

  list(): HeyAppuTask[] { return this.tasks.map((t) => ({ ...t, ...(t.notes ? { notes: [...t.notes] } : {}) })); }
}
