/**
 * Hey Appu, offline: how long from the moment the talk key comes up to the first action, with the model, speech and
 * the helper replaced by stand-ins that take as long as told. No network, no screen, no model: it measures our own
 * path (matching, parsing each line as it streams, the gate, sending) and adds the delays the stand-ins are given.
 *
 *   pnpm exec tsx bench/heyappu/run.mts [label] [--runs 20] [--ttft 800] [--line 120] [--stt 150] [--helper 30]
 *                                        [--check 550] [--scale 1] [--json]
 *
 * Three requests:
 *  - `scroll`: "scroll down", an instant command (no model): budget 250 ms to the action.
 *  - `search`: "search for flights to goa", planned: the model's first line after `--ttft` ms, the next ones `--line`
 *    ms apart, each sent as soon as it is parsed, then a done check (`--check` ms): budget 1.3 s to the first action.
 *  - `answer`: "what's the total on this page", planned and answered with `say`: budget 1.3 s to the answer.
 * `--stt`: the last phrase's transcription after release (the phrases before it are transcribed while speaking).
 * `--scale` shrinks every delay (the test runs at 0.05); results are reported at full scale.
 *
 * It uses the real modules from src/main/core/services/heyAppu/ where they exist (grammar.ts `createLineParser`,
 * instant.ts `matchInstant`) and small stand-ins of its own until then; the report says which ran. Results go to
 * results/heyappu-<label>.json.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import type { HeyAppuElementTable, HeyAppuLine, HeyAppuPlanRequest } from '@appubot/protocol';
import type { CreateLineParser, Decider, InstantContext, LineParser, MatchInstant, ParsedLine, PlannerModel } from '../../src/main/core/services/heyAppu/contracts';

const here = dirname(fileURLToPath(import.meta.url));
const modules = resolve(here, '../../src/main/core/services/heyAppu');

export interface BenchOptions {
  runs: number;
  /** ms: the model's first line, the gap between lines, the last phrase's speech to text, one helper send, a done check */
  ttft: number;
  line: number;
  stt: number;
  helper: number;
  check: number;
  /** every delay is multiplied by this; results are divided by it */
  scale: number;
}
export const DEFAULTS: BenchOptions = { runs: 20, ttft: 800, line: 120, stt: 150, helper: 30, check: 550, scale: 1 };

/** Budgets from the end of speech (the spec's, US): to the first action, and to the answer. */
export const BUDGETS = { scroll: 250, search: 1_300, answer: 1_300 } as const;
type Scenario = keyof typeof BUDGETS;

export interface ScenarioResult {
  scenario: Scenario;
  budgetMs: number;
  /** p50 and p95 of release → first action (or answer), and of release → done; ms at full scale */
  first: { p50: number; p95: number };
  done: { p50: number; p95: number };
  /** our own time in it: matching, parsing, gating, bookkeeping (ms, p50, not scaled) */
  ours: number;
  lines: string[];
  pass: boolean;
}
export interface BenchResult { label: string; at: string; options: BenchOptions; parts: { grammar: string; instant: string }; scenarios: ScenarioResult[] }

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const pct = (xs: number[], p: number): number => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))] ?? 0; };

/* ---------- the screen the requests are made on ---------- */

const TABLE: HeyAppuElementTable = {
  id: 'bench-1', frameSeq: 1, app: { pid: 4242, name: 'Bench', bundleId: 'com.appubot.bench' },
  rows: [
    { n: 1, role: 'button', title: 'Back', enabled: true, layer: 'window', x: 12, y: 40, w: 28, h: 28 },
    { n: 2, role: 'button', title: 'Archive', enabled: true, layer: 'window', x: 52, y: 40, w: 72, h: 28 },
    { n: 3, role: 'searchfield', label: 'Search', enabled: true, layer: 'window', x: 400, y: 40, w: 480, h: 30 },
    { n: 4, role: 'button', title: 'Send', enabled: true, layer: 'window', x: 1180, y: 40, w: 72, h: 28 },
    { n: 5, role: 'statictext', value: 'Total ₹4,250', enabled: true, layer: 'window', x: 980, y: 700, w: 200, h: 24 },
  ],
};
const FRAME = { width: 1280, height: 800 };

/** What the stand-in model writes for each planned request. */
const REPLIES: Record<'search' | 'answer', string> = {
  search: 'click #3\ntype #3 "flights to goa"\npress return\ndone "Searched for flights to Goa."\n',
  answer: 'say "The total is ₹4,250."\ndone\n',
};

/* ---------- stand-ins until the real modules exist ---------- */

/** The few lines the bench's own replies use. */
const standInParser: CreateLineParser = (o) => {
  let buffer = '';
  let index = 0;
  const prose: string[] = [];
  const one = (text: string): ParsedLine[] => {
    const s = text.trim();
    if (!s) return [];
    let line: HeyAppuLine | undefined;
    let m: RegExpMatchArray | null;
    if ((m = s.match(/^click #(\d+)$/)) && o.table?.rows.some((r) => r.n === Number(m![1]))) line = { verb: 'elPress', el: Number(m[1]) };
    else if ((m = s.match(/^type #(\d+) "(.*)"$/))) line = { verb: 'elType', el: Number(m[1]), text: m[2]! };
    else if ((m = s.match(/^press ([a-z+]+)$/))) line = { verb: 'press', keys: m[1]!.split('+') };
    else if ((m = s.match(/^say "(.*)"$/))) line = { verb: 'say', text: m[1]! };
    else if ((m = s.match(/^done(?: "(.*)")?$/))) line = { verb: 'done', text: m[1] ?? '' };
    if (!line) { prose.push(s); return []; }
    return [{ ok: true, line, raw: s, index: index++ }];
  };
  return {
    feed(chunk) { buffer += chunk; const out: ParsedLine[] = []; let at: number; while ((at = buffer.indexOf('\n')) >= 0) { out.push(...one(buffer.slice(0, at))); buffer = buffer.slice(at + 1); } return out; },
    flush() { const rest = buffer; buffer = ''; return one(rest); },
    get prose() { return prose; },
  };
};
const standInInstant: MatchInstant = (utterance, context) => {
  const m = utterance.trim().toLowerCase().match(/^scroll (up|down)$/);
  if (!m || !context.pointer) return null;
  return { kind: 'lines', lines: [{ verb: 'scroll', x: context.pointer.x, y: context.pointer.y, dx: 0, dy: m[1] === 'down' ? 3 : -3 }], chip: `Scroll ${m[1]}` };
};

async function real<T>(file: string, name: string): Promise<T | undefined> {
  const path = join(modules, file);
  if (!existsSync(path)) return undefined;
  const mod = (await import(pathToFileURL(path).href)) as Record<string, unknown>;
  return (mod[name] as T | undefined) ?? undefined;
}

/* ---------- stand-ins for the model, the fast check and the helper ---------- */

function scriptedPlanner(reply: string, o: BenchOptions): PlannerModel {
  return {
    id: 'bench', label: 'Bench', company: 'none', space: 'pixels',
    async warm() {},
    async *plan(_request: HeyAppuPlanRequest, signal: AbortSignal) {
      const lines = reply.split(/(?<=\n)/);
      for (const [i, line] of lines.entries()) {
        await sleep((i === 0 ? o.ttft : o.line) * o.scale);
        if (signal.aborted) return;
        // a line arrives in a few chunks, as a model streams it
        const cut = Math.max(1, Math.floor(line.length / 3));
        yield line.slice(0, cut);
        yield line.slice(cut);
      }
    },
    close() {},
  };
}
function scriptedDecider(o: BenchOptions): Decider {
  return { name: 'bench', async decide(questions) { await sleep(o.check * o.scale); return questions.map((q) => ({ name: q.name, probability: 0.9 })); } };
}

/* ---------- one request, timed ---------- */

async function once(scenario: Scenario, o: BenchOptions, parts: { parser: CreateLineParser; instant: MatchInstant }): Promise<{ first: number; done: number; ours: number; lines: string[] }> {
  const t0 = performance.now();
  let ours = 0;
  const timed = <T>(fn: () => T): T => { const a = performance.now(); try { return fn(); } finally { ours += performance.now() - a; } };
  const sent: { at: number; line: HeyAppuLine }[] = [];
  const send = async (line: HeyAppuLine) => { await sleep(o.helper * o.scale); sent.push({ at: performance.now(), line }); };
  const utterance = { scroll: 'scroll down', search: 'search for flights to goa', answer: "what's the total on this page" }[scenario];

  await sleep(o.stt * o.scale);
  const context: InstantContext = { platform: 'mac', pointer: { x: 640, y: 400 }, frame: FRAME, now: Date.now() };
  const match = timed(() => parts.instant(utterance, context));
  let first = Number.NaN;
  if (match?.kind === 'lines') {
    for (const line of match.lines) await send(line);
    first = sent[0]!.at - t0;
    return { first, done: first, ours, lines: sent.map((s) => s.line.verb) };
  }
  const planner = scriptedPlanner(REPLIES[scenario === 'answer' ? 'answer' : 'search'], o);
  const parser = timed(() => parts.parser({ ...FRAME, space: 'pixels', table: TABLE, platform: 'mac' }));
  const request: HeyAppuPlanRequest = timed(() => ({ system: 'bench', text: `${utterance}\n${TABLE.rows.length} rows`, images: [], maxTokens: 600 }));
  const controller = new AbortController();
  let answered = Number.NaN;
  let finished = false;
  // lines go out one after another, in the order they were written, while the model goes on writing
  let queue = Promise.resolve();
  const take = (parsed: ParsedLine[]) => {
    for (const p of parsed) {
      if (!p.ok || finished) continue;
      const line = p.line;
      if (line.verb === 'done') { finished = true; continue; }
      if (line.verb === 'say') { answered = performance.now() - t0; continue; }
      queue = queue.then(() => send(line));
    }
  };
  for await (const chunk of planner.plan(request, controller.signal)) take(timed(() => parser.feed(chunk)));
  take(timed(() => parser.flush()));
  await queue;
  if (scenario === 'search') await scriptedDecider(o).decide([{ name: 'stepDone' }], { text: utterance }, controller.signal);
  first = scenario === 'answer' ? answered : (sent[0]?.at ?? Number.NaN) - t0;
  return { first, done: performance.now() - t0, ours, lines: scenario === 'answer' ? ['say'] : sent.map((s) => s.line.verb) };
}

export async function runBench(label: string, options: Partial<BenchOptions> = {}): Promise<BenchResult> {
  const o = { ...DEFAULTS, ...options };
  const grammar = await real<CreateLineParser>('grammar.ts', 'createLineParser');
  const instant = await real<MatchInstant>('instant.ts', 'matchInstant');
  const parts = { parser: grammar ?? standInParser, instant: instant ?? standInInstant };
  const scenarios: ScenarioResult[] = [];
  for (const scenario of Object.keys(BUDGETS) as Scenario[]) {
    const runs: Awaited<ReturnType<typeof once>>[] = [];
    for (let i = 0; i < o.runs; i++) runs.push(await once(scenario, o, parts));
    const full = (ms: number) => Math.round(ms / o.scale);
    const first = { p50: full(pct(runs.map((r) => r.first), 50)), p95: full(pct(runs.map((r) => r.first), 95)) };
    scenarios.push({
      scenario, budgetMs: BUDGETS[scenario], first,
      done: { p50: full(pct(runs.map((r) => r.done), 50)), p95: full(pct(runs.map((r) => r.done), 95)) },
      ours: Number(pct(runs.map((r) => r.ours), 50).toFixed(3)),
      lines: runs[0]!.lines,
      pass: first.p50 <= BUDGETS[scenario],
    });
  }
  return { label, at: new Date().toISOString(), options: o, parts: { grammar: grammar ? 'grammar.ts' : 'stand-in', instant: instant ? 'instant.ts' : 'stand-in' }, scenarios };
}

function table(r: BenchResult): string {
  const rows = r.scenarios.map((s) => `| ${s.scenario} | ${s.first.p50} | ${s.first.p95} | ${s.done.p50} | ${s.ours} | ${s.budgetMs} | ${s.pass ? 'yes' : 'NO'} | ${s.lines.join(', ')} |`);
  return [`Hey Appu bench "${r.label}" (grammar: ${r.parts.grammar}, instant: ${r.parts.instant}; model first line ${r.options.ttft} ms, speech ${r.options.stt} ms, helper ${r.options.helper} ms)`, '', '| request | first p50 | first p95 | done p50 | ours (ms) | budget | within | lines |', '| --- | --- | --- | --- | --- | --- | --- | --- |', ...rows].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const argv = process.argv.slice(2);
  const flag = (name: keyof BenchOptions): number | undefined => { const i = argv.indexOf(`--${name}`); return i >= 0 && argv[i + 1] ? Number(argv[i + 1]) : undefined; };
  const label = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'run';
  const options: Partial<BenchOptions> = {};
  for (const k of Object.keys(DEFAULTS) as (keyof BenchOptions)[]) { const v = flag(k); if (v !== undefined && Number.isFinite(v)) options[k] = v; }
  const result = await runBench(label, options);
  mkdirSync(join(here, 'results'), { recursive: true });
  writeFileSync(join(here, 'results', `heyappu-${label}.json`), JSON.stringify(result, null, 2));
  console.log(argv.includes('--json') ? JSON.stringify(result, null, 2) : table(result));
}
