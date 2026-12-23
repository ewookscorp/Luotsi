import { describe, expect, it } from 'vitest';
import type { HeyAppuAnswer, HeyAppuElement, HeyAppuElementTable } from '@appubot/protocol';
import type { Decider, DecisionInput } from '../contracts';
import { FakeClock, FakeElements, FakeFrames, ScriptedPlanner, TABLE } from '../fakes';
import { createDecider } from '../decider';
import { offlineDecider } from '../decider/offline';
import { createLineParser } from '../grammar';
import { CHOOSER_OPTIONS, LiveResolver, NONE_OF_THESE, chooserOptions, matchRow, plannerGrounder, roleKey, type Grounder } from './resolve';

const never = new AbortController().signal;
const row = (n: number, role: string, name: string, y: number, extra: Partial<HeyAppuElement> = {}): HeyAppuElement => ({ n, role, title: name, enabled: true, layer: 'window', x: 100, y, w: 200, h: 24, ...extra });

class Chooser implements Decider {
  readonly name = 'chooser';
  readonly asked: Array<{ options: readonly string[]; input: DecisionInput }> = [];
  constructor(private readonly pick: (options: readonly string[]) => string | undefined, private readonly probability?: number) {}
  async decide(questions: readonly { name: string; options?: string[] }[], input: DecisionInput): Promise<HeyAppuAnswer[]> {
    const options = questions[0]?.options ?? [];
    this.asked.push({ options, input });
    const choice = this.pick(options);
    return choice ? [{ name: 'target', choice, ...(this.probability !== undefined ? { probability: this.probability } : {}) }] : [];
  }
}

function world(table: HeyAppuElementTable | undefined = TABLE, more: { decider?: Decider; grounder?: Grounder } = {}) {
  const clock = new FakeClock();
  const frames = new FakeFrames(clock);
  const elements = new FakeElements(table);
  const resolver = new LiveResolver({ frames, elements, decider: () => more.decider, grounder: () => more.grounder });
  return { clock, frames, elements, resolver };
}

describe('the element table', () => {
  const rows = [
    row(1, 'AXStaticText', 'Results', 60),
    row(2, 'AXLink', 'Goa beaches guide', 100),
    row(3, 'AXLink', 'Goa hotels', 140),
    row(4, 'AXLink', 'Goa flights', 180),
    row(5, 'AXSearchField', 'Search', 20),
    row(6, 'AXButton', 'Send', 20),
    row(7, 'AXButton', 'Send', 300, { layer: 'sheet' }),
  ];
  it('reads role names however the helper writes them', () => {
    expect(roleKey('AXTextField')).toBe('textfield');
    expect(roleKey('searchfield')).toBe('searchfield');
    expect(roleKey('text_field')).toBe('textfield');
  });
  it('matches on words and role words', () => {
    expect(matchRow('the search field', rows)?.row.n).toBe(5);
    expect(matchRow('hotels', rows)?.row.n).toBe(3);
    expect(matchRow('nothing like it', rows)).toBeUndefined();
  });
  it('prefers a row in an open sheet or dialog when two match equally', () => {
    expect(matchRow('Send button', rows)?.row.n).toBe(7);
  });
  it('counts ordinals in reading order among rows of one role', () => {
    expect(matchRow('second goa link', rows)?.row.n).toBe(3);
    expect(matchRow('the last goa result', rows)?.row.n).toBe(4);
    expect(matchRow('the tenth goa link', rows)).toBeUndefined();
  });
  it('shows the chooser at most 40 options, "none of these" last', () => {
    const many = Array.from({ length: 150 }, (_, i) => row(i + 1, 'button', `Item ${i + 1}`, i * 30));
    const { options, rows: picked } = chooserOptions('item 7', many);
    expect(options).toHaveLength(CHOOSER_OPTIONS);
    expect(options.at(-1)).toBe(NONE_OF_THESE);
    expect(picked).toHaveLength(CHOOSER_OPTIONS - 1);
    expect(options.some((o) => o.endsWith('"Item 7"'))).toBe(true);
  });
});

describe('the tiers', () => {
  it('finds a target in the table first, as its row, without asking anyone', async () => {
    const decider = new Chooser(() => '1. button "Back"');
    const { resolver } = world(TABLE, { decider });
    const f = await resolver.find('the Send button', never);
    expect(f).toMatchObject({ via: 'table', x: 1216, y: 54, label: 'button "Send"', row: { tableId: 't1', element: { n: 4 } } });
    expect(decider.asked).toHaveLength(0);
    expect(resolver.stats.table).toBe(1);
  });
  it('asks the chooser when the words do not match, and takes its pick', async () => {
    const decider = new Chooser((o) => o.find((x) => x.includes('Back')));
    const { resolver } = world(TABLE, { decider });
    const f = await resolver.find('the arrow at the top left', never);
    expect(f).toMatchObject({ via: 'chooser', row: { element: { n: 1 } } });
    expect(decider.asked[0]!.input.text).toContain('the arrow at the top left');
  });
  it('treats "none of these" and a pick below 0.4 as no pick, then asks the grounder', async () => {
    const grounder: Grounder = { name: 'g', locate: async () => ({ x: 640, y: 400 }) };
    for (const decider of [new Chooser(() => NONE_OF_THESE), new Chooser((o) => o[0], 0.3)]) {
      const { resolver } = world(TABLE, { decider, grounder });
      const f = await resolver.find('the arrow at the top left', never);
      expect(f).toMatchObject({ via: 'grounder', x: 640, y: 400, frameSeq: 1 });
      expect(f!.row).toBeUndefined();
    }
  });
  it('goes by the bar through the real fast check when the backend says how sure it is, and takes a pick that says nothing', async () => {
    const grounder: Grounder = { name: 'g', locate: async () => ({ x: 640, y: 400 }) };
    const backend = (probability?: number): Decider => ({
      name: 'backend',
      decide: async (questions) => [{ name: 'target', choice: questions[0]!.options![0]!, ...(probability !== undefined ? { probability } : {}) }],
    });
    const via = async (probability?: number) => {
      const decider = createDecider({ primary: backend(probability), offline: offlineDecider() });
      return (await world(TABLE, { decider, grounder }).resolver.find('the arrow at the top left', never))?.via;
    };
    expect(await via(0.3)).toBe('grounder');
    expect(await via(0.9)).toBe('chooser');
    /* AppuBot AI and a Claude key pick without a probability: "none of these" guards those */
    expect(await via(undefined)).toBe('chooser');
  });
  it('keeps a pick at 0.4 or more', async () => {
    const { resolver } = world(TABLE, { decider: new Chooser((o) => o[0], 0.4) });
    expect((await resolver.find('the arrow at the top left', never))?.via).toBe('chooser');
  });
  it('misses when no tier finds it, and never takes a point off the frame', async () => {
    const { resolver } = world(TABLE, { grounder: { name: 'g', locate: async () => ({ x: 5_000, y: 10 }) } });
    expect(await resolver.find('the arrow at the top left', never)).toBeUndefined();
    expect(resolver.stats.miss).toBe(1);
  });
  it('waits a little for a target that is about to appear', async () => {
    const { resolver, frames, elements, clock } = world({ ...TABLE, rows: [] });
    const later = resolver.find('Send', never, { waitMs: 500 });
    clock.t += 100;
    elements.push({ ...TABLE, id: 't2', frameSeq: 2 });
    frames.next();
    expect((await later)?.row?.tableId).toBe('t2');
  });
});

describe('the grounder over a planner model', () => {
  it('reads the model\'s one line in pixels', async () => {
    const { frames } = world();
    const model = new ScriptedPlanner(['point 300 200\n']);
    const g = plannerGrounder(model, createLineParser, 'mac');
    expect(await g.locate('the logo', frames.latest()!, never)).toEqual({ x: 300, y: 200 });
    expect(model.requests[0]!.images).toHaveLength(1);
    expect(model.requests[0]!.text).toContain('1280x800');
  });
  it('converts the 0–1000 grid', async () => {
    const { frames } = world();
    const g = plannerGrounder(new ScriptedPlanner(['point 500 500'], 'grid', 'Grid', 'Test', 'grid1000'), createLineParser, 'mac');
    expect(await g.locate('the middle', frames.latest()!, never)).toEqual({ x: 640, y: 400 });
  });
  it('takes "not found" as not found', async () => {
    const { frames } = world();
    expect(await plannerGrounder(new ScriptedPlanner(['say "not found"\n']), createLineParser, 'mac').locate('x', frames.latest()!, never)).toBeUndefined();
  });
});

describe('refs read again', () => {
  it('follow their element to the newest table by role and name', async () => {
    const { resolver, frames, elements } = world();
    const f = (await resolver.find('Search', never))!;
    elements.push({ ...TABLE, id: 't2', frameSeq: 2, rows: [{ ...TABLE.rows[1]!, n: 9, y: 80 }] });
    frames.next();
    expect(await resolver.again(f, never)).toMatchObject({ frameSeq: 2, y: 95, row: { tableId: 't2', element: { n: 9 } } });
  });
  it('are gone when their element is', async () => {
    const { resolver, frames, elements } = world();
    const f = (await resolver.find('Search', never))!;
    elements.push({ ...TABLE, id: 't2', frameSeq: 2, rows: [TABLE.rows[0]!] });
    frames.next();
    expect(await resolver.again(f, never)).toBeUndefined();
  });
});
