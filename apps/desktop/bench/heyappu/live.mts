/**
 * Hey Appu on a real model: how long from sending a planner turn to the first action line, on three recorded screens,
 * with the app's own prompt, planner and grammar. Each turn is what the app sends: the system prompt for Background
 * on a Mac, the turn's text with the element table, and the 1280x800 frame.
 *
 *   ANTHROPIC_API_KEY=… pnpm exec tsx bench/heyappu/live.mts [label] [--runs 10] [--model haiku] [--json]
 *
 * Scenes (scenes/<name>.jpg and .json, made-up screens whose element table matches the picture):
 *  - `flights`: "search for flights to goa" on a flight-search page with a popover open.
 *  - `mail`: "archive this email" in a mail app.
 *  - `cart`: "what's the total on this page" on a checkout page (answered with `say`).
 * Per scene: one warm-up turn (not counted), then `--runs` turns one after another on a kept-alive connection.
 * Measured per turn: the first streamed text, the first finished line the grammar accepts (the first action), and the
 * whole reply. Results go to results/heyappu-live-<label>.json. Cost: about $0.0006 a turn on Haiku 5.5.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { HEY_APPU_LIMITS, type HeyAppuElement, type HeyAppuElementTable, type HeyAppuPlanRequest } from '@appubot/protocol';
import { renderTable } from '../../src/main/core/services/heyAppu/elements';
import { createLineParser } from '../../src/main/core/services/heyAppu/grammar';
import { AnthropicKeyPlanner } from '../../src/main/core/services/heyAppu/models/anthropicKey';
import { systemPrompt, turnText } from '../../src/main/core/services/heyAppu/prompt';

const here = dirname(fileURLToPath(import.meta.url));

export const SCENES = [
  { name: 'flights', request: 'search for flights to goa' },
  { name: 'mail', request: 'archive this email' },
  { name: 'cart', request: "what's the total on this page" },
] as const;

const WIDTH = 1280;
const HEIGHT = 800;

interface Scene { name: string; request: string; title: string; app: string; jpeg: string; table: HeyAppuElementTable }

/** A recorded row (`#12 text field "To" value "Goa" (in open popover) @ 410,212`) as the helper would report it. */
export function rowOf(text: string): HeyAppuElement | undefined {
  const m = /^#(\d+) (.+?) "(.*?)"(?: value "(.*?)")?( \(in open popover\))? @ (\d+),(\d+)$/.exec(text.trim());
  if (!m) return undefined;
  const [, n, role, title, value, popover, x, y] = m;
  return {
    n: Number(n), role: role!.replace(/ /g, ''), ...(title ? { title } : {}), ...(value ? { value } : {}), enabled: true,
    layer: popover ? 'popover' : 'window', x: Math.max(0, Number(x) - 20), y: Math.max(0, Number(y) - 12), w: 40, h: 24,
  };
}

export function loadScene(name: string, request: string): Scene {
  const meta = JSON.parse(readFileSync(join(here, 'scenes', `${name}.json`), 'utf8')) as { title: string; app: string; rows: string[] };
  const rows = meta.rows.map(rowOf).filter((r): r is HeyAppuElement => !!r);
  return {
    name, request, title: meta.title, app: meta.app,
    jpeg: readFileSync(join(here, 'scenes', `${name}.jpg`)).toString('base64'),
    table: { id: `bench-${name}`, frameSeq: 1, app: { pid: 1, name: meta.app }, rows },
  };
}

function requestFor(s: Scene, space: 'pixels' | 'grid1000'): HeyAppuPlanRequest {
  return {
    system: systemPrompt({ platform: 'mac', space, mode: 'background', elements: true }),
    text: turnText({
      request: s.request, mode: 'background', space, frame: { width: WIDTH, height: HEIGHT }, app: { name: s.app, window: s.title },
      elements: renderTable(s.table), held: [], done: [], feedback: [], turn: 1, turns: HEY_APPU_LIMITS.turns,
    }),
    images: [{ mime: 'image/jpeg', data: s.jpeg }],
    maxTokens: HEY_APPU_LIMITS.maxTokens,
  };
}

export interface Turn { firstText: number; firstLine: number | null; whole: number; lines: string[]; rejected: number; input?: number; output?: number }

async function turn(planner: AnthropicKeyPlanner, s: Scene): Promise<Turn> {
  const parser = createLineParser({ width: WIDTH, height: HEIGHT, space: planner.space, table: s.table, platform: 'mac' });
  const lines: string[] = [];
  let rejected = 0;
  let firstText = -1;
  let firstLine: number | null = null;
  const t0 = performance.now();
  const take = (parsed: ReturnType<typeof parser.feed>): void => {
    for (const p of parsed) {
      if (!p.ok) { rejected++; continue; }
      lines.push(p.raw);
      firstLine ??= performance.now() - t0;
    }
  };
  for await (const chunk of planner.plan(requestFor(s, planner.space), AbortSignal.timeout(30_000))) {
    if (firstText < 0) firstText = performance.now() - t0;
    take(parser.feed(chunk));
  }
  take(parser.flush());
  const usage = planner.usage();
  return { firstText, firstLine, whole: performance.now() - t0, lines, rejected, ...(usage ? { input: usage.input, output: usage.output } : {}) };
}

const pct = (xs: number[], p: number): number => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]!;
};

export interface SceneResult { scene: string; request: string; runs: number; firstText: { p50: number; p95: number }; firstAction: { p50: number; p95: number }; whole: { p50: number; p95: number }; parsed: number; turns: Turn[] }
export interface LiveResult { label: string; at: string; model: string; where: string; scenes: SceneResult[]; all: { firstAction: { p50: number; p95: number } }; inputTokens: number; outputTokens: number }

export async function runLive(label: string, opts: { runs: number; model?: string; apiKey: string; where?: string }): Promise<LiveResult> {
  const planner = new AnthropicKeyPlanner({ apiKey: opts.apiKey, ...(opts.model ? { model: opts.model } : {}) });
  await planner.warm();
  const scenes: SceneResult[] = [];
  let inputTokens = 0;
  let outputTokens = 0;
  for (const { name, request } of SCENES) {
    const s = loadScene(name, request);
    await turn(planner, s);
    const turns: Turn[] = [];
    for (let i = 0; i < opts.runs; i++) turns.push(await turn(planner, s));
    for (const t of turns) { inputTokens += t.input ?? 0; outputTokens += t.output ?? 0; }
    const firsts = turns.map((t) => t.firstLine).filter((x): x is number => x !== null);
    const sum = (xs: number[]) => ({ p50: Math.round(pct(xs, 50)), p95: Math.round(pct(xs, 95)) });
    scenes.push({
      scene: name, request, runs: turns.length,
      firstText: sum(turns.map((t) => t.firstText)), firstAction: sum(firsts), whole: sum(turns.map((t) => t.whole)),
      parsed: turns.filter((t) => t.lines.length && !t.rejected).length, turns,
    });
  }
  const all = scenes.flatMap((s) => s.turns.map((t) => t.firstLine).filter((x): x is number => x !== null));
  return {
    label, at: new Date().toISOString(), model: planner.label, where: opts.where ?? label, scenes,
    all: { firstAction: { p50: Math.round(pct(all, 50)), p95: Math.round(pct(all, 95)) } }, inputTokens, outputTokens,
  };
}

function table(r: LiveResult): string {
  const rows = r.scenes.map((s) => `| ${s.scene} | ${s.firstText.p50} / ${s.firstText.p95} | ${s.firstAction.p50} / ${s.firstAction.p95} | ${s.whole.p50} / ${s.whole.p95} | ${s.parsed}/${s.runs} | ${s.turns[0]?.lines[0] ?? ''} |`);
  return [
    `${r.model}, ${r.where} (${r.at})`,
    '| scene | first text p50 / p95 ms | first action p50 / p95 ms | whole reply p50 / p95 ms | every line parsed | first line |',
    '|---|---|---|---|---|---|',
    ...rows,
    `All first actions: p50 ${r.all.firstAction.p50} ms, p95 ${r.all.firstAction.p95} ms. Tokens: ${r.inputTokens} in, ${r.outputTokens} out.`,
  ].join('\n');
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const args = process.argv.slice(2);
  const flag = (name: string): string | undefined => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
  const label = args[0] && !args[0].startsWith('--') ? args[0] : 'live';
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) { console.error('ANTHROPIC_API_KEY is not set'); process.exit(1); }
  const result = await runLive(label, { runs: Number(flag('runs') ?? 10), apiKey, ...(flag('model') ? { model: flag('model')! } : {}), ...(flag('where') ? { where: flag('where')! } : {}) });
  const out = join(here, 'results', `heyappu-live-${label}.json`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(result, null, 2));
  console.log(args.includes('--json') ? JSON.stringify(result) : table(result));
}
