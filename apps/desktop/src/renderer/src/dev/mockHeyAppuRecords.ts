/**
 * Dev-only: what Hey Appu keeps (the history, routines, Memory) and the apps open now, in the mock gateway, so
 * Settings › Hey Appu and its history can be built without a computer to act on. A few runs from today, yesterday and
 * earlier are there from the start.
 */
import type { HeyAppuMemory, HeyAppuRoutine, HeyAppuRunRecord, HeyAppuStepRecord } from '@appubot/protocol';
import type { Handlers } from './mockHandlers';
import type { MockGateway } from './MockGateway';

type RecordHandlers = Pick<Handlers, 'heyAppu.history' | 'heyAppu.historyRun' | 'heyAppu.historyClear' | 'heyAppu.replay' | 'heyAppu.routines' | 'heyAppu.routineSave' | 'heyAppu.routineDelete' | 'heyAppu.memory' | 'heyAppu.memoryClear' | 'heyAppu.apps'>;

const OK = { ok: true as const };
const HOUR = 3_600_000;

const step = (n: number, label: string, verb: string, at: number, clocks: HeyAppuStepRecord['clocks'], extra: Partial<HeyAppuStepRecord> = {}): HeyAppuStepRecord => ({ cmdId: `m${at}.${n}`, label, verb, state: 'done', at, origin: 'planner', clocks, ...extra });

function seed(now: number): HeyAppuRunRecord[] {
  const at = (h: number) => now - h * HOUR;
  return [
    {
      runId: 'mock_run_1', request: { text: 'Archive the newsletters in Mail', origin: 'voice', at: at(0.4) }, mode: 'background', endedAt: at(0.4) + 6_200, status: 'done', app: 'Mail', model: 'Claude Haiku 5.5', turns: 2,
      steps: [
        step(0, 'Type 11 characters in "Search"', 'elType', at(0.4) + 900, { see: 38, send: 310, think: 520, act: 42, app: 180, check: 0 }, { reason: 'fast-path' }),
        step(1, 'Press "Select all"', 'elPress', at(0.4) + 2_400, { see: 41, send: 290, think: 610, act: 35, app: 240, check: 430 }, { reason: 'low-risk' }),
        step(2, 'Press "Archive"', 'elPress', at(0.4) + 5_100, { see: 40, send: 305, think: 450, act: 38, app: 260, check: 470, person: 1_800 }, { reason: 'risky-name' }),
      ],
      routine: [{ action: 'type', role: 'searchfield', label: 'Search', word: 3 }, { action: 'press', role: 'button', label: 'Select all' }, { action: 'press', role: 'button', label: 'Archive' }],
    },
    { runId: 'mock_run_2', request: { text: 'scroll down', origin: 'voice', at: at(1.2) }, mode: 'background', endedAt: at(1.2) + 180, status: 'done', app: 'Safari', steps: [step(0, 'Scroll', 'scroll', at(1.2) + 120, { act: 21 }, { origin: 'instant' })] },
    { runId: 'mock_run_3', request: { text: 'What does this error mean?', origin: 'typed', at: at(26) }, mode: 'guide', endedAt: at(26) + 2_900, status: 'answered', app: 'Terminal', model: 'Claude Haiku 5.5', turns: 1, answer: 'The build can\'t find the file it imports. Check the path on line 12.', steps: [step(0, 'Point', 'point', at(26) + 1_700, { see: 52, send: 330, think: 900 })] },
    { runId: 'mock_run_4', request: { text: 'Send the draft to Priya', origin: 'voice', at: at(80) }, mode: 'background', endedAt: at(80) + 7_400, status: 'denied', message: 'You said no.', app: 'Mail', model: 'Claude Haiku 5.5', turns: 1, steps: [step(0, 'Press "Send"', 'elPress', at(80) + 2_000, { see: 44, send: 300, think: 480, check: 460, person: 3_000 }, { state: 'denied', reason: 'risky-name' })] },
  ];
}

export function createHeyAppuRecordHandlers(_g: MockGateway): RecordHandlers {
  let runs = seed(Date.now());
  let routines: HeyAppuRoutine[] = [{ name: 'Morning mail', request: 'Archive the newsletters in Mail', app: 'Mail', steps: runs[0]!.routine!, savedAt: Date.now() - 50 * HOUR }];
  let memory: HeyAppuMemory = { tasks: [{ text: 'Archive the newsletters in Mail', at: Date.now() - HOUR }], prefs: [{ text: 'I use Arc for work', at: Date.now() - 30 * HOUR }] };
  const summary = ({ steps, routine, ...r }: HeyAppuRunRecord) => ({ ...r, steps: steps.length, saveable: !!routine?.length });
  const find = (id: string) => {
    const r = runs.find((x) => x.runId === id);
    if (!r) throw new Error('That run is no longer in the history.');
    return r;
  };
  return {
    'heyAppu.history': (p) => {
      const q = p.query?.trim().toLowerCase();
      return { runs: runs.filter((r) => !q || [r.request.text, r.answer, r.app].some((t) => t?.toLowerCase().includes(q))).slice(0, p.limit ?? 200).map(summary) };
    },
    'heyAppu.historyRun': (p) => find(p.runId),
    'heyAppu.historyClear': () => { runs = []; return OK; },
    'heyAppu.replay': (p) => { find(p.runId); return { status: 'started', runId: `mock_replay_${Date.now()}` }; },
    'heyAppu.routines': () => ({ routines }),
    'heyAppu.routineSave': (p) => {
      const r = find(p.runId);
      if (!r.routine) throw new Error("This run can't be saved as a routine.");
      const saved: HeyAppuRoutine = { name: p.name.trim(), request: r.request.text, ...(r.app ? { app: r.app } : {}), steps: r.routine, savedAt: Date.now() };
      routines = [...routines.filter((x) => x.name.toLowerCase() !== saved.name.toLowerCase()), saved];
      return saved;
    },
    'heyAppu.routineDelete': (p) => { routines = routines.filter((r) => r.name !== p.name); return OK; },
    'heyAppu.memory': () => memory,
    'heyAppu.memoryClear': () => { memory = { tasks: [], prefs: [] }; return OK; },
    'heyAppu.apps': () => ({ apps: [{ name: 'Mail', bundleId: 'com.apple.mail' }, { name: 'Notes', bundleId: 'com.apple.Notes' }, { name: 'Safari', bundleId: 'com.apple.Safari' }, { name: 'Slack', bundleId: 'com.tinyspeck.slackmacgap' }] }),
  };
}
