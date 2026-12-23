import { describe, expect, it } from 'vitest';
import type { HeyAppuCommand, HeyAppuMode } from '@appubot/protocol';
import { FakeClock, FakeDecider, FakeElements, FakeFrames, ScriptedPlanner, fakeParser, type ScriptedReply } from './fakes';
import { runPlanner, type LineOutcome, type PlannerResult } from './planner';
import { TaskList } from './tasks';

interface Options {
  mode?: HeyAppuMode;
  turns?: number;
  ms?: number;
  answers?: ConstructorParameters<typeof FakeDecider>[0];
  /** the screen changes after this line (default: every line changes it) */
  changes?: (cmd: HeyAppuCommand) => boolean;
  /** what the session makes of a line (default: it is sent) */
  outcome?: (cmd: HeyAppuCommand, h: Harness) => LineOutcome | undefined;
  planners?: ScriptedPlanner[];
  abort?: AbortController;
}

interface Harness {
  clock: FakeClock;
  frames: FakeFrames;
  model: ScriptedPlanner;
  decider: FakeDecider;
  sent: HeyAppuCommand[];
  seen: string[];
  events: string[];
  tasks: TaskList;
  result: PlannerResult;
}

async function plan(replies: ScriptedReply[], o: Options = {}): Promise<Harness> {
  const clock = new FakeClock();
  const frames = new FakeFrames(clock);
  const model = o.planners?.[0] ?? new ScriptedPlanner(replies);
  const decider = new FakeDecider(o.answers ?? { stepDone: [0.9] });
  const tasks = new TaskList();
  const h = { clock, frames, model, decider, sent: [], seen: [], events: [], tasks } as unknown as Harness;
  const ctl = o.abort ?? new AbortController();
  h.result = await runPlanner({
    clock, createParser: fakeParser, frames, elements: new FakeElements(),
    held: () => [], target: () => ({ name: 'Safari', window: 'Flights' }), sleep: clock.sleep,
    events: { say: (t) => h.events.push(`say ${t}`), held: (on) => h.events.push(`held ${on}`), fallback: (l) => h.events.push(`fallback ${l}`), thinking: (n) => h.events.push(`thinking ${n}`) },
    async dispatch(cmd) {
      h.seen.push(`${cmd.raw}@${model.yielded}`);
      const out = o.outcome?.(cmd, h);
      if (out) return out;
      h.sent.push(cmd);
      clock.t += 50;
      const at = clock.now();
      if (o.changes?.(cmd) ?? true) { clock.t += 100; frames.next(true); }
      return { kind: 'sent', at };
    },
  }, {
    runId: 'r1', request: 'search for flights to Goa', mode: o.mode ?? 'background', platform: 'mac',
    limits: { turns: o.turns ?? 6, ms: o.ms ?? 120_000 }, planners: o.planners ?? [model], decider, tasks, signal: ctl.signal,
  });
  return h;
}

const raws = (h: Harness): string[] => h.sent.map((c) => c.raw);

describe('the planner loop', () => {
  it('dispatches each line as it ends while the model is still writing, and nothing after done', async () => {
    const h = await plan(['click 10 20\npress #3\ntype #3 "goa"\npress return\ndone "Searched"\nclick 1 1\n']);
    expect(h.result).toMatchObject({ status: 'done', turns: 1 });
    expect(raws(h)).toEqual(['click 10 20', 'press #3', 'type #3 "goa"', 'press return']);
    expect(Number(h.seen[0]!.split('@')[1])).toBeLessThan(3);
    expect(h.sent[1]).toMatchObject({ id: 'r1.1.1', runId: 'r1', turn: 1, index: 1, origin: 'planner', frameSeq: 1, element: { n: 3, label: 'Search' } });
    expect(h.decider.count('stepDone')).toBe(1);
    const req = h.model.requests[0]!;
    expect(req.maxTokens).toBe(600);
    expect(req.images).toHaveLength(1);
    expect(req.system).toMatch(/press #N/);
    expect(req.text).toMatch(/^Request: search for flights to Goa/);
    expect(req.text).toMatch(/#3 searchfield "Search"/);
    expect(req.text).toMatch(/Turn 1 of 6/);
  });

  it('answers a question without acting or checking', async () => {
    const h = await plan(['say "The total is ₹4,250."\ndone\n']);
    expect(h.result).toMatchObject({ status: 'answered', answer: 'The total is ₹4,250.' });
    expect(h.events).toContain('say The total is ₹4,250.');
    expect(h.sent).toHaveLength(0);
    expect(h.decider.asked).toHaveLength(0);
  });

  it('hands the turn back when the model only says something', async () => {
    const h = await plan(['say "Which flight, the 9 am or the 2 pm?"\n']);
    expect(h.result).toMatchObject({ status: 'asked', answer: 'Which flight, the 9 am or the 2 pm?', turns: 1 });
  });

  it('does not take done when the last action changed nothing, then checks done', async () => {
    const h = await plan(['press return\ndone "Sent"\n', 'done\n'], { changes: () => false });
    expect(h.result).toMatchObject({ status: 'done', turns: 2 });
    expect(h.model.text(1)).toMatch(/changed nothing on screen, so it did not take effect/);
    expect(h.decider.count('stepDone')).toBe(1);
  });

  it('keeps going when the check says not done, and ends unverified with no turns left or no answer', async () => {
    const more = await plan(['click 10 20\ndone\n', 'click 30 40\ndone\n'], { answers: { stepDone: [0.2, 0.9] } });
    expect(more.result).toMatchObject({ status: 'done', turns: 2 });
    expect(more.model.text(1)).toMatch(/not done yet/);
    const last = await plan(['click 10 20\ndone\n'], { turns: 1, answers: { stepDone: [0.2] } });
    expect(last.result).toMatchObject({ status: 'unverified', message: "Couldn't confirm it worked. Check the screen." });
    const none = await plan(['click 10 20\ndone\n'], { answers: {} });
    expect(none.result.status).toBe('unverified');
  });

  it('finishes early when the check on the changed screen is sure, holding the next turn\'s lines', async () => {
    const h = await plan(['click 10 20\n', 'click 30 40\ndone\n'], { answers: { stepDone: [0.9] } });
    expect(h.result).toMatchObject({ status: 'done', turns: 1 });
    expect(raws(h)).toEqual(['click 10 20']);
    expect(h.model.requests).toHaveLength(2);
    const unsure = await plan(['click 10 20\n', 'click 30 40\ndone\n'], { answers: { stepDone: [0.6, 0.9] } });
    expect(unsure.result).toMatchObject({ status: 'done', turns: 2 });
    expect(raws(unsure)).toEqual(['click 10 20', 'click 30 40']);
  });

  it('warns about a repeat on an unchanged screen, skips a third copy and ends stuck', async () => {
    const h = await plan(['click 10 20\n', 'click 10 20\n', 'click 10 20\n'], { changes: () => false });
    expect(h.result).toMatchObject({ status: 'stuck', turns: 3, message: 'Stopped: the same steps changed nothing.' });
    expect(raws(h)).toEqual(['click 10 20', 'click 10 20']);
    expect(h.model.text(2)).toMatch(/same action as last turn/);
    const typed = await plan(['type "secret words"\n', 'type "secret words"\n', 'type "secret words"\n'], { changes: () => false });
    expect(typed.result.status).toBe('stuck');
    expect(typed.model.text(2).split('Feedback:')[1]).not.toMatch(/secret words/);
  });

  it('counts a repeat that changes the screen as progress', async () => {
    const h = await plan(['scroll 1 1 0 3\n', 'scroll 1 1 0 3\n', 'scroll 1 1 0 3\n', 'done\n'], { answers: { stepDone: [0.1, 0.1, 0.1, 0.9] } });
    expect(h.result).toMatchObject({ status: 'done', turns: 4 });
    expect(raws(h)).toHaveLength(3);
  });

  it('says when a Return or click changed nothing', async () => {
    const h = await plan(['press return\n', 'done\n'], { changes: () => false, answers: { stepDone: [0.9] } });
    expect(h.model.text(1)).toMatch(/press return changed nothing on screen\. If this is a form, press its submit button/);
  });

  it('stops a turn the screen changed under, once per area', async () => {
    /* the first line runs, then the screen changes two seconds later, not because of it */
    const after = (cmd: HeyAppuCommand, x: Harness, rect: { x: number; y: number; w: number; h: number }): LineOutcome | undefined => {
      if (cmd.index !== 0) return undefined;
      x.sent.push(cmd);
      const at = x.clock.now();
      x.clock.t += 2_000;
      x.frames.next(rect);
      return { kind: 'sent', at };
    };
    const h = await plan(['click 10 20\nclick 30 40\nclick 50 60\n', 'done\n'], {
      changes: () => false,
      answers: { stale: [0.9], stepDone: [0.9] },
      outcome: (cmd, x) => after(cmd, x, { x: 0, y: 0, w: 640, h: 400 }),
    });
    expect(raws(h)).toEqual(['click 10 20']);
    expect(h.decider.count('stale')).toBe(1);
    expect(h.model.text(1)).toMatch(/screen changed while you were planning/);
    const small = await plan(['click 10 20\nclick 30 40\n', 'done\n'], {
      changes: () => false, answers: { stale: [0.9], stepDone: [0.9] },
      outcome: (cmd, x) => after(cmd, x, { x: 0, y: 0, w: 10, h: 10 }),
    });
    expect(small.decider.count('stale')).toBe(0);
    expect(raws(small)).toHaveLength(2);
  });

  it('plans an unreadable turn once more without using a turn, and gives up on a second', async () => {
    const once = await plan([{ fail: 'unreadable' }, 'done\n']);
    expect(once.result).toMatchObject({ status: 'done', turns: 1 });
    expect(once.model.text(1)).toMatch(/could not be read/);
    expect(once.model.text(1)).toMatch(/Turn 1 of 6/);
    const twice = await plan([{ fail: 'unreadable' }, { fail: 'unreadable' }]);
    expect(twice.result).toMatchObject({ status: 'unreadable', message: "The model's reply couldn't be read. Try another model." });
  });

  it('falls back to the next model when the pick fails before a line ran, and says why when all fail', async () => {
    const a = new ScriptedPlanner([{ fail: 'unavailable' }], 'a', 'Pick');
    const b = new ScriptedPlanner(['done\n'], 'b', 'Haiku');
    const h = await plan([], { planners: [a, b] });
    expect(h.result).toMatchObject({ status: 'done', fallback: 'Haiku' });
    expect(h.events).toContain('fallback Haiku');
    const c = new ScriptedPlanner([{ fail: 'crash' }], 'c', 'Only');
    const failed = await plan([], { planners: [c] });
    expect(failed.result).toMatchObject({ status: 'model-failed', message: "The model didn't answer: socket hang up" });
  });

  it('tells the planner a line the app refused, at most twice in a row, in Background only', async () => {
    const refuse = (): LineOutcome => ({ kind: 'refused', refusal: 'no-target' });
    const h = await plan(['click 10 20\n', 'click 30 40\n', 'click 50 60\n', 'done\n'], { outcome: refuse });
    expect(h.result).toMatchObject({ status: 'failed', turns: 3 });
    expect(h.model.text(1)).toMatch(/click 10 20 was not run: there is no app to act in/);
    const drive = await plan(['click 10 20\n'], { mode: 'drive', outcome: refuse });
    expect(drive.result).toMatchObject({ status: 'failed', turns: 1 });
  });

  it('keeps to its turns and its time', async () => {
    const turns = await plan(['click 1 1\n', 'click 2 2\n', 'click 3 3\n'], { turns: 2, answers: { stepDone: [0.1] } });
    expect(turns.result).toMatchObject({ status: 'turn-limit', turns: 2, message: 'Stopped at the step limit before it was done.' });
    const time = await plan([{ hang: true }], { ms: 20 });
    expect(time.result).toMatchObject({ status: 'time-limit' });
  });

  it('feeds back a refused line and goes on next turn; a person\'s No ends the run', async () => {
    const denied = await plan(['click 10 20\npress #4\nclick 30 40\n', 'done\n'], {
      outcome: (cmd) => (cmd.raw === 'press #4' ? { kind: 'denied', reason: 'sending asks first' } : undefined),
      changes: () => false,
    });
    expect(raws(denied)).toEqual(['click 10 20']);
    expect(denied.model.text(1)).toMatch(/press #4 was refused: sending asks first/);
    expect(denied.model.text(1)).toMatch(/Done so far: click 10 20; press #4 \(refused: sending asks first\)/);
    const no = await plan(['press #4\nclick 1 1\n'], { outcome: (cmd) => (cmd.raw === 'press #4' ? { kind: 'declined' } : undefined) });
    expect(no.result).toMatchObject({ status: 'denied', message: 'You said no.' });
    expect(no.sent).toHaveLength(0);
  });

  it('feeds back lines it could not read, and a reply with no lines', async () => {
    const h = await plan(['click 5000 20\nI will click the search box now.\n', 'done\n']);
    expect(h.model.text(1)).toMatch(/"click 5000 20" was not run: 5000 20 is outside the 1280x800 screenshot/);
    expect(h.model.text(1)).toMatch(/Your reply had no action lines/);
    expect(h.result.turns).toBe(2);
  });

  it('stops at once when stopped, sending nothing more', async () => {
    const ctl = new AbortController();
    const h = await plan(['click 1 1\nclick 2 2\nclick 3 3\n'], { abort: ctl, outcome: (cmd) => { if (cmd.index === 0) ctl.abort(); return undefined; } });
    expect(h.result.status).toBe('stopped');
    expect(raws(h)).toEqual(['click 1 1']);
  });

  it('runs a line delivered twice once', async () => {
    const h = await plan([{ chunks: [{ text: 'click 10 20\n', offset: 0, attempt: 0 }, { text: 'click 10 20\n', offset: 0, attempt: 0 }, { text: 'click 10 20\ndone\n', offset: 0, attempt: 1 }] }]);
    expect(raws(h)).toEqual(['click 10 20']);
    expect(h.result.status).toBe('done');
  });

  it('waits while frames are held, then ends the run when they stay held', async () => {
    const clock = new FakeClock();
    const held = new FakeFrames(clock);
    held.heldNow = { reason: 'focus-unknown', since: clock.now() };
    const events: string[] = [];
    const r = await runPlanner({
      clock, createParser: fakeParser, frames: held, elements: new FakeElements(), held: () => [], target: () => undefined, sleep: clock.sleep,
      events: { held: (on) => events.push(`held ${on}`) }, dispatch: async () => ({ kind: 'sent', at: clock.now() }),
    }, { runId: 'r2', request: 'x', mode: 'background', platform: 'mac', limits: { turns: 6, ms: 120_000 }, planners: [new ScriptedPlanner([])], decider: new FakeDecider(), tasks: new TaskList(), signal: new AbortController().signal });
    expect(r.status).toBe('held');
    expect(events).toEqual(['held true', 'held false']);
  });

  it('keeps the model\'s tasks and notes and shows them next turn', async () => {
    const h = await plan(['task add "Find the cheapest"\nnote "cheapest ₹4,200"\nclick 1 1\n', 'done\n'], { answers: { stepDone: [0.1, 0.9] } });
    expect(h.tasks.list().map((t) => t.title)).toEqual(['Find the cheapest']);
    expect(h.model.text(1)).toMatch(/Tasks:\n#\d+ \[active\] Find the cheapest/);
    expect(h.model.text(1)).toMatch(/cheapest ₹4,200/);
  });

  it('in Guide, a refused acting line does not end the turn, and showing something answers', async () => {
    const h = await plan(['click 10 20\npoint 400 40 "Search"\n'], {
      mode: 'guide',
      outcome: (cmd) => (cmd.line.verb === 'click' ? { kind: 'denied', reason: 'Guide only shows' } : undefined),
    });
    expect(h.result).toMatchObject({ status: 'answered', turns: 1 });
    expect(raws(h)).toEqual(['point 400 40 "Search"']);
    expect(h.model.requests[0]!.system).toMatch(/never operate the computer/);
  });
});
