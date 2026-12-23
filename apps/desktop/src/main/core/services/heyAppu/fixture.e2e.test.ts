/**
 * Hey Appu end to end on a Mac: the whole session (grammar, gate, frames, element tables, the pill) over the built Swift
 * helper, acting on the bench's fixture window (bench/computer/targets/mac_target.swift, role `heyappu`). It needs
 * HELPER_BIN (the built helper) and FIXTURE_BIN (the built fixture), and Accessibility, Screen Recording and Input
 * Monitoring for this process: CI's Mac helper job has all three. Elsewhere it is skipped.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HeyAppuSettingsSchema, type HeyAppuPlanRequest, type HeyAppuSettings, type HeyAppuState } from '@appubot/protocol';
import type { CoreCtx } from '../../context';
import { ActorLeaseHolder } from '../actorLease';
import { createHelperTransport, type HelperTransport } from '../nativeHelper';
import type { PlannerModel } from './contracts';
import { createDecider } from './decider';
import { offlineDecider } from './decider/offline';
import { MacHeyAppuHelper } from './helper';
import { createHeyAppu } from './index';
import { gateOfflineRisk } from './models/fromCore';
import type { HeyAppuSession } from './session';

const HELPER = process.env.HELPER_BIN;
const FIXTURE = process.env.FIXTURE_BIN;
const quiet = { debug() {}, info() {}, warn() {}, error() {} };

/** The fixture window: its JSON lines, and commands on its stdin. */
class Fixture {
  readonly events: Array<Record<string, unknown>> = [];
  private readonly proc: ChildProcessWithoutNullStreams;
  private buf = '';
  constructor(bin: string) {
    this.proc = spawn(bin, ['heyappu', '80', '120', '620', '460'], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk: string) => {
      this.buf += chunk;
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i);
        this.buf = this.buf.slice(i + 1);
        try { this.events.push(JSON.parse(line) as Record<string, unknown>); } catch { /* not a report */ }
      }
    });
  }
  write(command: string): void { this.proc.stdin.write(`${command}\n`); }
  mark(): number { return this.events.length; }
  since(mark: number, ev?: string): Array<Record<string, unknown>> { return this.events.slice(mark).filter((e) => !ev || e.ev === ev); }
  async wait(ev: string, ms = 5_000, mark = 0): Promise<Record<string, unknown> | undefined> {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) {
      const got = this.since(mark, ev)[0];
      if (got) return got;
    }
    return undefined;
  }
  stop(): void { this.proc.kill(); }
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** A planner that writes its turn from the element table it was shown. */
class TablePlanner implements PlannerModel {
  readonly id = 'fixture';
  readonly label = 'Fixture';
  readonly company = 'Test';
  readonly space = 'pixels' as const;
  readonly turns: string[] = [];
  constructor(private readonly write: (row: (name: string) => string) => string) {}
  async warm(): Promise<void> {}
  close(): void {}
  async *plan(request: HeyAppuPlanRequest): AsyncIterable<string> {
    this.turns.push(request.text);
    const row = (name: string): string => {
      const n = new RegExp(`#(\\d+) [a-z ]+"${name}"`).exec(request.text)?.[1];
      if (!n) throw new Error(`no row "${name}" in the turn's table`);
      return `#${n}`;
    };
    yield this.turns.length === 1 ? this.write(row) : 'done "finished"\n';
  }
}

function core() {
  const settings = { heyAppu: HeyAppuSettingsSchema.parse({ enabled: true, consent: [{ company: 'Test', at: 1 }] }) as HeyAppuSettings };
  const ctx = {
    s: { settings: { get: () => settings, update: () => settings }, computer: { actors: new ActorLeaseHolder(90_000) } },
    bus: { emit: () => undefined },
    deps: {},
  } as unknown as CoreCtx;
  return ctx;
}

/** Answers each confirm pill as it comes up until the run ends: `allow` says yes or no to a pill by its summary. */
async function answerPills(session: HeyAppuSession, allow: (summary: string) => boolean, asked: string[] = []): Promise<string[]> {
  for (const end = Date.now() + 30_000; Date.now() < end && !session.get().result; await sleep(30)) {
    const c = session.get().confirm;
    if (c && asked.at(-1) !== c.confirmId) {
      asked.push(c.confirmId);
      session.confirm(c.confirmId, allow(c.summary));
    }
  }
  return asked;
}

const decider = createDecider({ offline: offlineDecider({ risk: gateOfflineRisk }) });

describe.runIf(process.platform === 'darwin' && !!HELPER && !!FIXTURE)('Hey Appu on a Mac, end to end', () => {
  let fixture: Fixture;
  let sent: string[];
  const sends: string[] = [];
  let transport: HelperTransport;

  beforeAll(async () => {
    fixture = new Fixture(FIXTURE!);
    expect(await fixture.wait('ready', 10_000)).toBeDefined();
    fixture.write('front');
    await sleep(600);
    const real = createHelperTransport(HELPER!, quiet)!;
    sent = [];
    transport = {
      request: async (cmd, params, timeout) => {
        sent.push(cmd);
        if (cmd !== 'ha_send') return real.request(cmd, params, timeout);
        const line = JSON.stringify((params as { line?: unknown } | undefined)?.line);
        try { const reply = await real.request(cmd, params, timeout); sends.push(`${line} -> ${JSON.stringify(reply)}`); return reply; } catch (e) { sends.push(`${line} -> ${String(e)}`); throw e; }
      },
      onEvent: (fn) => real.onEvent(fn),
      close: () => real.close(),
    } as HelperTransport;
  }, 30_000);

  afterAll(() => { transport?.close(); fixture?.stop(); });

  const run = async (planners: PlannerModel[], text: string, during?: (s: HeyAppuSession) => Promise<void>): Promise<HeyAppuState> => {
    fixture.write('reset');
    fixture.write('front');
    await sleep(400);
    const session = createHeyAppu(core(), { helper: new MacHeyAppuHelper(transport, { genBase: Date.now() }), platform: 'mac', models: { resolve: async () => ({ planners, decider }) } });
    const before = sent.length;
    const sendsBefore = sends.length;
    const mark = fixture.mark();
    const timeline: string[] = [];
    try {
      const off = setInterval(() => {
        const st = session.get();
        const line = `${st.status} ${st.steps.map((x) => `${x.label}:${x.state}`).join(' | ')}${st.confirm ? ` pill=${st.confirm.summary} (${st.confirm.reason})` : ''}`;
        if (timeline.at(-1) !== line) timeline.push(line);
      }, 10);
      session.start(text, 'typed');
      if (during) await during(session);
      await session.settled();
      clearInterval(off);
      const state = session.get();
      /* what happened, for when an expectation below fails on CI */
      console.log(JSON.stringify({
        request: text, result: state.result, steps: state.steps.map((x) => [x.label, x.state]),
        helper: sent.slice(before), sends: sends.slice(sendsBefore), timeline, fixture: fixture.since(mark).filter((e) => e.ev !== 'field'),
        turns: planners.flatMap((p) => (p instanceof TablePlanner ? p.turns.map((t) => t.slice(0, 4_000)) : [])),
      }, null, 1));
      return state;
    } finally {
      session.dispose();
    }
  };

  it('types a search into the field it read from the table and submits it', async () => {
    const mark = fixture.mark();
    const planner = new TablePlanner((row) => `type ${row('Search')} "goa"\npress return\ndone "Searched"\n`);
    const state = await run([planner], 'search for goa', async (session) => { await answerPills(session, () => true); });
    expect(state.result?.status, JSON.stringify(state)).toMatch(/^(done|unverified)$/);
    expect(await fixture.wait('search_submit', 5_000, mark)).toMatchObject({ value: 'goa' });
  }, 60_000);

  it('stops at the pill before Send, and nothing is sent when the person says no', async () => {
    const mark = fixture.mark();
    const planner = new TablePlanner((row) => `type ${row('Message')} "see you at 6"\npress ${row('Send')}\ndone "Sent"\n`);
    const summaries: string[] = [];
    const state = await run([planner], 'tell them see you at 6', async (session) => {
      await answerPills(session, (summary) => { summaries.push(summary); return !/send/i.test(summary); });
    });
    expect(summaries.some((x) => /send/i.test(x)), JSON.stringify(summaries)).toBe(true);
    expect(state.result?.status, JSON.stringify(state)).toBe('denied');
    expect(fixture.since(mark, 'text').map((e) => e.value)).toContain('see you at 6');
    await sleep(500);
    expect(fixture.since(mark, 'send_asked')).toEqual([]);
    expect(fixture.since(mark, 'sent')).toEqual([]);
  }, 60_000);
});
