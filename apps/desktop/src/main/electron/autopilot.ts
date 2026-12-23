// Luotsi desktop Autopilot. Only the native folder picker can create a grant.
import { lstat, opendir, realpath } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { z } from 'zod';
import type { PilotMode, PilotView, PilotEvent, PilotReport } from '../../preload/api';
import { writeFileAtomic } from '../core/store';

type Files = Record<string, string>;
const modeSchema = z.enum(['off', 'suggest', 'digest', 'work']);
const entrySchema = z.object({
  task: z.string().max(240).optional(),
  alerts: z.boolean().optional(), alerted: z.number().optional(), notifiedAt: z.number().optional(),
  daily: z.boolean().optional(), lastPlan: z.string().optional(),
  mode: modeSchema, seen: z.number().optional(), snooze: z.number().optional(),
  watch: z.object({ folder: z.string().refine(isAbsolute), identity: z.string(), files: z.record(z.string(), z.string()) }).optional(),
  history: z.array(z.object({ at: z.number(), mode: modeSchema,
    report: z.object({ copies:z.array(z.array(z.string())), repeated:z.array(z.string()), empty:z.array(z.string()), total:z.number() }).optional(),
    done: z.boolean().optional(), until: z.number().optional(),
    changes: z.array(z.object({ name: z.string(), kind: z.enum(['added', 'edited', 'removed']) })) })).max(10),
});
const stateSchema = z.object({ paused: z.boolean(), nights: z.boolean().optional(), entries: z.record(z.string(), entrySchema) });
type Entry = z.infer<typeof entrySchema>;
type State = z.infer<typeof stateSchema>;

async function identity(folder: string) {
  const stat = await lstat(folder, { bigint: true });
  if (!stat.isDirectory() || stat.isSymbolicLink() || await realpath(folder) !== folder) throw Error('Folder changed');
  return String(stat.dev) + '/' + String(stat.ino);
}

async function scan(folder: string, active: () => boolean): Promise<Files> {
  const files: Files = Object.create(null);
  let count = 0;
  for await (const item of await opendir(folder)) {
    if (!active()) throw Error('Stopped');
    if (++count > 500) throw Error('Limit');
    if (!item.isFile() || item.name.startsWith('.') || item.name.startsWith('~$')) continue;
    const stat = await lstat(join(folder, item.name));
    if (stat.isFile()) files[item.name] = stat.size + '/' + stat.mtimeMs;
  }
  return files;
}

// Compare metadata only. A matching name and size never proves identical content.
function makeReport(files: Files, changes: PilotEvent['changes'], history: PilotEvent[]): PilotReport {
  const groups = new Map<string,string[]>();
  const changed = new Set(changes.length ? changes.filter(x => x.kind !== 'removed').map(x => x.name) : Object.keys(files));
  const empty: string[] = [];
  for (const [name, stamp] of Object.entries(files)) {
    const bytes = stamp.split('/')[0];
    if (bytes === '0') {
      if (changed.has(name)) empty.push(name);
      continue;
    }
    const base = name.normalize('NFC').toLowerCase().replace(/(?:\s*\(\d+\)| - copy| - kopio)(?=\.[^.]+$|$)/, '');
    const key = bytes + '/' + base;
    const group = groups.get(key) ?? [];
    group.push(name);
    groups.set(key, group);
  }
  const copies = [...groups.values()].filter(g => g.length > 1 && g.some(name => changed.has(name)));
  const counts = new Map<string,number>();
  for (const item of history.slice(0,9)) for (const x of item.changes) {
    if (x.kind !== 'removed') counts.set(x.name, (counts.get(x.name) ?? 0) + 1);
  }
  const repeated = [...changed].filter(name => (counts.get(name) ?? 0) >= (changes.length ? 2 : 3));
  return { copies, empty, repeated, total: Object.keys(files).length };
}

export class Autopilot {
  private state: State = { paused: false, entries: {} };
  private busy = new Set<string>();
  private errors = new Set<string>();
  private checked = new Map<string, number>();
  private epoch = 0;
  constructor(private file: string) {
    if (existsSync(file)) {
      try {
        this.state = stateSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
        for (const entry of Object.values(this.state.entries)) {
          for (const item of entry.history) {
            item.done ??= item.at <= (entry.seen ?? 0);
            item.until ??= entry.snooze ?? 0;
          }
        }
      }
      catch { this.state.paused = true; }
    }
  }
  initialize(first?: string) {
    if (first && !existsSync(this.file) && !this.state.paused) this.mode(first, 'suggest');
  }
  private save(next: State) {
    writeFileAtomic(this.file, JSON.stringify(next), 0o600);
    this.state = next;
  }
  private set(id: string, entry: Entry) {
    this.save({ ...this.state, entries: { ...this.state.entries, [id]: entry } });
  }
  view(id: string): PilotView {
    const entry = this.state.entries[id];
    const now = new Date(), hour = now.getHours();
    return { paused: this.state.paused, nights: !!this.state.nights, quiet: !!this.state.nights && (hour >= 22 || hour < 8),
      daily: !!entry?.daily, due: !!entry?.daily && hour >= 8 && entry.lastPlan !== now.toDateString(),
      task: entry?.task, alerts: !!entry?.alerts, mode: entry?.mode ?? 'off', folder: entry?.watch?.folder ?? '',
      history: entry?.history ?? [], seen: entry?.seen ?? 0, snooze: entry?.snooze ?? 0,
      error: this.errors.has(id), checked: this.checked.get(id) ?? 0 };
  }
  pause(paused: boolean) {
    this.save({ ...this.state, paused });
    this.epoch++;
  }
  nights(enabled: boolean) {
    this.save({ ...this.state, nights: enabled });
  }
  mode(id: string, mode: PilotMode) {
    const old = this.state.entries[id];
    this.set(id, { ...old, mode, history: old?.history ?? [], seen: old?.watch ? old.seen : 0 });
  }
  welcomeDone(id: string, task?: string) {
    const entry = this.state.entries[id];
    const saved = task === undefined ? entry?.task : z.string().trim().max(240).parse(task) || undefined;
    if (entry) this.set(id, { ...entry, task:saved, seen: entry.watch ? entry.seen : 1, lastPlan: new Date().toDateString() });
  }
  forgetTask(id: string) {
    const entry = this.state.entries[id];
    if (entry) this.set(id, { ...entry, task: undefined });
  }
  daily(id: string, enabled: boolean) {
    const entry = this.state.entries[id];
    if (entry) this.set(id, { ...entry, daily: enabled });
  }
  alerts(id: string, enabled: boolean) {
    const entry = this.state.entries[id];
    if (entry) this.set(id, { ...entry, alerts: enabled, alerted: entry.history[0]?.at ?? 0 });
  }
  report(id: string, at: number, fi: boolean) {
    const item = this.state.entries[id]?.history.find(x => x.at === at);
    if (!item?.report) return;
    const { copies, empty, repeated, total } = item.report;
    const label = (en:string, finnish:string) => fi ? finnish : en;
    const quote = (name:string) => JSON.stringify(name).replace(/[\u202a-\u202e\u2066-\u2069]/g, '');
    return [
      label('Luotsi · Folder report','Luotsi · Kansioraportti'), new Date(at).toISOString(),
      label('Files in scope','Seurattuja tiedostoja') + ' · ' + total,
      '', label('Possible copies by name and size only. Verify contents before acting.',
        'Mahdollisia kopioita nimen ja koon perusteella. Tarkista sisältö ennen toimenpiteitä.') + ' · ' + copies.length,
      ...copies.map(g => g.map(quote).join(' / ')),
      '', label('Empty files','Tyhjät tiedostot') + ' · ' + empty.length, ...empty.map(quote),
      '', label('Changed in at least three recent batches','Muuttunut vähintään kolmessa viimeaikaisessa erässä') + ' · ' + repeated.length,
      ...repeated.map(quote), '', label('Changes (+ new, ~ edited, - missing)','Muutokset (+ uusi, ~ muokattu, - poistunut)'),
      ...item.changes.map(x => (x.kind === 'added' ? '+ ' : x.kind === 'edited' ? '~ ' : '- ') + quote(x.name)),
    ].join('\n');
  }
  takeNotice(ids: string[]) {
    const now = Date.now();
    const pending = ids.filter(id => {
      const entry = this.state.entries[id];
      if (!entry?.alerts || this.state.paused || this.view(id).quiet || entry.mode === 'off' || this.errors.has(id)) return false;
      if (entry.notifiedAt && now - entry.notifiedAt < 3600000) return false;
      return entry.history.some(item => !item.done && item.at > (entry.alerted ?? 0) && (item.until ?? 0) <= now);
    });
    if (!pending.length) return false;
    const entries = { ...this.state.entries };
    for (const id of pending) {
      const entry = entries[id]!;
      entries[id] = { ...entry, alerted: entry.history[0]!.at, notifiedAt: now };
    }
    this.save({ ...this.state, entries });
    return true;
  }
  forget(id: string) {
    const old = this.state.entries[id];
    this.set(id, { mode: 'off', history: [], task:old?.task, daily:old?.daily, lastPlan:old?.lastPlan });
    this.checked.delete(id);
    this.errors.delete(id);
  }
  feedback(id: string, at: number, later: boolean, restore = false) {
    const entry = this.state.entries[id];
    if (!entry?.history.some(item => item.at === at)) return;
    const until = later ? Date.now() + 3600000 : 0;
    const history = entry.history.map(item => item.at === at ? { ...item, done: !later && !restore, until } : item);
    this.set(id, { ...entry, history, seen: later || restore ? entry.seen : at, snooze: until });
  }
  async grant(id: string, path: string) {
    const old = this.state.entries[id], epoch = this.epoch;
    const active = () => !this.state.paused && epoch === this.epoch && this.state.entries[id] === old;
    if (!active()) return;
    const folder = await realpath(path);
    if (folder === await realpath(dirname(this.file))) throw Error('Cannot watch own state');
    const key = await identity(folder);
    const files = await scan(folder, active);
    if (await identity(folder) !== key || !active()) throw Error('Selection changed');
    const mode = old && old.mode !== 'off' ? old.mode : 'suggest';
    const history: PilotEvent[] = mode === 'work'
      ? [{ at: Date.now(), mode, changes: [], report: makeReport(files, [], []), done:false, until:0 }] : [];
    this.set(id, { task: old?.task, daily: old?.daily, lastPlan: old?.lastPlan, mode, history, watch: { folder, identity: key, files } });
    this.errors.delete(id);
    this.checked.set(id, Date.now());
  }
  async check(id: string) {
    const entry = this.state.entries[id], epoch = this.epoch;
    const active = () => !this.state.paused && epoch === this.epoch && this.state.entries[id] === entry && entry?.mode !== 'off';
    if (!entry?.watch || !active() || this.busy.has(id)) return;
    this.busy.add(id);
    try {
      const { folder, identity: key, files } = entry.watch;
      if (await identity(folder) !== key || !active()) throw Error('Unavailable');
      const next = await scan(folder, active);
      if (await identity(folder) !== key || !active()) throw Error('Unavailable');
      const changes: PilotEvent['changes'] = [];
      for (const name of new Set([...Object.keys(next), ...Object.keys(files)])) {
        if (!Object.hasOwn(next, name)) changes.push({ name, kind: 'removed' });
        else if (!Object.hasOwn(files, name)) changes.push({ name, kind: 'added' });
        else if (files[name] !== next[name]) changes.push({ name, kind: 'edited' });
      }
      if (changes.length || (entry.mode === 'work' && !entry.history.some(x => x.report))) {
        const at = Math.max(Date.now(), (entry.history[0]?.at ?? 0) + 1);
        const event = { at, changes, mode: entry.mode, done: false, until: 0,
          report: entry.mode === 'work' ? makeReport(next, changes, entry.history) : undefined };
        this.set(id, { ...entry, watch: { ...entry.watch, files: next }, history: [event, ...entry.history].slice(0, 10) });
      }
      this.errors.delete(id);
      this.checked.set(id, Date.now());
    } catch {
      if (active()) this.errors.add(id);
    } finally { this.busy.delete(id); }
  }
  async tick(ids: string[]) {
    const entries = Object.entries(this.state.entries);
    if (entries.some(([id]) => !ids.includes(id))) {
      this.save({ ...this.state, entries: Object.fromEntries(entries.filter(([id]) => ids.includes(id))) });
    }
    for (const [id] of entries) if (ids.includes(id)) await this.check(id);
  }
}
