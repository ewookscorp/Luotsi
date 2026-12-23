import { describe, expect, it } from 'vitest';
import type { HeyAppuCommand, HeyAppuElementTable } from '@appubot/protocol';
import type { Frame } from '../contracts';
import { FakeClock, FakeDecider, FakeElements, FakeFrames, TABLE } from '../fakes';
import { createLineParser } from '../grammar';
import type { LineOutcome } from '../planner';
import { TaskList } from '../tasks';
import { LIVE_TOOLS, LiveAgent, type LiveHost, type LiveOptions } from './agent';
import { LiveResolver } from './resolve';

type Sent = Record<string, unknown>;

function world(opts: LiveOptions = {}, table: HeyAppuElementTable = TABLE) {
  const clock = new FakeClock();
  const frames = new FakeFrames(clock);
  const elements = new FakeElements(table);
  const decider = new FakeDecider({ stepDone: [0.9] });
  const ctl = new AbortController();
  const sent: Sent[] = [];
  const dispatched: HeyAppuCommand[] = [];
  const listeners = new Set<(f: Frame) => void>();
  const said: string[] = [];
  let confirming = false;
  /** each dispatch waits on this when set (a confirm pill up) */
  let gate: Promise<LineOutcome> | undefined;
  const host: LiveHost = {
    runId: 'r1', platform: 'mac', clock, frames, elements, createParser: createLineParser, tasks: new TaskList(), signal: ctl.signal,
    decider: () => decider,
    onFrame: (l) => { listeners.add(l); return () => listeners.delete(l); },
    dispatch: async (cmd) => { dispatched.push(cmd); return gate ? gate : { kind: 'sent', at: clock.now() }; },
    confirming: () => confirming,
    say: (text) => said.push(text),
    sleep: clock.sleep,
  };
  const resolver = new LiveResolver({ frames, elements, decider: () => decider });
  const agent = new LiveAgent(host, { send: (e) => sent.push(e) }, resolver, { tickMs: 0, ...opts });
  const frame = (changed = true): Frame => { const f = frames.next(changed); for (const l of listeners) l(f); return f; };
  const settle = async (): Promise<void> => { for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0)); };
  /** a finished reply with these calls */
  const reply = (id: string, calls: Array<[string, string, unknown]>, status = 'completed'): void => {
    agent.receive({ type: 'response.created', response: { id } });
    for (const [callId, name, args] of calls) agent.receive({ type: 'response.output_item.done', response_id: id, item: { type: 'function_call', status: 'completed', call_id: callId, name, arguments: JSON.stringify(args) } });
    agent.receive({ type: 'response.done', response: { id, status } });
  };
  const outputs = (): Array<{ call_id: string; result: Record<string, unknown> }> => sent
    .filter((e) => e.type === 'conversation.item.create' && (e.item as Sent).type === 'function_call_output')
    .map((e) => ({ call_id: (e.item as Sent).call_id as string, result: JSON.parse((e.item as Sent).output as string) }));
  const images = (): Sent[] => sent.filter((e) => e.type === 'conversation.item.create' && (e.item as Sent).type === 'message');
  return {
    clock, frames, elements, decider, ctl, sent, dispatched, said, agent, host, frame, settle, reply, outputs, images,
    confirm: (on: boolean) => { confirming = on; },
    hold: () => { let open!: (o: LineOutcome) => void; gate = new Promise((r) => { open = r; }); return (o: LineOutcome) => { gate = undefined; open(o); }; },
  };
}

describe('starting', () => {
  it('gives the voice its instructions and tools on the call', () => {
    const w = world();
    w.agent.start();
    const update = w.sent[0] as { type: string; session: { type: string; instructions: string; tools: Array<{ name: string }> } };
    expect(update.type).toBe('session.update');
    expect(update.session.type).toBe('realtime');
    expect(update.session.tools.map((x) => x.name)).toEqual(['act', 'find', 'check', 'say', 'draw', 'task']);
    expect(update.session.tools).toBe(LIVE_TOOLS);
    expect(update.session.instructions).toContain('Never write pixel coordinates');
    w.agent.close();
  });
});

describe('barge-in', () => {
  it('drops the unfinished reply: its call never runs and its words never finish', async () => {
    const w = world();
    const heard: Array<[string, boolean]> = [];
    w.host.said = (text, final) => heard.push([text, final]);
    w.agent.receive({ type: 'response.created', response: { id: 'a' } });
    w.agent.receive({ type: 'response.output_audio_transcript.delta', response_id: 'a', delta: 'Sending it ' });
    w.agent.receive({ type: 'response.output_item.done', response_id: 'a', item: { type: 'function_call', status: 'completed', call_id: 'c1', name: 'act', arguments: JSON.stringify({ lines: ['click @"Send"'] }) } });
    w.agent.receive({ type: 'input_audio_buffer.speech_started' });
    w.agent.receive({ type: 'response.done', response: { id: 'a', status: 'completed' } });
    await w.settle();
    expect(w.dispatched).toHaveLength(0);
    expect(w.outputs()).toHaveLength(0);
    expect(w.sent.some((e) => e.type === 'response.cancel')).toBe(true);
    expect(heard.filter(([, final]) => final)).toEqual([]);
    expect(w.agent.metrics).toMatchObject({ interrupts: 1, droppedCalls: 1 });
    // the next reply is its own, and runs
    w.agent.receive({ type: 'input_audio_buffer.speech_stopped' });
    w.reply('b', [['c2', 'act', { lines: ['press tab'] }]]);
    await w.settle();
    expect(w.dispatched.map((c) => c.raw)).toEqual(['press tab']);
    expect(w.outputs().map((o) => o.call_id)).toEqual(['c2']);
  });
  it('drops a reply that was cancelled or cut short, and a call the reply did not finish writing', async () => {
    const w = world();
    w.reply('a', [['c1', 'act', { lines: ['press tab'] }]], 'cancelled');
    w.reply('b', [['c2', 'act', { lines: ['press tab'] }]], 'incomplete');
    w.agent.receive({ type: 'response.created', response: { id: 'c' } });
    w.agent.receive({ type: 'response.output_item.done', response_id: 'c', item: { type: 'function_call', status: 'incomplete', call_id: 'c3', name: 'act', arguments: '{"lines":["press tab"]}' } });
    w.agent.receive({ type: 'response.done', response: { id: 'c', status: 'completed' } });
    await w.settle();
    expect(w.dispatched).toHaveLength(0);
    expect(w.outputs()).toHaveLength(0);
  });
  it('runs a finished reply\'s calls once, and answers a repeat of one without running it again', async () => {
    const w = world();
    w.reply('a', [['c1', 'act', { lines: ['press tab'] }]]);
    await w.settle();
    w.reply('b', [['c1', 'act', { lines: ['press tab'] }]]);
    await w.settle();
    expect(w.dispatched).toHaveLength(1);
    expect(w.outputs().map((o) => o.result.ok)).toEqual([true, true]);
    expect(w.agent.metrics.repeatedCalls).toBe(1);
    expect(w.sent.filter((e) => e.type === 'response.create')).toHaveLength(2);
  });
});

describe('a pending confirm', () => {
  it('blocks every other tool until the person answers', async () => {
    const w = world();
    const answer = w.hold();
    w.reply('a', [['c1', 'act', { lines: ['click @"Send button"', 'press tab'] }]]);
    await w.settle();
    expect(w.dispatched.map((c) => c.raw)).toEqual(['press #4']);
    w.confirm(true);
    w.reply('b', [
      ['c2', 'act', { lines: ['press return'] }], ['c3', 'draw', { lines: ['circle @"Search"'] }], ['c4', 'find', { target: 'Search' }],
      ['c5', 'check', { question: 'Is it sent?' }], ['c6', 'say', { text: 'hi' }], ['c7', 'task', { op: 'add', text: 'later' }],
    ]);
    await w.settle();
    const refused = w.outputs();
    expect(refused.map((o) => o.call_id)).toEqual(['c2', 'c3', 'c4', 'c5', 'c6', 'c7']);
    expect(refused.every((o) => o.result.ok === false && String(o.result.error).includes('confirm'))).toBe(true);
    expect(w.dispatched).toHaveLength(1);
    expect(w.said).toEqual([]);
    expect(w.decider.asked).toHaveLength(0);
    expect(w.host.tasks.list()).toEqual([]);
    // the person says yes: the batch goes on
    w.confirm(false);
    answer({ kind: 'sent', at: w.clock.now() });
    await w.settle();
    expect(w.dispatched.map((c) => c.raw)).toEqual(['press #4', 'press tab']);
    expect(w.outputs().find((o) => o.call_id === 'c1')?.result).toMatchObject({ ok: true });
  });
  it('a no ends the batch, and a second act while one runs is busy', async () => {
    const w = world();
    const answer = w.hold();
    w.reply('a', [['c1', 'act', { lines: ['click @"Send button"', 'press tab'] }]]);
    await w.settle();
    w.reply('b', [['c2', 'act', { lines: ['press return'] }]]);
    await w.settle();
    expect(w.outputs().find((o) => o.call_id === 'c2')?.result.error).toMatch(/busy/);
    answer({ kind: 'declined' });
    await w.settle();
    expect(w.outputs().find((o) => o.call_id === 'c1')?.result).toMatchObject({ ok: false, error: 'press #4 (the person said no)' });
    expect(w.dispatched).toHaveLength(1);
  });
});

describe('the screen', () => {
  it('sends changed frames about once a second while the person talks', async () => {
    const w = world();
    w.agent.receive({ type: 'input_audio_buffer.speech_started' });
    for (let i = 0; i < 50; i++) { w.clock.t += 100; w.frame(); await w.agent.tick(); }
    expect(w.images().length).toBeGreaterThanOrEqual(4);
    expect(w.images().length).toBeLessThanOrEqual(6);
  });
  it('sends one every 3 s when nothing is going on', async () => {
    const w = world();
    w.clock.t += 10_000;
    for (let i = 0; i < 90; i++) { w.clock.t += 100; w.frame(); await w.agent.tick(); }
    expect(w.images().length).toBeGreaterThanOrEqual(3);
    expect(w.images().length).toBeLessThanOrEqual(4);
  });
  it('goes back to about one a second while a tool works and just after', async () => {
    const w = world();
    w.clock.t += 10_000;
    w.reply('a', [['c1', 'say', { text: 'hi' }]]);
    await w.settle();
    for (let i = 0; i < 40; i++) { w.clock.t += 100; w.frame(); await w.agent.tick(); }
    expect(w.images().length).toBeGreaterThanOrEqual(4);
  });
  it('skips an unchanged screen until the keep-alive, and sends nothing while frames are held', async () => {
    const w = world();
    w.frame();
    await w.agent.tick();
    expect(w.images()).toHaveLength(1);
    for (let i = 0; i < 50; i++) { w.clock.t += 1_000; w.frame(false); await w.agent.tick(); }
    expect(w.images()).toHaveLength(1);
    w.clock.t += 11_000;
    await w.agent.tick();
    expect(w.images()).toHaveLength(2);
    w.frames.heldNow = { reason: 'focus-unknown', since: w.clock.now() };
    for (let i = 0; i < 100; i++) { w.clock.t += 1_000; w.frame(); await w.agent.tick(); }
    expect(w.images()).toHaveLength(2);
  });
  it('keeps only the newest two pictures in the conversation', async () => {
    const w = world();
    for (let i = 0; i < 4; i++) { w.clock.t += 3_000; w.frame(); await w.agent.tick(); }
    const ids = w.images().map((e) => (e.item as Sent).id);
    expect(ids).toHaveLength(4);
    expect(w.sent.filter((e) => e.type === 'conversation.item.delete').map((e) => e.item_id)).toEqual(ids.slice(0, 2));
  });
  it('does not send a picture too big for the channel', async () => {
    const w = world({ maxImageChars: 4 });
    w.frame();
    await w.agent.tick();
    expect(w.images()).toHaveLength(0);
    expect(w.agent.metrics.framesTooBig).toBe(1);
  });
});

describe('targets', () => {
  it('acts on table rows: a plain click presses the row, typing goes into it', async () => {
    const w = world();
    w.reply('a', [['c1', 'act', { lines: ['click @"Send button"', 'type @"search field" "goa"', 'press return'] }]]);
    await w.settle();
    expect(w.dispatched.map((c) => c.raw)).toEqual(['press #4', 'type #3 "goa"', 'press return']);
    expect(w.dispatched[0]).toMatchObject({ origin: 'live', frameSeq: 1, line: { verb: 'elPress', el: 4 }, element: { n: 4, title: 'Send' } });
    expect(new Set(w.dispatched.map((c) => c.id)).size).toBe(3);
  });
  it('uses the row\'s centre for pointer steps that need a place', async () => {
    const w = world();
    w.reply('a', [['c1', 'act', { lines: ['double @"Send button"', 'scroll @"search field" 0 5'] }]]);
    await w.settle();
    expect(w.dispatched.map((c) => c.raw)).toEqual(['double 1216 54', 'scroll 640 55 0 5']);
  });
  it('find gives a ref and circles it; the ref follows its element to a newer table', async () => {
    const w = world();
    w.reply('a', [['c1', 'find', { target: 'the search field' }]]);
    await w.settle();
    expect(w.outputs()[0]!.result).toMatchObject({ ok: true, found: true, ref: 't1', label: 'searchfield "Search"', via: 'table' });
    expect(w.dispatched[0]!.line).toMatchObject({ verb: 'draw', drawing: { shape: 'circle', at: { el: 3 } } });
    w.elements.push({ ...TABLE, id: 't2', frameSeq: 2, rows: [{ ...TABLE.rows[1]!, n: 7 }] });
    w.frame();
    w.reply('b', [['c2', 'act', { lines: ['type @t1 "goa"'] }]]);
    await w.settle();
    expect(w.dispatched[1]).toMatchObject({ raw: 'type #7 "goa"', frameSeq: 2, element: { n: 7 } });
    w.elements.push({ ...TABLE, id: 't3', frameSeq: 3, rows: [TABLE.rows[0]!] });
    w.frame();
    w.reply('c', [['c3', 'act', { lines: ['type @t1 "goa"'] }]]);
    await w.settle();
    expect(w.outputs().find((o) => o.call_id === 'c3')?.result).toMatchObject({ ok: false, error: 't1 is no longer on the screen: find it again' });
    expect(w.dispatched).toHaveLength(2);
  });
  it('refuses raw coordinates and unknown refs, and says when a target is not there', async () => {
    const w = world();
    w.reply('a', [['c1', 'act', { lines: ['click 300 200'] }], ['c2', 'act', { lines: ['click @t9'] }], ['c3', 'act', { lines: ['click @"Purchase button"'] }]]);
    await w.settle();
    const r = w.outputs();
    expect(r[0]!.result.error).toMatch(/not coordinates/);
    expect(r[1]!.result.error).toBe('there is no ref t9');
    expect(r[2]!.result.error).toBe('couldn\'t find "Purchase button" on the screen');
    expect(w.dispatched).toHaveLength(0);
  });
  it('keeps act to acting steps and draw to drawings', async () => {
    const w = world();
    w.reply('a', [['c1', 'act', { lines: ['say "hi"'] }], ['c2', 'draw', { lines: ['press return'] }], ['c3', 'draw', { lines: ['box @"Send button" "here"'] }]]);
    await w.settle();
    const r = w.outputs();
    expect(r[0]!.result.ok).toBe(false);
    expect(r[1]!.result.ok).toBe(false);
    expect(r[2]!.result.ok).toBe(true);
    expect(w.dispatched.map((c) => c.line.verb)).toEqual(['draw']);
    expect(w.dispatched[0]!.line).toMatchObject({ drawing: { shape: 'box', at: { el: 4 }, label: 'here' } });
  });
});

describe('the other tools', () => {
  it('check asks the fast check on the screen after the last step', async () => {
    const w = world();
    w.reply('a', [['c1', 'check', { question: 'Is the message sent?' }]]);
    await w.settle();
    expect(w.outputs()[0]!.result).toEqual({ ok: true, answer: 'yes', probability: 0.9 });
    expect(w.decider.asked[0]).toMatchObject({ name: 'stepDone', input: { text: 'Is the message sent?' } });
    expect(w.decider.asked[0]!.input.images).toHaveLength(1);
  });
  it('say shows the text, task keeps the list', async () => {
    const w = world();
    w.reply('a', [['c1', 'say', { text: 'Done' }], ['c2', 'task', { op: 'add', text: 'Book the hotel' }], ['c3', 'task', { op: 'list' }]]);
    await w.settle();
    expect(w.said).toEqual(['Done']);
    expect(w.outputs()[2]!.result).toMatchObject({ ok: true, tasks: [{ title: 'Book the hotel' }] });
  });
  it('a stop ends it: nothing more runs or goes out', async () => {
    const w = world();
    w.ctl.abort();
    w.reply('a', [['c1', 'act', { lines: ['press tab'] }]]);
    w.frame();
    await w.agent.tick();
    await w.settle();
    expect(w.sent).toHaveLength(0);
    expect(w.dispatched).toHaveLength(0);
  });
});
