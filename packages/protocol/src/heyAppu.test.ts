import { describe, expect, it } from 'vitest';
import { SettingsSchema } from './entities';
import { Events, Methods } from './wire';
import {
  HEY_APPU_ACTING_VERBS, HEY_APPU_ELEMENT_VERBS, HEY_APPU_GUIDE_VERBS, HEY_APPU_QUESTIONS, HEY_APPU_SETTINGS_DEFAULTS, HeyAppuDrawingSchema, HeyAppuLineSchema, HeyAppuPlanEventSchema,
  HEY_APPU_LIVE_EVENT_CHARS, HeyAppuQuestionName, HeyAppuSettingsSchema, HeyAppuStateSchema, heyAppuActs, heyAppuGuideAllows, heyAppuIdle, type HeyAppuLine, type HeyAppuVerb,
} from './heyAppu';

/** one line of every verb */
const LINES: HeyAppuLine[] = [
  { verb: 'move', x: 1, y: 2 },
  { verb: 'click', x: 10, y: 20, button: 'left', count: 1 },
  { verb: 'double', x: 10, y: 20 },
  { verb: 'drag', from: { x: 1, y: 1 }, to: { x: 40, y: 40 } },
  { verb: 'scroll', x: 640, y: 400, dx: 0, dy: 3 },
  { verb: 'type', text: 'flights to goa' },
  { verb: 'press', keys: ['cmd', 'l'] },
  { verb: 'hold', key: 'shift' },
  { verb: 'hold', key: 'mouse', button: 'left' },
  { verb: 'release', key: 'all' },
  { verb: 'wait', ms: 500 },
  { verb: 'inspect', rect: { x: 0, y: 0, w: 200, h: 100 } },
  { verb: 'copy', rect: { x: 0, y: 0, w: 200, h: 100 } },
  { verb: 'say', text: 'The total is ₹4,250.' },
  { verb: 'done', text: '' },
  { verb: 'note', text: 'the search field is #3' },
  { verb: 'task', op: 'add', text: 'archive the newsletter' },
  { verb: 'task', op: 'done', id: 7 },
  { verb: 'open', target: 'https://appu.bot' },
  { verb: 'elPress', el: 3 },
  { verb: 'elType', el: 3, text: 'Goa' },
  { verb: 'elFocus', el: 3 },
  { verb: 'point', x: 400, y: 300, label: 'Settings' },
  { verb: 'elPoint', el: 4 },
  { verb: 'draw', drawing: { shape: 'box', at: { el: 4 }, label: 'Send', options: { color: 'red', keep: true } } },
  { verb: 'handoff', to: 'Claude', text: 'research flights to Goa next week' },
];

describe('Hey Appu lines', () => {
  it('reads every verb, and writes it back the same', () => {
    for (const line of LINES) expect(HeyAppuLineSchema.parse(JSON.parse(JSON.stringify(line)))).toEqual(line);
    const verbs = new Set(LINES.map((l) => l.verb));
    expect(verbs.size).toBe(HeyAppuLineSchema.options.length);
  });

  it('refuses lines out of their limits', () => {
    expect(HeyAppuLineSchema.safeParse({ verb: 'wait', ms: 10_001 }).success).toBe(false);
    expect(HeyAppuLineSchema.safeParse({ verb: 'click', x: 1, y: 1, button: 'left', count: 4 }).success).toBe(false);
    expect(HeyAppuLineSchema.safeParse({ verb: 'type', text: '' }).success).toBe(false);
    expect(HeyAppuLineSchema.safeParse({ verb: 'type', text: 'x'.repeat(2_001) }).success).toBe(false);
    expect(HeyAppuLineSchema.safeParse({ verb: 'elPress', el: 0 }).success).toBe(false);
    expect(HeyAppuLineSchema.safeParse({ verb: 'launch', target: 'x' }).success).toBe(false);
  });

  it('lets Guide show and answer but never act', () => {
    for (const verb of HEY_APPU_GUIDE_VERBS) expect(HEY_APPU_ACTING_VERBS.has(verb)).toBe(false);
    for (const line of LINES) expect(heyAppuGuideAllows(line) && heyAppuActs(line)).toBe(false);
    expect(heyAppuGuideAllows({ verb: 'move', x: 1, y: 1 })).toBe(false);
    expect(heyAppuGuideAllows({ verb: 'open', target: 'Safari' })).toBe(false);
    for (const verb of HEY_APPU_ELEMENT_VERBS) expect((HeyAppuLineSchema.options.map((o) => o.shape.verb.value) as HeyAppuVerb[]).includes(verb)).toBe(true);
  });

  it('draws on a place or an element', () => {
    expect(HeyAppuDrawingSchema.parse({ shape: 'circle', at: { x: 10, y: 10, r: 5 } }).shape).toBe('circle');
    expect(HeyAppuDrawingSchema.parse({ shape: 'step', n: 2, at: { el: 9 }, label: 'Then this' }).shape).toBe('step');
    expect(HeyAppuDrawingSchema.safeParse({ shape: 'step', n: 100, at: { el: 9 } }).success).toBe(false);
    expect(HeyAppuDrawingSchema.safeParse({ shape: 'box', at: { x: 1, y: 1, w: 2, h: 2 }, options: { id: 'has space' } }).success).toBe(false);
  });
});

describe('Settings › Hey Appu', () => {
  it('is off, in Background, for new settings and for saved ones from before it existed', () => {
    expect(SettingsSchema.parse({}).heyAppu).toEqual(HEY_APPU_SETTINGS_DEFAULTS);
    expect(HEY_APPU_SETTINGS_DEFAULTS).toMatchObject({ enabled: false, mode: 'background', driveAllowed: false, confirmations: true, countdownS: 3, speak: false, memory: false });
    expect(SettingsSchema.parse({ theme: 'dark', computer: { background: false } }).heyAppu.enabled).toBe(false);
  });

  it('reads each unreadable field as its default and keeps the rest', () => {
    const h = SettingsSchema.parse({ heyAppu: { enabled: 'yes', mode: 'turbo', countdownS: 99, speak: true, planner: { modelId: 'no-agent' }, appNotes: 'x', consent: [{ company: 'Anthropic', at: 1 }] } }).heyAppu;
    expect(h).toMatchObject({ enabled: false, mode: 'background', countdownS: 3, speak: true, appNotes: [], consent: [{ company: 'Anthropic', at: 1 }] });
    expect(h.planner).toBeUndefined();
  });

  it('round-trips a saved choice', () => {
    const saved = HeyAppuSettingsSchema.parse({
      enabled: true, mode: 'drive', driveAllowed: true, countdownS: 5, tolerance: 'assistive', planner: { providerId: 'appubot-ai', modelId: 'claude-haiku-5-5' },
      fastCheck: { providerId: 'claude-code', modelId: 'haiku' }, limits: { turns: 8 }, appNotes: [{ app: 'com.apple.mail', notes: ['Archive is ⌃⌘A'] }], defaultBot: 'bot_1',
    });
    const again = SettingsSchema.parse(JSON.parse(JSON.stringify(SettingsSchema.parse({ heyAppu: saved })))).heyAppu;
    expect(again).toEqual(saved);
  });

  it('changes only what an update names', () => {
    expect(Methods['settings.update'].params.parse({ heyAppu: { enabled: true } })).toEqual({ heyAppu: { enabled: true } });
    expect(Methods['settings.update'].params.parse({ heyAppu: { planner: { providerId: 'codex' } } })).toEqual({ heyAppu: { planner: { providerId: 'codex' } } });
  });
});

describe('Hey Appu on the wire', () => {
  it('has its methods and events, and an idle state that parses', () => {
    for (const m of ['heyAppu.get', 'heyAppu.warm', 'heyAppu.listen', 'heyAppu.start', 'heyAppu.stop', 'heyAppu.confirm', 'heyAppu.consent', 'heyAppu.mode', 'heyAppu.insert', 'heyAppu.drawn']) expect(m in Methods).toBe(true);
    for (const e of ['heyAppu.state', 'heyAppu.safety', 'heyAppu.draw']) expect(e in Events).toBe(true);
    expect(HeyAppuStateSchema.parse(heyAppuIdle(false))).toEqual(heyAppuIdle(false));
    expect(Methods['heyAppu.start'].params.safeParse({ text: '', origin: 'typed' }).success).toBe(false);
  });

  it('carries Live mode\'s call: its events capped, its state optional', () => {
    for (const m of ['heyAppu.live.start', 'heyAppu.live.event', 'heyAppu.live.next', 'heyAppu.live.stop']) expect(m in Methods).toBe(true);
    const event = Methods['heyAppu.live.event'].params;
    expect(event.safeParse({ callId: 'c1', event: { type: 'response.done', response: { id: 'r1', status: 'completed' } } }).success).toBe(true);
    expect(event.safeParse({ callId: 'c1', event: { type: 'x', blob: 'a'.repeat(HEY_APPU_LIVE_EVENT_CHARS) } }).success).toBe(false);
    expect(event.safeParse({ callId: 'c1', event: ['not', 'an', 'object'] }).success).toBe(false);
    expect(HeyAppuStateSchema.parse({ ...heyAppuIdle(true), live: { callId: 'c1' } }).live).toEqual({ callId: 'c1' });
    expect(HeyAppuStateSchema.parse(heyAppuIdle(true)).live).toBeUndefined();
  });

  it('words every fast-check question once, for every backend', () => {
    expect(Object.keys(HEY_APPU_QUESTIONS).sort()).toEqual([...HeyAppuQuestionName.options].sort());
    expect(HEY_APPU_QUESTIONS.risk.levels).toBe(5);
  });

  it('reads the fast lane stream', () => {
    expect(HeyAppuPlanEventSchema.parse({ type: 'delta', text: 'click #3\n' }).type).toBe('delta');
    expect(HeyAppuPlanEventSchema.parse({ type: 'done', usage: { input: 8_000, output: 40 } }).type).toBe('done');
    expect(HeyAppuPlanEventSchema.safeParse({ type: 'error', code: 'teapot', message: '' }).success).toBe(false);
  });
});
