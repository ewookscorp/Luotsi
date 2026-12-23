/**
 * What Hey Appu keeps between runs, on this computer: Memory (memory.ts), notes per app (appNotes.ts, in Settings),
 * routines (routines.ts) and the history (history.ts); and the outside agents' side of the session (outside.ts). This
 * hub gives the session its hooks (`lead`, `context`, `onLine`, `onRun`) and the gateway and the API their stores. Its
 * files live in the data folder, 0600, and stay while Hey Appu is turned off (Settings can clear them).
 */
import { join } from 'node:path';
import { HEY_APPU_SETTINGS_DEFAULTS, heyAppuOn, type HeyAppuMemory, type HeyAppuModelPick, type HeyAppuRoutine, type HeyAppuRunRecord, type HeyAppuSettings } from '@appubot/protocol';
import type { CoreCtx } from '../../context';
import { JsonFile } from '../../store';
import { RpcError } from '../../util';
import { notesContext } from './appNotes';
import type { CreateLineParser, ElementStore, ModelResolver } from './contracts';
import { HeyAppuHistory, readHistory } from './history';
import { emptyMemory, HeyAppuMemoryStore, readMemory } from './memory';
import { HeyAppuOutside } from './outside';
import type { RunningApp } from './private';
import { readRoutines, replayLead, RoutineStore } from './routines';
import type { HeyAppuSession, SessionParts } from './session';

export interface RecordFiles {
  memory: { get(): HeyAppuMemory; set(v: HeyAppuMemory): void };
  routines: { get(): HeyAppuRoutine[]; set(v: HeyAppuRoutine[]): void };
  history: { get(): HeyAppuRunRecord[]; set(v: HeyAppuRunRecord[]): void };
}

export interface RecordsDeps {
  files: RecordFiles;
  settings(): HeyAppuSettings;
  clock?: { now(): number };
}

type Hooks = Required<Pick<SessionParts, 'lead' | 'context' | 'onLine' | 'onRun'>>;

export class HeyAppuRecords {
  readonly memory: HeyAppuMemoryStore;
  readonly routines: RoutineStore;
  readonly history: HeyAppuHistory;
  private waiters = new Map<string, Set<(r: HeyAppuRunRecord | undefined) => void>>();
  /** the apps open now (the Mac helper's, set while a session runs) */
  runningApps?: () => Promise<RunningApp[]>;
  private readonly now: () => number;

  constructor(private readonly deps: RecordsDeps) {
    this.now = () => (deps.clock ?? Date).now();
    this.memory = new HeyAppuMemoryStore(deps.files.memory, () => deps.settings().memory);
    this.routines = new RoutineStore(deps.files.routines);
    this.history = new HeyAppuHistory(deps.files.history, { now: this.now });
  }

  /** The session's hooks. */
  hooks(): Hooks {
    return {
      lead: (req) => {
        if (req.origin !== 'voice' && req.origin !== 'typed') return undefined;
        const routine = this.routines.match(req.text);
        if (!routine) return undefined;
        const replay = replayLead(routine);
        return (io) => { this.history.replayed(io.runId, routine.name); return replay(io); };
      },
      context: (c) => [...this.memory.context(c.mode, this.now()), ...notesContext(this.deps.settings().appNotes, c.app)],
      onLine: (e) => this.history.line(e),
      onRun: (e) => {
        const record = this.history.ended(e);
        this.memory.ended({ request: e.request.text, origin: e.request.origin, mode: e.mode, status: e.result.status, ...(e.result.answer ?? e.result.message ? { summary: e.result.answer ?? e.result.message } : {}), at: e.endedAt });
        const waiting = this.waiters.get(e.runId);
        this.waiters.delete(e.runId);
        for (const w of waiting ?? []) w(record);
      },
    };
  }

  /** Resolves with the run's record once it ends; undefined when `ms` pass first or `signal` aborts. */
  ended(runId: string, ms: number, signal?: AbortSignal): Promise<HeyAppuRunRecord | undefined> {
    const have = this.history.get(runId);
    if (have) return Promise.resolve(have);
    return new Promise((resolve) => {
      const set = this.waiters.get(runId) ?? new Set();
      const done = (r: HeyAppuRunRecord | undefined): void => { clearTimeout(timer); signal?.removeEventListener('abort', abort); set.delete(done); resolve(r); };
      const abort = (): void => done(undefined);
      const timer = setTimeout(abort, ms);
      signal?.addEventListener('abort', abort, { once: true });
      set.add(done);
      this.waiters.set(runId, set);
    });
  }

  /** Save a run as a routine, by name: only one the history marked saveable. */
  saveRoutine(runId: string, name: string): HeyAppuRoutine {
    const run = this.history.get(runId);
    if (!run?.routine?.length) throw new RpcError('invalid_params', "This run can't be saved as a routine.");
    try { return this.routines.save(name, run.request.text, run.routine, run.app, this.now()); } catch (e) { throw new RpcError('invalid_params', e instanceof Error ? e.message : String(e)); }
  }
}

const records = new WeakMap<CoreCtx, HeyAppuRecords>();
const outsides = new WeakMap<CoreCtx, HeyAppuOutside>();

const file = <T>(ctx: CoreCtx, name: string, empty: () => T, read: (raw: unknown) => T) => new JsonFile<T>(join(ctx.paths.dataDir, name), empty, 300, ctx.log, read, 0o600);

/** This app's records (one per core, made the first time they're asked for). */
export function heyAppuRecordsFor(ctx: CoreCtx): HeyAppuRecords {
  let r = records.get(ctx);
  if (!r) {
    r = new HeyAppuRecords({
      files: {
        memory: file(ctx, 'hey-appu-memory.json', emptyMemory, readMemory),
        routines: file(ctx, 'hey-appu-routines.json', () => [], readRoutines),
        history: file(ctx, 'hey-appu-history.json', () => [], readHistory),
      },
      settings: () => ctx.s.settings.get().heyAppu ?? HEY_APPU_SETTINGS_DEFAULTS,
    });
    records.set(ctx, r);
  }
  return r;
}

export interface OutsideParts {
  createParser: CreateLineParser;
  elements: ElementStore;
  models(planner?: HeyAppuModelPick): ModelResolver;
  local(pick: HeyAppuModelPick): Promise<boolean>;
}

/** The running session, or the reason there isn't one. */
export function liveSession(ctx: CoreCtx): HeyAppuSession {
  const h = ctx.s.settings.get().heyAppu ?? HEY_APPU_SETTINGS_DEFAULTS;
  if (!heyAppuOn(h)) throw new RpcError('unavailable', 'Hey Appu is off');
  if (!ctx.s.heyAppu) throw new RpcError('unavailable', "Hey Appu isn't running on this computer");
  return ctx.s.heyAppu;
}

/** The outside agents' side, once its parts exist (index.ts makes it again with each session). */
export function heyAppuOutsideFor(ctx: CoreCtx, rec?: HeyAppuRecords, parts?: OutsideParts): HeyAppuOutside | undefined {
  if (rec && parts) {
    outsides.set(ctx, new HeyAppuOutside({
      session: () => liveSession(ctx),
      platform: process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux',
      createParser: parts.createParser,
      elements: parts.elements,
      record: (id) => rec.history.get(id),
      ended: (id, ms, signal) => rec.ended(id, ms, signal),
      models: parts.models,
      picked: () => (ctx.s.settings.get().heyAppu ?? HEY_APPU_SETTINGS_DEFAULTS).planner,
      local: parts.local,
    }));
  }
  return outsides.get(ctx);
}
